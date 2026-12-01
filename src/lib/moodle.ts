import { ASSISTANT_WORKER_URL } from '../assistantConfig'
import { getFirebaseAuth } from '../data/sync'

export const MOODLE_TOKEN_STORAGE_KEY = 'meu_treino_moodle_token'
export const MOODLE_TOKEN_INVALID_EVENT = 'meu-treino:moodle-token-invalid'
export const MOODLE_BASE_URL = 'https://ava3.cefor.ifes.edu.br'
export const MOODLE_CACHE_SYNC_SETTING_KEY = 'faculdadeMoodleCache'
const MOODLE_REQUEST_TIMEOUT_MS = 15_000

interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

interface MoodleTokenInput {
  baseUrl: string
  username: string
  password: string
}

interface MoodleRequestOptions {
  fetcher?: typeof fetch
  getIdToken?: () => Promise<string | null>
  storage?: StorageLike
  workerUrl?: string
}

export interface MoodleApiOptions {
  fetcher?: typeof fetch
  getIdToken?: () => Promise<string | null>
  storage?: StorageLike
  workerUrl?: string
}

export interface MoodleCourse {
  id: number
  fullname: string
  shortname?: string
  url?: string
  completed?: boolean
  hidden?: boolean
  lastaccess?: number
}

export function filterMoodleCoursesForCurrentSemester(
  courses: MoodleCourse[],
  now = new Date(),
): MoodleCourse[] {
  const startMonth = now.getMonth() < 6 ? 0 : 6
  const semesterStart = new Date(now.getFullYear(), startMonth, 1).getTime() / 1000
  return courses.filter(
    (course) =>
      course.completed !== true &&
      course.hidden !== true &&
      (typeof course.lastaccess !== 'number' || course.lastaccess >= semesterStart),
  )
}

export interface MoodleCalendarEvent {
  id: number
  name: string
  courseid?: number
  timesort?: number
  timestart?: number
  url?: string
  modulename?: string
  instance?: number
}

export interface MoodleAssignment {
  id: number
  name: string
  duedate: number
}

export interface MoodleAssignmentsCourse {
  id: number
  assignments: MoodleAssignment[]
}

export interface MoodleAssignmentsResponse {
  courses: MoodleAssignmentsCourse[]
}

export interface MoodleSiteInfo {
  userid: number
}

export interface MoodleCalendarResponse {
  events: MoodleCalendarEvent[]
}

function getStorage(storage?: StorageLike): StorageLike {
  if (storage) return storage
  if (typeof localStorage === 'undefined') throw new Error('serviço não respondeu')
  return localStorage
}

export function readMoodleToken(storage?: StorageLike): string | null {
  try {
    return getStorage(storage).getItem(MOODLE_TOKEN_STORAGE_KEY)
  } catch {
    throw new Error('serviço não respondeu')
  }
}

export function saveMoodleToken(token: string, storage?: StorageLike): void {
  if (!token) throw new Error('serviço não respondeu')
  try {
    getStorage(storage).setItem(MOODLE_TOKEN_STORAGE_KEY, token)
  } catch {
    throw new Error('serviço não respondeu')
  }
}

export function clearMoodleToken(storage?: StorageLike): void {
  try {
    getStorage(storage).removeItem(MOODLE_TOKEN_STORAGE_KEY)
  } catch {
    throw new Error('serviço não respondeu')
  }
}

export async function requestMoodleToken(
  input: MoodleTokenInput,
  options: MoodleRequestOptions = {},
): Promise<void> {
  try {
    const getIdToken =
      options.getIdToken ??
      (() => getFirebaseAuth().currentUser?.getIdToken() ?? Promise.resolve(null))
    const firebaseToken = await getIdToken()
    if (!firebaseToken) throw new Error()

    const response = await (options.fetcher ?? fetch)(
      `${(options.workerUrl ?? ASSISTANT_WORKER_URL).replace(/\/+$/, '')}/moodle/token`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${firebaseToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(input),
      },
    )
    let payload: unknown
    try {
      payload = await response.json()
    } catch {
      throw new Error('serviço não respondeu')
    }

    if (!response.ok) {
      const error =
        payload && typeof payload === 'object' && !Array.isArray(payload)
          ? (payload as Record<string, unknown>).error
          : null
      if (
        error === 'usuário ou senha inválidos' ||
        error === 'serviço não respondeu' ||
        error === 'limite de tentativas atingido'
      ) {
        if (response.status === 429) {
          throw new Error('limite de tentativas por hora atingido. Tente novamente mais tarde.')
        }
        throw new Error(error)
      }
      if (response.status === 429) {
        throw new Error('limite de tentativas por hora atingido. Tente novamente mais tarde.')
      }
      throw new Error('serviço não respondeu')
    }

    const token =
      payload && typeof payload === 'object' && !Array.isArray(payload)
        ? (payload as Record<string, unknown>).token
        : null
    if (typeof token !== 'string' || !token) throw new Error('serviço não respondeu')
    saveMoodleToken(token, options.storage)
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message === 'usuário ou senha inválidos' ||
        error.message === 'serviço não respondeu' ||
        error.message === 'limite de tentativas atingido' ||
        error.message === 'limite de tentativas por hora atingido. Tente novamente mais tarde.')
    ) {
      throw error
    }
    throw new Error('serviço não respondeu')
  }
}

