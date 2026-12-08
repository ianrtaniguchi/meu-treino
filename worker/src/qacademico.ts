export const QACADEMICO_HOST = 'academico.ifes.edu.br'
export const QACADEMICO_BASE_URL = `https://${QACADEMICO_HOST}`
export const QACADEMICO_MAX_BODY_BYTES = 64 * 1024
export const QACADEMICO_TIMEOUT_MS = 15_000
export const QACADEMICO_SESSION_TTL_MS = 2 * 60 * 60 * 1000 // 2 hours

export type QAcademicoErrorCode =
  | 'INVALID_REQUEST'
  | 'INVALID_CREDENTIALS'
  | 'SESSION_EXPIRED'
  | 'CAPTCHA_REQUIRED'
  | 'TIMEOUT'
  | 'PORTAL_UNAVAILABLE'
  | 'INVALID_RESPONSE'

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

export interface QAcademicoSyncPayload {
  ok: true
  syncedAt: string
  sessionToken: string
  student: QAcademicoStudent
  period: QAcademicoPeriod | null
  disciplines: QAcademicoDiscipline[]
  todayClasses: QAcademicoTodayClass[]
  schedule: QAcademicoScheduleSlot[]
  timeline: QAcademicoTimelineMessage[]
  boletim: QAcademicoBoletimItem[]
}

interface QAcademicoSessionPayload {
  cookie: string
  issuedAt: number
  expiresAt: number
}

export function buildQAcademicoUrl(pathAndQuery: string): URL | null {
  if (!pathAndQuery || typeof pathAndQuery !== 'string') return null
  if (/^https?:\/\//i.test(pathAndQuery) || pathAndQuery.startsWith('//')) {
    try {
      const parsed = new URL(pathAndQuery)
      if (
        parsed.protocol !== 'https:' ||
        parsed.hostname.toLowerCase() !== QACADEMICO_HOST ||
        parsed.username ||
        parsed.password ||
        !parsed.pathname.startsWith('/webapp/')
      ) {
        return null
      }
      return parsed
    } catch {
      return null
    }
  }
  if (!pathAndQuery.startsWith('/webapp/')) return null
  try {
    const parsed = new URL(pathAndQuery, QACADEMICO_BASE_URL)
    if (
      parsed.protocol !== 'https:' ||
      parsed.hostname.toLowerCase() !== QACADEMICO_HOST ||
      parsed.username ||
      parsed.password ||
      !parsed.pathname.startsWith('/webapp/')
    ) {
      return null
    }
    return parsed
  } catch {
    return null
  }
}

function errorJson(
  status: number,
  code: QAcademicoErrorCode,
  message: string,
  corsHeaders: Record<string, string>,
): Response {
  return new Response(JSON.stringify({ ok: false, code, message, error: message }), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8' },
  })
}

function okJson(body: unknown, corsHeaders: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8' },
  })
}

function toBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function fromBase64Url(token: string): string | null {
  try {
    const padded = token.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (token.length % 4)) % 4)
    const binary = atob(padded)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i)
    }
    return new TextDecoder().decode(bytes)
  } catch {
    return null
  }
}

export function encodeQAcademicoSessionToken(cookie: string, nowMs = Date.now()): string {
  const payload: QAcademicoSessionPayload = {
    cookie,
    issuedAt: nowMs,
    expiresAt: nowMs + QACADEMICO_SESSION_TTL_MS,
  }
  return toBase64Url(JSON.stringify(payload))
}

export function decodeQAcademicoSessionToken(token: string, nowMs = Date.now()): QAcademicoSessionPayload | null {
  if (!token || typeof token !== 'string') return null
  const decoded = fromBase64Url(token.trim())
  if (!decoded) return null
  try {
    const parsed = JSON.parse(decoded) as Partial<QAcademicoSessionPayload>
    if (
      !parsed ||
      typeof parsed.cookie !== 'string' ||
      !parsed.cookie.trim() ||
      typeof parsed.expiresAt !== 'number' ||
      parsed.expiresAt <= nowMs
    ) {
      return null
    }
    return {
      cookie: parsed.cookie.trim(),
      issuedAt: typeof parsed.issuedAt === 'number' ? parsed.issuedAt : nowMs,
      expiresAt: parsed.expiresAt,
    }
  } catch {
    return null
  }
}

