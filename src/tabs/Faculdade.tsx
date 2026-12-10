import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { PromptTitle } from '../components/TerminalChrome'
import { Field, Seg, Sheet, useUi } from '../components/ui'
import { setSetting, uid } from '../data/db'
import { today } from '../data/stats'
import { useSetting, useSyncStatus } from '../hooks'
import {
  clearQAcademicoSessionToken,
  EMPTY_QACADEMICO_CACHE,
  extractDeadlinesFromTimeline,
  getQAcademicoAttendanceAlerts,
  loginQAcademico,
  normalizeQAcademicoCache,
  parseQAcademicoHar,
  QACADEMICO_CACHE_SETTING_KEY,
  QACADEMICO_SESSION_INVALID_EVENT,
  readQAcademicoCache,
  readQAcademicoSessionToken,
  saveQAcademicoCache,
  syncQAcademico,
  type DetectedTimelineDeadline,
  type QAcademicoCache,
} from '../lib/qacademico'
import {
  clearMoodleToken,
  core_calendar_get_action_events_by_timesort,
  core_enrol_get_users_courses,
  core_webservice_get_site_info,
  filterMoodleCoursesForCurrentSemester,
  MOODLE_BASE_URL,
  MOODLE_CACHE_SYNC_SETTING_KEY,
  MOODLE_TOKEN_INVALID_EVENT,
  mod_assign_get_assignments,
  readMoodleToken,
  requestMoodleToken,
  type MoodleAssignment,
  type MoodleAssignmentsCourse,
  type MoodleCalendarEvent,
  type MoodleCourse,
} from '../lib/moodle'
import {
  calculateFacultyGradeProgress,
  EMPTY_FACULTY_DATA,
  FACULDADE_SETTING_KEY,
  FACULTY_WEEKDAYS,
  type FacultyAssessment,
  type FacultyClass,
  type FacultyCourse,
  type FacultyData,
  type FacultyDeadline,
  type FacultyEventType,
} from '../lib/faculty'
import { analyzeFacultySchedulePhoto, type FacultyScheduleDraft } from '../lib/facultyPhoto'
import { cancelFacultyDeadlineReminders, replaceFacultyDeadlineReminders } from '../lib/facultyReminders'

const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0]
const EVENT_TYPES: FacultyEventType[] = ['prova', 'lista', 'trabalho']
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/
const QACADEMICO_DASHBOARD_URL = 'https://academico.ifes.edu.br/webapp/dashboard'
const QA_AUTO_SYNC_STALE_MS = 15 * 60 * 1000
const QACADEMICO_SHORTCUTS: ReadonlyArray<{ label: string; url: string }> = [
  { label: 'Dashboard', url: 'https://academico.ifes.edu.br/webapp/dashboard' },
  { label: 'Meus diários', url: 'https://academico.ifes.edu.br/webapp/diarios' },
  { label: 'Boletim', url: 'https://academico.ifes.edu.br/webapp/consulta_dados_alunos' },
  { label: 'Horário Individual', url: 'https://academico.ifes.edu.br/webapp/horario_individual' },
  { label: 'Calendário acadêmico', url: 'https://academico.ifes.edu.br/webapp/calendario_academico' },
  { label: 'Histórico escolar', url: 'https://academico.ifes.edu.br/webapp/consulta_dados_alunos.historico' },
  { label: 'Identidade Estudantil', url: 'https://academico.ifes.edu.br/webapp/carteirinha_estudantil' },
  { label: 'Matrizes curriculares', url: 'https://academico.ifes.edu.br/webapp/matriz_curricular' },
  { label: 'Caixa de mensagens', url: 'https://academico.ifes.edu.br/webapp/caixa_de_mensagens' },
  { label: 'Solicitar documentos', url: 'https://academico.ifes.edu.br/webapp/documentos' },
]

interface MoodleCache {
  courses: MoodleCourse[]
  events: MoodleCalendarEvent[]
  assignments: MoodleAssignmentsCourse[]
  lastSyncedAt: number | null
}

const EMPTY_MOODLE_CACHE: MoodleCache = {
  courses: [],
  events: [],
  assignments: [],
  lastSyncedAt: null,
}

interface MoodleDeadline {
  id: string
  name: string
  courseId?: number
  timestamp: number
}

interface DisplayDeadline {
  id: string
  name: string
  courseName: string
  date: string
  time: string
  status: 'pendente' | 'feito'
  source: 'manual' | 'ava'
  manualDeadline?: FacultyDeadline
}

function isMoodleCourse(value: unknown): value is MoodleCourse {
  if (!value || typeof value !== 'object') return false
  const course = value as Record<string, unknown>
  return typeof course.id === 'number' && typeof course.fullname === 'string'
}

function isMoodleEvent(value: unknown): value is MoodleCalendarEvent {
  if (!value || typeof value !== 'object') return false
  const event = value as Record<string, unknown>
  return typeof event.id === 'number' && typeof event.name === 'string'
}

function isMoodleAssignment(value: unknown): value is MoodleAssignment {
  if (!value || typeof value !== 'object') return false
  const assignment = value as Record<string, unknown>
  return typeof assignment.id === 'number' && typeof assignment.name === 'string' && typeof assignment.duedate === 'number'
}

function isMoodleAssignmentsCourse(value: unknown): value is MoodleAssignmentsCourse {
  if (!value || typeof value !== 'object') return false
  const course = value as Record<string, unknown>
  return typeof course.id === 'number' && Array.isArray(course.assignments)
}

function normalizeMoodleCache(value: unknown): MoodleCache {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return EMPTY_MOODLE_CACHE
  const cache = value as Record<string, unknown>
  return {
    courses: Array.isArray(cache.courses) ? cache.courses.filter(isMoodleCourse) : [],
    events: Array.isArray(cache.events) ? cache.events.filter(isMoodleEvent) : [],
    assignments: Array.isArray(cache.assignments)
      ? cache.assignments
          .filter(isMoodleAssignmentsCourse)
          .map((course) => ({ ...course, assignments: course.assignments.filter(isMoodleAssignment) }))
      : [],
    lastSyncedAt: typeof cache.lastSyncedAt === 'number' ? cache.lastSyncedAt : null,
  }
}

function formatMoodleEventDate(event: MoodleCalendarEvent): string {
  const timestamp = event.timesort ?? event.timestart
  return typeof timestamp === 'number'
    ? new Date(timestamp * 1000).toLocaleString('pt-BR', { dateStyle: 'medium', timeStyle: 'short' })
    : 'data não informada'
}

type Editor =
  | { kind: 'course'; id: string; name: string; passingAverage: string }
  | { kind: 'class'; id: string; courseId: string; dayOfWeek: string; startTime: string; endTime: string; room: string; professor: string }
  | { kind: 'deadline'; id: string; courseId: string; type: FacultyEventType; date: string; time: string; status: 'pendente' | 'feito' }
  | { kind: 'assessment'; id: string; courseId: string; name: string; weight: string; grade: string }

function formatDate(date: string): string {
  const parsed = new Date(`${date}T12:00:00`)
  return Number.isNaN(parsed.getTime())
    ? date
    : parsed.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })
}

function formatTimeRange(start: string, end: string): string {
  return `${start || '—'}${end ? `–${end}` : ''}`
}

function eventLabel(type: FacultyEventType): string {
  return type === 'prova' ? 'Prova' : type === 'lista' ? 'Lista' : 'Trabalho'
}

function upsert<T extends { id: string }>(items: T[], item: T): T[] {
  return items.some((current) => current.id === item.id)
    ? items.map((current) => current.id === item.id ? item : current)
    : [...items, item]
}

function validDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false
  const [year, month, day] = date.split('-').map(Number)
  const parsed = new Date(year, month - 1, day)
  return parsed.getFullYear() === year && parsed.getMonth() === month - 1 && parsed.getDate() === day
}

function normalizeMoodleName(value: string): string {
  return value.trim().toLocaleLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
}