export function handleMoodleApiResponse(payload: unknown, storage?: StorageLike): boolean {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false
  const response = payload as Record<string, unknown>
  const invalidTokenCodes = ['invalidtoken', 'accessexception']
  if (
    !invalidTokenCodes.includes(String(response.errorcode ?? '')) &&
    !invalidTokenCodes.includes(String(response.exception ?? ''))
  ) {
    return false
  }

  clearMoodleToken(storage)
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(MOODLE_TOKEN_INVALID_EVENT))
  }
  return true
}

async function requestMoodleApi<T>(
  baseUrl: string,
  wsfunction: string,
  params: Record<string, string>,
  options: MoodleApiOptions = {},
): Promise<T> {
  const token = readMoodleToken(options.storage)
  if (!token) throw new Error('reconecte o AVA')

  const getIdToken =
    options.getIdToken ??
    (() => getFirebaseAuth().currentUser?.getIdToken() ?? Promise.resolve(null))
  const firebaseToken = await getIdToken()
  if (!firebaseToken) throw new Error('serviço não respondeu')

  const workerUrl = `${(options.workerUrl ?? ASSISTANT_WORKER_URL).replace(/\/+$/, '')}/moodle/rest`
  const workerRequest: RequestInit = {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${firebaseToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ baseUrl, wstoken: token, wsfunction, params }),
  }

  let response: Response | null = null
  try {
    response = await fetchWithTimeout(options.fetcher ?? fetch, workerUrl, workerRequest)
  } catch {
    // O endpoint público pode continuar acessível quando o Worker ou seu gateway falha.
  }

  const shouldFallback = !response || [403, 502, 504].includes(response.status)
  if (!shouldFallback && response) {
    if (response.status === 429) {
      throw new Error('limite de tentativas por hora atingido. Tente novamente mais tarde.')
    }

    let payload: unknown
    try {
      payload = await response.json()
    } catch {
      throw new Error('serviço não respondeu')
    }

    if (handleMoodleApiResponse(payload, options.storage)) {
      throw new Error('reconecte o AVA')
    }
    if (!response.ok) throw new Error('serviço não respondeu')
    return payload as T
  }

  const directUrl = getMoodleRestUrl(baseUrl)
  if (!directUrl) throw new Error('serviço não respondeu')
  const form = new URLSearchParams({
    wstoken: token,
    wsfunction,
    moodlewsrestformat: 'json',
  })
  for (const [key, value] of Object.entries(params)) form.set(key, value)

  let directResponse: Response
  try {
    directResponse = await fetchWithTimeout(options.fetcher ?? fetch, directUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form,
    })
  } catch {
    throw new Error('serviço não respondeu')
  }
  if (directResponse.status === 429) {
    throw new Error('limite de tentativas por hora atingido. Tente novamente mais tarde.')
  }

  let payload: unknown
  try {
    payload = await directResponse.json()
  } catch {
    throw new Error('serviço não respondeu')
  }

  if (handleMoodleApiResponse(payload, options.storage)) {
    throw new Error('reconecte o AVA')
  }
  if (!directResponse.ok) throw new Error('serviço não respondeu')
  return payload as T
}

async function fetchWithTimeout(
  fetcher: typeof fetch,
  url: string,
  init: RequestInit,
): Promise<Response> {
  const controller = new AbortController()
  let timeoutId: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<Response>((_, reject) => {
    timeoutId = setTimeout(() => {
      controller.abort()
      reject(new Error('timeout'))
    }, MOODLE_REQUEST_TIMEOUT_MS)
  })
  try {
    return await Promise.race([
      fetcher(url, { ...init, signal: controller.signal }),
      timeout,
    ])
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId)
  }
}

function getMoodleRestUrl(baseUrl: string): string | null {
  try {
    const url = new URL(baseUrl)
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !url.hostname.toLowerCase().endsWith('.ifes.edu.br') ||
      /^\d+(?:\.\d+)*$/.test(url.hostname)
    ) {
      return null
    }
    url.pathname = `${url.pathname.replace(/\/+$/, '')}/webservice/rest/server.php`
    url.searchParams.set('moodlewsrestformat', 'json')
    return url.toString()
  } catch {
    return null
  }
}

export function core_webservice_get_site_info(
  baseUrl = MOODLE_BASE_URL,
  options: MoodleApiOptions = {},
): Promise<MoodleSiteInfo> {
  return requestMoodleApi(baseUrl, 'core_webservice_get_site_info', {}, options)
}

export function core_enrol_get_users_courses(
  userid: number,
  baseUrl = MOODLE_BASE_URL,
  options: MoodleApiOptions = {},
): Promise<MoodleCourse[]> {
  return requestMoodleApi(baseUrl, 'core_enrol_get_users_courses', { userid: String(userid) }, options)
}

export function core_calendar_get_action_events_by_timesort(
  userid: number,
  baseUrl = MOODLE_BASE_URL,
  options: MoodleApiOptions = {},
): Promise<MoodleCalendarResponse> {
  const timesortfrom = Math.floor(Date.now() / 1000)
  const timesortto = timesortfrom + 90 * 24 * 60 * 60
  return requestMoodleApi(
    baseUrl,
    'core_calendar_get_action_events_by_timesort',
    {
      userid: String(userid),
      timesortfrom: String(timesortfrom),
      timesortto: String(timesortto),
      limitnum: '50',
    },
    options,
  )
}

export function mod_assign_get_assignments(
  courseIds: number[],
  baseUrl = MOODLE_BASE_URL,
  options: MoodleApiOptions = {},
): Promise<MoodleAssignmentsResponse> {
  const params = Object.fromEntries(
    courseIds.map((courseId, index) => [`courseids[${index}]`, String(courseId)]),
  )
  return requestMoodleApi(baseUrl, 'mod_assign_get_assignments', params, options)
}