export function parseCookieString(rawCookie: string): Map<string, string> {
  const jar = new Map<string, string>()
  const cleaned = rawCookie.replace(/^cookie:\s*/i, '').trim()
  for (const part of cleaned.split(';')) {
    const eq = part.indexOf('=')
    if (eq <= 0) continue
    const name = part.slice(0, eq).trim()
    const value = part.slice(eq + 1).trim()
    if (name && value && !/[\r\n]/.test(name) && !/[\r\n]/.test(value)) {
      jar.set(name, value)
    }
  }
  return jar
}

export function serializeCookieJar(jar: Map<string, string>): string {
  return [...jar.entries()].map(([name, value]) => `${name}=${value}`).join('; ')
}

function mergeSetCookies(jar: Map<string, string>, headers: Headers): void {
  const getSetCookie = (headers as unknown as { getSetCookie?: () => string[] }).getSetCookie
  const setCookies = typeof getSetCookie === 'function'
    ? getSetCookie.call(headers)
    : (headers.get('set-cookie') ? [headers.get('set-cookie') as string] : [])

  for (const line of setCookies) {
    const firstPart = line.split(';')[0] ?? ''
    const eq = firstPart.indexOf('=')
    if (eq <= 0) continue
    const name = firstPart.slice(0, eq).trim()
    const value = firstPart.slice(eq + 1).trim()
    if (name && value) {
      jar.set(name, value)
    }
  }
}

function isCaptchaOrBotChallenge(status: number, text: string, contentType: string): boolean {
  const lower = text.toLowerCase()
  if (lower.includes('hcaptcha.com') || lower.includes('radcfco') || lower.includes('stormcaster.js')) {
    return true
  }
  if ((status === 403 || status === 429) && contentType.includes('text/html')) {
    return true
  }
  return false
}

async function fetchQAcademicoEndpoint(
  pathAndQuery: string,
  jar: Map<string, string>,
  fetcher: typeof fetch,
  options: { method?: 'GET' | 'POST'; body?: string; contentType?: string } = {},
): Promise<
  | { ok: true; status: number; data: unknown }
  | { ok: false; status: number; code: QAcademicoErrorCode; message: string }
