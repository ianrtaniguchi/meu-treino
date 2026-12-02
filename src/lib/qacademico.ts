import { ASSISTANT_WORKER_URL } from '../assistantConfig'
import { getFirebaseAuth } from '../data/sync'
import type { FacultyEventType } from './faculty'

export const QACADEMICO_SESSION_INVALID_EVENT = 'meu-treino:qacademico-session-invalid'
const QACADEMICO_REQUEST_TIMEOUT_MS = 20_000

interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export interface QAcademicoRequestOptions {
  uid?: string | null
  fetcher?: typeof fetch
  getIdToken?: () => Promise<string | null>
  storage?: StorageLike
  workerUrl?: string
}

export interface QAcademicoStudent {
  matricula: string
  nome: string
  curso: string
}

export interface QAcademicoPeriod {
  anoLetivo: number
  periodoLetivo: number
}

export interface QAcademicoDiscipline {
  id: number
  name: string
  professors: string
  cargaHoraria: number
  percentualPresencaExigida: number
  aulasObrigatorias: number
  aulasPlanejadas: number
  aulasRealizadas: number
  aulasPendentes: number
  aulasFuturas: number
  faltas: number
  faltasAbonadas: number
  maxNFaltas: number
  faltasRestante: number
  presencas: number
  percentualPresencaAtual: number
  nearAbsenceLimit: boolean
  overAbsenceLimit: boolean
}

export interface QAcademicoTodayClass {
  idAulaMinistrada: number
  idPauta: number
  disciplina: string
  turma: string
  professor: string
  horarioInicio: string
  horarioFim: string
  sala: string
  presencial: boolean
  aulaOnline: boolean
  linkAulaOnline: string | null
  encerrada: boolean
  aberta: boolean
  vaiAbrir: boolean
}

export interface QAcademicoScheduleSlot {
  diaSem: number
  descDiaSem: string
  horaInicio: string
  horaFinal: string
  siglaDisciplina: string
  descDisciplina: string
  nomeProfessor: string
  siglaSala: string
  descSala: string
  localizacaoSala: string
  siglaTurma: string
}

export interface QAcademicoTimelineMessage {
  id: number
  dataEnvio: string
  assunto: string
  conteudo: string
  nomeRemetente: string
  mensagemInstitucional: boolean
  lida: boolean
}

export interface QAcademicoBoletimEtapa {
  sigla: string
  descricao: string
  nota: number | null
  tipoMedia: string
}

export interface QAcademicoBoletimItem {
  idDiario: number
  sigla: string
  descricao: string
  professor: string
  percentualFrequencia: string
  situacaoDisciplina: string
  etapas: QAcademicoBoletimEtapa[]
}

export interface QAcademicoCache {
  syncedAt: string
  student: QAcademicoStudent | null
  period: QAcademicoPeriod | null
  disciplines: QAcademicoDiscipline[]
  todayClasses: QAcademicoTodayClass[]
  schedule: QAcademicoScheduleSlot[]
  timeline: QAcademicoTimelineMessage[]
  boletim: QAcademicoBoletimItem[]
}

export const EMPTY_QACADEMICO_CACHE: QAcademicoCache = {
  syncedAt: '',
  student: null,
  period: null,
  disciplines: [],
  todayClasses: [],
  schedule: [],
  timeline: [],
  boletim: [],
}

export interface DetectedTimelineDeadline {
  key: string
  messageId: number
  title: string
  courseHint: string
  date: string // YYYY-MM-DD
  time: string // HH:mm
  type: FacultyEventType
}

export class QAcademicoError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'QAcademicoError'
    this.code = code
  }
}

export function getQAcademicoSessionKey(uid?: string | null): string {
  const scope = uid && uid.trim() ? uid.trim() : 'anon'
  return `meu_treino_qacademico_session_v1_${scope}`
}

export function getQAcademicoCacheKey(uid?: string | null): string {
  const scope = uid && uid.trim() ? uid.trim() : 'anon'
  return `meu_treino_qacademico_cache_v1_${scope}`
}

function getStorage(storage?: StorageLike): StorageLike | null {
  if (storage) return storage
  if (typeof localStorage === 'undefined') return null
  return localStorage
}

export function readQAcademicoSessionToken(uid?: string | null, storage?: StorageLike): string | null {
  try {
    return getStorage(storage)?.getItem(getQAcademicoSessionKey(uid)) ?? null
  } catch {
    return null
  }
}

