import {
  decodeFirestoreDoc,
  encodeFirestoreFields,
  firestoreBaseUrl,
  getServiceAccountAccessToken,
  listFcmTokens,
  MAX_PUSHES_PER_RUN,
  parseServiceAccountSecret,
  PWA_APP_BASE_URL,
  sendFcmNotificationToToken,
} from './ifes'

export const DEFAULT_MOODLE_BASE_URL = 'https://ava3.cefor.ifes.edu.br'
const MOODLE_REST_TIMEOUT_MS = 20_000
const MOODLE_SETTING_KEY = 'faculdadeMoodleCache'
const MOODLE_RECORD_DOC_ID = `settings:${MOODLE_SETTING_KEY}`
const MAX_KNOWN_ASSIGNMENT_IDS = 500

export interface MoodleCronEnv {
  FIREBASE_PROJECT_ID?: string
  OWNER_UID?: string
  FCM_SERVICE_ACCOUNT?: string
  MOODLE_BASE_URL?: string
  MOODLE_USERNAME?: string
  MOODLE_PASSWORD?: string
  MOODLE_TOKEN?: string
}

export interface MoodleCourseItem {
  id: number
  fullname: string
  shortname?: string
  url?: string
  completed?: boolean
  hidden?: boolean
  lastaccess?: number
}

export interface MoodleCalendarEventItem {
  id: number
  name: string
  courseid?: number
  timesort?: number
  timestart?: number
  url?: string
  modulename?: string
  instance?: number
}

export interface MoodleAssignmentItem {
  id: number
  name: string
  duedate: number
}

export interface MoodleAssignmentsCourseItem {
  id: number
  assignments: MoodleAssignmentItem[]
}

export interface MoodleCronResult {
  ran: boolean
  skippedReason?: string
  coursesCount?: number
  eventsCount?: number
  assignmentsCount?: number
  pushesSent?: number
  error?: string
}

let cachedMoodleToken: { baseUrl: string; username: string; token: string } | null = null

export function resetMoodleCronTokenCache(): void {
  cachedMoodleToken = null
}

function normalizeMoodleBaseUrl(raw?: string): string {
  const trimmed = (raw ?? '').trim().replace(/\/+$/, '')
  return trimmed || DEFAULT_MOODLE_BASE_URL
}

function appendMoodleParam(form: URLSearchParams, key: string, value: unknown): void {
  if (typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value)) || typeof value === 'boolean') {
    form.append(key, String(value))
    return
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => appendMoodleParam(form, `${key}[${index}]`, item))
  }
}

async function fetchWithTimeout(
  fetcher: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs = MOODLE_REST_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetcher(url, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timeoutId)
  }
}

/** Obtém um token de acesso do Moodle via /login/token.php (service=moodle_mobile_app). */
async function loginMoodleToken(
  baseUrl: string,
  username: string,
  password: string,
  fetcher: typeof fetch,
): Promise<string> {
  const endpoint = `${baseUrl}/login/token.php`
  const res = await fetchWithTimeout(fetcher, endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      username,
      password,
      service: 'moodle_mobile_app',
    }),
  })
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null
  if (!res.ok || !body || typeof body.token !== 'string' || !body.token) {
    const code = typeof body?.errorcode === 'string' ? body.errorcode : ''
    const detail = typeof body?.error === 'string' ? body.error : `HTTP ${res.status}`
    throw new Error(`Falha ao autenticar no AVA${code ? ` (${code})` : ''}: ${detail}`)
  }
  return body.token
}

function isInvalidMoodleTokenError(body: unknown): boolean {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false
  const fields = body as Record<string, unknown>
  const code = String(fields.errorcode ?? fields.exception ?? '')
  return code === 'invalidtoken' || code === 'accessexception'
}

/** Executa uma função da API REST do Moodle (/webservice/rest/server.php). */
async function callMoodleRest<T>(
  baseUrl: string,
  wstoken: string,
  wsfunction: string,
  params: Record<string, unknown>,
  fetcher: typeof fetch,
): Promise<T> {
  const form = new URLSearchParams({ wstoken, wsfunction, moodlewsrestformat: 'json' })
  for (const [k, v] of Object.entries(params)) {
    appendMoodleParam(form, k, v)
  }

  const res = await fetchWithTimeout(fetcher, `${baseUrl}/webservice/rest/server.php`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form,
  })
  const body = (await res.json().catch(() => null)) as unknown
  if (!res.ok || body === null) {
    throw new Error(`Moodle ${wsfunction} retornou HTTP ${res.status}`)
  }
  if (isInvalidMoodleTokenError(body)) {
    const err = new Error('invalidtoken')
    ;(err as Error & { code?: string }).code = 'invalidtoken'
    throw err
  }
  if (
    typeof body === 'object' &&
    !Array.isArray(body) &&
    (typeof (body as Record<string, unknown>).exception === 'string' ||
      typeof (body as Record<string, unknown>).errorcode === 'string')
  ) {
    const fields = body as Record<string, unknown>
    throw new Error(String(fields.message ?? fields.error ?? fields.errorcode ?? 'Erro Moodle'))
  }
  return body as T
}