> {
  const url = buildQAcademicoUrl(pathAndQuery)
  if (!url) {
    return { ok: false, status: 400, code: 'INVALID_REQUEST', message: 'URL do Q-Acadêmico inválida.' }
  }

  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), QACADEMICO_TIMEOUT_MS)

  try {
    const headers: Record<string, string> = {
      Accept: 'application/json, text/plain, */*',
      'X-Requested-With': 'XMLHttpRequest',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    }
    const cookieHeader = serializeCookieJar(jar)
    if (cookieHeader) {
      headers.Cookie = cookieHeader
    }
    if (options.contentType) {
      headers['Content-Type'] = options.contentType
    }

    const response = await fetcher(url.toString(), {
      method: options.method ?? 'GET',
      headers,
      body: options.body,
      redirect: 'manual',
      signal: controller.signal,
    })

    mergeSetCookies(jar, response.headers)

    if (response.url) {
      try {
        if (new URL(response.url).hostname.toLowerCase() !== QACADEMICO_HOST) {
          return {
            ok: false,
            status: 502,
            code: 'PORTAL_UNAVAILABLE',
            message: 'Redirecionamento inesperado do Q-Acadêmico.',
          }
        }
      } catch {
        return {
          ok: false,
          status: 502,
          code: 'PORTAL_UNAVAILABLE',
          message: 'Resposta inválida do Q-Acadêmico.',
        }
      }
    }

    if (response.status >= 300 && response.status < 400) {
      const location = (response.headers.get('location') ?? '').toLowerCase()
      if (location.includes('perfdrive.com') || location.includes('radware') || location.includes('captcha')) {
        return {
          ok: false,
          status: 403,
          code: 'CAPTCHA_REQUIRED',
          message: 'O portal do IFES exigiu verificação anti-bot (Radware/hCaptcha). Conecte usando o Cookie de sessão do navegador.',
        }
      }
      if (location.includes('autenticacao')) {
        return {
          ok: false,
          status: 401,
          code: 'SESSION_EXPIRED',
          message: 'Sessão do Q-Acadêmico expirada ou inválida.',
        }
      }
      return {
        ok: false,
        status: 502,
        code: 'PORTAL_UNAVAILABLE',
        message: 'O portal do Q-Acadêmico redirecionou a requisição.',
      }
    }

    const contentType = (response.headers.get('content-type') ?? '').toLowerCase()
    const text = await response.text()

    if (isCaptchaOrBotChallenge(response.status, text, contentType)) {
      return {
        ok: false,
        status: 403,
        code: 'CAPTCHA_REQUIRED',
        message: 'O portal do IFES exigiu verificação anti-bot (hCaptcha). Conecte usando o cookie de sessão do navegador.',
      }
    }

    if (response.status === 401) {
      return {
        ok: false,
        status: 401,
        code: 'SESSION_EXPIRED',
        message: 'Sessão do Q-Acadêmico expirada ou não autenticada.',
      }
    }

    if (response.status === 204 || !text.trim()) {
      return { ok: true, status: response.status, data: null }
    }

    try {
      const parsed: unknown = JSON.parse(text)
      if (!response.ok) {
        return {
          ok: false,
          status: response.status >= 500 ? 502 : response.status,
          code: response.status === 401 ? 'SESSION_EXPIRED' : 'PORTAL_UNAVAILABLE',
          message: `O Q-Acadêmico respondeu HTTP ${response.status}.`,
        }
      }
      return { ok: true, status: response.status, data: parsed }
    } catch {
      return {
        ok: false,
        status: 502,
        code: 'INVALID_RESPONSE',
        message: 'O Q-Acadêmico retornou HTML ou conteúdo inesperado em vez de JSON.',
      }
    }
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') {
      return {
        ok: false,
        status: 504,
        code: 'TIMEOUT',
        message: 'Tempo limite de resposta do Q-Acadêmico excedido (15 s).',
      }
    }
    return {
      ok: false,
      status: 502,
      code: 'PORTAL_UNAVAILABLE',
      message: 'Não foi possível conectar ao Q-Acadêmico do IFES.',
    }
  } finally {
    clearTimeout(timeoutId)
  }
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value.trim() : fallback
}

export function normalizeQAcademicoStudent(raw: unknown): QAcademicoStudent | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  const matricula = asString(r.matricula) || asString(r.login)
  const nome = asString(r.nomePessoa)
  const curso = asString(r.descCurso)
  if (!matricula && !nome) return null
  return { matricula, nome, curso }
}

export function normalizeQAcademicoDisciplines(raw: unknown): QAcademicoDiscipline[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return []
    const r = item as Record<string, unknown>
    const id = asNumber(r.id)
    const name = asString(r.disciplina)
    if (!id || !name) return []
    const aulasRealizadas = asNumber(r.aulasRealizadas)
    const faltas = asNumber(r.faltas)
    const faltasAbonadas = asNumber(r.faltasAbonadas)
    const faltasRestante = asNumber(r.faltasRestante)
    const maxNFaltas = asNumber(r.maxNFaltas)
    const presencas = Math.max(0, aulasRealizadas - faltas - faltasAbonadas)
    const percentualPresencaAtual =
      aulasRealizadas > 0
        ? Math.max(0, Math.min(100, Number((((aulasRealizadas - faltas) / aulasRealizadas) * 100).toFixed(1))))
        : 100
    const overAbsenceLimit = faltasRestante < 0 || (maxNFaltas > 0 && faltas > maxNFaltas)
    const nearAbsenceLimit = !overAbsenceLimit && maxNFaltas > 0 && faltasRestante <= 2
    return [
      {
        id,
        name,
        professors: asString(r.professores),
        cargaHoraria: asNumber(r.cargaHoraria),
        percentualPresencaExigida: asNumber(r.percentualPresencaExigida, 75),
        aulasObrigatorias: asNumber(r.aulasObrigatorias),
        aulasPlanejadas: asNumber(r.aulasPlanejadas),
        aulasRealizadas,
        aulasPendentes: asNumber(r.aulasPendentes),
        aulasFuturas: asNumber(r.aulasFuturas),
        faltas,
        faltasAbonadas,
        maxNFaltas,
        faltasRestante,
        presencas,
        percentualPresencaAtual,
        nearAbsenceLimit,
        overAbsenceLimit,
      },
    ]
  })
}

