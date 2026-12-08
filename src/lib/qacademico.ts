import { ASSISTANT_WORKER_URL } from '../assistantConfig'
import { getFirebaseAuth } from '../data/sync'
import type { FacultyEventType } from './faculty'

export const QACADEMICO_SESSION_INVALID_EVENT = 'meu-treino:qacademico-session-invalid'
export const QACADEMICO_CACHE_SETTING_KEY = 'qacademicoCache'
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

export function normalizeQAcademicoCache(raw: unknown): QAcademicoCache {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return EMPTY_QACADEMICO_CACHE
  const p = raw as Partial<QAcademicoCache>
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
}

export function readQAcademicoCache(uid?: string | null, storage?: StorageLike): QAcademicoCache {
  try {
    const raw = getStorage(storage)?.getItem(getQAcademicoCacheKey(uid))
    if (!raw) return EMPTY_QACADEMICO_CACHE
    return normalizeQAcademicoCache(JSON.parse(raw))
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

function asNum(v: unknown, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback
}

function asStr(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v.trim() : fallback
}

export interface QAcademicoRawApiBundle {
  syncedAt?: unknown
  student?: unknown
  periodos?: unknown
  diarios?: unknown
  horarios?: unknown
  schedule?: unknown
  timeline?: unknown
  boletim?: unknown
}

/**
 * Normaliza um pacote de respostas brutas das APIs /webapp/api/* do Q-Acadêmico
 * (usado tanto na importação de .har quanto pela extensão do navegador).
 */
export function normalizeQAcademicoApiPayload(raw: QAcademicoRawApiBundle): QAcademicoCache {
  let student: QAcademicoStudent | null = null
  if (raw.student && typeof raw.student === 'object' && !Array.isArray(raw.student)) {
    const r = raw.student as Record<string, unknown>
    const matricula = asStr(r.matricula) || asStr(r.login)
    const nome = asStr(r.nomePessoa) || asStr(r.nome)
    if (matricula || nome) {
      student = { matricula, nome, curso: asStr(r.descCurso) || asStr(r.curso) }
    }
  }

  let period: QAcademicoPeriod | null = null
  if (Array.isArray(raw.periodos) && raw.periodos.length > 0) {
    const first = raw.periodos[0] as Record<string, unknown>
    if (typeof first?.anoLetivo === 'number' && typeof first?.periodoLetivo === 'number') {
      period = { anoLetivo: first.anoLetivo, periodoLetivo: first.periodoLetivo }
    }
  }

  const disciplines: QAcademicoDiscipline[] = Array.isArray(raw.diarios)
    ? raw.diarios.flatMap((item) => {
        if (!item || typeof item !== 'object' || Array.isArray(item)) return []
        const r = item as Record<string, unknown>
        const id = asNum(r.id)
        const name = asStr(r.disciplina)
        if (!id || !name) return []
        const aulasRealizadas = asNum(r.aulasRealizadas)
        const faltas = asNum(r.faltas)
        const faltasAbonadas = asNum(r.faltasAbonadas)
        const faltasRestante = asNum(r.faltasRestante)
        const maxNFaltas = asNum(r.maxNFaltas)
        const presencas = Math.max(0, aulasRealizadas - faltas - faltasAbonadas)
        const percentualPresencaAtual =
          aulasRealizadas > 0
            ? Math.max(0, Math.min(100, Number((((aulasRealizadas - faltas) / aulasRealizadas) * 100).toFixed(1))))
            : 100
        const overAbsenceLimit = faltasRestante < 0 || (maxNFaltas > 0 && faltas > maxNFaltas)
        const nearAbsenceLimit = !overAbsenceLimit && maxNFaltas > 0 && faltasRestante <= 2
        return [{
          id,
          name,
          professors: asStr(r.professores),
          cargaHoraria: asNum(r.cargaHoraria),
          percentualPresencaExigida: asNum(r.percentualPresencaExigida, 75),
          aulasObrigatorias: asNum(r.aulasObrigatorias),
          aulasPlanejadas: asNum(r.aulasPlanejadas),
          aulasRealizadas,
          aulasPendentes: asNum(r.aulasPendentes),
          aulasFuturas: asNum(r.aulasFuturas),
          faltas,
          faltasAbonadas,
          maxNFaltas,
          faltasRestante,
          presencas,
          percentualPresencaAtual,
          nearAbsenceLimit,
          overAbsenceLimit,
        }]
      })
    : []

  const rawAulas =
    raw.horarios && typeof raw.horarios === 'object' && !Array.isArray(raw.horarios)
      ? (raw.horarios as Record<string, unknown>).aulas
      : null
  const todayClasses: QAcademicoTodayClass[] = Array.isArray(rawAulas)
    ? rawAulas.flatMap((item) => {
        if (!item || typeof item !== 'object' || Array.isArray(item)) return []
        const r = item as Record<string, unknown>
        const disciplina = asStr(r.descDisciplina)
        if (!disciplina) return []
        return [{
          idAulaMinistrada: asNum(r.idAulaMinistrada),
          idPauta: asNum(r.idPauta),
          disciplina,
          turma: asStr(r.turma),
          professor: asStr(r.professor),
          horarioInicio: asStr(r.horarioInicio),
          horarioFim: asStr(r.horarioFim),
          sala: asStr(r.descSala),
          presencial: r.presencial !== false,
          aulaOnline: r.aulaOnline === true,
          linkAulaOnline: typeof r.linkAulaOnline === 'string' && r.linkAulaOnline ? r.linkAulaOnline : null,
          encerrada: r.encerrada === true,
          aberta: r.aberta === true,
          vaiAbrir: r.vaiAbrir === true,
        }]
      })
    : []

  const rawHorarios =
    raw.schedule && typeof raw.schedule === 'object' && !Array.isArray(raw.schedule)
      ? (raw.schedule as Record<string, unknown>).horarios
      : null
  const schedule: QAcademicoScheduleSlot[] = Array.isArray(rawHorarios)
    ? rawHorarios.flatMap((item) => {
        if (!item || typeof item !== 'object' || Array.isArray(item)) return []
        const r = item as Record<string, unknown>
        const descDisciplina = asStr(r.descDisciplina)
        if (!descDisciplina) return []
        return [{
          diaSem: asNum(r.diaSem),
          descDiaSem: asStr(r.descDiaSem),
          horaInicio: asStr(r.horaInicio),
          horaFinal: asStr(r.horaFinal),
          siglaDisciplina: asStr(r.siglaDisciplina),
          descDisciplina,
          nomeProfessor: asStr(r.nomeProfessor),
          siglaSala: asStr(r.siglaSala),
          descSala: asStr(r.descSala),
          localizacaoSala: asStr(r.localizacaoSala),
          siglaTurma: asStr(r.siglaTurma),
        }]
      })
    : []

  const rawMensagens =
    raw.timeline && typeof raw.timeline === 'object' && !Array.isArray(raw.timeline)
      ? (raw.timeline as Record<string, unknown>).mensagens
      : null
  const timeline: QAcademicoTimelineMessage[] = Array.isArray(rawMensagens)
    ? rawMensagens.flatMap((item) => {
        if (!item || typeof item !== 'object' || Array.isArray(item)) return []
        const r = item as Record<string, unknown>
        const id = asNum(r.id)
        const assunto = asStr(r.assunto)
        const conteudo = asStr(r.conteudo)
        if (!id || (!assunto && !conteudo)) return []
        return [{
          id,
          dataEnvio: asStr(r.dataEnvio),
          assunto,
          conteudo,
          nomeRemetente: asStr(r.nomeRemetente),
          mensagemInstitucional: r.mensagemInstitucional === true,
          lida: r.lida === true,
        }]
      })
    : []

  const boletim: QAcademicoBoletimItem[] = Array.isArray(raw.boletim)
    ? raw.boletim.flatMap((item) => {
        if (!item || typeof item !== 'object' || Array.isArray(item)) return []
        const r = item as Record<string, unknown>
        const idDiario = asNum(r.idDiario)
        const descricao = asStr(r.descricao)
        if (!idDiario || !descricao) return []
        const rawEtapas = Array.isArray(r.etapas) ? r.etapas : []
        const etapas: QAcademicoBoletimEtapa[] = rawEtapas.flatMap((et) => {
          if (!et || typeof et !== 'object' || Array.isArray(et)) return []
          const e = et as Record<string, unknown>
          return [{
            sigla: asStr(e.sigla),
            descricao: asStr(e.descricao),
            nota: typeof e.nota === 'number' && Number.isFinite(e.nota) ? e.nota : null,
            tipoMedia: asStr(e.tipoMedia),
          }]
        })
        return [{
          idDiario,
          sigla: asStr(r.sigla),
          descricao,
          professor: asStr(r.professor),
          percentualFrequencia: asStr(r.percentualFrequencia),
          situacaoDisciplina: asStr(r.situacaoDisciplina),
          etapas,
        }]
      })
    : []

  return {
    syncedAt: typeof raw.syncedAt === 'string' && raw.syncedAt ? raw.syncedAt : new Date().toISOString(),
    student,
    period,
    disciplines,
    todayClasses,
    schedule,
    timeline,
    boletim,
  }
}

/**
 * Extrai faltas, aulas do dia, horário, boletim, timeline e aluno de um arquivo .har
 * exportado no navegador a partir de https://academico.ifes.edu.br/webapp/.
 */
export function parseQAcademicoHar(harText: string): QAcademicoCache {
  let parsedHar: unknown
  try {
    parsedHar = JSON.parse(harText)
  } catch {
    throw new QAcademicoError('INVALID_RESPONSE', 'Arquivo .har inválido (JSON malformado).')
  }

  const entries = (parsedHar as { log?: { entries?: unknown } })?.log?.entries
  if (!Array.isArray(entries)) {
    throw new QAcademicoError('INVALID_RESPONSE', 'Arquivo .har inválido (log.entries ausente).')
  }

  const bundle: QAcademicoRawApiBundle = {}
  let matchedAny = false

  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue
    const reqUrl = (entry as { request?: { url?: unknown } }).request?.url
    const status = (entry as { response?: { status?: unknown } }).response?.status
    const text = (entry as { response?: { content?: { text?: unknown } } }).response?.content?.text
    if (typeof reqUrl !== 'string' || status !== 200 || typeof text !== 'string' || !text.trim()) continue

    let pathname = ''
    try {
      pathname = new URL(reqUrl).pathname
    } catch {
      continue
    }
    if (!pathname.startsWith('/webapp/api/')) continue

    let data: unknown
    try {
      data = JSON.parse(text)
    } catch {
      continue
    }

    if (pathname === '/webapp/api/autenticacao/usuario-autenticado') {
      bundle.student = data
      matchedAny = true
    } else if (pathname === '/webapp/api/diarios/aluno/periodos') {
      bundle.periodos = data
      matchedAny = true
    } else if (pathname === '/webapp/api/dashboard/aluno/diarios') {
      bundle.diarios = data
      matchedAny = true
    } else if (pathname === '/webapp/api/dashboard/comum/horarios') {
      bundle.horarios = data
      matchedAny = true
    } else if (pathname === '/webapp/api/horario-individual/obter-horario') {
      bundle.schedule = data
      matchedAny = true
    } else if (pathname === '/webapp/api/timeline/mensagens') {
      bundle.timeline = data
      matchedAny = true
    } else if (pathname === '/webapp/api/boletim/disciplinas') {
      bundle.boletim = data
      matchedAny = true
    }
  }

  if (!matchedAny) {
    throw new QAcademicoError(
      'INVALID_RESPONSE',
      'Nenhum dado do Q-Acadêmico (/webapp/api/) encontrado neste .har. Acesse o dashboard do portal antes de exportar.',
    )
  }

  return normalizeQAcademicoApiPayload(bundle)
}