function sanitizeCourses(raw: unknown): MoodleCourseItem[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .filter((item) => typeof item.id === 'number' && typeof item.fullname === 'string')
    .map((item) => ({
      id: item.id as number,
      fullname: item.fullname as string,
      ...(typeof item.shortname === 'string' ? { shortname: item.shortname } : {}),
      ...(typeof item.url === 'string' ? { url: item.url } : {}),
      ...(typeof item.completed === 'boolean' ? { completed: item.completed } : {}),
      ...(typeof item.hidden === 'boolean' ? { hidden: item.hidden } : {}),
      ...(typeof item.lastaccess === 'number' ? { lastaccess: item.lastaccess } : {}),
    }))
}

function sanitizeEvents(raw: unknown): MoodleCalendarEventItem[] {
  const events = raw && typeof raw === 'object' ? (raw as Record<string, unknown>).events : null
  if (!Array.isArray(events)) return []
  return events
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .filter((item) => typeof item.id === 'number' && typeof item.name === 'string')
    .map((item) => ({
      id: item.id as number,
      name: item.name as string,
      ...(typeof item.courseid === 'number' ? { courseid: item.courseid } : {}),
      ...(typeof item.timesort === 'number' ? { timesort: item.timesort } : {}),
      ...(typeof item.timestart === 'number' ? { timestart: item.timestart } : {}),
      ...(typeof item.url === 'string' ? { url: item.url } : {}),
      ...(typeof item.modulename === 'string' ? { modulename: item.modulename } : {}),
      ...(typeof item.instance === 'number' ? { instance: item.instance } : {}),
    }))
}

function sanitizeAssignments(raw: unknown): MoodleAssignmentsCourseItem[] {
  const courses = raw && typeof raw === 'object' ? (raw as Record<string, unknown>).courses : null
  if (!Array.isArray(courses)) return []
  return courses
    .filter((course): course is Record<string, unknown> => Boolean(course && typeof course === 'object'))
    .filter((course) => typeof course.id === 'number' && Array.isArray(course.assignments))
    .map((course) => ({
      id: course.id as number,
      assignments: (course.assignments as unknown[])
        .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
        .filter((a) => typeof a.id === 'number' && typeof a.name === 'string')
        .map((a) => ({
          id: a.id as number,
          name: a.name as string,
          duedate: typeof a.duedate === 'number' ? a.duedate : 0,
        })),
    }))
}

async function resolveToken(
  baseUrl: string,
  env: MoodleCronEnv,
  fetcher: typeof fetch,
  forceRefresh = false,
): Promise<string> {
  const staticToken = (env.MOODLE_TOKEN ?? '').trim()
  const username = (env.MOODLE_USERNAME ?? '').trim()
  const password = env.MOODLE_PASSWORD ?? ''

  if (!forceRefresh) {
    if (
      cachedMoodleToken &&
      cachedMoodleToken.baseUrl === baseUrl &&
      cachedMoodleToken.username === username
    ) {
      return cachedMoodleToken.token
    }
    if (staticToken && (!username || !password)) {
      return staticToken
    }
  }

  if (!username || !password) {
    if (staticToken) return staticToken
    throw new Error('Credenciais do AVA não configuradas (MOODLE_USERNAME / MOODLE_PASSWORD).')
  }

  const token = await loginMoodleToken(baseUrl, username, password, fetcher)
  cachedMoodleToken = { baseUrl, username, token }
  return token
}