export function saveQAcademicoSessionToken(token: string, uid?: string | null, storage?: StorageLike): void {
  if (!token) return
  try {
    getStorage(storage)?.setItem(getQAcademicoSessionKey(uid), token)
  } catch {
    // ignore storage quota errors
  }
}

export function clearQAcademicoSessionToken(uid?: string | null, storage?: StorageLike): void {
  try {
    getStorage(storage)?.removeItem(getQAcademicoSessionKey(uid))
  } catch {
    // ignore
  }
}

export function readQAcademicoCache(uid?: string | null, storage?: StorageLike): QAcademicoCache {
  try {
    const raw = getStorage(storage)?.getItem(getQAcademicoCacheKey(uid))
    if (!raw) return EMPTY_QACADEMICO_CACHE
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return EMPTY_QACADEMICO_CACHE
    const p = parsed as Partial<QAcademicoCache>
    return {
      syncedAt: typeof p.syncedAt === 'string' ? p.syncedAt : '',
      student: p.student && typeof p.student === 'object' ? p.student : null,
      period: p.period && typeof p.period === 'object' ? p.period : null,
      disciplines: Array.isArray(p.disciplines) ? p.disciplines : [],
      todayClasses: Array.isArray(p.todayClasses) ? p.todayClasses : [],
      schedule: Array.isArray(p.schedule) ? p.schedule : [],
      timeline: Array.isArray(p.timeline) ? p.timeline : [],
      boletim: Array.isArray(p.boletim) ? p.boletim : [],
    }
  } catch {
    return EMPTY_QACADEMICO_CACHE
  }
}

export function saveQAcademicoCache(cache: QAcademicoCache, uid?: string | null, storage?: StorageLike): void {
  try {
    getStorage(storage)?.setItem(getQAcademicoCacheKey(uid), JSON.stringify(cache))
  } catch {
    // ignore storage quota errors
  }
}

async function defaultGetIdToken(): Promise<string | null> {
  const user = getFirebaseAuth().currentUser
  if (!user) return null
  return user.getIdToken()
}

function getWorkerBaseUrl(workerUrl?: string): string {
  const base = (workerUrl ?? ASSISTANT_WORKER_URL ?? '').trim().replace(/\/+$/, '')
  if (!base) throw new QAcademicoError('PORTAL_UNAVAILABLE', 'Worker de integração não configurado.')
  return base
}