function getMoodleDateParts(timestamp: number): { date: string; time: string } {
  const date = new Date(timestamp * 1000)
  return {
    date: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`,
    time: `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`,
  }
}

export default function Faculdade() {
  const syncStatus = useSyncStatus()
  const userUid = syncStatus.user?.uid ?? null
  const data = useSetting<FacultyData>(FACULDADE_SETTING_KEY, EMPTY_FACULTY_DATA) ?? EMPTY_FACULTY_DATA
  const savedMoodleCache = useSetting<unknown>(MOODLE_CACHE_SYNC_SETTING_KEY, EMPTY_MOODLE_CACHE)
  const savedQaCache = useSetting<unknown>(QACADEMICO_CACHE_SETTING_KEY, EMPTY_QACADEMICO_CACHE)
  const { toast } = useUi()
  const photoInput = useRef<HTMLInputElement>(null)
  const cameraInput = useRef<HTMLInputElement>(null)
  const moodlePasswordInput = useRef<HTMLInputElement>(null)
  const [editor, setEditor] = useState<Editor | null>(null)
  const [editorError, setEditorError] = useState('')
  const [photoBusy, setPhotoBusy] = useState(false)
  const [photoReview, setPhotoReview] = useState<FacultyScheduleDraft[] | null>(null)
  const [photoError, setPhotoError] = useState('')
  const [moodleConnected, setMoodleConnected] = useState(false)
  const [moodleLoginOpen, setMoodleLoginOpen] = useState(false)
  const [moodleBaseUrl, setMoodleBaseUrl] = useState(MOODLE_BASE_URL)
  const [moodleUsername, setMoodleUsername] = useState('')
  const [moodlePassword, setMoodlePassword] = useState('')
  const [moodleBusy, setMoodleBusy] = useState(false)
  const [moodleError, setMoodleError] = useState('')
  const [moodleDeadlinesWarning, setMoodleDeadlinesWarning] = useState('')
  const [liveMoodleCache, setLiveMoodleCache] = useState<MoodleCache | null>(null)
  const [moodleDataBusy, setMoodleDataBusy] = useState(false)
  const [showPastMoodleCourses, setShowPastMoodleCourses] = useState(false)
  const moodleDataRequest = useRef(false)
  const [qaConnected, setQaConnected] = useState(false)
  const [qaLoginOpen, setQaLoginOpen] = useState(false)
  const [qaAuthMode, setQaAuthMode] = useState<'credentials' | 'cookie'>('credentials')
  const [qaUsername, setQaUsername] = useState('')
  const [qaPassword, setQaPassword] = useState('')
  const [qaCookie, setQaCookie] = useState('')
  const [qaBusy, setQaBusy] = useState(false)
  const [qaSyncBusy, setQaSyncBusy] = useState(false)
  const [qaError, setQaError] = useState('')
  const [qaCache, setQaCache] = useState<QAcademicoCache>(() => readQAcademicoCache(userUid))
  const [qaTab, setQaTab] = useState<'faltas' | 'boletim' | 'horario' | 'atalhos'>('faltas')
  const [facultyTab, setFacultyTab] = useState<'ava' | 'qacademico' | 'horario' | 'notas'>('ava')
  const qaSyncRequest = useRef(false)
  const qaHarRef = useRef<HTMLInputElement>(null)
  const moodleCache = useMemo(
    () => liveMoodleCache ?? normalizeMoodleCache(savedMoodleCache),
    [liveMoodleCache, savedMoodleCache],
  )
  const visibleMoodleCourses = useMemo(
    () => showPastMoodleCourses
      ? moodleCache.courses
      : filterMoodleCoursesForCurrentSemester(moodleCache.courses),
    [moodleCache.courses, showPastMoodleCourses],
  )

  const qaAttendanceAlerts = useMemo(
    () => getQAcademicoAttendanceAlerts(qaCache.disciplines),
    [qaCache.disciplines],
  )
  const qaDetectedDeadlines = useMemo(
    () => extractDeadlinesFromTimeline(qaCache.timeline),
    [qaCache.timeline],
  )
  const qaScheduleByDay = useMemo(() => {
    const order = [2, 3, 4, 5, 6, 7, 1]
    const grouped = new Map<number, { label: string; slots: typeof qaCache.schedule }>()
    for (const slot of qaCache.schedule) {
      const existing = grouped.get(slot.diaSem)
      if (existing) {
        existing.slots.push(slot)
      } else {
        grouped.set(slot.diaSem, { label: slot.descDiaSem || `Dia ${slot.diaSem}`, slots: [slot] })
      }
    }
    return order
      .filter((day) => grouped.has(day))
      .map((day) => {
        const entry = grouped.get(day)!
        return {
          diaSem: day,
          label: entry.label,
          slots: [...entry.slots].sort((a, b) => a.horaInicio.localeCompare(b.horaInicio)),
        }
      })
  }, [qaCache.schedule])

  const persistQaCache = useCallback(async (nextCache: QAcademicoCache) => {
    setQaCache(nextCache)
    saveQAcademicoCache(nextCache, userUid)
    await setSetting(QACADEMICO_CACHE_SETTING_KEY, nextCache)
  }, [userUid])

  const refreshQAcademicoData = useCallback(async (showToast = false) => {
    if (qaSyncRequest.current) return
    qaSyncRequest.current = true
    setQaSyncBusy(true)
    setQaError('')
    try {
      const nextCache = await syncQAcademico({ uid: userUid })
      await persistQaCache(nextCache)
      if (showToast) toast('Faltas e dados do Q-Acadêmico atualizados.')
    } catch (error) {
      setQaError(error instanceof Error ? error.message : 'Não foi possível sincronizar o Q-Acadêmico.')
    } finally {
      qaSyncRequest.current = false
      setQaSyncBusy(false)
    }
  }, [persistQaCache, toast, userUid])

  const handleImportHar = async (file?: File) => {
    if (!file) return
    setQaError('')
    try {
      const text = await file.text()
      const nextCache = parseQAcademicoHar(text)
      await persistQaCache(nextCache)
      setQaLoginOpen(false)
      toast(
        `Q-Acadêmico importado (${nextCache.disciplines.length} disciplinas) e sincronizado na nuvem.`,
      )
    } catch (error) {
      setQaError(error instanceof Error ? error.message : 'Não foi possível ler o arquivo .har.')
    } finally {
      if (qaHarRef.current) qaHarRef.current.value = ''
    }
  }

  useEffect(() => {
    const cloudCache = normalizeQAcademicoCache(savedQaCache)
    if (!cloudCache.syncedAt) return
    const localMs = qaCache.syncedAt ? Date.parse(qaCache.syncedAt) : 0
    const cloudMs = Date.parse(cloudCache.syncedAt)
    if (Number.isFinite(cloudMs) && cloudMs > (Number.isFinite(localMs) ? localMs : 0)) {
      setQaCache(cloudCache)
      saveQAcademicoCache(cloudCache, userUid)
    }
  }, [qaCache.syncedAt, savedQaCache, userUid])

  useEffect(() => {
    const token = readQAcademicoSessionToken(userUid)
    const connected = Boolean(token)
    const cached = readQAcademicoCache(userUid)
    setQaConnected(connected)
    setQaLoginOpen(false)
    setQaCache(cached)

    if (connected) {
      const syncedMs = cached.syncedAt ? Date.parse(cached.syncedAt) : Number.NaN
      const isStale = !Number.isFinite(syncedMs) || Date.now() - syncedMs > QA_AUTO_SYNC_STALE_MS
      if (isStale) {
        void refreshQAcademicoData(false)
      }
    }

    const handleInvalidSession = () => {
      setQaConnected(false)
      setQaLoginOpen(true)
      setQaPassword('')
      setQaCookie('')
      setQaError('Sessão do Q-Acadêmico expirada. Reconecte.')
    }
    window.addEventListener(QACADEMICO_SESSION_INVALID_EVENT, handleInvalidSession)
    return () => window.removeEventListener(QACADEMICO_SESSION_INVALID_EVENT, handleInvalidSession)
  }, [refreshQAcademicoData, userUid])

  async function connectQAcademico(event: FormEvent) {
    event.preventDefault()
    if (qaBusy) return
    setQaBusy(true)
    setQaError('')
    try {
      await loginQAcademico(
        qaAuthMode === 'cookie'
          ? { cookie: qaCookie.trim() }
          : { username: qaUsername.trim(), password: qaPassword },
        { uid: userUid },
      )
      setQaPassword('')
      setQaCookie('')
      setQaConnected(true)
      setQaLoginOpen(false)
      await refreshQAcademicoData()
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Não foi possível conectar ao Q-Acadêmico.'
      setQaError(message)
      if (
        message.toLowerCase().includes('hcaptcha') ||
        message.toLowerCase().includes('anti-bot') ||
        message.toLowerCase().includes('cookie')
      ) {
        setQaAuthMode('cookie')
      }
    } finally {
      setQaBusy(false)
    }
  }

  function disconnectQAcademico() {
    clearQAcademicoSessionToken(userUid)
    setQaConnected(false)
    setQaLoginOpen(true)
    setQaError('')
  }

  async function importTimelineDeadline(item: DetectedTimelineDeadline) {
    const normalizedHint = item.courseHint.toLowerCase()
    let targetCourse = data.courses.find(
      (c) =>
        normalizedHint.includes(c.name.toLowerCase()) ||
        c.name.toLowerCase().includes(normalizedHint),
    )
    const nextCourses = [...data.courses]
    if (!targetCourse) {
      const matchedDiscipline = qaCache.disciplines.find(
        (d) =>
          normalizedHint.includes(d.name.toLowerCase()) ||
          d.name.toLowerCase().includes(normalizedHint),
      )
      targetCourse = {
        id: uid(),
        name: matchedDiscipline?.name ?? item.title.slice(0, 48),
        passingAverage: 6,
      }
      nextCourses.push(targetCourse)
    }
    const duplicate = data.deadlines.some(
      (d) => d.courseId === targetCourse!.id && d.date === item.date && d.type === item.type,
    )
    if (duplicate) {
      toast('Este prazo já está cadastrado em Faculdade.')
      return
    }
    const deadline: FacultyDeadline = {
      id: uid(),
      courseId: targetCourse.id,
      type: item.type,
      date: item.date,
      time: item.time,
      status: 'pendente',
    }
    const nextData: FacultyData = {
      ...data,
      courses: nextCourses,
      deadlines: [...data.deadlines, deadline],
    }
    await setSetting(FACULDADE_SETTING_KEY, nextData)
    toast(`Prazo ${item.type} (${item.date}) importado para ${targetCourse.name}.`)
  }

  const refreshMoodleData = useCallback(async () => {
    if (moodleDataRequest.current) return
    moodleDataRequest.current = true
    setMoodleDataBusy(true)
    setMoodleError('')
    try {
      const { userid } = await core_webservice_get_site_info(MOODLE_BASE_URL)
      if (!Number.isInteger(userid) || userid < 1) throw new Error('serviço não respondeu')
      const courses = await core_enrol_get_users_courses(userid, MOODLE_BASE_URL)
      if (!Array.isArray(courses)) throw new Error('serviço não respondeu')
      const nextCourses = courses.filter(isMoodleCourse)
      const [calendarResult, assignmentsResult] = await Promise.allSettled([
        core_calendar_get_action_events_by_timesort(userid, MOODLE_BASE_URL),
        nextCourses.length
          ? mod_assign_get_assignments(nextCourses.map((course) => course.id), MOODLE_BASE_URL)
          : Promise.resolve({ courses: [] }),
      ])
      const calendar =
        calendarResult.status === 'fulfilled' &&
        calendarResult.value &&
        Array.isArray(calendarResult.value.events)
          ? calendarResult.value
          : null
      const assignmentsResponse =
        assignmentsResult.status === 'fulfilled' &&
        assignmentsResult.value &&
        Array.isArray(assignmentsResult.value.courses)
          ? assignmentsResult.value
          : null
      const nextEvents = calendar?.events.filter(isMoodleEvent) ?? []
      const nextAssignments =
        assignmentsResponse?.courses
          .filter(isMoodleAssignmentsCourse)
          .map((course) => ({ ...course, assignments: course.assignments.filter(isMoodleAssignment) })) ??
        []
      setMoodleDeadlinesWarning(
        calendar && assignmentsResponse
          ? ''
          : 'Não foi possível atualizar todos os prazos do AVA. As disciplinas foram sincronizadas.',
      )
      const lastSyncedAt = Date.now()
      const nextCache = {
        courses: nextCourses,
        events: nextEvents,
        assignments: nextAssignments,
        lastSyncedAt,
      }
      setLiveMoodleCache(nextCache)
      try {
        await setSetting(MOODLE_CACHE_SYNC_SETTING_KEY, nextCache)
      } catch (error) {
        toast(`AVA atualizado neste aparelho, mas não foi possível salvar a sincronização. ${error instanceof Error ? error.message : ''}`)
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      setMoodleError(
        message || 'serviço não respondeu',
      )
    } finally {
      moodleDataRequest.current = false
      setMoodleDataBusy(false)
    }
  }, [toast])

  useEffect(() => {
    try {
      const token = readMoodleToken()
      setMoodleConnected(Boolean(token))
      setMoodleLoginOpen(false)
    } catch {
      setMoodleError('serviço não respondeu')
      setMoodleLoginOpen(false)
    }

    const handleInvalidToken = () => {
      setMoodleConnected(false)
      setMoodleLoginOpen(true)
      setMoodlePassword('')
      if (moodlePasswordInput.current) moodlePasswordInput.current.value = ''
      setMoodleError('reconecte o AVA')
    }
    window.addEventListener(MOODLE_TOKEN_INVALID_EVENT, handleInvalidToken)
    return () => window.removeEventListener(MOODLE_TOKEN_INVALID_EVENT, handleInvalidToken)
  }, [])

  useEffect(() => {
    if (moodleConnected) void refreshMoodleData()
  }, [moodleConnected, refreshMoodleData])

  const courseById = useMemo(() => new Map(data.courses.map((course) => [course.id, course])), [data.courses])
  const assessmentsByCourse = useMemo(() => {
    const map = new Map<string, FacultyAssessment[]>()
    for (const assessment of data.assessments) {
      const current = map.get(assessment.courseId) ?? []
      current.push(assessment)
      map.set(assessment.courseId, current)
    }
    return map
  }, [data.assessments])
  const displayDeadlines = useMemo(() => {
    const now = Math.floor(Date.now() / 1000)
    const eventDeadlines: MoodleDeadline[] = moodleCache.events.flatMap((event) => {
      const timestamp = event.timesort ?? event.timestart
      return typeof timestamp === 'number' && timestamp > now
        ? [{ id: `event-${event.id}`, name: event.name, courseId: event.courseid, timestamp }]
        : []
    })
    const assignmentDeadlines: MoodleDeadline[] = moodleCache.assignments.flatMap((course) =>
      course.assignments.flatMap((assignment) =>
        assignment.duedate > now
          ? [{ id: `assignment-${assignment.id}`, name: assignment.name, courseId: course.id, timestamp: assignment.duedate }]
          : [],
      ),
    )
    const avaDeadlines = [...eventDeadlines]
    for (const assignment of assignmentDeadlines) {
      const duplicate = avaDeadlines.some((event) => {
        const calendarEvent = moodleCache.events.find((item) => event.id === `event-${item.id}`)
        const sameAssignment = calendarEvent?.modulename === 'assign' && calendarEvent.instance === Number(assignment.id.slice('assignment-'.length))
        const sameDetails =
          event.courseId === assignment.courseId &&
          normalizeMoodleName(event.name) === normalizeMoodleName(assignment.name) &&
          Math.abs(event.timestamp - assignment.timestamp) < 60
        return sameAssignment || sameDetails
      })
      if (!duplicate) avaDeadlines.push(assignment)
    }

    const linkedManualIds = new Set<string>()
    const displayAvaDeadlines: DisplayDeadline[] = []
    for (const item of avaDeadlines) {
      const parts = getMoodleDateParts(item.timestamp)
      const moodleCourseName = item.courseId
        ? moodleCache.courses.find((course) => course.id === item.courseId)?.fullname ?? 'Disciplina do AVA'
        : 'Disciplina do AVA'
      const localCourse = item.courseId
        ? data.courses.find((course) => normalizeMoodleName(course.name) === normalizeMoodleName(moodleCourseName))
        : undefined
      const duplicateManual = localCourse
        ? data.deadlines.find((deadline) => {
            const deadlineParts = { date: deadline.date, time: deadline.time }
            return deadline.courseId === localCourse.id && deadlineParts.date === parts.date && deadlineParts.time === parts.time
          })
        : undefined
      if (duplicateManual) {
        linkedManualIds.add(duplicateManual.id)
        continue
      }
      displayAvaDeadlines.push({
        id: item.id,
        name: item.name,
        courseName: moodleCourseName,
        date: parts.date,
        time: parts.time,
        status: 'pendente',
        source: 'ava',
      })
    }

    const manualDeadlines: DisplayDeadline[] = data.deadlines.map((deadline) => ({
      id: deadline.id,
      name: `${eventLabel(deadline.type)} · ${courseById.get(deadline.courseId)?.name ?? 'Disciplina removida'}`,
      courseName: courseById.get(deadline.courseId)?.name ?? 'Disciplina removida',
      date: deadline.date,
      time: deadline.time,
      status: deadline.status,
      source: linkedManualIds.has(deadline.id) ? 'ava' : 'manual',
      manualDeadline: deadline,
    }))
    return [...manualDeadlines, ...displayAvaDeadlines].sort((a, b) =>
      `${a.date}T${a.time}`.localeCompare(`${b.date}T${b.time}`),
    )
  }, [data.courses, data.deadlines, courseById, moodleCache])

  const persist = async (next: FacultyData): Promise<boolean> => {
    try {
      await setSetting(FACULDADE_SETTING_KEY, next)
      return true
    } catch (error) {
      toast(`error: não foi possível salvar Faculdade. ${error instanceof Error ? error.message : ''}`)
      return false
    }
  }

  const syncDeadlineReminders = async (
    deadline: FacultyDeadline,
    baseData: FacultyData,
    previousReminderIds: string[] = [],
  ) => {
    try {
      const courseName = courseById.get(deadline.courseId)?.name
      if (!courseName) throw new Error('Disciplina do prazo não encontrada.')
      const reminderIds = await replaceFacultyDeadlineReminders(deadline, courseName, previousReminderIds)
      const next = {
        ...baseData,
        deadlines: baseData.deadlines.map((item) =>
          item.id === deadline.id ? { ...item, reminderIds } : item,
        ),
      }
      if (await persist(next)) {
        toast(deadline.status === 'pendente' ? 'Prazo salvo e lembretes push agendados.' : 'Prazo marcado como feito; lembretes cancelados.')
      }
    } catch (error) {
      toast(`Prazo salvo, mas não foi possível configurar os lembretes push. ${error instanceof Error ? error.message : ''}`)
    }
  }

  const openCourseEditor = (course?: FacultyCourse) => {
    setEditor({
      kind: 'course',
      id: course?.id ?? '',
      name: course?.name ?? '',
      passingAverage: String(course?.passingAverage ?? 60),
    })
    setEditorError('')
  }

  const openClassEditor = (facultyClass?: FacultyClass) => {
    if (data.courses.length === 0) {
      toast('Cadastre uma disciplina antes de adicionar aulas.')
      return
    }
    setEditor({
      kind: 'class',
      id: facultyClass?.id ?? '',
      courseId: facultyClass?.courseId ?? data.courses[0].id,
      dayOfWeek: String(facultyClass?.dayOfWeek ?? 1),
      startTime: facultyClass?.startTime ?? '08:00',
      endTime: facultyClass?.endTime ?? '10:00',
      room: facultyClass?.room ?? '',
      professor: facultyClass?.professor ?? '',
    })
    setEditorError('')
  }

  const openDeadlineEditor = (deadline?: FacultyDeadline) => {
    if (data.courses.length === 0) {
      toast('Cadastre uma disciplina antes de adicionar provas e prazos.')
      return
    }
    const now = new Date()
    const defaultTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
    setEditor({
      kind: 'deadline',
      id: deadline?.id ?? '',
      courseId: deadline?.courseId ?? data.courses[0].id,
      type: deadline?.type ?? 'prova',
      date: deadline?.date ?? today(),
      time: deadline?.time ?? defaultTime,
      status: deadline?.status ?? 'pendente',
    })
    setEditorError('')
  }

  const openAssessmentEditor = (courseId: string, assessment?: FacultyAssessment) => {
    setEditor({
      kind: 'assessment',
      id: assessment?.id ?? '',
      courseId,
      name: assessment?.name ?? '',
      weight: String(assessment?.weight ?? 1),
      grade: assessment?.grade === undefined ? '' : String(assessment.grade),
    })
    setEditorError('')
  }

  const saveEditor = async () => {
    if (!editor) return
    setEditorError('')
    let next = data
    let updatedDeadline: FacultyDeadline | undefined
    let previousReminderIds: string[] = []

    if (editor.kind === 'course') {
      const name = editor.name.trim()
      const passingAverage = Number(editor.passingAverage)
      if (!name || name.length > 100) return setEditorError('Informe uma disciplina com até 100 caracteres.')
      if (!Number.isFinite(passingAverage) || passingAverage < 0 || passingAverage > 100) {
        return setEditorError('A média mínima deve estar entre 0 e 100.')
      }
      if (data.courses.some((course) => course.id !== editor.id && course.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
        return setEditorError('Essa disciplina já está cadastrada.')
      }
      const course = { id: editor.id || uid(), name, passingAverage }
      next = { ...data, courses: upsert(data.courses, course) }
    } else if (editor.kind === 'class') {
      const dayOfWeek = Number(editor.dayOfWeek)
      if (!editor.courseId || !courseById.has(editor.courseId)) return setEditorError('Selecione uma disciplina válida.')
      if (!Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6) return setEditorError('Selecione um dia válido.')
      if (!TIME_RE.test(editor.startTime) || !TIME_RE.test(editor.endTime) || editor.endTime <= editor.startTime) {
        return setEditorError('Informe um horário de início e fim válidos.')
      }
      if (!editor.room.trim()) return setEditorError('Informe a sala.')
      const facultyClass: FacultyClass = {
        id: editor.id || uid(),
        courseId: editor.courseId,
        dayOfWeek,
        startTime: editor.startTime,
        endTime: editor.endTime,
        room: editor.room.trim(),
        professor: editor.professor.trim() || undefined,
      }
      next = { ...data, classes: upsert(data.classes, facultyClass) }
    } else if (editor.kind === 'deadline') {
      if (!editor.courseId || !courseById.has(editor.courseId)) return setEditorError('Selecione uma disciplina válida.')
      if (!validDate(editor.date) || !TIME_RE.test(editor.time)) return setEditorError('Informe uma data e horário válidos.')
      const deadline: FacultyDeadline = {
        id: editor.id || uid(),
        courseId: editor.courseId,
        type: editor.type,
        date: editor.date,
        time: editor.time,
        status: editor.status,
        reminderIds: editor.id ? data.deadlines.find((item) => item.id === editor.id)?.reminderIds : undefined,
      }
      next = { ...data, deadlines: upsert(data.deadlines, deadline) }
      updatedDeadline = deadline
      previousReminderIds = data.deadlines.find((item) => item.id === editor.id)?.reminderIds ?? []
    } else {
      const name = editor.name.trim()
      const weight = Number(editor.weight)
      const grade = editor.grade.trim() === '' ? undefined : Number(editor.grade)
      if (!editor.courseId || !courseById.has(editor.courseId)) return setEditorError('Selecione uma disciplina válida.')
      if (!name || name.length > 100) return setEditorError('Informe o nome da avaliação.')
      if (!Number.isFinite(weight) || weight <= 0 || weight > 100) return setEditorError('O peso deve ser maior que zero e no máximo 100.')
      if (grade !== undefined && (!Number.isFinite(grade) || grade < 0 || grade > 100)) {
        return setEditorError('A nota deve estar entre 0 e 100.')
      }
      const assessment: FacultyAssessment = {
        id: editor.id || uid(),
        courseId: editor.courseId,
        name,
        weight,
        ...(grade === undefined ? {} : { grade }),
      }
      next = { ...data, assessments: upsert(data.assessments, assessment) }
    }

    if (await persist(next)) {
      setEditor(null)
      if (updatedDeadline) await syncDeadlineReminders(updatedDeadline, next, previousReminderIds)
    }
  }

  const removeClass = async (id: string) => {
    if (await persist({ ...data, classes: data.classes.filter((item) => item.id !== id) })) {
      toast('Aula removida.')
    }
  }

  const removeDeadline = async (id: string) => {
    const deadline = data.deadlines.find((item) => item.id === id)
    if (!deadline) return
    try {
      await cancelFacultyDeadlineReminders(deadline.reminderIds ?? [])
    } catch (error) {
      toast(`Não foi possível cancelar os lembretes. O prazo não foi removido. ${error instanceof Error ? error.message : ''}`)
      return
    }
    if (await persist({ ...data, deadlines: data.deadlines.filter((item) => item.id !== id) })) {
      toast('Prazo removido.')
    }
  }

  const toggleDeadlineStatus = async (deadline: FacultyDeadline) => {
    const updated = {
      ...deadline,
      status: deadline.status === 'feito' ? 'pendente' as const : 'feito' as const,
    }
    const next = {
      ...data,
      deadlines: data.deadlines.map((item) => item.id === deadline.id ? updated : item),
    }
    if (await persist(next)) await syncDeadlineReminders(updated, next, deadline.reminderIds ?? [])
  }

  const removeAssessment = async (id: string) => {
    if (await persist({ ...data, assessments: data.assessments.filter((item) => item.id !== id) })) {
      toast('Avaliação removida.')
    }
  }

  const removeCourse = async (course: FacultyCourse) => {
    if (
      data.classes.some((item) => item.courseId === course.id) ||
      data.deadlines.some((item) => item.courseId === course.id) ||
      data.assessments.some((item) => item.courseId === course.id)
    ) {
      toast('Remova primeiro as aulas, prazos e avaliações dessa disciplina.')
      return
    }
    if (await persist({ ...data, courses: data.courses.filter((item) => item.id !== course.id) })) {
      toast('Disciplina removida.')
    }
  }

  const connectMoodle = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (moodleBusy) return
    setMoodleBusy(true)
    setMoodleError('')
    try {
      await requestMoodleToken({
        baseUrl: moodleBaseUrl,
        username: moodleUsername,
        password: moodlePassword,
      })
      setMoodleConnected(true)
      setMoodleLoginOpen(false)
    } catch (error) {
      setMoodleError(
        error instanceof Error &&
          [
            'usuário ou senha inválidos',
            'serviço não respondeu',
            'limite de tentativas atingido',
            'limite de tentativas por hora atingido. Tente novamente mais tarde.',
          ].includes(error.message)
          ? error.message
          : 'serviço não respondeu',
      )
    } finally {
      setMoodlePassword('')
      if (moodlePasswordInput.current) moodlePasswordInput.current.value = ''
      setMoodleUsername('')
      setMoodleBusy(false)
    }
  }

  const reconnectMoodle = () => {
    try {
      clearMoodleToken()
      setMoodleConnected(false)
      setMoodleLoginOpen(true)
      setMoodleError('')
    } catch {
      setMoodleError('serviço não respondeu')
    }
  }

  const onPhoto = async (file?: File) => {
    if (!file || photoBusy) return
    setPhotoBusy(true)
    setPhotoError('')
    try {
      const drafts = await analyzeFacultySchedulePhoto(file)
      if (drafts.length === 0) {
        toast('Não encontrei aulas legíveis nessa foto. Você pode cadastrá-las manualmente.')
      } else {
        setPhotoReview(drafts)
      }
    } catch (error) {
      toast(`error: ${error instanceof Error ? error.message : 'falha ao analisar a foto.'}`)
    } finally {
      setPhotoBusy(false)
      if (photoInput.current) photoInput.current.value = ''
      if (cameraInput.current) cameraInput.current.value = ''
    }
  }

  const confirmPhotoReview = async () => {
    if (!photoReview) return
    setPhotoError('')
    const invalid = photoReview.some((draft) =>
      !draft.courseName.trim() ||
      draft.dayOfWeek === null ||
      !TIME_RE.test(draft.startTime) ||
      !TIME_RE.test(draft.endTime) ||
      draft.endTime <= draft.startTime ||
      !draft.room.trim(),
    )
    if (invalid) {
      setPhotoError('Revise disciplina, dia, horários e sala de todas as aulas antes de confirmar.')
      return
    }

    const courses = [...data.courses]
    const classes = [...data.classes]
    for (const draft of photoReview) {
      if (draft.dayOfWeek === null) {
        setPhotoError('Selecione o dia da semana de todas as aulas antes de confirmar.')
        return
      }
      const courseName = draft.courseName.trim()
      let course = courses.find((item) => item.name.toLocaleLowerCase() === courseName.toLocaleLowerCase())
      if (!course) {
        course = { id: uid(), name: courseName, passingAverage: 60 }
        courses.push(course)
      }
      classes.push({
        id: uid(),
        courseId: course.id,
        dayOfWeek: draft.dayOfWeek,
        startTime: draft.startTime,
        endTime: draft.endTime,
        room: draft.room.trim(),
        professor: draft.professor.trim() || undefined,
      })
    }
    if (await persist({ ...data, courses, classes })) {
      setPhotoReview(null)
      toast(`${photoReview.length} aula(s) confirmada(s).`)
    }
  }

  const weekdayClasses = DAY_ORDER.map((day) => ({
    day,
    classes: data.classes
      .filter((facultyClass) => facultyClass.dayOfWeek === day)
      .sort((a, b) => a.startTime.localeCompare(b.startTime)),
  })).filter((group) => group.classes.length > 0)

  const qaHasData =
    qaCache.disciplines.length > 0 ||
    qaCache.boletim.length > 0 ||
    qaCache.schedule.length > 0 ||
    qaCache.todayClasses.length > 0 ||
    qaCache.timeline.length > 0

  const moodleHasData = Boolean(
    moodleCache.lastSyncedAt ||
      moodleCache.courses.length > 0 ||
      moodleCache.events.length > 0 ||
      moodleCache.assignments.length > 0,
  )

  return (
    <>
      <PromptTitle
        path="~/faculdade"
        rightSlot={
          <button type="button" className="small" style={{ minHeight: 44 }} onClick={() => openCourseEditor()}>
            + disciplina
          </button>
        }
      />

      <Seg
        value={facultyTab}
        onChange={setFacultyTab}
        options={[
          ['ava', 'AVA'],
          ['qacademico', 'Q-Acadêmico'],
          ['horario', 'Horário'],
          ['notas', 'Notas & Prazos'],
        ]}
      />

      {facultyTab === 'qacademico' && (
      <section className="card stack">
        <div className="row between" style={{ gap: 8, flexWrap: 'wrap' }}>
          <b>Q-Acadêmico (IFES)</b>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <a
              href={QACADEMICO_DASHBOARD_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="btn small"
            >
              abrir portal ↗
            </a>
            <button type="button" className="small" onClick={() => qaHarRef.current?.click()}>
              importar .har
            </button>
            <input
              ref={qaHarRef}
              type="file"
              accept=".har,application/json"
              hidden
              onChange={(event) => void handleImportHar(event.target.files?.[0])}
            />
            {qaConnected && (
              <button type="button" className="small" onClick={disconnectQAcademico}>
                reconectar
              </button>
            )}
          </div>
        </div>
        {(qaConnected || qaHasData) ? (
          <>
            <div className="row between" style={{ gap: 8, flexWrap: 'wrap' }}>
              <div className="small muted">
                {qaCache.student ? `${qaCache.student.nome} (${qaCache.student.matricula})` : 'Dados carregados.'}
                {qaCache.syncedAt
                  ? ` Atualizado em: ${new Date(qaCache.syncedAt).toLocaleString('pt-BR')}.`
                  : ''}
              </div>
              {qaConnected ? (
                <button type="button" className="primary small" disabled={qaSyncBusy} onClick={() => void refreshQAcademicoData(true)}>
                  {qaSyncBusy ? 'atualizando faltas...' : 'Atualizar faltas'}
                </button>
              ) : (
                <button type="button" className="small" onClick={() => setQaLoginOpen((v) => !v)}>
                  {qaLoginOpen ? 'ocultar login' : 'conectar sessão'}
                </button>
              )}
            </div>
            {qaError && <div className="small red" role="alert">{qaError}</div>}

            {qaAttendanceAlerts.length > 0 && (
              <div className="small red" role="alert">
                Alerta de faltas: {qaAttendanceAlerts.map((d) => `${d.name} (${d.faltasRestante <= 0 ? 'limite atingido' : `restam ${d.faltasRestante}`})`).join(' · ')}
              </div>
            )}

            <Seg
              value={qaTab}
              onChange={setQaTab}
              options={[
                ['faltas', 'Faltas & Hoje'],
                ['boletim', 'Boletim'],
                ['horario', 'Horário'],
                ['atalhos', 'Atalhos'],
              ]}
            />

            {qaTab === 'faltas' && (
              <>
                <b>Aulas de hoje (Q-Acadêmico)</b>
            {qaCache.todayClasses.length === 0 ? (
              <div className="small muted">Nenhuma aula oficial registrada para hoje.</div>
            ) : (
              qaCache.todayClasses.map((aula) => (
                <div key={aula.idAulaMinistrada || `${aula.disciplina}-${aula.horarioInicio}`} className="faculty-item">
                  <div className="grow">
                    <b>{aula.disciplina}</b>
                    <div className="small muted">
                      {aula.horarioInicio}–{aula.horarioFim} · {aula.sala || 'Sala não informada'}
                      {aula.professor ? ` · ${aula.professor}` : ''}
                      {aula.aberta ? ' · Em andamento' : aula.encerrada ? ' · Encerrada' : ''}
                    </div>
                  </div>
                </div>
              ))
            )}

            <div className="row between" style={{ gap: 8, flexWrap: 'wrap' }}>
              <b>Frequência e faltas por disciplina</b>
              <div className="row small muted" style={{ gap: 10, flexWrap: 'wrap' }}>
                <span><i style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 2, background: 'var(--green, #3fb950)', marginRight: 4 }} />Presença</span>
                <span><i style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 2, background: 'var(--red, #e5534b)', marginRight: 4 }} />Faltas</span>
                <span><i style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 2, background: 'var(--accent, #b89b5e)', marginRight: 4 }} />Abonadas</span>
                <span><i style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 2, background: 'var(--yellow, #d29922)', marginRight: 4 }} />Pendentes</span>
                <span><i style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 2, background: 'var(--muted-dim, #555)', marginRight: 4 }} />Futuras</span>
              </div>
            </div>
            {qaCache.disciplines.length === 0 ? (
              <div className="small muted">Clique em "Atualizar faltas" para carregar suas disciplinas e frequência.</div>
            ) : (
              qaCache.disciplines.map((disc) => {
                const totalSeg = Math.max(
                  1,
                  disc.presencas + disc.faltas + disc.faltasAbonadas + disc.aulasPendentes + disc.aulasFuturas,
                )
                const segs = [
                  { key: 'presencas', value: disc.presencas, color: 'var(--green, #3fb950)', label: 'presenças' },
                  { key: 'faltas', value: disc.faltas, color: 'var(--red, #e5534b)', label: 'faltas' },
                  { key: 'abonadas', value: disc.faltasAbonadas, color: 'var(--accent, #b89b5e)', label: 'abonadas' },
                  { key: 'pendentes', value: disc.aulasPendentes, color: 'var(--yellow, #d29922)', label: 'pendentes' },
                  { key: 'futuras', value: disc.aulasFuturas, color: 'var(--muted-dim, #555)', label: 'futuras' },
                ]
                return (
                  <div key={disc.id} className="faculty-item">
                    <div className="grow stack" style={{ gap: 5 }}>
                      <div className="row between" style={{ gap: 8, flexWrap: 'wrap' }}>
                        <b>{disc.name}</b>
                        <span className={`small ${disc.overAbsenceLimit ? 'red' : disc.nearAbsenceLimit ? 'yellow' : 'muted'}`}>
                          {disc.percentualPresencaAtual.toFixed(1)}% · {disc.faltas}/{disc.maxNFaltas} faltas
                          {disc.overAbsenceLimit
                            ? ' (limite excedido)'
                            : ` (restam ${disc.faltasRestante})`}
                        </span>
                      </div>
                      <div
                        aria-label={`Frequência ${disc.percentualPresencaAtual.toFixed(1)}%, ${disc.presencas} presenças, ${disc.faltas} faltas, ${disc.faltasAbonadas} abonadas, ${disc.aulasPendentes} pendentes, ${disc.aulasFuturas} futuras`}
                        style={{
                          display: 'flex',
                          height: 7,
                          borderRadius: 4,
                          background: 'var(--bg-2, #222)',
                          overflow: 'hidden',
                          gap: 1,
                        }}
                      >
                        {segs.filter((s) => s.value > 0).map((s) => (
                          <div
                            key={s.key}
                            title={`${s.value} ${s.label}`}
                            style={{
                              width: `${(s.value / totalSeg) * 100}%`,
                              height: '100%',
                              background: s.color,
                            }}
                          />
                        ))}
                      </div>
                      <div className="row small muted" style={{ gap: 10, flexWrap: 'wrap' }}>
                        <span>{disc.presencas} pres.</span>
                        <span>{disc.faltas} faltas</span>
                        {disc.faltasAbonadas > 0 && <span>{disc.faltasAbonadas} abon.</span>}
                        {disc.aulasPendentes > 0 && <span>{disc.aulasPendentes} pend.</span>}
                        {disc.aulasFuturas > 0 && <span>{disc.aulasFuturas} fut.</span>}
                      </div>
                    </div>
                  </div>
                )
              })
            )}

            <b>Timeline dos professores</b>
            {qaCache.timeline.length === 0 ? (
              <div className="small muted">Nenhum aviso recente na Timeline.</div>
            ) : (
              qaCache.timeline.slice(0, 5).map((msg) => {
                const msgDeadlines = qaDetectedDeadlines.filter((d) => d.messageId === msg.id)
                return (
                  <div key={msg.id} className="faculty-item">
                    <div className="grow stack" style={{ gap: 4 }}>
                      <b>{msg.assunto || 'Aviso'}</b>
                      <div className="small muted">
                        {msg.nomeRemetente} · {msg.dataEnvio ? new Date(msg.dataEnvio).toLocaleDateString('pt-BR') : ''}
                      </div>
                      <div className="small">{msg.conteudo.slice(0, 220)}{msg.conteudo.length > 220 ? '…' : ''}</div>
                      {msgDeadlines.length > 0 && (
                        <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
                          {msgDeadlines.map((dl) => (
                            <button
                              key={dl.key}
                              type="button"
                              className="small"
                              onClick={() => void importTimelineDeadline(dl)}
                            >
                              + importar {dl.type} ({dl.date})
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )
              })
            )}
              </>
            )}

            {qaTab === 'boletim' && (
              <>
                <div className="row between" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <b>Boletim {qaCache.period ? `(${qaCache.period.anoLetivo}/${qaCache.period.periodoLetivo})` : ''}</b>
                  <a
                    href="https://academico.ifes.edu.br/webapp/consulta_dados_alunos"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn small"
                  >
                    ver no portal ↗
                  </a>
                </div>
                {qaCache.boletim.length === 0 ? (
                  <div className="small muted">Nenhuma disciplina carregada no boletim. Clique em "Atualizar faltas" para sincronizar.</div>
                ) : (
                  qaCache.boletim.map((item) => {
                    const sitUpper = item.situacaoDisciplina.toUpperCase()
                    const sitClass = sitUpper.includes('REPROV')
                      ? 'red'
                      : sitUpper.includes('APROV')
                        ? 'green'
                        : 'muted'
                    return (
                      <div key={item.idDiario} className="faculty-item">
                        <div className="grow stack" style={{ gap: 4 }}>
                          <div className="row between" style={{ gap: 8, flexWrap: 'wrap' }}>
                            <b>{item.descricao}</b>
                            <span className={`small ${sitClass}`}>
                              {item.situacaoDisciplina || 'CURSANDO'}
                              {item.percentualFrequencia ? ` · ${item.percentualFrequencia}` : ''}
                            </span>
                          </div>
                          <div className="small muted">
                            {item.sigla ? `${item.sigla} · ` : ''}{item.professor || 'Docente não informado'}
                          </div>
                          {item.etapas.length > 0 && (
                            <div className="row small" style={{ gap: 8, flexWrap: 'wrap' }}>
                              {item.etapas.map((et) => (
                                <span key={`${item.idDiario}-${et.sigla || et.descricao}`} className="chip">
                                  {et.sigla || et.descricao}: <b>{et.nota !== null ? et.nota.toFixed(1) : '—'}</b>
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    )
                  })
                )}
              </>
            )}

            {qaTab === 'horario' && (
              <>
                <div className="row between" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <b>Horário Individual {qaCache.period ? `(${qaCache.period.anoLetivo}/${qaCache.period.periodoLetivo})` : ''}</b>
                  <a
                    href="https://academico.ifes.edu.br/webapp/horario_individual"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn small"
                  >
                    ver no portal ↗
                  </a>
                </div>
                {qaScheduleByDay.length === 0 ? (
                  <div className="small muted">Nenhum horário oficial carregado. Clique em "Atualizar faltas" para sincronizar.</div>
                ) : (
                  qaScheduleByDay.map((dayGroup) => (
                    <div key={dayGroup.diaSem} className="stack" style={{ gap: 6 }}>
                      <div className="small muted" style={{ fontWeight: 600 }}>{dayGroup.label}</div>
                      {dayGroup.slots.map((slot, idx) => (
                        <div key={`${dayGroup.diaSem}-${slot.horaInicio}-${slot.siglaDisciplina}-${idx}`} className="faculty-item">
                          <div className="grow">
                            <b>{slot.descDisciplina}</b>
                            <div className="small muted">
                              {slot.horaInicio}–{slot.horaFinal} · {slot.descSala || slot.siglaSala || 'Sala não informada'}
                              {slot.siglaTurma ? ` · ${slot.siglaTurma}` : ''}
                              {slot.nomeProfessor ? ` · ${slot.nomeProfessor}` : ''}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  ))
                )}
              </>
            )}

            {qaTab === 'atalhos' && (
              <>
                <b>Atalhos do Q-Acadêmico</b>
                <div className="grid2">
                  {QACADEMICO_SHORTCUTS.map((sc) => (
                    <a
                      key={sc.url}
                      href={sc.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn small"
                      style={{ justifyContent: 'space-between' }}
                    >
                      <span>{sc.label}</span>
                      <span className="muted">↗</span>
                    </a>
                  ))}
                </div>
              </>
            )}
          </>
        ) : (
          <div className="small muted">
            Importe o <code>.har</code> exportado do portal (ou conecte abaixo) para sincronizar faltas, aulas do dia, boletim e horário entre PC e celular.
          </div>
        )}

        {!qaConnected && !qaHasData && !qaLoginOpen && (
          <button type="button" className="small" onClick={() => setQaLoginOpen(true)}>
            conectar ao Q-Acadêmico
          </button>
        )}

        {!qaConnected && qaLoginOpen && (
          <form className="stack" autoComplete="off" onSubmit={(event) => void connectQAcademico(event)}>
                <div className="row" style={{ gap: 8 }}>
                  <button
                    type="button"
                    className={`small ${qaAuthMode === 'credentials' ? 'primary' : ''}`}
                    onClick={() => setQaAuthMode('credentials')}
                  >
                    Matrícula e senha
                  </button>
                  <button
                    type="button"
                    className={`small ${qaAuthMode === 'cookie' ? 'primary' : ''}`}
                    onClick={() => setQaAuthMode('cookie')}
                  >
                    Cookie de sessão
                  </button>
                </div>
                {qaAuthMode === 'credentials' ? (
                  <>
                    <label className="f">
                      Matrícula Q-Acadêmico
                      <input
                        type="text"
                        autoComplete="off"
                        value={qaUsername}
                        onChange={(event) => setQaUsername(event.target.value)}
                        required
                      />
                    </label>
                    <label className="f">
                      Senha Q-Acadêmico (não é salva)
                      <input
                        type="password"
                        name="qacademico-password"
                        autoComplete="off"
                        value={qaPassword}
                        onChange={(event) => setQaPassword(event.target.value)}
                        required
                      />
                    </label>
                  </>
                ) : (
                  <div className="stack" style={{ gap: 6 }}>
                    <label className="f">
                      Cookie de sessão (ASPSESSIONID... / navegador)
                      <input
                        type="password"
                        autoComplete="off"
                        value={qaCookie}
                        onChange={(event) => setQaCookie(event.target.value)}
                        placeholder="ASPSESSIONID...=...; __uzma=..."
                        required
                      />
                    </label>
                    <div className="small muted">
                      O portal do IFES usa proteção anti-bot no login direto. Entre pelo botão <b>abrir portal ↗</b> no navegador e cole o cabeçalho <code>Cookie</code> de uma requisição em <code>academico.ifes.edu.br/webapp/</code> (DevTools → Network).
                    </div>
                  </div>
                )}
                {qaError && <div className="small red" role="alert">{qaError}</div>}
                <button type="submit" className="primary block" disabled={qaBusy} style={{ minHeight: 44 }}>
                  {qaBusy ? 'conectando...' : 'conectar'}
                </button>
              </form>
        )}
      </section>
      )}

      {facultyTab === 'ava' && (
      <section className="card stack">
        <div className="row between">
          <b>AVA (Cefor · IFES)</b>
          <div className="row" style={{ gap: 8 }}>
            {moodleConnected ? (
              <button type="button" className="small" onClick={reconnectMoodle}>
                trocar conta
              </button>
            ) : (
              <button type="button" className="small" onClick={() => setMoodleLoginOpen((v) => !v)}>
                {moodleLoginOpen ? 'ocultar login' : 'conectar'}
              </button>
            )}
          </div>
        </div>
        {!moodleConnected && moodleLoginOpen && (
          <form className="stack" autoComplete="off" onSubmit={(event) => void connectMoodle(event)}>
            <label className="f">
              Endereço base do Moodle
              <input
                type="url"
                autoComplete="off"
                value={moodleBaseUrl}
                onChange={(event) => setMoodleBaseUrl(event.target.value)}
                placeholder={MOODLE_BASE_URL}
                required
              />
            </label>
            <label className="f">
              Usuário AVA
              <input
                type="text"
                autoComplete="off"
                value={moodleUsername}
                onChange={(event) => setMoodleUsername(event.target.value)}
                required
              />
            </label>
            <label className="f">
              Senha AVA
              <input
                ref={moodlePasswordInput}
                type="password"
                name="moodle-password"
                autoComplete="off"
                value={moodlePassword}
                onChange={(event) => setMoodlePassword(event.target.value)}
                required
              />
            </label>
            {moodleError && <div className="small red" role="alert">{moodleError}</div>}
            <button type="submit" className="primary block" disabled={moodleBusy} style={{ minHeight: 44 }}>
              {moodleBusy ? 'conectando...' : 'conectar'}
            </button>
          </form>
        )}
        {(moodleConnected || moodleHasData) ? (
          <>
            <div className="row between" style={{ gap: 8, flexWrap: 'wrap' }}>
              <div className="small muted">
                {moodleConnected ? 'Conectado neste aparelho.' : 'Sincronizado automaticamente.'}
                {moodleCache.lastSyncedAt
                  ? ` Última sincronização: ${new Date(moodleCache.lastSyncedAt).toLocaleString('pt-BR')}.`
                  : ''}
              </div>
              {moodleConnected && (
                <button type="button" className="small" disabled={moodleDataBusy} onClick={() => void refreshMoodleData()}>
                  {moodleDataBusy ? 'sincronizando...' : 'Sincronizar AVA'}
                </button>
              )}
            </div>
            {moodleError && <div className="small red" role="alert">{moodleError}</div>}
            <b>Disciplinas no AVA</b>
            <label className="row small">
              <input
                type="checkbox"
                style={{ width: 24, minHeight: 24 }}
                checked={showPastMoodleCourses}
                onChange={(event) => setShowPastMoodleCourses(event.target.checked)}
              />
              Mostrar semestres anteriores
            </label>
            {visibleMoodleCourses.length === 0 ? (
              <div className="small muted">
                {showPastMoodleCourses
                  ? 'Nenhuma disciplina encontrada.'
                  : 'Nenhuma disciplina encontrada neste semestre.'}
              </div>
            ) : (
              visibleMoodleCourses.map((course) => (
                <div key={course.id} className="faculty-item">
                  <div className="grow">
                    <b>{course.fullname}</b>
                    {course.shortname && <div className="small muted">{course.shortname}</div>}
                  </div>
                </div>
              ))
            )}
            <b>Próximos prazos e entregas</b>
            {moodleDeadlinesWarning && (
              <div className="small muted" role="status">{moodleDeadlinesWarning}</div>
            )}
            {moodleCache.events.length === 0 ? (
              <div className="small muted">Nenhum prazo próximo encontrado.</div>
            ) : (
              moodleCache.events
                .slice()
                .sort((a, b) => (a.timesort ?? a.timestart ?? 0) - (b.timesort ?? b.timestart ?? 0))
                .map((event) => (
                  <div key={event.id} className="faculty-item">
                    <div className="grow">
                      <b>{event.name}</b>
                      <div className="small muted">
                        {formatMoodleEventDate(event)}
                        {event.courseid
                          ? ` · ${moodleCache.courses.find((course) => course.id === event.courseid)?.fullname ?? 'Disciplina do AVA'}`
                          : ''}
                      </div>
                    </div>
                  </div>
                ))
            )}
          </>
        ) : (
          <div className="small muted">
            Nenhum dado do AVA sincronizado ainda. Aguarde a sincronização automática ou clique em <b>conectar</b> acima.
          </div>
        )}
      </section>
      )}

      {facultyTab === 'horario' && (
      <section className="card stack">
        <div className="row between">
          <b>Horário das aulas</b>
          <div className="faculty-actions">
            <button type="button" className="small" style={{ minHeight: 44 }} disabled={photoBusy} onClick={() => photoInput.current?.click()}>
              galeria / arquivo
            </button>
            <button type="button" className="small" style={{ minHeight: 44 }} disabled={photoBusy} onClick={() => cameraInput.current?.click()}>
              câmera
            </button>
            <button type="button" className="small" style={{ minHeight: 44 }} onClick={() => openClassEditor()}>
              + aula
            </button>
          </div>
        </div>
        <input
          ref={photoInput}
          type="file"
          accept="image/*"
          hidden
          style={{ display: 'none' }}
          onChange={(event) => void onPhoto(event.target.files?.[0])}
        />
        <input
          ref={cameraInput}
          type="file"
          accept="image/*"
          capture="environment"
          hidden
          style={{ display: 'none' }}
          onChange={(event) => void onPhoto(event.target.files?.[0])}
        />
        {weekdayClasses.length === 0 ? (
          <div className="small muted">Nenhuma aula cadastrada. Adicione uma aula ou fotografe a grade.</div>
        ) : (
          weekdayClasses.map(({ day, classes }) => (
            <div key={day}>
              <div className="faculty-day-heading">{FACULTY_WEEKDAYS[day]}</div>
              {classes.map((facultyClass) => (
                <div key={facultyClass.id} className="faculty-item">
                  <div className="grow">
                    <b>{courseById.get(facultyClass.courseId)?.name ?? 'Disciplina removida'}</b>
                    <div className="small muted">
                      {formatTimeRange(facultyClass.startTime, facultyClass.endTime)} · {facultyClass.room}
                      {facultyClass.professor ? ` · ${facultyClass.professor}` : ''}
                    </div>
                  </div>
                  <div className="faculty-row-actions">
                    <button type="button" className="ghost small" aria-label="Editar aula" onClick={() => openClassEditor(facultyClass)}>editar</button>
                    <button type="button" className="ghost small" aria-label="Remover aula" onClick={() => void removeClass(facultyClass.id)}>remover</button>
                  </div>
                </div>
              ))}
            </div>
          ))
        )}
      </section>
      )}

      {facultyTab === 'notas' && (
      <>
      <section className="card stack">
        <div className="row between">
          <b>Provas e prazos</b>
          <button type="button" className="small" style={{ minHeight: 44 }} onClick={() => openDeadlineEditor()}>
            + prazo
          </button>
        </div>
        {displayDeadlines.length === 0 ? (
          <div className="small muted">Nenhuma prova, lista ou trabalho cadastrado.</div>
        ) : (
          displayDeadlines.map((deadline) => {
            const manualDeadline = deadline.manualDeadline
            return (
              <div
                key={`${deadline.source}-${deadline.id}`}
                className={`faculty-item${deadline.status === 'feito' ? ' faculty-done' : ''}`}
              >
                <div className="grow">
                  <b>{deadline.name}</b>
                  {deadline.source === 'ava' && (
                    <span className="chip" style={{ marginLeft: 8 }} aria-label="Origem: AVA">AVA</span>
                  )}
                  <div className="small muted">
                    {formatDate(deadline.date)} às {deadline.time} · {deadline.status}
                    {!manualDeadline && deadline.courseName ? ` · ${deadline.courseName}` : ''}
                    {manualDeadline?.reminderIds?.length ? ' · push agendado' : ''}
                  </div>
                </div>
                {manualDeadline && (
                  <div className="faculty-row-actions">
                    <button
                      type="button"
                      className="ghost small"
                      aria-label={deadline.status === 'feito' ? 'Marcar como pendente' : 'Marcar como feito'}
                      onClick={() => void toggleDeadlineStatus(manualDeadline)}
                    >
                      {deadline.status === 'feito' ? 'reabrir' : 'feito'}
                    </button>
                    <button
                      type="button"
                      className="ghost small"
                      aria-label="Editar prazo"
                      onClick={() => openDeadlineEditor(manualDeadline)}
                    >
                      editar
                    </button>
                    <button
                      type="button"
                      className="ghost small"
                      aria-label="Remover prazo"
                      onClick={() => void removeDeadline(manualDeadline.id)}
                    >
                      remover
                    </button>
                  </div>
                )}
              </div>
            )
          })
        )}
      </section>

      <section className="card stack">
        <div className="row between">
          <b>Notas e média</b>
          <button type="button" className="small" style={{ minHeight: 44 }} onClick={() => openCourseEditor()}>
            + disciplina
          </button>
        </div>
        {data.courses.length === 0 ? (
          <div className="small muted">Cadastre uma disciplina para registrar avaliações e calcular a média.</div>
        ) : (
          data.courses.map((course) => {
            const assessments = assessmentsByCourse.get(course.id) ?? []
            const progress = calculateFacultyGradeProgress(assessments, course.passingAverage)
            return (
              <div key={course.id} className="faculty-course">
                <div className="row between">
                  <div>
                    <b>{course.name}</b>
                    <div className="small muted">Média mínima: {course.passingAverage}</div>
                  </div>
                  <div className="faculty-row-actions">
                    <button type="button" className="ghost small" aria-label={`Editar ${course.name}`} onClick={() => openCourseEditor(course)}>editar</button>
                    <button type="button" className="ghost small" aria-label={`Remover ${course.name}`} onClick={() => void removeCourse(course)}>remover</button>
                  </div>
                </div>
                <div className="small" style={{ marginTop: 8 }}>
                  Média atual: <b>{progress.currentAverage === null ? 'sem notas' : progress.currentAverage.toFixed(1)}</b>
                  {' · '}Pontos garantidos: <b>{progress.pointsGuaranteed.toFixed(1)}</b>
                </div>
                {progress.status === 'no-assessments' && <div className="small muted">Cadastre avaliações para calcular a média.</div>}
                {progress.status === 'in-progress' && (
                  <div className="small muted">
                    Nota média necessária nas avaliações restantes: <b>{progress.requiredAverage?.toFixed(1)}</b>
                  </div>
                )}
                {progress.status === 'passed' && <div className="small green">Média mínima atingida; você já passou.</div>}
                {progress.status === 'recovery-needed' && (
                  <div className="small amber">
                    {progress.recoveryAtBestPossible
                      ? `Mesmo com 100 nas avaliações restantes, precisa de ${progress.recoveryScoreNeeded?.toFixed(1)} na recuperação.`
                      : `Precisa de ${progress.recoveryScoreNeeded?.toFixed(1)} na recuperação.`}
                  </div>
                )}
                {progress.status === 'impossible' && (
                  <div className="small amber">Não é mais possível atingir a média mínima, mesmo com 100 nas avaliações restantes e na recuperação.</div>
                )}
                {assessments.map((assessment) => (
                  <div key={assessment.id} className="faculty-item">
                    <div className="grow small">
                      {assessment.name} · peso {assessment.weight}
                      <div className="muted">{assessment.grade === undefined ? 'sem nota' : `Nota: ${assessment.grade}`}</div>
                    </div>
                    <div className="faculty-row-actions">
                      <button type="button" className="ghost small" aria-label="Editar avaliação" onClick={() => openAssessmentEditor(course.id, assessment)}>editar</button>
                      <button type="button" className="ghost small" aria-label="Remover avaliação" onClick={() => void removeAssessment(assessment.id)}>remover</button>
                    </div>
                  </div>
                ))}
                <button type="button" className="small" style={{ minHeight: 44 }} onClick={() => openAssessmentEditor(course.id)}>
                  + avaliação
                </button>
              </div>
            )
          })
        )}
      </section>
      </>
      )}

      {editor && (
        <Sheet
          title={
            editor.kind === 'course'
              ? editor.id ? 'Editar disciplina' : 'Nova disciplina'
              : editor.kind === 'class'
                ? editor.id ? 'Editar aula' : 'Nova aula'
                : editor.kind === 'deadline'
                  ? editor.id ? 'Editar prazo' : 'Novo prazo'
                  : editor.id ? 'Editar avaliação' : 'Nova avaliação'
          }
          onClose={() => setEditor(null)}
        >
          <div className="stack">
            {editor.kind === 'course' && (
              <>
                <Field label="Disciplina" value={editor.name} onChange={(name) => setEditor({ ...editor, name })} placeholder="Ex.: Cálculo II" />
                <Field
                  label="Média mínima para passar (0–100)"
                  value={editor.passingAverage}
                  onChange={(passingAverage) => setEditor({ ...editor, passingAverage })}
                  type="number"
                  mode="decimal"
                />
              </>
            )}
            {editor.kind === 'class' && (
              <>
                <label className="f">Disciplina
                  <select value={editor.courseId} onChange={(event) => setEditor({ ...editor, courseId: event.target.value })}>
                    {data.courses.map((course) => <option key={course.id} value={course.id}>{course.name}</option>)}
                  </select>
                </label>
                <label className="f">Dia da semana
                  <select value={editor.dayOfWeek} onChange={(event) => setEditor({ ...editor, dayOfWeek: event.target.value })}>
                    {FACULTY_WEEKDAYS.map((day, index) => <option key={day} value={index}>{day}</option>)}
                  </select>
                </label>
                <div className="grid2">
                  <Field label="Início" value={editor.startTime} onChange={(startTime) => setEditor({ ...editor, startTime })} type="time" />
                  <Field label="Fim" value={editor.endTime} onChange={(endTime) => setEditor({ ...editor, endTime })} type="time" />
                </div>
                <Field label="Sala" value={editor.room} onChange={(room) => setEditor({ ...editor, room })} />
                <Field label="Professor (opcional)" value={editor.professor} onChange={(professor) => setEditor({ ...editor, professor })} />
              </>
            )}
            {editor.kind === 'deadline' && (
              <>
                <label className="f">Disciplina
                  <select value={editor.courseId} onChange={(event) => setEditor({ ...editor, courseId: event.target.value })}>
                    {data.courses.map((course) => <option key={course.id} value={course.id}>{course.name}</option>)}
                  </select>
                </label>
                <label className="f">Tipo
                  <select value={editor.type} onChange={(event) => setEditor({ ...editor, type: event.target.value as FacultyEventType })}>
                    {EVENT_TYPES.map((type) => <option key={type} value={type}>{eventLabel(type)}</option>)}
                  </select>
                </label>
                <div className="grid2">
                  <Field label="Data" value={editor.date} onChange={(date) => setEditor({ ...editor, date })} type="date" />
                  <Field label="Horário" value={editor.time} onChange={(time) => setEditor({ ...editor, time })} type="time" />
                </div>
                <label className="f">Status
                  <select value={editor.status} onChange={(event) => setEditor({ ...editor, status: event.target.value as 'pendente' | 'feito' })}>
                    <option value="pendente">Pendente</option>
                    <option value="feito">Feito</option>
                  </select>
                </label>
              </>
            )}
            {editor.kind === 'assessment' && (
              <>
                <Field label="Avaliação" value={editor.name} onChange={(name) => setEditor({ ...editor, name })} placeholder="Ex.: Prova 1" />
                <div className="grid2">
                  <Field label="Peso" value={editor.weight} onChange={(weight) => setEditor({ ...editor, weight })} type="number" mode="decimal" />
                  <Field label="Nota (opcional)" value={editor.grade} onChange={(grade) => setEditor({ ...editor, grade })} type="number" mode="decimal" />
                </div>
              </>
            )}
            {editorError && <div className="small red" role="alert">{editorError}</div>}
            <button type="button" className="primary block" style={{ minHeight: 44 }} onClick={() => void saveEditor()}>
              salvar
            </button>
          </div>
        </Sheet>
      )}

      {photoReview && (
        <Sheet title="Revisar horário lido" onClose={() => setPhotoReview(null)}>
          <div className="stack">
            <div className="small muted">Confira e corrija os campos antes de salvar a grade.</div>
            {photoReview.map((draft, index) => (
              <div key={draft.id} className="card stack">
                <div className="small muted">Aula {index + 1}</div>
                <Field
                  label="Disciplina"
                  value={draft.courseName}
                  onChange={(courseName) => setPhotoReview((current) => current?.map((row, i) => i === index ? { ...row, courseName } : row) ?? null)}
                />
                <label className="f">Dia
                  <select
                    value={draft.dayOfWeek === null ? '' : String(draft.dayOfWeek)}
                    onChange={(event) => setPhotoReview((current) => current?.map((row, i) => i === index ? { ...row, dayOfWeek: event.target.value === '' ? null : Number(event.target.value) } : row) ?? null)}
                  >
                    <option value="">Selecione o dia</option>
                    {FACULTY_WEEKDAYS.map((day, dayIndex) => <option key={day} value={dayIndex}>{day}</option>)}
                  </select>
                </label>
                <div className="grid2">
                  <Field label="Início" value={draft.startTime} onChange={(startTime) => setPhotoReview((current) => current?.map((row, i) => i === index ? { ...row, startTime } : row) ?? null)} type="time" />
                  <Field label="Fim" value={draft.endTime} onChange={(endTime) => setPhotoReview((current) => current?.map((row, i) => i === index ? { ...row, endTime } : row) ?? null)} type="time" />
                </div>
                <Field label="Sala" value={draft.room} onChange={(room) => setPhotoReview((current) => current?.map((row, i) => i === index ? { ...row, room } : row) ?? null)} />
                <Field label="Professor (opcional)" value={draft.professor} onChange={(professor) => setPhotoReview((current) => current?.map((row, i) => i === index ? { ...row, professor } : row) ?? null)} />
              </div>
            ))}
            {photoError && <div className="small red" role="alert">{photoError}</div>}
            <button type="button" className="primary block" style={{ minHeight: 44 }} onClick={() => void confirmPhotoReview()}>
              confirmar todas as aulas
            </button>
          </div>
        </Sheet>
      )}
    </>
  )
}