async function readMoodleSyncMeta(
  projectId: string,
  accessToken: string,
  ownerUid: string,
  fetcher: typeof fetch,
): Promise<{ knownAssignmentIds: number[]; hasInitialized: boolean }> {
  const url = `${firestoreBaseUrl(projectId)}/users/${ownerUid}/meta/moodleSync`
  const res = await fetcher(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (!res.ok) return { knownAssignmentIds: [], hasInitialized: false }
  const doc = (await res.json().catch(() => null)) as Record<string, unknown> | null
  if (!doc || !doc.fields) return { knownAssignmentIds: [], hasInitialized: false }
  const decoded = decodeFirestoreDoc(doc)
  const rawIds = Array.isArray(decoded.knownAssignmentIds) ? decoded.knownAssignmentIds : []
  const knownAssignmentIds = rawIds
    .map((id) => Number(id))
    .filter((id) => Number.isInteger(id) && id > 0)
  return {
    knownAssignmentIds,
    hasInitialized: typeof decoded.lastSyncedAt === 'number',
  }
}

async function writeMoodleSyncMeta(
  projectId: string,
  accessToken: string,
  ownerUid: string,
  data: Record<string, unknown>,
  fetcher: typeof fetch,
): Promise<void> {
  const url = `${firestoreBaseUrl(projectId)}/users/${ownerUid}/meta/moodleSync`
  const res = await fetcher(url, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(encodeFirestoreFields(data)),
  })
  if (!res.ok) {
    throw new Error(`Falha ao gravar meta/moodleSync (${res.status})`)
  }
}

async function writeMoodleCacheRecord(
  projectId: string,
  accessToken: string,
  ownerUid: string,
  cacheValue: {
    courses: MoodleCourseItem[]
    events: MoodleCalendarEventItem[]
    assignments: MoodleAssignmentsCourseItem[]
    lastSyncedAt: number
  },
  nowMs: number,
  fetcher: typeof fetch,
): Promise<void> {
  const url = `${firestoreBaseUrl(projectId)}/users/${ownerUid}/records/${encodeURIComponent(MOODLE_RECORD_DOC_ID)}`
  const recordDoc = {
    id: MOODLE_RECORD_DOC_ID,
    table: 'settings',
    pk: MOODLE_SETTING_KEY,
    updatedAt: nowMs,
    deleted: false,
    payload: {
      key: MOODLE_SETTING_KEY,
      value: cacheValue,
      updatedAt: nowMs,
      deleted: false,
    },
  }
  const res = await fetcher(url, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(encodeFirestoreFields(recordDoc)),
  })
  if (!res.ok) {
    throw new Error(`Falha ao gravar ${MOODLE_RECORD_DOC_ID} (${res.status})`)
  }
}

function formatDueDatePtBr(unixSeconds: number): string {
  if (!unixSeconds || unixSeconds <= 0) return 'sem prazo definido'
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(unixSeconds * 1000))
}

/**
 * Sincroniza disciplinas, tarefas e eventos do AVA (Moodle) em segundo plano,
 * salvando o cache no Firestore (`settings:faculdadeMoodleCache`) e notificando novas tarefas.
 */