export function normalizeQAcademicoTodayClasses(raw: unknown): QAcademicoTodayClass[] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return []
  const aulas = (raw as Record<string, unknown>).aulas
  if (!Array.isArray(aulas)) return []
  return aulas.flatMap((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return []
    const r = item as Record<string, unknown>
    const disciplina = asString(r.descDisciplina)
    if (!disciplina) return []
    return [
      {
        idAulaMinistrada: asNumber(r.idAulaMinistrada),
        idPauta: asNumber(r.idPauta),
        disciplina,
        turma: asString(r.turma),
        professor: asString(r.professor),
        horarioInicio: asString(r.horarioInicio),
        horarioFim: asString(r.horarioFim),
        sala: asString(r.descSala),
        presencial: r.presencial !== false,
        aulaOnline: r.aulaOnline === true,
        linkAulaOnline: typeof r.linkAulaOnline === 'string' && r.linkAulaOnline ? r.linkAulaOnline : null,
        encerrada: r.encerrada === true,
        aberta: r.aberta === true,
        vaiAbrir: r.vaiAbrir === true,
      },
    ]
  })
}

export function normalizeQAcademicoSchedule(raw: unknown): QAcademicoScheduleSlot[] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return []
  const horarios = (raw as Record<string, unknown>).horarios
  if (!Array.isArray(horarios)) return []
  return horarios.flatMap((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return []
    const r = item as Record<string, unknown>
    const descDisciplina = asString(r.descDisciplina)
    if (!descDisciplina) return []
    return [
      {
        diaSem: asNumber(r.diaSem),
        descDiaSem: asString(r.descDiaSem),
        horaInicio: asString(r.horaInicio),
        horaFinal: asString(r.horaFinal),
        siglaDisciplina: asString(r.siglaDisciplina),
        descDisciplina,
        nomeProfessor: asString(r.nomeProfessor),
        siglaSala: asString(r.siglaSala),
        descSala: asString(r.descSala),
        localizacaoSala: asString(r.localizacaoSala),
        siglaTurma: asString(r.siglaTurma),
      },
    ]
  })
}

export function normalizeQAcademicoTimeline(raw: unknown): QAcademicoTimelineMessage[] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return []
  const mensagens = (raw as Record<string, unknown>).mensagens
  if (!Array.isArray(mensagens)) return []
  return mensagens.flatMap((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return []
    const r = item as Record<string, unknown>
    const id = asNumber(r.id)
    const assunto = asString(r.assunto)
    const conteudo = asString(r.conteudo)
    if (!id || (!assunto && !conteudo)) return []
    return [
      {
        id,
        dataEnvio: asString(r.dataEnvio),
        assunto,
        conteudo,
        nomeRemetente: asString(r.nomeRemetente),
        mensagemInstitucional: r.mensagemInstitucional === true,
        lida: r.lida === true,
      },
    ]
  })
}

export function normalizeQAcademicoBoletim(raw: unknown): QAcademicoBoletimItem[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return []
    const r = item as Record<string, unknown>
    const idDiario = asNumber(r.idDiario)
    const descricao = asString(r.descricao)
    if (!idDiario || !descricao) return []
    const rawEtapas = Array.isArray(r.etapas) ? r.etapas : []
    const etapas: QAcademicoBoletimEtapa[] = rawEtapas.flatMap((et) => {
      if (!et || typeof et !== 'object' || Array.isArray(et)) return []
      const e = et as Record<string, unknown>
      return [
        {
          sigla: asString(e.sigla),
          descricao: asString(e.descricao),
          nota: typeof e.nota === 'number' && Number.isFinite(e.nota) ? e.nota : null,
          tipoMedia: asString(e.tipoMedia),
        },
      ]
    })
    return [
      {
        idDiario,
        sigla: asString(r.sigla),
        descricao,
        professor: asString(r.professor),
        percentualFrequencia: asString(r.percentualFrequencia),
        situacaoDisciplina: asString(r.situacaoDisciplina),
        etapas,
      },
    ]
  })
}