async function postWorkerJson(
  path: string,
  body: Record<string, unknown>,
  options: QAcademicoRequestOptions,
): Promise<Record<string, unknown>> {
  const fetcher = options.fetcher ?? fetch
  const getIdToken = options.getIdToken ?? defaultGetIdToken
  const idToken = await getIdToken()
  if (!idToken) {
    throw new QAcademicoError('UNAUTHENTICATED', 'Faça login no app para conectar ao Q-Acadêmico.')
  }

  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), QACADEMICO_REQUEST_TIMEOUT_MS)

  try {
    const response = await fetcher(`${getWorkerBaseUrl(options.workerUrl)}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    })

    let data: unknown = null
    try {
      data = await response.json()
    } catch {
      throw new QAcademicoError('INVALID_RESPONSE', 'Resposta inválida do servidor de integração.')
    }

    const obj = data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : {}
    if (!response.ok || obj.ok === false) {
      const code = typeof obj.code === 'string' ? obj.code : response.status === 401 ? 'SESSION_EXPIRED' : 'PORTAL_UNAVAILABLE'
      const message =
        typeof obj.message === 'string'
          ? obj.message
          : typeof obj.error === 'string'
            ? obj.error
            : 'Não foi possível conectar ao Q-Acadêmico.'
      if (code === 'SESSION_EXPIRED' || response.status === 401) {
        clearQAcademicoSessionToken(options.uid, options.storage)
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent(QACADEMICO_SESSION_INVALID_EVENT))
        }
      }
      throw new QAcademicoError(code, message)
    }

    return obj
  } catch (err) {
    if (err instanceof QAcademicoError) throw err
    if ((err as Error)?.name === 'AbortError') {
      throw new QAcademicoError('TIMEOUT', 'Tempo limite ao conectar com o Q-Acadêmico.')
    }
    throw new QAcademicoError('PORTAL_UNAVAILABLE', 'Sem conexão com o servidor de integração.')
  } finally {
    clearTimeout(timeoutId)
  }
}

export async function loginQAcademico(
  input: { username?: string; password?: string; cookie?: string },
  options: QAcademicoRequestOptions = {},
): Promise<{ sessionToken: string; student: QAcademicoStudent }> {
  const payload = await postWorkerJson('/qacademico/login', input, options)
  const sessionToken = typeof payload.sessionToken === 'string' ? payload.sessionToken : ''
  const student = payload.student as QAcademicoStudent | undefined
  if (!sessionToken || !student) {
    throw new QAcademicoError('INVALID_RESPONSE', 'Sessão inválida retornada pelo servidor.')
  }
  saveQAcademicoSessionToken(sessionToken, options.uid, options.storage)
  return { sessionToken, student }
}

export async function syncQAcademico(options: QAcademicoRequestOptions = {}): Promise<QAcademicoCache> {
  const sessionToken = readQAcademicoSessionToken(options.uid, options.storage)
  if (!sessionToken) {
    throw new QAcademicoError('SESSION_EXPIRED', 'Conecte sua conta do Q-Acadêmico primeiro.')
  }

  const payload = await postWorkerJson('/qacademico/sync', { sessionToken }, options)
  if (typeof payload.sessionToken === 'string' && payload.sessionToken) {
    saveQAcademicoSessionToken(payload.sessionToken, options.uid, options.storage)
  }

  const cache: QAcademicoCache = {
    syncedAt: typeof payload.syncedAt === 'string' ? payload.syncedAt : new Date().toISOString(),
    student: (payload.student as QAcademicoStudent | null) ?? null,
    period: (payload.period as QAcademicoPeriod | null) ?? null,
    disciplines: Array.isArray(payload.disciplines) ? (payload.disciplines as QAcademicoDiscipline[]) : [],
    todayClasses: Array.isArray(payload.todayClasses) ? (payload.todayClasses as QAcademicoTodayClass[]) : [],
    schedule: Array.isArray(payload.schedule) ? (payload.schedule as QAcademicoScheduleSlot[]) : [],
    timeline: Array.isArray(payload.timeline) ? (payload.timeline as QAcademicoTimelineMessage[]) : [],
    boletim: Array.isArray(payload.boletim) ? (payload.boletim as QAcademicoBoletimItem[]) : [],
  }
  saveQAcademicoCache(cache, options.uid, options.storage)
  return cache
}

export function getQAcademicoAttendanceAlerts(disciplines: QAcademicoDiscipline[]): QAcademicoDiscipline[] {
  return disciplines.filter((d) => d.overAbsenceLimit || d.nearAbsenceLimit)
}

function inferDeadlineType(text: string): FacultyEventType {
  const lower = text.toLowerCase()
  if (/\b(prova|avalia[çc][aã]o|exame|recupera[çc][aã]o|p[1-4])\b/.test(lower)) return 'prova'
  if (/\b(trabalho|relat[óo]rio|semin[áa]rio|projeto|entrega)\b/.test(lower)) return 'trabalho'
  return 'lista'
}

export function extractDeadlinesFromTimeline(
  messages: QAcademicoTimelineMessage[],
  referenceYear = new Date().getFullYear(),
): DetectedTimelineDeadline[] {
  const results: DetectedTimelineDeadline[] = []
  const seenKeys = new Set<string>()

  for (const msg of messages) {
    const baseYear = /^\d{4}/.test(msg.dataEnvio) ? Number(msg.dataEnvio.slice(0, 4)) : referenceYear
    const fullText = `${msg.assunto}\n${msg.conteudo}`
    const lines = fullText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)

    for (const line of lines) {
      const dateMatch = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/.exec(line)
      if (!dateMatch) continue
      const day = Number(dateMatch[1])
      const month = Number(dateMatch[2])
      if (month < 1 || month > 12 || day < 1 || day > 31) continue
      let year = dateMatch[3] ? Number(dateMatch[3]) : baseYear
      if (year < 100) year += 2000

      const dateIso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
      const timeMatch = /\b([01]?\d|2[0-3])(?:h|:([0-5]\d))\b/i.exec(line)
      const time = timeMatch
        ? `${String(Number(timeMatch[1])).padStart(2, '0')}:${timeMatch[2] ?? '00'}`
        : '23:59'

      const type = inferDeadlineType(`${msg.assunto} ${line}`)
      const key = `${msg.id}:${dateIso}:${type}`
      if (seenKeys.has(key)) continue
      seenKeys.add(key)

      results.push({
        key,
        messageId: msg.id,
        title: msg.assunto || line.slice(0, 60),
        courseHint: msg.assunto || msg.nomeRemetente,
        date: dateIso,
        time,
        type,
      })
    }
  }

  return results
}