export async function runMoodleSyncCron(
  env: MoodleCronEnv,
  options: { nowMs?: number; fetcher?: typeof fetch } = {},
): Promise<MoodleCronResult> {
  const fetcher = options.fetcher ?? fetch
  const nowMs = options.nowMs ?? Date.now()

  const hasCredentials = Boolean((env.MOODLE_USERNAME?.trim() && env.MOODLE_PASSWORD) || env.MOODLE_TOKEN?.trim())
  if (!hasCredentials) {
    return { ran: false, skippedReason: 'missing-moodle-credentials' }
  }

  const projectId = env.FIREBASE_PROJECT_ID?.trim()
  const ownerUid = env.OWNER_UID?.trim()
  const sa = parseServiceAccountSecret(env.FCM_SERVICE_ACCOUNT)
  if (!projectId || !ownerUid || !sa) {
    return { ran: false, skippedReason: 'missing-firebase-config' }
  }

  const baseUrl = normalizeMoodleBaseUrl(env.MOODLE_BASE_URL)
  const accessToken = await getServiceAccountAccessToken(sa, fetcher)

  try {
    let token = await resolveToken(baseUrl, env, fetcher, false)

    let siteInfo: { userid?: number }
    try {
      siteInfo = await callMoodleRest<{ userid?: number }>(
        baseUrl,
        token,
        'core_webservice_get_site_info',
        {},
        fetcher,
      )
    } catch (err) {
      if ((err as Error & { code?: string })?.code === 'invalidtoken') {
        token = await resolveToken(baseUrl, env, fetcher, true)
        siteInfo = await callMoodleRest<{ userid?: number }>(
          baseUrl,
          token,
          'core_webservice_get_site_info',
          {},
          fetcher,
        )
      } else {
        throw err
      }
    }

    const userid = typeof siteInfo?.userid === 'number' ? siteInfo.userid : 0
    if (!Number.isInteger(userid) || userid < 1) {
      throw new Error('core_webservice_get_site_info não retornou userid válido.')
    }

    const rawCourses = await callMoodleRest<unknown>(
      baseUrl,
      token,
      'core_enrol_get_users_courses',
      { userid: String(userid) },
      fetcher,
    )
    const courses = sanitizeCourses(rawCourses)

    const timesortfrom = Math.floor(nowMs / 1000)
    const timesortto = timesortfrom + 90 * 24 * 60 * 60

    const [calendarRes, assignmentsRes] = await Promise.allSettled([
      callMoodleRest<unknown>(
        baseUrl,
        token,
        'core_calendar_get_action_events_by_timesort',
        {
          userid: String(userid),
          timesortfrom: String(timesortfrom),
          timesortto: String(timesortto),
          limitnum: '50',
        },
        fetcher,
      ),
      courses.length > 0
        ? callMoodleRest<unknown>(
            baseUrl,
            token,
            'mod_assign_get_assignments',
            { courseids: courses.map((c) => c.id) },
            fetcher,
          )
        : Promise.resolve({ courses: [] }),
    ])

    const events = calendarRes.status === 'fulfilled' ? sanitizeEvents(calendarRes.value) : []
    const assignments = assignmentsRes.status === 'fulfilled' ? sanitizeAssignments(assignmentsRes.value) : []

    await writeMoodleCacheRecord(
      projectId,
      accessToken,
      ownerUid,
      {
        courses,
        events,
        assignments,
        lastSyncedAt: nowMs,
      },
      nowMs,
      fetcher,
    )

    const meta = await readMoodleSyncMeta(projectId, accessToken, ownerUid, fetcher)
    const knownSet = new Set(meta.knownAssignmentIds)
    const courseNameById = new Map(courses.map((c) => [c.id, c.shortname || c.fullname]))

    const flatAssignments = assignments.flatMap((course) =>
      course.assignments.map((a) => ({
        ...a,
        courseName: courseNameById.get(course.id) ?? 'AVA',
      })),
    )

    const newAssignments = meta.hasInitialized
      ? flatAssignments.filter((a) => !knownSet.has(a.id))
      : []

    let pushesSent = 0
    if (newAssignments.length > 0) {
      const tokens = await listFcmTokens(projectId, accessToken, fetcher)
      const activeTokens = tokens.filter((t) => t.uid === ownerUid && t.enabled && t.token)
      for (const assignment of newAssignments.slice(0, MAX_PUSHES_PER_RUN)) {
        const title = `Nova tarefa no AVA: ${assignment.courseName}`.slice(0, 80)
        const body = `${assignment.name} (entrega: ${formatDueDatePtBr(assignment.duedate)})`.slice(0, 120)
        for (const t of activeTokens) {
          const result = await sendFcmNotificationToToken(
            projectId,
            accessToken,
            t,
            {
              title,
              body,
              url: `${PWA_APP_BASE_URL}?tab=faculdade`,
              route: 'faculdade',
              newsId: `moodle-assign-${assignment.id}`,
              category: 'faculty',
            },
            fetcher,
          )
          if (result.ok) pushesSent += 1
        }
      }
    }

    const updatedKnownIds = Array.from(
      new Set([...flatAssignments.map((a) => a.id), ...meta.knownAssignmentIds]),
    ).slice(0, MAX_KNOWN_ASSIGNMENT_IDS)

    await writeMoodleSyncMeta(
      projectId,
      accessToken,
      ownerUid,
      {
        lastRunAt: new Date(nowMs).toISOString(),
        lastSyncedAt: nowMs,
        coursesCount: courses.length,
        eventsCount: events.length,
        assignmentsCount: flatAssignments.length,
        knownAssignmentIds: updatedKnownIds,
        lastError: null,
      },
      fetcher,
    )

    return {
      ran: true,
      coursesCount: courses.length,
      eventsCount: events.length,
      assignmentsCount: flatAssignments.length,
      pushesSent,
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    await writeMoodleSyncMeta(
      projectId,
      accessToken,
      ownerUid,
      {
        lastRunAt: new Date(nowMs).toISOString(),
        lastError: message.slice(0, 300),
      },
      fetcher,
    ).catch(() => {})
    return { ran: true, error: message }
  }
}