async function readJsonBody(request: Request): Promise<Record<string, unknown> | null> {
  const contentLength = request.headers.get('Content-Length')
  if (contentLength && Number.parseInt(contentLength, 10) > QACADEMICO_MAX_BODY_BYTES) {
    return null
  }
  try {
    const bytes = await request.arrayBuffer()
    if (bytes.byteLength > QACADEMICO_MAX_BODY_BYTES) return null
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    return parsed as Record<string, unknown>
  } catch {
    return null
  }
}

export async function handleQAcademicoLoginRequest(
  request: Request,
  corsHeaders: Record<string, string>,
  fetcher: typeof fetch = fetch,
  nowMs = Date.now(),
): Promise<Response> {
  const input = await readJsonBody(request)
  if (!input) {
    return errorJson(400, 'INVALID_REQUEST', 'Requisição inválida.', corsHeaders)
  }

  const rawCookie = typeof input.cookie === 'string' ? input.cookie.trim() : ''
  const username = typeof input.username === 'string' ? input.username.trim() : ''
  const password = typeof input.password === 'string' ? input.password : ''

  const jar = rawCookie ? parseCookieString(rawCookie) : new Map<string, string>()

  if (rawCookie) {
    if (jar.size === 0) {
      return errorJson(400, 'INVALID_REQUEST', 'Cookie de sessão inválido.', corsHeaders)
    }
  } else if (username && password) {
    // Tenta autenticar no endpoint do Q-Acadêmico Web sem persistir senha
    const loginRes = await fetchQAcademicoEndpoint('/webapp/api/autenticacao', jar, fetcher, {
      method: 'POST',
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify({ login: username, senha: password, tipoUsuario: 1 }),
    })
    if (!loginRes.ok) {
      if (loginRes.code === 'SESSION_EXPIRED') {
        return errorJson(
          401,
          'INVALID_CREDENTIALS',
          'Não foi possível autenticar com matrícula e senha (credenciais inválidas ou bloqueio anti-bot do portal). Tente conectar usando o Cookie de sessão do navegador.',
          corsHeaders,
        )
      }
      return errorJson(loginRes.status, loginRes.code, loginRes.message, corsHeaders)
    }
  } else {
    return errorJson(
      400,
      'INVALID_REQUEST',
      'Informe matrícula e senha ou um cookie de sessão válido.',
      corsHeaders,
    )
  }

  const userRes = await fetchQAcademicoEndpoint('/webapp/api/autenticacao/usuario-autenticado', jar, fetcher)
  if (!userRes.ok) {
    return errorJson(userRes.status, userRes.code, userRes.message, corsHeaders)
  }

  const student = normalizeQAcademicoStudent(userRes.data)
  if (!student) {
    return errorJson(401, 'SESSION_EXPIRED', 'Não foi possível validar a sessão do aluno.', corsHeaders)
  }

  const sessionToken = encodeQAcademicoSessionToken(serializeCookieJar(jar), nowMs)
  return okJson(
    {
      ok: true,
      sessionToken,
      expiresAt: nowMs + QACADEMICO_SESSION_TTL_MS,
      student,
    },
    corsHeaders,
  )
}

export async function handleQAcademicoSyncRequest(
  request: Request,
  corsHeaders: Record<string, string>,
  fetcher: typeof fetch = fetch,
  nowMs = Date.now(),
): Promise<Response> {
  const input = await readJsonBody(request)
  if (!input) {
    return errorJson(400, 'INVALID_REQUEST', 'Requisição inválida.', corsHeaders)
  }

  const sessionToken = typeof input.sessionToken === 'string' ? input.sessionToken.trim() : ''
  const rawCookie = typeof input.cookie === 'string' ? input.cookie.trim() : ''

  let cookieStr = ''
  if (sessionToken) {
    const decoded = decodeQAcademicoSessionToken(sessionToken, nowMs)
    if (!decoded) {
      return errorJson(401, 'SESSION_EXPIRED', 'Sessão do Q-Acadêmico expirada. Reconecte.', corsHeaders)
    }
    cookieStr = decoded.cookie
  } else if (rawCookie) {
    cookieStr = rawCookie
  } else {
    return errorJson(401, 'SESSION_EXPIRED', 'Sessão do Q-Acadêmico não informada.', corsHeaders)
  }

  const jar = parseCookieString(cookieStr)
  if (jar.size === 0) {
    return errorJson(401, 'SESSION_EXPIRED', 'Sessão do Q-Acadêmico inválida.', corsHeaders)
  }

  const userRes = await fetchQAcademicoEndpoint('/webapp/api/autenticacao/usuario-autenticado', jar, fetcher)
  if (!userRes.ok) {
    return errorJson(userRes.status, userRes.code, userRes.message, corsHeaders)
  }

  const student = normalizeQAcademicoStudent(userRes.data)
  if (!student) {
    return errorJson(401, 'SESSION_EXPIRED', 'Sessão do Q-Acadêmico expirada.', corsHeaders)
  }

  const nowIso = new Date(nowMs).toISOString()
  const [diariosRes, horariosRes, timelineRes, periodosRes] = await Promise.all([
    fetchQAcademicoEndpoint(
      `/webapp/api/dashboard/aluno/diarios?ativosNaData=${encodeURIComponent(nowIso)}&opcao=1`,
      jar,
      fetcher,
    ),
    fetchQAcademicoEndpoint('/webapp/api/dashboard/comum/horarios', jar, fetcher),
    fetchQAcademicoEndpoint('/webapp/api/timeline/mensagens?mensagensPorPagina=10&pagina=0', jar, fetcher),
    fetchQAcademicoEndpoint('/webapp/api/diarios/aluno/periodos', jar, fetcher),
  ])

  const disciplines = diariosRes.ok ? normalizeQAcademicoDisciplines(diariosRes.data) : []
  const todayClasses = horariosRes.ok ? normalizeQAcademicoTodayClasses(horariosRes.data) : []
  const timeline = timelineRes.ok ? normalizeQAcademicoTimeline(timelineRes.data) : []

  let period: QAcademicoPeriod | null = null
  if (periodosRes.ok && Array.isArray(periodosRes.data) && periodosRes.data.length > 0) {
    const first = periodosRes.data[0] as Record<string, unknown>
    if (typeof first.anoLetivo === 'number' && typeof first.periodoLetivo === 'number') {
      period = { anoLetivo: first.anoLetivo, periodoLetivo: first.periodoLetivo }
    }
  } else if (diariosRes.ok && Array.isArray(diariosRes.data) && diariosRes.data.length > 0) {
    const first = diariosRes.data[0] as Record<string, unknown>
    if (typeof first.anoLetivo === 'number' && typeof first.periodoLetivo === 'number') {
      period = { anoLetivo: first.anoLetivo, periodoLetivo: first.periodoLetivo }
    }
  }

  let boletim: QAcademicoBoletimItem[] = []
  let schedule: QAcademicoScheduleSlot[] = []
  if (period) {
    const [boletimRes, scheduleRes] = await Promise.all([
      fetchQAcademicoEndpoint(
        `/webapp/api/boletim/disciplinas?anoLetivo=${period.anoLetivo}&periodoLetivo=${period.periodoLetivo}`,
        jar,
        fetcher,
      ),
      fetchQAcademicoEndpoint(
        `/webapp/api/horario-individual/obter-horario?anoLet=${period.anoLetivo}&periodoLet=${period.periodoLetivo}`,
        jar,
        fetcher,
      ),
    ])
    if (boletimRes.ok) boletim = normalizeQAcademicoBoletim(boletimRes.data)
    if (scheduleRes.ok) schedule = normalizeQAcademicoSchedule(scheduleRes.data)
  }

  const nextSessionToken = encodeQAcademicoSessionToken(serializeCookieJar(jar), nowMs)
  const payload: QAcademicoSyncPayload = {
    ok: true,
    syncedAt: nowIso,
    sessionToken: nextSessionToken,
    student,
    period,
    disciplines,
    todayClasses,
    schedule,
    timeline,
    boletim,
  }
  return okJson(payload, corsHeaders)
}
