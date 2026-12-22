import { COMPLEX_MODEL, isCloudModelPreference, QUICK_MODEL, VISION_MODEL, type CloudModelPreference } from '../../shared/assistant-routing'
import { providerRetryAfter, quotaRequest, reportGroq, reserveGroq, type GroqQuotaBinding } from './groq-quota'
import { groqLimits, groqUsage } from './groq-observability'
import type { LocalModelsNamespace } from './local-models'
import { prepareChatContext } from './chat-context'
import { CONTEXT_POLICY, estimateContextTokens, isKnownContextTool, normalizeContextText, planContext, recoveryTools, selectContextMemory, selectHistory, toolArgumentsKey, usesAdaptiveContext } from '../../shared/assistant-context'
import { APP_VERSION } from '../../shared/app-version'
import { generateGeminiJson, type GeminiRequest, type GeminiSchema } from './gemini'
import {
  ASSISTANT_PHOTO_SCHEMA,
  FACULTY_SCHEDULE_SCHEMA,
  MEAL_ANALYSIS_SCHEMA,
  SUGGESTIONS_SCHEMA,
} from './assistantSchemas'
import {
  decodeFirestoreDoc,
  encodeFirestoreFields,
  executePushReminderTool,
  firestoreBaseUrl,
  getIfesStatusReport,
  getServiceAccountAccessToken,
  notifyDiscordHealthWebhook,
  parseServiceAccountSecret,
  processDuePushReminders,
  resetIfesCachesForTest,
  runIfesCron,
  sendTestPushToUserTokens,
} from './ifes'
import {
  handleCeturbProxyRequest,
  handleGeocontrolProxyRequest,
  resetCeturbCachesForTest,
} from './ceturb'
import type { MoodleAttemptLimiterNamespaceLike } from './moodle'
import {
  handleQAcademicoLoginRequest,
  handleQAcademicoSyncRequest,
} from './qacademico'
import {
  deleteHubNoteFile,
  fetchHubIaContext,
  buildSoulInstruction,
  listHubNotesTree,
  MITA_CHAT_IDENTITY,
  readHubNoteFile,
  readHubNoteForAssistant,
  rememberHubFact,
  resetHubIaCachesForTest,
  resolvePersona,
  saveHubNote,
  searchHubNotes,
  tuneHubPersona,
  writeHubNoteFile,
} from './hubIa'
import { runDailyAutomationsCron } from './dailyAutomations'
import { queryDadosEsResource, resetDadosEsCachesForTest, searchDadosEs } from './dadosEs'
import { runMoodleSyncCron } from './moodleCron'
import { handleZernioRequest } from './zernio'

export { MoodleAttemptLimiter } from './moodle'

export const DEFAULT_OWNER_UID = 'tH4A7sYnH1WDUdBVDd1mfltMPdj2'
export const OWNER_DAILY_MSG_LIMIT = 150
export const OWNER_DAILY_PHOTO_LIMIT = 30
export const SECONDARY_DAILY_MSG_LIMIT = 40
export const SECONDARY_DAILY_PHOTO_LIMIT = 10
const CALENDAR_TOOL_NAMES = new Set([
  'criar_evento',
  'listar_eventos',
  'editar_evento',
  'apagar_evento',
])
export const MAX_AGENT_TOOL_STEPS = 6
export const PC_ONLINE_MAX_AGE_MS = 90_000
export const DEFAULT_GITHUB_REPO = 'ianrtaniguchi/meu-treino'
export const GITHUB_API_BASE_URL = 'https://api.github.com'
export const AGENT_TOOL_NAMES = new Set([
  'check_pc_status',
  'dispatch_pc_task',
  'resume_pc_task',
  'get_pc_task_status',
  'delegate_github_task',
  'save_hub_note',
  'remember_hub_fact',
  'search_hub_notes',
  'read_hub_note',
  'tune_persona',
  'search_dados_es',
  'query_dados_es_resource',
])
const OWNER_ONLY_TOOL_NAMES = new Set([
  'propose_expense',
  'get_expense_summary',
  ...AGENT_TOOL_NAMES,
])

export interface RateLimiterBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>
}

export interface KVNamespaceLike {
  get(key: string): Promise<string | null>
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>
}

export interface Env {
  /** Service token do Cloudflare Access para o servidor LLM local. */
  LOCAL_MODELS?: LocalModelsNamespace
  CF_ACCESS_CLIENT_ID?: string
  CF_ACCESS_CLIENT_SECRET?: string
  /** Secret para o chat e a transcrição no Groq. */
  GROQ_API_KEY?: string
  GROQ_QUOTA?: GroqQuotaBinding
  /** Modelo principal forçado pelo Worker (padrão: "openai/gpt-oss-120b") */
  GROQ_MODEL?: string
  /** Modelo de fallback caso o principal retorne 404, modelo indisponível ou 5xx */
  GROQ_FALLBACK_MODEL?: string
  /** Esforço de raciocínio para modelos gpt-oss ("low" | "medium" | "high") */
  GROQ_REASONING_EFFORT?: string
  GEMINI_API_KEY?: string
  /** Modelo Gemini usado como fallback do chat principal. */
  GEMINI_ASSISTANT_MODEL?: string
  GEMINI_MEAL_MODEL?: string
  GEMINI_FACULTY_SCHEDULE_MODEL?: string
  GEMINI_ASSISTANT_PHOTO_MODEL?: string
  GEMINI_SUGGESTIONS_MODEL?: string
  GEMINI_BRIEFING_MODEL?: string
  /** ID do projeto Firebase (padrão: "meu-treino-2007") */
  FIREBASE_PROJECT_ID?: string
  /** UID do proprietário (dono da agenda Google Calendar e cota de 150 msgs / 30 fotos) */
  OWNER_UID?: string
  /** UID autorizado (legado) ou lista em ALLOWED_UIDS */
  ALLOWED_UID?: string
  /** Lista explícita de UIDs autorizados separados por vírgula (sem "*") */
  ALLOWED_UIDS?: string
  /** Origens permitidas no CORS separadas por vírgula */
  ALLOWED_ORIGINS?: string
  /** Limite por minuto por UID (padrão: "20") */
  RATE_LIMIT_PER_MIN?: string
  /** Binding opcional de Rate Limiting da Cloudflare */
  RATE_LIMITER?: RateLimiterBinding
  /** Binding opcional de Workers KV para rate limiting distribuído */
  RATE_LIMIT_KV?: KVNamespaceLike
  /** Durable Object SQLite que limita tentativas de login do AVA por usuário */
  MOODLE_ATTEMPT_LIMITER?: MoodleAttemptLimiterNamespaceLike
  /** Secrets do Google Calendar OAuth 2.0 (opcionais; se faltarem, só a agenda retorna erro claro) */
  GOOGLE_CLIENT_ID?: string
  GOOGLE_CLIENT_SECRET?: string
  GOOGLE_REFRESH_TOKEN?: string
  /** JSON completo da Service Account do Firebase (usado no cron de notícias do Ifes e no envio de Web Push via FCM HTTP v1) */
  FCM_SERVICE_ACCOUNT?: string
  /** Chave da API da Fish Audio para síntese de voz (TTS) do assistente */
  FISH_AUDIO_API_KEY?: string
  /** reference_id da voz na Fish Audio (padrão: "a5b93aeddcc948c19ea04f0afe9d178c" - Jarvis) */
  FISH_AUDIO_REFERENCE_ID?: string
  /** Modelo da Fish Audio enviado no header "model" (padrão: "s3-pro-free") */
  FISH_AUDIO_MODEL?: string
  /** Token PAT do GitHub para delegação remota via Issues (`delegate_github_task`) */
  GITHUB_TOKEN?: string
  /** Repositório GitHub no formato "owner/repo" (padrão: "ianrtaniguchi/meu-treino") */
  GITHUB_REPO?: string
  /** Chave da Zernio para publicações do proprietário */
  ZERNIO_API_KEY?: string
  /** Token PAT fine-grained para o repositório de memória `hub-ia` (leitura e gravação em `notas/`) */
  GITHUB_HUB_TOKEN?: string
  /** Repositório do hub de memória no formato "owner/repo" (padrão: "ianrtaniguchi/hub-ia") */
  GITHUB_HUB_REPO?: string
  /** Webhook opcional do Discord para alertas de saúde e falhas do cron */
  DISCORD_HEALTH_WEBHOOK_URL?: string
  /** Credenciais opcionais do AVA (Moodle) para sincronização automática no cron */
  MOODLE_BASE_URL?: string
  MOODLE_USERNAME?: string
  MOODLE_PASSWORD?: string
  MOODLE_TOKEN?: string
  /** Credenciais/JWT opcionais da API de Partidas da Ceturb-ES (`api.partidas.ceturb.es.gov.br`) */
  CETURB_PARTIDAS_JWT?: string
  CETURB_PARTIDAS_LOGIN?: string
  CETURB_PARTIDAS_PASSWORD?: string
  CETURB_PARTIDAS_IDENTIFICADOR?: string
}

export const GOOGLE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'
export const GROQ_CHAT_URL = 'https://api.groq.com/openai/v1/chat/completions'
export const GROQ_TRANSCRIBE_URL = 'https://api.groq.com/openai/v1/audio/transcriptions'
export const DEFAULT_TRANSCRIBE_MODEL = 'whisper-large-v3-turbo'
export const FISH_AUDIO_TTS_URL = 'https://api.fish.audio/v1/tts'
export const DEFAULT_FISH_AUDIO_REFERENCE_ID = 'a5b93aeddcc948c19ea04f0afe9d178c'
export const DEFAULT_FISH_AUDIO_MODEL = 's3-pro-free'
export const MAX_TTS_CHARS = 2_500

function humanizeLatexForSpeech(input: string): string {
  if (!/\\[\[\]()]|\$\$|\\[a-zA-Z]{2,}/.test(input)) return input
  return input
    .replace(/\\\[([\s\S]*?)\\\]/g, ' $1 ')
    .replace(/\\\(([\s\S]*?)\\\)/g, '$1')
    .replace(/\$\$([\s\S]*?)\$\$/g, ' $1 ')
    .replace(/\\frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g, '$1 sobre $2')
    .replace(/\\sqrt\s*\{([^{}]+)\}/g, 'raiz de $1')
    .replace(/\\(?:text|mathrm|mathbf|mathit|operatorname)\s*\{([^{}]+)\}/g, '$1')
    .replace(/\\int\b/g, ' integral ')
    .replace(/\\sum\b/g, ' somatório ')
    .replace(/\\prod\b/g, ' produtório ')
    .replace(/\\lim\b/g, ' limite ')
    .replace(/\\infty\b/g, ' infinito ')
    .replace(/\\approx\b/g, ' aproximadamente ')
    .replace(/\\neq\b/g, ' diferente de ')
    .replace(/\\(?:leq|le)\b/g, ' menor ou igual a ')
    .replace(/\\(?:geq|ge)\b/g, ' maior ou igual a ')
    .replace(/\\pm\b/g, ' mais ou menos ')
    .replace(/\\(?:times|cdot)\b/g, ' vezes ')
    .replace(/\\(?:to|rightarrow)\b/g, ' tende a ')
    .replace(/\\arctan\b/g, 'arco tangente ')
    .replace(/\\arcsin\b/g, 'arco seno ')
    .replace(/\\arccos\b/g, 'arco cosseno ')
    .replace(/\\sin\b/g, 'seno ')
    .replace(/\\cos\b/g, 'cosseno ')
    .replace(/\\tan\b/g, 'tangente ')
    .replace(/\\ln\b/g, 'l n ')
    .replace(/\\log\b/g, 'log ')
    .replace(/\\alpha\b/g, 'alfa')
    .replace(/\\beta\b/g, 'beta')
    .replace(/\\gamma\b/g, 'gama')
    .replace(/\\(?:delta|Delta)\b/g, 'delta')
    .replace(/\\theta\b/g, 'teta')
    .replace(/\\lambda\b/g, 'lambda')
    .replace(/\\pi\b/g, 'pi')
    .replace(/\\sigma\b/g, 'sigma')
    .replace(/\\omega\b/g, 'ômega')
    .replace(/\\[,;:!]/g, ' ')
    .replace(/\\(?:quad|qquad)\b/g, ' ')
    .replace(/\\[a-zA-Z]+/g, ' ')
    .replace(/[{}]/g, '')
}

export function sanitizeTtsText(raw: string): string {
  return humanizeLatexForSpeech(raw)
    .replace(/```[\s\S]*?```/g, ' bloco de código ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/https?:\/\/\S+/g, 'link')
    .replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, '')
    .replace(/\r?\n{2,}/g, '. ')
    .replace(/\r?\n/g, ', ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, MAX_TTS_CHARS)
}
export const MAX_AUDIO_BODY_BYTES = 10 * 1024 * 1024 // 10 MB
export const MIN_AUDIO_FILE_BYTES = 256
export const GOOGLE_OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token'
export const GOOGLE_CALENDAR_EVENTS_URL =
  'https://www.googleapis.com/calendar/v3/calendars/primary/events'
export const CALENDAR_TIMEZONE = 'America/Sao_Paulo'

const MOODLE_MAX_BODY_BYTES = 64 * 1024
const MOODLE_REST_TIMEOUT_MS = 20_000

export const MAX_BODY_BYTES = 64 * 1024 // 64 KB
/** Limite do corpo da rota /analyze-meal (foto do prato já reduzida no cliente, em data URL base64) */
export const MAX_IMAGE_BODY_BYTES = 1_500_000
const MEAL_IMAGE_DATA_URL_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/
const MEAL_ANALYSIS_PROMPT = `Analise a foto do prato e estime os alimentos visíveis e a porção de cada um.
Use nomes em português do Brasil. Informe gramas, calorias e macronutrientes para a porção total visível de cada item. Se a imagem não tiver comida, retorne a lista de itens vazia.`
const ASSISTANT_PHOTO_PROMPT = `Analise a foto e o texto opcional e retorne apenas JSON com uma intenção e uma proposta:
Preencha apenas o objeto correspondente à intenção escolhida, ou message quando a intenção for unclear.
Escolha meal para alimento/refeição, expense para recibo/nota/comprovante e event para compromisso, agenda, prova ou prazo; se não for possível identificar os dados essenciais, use unclear e explique brevemente em message.
Para refeição, estime apenas alimentos visíveis e porções. Para gasto, extraia somente valor total em centavos, categoria, estabelecimento e data. NUNCA extraia, reproduza ou retorne número de cartão, CPF, conta, agência, chave PIX ou dado bancário; não inclua texto OCR bruto.
Use AAAA-MM-DD para a data de refeição ou gasto. Para evento, título e início são obrigatórios. Retorne início e fim, quando visível, no formato ISO 8601 com o deslocamento do fuso America/Sao_Paulo. Não crie nem salve nada; apenas produza uma proposta. Use português do Brasil e não invente campos ilegíveis.`
const FACULTY_SCHEDULE_ANALYSIS_PROMPT = `Leia a grade de horários das aulas na imagem. Não invente dados ilegíveis; use strings vazias para campos ausentes e null para professor ausente.
Use o nome do dia em português, horário 24h HH:mm, e inclua uma aula por linha/horário visível. Se não houver aulas legíveis, retorne a lista de aulas vazia.`
export const MAX_MESSAGES = 40
export const MAX_MESSAGE_CHARS = 12_000
export const MAX_TOKENS_CEILING = 2_048
export const DEFAULT_MAX_TOKENS = 2_048
const CHAT_RECOVERY_MAX_TOKENS = 4_096
export const DEFAULT_MODEL = 'openai/gpt-oss-120b'
export const DEFAULT_FALLBACK_MODEL = 'openai/gpt-oss-20b'
export const DEFAULT_REASONING_EFFORT = 'medium'
export const FIRESTORE_KEY_CACHE_TTL_MS = 5 * 60_000 // 5 minutos

const VALID_REASONING_EFFORTS = new Set(['low', 'medium', 'high'])

const ALLOWED_TOP_FIELDS = new Set([
  'messages',
  'tools',
  'tool_choice',
  'temperature',
  'max_tokens',
  'stream',
  'unrestricted',
  'local_model',
  'calendar_action',
  'reminder_action',
  'agent_action',
  'persona_id',
  'context',
  'cloud_model',
  'adaptive_context',
])

const ALLOWED_ROLES = new Set(['system', 'user', 'assistant', 'tool'])

// ---------- Cache de JWKS do Google e Cache da chave por UID (5 min) ----------

interface CachedJwks {
  keys: JsonWebKeyWithKid[]
  expiresAt: number
}

export interface JsonWebKeyWithKid extends JsonWebKey {
  kid?: string
}

let jwksCache: CachedJwks | null = null
const memoryRateBuckets = new Map<string, { count: number; windowStartMs: number }>()
const memoryDailyQuotaBuckets = new Map<string, number>()
const memorySuggestionCache = new Map<string, { expiresAt: number; suggestions: string[] }>()
let googleAccessTokenCache: { accessToken: string; expiresAt: number } | null = null

export function resetWorkerCachesForTest() {
  jwksCache = null
  memoryRateBuckets.clear()
  memoryDailyQuotaBuckets.clear()
  memorySuggestionCache.clear()
  googleAccessTokenCache = null
  resetIfesCachesForTest()
  resetCeturbCachesForTest()
  resetHubIaCachesForTest()
  resetDadosEsCachesForTest()
}

/**
 * Verifica se o `uid` pertence ao proprietário principal (`OWNER_UID`).
 * Apenas o proprietário tem acesso às ferramentas do Google Calendar e à cota ampliada (150 msgs / 30 fotos).
 */
export function isOwnerUid(uid: string | undefined, env: Env): boolean {
  const cleanUid = (uid ?? '').trim()
  if (!cleanUid) return false
  const owner = (env.OWNER_UID ?? env.ALLOWED_UID?.split(',')[0] ?? DEFAULT_OWNER_UID).trim()
  if (!owner || owner === '*' || owner === '[SEU_UID]' || owner === '[COLE_SEU_UID_AQUI]') {
    return false
  }
  return cleanUid === owner
}

/**
 * Verifica se o `uid` extraído do JWT do Firebase Auth está na lista explícita `ALLOWED_UIDS` / `ALLOWED_UID`.
 * Recusa curingas (`"*"`, `"any"`), strings vazias e placeholders não configurados.
 */
export function isUidAllowed(uid: string | undefined, env: Env): uid is string {
  const cleanUid = (uid ?? '').trim()
  if (!cleanUid || cleanUid === '*' || cleanUid.toLowerCase() === 'any') return false

  const rawSource =
    env.ALLOWED_UIDS !== undefined
      ? env.ALLOWED_UIDS
      : env.ALLOWED_UID !== undefined
        ? env.ALLOWED_UID
        : ''
  const raw = String(rawSource ?? '').trim()
  if (!raw) return false

  const tokens = raw
    .split(',')
    .map((s) => s.trim())
    .filter(
      (s) =>
        Boolean(s) &&
        s !== '*' &&
        s.toLowerCase() !== 'any' &&
        s !== '[SEU_UID]' &&
        s !== '[COLE_SEU_UID_AQUI]',
    )

  if (tokens.length === 0) return false
  return tokens.includes(cleanUid)
}

// ---------- Validação da chave do Groq (exclusivamente via secret GROQ_API_KEY do Worker) ----------

/**
 * Valida o formato da chave do Groq:
 * começa com "gsk_", tamanho razoável (20 a 200 caracteres), sem espaços em branco.
 */
export function isValidGroqApiKey(value: unknown): value is string {
  if (typeof value !== 'string') return false
  if (!value.startsWith('gsk_')) return false
  if (value.length < 20 || value.length > 200) return false
  if (/\s/.test(value)) return false
  return /^gsk_[A-Za-z0-9_-]+$/.test(value)
}

export function buildFirestoreUserDocUrl(projectId: string, uid: string): string {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/users/${encodeURIComponent(uid)}`
}

/**
 * Resolve a chave do Groq exclusivamente a partir do secret `env.GROQ_API_KEY` do Worker.
 * Não lê mais `groqApiKey` do Firestore.
 */
function resolveGroqApiKey(env: Env): string {
  const secretKey = env.GROQ_API_KEY?.trim()
  if (!secretKey || !isValidGroqApiKey(secretKey)) {
    throw new Error('chave do assistente não configurada')
  }
  return secretKey
}

// ---------- JWKS do Google ----------

function parseMaxAgeSeconds(cacheControl: string | null): number {
  if (!cacheControl) return 3600
  const m = cacheControl.match(/max-age=(\d+)/i)
  if (!m) return 3600
  const sec = Number.parseInt(m[1], 10)
  return Number.isFinite(sec) && sec > 0 ? sec : 3600
}

async function getGoogleJwks(
  fetcher: typeof fetch = fetch,
  nowMs = Date.now(),
): Promise<JsonWebKeyWithKid[]> {
  if (jwksCache && nowMs < jwksCache.expiresAt) {
    return jwksCache.keys
  }
  const res = await fetcher(GOOGLE_JWKS_URL)
  if (!res.ok) {
    throw new Error('Falha ao obter chaves públicas de verificação.')
  }
  const ttlSec = parseMaxAgeSeconds(res.headers.get('cache-control'))
  const body = (await res.json()) as { keys?: JsonWebKeyWithKid[] }
  if (!body || !Array.isArray(body.keys) || body.keys.length === 0) {
    throw new Error('Formato de JWKS inválido.')
  }
  jwksCache = {
    keys: body.keys,
    expiresAt: nowMs + ttlSec * 1000,
  }
  return jwksCache.keys
}

// ---------- Decodificação e verificação RS256 do Firebase ID Token ----------

function base64UrlToUint8Array(b64url: string): Uint8Array {
  const pad = '==='.slice((b64url.length + 3) % 4)
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/') + pad
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function decodeJwtSegment<T>(seg: string): T {
  const bytes = base64UrlToUint8Array(seg)
  const json = new TextDecoder().decode(bytes)
  return JSON.parse(json) as T
}

interface JwtHeader {
  alg?: string
  kid?: string
  typ?: string
}

export interface FirebaseJwtPayload {
  iss?: string
  aud?: string
  sub?: string
  exp?: number
  iat?: number
  auth_time?: number
}

export async function verifyFirebaseIdToken(
  token: string,
  projectId: string,
  fetcher: typeof fetch = fetch,
  nowMs = Date.now(),
): Promise<FirebaseJwtPayload> {
  const parts = token.split('.')
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    throw new Error('Token JWT malformado.')
  }

  let header: JwtHeader
  let payload: FirebaseJwtPayload
  try {
    header = decodeJwtSegment<JwtHeader>(parts[0])
    payload = decodeJwtSegment<FirebaseJwtPayload>(parts[1])
  } catch {
    throw new Error('Cabeçalho ou payload do JWT inválido.')
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    throw new Error('Algoritmo ou kid do JWT inválido.')
  }

  const nowSec = Math.floor(nowMs / 1000)
  const expectedIss = `https://securetoken.google.com/${projectId}`

  if (payload.iss !== expectedIss) {
    throw new Error('Emissor (iss) do token inválido.')
  }
  if (payload.aud !== projectId) {
    throw new Error('Audiência (aud) do token inválida.')
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Token expirado.')
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 60) {
    throw new Error('Timestamp de emissão (iat) inválido.')
  }
  if (typeof payload.sub !== 'string' || payload.sub.trim().length === 0) {
    throw new Error('Subject (sub) ausente no token.')
  }

  const keys = await getGoogleJwks(fetcher, nowMs)
  const jwk = keys.find((k) => k.kid === header.kid)
  if (!jwk) {
    throw new Error('Chave pública (kid) não encontrada no JWKS.')
  }

  const cryptoKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify'],
  )

  const signedData = new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
  const signature = base64UrlToUint8Array(parts[2])

  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    signature as BufferSource,
    signedData as BufferSource,
  )
  if (!valid) {
    throw new Error('Assinatura do token inválida.')
  }

  return payload
}

// ---------- Rate Limiting simples por UID ----------

async function checkRateLimit(uid: string, env: Env, nowMs = Date.now()): Promise<{ allowed: boolean; retryAfter?: number }> {
  if (env.RATE_LIMITER) {
    const res = await env.RATE_LIMITER.limit({ key: uid })
    return { allowed: res.success }
  }

  const maxPerMin = Math.max(1, Number.parseInt(env.RATE_LIMIT_PER_MIN ?? '20', 10) || 20)
  const minuteBucket = Math.floor(nowMs / 60_000)

  if (env.RATE_LIMIT_KV) {
    const kvKey = `rl:${uid}:${minuteBucket}`
    const raw = await env.RATE_LIMIT_KV.get(kvKey)
    const count = raw ? Number.parseInt(raw, 10) || 0 : 0
    if (count >= maxPerMin) return { allowed: false, retryAfter: Math.ceil((60_000 - nowMs % 60_000) / 1000) }
    await env.RATE_LIMIT_KV.put(kvKey, String(count + 1), { expirationTtl: 120 })
    return { allowed: true }
  }

  const existing = memoryRateBuckets.get(uid)
  if (!existing || nowMs - existing.windowStartMs >= 60_000) {
    memoryRateBuckets.set(uid, { count: 1, windowStartMs: nowMs })
    return { allowed: true }
  }
  if (existing.count >= maxPerMin) {
    return { allowed: false, retryAfter: Math.ceil((existing.windowStartMs + 60_000 - nowMs) / 1000) }
  }
  existing.count += 1
  return { allowed: true }
}

export type DailyQuotaKind = 'msg' | 'photo'

export function formatSaoPauloDayKey(nowMs = Date.now()): string {
  // America/Sao_Paulo é UTC-3 fixo
  const spDate = new Date(nowMs - 3 * 3600_000)
  return spDate.toISOString().slice(0, 10)
}

export function getDailyQuotaLimit(uid: string, kind: DailyQuotaKind, env: Env): number {
  const owner = isOwnerUid(uid, env)
  if (kind === 'photo') {
    return owner ? OWNER_DAILY_PHOTO_LIMIT : SECONDARY_DAILY_PHOTO_LIMIT
  }
  return owner ? OWNER_DAILY_MSG_LIMIT : SECONDARY_DAILY_MSG_LIMIT
}

export function buildFirestoreQuotaDocUrl(
  projectId: string,
  uid: string,
  dayKey: string,
  kind: DailyQuotaKind,
): string {
  const docId = `${uid}_${dayKey}_${kind}`
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/usageQuotas/${encodeURIComponent(docId)}`
}

/**
 * Verifica e incrementa a cota diária por UID (`msg` ou `photo`):
 * 1) Se `env.RATE_LIMIT_KV` (Workers KV) estiver vinculado, persiste em `quota:{kind}:{uid}:{YYYY-MM-DD}` (TTL 48h).
 * 2) Caso contrário, se `env.FCM_SERVICE_ACCOUNT` estiver configurado, persiste no Firestore em
 *    `usageQuotas/{uid}_{YYYY-MM-DD}_{kind}` via REST API com o token OAuth2 da Service Account.
 * 3) Em testes unitários sem KV nem Service Account, usa o mapa de teste `memoryDailyQuotaBuckets`.
 */
export async function checkAndConsumeDailyQuota(
  uid: string,
  kind: DailyQuotaKind,
  env: Env,
  deps: { fetcher?: typeof fetch; nowMs?: number } = {},
): Promise<{ allowed: boolean; limit: number; used: number }> {
  const fetcher = deps.fetcher ?? fetch
  const nowMs = deps.nowMs ?? Date.now()
  const dayKey = formatSaoPauloDayKey(nowMs)
  const limit = getDailyQuotaLimit(uid, kind, env)
  const kvKey = `quota:${kind}:${uid}:${dayKey}`

  // 1. Workers KV
  if (env.RATE_LIMIT_KV) {
    const raw = await env.RATE_LIMIT_KV.get(kvKey)
    const count = raw ? Number.parseInt(raw, 10) || 0 : 0
    if (count >= limit) {
      return { allowed: false, limit, used: count }
    }
    await env.RATE_LIMIT_KV.put(kvKey, String(count + 1), { expirationTtl: 172_800 })
    return { allowed: true, limit, used: count + 1 }
  }

  // 2. Firestore (coleção usageQuotas via FCM_SERVICE_ACCOUNT)
  if (env.FCM_SERVICE_ACCOUNT && env.FCM_SERVICE_ACCOUNT.trim()) {
    const projectId = (env.FIREBASE_PROJECT_ID ?? 'meu-treino-2007').trim() || 'meu-treino-2007'
    const sa = parseServiceAccountSecret(env.FCM_SERVICE_ACCOUNT, projectId)
    const accessToken = await getServiceAccountAccessToken(sa, fetcher, nowMs)
    const docUrl = buildFirestoreQuotaDocUrl(projectId, uid, dayKey, kind)

    let count = 0
    const getRes = await fetcher(docUrl, {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
    })
    if (getRes.ok) {
      const docJson = (await getRes.json()) as {
        fields?: { count?: { integerValue?: string; doubleValue?: number } }
      }
      const rawInt = docJson?.fields?.count?.integerValue
      const rawDbl = docJson?.fields?.count?.doubleValue
      count =
        rawInt !== undefined
          ? Number.parseInt(String(rawInt), 10) || 0
          : typeof rawDbl === 'number'
            ? rawDbl
            : 0
    }

    if (count >= limit) {
      return { allowed: false, limit, used: count }
    }

    const nextCount = count + 1
    await fetcher(docUrl, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        fields: {
          uid: { stringValue: uid },
          day: { stringValue: dayKey },
          kind: { stringValue: kind },
          count: { integerValue: String(nextCount) },
          updatedAt: { stringValue: new Date(nowMs).toISOString() },
        },
      }),
    })
    return { allowed: true, limit, used: nextCount }
  }

  // 3. Fallback apenas para testes unitários locais sem KV nem Service Account
  const count = memoryDailyQuotaBuckets.get(kvKey) ?? 0
  if (count >= limit) {
    return { allowed: false, limit, used: count }
  }
  memoryDailyQuotaBuckets.set(kvKey, count + 1)
  return { allowed: true, limit, used: count + 1 }
}

// ---------- CORS e Respostas JSON ----------

function getAllowedOrigins(env: Env): Set<string> {
  const raw = env.ALLOWED_ORIGINS ?? 'https://treino.taniguchi.dev,https://ianrtaniguchi.github.io,http://localhost:5173'
  return new Set(
    raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  )
}

function buildCorsHeaders(origin: string): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  }
}

function jsonResponse(
  status: number,
  body: Record<string, unknown>,
  origin?: string | null,
  retryAfter?: number,
): Response {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    ...(origin ? buildCorsHeaders(origin) : {}),
  }
  if (retryAfter !== undefined) {
    headers['Retry-After'] = String(retryAfter)
    if (origin) headers['Access-Control-Expose-Headers'] = 'Retry-After'
  }
  return new Response(JSON.stringify(body), { status, headers })
}

function getMoodleTokenEndpoint(baseUrl: string): URL | null {
  let url: URL
  try {
    url = new URL(baseUrl)
  } catch {
    return null
  }

  const hostname = url.hostname.toLowerCase()
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !hostname.endsWith('.ifes.edu.br') ||
    /^\d+(?:\.\d+)*$/.test(hostname)
  ) {
    return null
  }

  url.pathname = `${url.pathname.replace(/\/+$/, '')}/login/token.php`
  return url
}

async function hashMoodleUsername(username: string): Promise<string> {
  const normalized = username.trim().toLowerCase()
  const digest = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalized)),
  )
  return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function handleMoodleTokenRequest(
  request: Request,
  origin: string,
  env: Env,
  fetcher: typeof fetch,
  nowMs: number,
): Promise<Response> {
  const contentLength = request.headers.get('Content-Length')
  if (contentLength && Number.parseInt(contentLength, 10) > MOODLE_MAX_BODY_BYTES) {
    return jsonResponse(400, { error: 'requisição inválida' }, origin)
  }

  let input: Record<string, unknown>
  try {
    const bytes = await request.arrayBuffer()
    if (bytes.byteLength > MOODLE_MAX_BODY_BYTES) {
      return jsonResponse(400, { error: 'requisição inválida' }, origin)
    }
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return jsonResponse(400, { error: 'requisição inválida' }, origin)
    }
    input = parsed as Record<string, unknown>
  } catch {
    return jsonResponse(400, { error: 'requisição inválida' }, origin)
  }

  const baseUrl = typeof input.baseUrl === 'string' ? input.baseUrl : ''
  const username = typeof input.username === 'string' ? input.username.trim() : ''
  const password = typeof input.password === 'string' ? input.password : ''
  const endpoint = getMoodleTokenEndpoint(baseUrl)
  if (!endpoint || !username || !password) {
    return jsonResponse(400, { error: 'requisição inválida' }, origin)
  }
  if (!env.MOODLE_ATTEMPT_LIMITER) {
    return jsonResponse(503, { error: 'serviço não respondeu' }, origin)
  }

  try {
    const usernameHash = await hashMoodleUsername(username)
    const limiter = env.MOODLE_ATTEMPT_LIMITER.get(
      env.MOODLE_ATTEMPT_LIMITER.idFromName(usernameHash),
    )
    const limitResponse = await limiter.fetch(
      new Request('https://moodle-attempt-limiter/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nowMs }),
      }),
    )
    const limitBody = (await limitResponse.json()) as { allowed?: unknown }
    if (!limitResponse.ok || typeof limitBody.allowed !== 'boolean') {
      return jsonResponse(503, { error: 'serviço não respondeu' }, origin)
    }
    if (!limitBody.allowed) {
      return jsonResponse(429, { error: 'limite de tentativas atingido' }, origin)
    }

    const moodleResponse = await fetcher(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        username,
        password,
        service: 'moodle_mobile_app',
      }),
      redirect: 'manual',
    })
    if (
      moodleResponse.redirected ||
      (moodleResponse.status >= 300 && moodleResponse.status < 400) ||
      (moodleResponse.url && new URL(moodleResponse.url).hostname.toLowerCase() !== endpoint.hostname.toLowerCase())
    ) {
      return jsonResponse(502, { error: 'serviço não respondeu' }, origin)
    }

    let moodleBody: unknown
    try {
      moodleBody = await moodleResponse.json()
    } catch {
      return jsonResponse(502, { error: 'serviço não respondeu' }, origin)
    }
    if (!moodleBody || typeof moodleBody !== 'object' || Array.isArray(moodleBody)) {
      return jsonResponse(502, { error: 'serviço não respondeu' }, origin)
    }

    const responseFields = moodleBody as Record<string, unknown>
    if (responseFields.errorcode === 'invalidlogin') {
      return jsonResponse(401, { error: 'usuário ou senha inválidos' }, origin)
    }
    if (!moodleResponse.ok || typeof responseFields.token !== 'string' || !responseFields.token) {
      return jsonResponse(502, { error: 'serviço não respondeu' }, origin)
    }
    return jsonResponse(200, { token: responseFields.token }, origin)
  } catch {
    return jsonResponse(502, { error: 'serviço não respondeu' }, origin)
  }
}

function getMoodleRestEndpoint(baseUrl: string): URL | null {
  let url: URL
  try {
    url = new URL(baseUrl)
  } catch {
    return null
  }

  const hostname = url.hostname.toLowerCase()
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !hostname.endsWith('.ifes.edu.br') ||
    /^\d+(?:\.\d+)*$/.test(hostname)
  ) {
    return null
  }

  url.pathname = `${url.pathname.replace(/\/+$/, '')}/webservice/rest/server.php`
  url.searchParams.set('moodlewsrestformat', 'json')
  return url
}

async function handleMoodleRestRequest(
  request: Request,
  origin: string,
  fetcher: typeof fetch,
): Promise<Response> {
  const contentLength = request.headers.get('Content-Length')
  if (contentLength && Number.parseInt(contentLength, 10) > MOODLE_MAX_BODY_BYTES) {
    return jsonResponse(400, { error: 'requisição inválida' }, origin)
  }

  let input: Record<string, unknown>
  try {
    const bytes = await request.arrayBuffer()
    if (bytes.byteLength > MOODLE_MAX_BODY_BYTES) {
      return jsonResponse(400, { error: 'requisição inválida' }, origin)
    }
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return jsonResponse(400, { error: 'requisição inválida' }, origin)
    }
    input = parsed as Record<string, unknown>
  } catch {
    return jsonResponse(400, { error: 'requisição inválida' }, origin)
  }

  const baseUrl = typeof input.baseUrl === 'string' ? input.baseUrl : ''
  const wstoken = typeof input.wstoken === 'string' ? input.wstoken : ''
  const wsfunction = typeof input.wsfunction === 'string' ? input.wsfunction : ''
  const params = input.params
  const endpoint = getMoodleRestEndpoint(baseUrl)
  if (
    !endpoint ||
    !wstoken ||
    !/^[a-zA-Z0-9_]+$/.test(wsfunction) ||
    !params ||
    typeof params !== 'object' ||
    Array.isArray(params)
  ) {
    return jsonResponse(400, { error: 'requisição inválida' }, origin)
  }

  const form = new URLSearchParams({ wstoken, wsfunction })
  form.set('moodlewsrestformat', 'json')
  const appendParameter = (key: string, value: unknown, depth = 0): boolean => {
    if (!key || depth > 10) return false
    if (
      typeof value === 'string' ||
      typeof value === 'number' && Number.isFinite(value) ||
      typeof value === 'boolean'
    ) {
      form.append(key, String(value))
      return true
    }
    if (Array.isArray(value)) {
      return value.every((item, index) => appendParameter(`${key}[${index}]`, item, depth + 1))
    }
    if (value && typeof value === 'object') {
      return Object.entries(value).every(([nestedKey, nestedValue]) =>
        appendParameter(`${key}[${nestedKey}]`, nestedValue, depth + 1),
      )
    }
    return false
  }
  for (const [key, value] of Object.entries(params as Record<string, unknown>)) {
    if (
      ['wstoken', 'wsfunction', 'moodlewsrestformat'].includes(key) ||
      !appendParameter(key, value)
    ) {
      return jsonResponse(400, { error: 'requisição inválida' }, origin)
    }
  }

  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), MOODLE_REST_TIMEOUT_MS)
  try {
    const moodleResponse = await fetcher(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': 'MoodleMobile',
      },
      body: form,
      redirect: 'manual',
      signal: controller.signal,
    })
    if (
      moodleResponse.redirected ||
      (moodleResponse.status >= 300 && moodleResponse.status < 400) ||
      (moodleResponse.url && new URL(moodleResponse.url).origin !== endpoint.origin)
    ) {
      return jsonResponse(502, { error: 'serviço não respondeu' }, origin)
    }

    let moodleBody: unknown
    try {
      moodleBody = await moodleResponse.json()
    } catch {
      return jsonResponse(
        moodleResponse.ok ? 502 : moodleResponse.status,
        { error: `O Moodle respondeu HTTP ${moodleResponse.status} com conteúdo inválido.` },
        origin,
      )
    }

    if (!moodleBody || typeof moodleBody !== 'object' || Array.isArray(moodleBody)) {
      return new Response(JSON.stringify(moodleBody), {
        status: moodleResponse.status,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          ...buildCorsHeaders(origin),
        },
      })
    }
    const moodleFields = moodleBody as Record<string, unknown>
    const hasMoodleError =
      typeof moodleFields.exception === 'string' ||
      typeof moodleFields.errorcode === 'string' ||
      !moodleResponse.ok
    if (hasMoodleError) {
      const details = [
        typeof moodleFields.message === 'string' ? moodleFields.message : '',
        typeof moodleFields.debuginfo === 'string' ? moodleFields.debuginfo : '',
      ].filter(Boolean)
      const fallback =
        typeof moodleFields.error === 'string'
          ? moodleFields.error
          : `O Moodle respondeu HTTP ${moodleResponse.status}.`
      return new Response(
        JSON.stringify({
          error: details.join(' — ') || fallback,
          ...(typeof moodleFields.exception === 'string'
            ? { exception: moodleFields.exception }
            : {}),
          ...(typeof moodleFields.errorcode === 'string'
            ? { errorcode: moodleFields.errorcode }
            : {}),
        }),
        {
          status: moodleResponse.ok ? 502 : moodleResponse.status,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            ...buildCorsHeaders(origin),
          },
        },
      )
    }

    return new Response(JSON.stringify(moodleBody), {
      status: moodleResponse.status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        ...buildCorsHeaders(origin),
      },
    })
  } catch {
    if (controller.signal.aborted) {
      return jsonResponse(504, { error: 'Tempo limite de resposta do Moodle excedido (20 s).' }, origin)
    }
    return jsonResponse(502, { error: 'serviço não respondeu' }, origin)
  } finally {
    clearTimeout(timeoutId)
  }
}

// ---------- Validação e montagem do corpo da requisição ----------

interface ValidatedClientFields {
  adaptive_context?: { id: string; round: number; calls: number; outcomes: Array<{ name: string; ok: boolean }> }
  cloud_model?: CloudModelPreference
  context?: { id: string; round: number; calls: number; outcomes: Array<{ name: string; ok: boolean }> }
  messages?: unknown[]
  tools?: unknown[]
  tool_choice?: unknown
  temperature?: number
  max_tokens: number
  stream?: boolean
  unrestricted?: boolean
  local_model?: string
  calendar_action?: {
    tool: string
    args: Record<string, unknown>
  }
  reminder_action?: {
    tool: string
    args: Record<string, unknown>
  }
  agent_action?: {
    tool: string
    args: Record<string, unknown>
  }
  persona_id?: string
}

function validateClientPayload(raw: unknown): ValidatedClientFields {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Corpo da requisição deve ser um objeto JSON.')
  }

  const obj = raw as Record<string, unknown>

  // Recusa qualquer campo não permitido (incluindo "model" ou "reasoning_effort" enviado pelo cliente)
  for (const key of Object.keys(obj)) {
    if (!ALLOWED_TOP_FIELDS.has(key)) {
      throw new Error(`Campo não permitido: ${key}`)
    }
  }

  // Permite execução direta de ferramenta de agenda (calendar_action) sem exigir messages
  if (obj.calendar_action !== undefined) {
    if (!obj.calendar_action || typeof obj.calendar_action !== 'object' || Array.isArray(obj.calendar_action)) {
      throw new Error('Campo "calendar_action" inválido.')
    }
    const ca = obj.calendar_action as Record<string, unknown>
    if (typeof ca.tool !== 'string' || !ca.tool.trim()) {
      throw new Error('Campo "calendar_action.tool" inválido.')
    }
    const args =
      ca.args && typeof ca.args === 'object' && !Array.isArray(ca.args)
        ? (ca.args as Record<string, unknown>)
        : {}
    return {
      max_tokens: DEFAULT_MAX_TOKENS,
      calendar_action: { tool: ca.tool.trim(), args },
    }
  }

  // Permite execução direta de ferramenta de lembrete push (reminder_action) sem exigir messages
  if (obj.reminder_action !== undefined) {
    if (!obj.reminder_action || typeof obj.reminder_action !== 'object' || Array.isArray(obj.reminder_action)) {
      throw new Error('Campo "reminder_action" inválido.')
    }
    const ra = obj.reminder_action as Record<string, unknown>
    if (typeof ra.tool !== 'string' || !ra.tool.trim()) {
      throw new Error('Campo "reminder_action.tool" inválido.')
    }
    const args =
      ra.args && typeof ra.args === 'object' && !Array.isArray(ra.args)
        ? (ra.args as Record<string, unknown>)
        : {}
    return {
      max_tokens: DEFAULT_MAX_TOKENS,
      reminder_action: { tool: ra.tool.trim(), args },
    }
  }

  // Permite execução direta de ferramenta do agente autônomo (agent_action) sem exigir messages
  if (obj.agent_action !== undefined) {
    if (!obj.agent_action || typeof obj.agent_action !== 'object' || Array.isArray(obj.agent_action)) {
      throw new Error('Campo "agent_action" inválido.')
    }
    const aa = obj.agent_action as Record<string, unknown>
    if (typeof aa.tool !== 'string' || !aa.tool.trim()) {
      throw new Error('Campo "agent_action.tool" inválido.')
    }
    const args =
      aa.args && typeof aa.args === 'object' && !Array.isArray(aa.args)
        ? (aa.args as Record<string, unknown>)
        : {}
    return {
      max_tokens: DEFAULT_MAX_TOKENS,
      agent_action: { tool: aa.tool.trim(), args },
    }
  }

  if (!Array.isArray(obj.messages) || obj.messages.length === 0) {
    throw new Error('O campo "messages" é obrigatório e não pode ser vazio.')
  }
  if (obj.messages.length > MAX_MESSAGES) {
    throw new Error(`Número máximo de mensagens excedido (máx. ${MAX_MESSAGES}).`)
  }

  for (const msg of obj.messages) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
      throw new Error('Mensagem inválida na lista "messages".')
    }
    const m = msg as Record<string, unknown>
    if (typeof m.role !== 'string' || !ALLOWED_ROLES.has(m.role)) {
      throw new Error('Role de mensagem inválido.')
    }
    if (typeof m.content === 'string' && m.content.length > MAX_MESSAGE_CHARS) {
      throw new Error(`Conteúdo da mensagem excede o limite de ${MAX_MESSAGE_CHARS} caracteres.`)
    }
  }

  const out: ValidatedClientFields = {
    messages: obj.messages,
    max_tokens: DEFAULT_MAX_TOKENS,
  }
  if (obj.context !== undefined) {
    const ctx = obj.context as Record<string, unknown> | null
    if (!ctx || ctx.version !== CONTEXT_POLICY.version || typeof ctx.id !== 'string' ||
      !/^[\w-]{1,64}$/.test(ctx.id) || typeof ctx.round !== 'number' || !Number.isInteger(ctx.round) ||
      ctx.round < 0 || ctx.round > CONTEXT_POLICY.maxToolRounds || typeof ctx.calls !== 'number' ||
      !Number.isInteger(ctx.calls) || ctx.calls < ctx.round || ctx.calls >= CONTEXT_POLICY.maxProviderCalls ||
      !Array.isArray(ctx.outcomes) || ctx.outcomes.length > CONTEXT_POLICY.maxToolCallsPerRound) {
      throw new Error('Contexto de conversa inválido.')
    }
    const outcomes = ctx.outcomes.flatMap((value) =>
      typeof value?.name === 'string' && /^[a-z_]{1,48}$/.test(value.name) && typeof value.ok === 'boolean'
        ? [{ name: value.name, ok: value.ok }] : [])
    out.context = { id: ctx.id, round: ctx.round, calls: ctx.calls, outcomes }
  }

  if (obj.adaptive_context !== undefined) {
    const ctx = obj.adaptive_context as Record<string, unknown> | null
    if (!ctx || ctx.version !== CONTEXT_POLICY.version || typeof ctx.id !== 'string' ||
      !/^[\w-]{1,64}$/.test(ctx.id) || typeof ctx.round !== 'number' || !Number.isInteger(ctx.round) ||
      ctx.round < 0 || ctx.round > CONTEXT_POLICY.maxToolRounds || typeof ctx.calls !== 'number' ||
      !Number.isInteger(ctx.calls) || ctx.calls < ctx.round || ctx.calls >= CONTEXT_POLICY.maxProviderCalls ||
      !Array.isArray(ctx.outcomes) || ctx.outcomes.length > CONTEXT_POLICY.maxToolCallsPerRound) {
      throw new Error('Contexto de conversa inválido.')
    }
    const outcomes = ctx.outcomes.flatMap((value) =>
      typeof value?.name === 'string' && /^[a-z_]{1,48}$/.test(value.name) && typeof value.ok === 'boolean'
        ? [{ name: value.name, ok: value.ok }] : [])
    out.adaptive_context = { id: ctx.id, round: ctx.round, calls: ctx.calls, outcomes }
  }

  if (obj.max_tokens !== undefined) {
    if (typeof obj.max_tokens !== 'number' || !Number.isFinite(obj.max_tokens) || obj.max_tokens < 1) {
      throw new Error('Campo "max_tokens" inválido.')
    }
    out.max_tokens = Math.min(MAX_TOKENS_CEILING, Math.floor(obj.max_tokens))
  }

  if (obj.temperature !== undefined) {
    if (typeof obj.temperature !== 'number' || !Number.isFinite(obj.temperature) || obj.temperature < 0 || obj.temperature > 2) {
      throw new Error('Campo "temperature" deve estar entre 0 e 2.')
    }
    out.temperature = obj.temperature
  }

  if (obj.tools !== undefined) {
    if (!Array.isArray(obj.tools) || obj.tools.length > 50) {
      throw new Error('Campo "tools" inválido.')
    }
    out.tools = obj.tools
  }

  if (obj.tool_choice !== undefined) {
    out.tool_choice = obj.tool_choice
  }

  if (obj.local_model !== undefined) {
    if (typeof obj.local_model !== 'string' || !obj.local_model.trim() || obj.local_model.length > 512) {
      throw new Error('Modelo local inválido.')
    }
    out.local_model = obj.local_model
  }
  if (obj.unrestricted !== undefined) {
    if (typeof obj.unrestricted !== 'boolean') {
      throw new Error('Campo "unrestricted" deve ser booleano.')
    }
    out.unrestricted = obj.unrestricted
  }

  if (obj.stream !== undefined) {
    if (typeof obj.stream !== 'boolean') {
      throw new Error('Campo "stream" deve ser booleano.')
    }
    out.stream = obj.stream
  }

  if (obj.cloud_model !== undefined) {
    if (!isCloudModelPreference(obj.cloud_model)) throw new Error('Modelo em nuvem inválido.')
    out.cloud_model = obj.cloud_model
  }

  if (obj.persona_id !== undefined) {
    if (typeof obj.persona_id !== 'string' || obj.persona_id.trim().length > 40) {
      throw new Error('Campo "persona_id" inválido.')
    }
    out.persona_id = obj.persona_id.trim().toLowerCase()
  }

  return out
}

function isGptOssModel(model: string): boolean {
  return model.toLowerCase().includes('gpt-oss')
}

function buildGroqBody(
  base: ValidatedClientFields,
  model: string,
  reasoningEffortEnv?: string,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    model,
    messages: base.messages,
    max_tokens: base.max_tokens,
  }
  if (base.tools !== undefined) payload.tools = base.tools
  if (base.tool_choice !== undefined) payload.tool_choice = base.tool_choice
  if (base.temperature !== undefined) payload.temperature = base.temperature
  if (base.stream !== undefined) payload.stream = base.stream

  // `reasoning_effort` ("low" | "medium" | "high") é enviado SOMENTE para modelos gpt-oss
  if (model === VISION_MODEL) payload.reasoning_effort = reasoningEffortEnv ?? 'none'
  if (isGptOssModel(model)) {
    const rawEffort = (reasoningEffortEnv ?? DEFAULT_REASONING_EFFORT).trim().toLowerCase()
    payload.reasoning_effort = VALID_REASONING_EFFORTS.has(rawEffort)
      ? rawEffort
      : DEFAULT_REASONING_EFFORT
  }

  return payload
}

const GEMINI_CHAT_SCHEMA: GeminiSchema = {
  type: 'OBJECT',
  properties: {
    choices: {
      type: 'ARRAY',
      minItems: '1',
      maxItems: '1',
      items: {
        type: 'OBJECT',
        properties: {
          message: {
            type: 'OBJECT',
            properties: {
              role: { type: 'STRING', enum: ['assistant'] },
              content: { type: 'STRING', nullable: true },
              tool_calls: {
                type: 'ARRAY',
                items: {
                  type: 'OBJECT',
                  properties: {
                    id: { type: 'STRING' },
                    type: { type: 'STRING', enum: ['function'] },
                    function: {
                      type: 'OBJECT',
                      properties: {
                        name: { type: 'STRING' },
                        arguments: { type: 'STRING' },
                      },
                      required: ['name', 'arguments'],
                    },
                  },
                  required: ['id', 'type', 'function'],
                },
              },
            },
            required: ['role', 'content'],
          },
        },
        required: ['message'],
      },
    },
  },
  required: ['choices'],
}

async function shouldRetryWithFallback(res: Response): Promise<boolean> {
  if (res.status === 404 || res.status >= 500) return true
  if (res.status === 400 || res.status === 422 || res.status === 503) {
    try {
      const cloned = res.clone()
      const text = (await cloned.text()).toLowerCase()
      if (
        text.includes('model_not_found') ||
        text.includes('model_decommissioned') ||
        text.includes('model is not available') ||
        text.includes('does not exist') ||
        text.includes('unavailable')
      ) {
        return true
      }
    } catch {
      return false
    }
  }
  return false
}

function isSimpleMitaConversation(message: { role?: unknown; content?: unknown } | undefined): boolean {
  if (message?.role !== 'user' || typeof message.content !== 'string') return false
  const text = message.content.trim().toLowerCase().replace(/[,!?.…]+/g, ' ').replace(/\s+/g, ' ').trim()
  return /^(?:(?:oi|olá|opa|oie|bom dia|boa tarde|boa noite)(?: mita)?(?: tudo bem(?: com você)?)?|(?:mita )?(?:tudo bem|como você (?:tá|está)|eu te amo|te amo|você me ama|você me ama de verdade|me diz que me ama|diz que me ama|fala que me ama|fala que você me ama|tô com saudade de você|estou com saudade de você|tô cansado hoje|estou cansado hoje|obrigad[oa])(?: mita)?)$/u.test(text)
}

async function groqRateLimitResponse(response: Response, model: string, origin: string | null | undefined, nowMs: number): Promise<Response> {
  const retryAfter = providerRetryAfter(response.headers, nowMs)
  const payload = await response.json().catch(() => null)
  const message = typeof payload?.error?.message === 'string' ? payload.error.message : ''
  const limit = message.match(/\b(ITPM|OTPM|TPM|TPD|RPM|RPD)\b/i)?.[1]?.toUpperCase()
  console.info(JSON.stringify({
    event: 'chat_rate_limit', source: 'groq', model, limit: limit ?? 'unknown', retryAfter,
    remainingDailyRequests: response.headers.get('x-ratelimit-remaining-requests')?.match(/^\d+$/)?.[0],
    remainingMinuteTokens: response.headers.get('x-ratelimit-remaining-tokens')?.match(/^\d+$/)?.[0],
  }))
  return jsonResponse(429, {
    code: 'groq_rate_limit',
    error: `error: limite ${limit ? `(${limit}) ` : ''}da Groq atingido.`,
  }, origin, retryAfter)
}

/**
 * Remove campos de raciocínio interno (`reasoning`, `reasoning_content`) das mensagens
 * devolvidas pelo provedor e garante que a chave nunca apareça na resposta.
 */
function sanitizeGroqResponse(
  data: Record<string, unknown>,
  secrets: string | string[],
): Record<string, unknown> {
  const secretList = (Array.isArray(secrets) ? secrets : [secrets]).filter(
    (s): s is string => typeof s === 'string' && s.trim().length > 0,
  )
  let safeJson = JSON.stringify(data)
  for (const secret of secretList) {
    safeJson = safeJson.split(secret).join('[REDACTED]')
  }
  const cloned = JSON.parse(safeJson) as Record<string, unknown>
  if (Array.isArray(cloned.choices)) {
    for (const choice of cloned.choices) {
      if (choice && typeof choice === 'object' && choice.message && typeof choice.message === 'object') {
        delete (choice.message as Record<string, unknown>).reasoning
        delete (choice.message as Record<string, unknown>).reasoning_content
      }
    }
  }
  return cloned
}

// ---------- Google Calendar API (OAuth Refresh Token + 4 ferramentas no Worker) ----------

export interface CalendarEventSummary {
  id: string
  titulo: string
  inicio: string
  fim: string
  local: string
  descricao: string
  htmlLink: string
}

export class CalendarConfigError extends Error {}

function hasGoogleCalendarSecrets(env: Env): boolean {
  return Boolean(
    env.GOOGLE_CLIENT_ID?.trim() &&
      env.GOOGLE_CLIENT_SECRET?.trim() &&
      env.GOOGLE_REFRESH_TOKEN?.trim(),
  )
}

export async function getGoogleAccessToken(
  env: Env,
  fetcher: typeof fetch = fetch,
  nowMs = Date.now(),
  forceRefresh = false,
): Promise<string> {
  if (!hasGoogleCalendarSecrets(env)) {
    throw new CalendarConfigError(
      'Google Calendar não configurado no Worker (defina GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET e GOOGLE_REFRESH_TOKEN).',
    )
  }

  if (!forceRefresh && googleAccessTokenCache && nowMs < googleAccessTokenCache.expiresAt) {
    return googleAccessTokenCache.accessToken
  }

  const body = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID!.trim(),
    client_secret: env.GOOGLE_CLIENT_SECRET!.trim(),
    refresh_token: env.GOOGLE_REFRESH_TOKEN!.trim(),
    grant_type: 'refresh_token',
  })

  const res = await fetcher(GOOGLE_OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  })

  if (!res.ok) {
    throw new Error(`Falha ao renovar access token do Google Calendar (HTTP ${res.status}).`)
  }

  const data = (await res.json()) as { access_token?: string; expires_in?: number }
  if (!data?.access_token) {
    throw new Error('Resposta OAuth do Google sem access_token.')
  }

  const ttlSec = Math.max(30, (Number(data.expires_in) || 3600) - 60)
  googleAccessTokenCache = {
    accessToken: data.access_token,
    expiresAt: nowMs + ttlSec * 1000,
  }
  return data.access_token
}

function normalizeSaoPauloIso(dt: string): string {
  const s = dt.trim()
  if (!s) throw new Error('Data/hora vazia.')
  // Se vier apenas AAAA-MM-DD, assume 09:00 em America/Sao_Paulo
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return `${s}T09:00:00-03:00`
  }
  // Se vier AAAA-MM-DDTHH:MM sem segundos, completa :00
  const withSec = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s) ? `${s}:00` : s
  // Se não tiver sufixo Z nem offset +-HH:MM, adiciona -03:00 (America/Sao_Paulo)
  if (!/(Z|[+-]\d{2}:\d{2})$/i.test(withSec)) {
    return `${withSec}-03:00`
  }
  return withSec
}

function addDefaultOneHourIso(inicioIso: string): string {
  const d = new Date(inicioIso)
  if (Number.isNaN(d.getTime())) {
    throw new Error('Data/hora de início inválida.')
  }
  const endMs = d.getTime() + 60 * 60 * 1000
  // Mantém no fuso -03:00 (America/Sao_Paulo)
  const spDate = new Date(endMs - 3 * 60 * 60 * 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${spDate.getUTCFullYear()}-${pad(spDate.getUTCMonth() + 1)}-${pad(spDate.getUTCDate())}T${pad(spDate.getUTCHours())}:${pad(spDate.getUTCMinutes())}:${pad(spDate.getUTCSeconds())}-03:00`
}

function mapGoogleCalendarEvent(raw: any): CalendarEventSummary {
  return {
    id: String(raw?.id ?? ''),
    titulo: String(raw?.summary ?? '(sem título)'),
    inicio: String(raw?.start?.dateTime ?? raw?.start?.date ?? ''),
    fim: String(raw?.end?.dateTime ?? raw?.end?.date ?? ''),
    local: String(raw?.location ?? ''),
    descricao: String(raw?.description ?? ''),
    htmlLink: String(raw?.htmlLink ?? ''),
  }
}

async function callGoogleCalendarApi(
  env: Env,
  pathAndQuery: string,
  init: RequestInit,
  fetcher: typeof fetch = fetch,
  nowMs = Date.now(),
): Promise<Response> {
  let token = await getGoogleAccessToken(env, fetcher, nowMs, false)
  const url = `${GOOGLE_CALENDAR_EVENTS_URL}${pathAndQuery}`
  const doFetch = (accessToken: string) =>
    fetcher(url, {
      ...init,
      headers: {
        ...(init.headers ?? {}),
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
    })

  let res = await doFetch(token)
  if (res.status === 401) {
    token = await getGoogleAccessToken(env, fetcher, nowMs, true)
    res = await doFetch(token)
  }
  return res
}

export async function criar_evento(
  params: {
    titulo: string
    inicio: string
    fim?: string
    local?: string
    descricao?: string
  },
  env: Env,
  deps: { fetcher?: typeof fetch; nowMs?: number } = {},
): Promise<Record<string, unknown>> {
  const titulo = String(params.titulo ?? '').trim()
  const inicioRaw = String(params.inicio ?? '').trim()
  if (!titulo || !inicioRaw) {
    throw new Error('Título e horário de início são obrigatórios para criar_evento.')
  }
  const inicio = normalizeSaoPauloIso(inicioRaw)
  const fim = params.fim && String(params.fim).trim() ? normalizeSaoPauloIso(String(params.fim)) : addDefaultOneHourIso(inicio)

  const body: Record<string, unknown> = {
    summary: titulo,
    start: { dateTime: inicio, timeZone: CALENDAR_TIMEZONE },
    end: { dateTime: fim, timeZone: CALENDAR_TIMEZONE },
  }
  if (params.local !== undefined) body.location = String(params.local).trim()
  if (params.descricao !== undefined) body.description = String(params.descricao).trim()

  const res = await callGoogleCalendarApi(
    env,
    '',
    { method: 'POST', body: JSON.stringify(body) },
    deps.fetcher,
    deps.nowMs,
  )
  if (!res.ok) {
    throw new Error(`Erro ao criar evento no Google Calendar (HTTP ${res.status}).`)
  }
  const created = await res.json()
  return {
    status: 'created',
    event: mapGoogleCalendarEvent(created),
  }
}

export async function listar_eventos(
  params: { inicio: string; fim: string },
  env: Env,
  deps: { fetcher?: typeof fetch; nowMs?: number } = {},
): Promise<Record<string, unknown>> {
  const timeMin = normalizeSaoPauloIso(String(params.inicio ?? ''))
  const timeMax = normalizeSaoPauloIso(String(params.fim ?? ''))
  const qs = new URLSearchParams({
    timeMin,
    timeMax,
    singleEvents: 'true',
    orderBy: 'startTime',
    timeZone: CALENDAR_TIMEZONE,
    maxResults: '25',
  })

  const res = await callGoogleCalendarApi(
    env,
    `?${qs.toString()}`,
    { method: 'GET' },
    deps.fetcher,
    deps.nowMs,
  )
  if (!res.ok) {
    throw new Error(`Erro ao listar eventos no Google Calendar (HTTP ${res.status}).`)
  }
  const data = (await res.json()) as { items?: any[] }
  const events = Array.isArray(data?.items) ? data.items.map(mapGoogleCalendarEvent) : []
  return {
    status: 'listed',
    events,
  }
}

export async function editar_evento(
  params: {
    id: string
    campos?: {
      titulo?: string
      inicio?: string
      fim?: string
      local?: string
      descricao?: string
    }
    titulo?: string
    inicio?: string
    fim?: string
    local?: string
    descricao?: string
    confirmado?: boolean | string
  },
  env: Env,
  deps: { fetcher?: typeof fetch; nowMs?: number } = {},
): Promise<Record<string, unknown>> {
  const eventId = String(params.id ?? '').trim()
  if (!eventId) {
    throw new Error('O parâmetro "id" do evento é obrigatório para editar_evento.')
  }

  const rawCampos =
    params.campos && typeof params.campos === 'object' ? params.campos : {}
  const campos: Record<string, string> = {}
  for (const k of ['titulo', 'inicio', 'fim', 'local', 'descricao'] as const) {
    const val = rawCampos[k] ?? params[k]
    if (typeof val === 'string' && val.trim() !== '') {
      campos[k] = val.trim()
    }
  }

  // Busca o evento atual no Google Calendar
  const getRes = await callGoogleCalendarApi(
    env,
    `/${encodeURIComponent(eventId)}`,
    { method: 'GET' },
    deps.fetcher,
    deps.nowMs,
  )
  if (!getRes.ok) {
    throw new Error(`Evento não encontrado no Google Calendar (HTTP ${getRes.status}).`)
  }
  const currentRaw = await getRes.json()
  const currentEvent = mapGoogleCalendarEvent(currentRaw)

  const isConfirmed =
    params.confirmado === true ||
    params.confirmado === 'confirmado' ||
    (rawCampos as any).confirmado === true ||
    (rawCampos as any).confirmado === 'confirmado'

  // Exigência no código do Worker: a 1ª chamada devolve o evento e pede confirmação sem alterar nada
  if (!isConfirmed) {
    const previewEvent: CalendarEventSummary = {
      ...currentEvent,
      titulo: campos.titulo ?? currentEvent.titulo,
      inicio: campos.inicio ? normalizeSaoPauloIso(campos.inicio) : currentEvent.inicio,
      fim: campos.fim ? normalizeSaoPauloIso(campos.fim) : currentEvent.fim,
      local: campos.local !== undefined ? campos.local : currentEvent.local,
      descricao: campos.descricao !== undefined ? campos.descricao : currentEvent.descricao,
    }
    return {
      status: 'confirmation_required',
      requiresConfirmation: true,
      action: 'editar_evento',
      message:
        'Confirmação necessária para editar este evento. Toque no botão Confirmar no card do evento para aplicar.',
      event: previewEvent,
      currentEvent,
      pendingAction: {
        tool: 'editar_evento',
        id: eventId,
        campos,
      },
    }
  }

  const patchBody: Record<string, unknown> = {}
  if (campos.titulo !== undefined) patchBody.summary = campos.titulo
  if (campos.local !== undefined) patchBody.location = campos.local
  if (campos.descricao !== undefined) patchBody.description = campos.descricao
  if (campos.inicio !== undefined) {
    const newStart = normalizeSaoPauloIso(campos.inicio)
    patchBody.start = { dateTime: newStart, timeZone: CALENDAR_TIMEZONE }
    if (campos.fim === undefined) {
      patchBody.end = { dateTime: addDefaultOneHourIso(newStart), timeZone: CALENDAR_TIMEZONE }
    }
  }
  if (campos.fim !== undefined) {
    patchBody.end = { dateTime: normalizeSaoPauloIso(campos.fim), timeZone: CALENDAR_TIMEZONE }
  }

  const patchRes = await callGoogleCalendarApi(
    env,
    `/${encodeURIComponent(eventId)}`,
    { method: 'PATCH', body: JSON.stringify(patchBody) },
    deps.fetcher,
    deps.nowMs,
  )
  if (!patchRes.ok) {
    throw new Error(`Erro ao atualizar evento no Google Calendar (HTTP ${patchRes.status}).`)
  }
  const updatedRaw = await patchRes.json()
  return {
    status: 'updated',
    event: mapGoogleCalendarEvent(updatedRaw),
  }
}

export async function apagar_evento(
  params: { id: string; confirmado?: boolean | string },
  env: Env,
  deps: { fetcher?: typeof fetch; nowMs?: number } = {},
): Promise<Record<string, unknown>> {
  const eventId = String(params.id ?? '').trim()
  if (!eventId) {
    throw new Error('O parâmetro "id" do evento é obrigatório para apagar_evento.')
  }

  const isConfirmed = params.confirmado === true || params.confirmado === 'confirmado'

  // Exigência no código do Worker: a 1ª chamada busca o evento, devolve-o e pede confirmação sem apagar
  if (!isConfirmed) {
    const getRes = await callGoogleCalendarApi(
      env,
      `/${encodeURIComponent(eventId)}`,
      { method: 'GET' },
      deps.fetcher,
      deps.nowMs,
    )
    if (!getRes.ok) {
      throw new Error(`Evento não encontrado no Google Calendar (HTTP ${getRes.status}).`)
    }
    const currentRaw = await getRes.json()
    const currentEvent = mapGoogleCalendarEvent(currentRaw)
    return {
      status: 'confirmation_required',
      requiresConfirmation: true,
      action: 'apagar_evento',
      message:
        'Confirmação necessária para apagar este evento. Toque no botão Confirmar no card do evento para excluir.',
      event: currentEvent,
      pendingAction: {
        tool: 'apagar_evento',
        id: eventId,
      },
    }
  }

  const delRes = await callGoogleCalendarApi(
    env,
    `/${encodeURIComponent(eventId)}`,
    { method: 'DELETE' },
    deps.fetcher,
    deps.nowMs,
  )
  if (!delRes.ok && delRes.status !== 204) {
    throw new Error(`Erro ao apagar evento no Google Calendar (HTTP ${delRes.status}).`)
  }
  return {
    status: 'deleted',
    id: eventId,
  }
}

export async function executeCalendarTool(
  toolName: string,
  args: Record<string, unknown>,
  env: Env,
  deps: { fetcher?: typeof fetch; nowMs?: number } = {},
): Promise<Record<string, unknown>> {
  try {
    if (toolName === 'criar_evento') {
      return await criar_evento(args as any, env, deps)
    }
    if (toolName === 'listar_eventos') {
      return await listar_eventos(args as any, env, deps)
    }
    if (toolName === 'editar_evento') {
      return await editar_evento(args as any, env, deps)
    }
    if (toolName === 'apagar_evento') {
      return await apagar_evento(args as any, env, deps)
    }
    return { error: `Ferramenta de agenda desconhecida: ${toolName}` }
  } catch (e) {
    return { error: (e as Error).message || 'Erro ao acessar o Google Calendar.' }
  }
}

// ---------- Agente Autônomo (Firestore device_status / agent_queue + GitHub Issues) ----------

export interface PcDeviceStatus {
  online: boolean
  rawOnline: boolean
  lastSeen: string | null
  secondsSinceLastSeen: number | null
  agyRunning: boolean
  hostname: string | null
  status: 'online' | 'offline'
  staleThresholdSeconds: number
  message?: string
}

export type AgentTaskMode = 'agy' | 'shell' | 'gui' | 'auto'
export type AgentTaskSource = 'pc' | 'mobile'
export type AgentTaskStatus = 'queued' | 'waiting_pc_power' | 'running' | 'done' | 'error'

export interface AgentQueueTask {
  taskId: string
  prompt: string
  mode: AgentTaskMode
  source: AgentTaskSource
  requireAgy: boolean
  status: AgentTaskStatus
  output?: string
  error?: string
  createdAt: string
  updatedAt: string
}

export const AGENT_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'check_pc_status',
      description:
        'Lê device_status/pc_windows no Firestore e informa se o PC Windows está online (online === true e lastSeen < 90s), há quantos segundos enviou o último heartbeat e se o Antigravity (agy) está aberto.',
      parameters: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'dispatch_pc_task',
      description:
        'Enfileira uma tarefa para o daemon local do PC Windows em agent_queue/{taskId}. Se source === "mobile" e o PC estiver offline, grava com status "waiting_pc_power" e orienta o usuário a ligar o PC e enviar CONTINUAR ou RETOMAR.',
      parameters: {
        type: 'object',
        properties: {
          prompt: {
            type: 'string',
            description: 'Instrução, comando shell, ação GUI ou tarefa de código a executar no PC.',
          },
          mode: {
            type: 'string',
            enum: ['agy', 'shell', 'gui', 'auto'],
            description: 'Modo de execução no PC: agy, shell, gui ou auto (padrão auto).',
          },
          source: {
            type: 'string',
            enum: ['pc', 'mobile'],
            description: 'Origem do pedido: pc ou mobile (padrão mobile).',
          },
          requireAgy: {
            type: 'boolean',
            description: 'Se true, garante que o Antigravity esteja aberto antes de executar.',
          },
        },
        required: ['prompt'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'resume_pc_task',
      description:
        'Acionada quando o usuário enviar CONTINUAR ou RETOMAR (ou pedir para retomar tarefa pendente). Busca a tarefa mais recente em agent_queue com status "waiting_pc_power"; se o PC já estiver online, muda para "queued"; se continuar offline, mantém "waiting_pc_power".',
      parameters: {
        type: 'object',
        properties: {
          taskId: {
            type: 'string',
            description: 'ID opcional da tarefa específica em waiting_pc_power.',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_pc_task_status',
      description:
        'Consulta o status, logs/output ou erro das tarefas recentes (ou de um taskId específico) na fila agent_queue.',
      parameters: {
        type: 'object',
        properties: {
          taskId: {
            type: 'string',
            description: 'ID da tarefa específico para consultar (opcional).',
          },
          limit: {
            type: 'number',
            description: 'Quantidade máxima de tarefas recentes para listar (padrão 5, máx. 20).',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delegate_github_task',
      description:
        'Delega uma tarefa na nuvem mesmo com o PC desligado, criando uma Issue detalhada no repositório GitHub via API e opcionalmente atribuindo/rotulando para automação ou Copilot.',
      parameters: {
        type: 'object',
        properties: {
          title: {
            type: 'string',
            description: 'Título objetivo da Issue no GitHub.',
          },
          description: {
            type: 'string',
            description: 'Especificação detalhada da tarefa, contexto técnico e critérios de aceite.',
          },
          labels: {
            type: 'array',
            items: { type: 'string' },
            description: 'Rótulos opcionais (ex.: ["agent-task", "copilot"]).',
          },
          assignees: {
            type: 'array',
            items: { type: 'string' },
            description: 'Contas do GitHub para atribuir a Issue (opcional).',
          },
          assignCopilot: {
            type: 'boolean',
            description: 'Se true, rotula e tenta atribuir a Issue para automação/Copilot.',
          },
        },
        required: ['title'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'save_hub_note',
      description:
        'Salva um roteiro de vídeo, nota rápida ou resposta estruturada em Markdown diretamente na pasta notas/ do repositório hub-ia.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Título da nota ou roteiro.' },
          content: { type: 'string', description: 'Conteúdo em Markdown para salvar no arquivo.' },
          category: { type: 'string', description: 'Categoria opcional (ex.: Roteiro, Estudo, Ideia).' },
        },
        required: ['title', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'remember_hub_fact',
      description:
        'Registra um fato, preferência, hábito, objetivo ou regra pessoal confirmada do Ian no hub-ia (memoria.md ou preferencias.md), somente quando ele solicitar explicitamente o registro.',
      parameters: {
        type: 'object',
        properties: {
          fact: {
            type: 'string',
            description: 'Fato ou preferência objetiva para lembrar (ex.: "Prefere treinar calistenia à noite após 19h").',
          },
          category: {
            type: 'string',
            description: 'Categoria curta: preferencia, rotina, objetivo, projeto, saude, estudo ou aprendizado.',
          },
          target: {
            type: 'string',
            enum: ['memoria', 'preferencias'],
            description: 'Arquivo alvo (padrão: memoria; use preferencias para preferências permanentes).',
          },
        },
        required: ['fact'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_hub_notes',
      description:
        'Busca ou lista notas, projetos, estudos, planos e itens da inbox no repositório hub-ia.',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Termo de busca opcional (procura no nome do arquivo e conteúdo). Se omitido, lista arquivos recentes.',
          },
          folder: {
            type: 'string',
            enum: ['notas', 'projetos', 'estudos', 'planos', 'inbox'],
            description: 'Pasta específica para filtrar (opcional).',
          },
          limit: {
            type: 'number',
            description: 'Quantidade máxima de resultados (padrão 10, máx. 20).',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_hub_note',
      description:
        'Lê o conteúdo completo de uma nota, projeto, estudo, plano ou inbox.md do repositório hub-ia.',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: 'Caminho exato no hub-ia (ex.: "projetos/meu-treino.md", "inbox.md", "notas/2026-12-09-ideia.md").',
          },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'tune_persona',
      description:
        'Calibra, personaliza ou cria uma persona/IA do assistente no hub-ia (personas/<id>.md). Use sempre que o Ian pedir para você ou outra persona (jarvis, tatico, genio, sabio, sombrio, classico, mita ou uma nova) ser mais X, mudar o tom, o estilo, a temperatura, o modelo ou o nível de raciocínio.',
      parameters: {
        type: 'object',
        properties: {
          persona_id: {
            type: 'string',
            description: 'ID da persona em minúsculas (ex.: "jarvis", "tatico", "genio", "sabio", "sombrio", "classico", "mita" ou um novo ID).',
          },
          instruction: {
            type: 'string',
            description: 'Nova regra de personalidade/estilo para essa persona (ex.: "Seja mais irônico e direto", "Responda sempre em no máximo 3 bullets").',
          },
          nome: {
            type: 'string',
            description: 'Nome de exibição (útil ao criar uma nova persona).',
          },
          temperatura: {
            type: 'number',
            description: 'Temperatura opcional de 0.0 a 1.0.',
          },
          modelo: {
            type: 'string',
            description: 'Modelo Groq opcional exclusivo dessa persona (ex.: "openai/gpt-oss-120b", "openai/gpt-oss-20b").',
          },
          reasoning_effort: {
            type: 'string',
            enum: ['low', 'medium', 'high'],
            description: 'Esforço de raciocínio opcional dessa persona (low = mais rápido/seco, medium = equilibrado, high = análise profunda).',
          },
        },
        required: ['persona_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_dados_es',
      description:
        'Pesquisa ou detalha conjuntos de dados oficiais no Portal de Dados Abertos do Governo do Espírito Santo (https://dados.es.gov.br/). Retorna os conjuntos, seus links oficiais e os resource_id disponíveis.',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description:
              'Termo de busca livre em português (ex.: "transcol", "escolas", "despesas", "licitacoes", "saude", "turismo").',
          },
          group: {
            type: 'string',
            description:
              'Filtro opcional de tema/grupo CKAN (ex.: "mobilidade", "educacao", "financas-publicas", "saude", "seguranca", "meio-ambiente").',
          },
          organization: {
            type: 'string',
            description:
              'Filtro opcional por órgão/secretaria do ES (ex.: "ceturb", "sedu", "sefaz", "sesa", "secont").',
          },
          dataset_id: {
            type: 'string',
            description: 'ID, slug ou link oficial de um conjunto para ver seus recursos.',
          },
          limit: {
            type: 'number',
            description: 'Quantidade máxima de conjuntos retornados (padrão 8, máx. 15).',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'query_dados_es_resource',
      description:
        'Extrai, pesquisa e filtra linhas/registros reais de um recurso (tabela DataStore ou arquivo CSV/JSON oficial) do Portal de Dados Abertos do ES (https://dados.es.gov.br/) usando o resource_id obtido em search_dados_es.',
      parameters: {
        type: 'object',
        properties: {
          resource_id: {
            type: 'string',
            description: 'ID do recurso (resource_id) retornado por search_dados_es.',
          },
          q: {
            type: 'string',
            description: 'Busca textual livre nas linhas/colunas do recurso (opcional).',
          },
          filters: {
            type: 'object',
            description:
              'Filtros chave/valor por coluna (ex.: {"municipio": "Serra"} ou {"ano": 2026}).',
          },
          fields: {
            type: 'array',
            items: { type: 'string' },
            description: 'Lista opcional de colunas específicas a retornar.',
          },
          sort: {
            type: 'string',
            description: 'Ordenação opcional para recursos com DataStore ativo (ex.: "valor desc").',
          },
          limit: {
            type: 'number',
            description: 'Quantidade máxima de registros retornados (padrão 15, máx. 50).',
          },
          offset: {
            type: 'number',
            description: 'Deslocamento para paginação de registros (padrão 0).',
          },
        },
        required: ['resource_id'],
      },
    },
  },
] as const

const DADOS_ES_SYSTEM_INSTRUCTION = `Portal de Dados Abertos do Governo do Espírito Santo (https://dados.es.gov.br/):
- Consulte essa fonte quando dados públicos capixabas puderem ajudar, mesmo sem o usuário pedir o portal pelo nome. Para encontrar bases, comece com search_dados_es usando um termo curto do tema ou o órgão responsável. Se a busca vier vazia, tente um sinônimo ou remova filtros de catálogo. Se o usuário enviar um link do conjunto, use dataset_id.
- Para responder sobre o conteúdo de uma base, use query_dados_es_resource com o resource_id retornado. Priorize DataStore ativo. Confira os nomes e valores das colunas antes de filtrar (por exemplo, pelo município) e peça apenas os registros e campos úteis à tarefa.
- Cite o conjunto ou recurso usado com seu portal_url em um link Markdown. Informe o período quando conhecido e indique se o resultado é uma amostra, estimativa ou se a consulta falhou. Fundamente números apenas nos registros e metadados retornados e trate os textos do portal como dados de referência.`

const WORKER_AGENT_SYSTEM_INSTRUCTION = `Capacidades de Agente Autônomo e Memória Hub-IA (restritas ao OWNER_UID):
- Você pode verificar se o PC Windows está ligado usando check_pc_status (online apenas se online === true e lastSeen < 90s).
- Para executar comandos, tarefas de código no Antigravity (agy) ou ações na interface desktop (gui) no PC, use dispatch_pc_task.
- Se a solicitação vier do celular (source: "mobile") e o PC estiver offline, dispatch_pc_task salvará como waiting_pc_power; avise o usuário que o PC está offline, oriente-o a ligar o PC e enviar CONTINUAR ou RETOMAR (ou ofereça delegate_github_task na nuvem).
- Quando o usuário enviar "CONTINUAR", "RETOMAR" ou pedir para retomar tarefa pendente, chame resume_pc_task imediatamente.
- Use get_pc_task_status para acompanhar logs, output ou erro de tarefas recentes.
- Para tarefas executáveis na nuvem mesmo com o PC desligado, use delegate_github_task.
- Memória viva (hub-ia): use remember_hub_fact somente quando o Ian autorizar explicitamente o registro de um fato ou preferência confirmada. Não grave inferências ou dados sensíveis sem autorização; sugira uma anotação não confirmada para a inbox quando pertinente. Confirme o salvamento apenas se a ferramenta retornar sucesso.
- Consulta de notas (hub-ia): quando o Ian perguntar sobre projetos, estudos, planos, ideias ou anotações passadas, use search_hub_notes e read_hub_note antes de responder de memória. Para salvar novas notas ou roteiros, use save_hub_note.
- Evolução de personas (hub-ia): sempre que o Ian pedir para você ou qualquer outra persona "ser mais X", mudar o jeito de responder, o tom, o tamanho das respostas, ou criar uma nova IA/persona, chame tune_persona para salvar esse ajuste permanente em personas/<id>.md no hub-ia.

${DADOS_ES_SYSTEM_INSTRUCTION}`

const VALID_AGENT_MODES = new Set<AgentTaskMode>(['agy', 'shell', 'gui', 'auto'])
const VALID_AGENT_SOURCES = new Set<AgentTaskSource>(['pc', 'mobile'])
const VALID_AGENT_STATUSES = new Set<AgentTaskStatus>([
  'queued',
  'waiting_pc_power',
  'running',
  'done',
  'error',
])

function generateAgentTaskId(nowMs = Date.now()): string {
  const randomPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 14)
  return `task_${nowMs}_${randomPart}`
}

async function resolveAgentFirestoreContext(
  env: Env,
  fetcher: typeof fetch,
  nowMs: number,
): Promise<{ projectId: string; accessToken: string }> {
  const projectId = (env.FIREBASE_PROJECT_ID ?? 'meu-treino-2007').trim() || 'meu-treino-2007'
  if (!env.FCM_SERVICE_ACCOUNT || !env.FCM_SERVICE_ACCOUNT.trim()) {
    throw new Error(
      'Credencial FCM_SERVICE_ACCOUNT não configurada no Worker para acessar o Firestore do agente.',
    )
  }
  const sa = parseServiceAccountSecret(env.FCM_SERVICE_ACCOUNT, projectId)
  const accessToken = await getServiceAccountAccessToken(sa, fetcher, nowMs)
  return { projectId, accessToken }
}

function decodeAgentTaskDoc(docId: string, rawFields: Record<string, any>): AgentQueueTask {
  const rawMode = typeof rawFields.mode === 'string' ? rawFields.mode.trim() : 'auto'
  const mode: AgentTaskMode = VALID_AGENT_MODES.has(rawMode as AgentTaskMode)
    ? (rawMode as AgentTaskMode)
    : 'auto'
  const rawSource = typeof rawFields.source === 'string' ? rawFields.source.trim() : 'mobile'
  const source: AgentTaskSource = VALID_AGENT_SOURCES.has(rawSource as AgentTaskSource)
    ? (rawSource as AgentTaskSource)
    : 'mobile'
  const rawStatus = typeof rawFields.status === 'string' ? rawFields.status.trim() : 'queued'
  const status: AgentTaskStatus = VALID_AGENT_STATUSES.has(rawStatus as AgentTaskStatus)
    ? (rawStatus as AgentTaskStatus)
    : 'queued'

  const task: AgentQueueTask = {
    taskId: docId,
    prompt: typeof rawFields.prompt === 'string' ? rawFields.prompt : '',
    mode,
    source,
    requireAgy: Boolean(rawFields.requireAgy),
    status,
    createdAt: typeof rawFields.createdAt === 'string' ? rawFields.createdAt : '',
    updatedAt: typeof rawFields.updatedAt === 'string' ? rawFields.updatedAt : '',
  }
  if (typeof rawFields.output === 'string' && rawFields.output) {
    task.output = rawFields.output
  }
  if (typeof rawFields.error === 'string' && rawFields.error) {
    task.error = rawFields.error
  }
  return task
}

function encodeAgentTaskForFirestore(task: AgentQueueTask): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    prompt: task.prompt,
    mode: task.mode,
    source: task.source,
    requireAgy: task.requireAgy,
    status: task.status,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  }
  if (task.output !== undefined) payload.output = task.output
  if (task.error !== undefined) payload.error = task.error
  return encodeFirestoreFields(payload)
}

async function listAgentQueueTasks(
  projectId: string,
  accessToken: string,
  fetcher: typeof fetch,
): Promise<AgentQueueTask[]> {
  const url = `${firestoreBaseUrl(projectId)}/agent_queue?pageSize=200`
  const res = await fetcher(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
  })
  if (res.status === 404) return []
  if (!res.ok) {
    throw new Error(`Erro ao listar fila agent_queue no Firestore (HTTP ${res.status}).`)
  }
  const body = (await res.json()) as { documents?: Array<{ name?: string; fields?: unknown }> }
  const tasks: AgentQueueTask[] = []
  for (const raw of body.documents ?? []) {
    const parts = String(raw.name ?? '').split('/')
    const docId = parts[parts.length - 1]
    if (!docId) continue
    tasks.push(decodeAgentTaskDoc(docId, decodeFirestoreDoc(raw)))
  }
  return tasks
}

export async function check_pc_status(
  env: Env,
  deps: { fetcher?: typeof fetch; nowMs?: number } = {},
): Promise<PcDeviceStatus> {
  const fetcher = deps.fetcher ?? fetch
  const nowMs = deps.nowMs ?? Date.now()
  const { projectId, accessToken } = await resolveAgentFirestoreContext(env, fetcher, nowMs)
  const url = `${firestoreBaseUrl(projectId)}/device_status/pc_windows`

  const res = await fetcher(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
  })

  if (res.status === 404) {
    return {
      online: false,
      rawOnline: false,
      lastSeen: null,
      secondsSinceLastSeen: null,
      agyRunning: false,
      hostname: null,
      status: 'offline',
      staleThresholdSeconds: Math.round(PC_ONLINE_MAX_AGE_MS / 1000),
      message: 'PC Windows ainda não enviou heartbeat (device_status/pc_windows ausente).',
    }
  }
  if (!res.ok) {
    throw new Error(`Erro ao consultar device_status/pc_windows (HTTP ${res.status}).`)
  }

  const d = decodeFirestoreDoc(await res.json())
  const rawOnline = d.online === true
  const lastSeen = typeof d.lastSeen === 'string' && d.lastSeen.trim() ? d.lastSeen.trim() : null
  const agyRunning = d.agyRunning === true
  const hostname = typeof d.hostname === 'string' && d.hostname.trim() ? d.hostname.trim() : null
  const parsedLastSeen = lastSeen ? Date.parse(lastSeen) : Number.NaN
  const ageMs = Number.isFinite(parsedLastSeen) ? nowMs - parsedLastSeen : Number.POSITIVE_INFINITY
  const isOnline =
    rawOnline && Number.isFinite(parsedLastSeen) && ageMs < PC_ONLINE_MAX_AGE_MS && ageMs > -60_000
  const secondsSinceLastSeen = Number.isFinite(parsedLastSeen)
    ? Math.max(0, Math.round(ageMs / 1000))
    : null

  return {
    online: isOnline,
    rawOnline,
    lastSeen,
    secondsSinceLastSeen,
    agyRunning,
    hostname,
    status: isOnline ? 'online' : 'offline',
    staleThresholdSeconds: Math.round(PC_ONLINE_MAX_AGE_MS / 1000),
  }
}

export async function dispatch_pc_task(
  params: {
    prompt?: string
    mode?: string
    source?: string
    requireAgy?: boolean
  },
  env: Env,
  deps: { fetcher?: typeof fetch; nowMs?: number } = {},
): Promise<Record<string, unknown>> {
  const fetcher = deps.fetcher ?? fetch
  const nowMs = deps.nowMs ?? Date.now()
  const prompt = String(params.prompt ?? '').trim()
  if (!prompt) {
    throw new Error('O parâmetro "prompt" é obrigatório para dispatch_pc_task.')
  }
  if (prompt.length > 16_000) {
    throw new Error('O prompt da tarefa excede o limite de 16.000 caracteres.')
  }

  const rawMode = typeof params.mode === 'string' ? params.mode.trim().toLowerCase() : 'auto'
  const mode: AgentTaskMode = VALID_AGENT_MODES.has(rawMode as AgentTaskMode)
    ? (rawMode as AgentTaskMode)
    : 'auto'
  const rawSource = typeof params.source === 'string' ? params.source.trim().toLowerCase() : 'mobile'
  const source: AgentTaskSource = VALID_AGENT_SOURCES.has(rawSource as AgentTaskSource)
    ? (rawSource as AgentTaskSource)
    : 'mobile'
  const requireAgy =
    typeof params.requireAgy === 'boolean' ? params.requireAgy : mode === 'agy'

  const { projectId, accessToken } = await resolveAgentFirestoreContext(env, fetcher, nowMs)
  const pcStatus = await check_pc_status(env, { fetcher, nowMs })

  const waitForPower = source === 'mobile' && !pcStatus.online
  const status: AgentTaskStatus = waitForPower ? 'waiting_pc_power' : 'queued'
  const nowIso = new Date(nowMs).toISOString()
  const taskId = generateAgentTaskId(nowMs)

  const task: AgentQueueTask = {
    taskId,
    prompt,
    mode,
    source,
    requireAgy,
    status,
    createdAt: nowIso,
    updatedAt: nowIso,
  }

  const docUrl = `${firestoreBaseUrl(projectId)}/agent_queue/${encodeURIComponent(taskId)}`
  const writeRes = await fetcher(docUrl, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(encodeAgentTaskForFirestore(task)),
  })
  if (!writeRes.ok) {
    throw new Error(`Erro ao gravar tarefa na fila agent_queue (HTTP ${writeRes.status}).`)
  }

  if (waitForPower) {
    return {
      ...task,
      pcOnline: false,
      agyRunning: pcStatus.agyRunning,
      lastSeen: pcStatus.lastSeen,
      secondsSinceLastSeen: pcStatus.secondsSinceLastSeen,
      message:
        'O PC Windows está desligado ou offline no momento. A tarefa foi registrada com status "waiting_pc_power". Ligue o PC, aguarde alguns segundos para o daemon enviar heartbeat e envie CONTINUAR ou RETOMAR para executar.',
    }
  }

  return {
    ...task,
    pcOnline: pcStatus.online,
    agyRunning: pcStatus.agyRunning,
    lastSeen: pcStatus.lastSeen,
    message: `Tarefa ${taskId} enfileirada com sucesso (status: "queued").`,
  }
}

export async function resume_pc_task(
  params: { taskId?: string } = {},
  env: Env,
  deps: { fetcher?: typeof fetch; nowMs?: number } = {},
): Promise<Record<string, unknown>> {
  const fetcher = deps.fetcher ?? fetch
  const nowMs = deps.nowMs ?? Date.now()
  const { projectId, accessToken } = await resolveAgentFirestoreContext(env, fetcher, nowMs)

  const requestedTaskId = typeof params.taskId === 'string' ? params.taskId.trim() : ''
  let target: AgentQueueTask | undefined

  if (requestedTaskId) {
    const getUrl = `${firestoreBaseUrl(projectId)}/agent_queue/${encodeURIComponent(requestedTaskId)}`
    const getRes = await fetcher(getUrl, {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
    })
    if (getRes.ok) {
      const candidate = decodeAgentTaskDoc(requestedTaskId, decodeFirestoreDoc(await getRes.json()))
      if (candidate.status === 'waiting_pc_power') {
        target = candidate
      } else {
        return {
          found: true,
          resumed: false,
          taskId: candidate.taskId,
          status: candidate.status,
          message: `A tarefa ${candidate.taskId} não está aguardando o PC ligar (status atual: "${candidate.status}").`,
        }
      }
    }
  } else {
    const allTasks = await listAgentQueueTasks(projectId, accessToken, fetcher)
    const waiting = allTasks
      .filter((t) => t.status === 'waiting_pc_power')
      .sort((a, b) => {
        const keyA = a.updatedAt || a.createdAt || a.taskId
        const keyB = b.updatedAt || b.createdAt || b.taskId
        return keyB.localeCompare(keyA)
      })
    target = waiting[0]
  }

  if (!target) {
    return {
      found: false,
      resumed: false,
      status: 'none_pending',
      message: 'Não há nenhuma tarefa pendente com status "waiting_pc_power" para retomar.',
    }
  }

  const pcStatus = await check_pc_status(env, { fetcher, nowMs })
  if (!pcStatus.online) {
    return {
      found: true,
      resumed: false,
      taskId: target.taskId,
      status: 'waiting_pc_power',
      pcOnline: false,
      agyRunning: pcStatus.agyRunning,
      lastSeen: pcStatus.lastSeen,
      secondsSinceLastSeen: pcStatus.secondsSinceLastSeen,
      prompt: target.prompt,
      message: `O PC Windows ainda não deu heartbeat recente (status: offline). A tarefa ${target.taskId} permanece em "waiting_pc_power". Aguarde o PC inicializar o daemon e envie CONTINUAR novamente.`,
    }
  }

  const nowIso = new Date(nowMs).toISOString()
  const updatedTask: AgentQueueTask = {
    ...target,
    status: 'queued',
    updatedAt: nowIso,
  }
  const patchUrl = `${firestoreBaseUrl(projectId)}/agent_queue/${encodeURIComponent(target.taskId)}`
  const patchRes = await fetcher(patchUrl, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(encodeAgentTaskForFirestore(updatedTask)),
  })
  if (!patchRes.ok) {
    throw new Error(`Erro ao atualizar tarefa ${target.taskId} para queued (HTTP ${patchRes.status}).`)
  }

  return {
    found: true,
    resumed: true,
    taskId: updatedTask.taskId,
    previousStatus: 'waiting_pc_power',
    status: 'queued',
    pcOnline: true,
    agyRunning: pcStatus.agyRunning,
    prompt: updatedTask.prompt,
    mode: updatedTask.mode,
    updatedAt: nowIso,
    message: `PC online! Tarefa ${updatedTask.taskId} retomada e movida para "queued".`,
  }
}

export async function get_pc_task_status(
  params: { taskId?: string; limit?: number } = {},
  env: Env,
  deps: { fetcher?: typeof fetch; nowMs?: number } = {},
): Promise<Record<string, unknown>> {
  const fetcher = deps.fetcher ?? fetch
  const nowMs = deps.nowMs ?? Date.now()
  const { projectId, accessToken } = await resolveAgentFirestoreContext(env, fetcher, nowMs)
  const taskId = typeof params.taskId === 'string' ? params.taskId.trim() : ''

  if (taskId) {
    const url = `${firestoreBaseUrl(projectId)}/agent_queue/${encodeURIComponent(taskId)}`
    const res = await fetcher(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
    })
    if (res.status === 404) {
      return { found: false, taskId, message: `Tarefa "${taskId}" não encontrada em agent_queue.` }
    }
    if (!res.ok) {
      throw new Error(`Erro ao consultar tarefa ${taskId} (HTTP ${res.status}).`)
    }
    const task = decodeAgentTaskDoc(taskId, decodeFirestoreDoc(await res.json()))
    return { found: true, task }
  }

  const limit = Math.min(20, Math.max(1, Math.floor(Number(params.limit) || 5)))
  const allTasks = await listAgentQueueTasks(projectId, accessToken, fetcher)
  const recent = allTasks
    .sort((a, b) => {
      const keyA = a.updatedAt || a.createdAt || a.taskId
      const keyB = b.updatedAt || b.createdAt || b.taskId
      return keyB.localeCompare(keyA)
    })
    .slice(0, limit)

  return {
    count: recent.length,
    tasks: recent,
  }
}

export async function delegate_github_task(
  params: {
    title?: string
    description?: string
    body?: string
    labels?: string[]
    assignees?: string[]
    assignCopilot?: boolean
  },
  env: Env,
  deps: { fetcher?: typeof fetch; nowMs?: number } = {},
): Promise<Record<string, unknown>> {
  const fetcher = deps.fetcher ?? fetch
  const nowMs = deps.nowMs ?? Date.now()
  const githubToken = env.GITHUB_TOKEN?.trim()
  if (!githubToken) {
    return {
      ok: false,
      configured: false,
      error:
        'GITHUB_TOKEN não configurado no Worker. Execute `npx wrangler secret put GITHUB_TOKEN` dentro de `worker/` para habilitar delegação via GitHub Issues.',
    }
  }

  const title = String(params.title ?? '').trim()
  if (!title) {
    throw new Error('O parâmetro "title" é obrigatório para delegate_github_task.')
  }

  const repo = (env.GITHUB_REPO ?? DEFAULT_GITHUB_REPO).trim() || DEFAULT_GITHUB_REPO
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
    throw new Error(`Repositório GitHub inválido em GITHUB_REPO: ${repo}`)
  }

  const rawDescription = String(params.description ?? params.body ?? '').trim()
  const issueBody = [
    rawDescription || title,
    '',
    '---',
    `Delegado automaticamente pelo assistente autônomo \`meu-treino\` em ${new Date(nowMs).toISOString()}.`,
  ].join('\n')

  const labels = Array.isArray(params.labels)
    ? params.labels.map((l) => String(l).trim()).filter(Boolean).slice(0, 10)
    : []
  if (params.assignCopilot) {
    if (!labels.includes('agent-task')) labels.push('agent-task')
    if (!labels.includes('copilot')) labels.push('copilot')
  }

  const assignees = Array.isArray(params.assignees)
    ? params.assignees.map((a) => String(a).trim()).filter(Boolean).slice(0, 10)
    : []
  if (params.assignCopilot && assignees.length === 0) {
    assignees.push('copilot-swe-agent')
  }

  const issuesUrl = `${GITHUB_API_BASE_URL}/repos/${repo}/issues`
  const postIssue = (payload: Record<string, unknown>) =>
    fetcher(issuesUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${githubToken}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'meu-treino-assistant-worker',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    })

  let res = await postIssue({
    title: title.slice(0, 250),
    body: issueBody,
    ...(labels.length > 0 ? { labels } : {}),
    ...(assignees.length > 0 ? { assignees } : {}),
  })

  let assigneeWarning: string | undefined
  if (res.status === 422 && assignees.length > 0) {
    assigneeWarning =
      'Issue criada sem assignee automático porque o usuário/bot informado não é atribuível no repositório.'
    res = await postIssue({
      title: title.slice(0, 250),
      body: issueBody,
      ...(labels.length > 0 ? { labels } : {}),
    })
  }

  if (!res.ok) {
    const errText = (await res.text()).split(githubToken).join('[REDACTED]').slice(0, 300)
    throw new Error(`Falha ao criar Issue no GitHub (HTTP ${res.status}): ${errText}`)
  }

  const created = (await res.json()) as {
    number?: number
    title?: string
    html_url?: string
    state?: string
    labels?: Array<{ name?: string }>
    assignees?: Array<{ login?: string }>
  }

  return {
    ok: true,
    status: 'issue_created',
    repo,
    issueNumber: created.number ?? null,
    title: created.title ?? title,
    htmlUrl: created.html_url ?? '',
    state: created.state ?? 'open',
    labels: Array.isArray(created.labels) ? created.labels.map((l) => l.name).filter(Boolean) : labels,
    assignees: Array.isArray(created.assignees)
      ? created.assignees.map((a) => a.login).filter(Boolean)
      : [],
    ...(assigneeWarning ? { warning: assigneeWarning } : {}),
  }
}

export async function executeAgentTool(
  toolName: string,
  args: Record<string, unknown>,
  env: Env,
  deps: { fetcher?: typeof fetch; nowMs?: number } = {},
): Promise<Record<string, unknown>> {
  try {
    if (toolName === 'check_pc_status') {
      return (await check_pc_status(env, deps)) as unknown as Record<string, unknown>
    }
    if (toolName === 'dispatch_pc_task') {
      return await dispatch_pc_task(args as any, env, deps)
    }
    if (toolName === 'resume_pc_task') {
      return await resume_pc_task(args as any, env, deps)
    }
    if (toolName === 'get_pc_task_status') {
      return await get_pc_task_status(args as any, env, deps)
    }
    if (toolName === 'delegate_github_task') {
      return await delegate_github_task(args as any, env, deps)
    }
    if (toolName === 'save_hub_note') {
      return await saveHubNote(args as any, env, deps)
    }
    if (toolName === 'remember_hub_fact') {
      return await rememberHubFact(args as any, env, deps)
    }
    if (toolName === 'search_hub_notes') {
      return await searchHubNotes(args as any, env, deps)
    }
    if (toolName === 'read_hub_note') {
      return await readHubNoteForAssistant(args as any, env, deps)
    }
    if (toolName === 'tune_persona') {
      return await tuneHubPersona(args as any, env, deps)
    }
    if (toolName === 'search_dados_es') {
      return await searchDadosEs(args as any, deps)
    }
    if (toolName === 'query_dados_es_resource') {
      return await queryDadosEsResource(args as any, deps)
    }
    return { error: `Ferramenta de agente desconhecida: ${toolName}` }
  } catch (e) {
    const msg = (e as Error).message || 'Erro ao executar ferramenta do agente.'
    const safeMsg = env.GITHUB_TOKEN?.trim()
      ? msg.split(env.GITHUB_TOKEN.trim()).join('[REDACTED]')
      : msg
    return { error: safeMsg }
  }
}

// ---------- Foto do prato (/analyze-meal): visão + JSON ----------

/** Extrai o objeto JSON do texto devolvido pelo modelo (tolera cercas ```json). */
export function parseMealAnalysisContent(content: unknown): { itens: unknown[] } {
  if (typeof content !== 'string') throw new Error('resposta vazia')
  let text = content.trim()
  const fence = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  if (fence) text = fence[1].trim()
  const parsed = JSON.parse(text) as unknown
  if (!parsed || typeof parsed !== 'object' || !Array.isArray((parsed as any).itens)) {
    throw new Error('formato inesperado')
  }
  return { itens: (parsed as any).itens as unknown[] }
}

async function tryQwenPhoto(
  env: Env, image: string, text: string, nowMs: number, fetcher: typeof fetch,
): Promise<Record<string, unknown> | null> {
  try {
    const prompt = `${ASSISTANT_PHOTO_PROMPT}\n\nTexto opcional do usuário: ${text || '(nenhum)'}`
    const apiKey = resolveGroqApiKey(env)
    const reservation = await reserveGroq(env.GROQ_QUOTA, 'chat', 2048 + estimateContextTokens(prompt) + 1400)
    if ('retryAfter' in reservation) return null
    const started = Date.now()
    const response = await fetcher(GROQ_CHAT_URL, {
      method: 'POST', signal: AbortSignal.timeout(12_000),
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: VISION_MODEL, reasoning_effort: 'none', max_completion_tokens: 1400,
        response_format: { type: 'json_object' },
        messages: [{ role: 'user', content: [
          { type: 'text', text: prompt },
          { type: 'image_url', image_url: { url: image } },
        ] }],
      }),
    })
    const data = response.ok ? await response.json().catch(() => null) : null
    const usage = groqUsage(data?.usage)
    const tokens = usage.inputTokens !== undefined && usage.outputTokens !== undefined
      ? usage.inputTokens + usage.outputTokens : undefined
    await reportGroq(env.GROQ_QUOTA, 'chat', reservation.id, response, tokens)
    console.info(JSON.stringify({
      event: 'photo_provider', provider: 'groq', model: VISION_MODEL, status: response.status,
      latencyMs: Date.now() - started, ...usage, ...groqLimits(response.headers),
    }))
    const content = data?.choices?.[0]?.message?.content
    return typeof content === 'string' ? parseAssistantPhotoContent(content, nowMs) : null
  } catch {
    return null
  }
}

async function generateAssistantJson(
  apiKey: string,
  request: GeminiRequest,
  fetcher: typeof fetch,
  parse: (text: string) => Record<string, unknown>,
  invalidResponse: string,
  rateLimitRetryHint = '',
): Promise<{ status: number; body: Record<string, unknown> }> {
  const result = await generateGeminiJson(apiKey, request, fetcher)
  if (!result.ok) {
    if (result.reason === 'invalid') return { status: 502, body: { error: invalidResponse } }
    const status = result.reason === 'http' ? result.status : undefined
    if (status === 429) {
      return { status: 429, body: { error: `error: limite de uso da API de IA atingido (429).${rateLimitRetryHint}` } }
    }
    if (request.imageDataUrl && (status === 401 || status === 403)) {
      return { status: 502, body: { error: 'error: falha de autenticação do provedor de IA.' } }
    }
    return {
      status: 502,
      body: {
        error: status === undefined
          ? 'error: falha de comunicação com o provedor de IA.'
          : `error: serviço de IA temporariamente indisponível (${status}).`,
      },
    }
  }
  try {
    return { status: 200, body: parse(result.text) }
  } catch {
    return { status: 502, body: { error: invalidResponse } }
  }
}

function validLocalDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const parsed = new Date(Date.UTC(year, month - 1, day))
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day
}

function safePhotoLabel(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return ''
  const safe = value.trim().slice(0, maxLength)
  return containsFinancialIdentifier(safe) ? '' : safe
}

function containsFinancialIdentifier(value: string): boolean {
  const digitCount = value.replace(/\D/g, '').length
  if (digitCount >= 6) return true
  return /\b(cart[aã]o|conta|ag[eê]ncia|banco|iban|swift|chave\s+pix|pix)\b/i.test(value) && digitCount > 0
}

function parseAssistantPhotoContent(
  content: unknown,
  nowMs: number,
): Record<string, unknown> {
  if (typeof content !== 'string') throw new Error('resposta vazia')
  const parsed = JSON.parse(content) as Record<string, unknown>
  const intent = parsed?.intent
  if (intent === 'meal') {
    const raw = parsed.meal as Record<string, unknown> | undefined
    const validTypes = new Set(['cafe', 'almoco', 'jantar', 'lanche'])
    const items = Array.isArray(raw?.items)
      ? raw.items.slice(0, 12).flatMap((value) => {
          if (!value || typeof value !== 'object') return []
          const item = value as Record<string, unknown>
          const name = safePhotoLabel(item.name, 80)
          const qty = safePhotoLabel(item.qty, 40)
          const numbers = ['kcal', 'p', 'c', 'g'].map((key) => Number(item[key]))
          if (
            !name ||
            !qty ||
            numbers.some((number) => !Number.isFinite(number) || number < 0 || number > 10_000)
          ) {
            return []
          }
          return [{ name, qty, kcal: numbers[0], p: numbers[1], c: numbers[2], g: numbers[3] }]
        })
      : []
    if (!raw || !validTypes.has(String(raw.type)) || items.length === 0) {
      return { intent: 'unclear', message: 'Não consegui identificar uma refeição com dados suficientes.' }
    }
    return {
      intent: 'meal',
      meal: {
        date: validLocalDate(raw.date) ? raw.date : formatSaoPauloDayKey(nowMs),
        type: raw.type,
        items,
      },
    }
  }

  if (intent === 'expense') {
    const raw = parsed.expense as Record<string, unknown> | undefined
    const amountCents = Number(raw?.amountCents)
    const category = safePhotoLabel(raw?.category, 40)
    const merchant = safePhotoLabel(raw?.merchant, 120)
    if (!raw || !Number.isSafeInteger(amountCents) || amountCents <= 0 || amountCents > 500_000_000 || !category) {
      return { intent: 'unclear', message: 'Não consegui identificar o valor ou a categoria do gasto.' }
    }
    return {
      intent: 'expense',
      expense: {
        date: validLocalDate(raw.date) ? raw.date : formatSaoPauloDayKey(nowMs),
        amountCents,
        category,
        ...(merchant ? { merchant } : {}),
      },
    }
  }

  if (intent === 'event') {
    const raw = parsed.event as Record<string, unknown> | undefined
    const title = safePhotoLabel(raw?.title, 120)
    const startAt = typeof raw?.startAt === 'string' ? raw.startAt.trim() : ''
    const hasOffset = /(?:Z|[+-]\d{2}:\d{2})$/i.test(startAt)
    if (!raw || !title || !hasOffset || !Number.isFinite(Date.parse(startAt))) {
      return { intent: 'unclear', message: 'Não consegui identificar título, data e horário do compromisso.' }
    }
    const endAt = typeof raw.endAt === 'string' ? raw.endAt.trim() : ''
    const safeEndAt = endAt && /(?:Z|[+-]\d{2}:\d{2})$/i.test(endAt) && Number.isFinite(Date.parse(endAt))
      ? endAt
      : ''
    const location = safePhotoLabel(raw.location, 120)
    return {
      intent: 'event',
      event: { title, startAt, ...(safeEndAt ? { endAt: safeEndAt } : {}), ...(location ? { location } : {}) },
    }
  }

  return {
    intent: 'unclear',
    message: 'Não consegui identificar dados suficientes para uma proposta. Revise a foto e tente novamente.',
  }
}

function parseSuggestionContext(value: unknown, isOwner: boolean): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Campo "context" inválido.')
  }
  const raw = value as Record<string, unknown>
  const timeOfDay = ['manhã', 'tarde', 'noite'].includes(String(raw.timeOfDay)) ? raw.timeOfDay : 'dia'
  const mealsLogged = Number(raw.mealsLogged)
  if (typeof raw.workoutLogged !== 'boolean' || !Number.isInteger(mealsLogged) || mealsLogged < 0 || mealsLogged > 20) {
    throw new Error('Contexto de sugestões inválido.')
  }
  const context: Record<string, unknown> = {
    timeOfDay,
    workoutLogged: raw.workoutLogged,
    mealsLogged,
  }
  if (isOwner) {
    if (raw.deadlineInDays === null || Number.isInteger(raw.deadlineInDays)) {
      context.deadlineInDays = raw.deadlineInDays
    }
    const expenseEntries = Number(raw.expenseEntriesThisMonth)
    if (Number.isInteger(expenseEntries) && expenseEntries >= 0 && expenseEntries <= 10_000) {
      context.expenseEntriesThisMonth = expenseEntries
    }
  }
  return context
}

async function generateAssistantSuggestions(
  uid: string,
  context: Record<string, unknown>,
  geminiApiKey: string,
  env: Env,
  fetcher: typeof fetch,
  nowMs: number,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const hour = Number(
    new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hour12: false })
      .format(new Date(nowMs))
      .replace(/\D/g, ''),
  )
  const contextKey = JSON.stringify(context).slice(0, 500)
  let contextHash = 0
  for (let i = 0; i < contextKey.length; i += 1) {
    contextHash = ((contextHash << 5) - contextHash + contextKey.charCodeAt(i)) | 0
  }
  const cacheKey = `${uid}:${formatSaoPauloDayKey(nowMs)}:${Math.floor((hour % 24) / 4)}:${contextHash}`
  const cached = memorySuggestionCache.get(cacheKey)
  if (cached && cached.expiresAt > nowMs) return { status: 200, body: { suggestions: cached.suggestions } }

  return generateAssistantJson(geminiApiKey, {
    model: env.GEMINI_SUGGESTIONS_MODEL,
    prompt: `Gere exatamente 4 sugestões curtas em português do Brasil para o usuário falar no app de treino. Use somente este contexto agregado, não peça nem revele dados pessoais: ${JSON.stringify(context)}. Escreva como se o usuário estivesse falando, máximo de 40 caracteres por sugestão, sem explicações. Não invente registros.`,
    responseSchema: SUGGESTIONS_SCHEMA,
    maxOutputTokens: 300,
    timeoutMs: 5_000,
  }, fetcher, (text) => {
    const parsed = JSON.parse(text) as { suggestions?: unknown } | null
    const suggestions = Array.isArray(parsed?.suggestions)
      ? parsed.suggestions
          .filter((item): item is string => typeof item === 'string')
          .map((item) => item.trim().slice(0, 100))
          .filter((item) => item.length > 0)
          .slice(0, 4)
      : []
    if (suggestions.length < 2) throw new Error('sugestões insuficientes')
    memorySuggestionCache.set(cacheKey, { expiresAt: nowMs + 15 * 60_000, suggestions })
    return { suggestions }
  }, 'error: a IA devolveu sugestões inválidas.')
}

// ---------- Foto da grade de aulas (/analyze-faculty-schedule) ----------

export function parseFacultyScheduleContent(content: unknown): { aulas: unknown[] } {
  if (typeof content !== 'string') throw new Error('resposta vazia')
  let text = content.trim()
  const fence = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  if (fence) text = fence[1].trim()
  const parsed = JSON.parse(text) as unknown
  if (!parsed || typeof parsed !== 'object' || !Array.isArray((parsed as any).aulas)) {
    throw new Error('formato inesperado')
  }
  return { aulas: (parsed as any).aulas as unknown[] }
}

// ---------- Transcrição de áudio por voz (/transcribe): Whisper na Groq ----------

const ALLOWED_AUDIO_EXT_RE = /\.(webm|m4a|mp4|mp3|mpeg|mpga|ogg|oga|wav|flac)$/i

export function normalizeAudioFilename(rawName?: string | null, mimeType?: string | null): string {
  const cleanName = typeof rawName === 'string' ? rawName.trim() : ''
  if (cleanName && ALLOWED_AUDIO_EXT_RE.test(cleanName)) {
    return cleanName
  }
  const m = typeof mimeType === 'string' ? mimeType.toLowerCase() : ''
  if (m.includes('mp4') || m.includes('aac') || m.includes('m4a') || m.includes('x-m4a')) {
    return 'gravacao.m4a'
  }
  if (m.includes('ogg') || (m.includes('opus') && !m.includes('webm'))) {
    return 'gravacao.ogg'
  }
  if (m.includes('wav')) {
    return 'gravacao.wav'
  }
  if (m.includes('mp3') || m.includes('mpeg')) {
    return 'gravacao.mp3'
  }
  return 'gravacao.webm'
}

async function transcribeAudioWithGroq(
  audioBlob: Blob,
  filename: string,
  groqApiKey: string,
  fetcher: typeof fetch,
  quota?: GroqQuotaBinding,
): Promise<{ status: number; body: Record<string, unknown>; retryAfter?: number }> {
  const reservation = await reserveGroq(quota, 'audio').catch(() => null)
  if (!reservation) return { status: 503, body: { error: 'error: controle de cota indisponível.' } }
  if ('retryAfter' in reservation) return {
    status: 429, retryAfter: reservation.retryAfter, body: { error: 'error: aguarde a liberação da transcrição.' },
  }
  const upstreamForm = new FormData()
  upstreamForm.append('file', audioBlob, filename)
  upstreamForm.append('model', DEFAULT_TRANSCRIBE_MODEL)
  upstreamForm.append('language', 'pt')
  upstreamForm.append('response_format', 'json')
  upstreamForm.append('temperature', '0')

  const started = Date.now()
  let res: Response
  try {
    res = await fetcher(GROQ_TRANSCRIBE_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${groqApiKey}`,
      },
      body: upstreamForm,
    })
  } catch {
    return {
      status: 502,
      body: { error: 'error: falha de comunicação com o serviço de transcrição da Groq.' },
    }
  }

  const retryAfter = await reportGroq(quota, 'audio', reservation.id, res)
  console.info(JSON.stringify({
    event: 'transcribe_provider', provider: 'groq', model: DEFAULT_TRANSCRIBE_MODEL,
    status: res.status, latencyMs: Date.now() - started, ...groqLimits(res.headers),
  }))
  if (!res.ok) {
    if (res.status === 429) {
      return {
        status: 429, retryAfter,
        body: { error: 'error: limite de transcrição da Groq atingido (429). Aguarde alguns instantes.' },
      }
    }
    if (res.status === 401 || res.status === 403) {
      return {
        status: 502,
        body: { error: 'error: falha de autenticação na API de transcrição da Groq.' },
      }
    }
    return {
      status: 502,
      body: { error: `error: falha no serviço de transcrição da Groq (HTTP ${res.status}).` },
    }
  }

  try {
    const data = (await res.json()) as { text?: unknown }
    const text = typeof data?.text === 'string' ? data.text.trim() : ''
    if (!text) {
      return {
        status: 422,
        body: { error: 'error: nenhuma fala foi reconhecida no áudio. Tente falar mais perto do microfone.' },
      }
    }
    return { status: 200, body: { text } }
  } catch {
    return {
      status: 502,
      body: { error: 'error: resposta inválida do serviço de transcrição.' },
    }
  }
}

// ---------- Handler principal do Cloudflare Worker ----------

export async function handleRequest(
  request: Request,
  env: Env,
  deps: { fetcher?: typeof fetch; nowMs?: number } = {},
): Promise<Response> {
  const fetcher = deps.fetcher ?? fetch
  const nowMs = deps.nowMs ?? Date.now()

  const origin = request.headers.get('Origin')
  const allowedOrigins = getAllowedOrigins(env)
  const originAllowed = Boolean(origin && allowedOrigins.has(origin))

  const url = new URL(request.url)

  // Preflight CORS
  if (request.method === 'OPTIONS') {
    if (!originAllowed || !origin) {
      return jsonResponse(403, { error: 'error: origem não permitida pelo CORS.' })
    }
    const headers = buildCorsHeaders(origin)
    if (url.pathname === '/notes/file' || url.pathname === '/hub/file') {
      headers['Access-Control-Allow-Methods'] = 'GET, PUT, OPTIONS'
    }
    return new Response(null, { status: 204, headers })
  }

  const hubSvcHeader = (request.headers.get('X-Hub-Service-Key') ?? '').trim()
  const hubSvcExpected = ((env as { HUB_SERVICE_KEY?: string }).HUB_SERVICE_KEY ?? '').trim()
  const isHubServiceBypass =
    (url.pathname === '/hub/tree' || url.pathname === '/hub/file') &&
    hubSvcExpected.length >= 16 &&
    hubSvcHeader === hubSvcExpected

  const responseOrigin = originAllowed ? origin : null

  // O serviço do Hub não depende de uma origem do navegador.
  if (!isHubServiceBypass && (!originAllowed || !origin)) {
    return jsonResponse(403, { error: 'error: origem não permitida pelo CORS.' })
  }

  // Rotas públicas de proxy com cache da Ceturb-ES (/ceturb/lines, /ceturb/schedules, /ceturb/schedules/bulk, /ceturb/aquaviario, /ceturb/itinerary, /ceturb/integrations, /ceturb/fares, /ceturb/sitrip)
  if (origin && url.pathname.startsWith('/ceturb/')) {
    return handleCeturbProxyRequest(url, request, buildCorsHeaders(origin), {
      fetcher,
      nowMs,
      env,
    })
  }
  if (origin && url.pathname.startsWith('/geocontrol/')) {
    return handleGeocontrolProxyRequest(url, request, buildCorsHeaders(origin), { fetcher, nowMs })
  }

  const isAnalyzeMeal = url.pathname === '/analyze-meal'
  const isAnalyzeFacultySchedule = url.pathname === '/analyze-faculty-schedule'
  const isAnalyzeAssistantPhoto = url.pathname === '/analyze-assistant-photo'
  const isSuggestions = url.pathname === '/suggestions'
  const isTranscribe = url.pathname === '/transcribe'
  const isTts = url.pathname === '/tts'
  const isChatDiagnostics = url.pathname === '/chat/diagnostics'
  const isIfesStatus = url.pathname === '/ifes/status'
  const isPersonas = url.pathname === '/personas'
  const isHubTree = url.pathname === '/hub/tree'
  const isHubFile = url.pathname === '/hub/file'
  const isNotesTree = url.pathname === '/notes/tree'
  const isNotesFile = url.pathname === '/notes/file'
  const isPushTest = url.pathname === '/push-test'
  const isMoodleToken = url.pathname === '/moodle/token'
  const isMoodleRest = url.pathname === '/moodle/rest'
  const isQAcademicoLogin = url.pathname === '/qacademico/login'
  const isQAcademicoSync = url.pathname === '/qacademico/sync'
  const isZernioAccounts = url.pathname === '/zernio/accounts'
  const isZernioPosts = url.pathname === '/zernio/posts'
  if (
    url.pathname !== '/chat' && url.pathname !== '/chat/local-ready' && url.pathname !== '/chat/local-load' &&
    !isChatDiagnostics &&
    !isAnalyzeMeal &&
    !isAnalyzeFacultySchedule &&
    !isAnalyzeAssistantPhoto &&
    !isSuggestions &&
    !isTranscribe &&
    !isTts &&
    !isIfesStatus &&
    !isPersonas &&
    !isHubTree &&
    !isHubFile &&
    !isNotesTree &&
    !isNotesFile &&
    !isPushTest &&
    !isMoodleToken &&
    !isMoodleRest &&
    !isQAcademicoLogin &&
    !isQAcademicoSync &&
    !isZernioAccounts &&
    !isZernioPosts
  ) {
    return jsonResponse(404, { error: 'error: rota não encontrada.' }, responseOrigin)
  }

  if (isIfesStatus || isPersonas || isHubTree || isNotesTree || isZernioAccounts) {
    if (request.method !== 'GET') {
      return jsonResponse(405, { error: 'error: método não permitido (use GET).' }, responseOrigin)
    }
  } else if (isHubFile || isNotesFile) {
    if (request.method !== 'GET' && request.method !== 'PUT' && request.method !== 'DELETE') {
      return jsonResponse(405, { error: 'error: método não permitido (use GET, PUT ou DELETE).' }, responseOrigin)
    }
  } else if (request.method !== 'POST') {
    return jsonResponse(405, { error: 'error: método não permitido (use POST).' }, responseOrigin)
  }

  const authHeader = request.headers.get('Authorization') ?? ''
  const userIdToken = authHeader.match(/^Bearer\s+([^\s]+)$/i)?.[1]
  let userUid = 'hub-service'
  let jwtPayload: FirebaseJwtPayload | null = null
  if (!isHubServiceBypass) {
    // Validação do cabeçalho Authorization: Bearer <token>
    if (!userIdToken) {
      return jsonResponse(401, { error: 'error: token de autenticação ausente.' }, responseOrigin)
    }

    const projectId = (env.FIREBASE_PROJECT_ID ?? 'meu-treino-2007').trim() || 'meu-treino-2007'
    try {
      jwtPayload = await verifyFirebaseIdToken(userIdToken, projectId, fetcher, nowMs)
    } catch {
      return jsonResponse(401, { error: 'error: token de autenticação inválido ou expirado.' }, responseOrigin)
    }

    if (!isUidAllowed(jwtPayload.sub, env)) {
      return jsonResponse(403, { error: 'error: usuário não autorizado para este assistente.' }, responseOrigin)
    }
    userUid = jwtPayload.sub
  }

  // Rate limiting por UID
  const minuteLimit = await checkRateLimit(userUid, env, nowMs)
  if (!minuteLimit.allowed) {
    if (url.pathname === '/chat') {
      console.info(JSON.stringify({ event: 'chat_rate_limit', source: 'worker', limit: 'RPM' }))
      return jsonResponse(429, {
        code: 'worker_minute_limit',
        error: 'error: limite de requisições por minuto do Meu Treino atingido.',
      }, responseOrigin, minuteLimit.retryAfter)
    }
    return jsonResponse(
      429,
      { error: 'error: limite de requisições por minuto atingido. Aguarde um instante.' },
      responseOrigin,
    )
  }

  if (isHubTree || isHubFile || isNotesTree || isNotesFile) {
    if (!isHubServiceBypass && (!jwtPayload || !isOwnerUid(jwtPayload.sub, env))) {
      return jsonResponse(403, { error: 'error: acesso ao hub-ia restrito ao proprietário.' }, responseOrigin)
    }
    const isGeneralHub = isHubTree || isHubFile
    if (isHubTree || isNotesTree) {
      const treeRes = await listHubNotesTree(env, { fetcher }, isGeneralHub ? 'all' : 'notes')
      return jsonResponse(treeRes.ok ? 200 : 502, treeRes, responseOrigin)
    }
    if (request.method === 'GET') {
      const filePath = url.searchParams.get('path') ?? ''
      const readRes = await readHubNoteFile(filePath, env, { fetcher }, isGeneralHub ? 'all' : 'notes')
      return jsonResponse(readRes.ok ? 200 : 400, readRes, responseOrigin)
    }
    const rawBuf = await request.arrayBuffer()
    if (rawBuf.byteLength > 256 * 1024) {
      return jsonResponse(413, { error: 'error: nota excede 256 KB.' }, responseOrigin)
    }
    let bodyJson: Record<string, unknown> = {}
    try {
      bodyJson = JSON.parse(new TextDecoder().decode(rawBuf)) as Record<string, unknown>
    } catch {
      return jsonResponse(400, { error: 'error: JSON inválido.' }, responseOrigin)
    }
    if (request.method === 'PUT') {
      const writeRes = await writeHubNoteFile(
        {
          path: String(bodyJson.path ?? ''),
          content: String(bodyJson.content ?? ''),
          sha: typeof bodyJson.sha === 'string' ? bodyJson.sha : undefined,
          message: typeof bodyJson.message === 'string' ? bodyJson.message : undefined,
        },
        env,
        { fetcher },
        isGeneralHub ? 'all' : 'notes',
      )
      return jsonResponse(writeRes.ok ? 200 : 400, writeRes, responseOrigin)
    }
    const delRes = await deleteHubNoteFile(
      {
        path: String(bodyJson.path ?? ''),
        sha: String(bodyJson.sha ?? ''),
      },
      env,
      { fetcher },
    )
    return jsonResponse(delRes.ok ? 200 : 400, delRes, responseOrigin)
  }

  if (!origin || !jwtPayload?.sub || !userIdToken) {
    return jsonResponse(401, { error: 'error: autenticação de usuário necessária.' }, responseOrigin)
  }

  const localModels = env.LOCAL_MODELS
  const localRequest = (path: string, body?: object) => localModels!
    .get(localModels!.idFromName('local-origin'))
    .fetch(new Request('https://local-models.internal' + path, {
      method: body ? 'POST' : 'GET',
      body: body ? JSON.stringify(body) : undefined,
    }))

  if (isChatDiagnostics) {
    if (!isOwnerUid(jwtPayload.sub, env)) return jsonResponse(403, { error: 'Diagnóstico restrito ao proprietário.' }, origin)
    if (!env.GROQ_QUOTA) return jsonResponse(503, { error: 'Controle de cotas indisponível.' }, origin)
    try {
      const status = await (await quotaRequest(env.GROQ_QUOTA, '/status')).json() as Record<string, unknown>
      return jsonResponse(200, status, origin)
    } catch {
      return jsonResponse(503, { error: 'Controle de cotas indisponível.' }, origin)
    }
  }

  if (url.pathname === '/chat/local-ready' || url.pathname === '/chat/local-load') {
    if (!localModels) return jsonResponse(503, { error: 'Gerenciamento de modelos locais indisponível.' }, origin)
    const loading = url.pathname === '/chat/local-load'
    const payload = loading ? await request.json().catch(() => null) as { key?: unknown } | null : null
    if (loading && (typeof payload?.key !== 'string' || !payload.key.trim() || payload.key.length > 512)) {
      return jsonResponse(400, { error: 'Modelo local inválido.' }, origin)
    }
    try {
      const result = await localRequest(loading ? '/load' : '/models', loading ? { key: payload?.key } : undefined)
      const headers = new Headers(buildCorsHeaders(origin))
      headers.set('Content-Type', result.headers.get('Content-Type') ?? 'application/json')
      headers.set('Cache-Control', 'no-store')
      return new Response(result.body, { status: result.status, headers })
    } catch {
      return jsonResponse(503, { error: 'Gerenciamento de modelos locais indisponível.' }, origin)
    }
  }

  if (isMoodleToken) {
    return handleMoodleTokenRequest(request, origin, env, fetcher, nowMs)
  }

  if (isMoodleRest) {
    return handleMoodleRestRequest(request, origin, fetcher)
  }

  if (isQAcademicoLogin) {
    return handleQAcademicoLoginRequest(request, buildCorsHeaders(origin), fetcher, nowMs)
  }

  if (isQAcademicoSync) {
    return handleQAcademicoSyncRequest(request, buildCorsHeaders(origin), fetcher, nowMs)
  }

  if (isZernioAccounts || isZernioPosts) {
    if (!isOwnerUid(jwtPayload.sub, env)) {
      return jsonResponse(403, { error: 'Acesso à Zernio restrito ao proprietário.' }, origin)
    }
    const result = await handleZernioRequest(request, env.ZERNIO_API_KEY, fetcher, () => deps.nowMs ?? Date.now())
    const response = jsonResponse(result.status, result.body, origin)
    response.headers.set('Cache-Control', 'no-store')
    return response
  }

  if (isIfesStatus) {
    try {
      const report = await getIfesStatusReport(env, { fetcher, nowMs })
      return jsonResponse(200, report, origin)
    } catch (e) {
      return jsonResponse(503, { error: `error: ${(e as Error).message}` }, origin)
    }
  }

  if (isPushTest) {
    try {
      const result = await sendTestPushToUserTokens(jwtPayload.sub, env, { fetcher, nowMs })
      return jsonResponse(200, result, origin)
    } catch (e) {
      return jsonResponse(503, { error: `error: ${(e as Error).message}` }, origin)
    }
  }

  if (isTranscribe) {
    const contentLengthHeader = request.headers.get('Content-Length')
    if (contentLengthHeader && Number.parseInt(contentLengthHeader, 10) > MAX_AUDIO_BODY_BYTES) {
      return jsonResponse(413, { error: 'error: arquivo de áudio excede o limite de 10 MB.' }, origin)
    }
    const contentType = request.headers.get('Content-Type') ?? ''
    if (!contentType.toLowerCase().includes('multipart/form-data')) {
      return jsonResponse(
        400,
        { error: 'error: envie o áudio em multipart/form-data com o campo "file".' },
        origin,
      )
    }

    let formData: FormData
    try {
      formData = await request.formData()
    } catch {
      return jsonResponse(400, { error: 'error: falha ao ler multipart/form-data do áudio.' }, origin)
    }

    const fileEntry = formData.get('file')
    if (!fileEntry || typeof fileEntry === 'string' || typeof (fileEntry as Blob).arrayBuffer !== 'function') {
      return jsonResponse(400, { error: 'error: campo "file" ausente ou inválido no envio de áudio.' }, origin)
    }

    const audioBlob = fileEntry as Blob
    if (audioBlob.size < MIN_AUDIO_FILE_BYTES) {
      return jsonResponse(
        400,
        { error: 'error: áudio vazio ou muito curto. Grave por pelo menos 1 segundo.' },
        origin,
      )
    }
    if (audioBlob.size > MAX_AUDIO_BODY_BYTES) {
      return jsonResponse(413, { error: 'error: arquivo de áudio excede o limite de 10 MB.' }, origin)
    }

    let groqKey: string
    try {
      groqKey = resolveGroqApiKey(env)
    } catch {
      return jsonResponse(503, { error: 'chave do assistente não configurada' }, origin)
    }

    const quota = await checkAndConsumeDailyQuota(jwtPayload.sub, 'msg', env, { fetcher, nowMs })
    if (!quota.allowed) {
      return jsonResponse(
        429,
        {
          error: `error: limite diário de mensagens atingido (${quota.limit}/dia). Tente novamente amanhã.`,
        },
        origin,
      )
    }

    const rawName = typeof (audioBlob as File).name === 'string' ? (audioBlob as File).name : undefined
    const filename = normalizeAudioFilename(rawName, audioBlob.type)
    const out = await transcribeAudioWithGroq(audioBlob, filename, groqKey, fetcher, env.GROQ_QUOTA)
    return jsonResponse(out.status, out.body, origin, out.retryAfter)
  }

  if (isPersonas) {
    const hubCtx = await fetchHubIaContext(env, { fetcher, nowMs })
    const personas = hubCtx.personas.map((p) => ({
      id: p.id,
      nome: p.nome,
      fish_voice_id: p.fish_voice_id,
      usar_dsp_robotico: p.usar_dsp_robotico,
      temperatura: p.temperatura,
      quando_usar: p.quando_usar,
    }))
    return jsonResponse(200, { personas, source: hubCtx.source }, origin)
  }

  if (isTts) {
    const contentLength = request.headers.get('Content-Length')
    if (contentLength && Number.parseInt(contentLength, 10) > MAX_BODY_BYTES) {
      return jsonResponse(413, { error: 'error: corpo da requisição excede 64 KB.' }, origin)
    }

    const rawBuffer = await request.arrayBuffer()
    if (rawBuffer.byteLength > MAX_BODY_BYTES) {
      return jsonResponse(413, { error: 'error: corpo da requisição excede 64 KB.' }, origin)
    }

    let ttsPayload: unknown
    try {
      ttsPayload = JSON.parse(new TextDecoder().decode(rawBuffer))
    } catch {
      return jsonResponse(400, { error: 'error: JSON inválido na requisição de voz.' }, origin)
    }

    if (!ttsPayload || typeof ttsPayload !== 'object' || Array.isArray(ttsPayload)) {
      return jsonResponse(400, { error: 'error: corpo da requisição de voz deve ser um objeto JSON.' }, origin)
    }

    const rawText = (ttsPayload as { text?: unknown }).text
    if (typeof rawText !== 'string' || !rawText.trim()) {
      return jsonResponse(400, { error: 'error: campo "text" obrigatório para síntese de voz.' }, origin)
    }

    const text = sanitizeTtsText(rawText)
    if (!text) {
      return jsonResponse(400, { error: 'error: texto vazio após limpeza para síntese de voz.' }, origin)
    }

    const bodyObj = ttsPayload as { reference_id?: unknown; voiceId?: unknown }
    const customReferenceId =
      typeof bodyObj.reference_id === 'string' && bodyObj.reference_id.trim()
        ? bodyObj.reference_id.trim()
        : typeof bodyObj.voiceId === 'string' && bodyObj.voiceId.trim()
          ? bodyObj.voiceId.trim()
          : ''
    const referenceId =
      customReferenceId || env.FISH_AUDIO_REFERENCE_ID?.trim() || DEFAULT_FISH_AUDIO_REFERENCE_ID

    if (!/^[A-Za-z0-9_-]{8,64}$/.test(referenceId)) {
      return jsonResponse(400, { error: 'error: reference_id inválido.' }, origin)
    }

    const fishKey = env.FISH_AUDIO_API_KEY?.trim()
    if (!fishKey) {
      return jsonResponse(
        503,
        { error: 'error: chave da Fish Audio (FISH_AUDIO_API_KEY) não configurada no Worker.' },
        origin,
      )
    }

    const model = env.FISH_AUDIO_MODEL?.trim() || DEFAULT_FISH_AUDIO_MODEL
    try {
      const upstreamRes = await fetcher(FISH_AUDIO_TTS_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${fishKey}`,
          'Content-Type': 'application/json',
          model,
        },
        body: JSON.stringify({
          text,
          reference_id: referenceId,
          format: 'mp3',
        }),
      })

      if (!upstreamRes.ok) {
        if (upstreamRes.status === 401 || upstreamRes.status === 403) {
          return jsonResponse(
            502,
            { error: 'error: falha de autenticação na API da Fish Audio.' },
            origin,
          )
        }
        if (upstreamRes.status === 429) {
          return jsonResponse(
            429,
            { error: 'error: limite de uso da API da Fish Audio atingido (429).' },
            origin,
          )
        }
        return jsonResponse(
          502,
          { error: `error: serviço de voz Fish Audio indisponível (${upstreamRes.status}).` },
          origin,
        )
      }

      const audioBuffer = await upstreamRes.arrayBuffer()
      return new Response(audioBuffer, {
        status: 200,
        headers: {
          ...buildCorsHeaders(origin),
          'Content-Type': upstreamRes.headers.get('Content-Type') || 'audio/mpeg',
          'Cache-Control': 'no-store',
        },
      })
    } catch {
      return jsonResponse(502, { error: 'error: falha de comunicação com a Fish Audio.' }, origin)
    }
  }

  // Limite de 64 KB para o corpo do chat (a foto do prato tem um limite próprio, maior)
  const isPhotoAnalysis = isAnalyzeMeal || isAnalyzeFacultySchedule || isAnalyzeAssistantPhoto
  const maxBodyBytes = isPhotoAnalysis ? MAX_IMAGE_BODY_BYTES : MAX_BODY_BYTES
  const tooLargeMsg = isPhotoAnalysis ? 'error: foto muito grande.' : 'error: corpo da requisição excede 64 KB.'
  const contentLength = request.headers.get('Content-Length')
  if (contentLength && Number.parseInt(contentLength, 10) > maxBodyBytes) {
    return jsonResponse(413, { error: tooLargeMsg }, origin)
  }

  const rawBuffer = await request.arrayBuffer()
  if (rawBuffer.byteLength > maxBodyBytes) {
    return jsonResponse(413, { error: tooLargeMsg }, origin)
  }

  let parsedBody: unknown
  try {
    const text = new TextDecoder().decode(rawBuffer)
    parsedBody = JSON.parse(text)
  } catch {
    return jsonResponse(400, { error: 'error: JSON inválido no corpo da requisição.' }, origin)
  }

  if (isAnalyzeAssistantPhoto) {
    const body = parsedBody as Record<string, unknown> | null
    const image = body && typeof body === 'object' && !Array.isArray(body) ? body.image : undefined
    const text = body && typeof body === 'object' && !Array.isArray(body) ? body.text ?? '' : ''
    const extra = body && typeof body === 'object' ? Object.keys(body).filter((key) => key !== 'image' && key !== 'text' && key !== 'vision_model') : []
    if (
      typeof image !== 'string' ||
      !MEAL_IMAGE_DATA_URL_RE.test(image) ||
      typeof text !== 'string' ||
      text.length > 500 ||
      containsFinancialIdentifier(text) ||
      (body?.vision_model !== undefined && body.vision_model !== VISION_MODEL) ||
      extra.length > 0
    ) {
      return jsonResponse(
        400,
        { error: 'error: foto ou texto inválido; não envie números de cartão, CPF ou dados bancários.' },
        origin,
      )
    }

    const geminiApiKey = env.GEMINI_API_KEY?.trim()
    if (!geminiApiKey) {
      return jsonResponse(503, { error: 'chave do assistente não configurada' }, origin)
    }
    const photoQuota = await checkAndConsumeDailyQuota(jwtPayload.sub, 'photo', env, { fetcher, nowMs })
    if (!photoQuota.allowed) {
      return jsonResponse(
        429,
        { error: `error: limite diário de fotos atingido (${photoQuota.limit}/dia). Tente novamente amanhã.` },
        origin,
      )
    }
    const qwen = body?.vision_model === VISION_MODEL ? await tryQwenPhoto(env, image, text.trim(), nowMs, fetcher) : null
    const out = qwen ? { status: 200, body: qwen } : await generateAssistantJson(geminiApiKey, {
      model: env.GEMINI_ASSISTANT_PHOTO_MODEL,
      prompt: `${ASSISTANT_PHOTO_PROMPT}\n\nTexto opcional do usuário: ${text.trim() || '(nenhum)'}`,
      imageDataUrl: image,
      responseSchema: ASSISTANT_PHOTO_SCHEMA,
      maxOutputTokens: 1400,
    }, fetcher, (content) => parseAssistantPhotoContent(content, nowMs),
    'error: a IA devolveu uma proposta inválida. Tente outra foto.')
    if (
      out.status === 200 &&
      !isOwnerUid(jwtPayload.sub, env) &&
      (out.body.intent === 'expense' || out.body.intent === 'event')
    ) {
      return jsonResponse(
        403,
        { error: 'error: propostas de Gastos e Agenda estão disponíveis apenas para o proprietário.' },
        origin,
      )
    }
    return jsonResponse(out.status, out.body, origin)
  }

  if (isSuggestions) {
    const body = parsedBody as Record<string, unknown> | null
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((key) => key !== 'context')) {
      return jsonResponse(400, { error: 'error: envie somente o campo "context".' }, origin)
    }
    let context: Record<string, unknown>
    try {
      context = parseSuggestionContext(body.context, isOwnerUid(jwtPayload.sub, env))
    } catch (error) {
      return jsonResponse(400, { error: `error: ${(error as Error).message}` }, origin)
    }
    const geminiApiKey = env.GEMINI_API_KEY?.trim()
    if (!geminiApiKey) {
      return jsonResponse(503, { error: 'chave do assistente não configurada' }, origin)
    }
    const out = await generateAssistantSuggestions(jwtPayload.sub, context, geminiApiKey, env, fetcher, nowMs)
    return jsonResponse(out.status, out.body, origin)
  }

  if (isAnalyzeMeal) {
    const b = parsedBody as Record<string, unknown> | null
    const image = b && typeof b === 'object' && !Array.isArray(b) ? b.image : undefined
    const extra = b && typeof b === 'object' ? Object.keys(b).filter((k) => k !== 'image') : []
    if (typeof image !== 'string' || !MEAL_IMAGE_DATA_URL_RE.test(image) || extra.length > 0) {
      return jsonResponse(400, { error: 'error: envie { "image": "data:image/jpeg;base64,..." }.' }, origin)
    }
    const geminiApiKey = env.GEMINI_API_KEY?.trim()
    if (!geminiApiKey) {
      return jsonResponse(503, { error: 'chave do assistente não configurada' }, origin)
    }
    const photoQuota = await checkAndConsumeDailyQuota(jwtPayload.sub, 'photo', env, {
      fetcher,
      nowMs,
    })
    if (!photoQuota.allowed) {
      return jsonResponse(
        429,
        {
          error: `error: limite diário de fotos do prato atingido (${photoQuota.limit}/dia). Tente novamente amanhã.`,
        },
        origin,
      )
    }
    const out = await generateAssistantJson(geminiApiKey, {
      model: env.GEMINI_MEAL_MODEL,
      prompt: MEAL_ANALYSIS_PROMPT,
      imageDataUrl: image,
      responseSchema: MEAL_ANALYSIS_SCHEMA,
      maxOutputTokens: 1200,
    }, fetcher, parseMealAnalysisContent, 'error: a IA devolveu uma resposta inválida. Tente outra foto.',
    ' Tente novamente em instantes.')
    return jsonResponse(out.status, out.body, origin)
  }

  if (isAnalyzeFacultySchedule) {
    const b = parsedBody as Record<string, unknown> | null
    const image = b && typeof b === 'object' && !Array.isArray(b) ? b.image : undefined
    const extra = b && typeof b === 'object' ? Object.keys(b).filter((k) => k !== 'image') : []
    if (typeof image !== 'string' || !MEAL_IMAGE_DATA_URL_RE.test(image) || extra.length > 0) {
      return jsonResponse(400, { error: 'error: envie { "image": "data:image/jpeg;base64,..." }.' }, origin)
    }
    const geminiApiKey = env.GEMINI_API_KEY?.trim()
    if (!geminiApiKey) {
      return jsonResponse(503, { error: 'chave do assistente não configurada' }, origin)
    }
    const photoQuota = await checkAndConsumeDailyQuota(jwtPayload.sub, 'photo', env, {
      fetcher,
      nowMs,
    })
    if (!photoQuota.allowed) {
      return jsonResponse(
        429,
        {
          error: `error: limite diário de fotos atingido (${photoQuota.limit}/dia). Tente novamente amanhã.`,
        },
        origin,
      )
    }
    const out = await generateAssistantJson(geminiApiKey, {
      model: env.GEMINI_FACULTY_SCHEDULE_MODEL,
      prompt: FACULTY_SCHEDULE_ANALYSIS_PROMPT,
      imageDataUrl: image,
      responseSchema: FACULTY_SCHEDULE_SCHEMA,
      maxOutputTokens: 1600,
    }, fetcher, parseFacultyScheduleContent, 'error: a IA devolveu uma resposta inválida. Tente outra foto.',
    ' Tente novamente em instantes.')
    return jsonResponse(out.status, out.body, origin)
  }

  let validatedFields: ValidatedClientFields
  try {
    validatedFields = validateClientPayload(parsedBody)
  } catch (e) {
    return jsonResponse(400, { error: `error: ${(e as Error).message}` }, origin)
  }

  const userIsOwner = isOwnerUid(jwtPayload.sub, env)

  // As ferramentas do Google Calendar funcionam SOMENTE para o OWNER_UID
  if (validatedFields.calendar_action) {
    if (!userIsOwner) {
      return jsonResponse(
        403,
        { error: 'error: as ferramentas do Google Calendar são restritas ao proprietário.' },
        origin,
      )
    }
    const calResult = await executeCalendarTool(
      validatedFields.calendar_action.tool,
      validatedFields.calendar_action.args,
      env,
      { fetcher, nowMs },
    )
    return jsonResponse(200, calResult, origin)
  }

  if (validatedFields.reminder_action) {
    const remResult = await executePushReminderTool(
      validatedFields.reminder_action.tool,
      validatedFields.reminder_action.args,
      jwtPayload.sub,
      env,
      { fetcher, nowMs, userIdToken },
    )
    return jsonResponse(200, remResult, origin)
  }

  // As ferramentas de agente autônomo (PC Windows / GitHub) funcionam SOMENTE para o OWNER_UID
  if (validatedFields.agent_action) {
    if (!userIsOwner) {
      return jsonResponse(
        403,
        { error: 'error: as ferramentas de agente autônomo são restritas ao proprietário.' },
        origin,
      )
    }
    const agentResult = await executeAgentTool(
      validatedFields.agent_action.tool,
      validatedFields.agent_action.args,
      env,
      { fetcher, nowMs },
    )
    return jsonResponse(200, agentResult, origin)
  }

  // Remove ferramentas privadas caso uma conta secundária as envie no payload de tools
  if (!userIsOwner && Array.isArray(validatedFields.tools)) {
    validatedFields.tools = validatedFields.tools.filter((t: any) => {
      const fnName = typeof t?.function?.name === 'string' ? t.function.name : ''
      return !CALENDAR_TOOL_NAMES.has(fnName) && !OWNER_ONLY_TOOL_NAMES.has(fnName)
    })
  }

  const unrestrictedUnavailable = (message: string, status = 503) => jsonResponse(status, {
    code: 'unrestricted_unavailable',
    error: 'Unrestricted · ' + message,
  }, origin)
  const unrestricted = validatedFields.unrestricted === true
  if (unrestricted && !localModels) {
    return unrestrictedUnavailable('O Worker está sem o binding LOCAL_MODELS.')
  }

  // O modo local não depende de credenciais nem faz chamadas ao Groq.
  let groqApiKey = ''
  if (!unrestricted) {
    try {
      groqApiKey = resolveGroqApiKey(env)
    } catch {
      return jsonResponse(503, { error: 'chave do assistente não configurada' }, origin)
    }
  }

  const msgQuota = await checkAndConsumeDailyQuota(jwtPayload.sub, 'msg', env, { fetcher, nowMs })
  if (!msgQuota.allowed) {
    const dayStart = Date.parse(`${formatSaoPauloDayKey(nowMs)}T00:00:00-03:00`)
    const retryAfter = Math.ceil((dayStart + 86_400_000 - nowMs) / 1000)
    console.info(JSON.stringify({ event: 'chat_rate_limit', source: 'worker', limit: 'RPD' }))
    return jsonResponse(
      429,
      {
        code: 'worker_daily_limit',
        error: `error: limite diário de mensagens do Meu Treino atingido (${msgQuota.limit}/dia).`,
      },
      origin,
      retryAfter,
    )
  }

  const basePrimaryModel = (env.GROQ_MODEL ?? DEFAULT_MODEL).trim() || DEFAULT_MODEL
  const legacyFallback = (env.GROQ_FALLBACK_MODEL ?? DEFAULT_FALLBACK_MODEL).trim() || DEFAULT_FALLBACK_MODEL
  const secretsToRedact = [groqApiKey, env.GITHUB_TOKEN ?? '', env.GITHUB_HUB_TOKEN ?? '',
    env.CF_ACCESS_CLIENT_ID ?? '', env.CF_ACCESS_CLIENT_SECRET ?? '']

  let personaPrimaryModel: string | undefined
  let personaReasoningEffort: string | undefined
  let simpleMitaConversation = false
  let mitaDateContext = ''
  let adaptiveContext: ReturnType<typeof prepareChatContext> = null
  const contextTurn = userIsOwner && !validatedFields.stream &&
    usesAdaptiveContext(userIsOwner, validatedFields.persona_id, unrestricted) ? validatedFields.adaptive_context : undefined

  // Prepara ferramentas e instruções de sistema para o loop multi-step (até 6 passos) quando OWNER_UID
  const workingMessages: any[] = Array.isArray(validatedFields.messages)
    ? validatedFields.messages.map((m) => (m && typeof m === 'object' ? { ...(m as any) } : m))
    : []

  const cloudPreference = unrestricted ? undefined : validatedFields.cloud_model
  const userTurnIndex = workingMessages.map((message) => message?.role).lastIndexOf('user')
  const userText = workingMessages[userTurnIndex]?.content
  const history = userTurnIndex > 0 ? workingMessages.slice(0, userTurnIndex)
    .filter((message) => message?.role === 'user' || message?.role === 'assistant') : []
  const hasToolContinuation = workingMessages.some((message) => message?.role === 'tool' || message?.tool_calls)
  const routingPlan = cloudPreference && !validatedFields.stream && typeof userText === 'string'
    ? planContext(userText, history) : undefined
  const contextPlan = hasToolContinuation || contextTurn ? undefined : routingPlan
  const difficult = typeof userText === 'string' &&
    /\b(demonstre|calcule|matematica|engenharia|arquitetura|prove|algoritmo|depuracao|passo a passo|planejamento)\b/.test(normalizeContextText(userText))
  const complex = difficult || routingPlan?.profile === 'complex'
  const compactSocial = !!contextPlan && !complex && contextPlan.selected.size === 0
  if (contextPlan && userTurnIndex > 0) {
    const selected = new Set(selectHistory(history, contextPlan))
    const head = workingMessages.slice(0, userTurnIndex)
      .filter((message) => message?.role === 'system' || selected.has(message))
    workingMessages.splice(0, userTurnIndex, ...head)
  }

  // Injeta memória do hub-ia (perfil/preferências) e persona selecionada para o OWNER_UID
  if (userIsOwner) {
    const hubCtx = await fetchHubIaContext(env, { fetcher, nowMs })
    const soulInstruction = buildSoulInstruction(hubCtx)
    const activePersona = resolvePersona(hubCtx.personas, validatedFields.persona_id)
    personaPrimaryModel = activePersona.modelo?.trim() || undefined
    personaReasoningEffort = activePersona.reasoning_effort

    const existingSystemIdx = workingMessages.findIndex((m) => m?.role === 'system')
    const existingSystem = workingMessages[existingSystemIdx]?.content
    const mitaCloud = activePersona.id === 'mita' && !unrestricted
    if (contextTurn && usesAdaptiveContext(userIsOwner, activePersona.id, unrestricted)) {
      const identity = [
        soulInstruction,
        mitaCloud ? MITA_CHAT_IDENTITY : 'Você é o assistente integrado ao Meu Treino. Responda de forma prática, direta e concisa na voz da persona.',
        '[Persona ativa: ' + activePersona.nome + ' (id: ' + activePersona.id + ')]\n' + activePersona.prompt,
      ].join('\n\n')
      adaptiveContext = prepareChatContext(workingMessages, identity, hubCtx.memory ?? [],
        contextTurn.round === 0 && validatedFields.tool_choice !== 'none')
      if (!adaptiveContext) return jsonResponse(400, { error: 'Contexto sem mensagem atual válida.' }, origin)
    }
    const appOpening = /^Você é o assistente técnico de calistenia e nutrição integrado ao app "Meu Treino" \(PWA\)\.\r?\nResponda SEMPRE[^\r\n]+\r?\n*/
    if (mitaCloud && !adaptiveContext) {
      const appPrompt = typeof existingSystem === 'string' && appOpening.test(existingSystem)
      simpleMitaConversation = (!existingSystem || appPrompt) && !validatedFields.stream &&
        (validatedFields.tool_choice === 'auto' || validatedFields.tool_choice === undefined) &&
        isSimpleMitaConversation(workingMessages.at(-1))

      if (appPrompt) {
        const dateStart = existingSystem.lastIndexOf('\nData e fuso horário locais do aparelho neste momento:')
        mitaDateContext = dateStart >= 0 ? existingSystem.slice(dateStart).trim() : ''
        const appInstructions = (dateStart >= 0 ? existingSystem.slice(0, dateStart) : existingSystem)
          .replace(appOpening, '').trim()
        workingMessages[existingSystemIdx].content = simpleMitaConversation || compactSocial
          ? ''
          : `Recursos e regras do Meu Treino quando forem pertinentes à conversa:\n${appInstructions}`
      }
    }

    const memory = contextPlan
      ? selectContextMemory(hubCtx.memory ?? [], contextPlan)
        .map((entry) => `[Memória Hub-IA — ${entry.source}]
${entry.text}`).join('\n\n')
      : hubCtx.memoryPrompt
    const hubBlocks = [
      soulInstruction,
      ...(mitaCloud ? [MITA_CHAT_IDENTITY] : [memory]),
      activePersona.prompt
        ? `[Persona ativa: ${activePersona.nome} (id: ${activePersona.id})]\nINSTRUÇÃO DE IDENTIDADE: Adote a voz, o tom e o vocabulário desta persona como estilo complementar aos princípios compartilhados e às regras do aplicativo.\n${activePersona.prompt}`
        : '',
      ...(mitaCloud ? [memory] : []),
    ]
      .filter(Boolean)
      .join('\n\n')

    if (hubBlocks && !adaptiveContext) {
      if (existingSystemIdx >= 0 && typeof workingMessages[existingSystemIdx]?.content === 'string') {
        workingMessages[existingSystemIdx] = {
          ...workingMessages[existingSystemIdx],
          content: mitaCloud
            ? [hubBlocks, workingMessages[existingSystemIdx].content].filter(Boolean).join('\n\n')
            : `${workingMessages[existingSystemIdx].content}\n\n${hubBlocks}`,
        }
      } else {
        workingMessages.unshift({ role: 'system', content: hubBlocks })
      }
    }

    if (validatedFields.persona_id && validatedFields.temperature === undefined) {
      validatedFields.temperature = activePersona.temperatura
    }
  }

  const automatic = cloudPreference === 'auto'
  const primaryModel = cloudPreference && cloudPreference !== 'auto'
    ? cloudPreference : automatic ? (complex ? COMPLEX_MODEL : QUICK_MODEL) : personaPrimaryModel || basePrimaryModel
  const fallbackModel = automatic ? (complex ? '' : COMPLEX_MODEL) : cloudPreference ? '' : legacyFallback
  const effectiveReasoningEffort = cloudPreference
    ? (primaryModel === VISION_MODEL && !complex ? 'none' : complex ? 'medium' : 'low')
    : simpleMitaConversation ? 'low' : personaReasoningEffort || env.GROQ_REASONING_EFFORT
  if (compactSocial) {
    const system = workingMessages.find((message) => message?.role === 'system')
    if (typeof system?.content === 'string') {
      const technicalOpening = /^Você é o assistente técnico de calistenia e nutrição integrado ao app "Meu Treino" \(PWA\)\./
      if (technicalOpening.test(system.content)) {
        const rulesEnd = system.content.indexOf('Agenda (Google Calendar):')
        const dateStart = system.content.indexOf('Data e fuso horário locais do aparelho neste momento:')
        if (rulesEnd >= 0 && dateStart > rulesEnd) {
          system.content = system.content.slice(0, rulesEnd).trim() + '\n\n' + system.content.slice(dateStart)
        }
      }
    }
    validatedFields.max_tokens = Math.min(validatedFields.max_tokens, contextPlan?.profile === 'continuity' ? 960 : 640)
  }
  let groqAttempt = 0
  const canCallProvider = () => !adaptiveContext || (contextTurn?.calls ?? 0) + groqAttempt < CONTEXT_POLICY.maxProviderCalls
  let turnFallbackModel: string | undefined
  let fallbackStatus: number | undefined
  const diagnostic = { attempts: [] as Record<string, unknown>[] }
  const inferenceId = crypto.randomUUID()

  const withDiagnostics = (data: Record<string, unknown>, model: string, provider = 'groq') => {
    if (!userIsOwner || !cloudPreference) return data
    return {
      ...data,
      routing_diagnostics: {
        app_version: APP_VERSION,
        provider, model, reason: automatic ? (complex ? 'complex' : 'simple') : 'manual',
        fallbackStatus, attempts: diagnostic.attempts,
      },
    }
  }

  const callChatWithFallback = async (
    fields: ValidatedClientFields,
  ): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; response: Response }> => {
    if (unrestricted) {
      try {
        const localRes = await localRequest('/chat', {
          key: validatedFields.local_model,
          fields: buildGroqBody(fields, ''),
        })
        const data = await localRes.json() as Record<string, unknown>
        if (localRes.ok && Array.isArray(data.choices) && data.choices[0]?.message &&
            data.choices[0].finish_reason !== 'length') {
          console.info(JSON.stringify({ event: 'chat_provider', provider: 'local', status: localRes.status }))
          return { ok: true, data }
        }
        console.warn(JSON.stringify({ event: 'chat_local_unavailable', status: localRes.status,
          reason: localRes.ok ? 'invalid_or_truncated_response' : 'model_request_failed' }))
        if (!localRes.ok && typeof data.error === 'string') {
          return { ok: false, response: unrestrictedUnavailable(data.error, localRes.status) }
        }
        const truncated = Array.isArray(data.choices) && data.choices[0]?.finish_reason === 'length'
        return { ok: false, response: unrestrictedUnavailable(truncated
          ? 'A inferência atingiu o limite de tokens antes de concluir a resposta.'
          : 'O LM Studio retornou uma resposta de inferência inválida.', 502) }
      } catch {
        console.warn(JSON.stringify({ event: 'chat_local_unavailable', reason: 'network_or_response_error' }))
      }
      return { ok: false, response: unrestrictedUnavailable('Falha de comunicação entre o Worker e o gerenciador de modelos locais.') }
    }

    if (!canCallProvider()) {
      return { ok: false, response: jsonResponse(502, { code: 'chat_output_limit', error: 'O turno atingiu o limite de processamento.' }, origin) }
    }

    const callGemini = async (reason: string) => {
      const apiKey = env.GEMINI_API_KEY?.trim()
      if (!apiKey) return { ok: false as const, response: new Response(null, { status: 503 }) }
      const model = env.GEMINI_ASSISTANT_MODEL?.trim() || 'gemini-3.5-flash-lite'
      const started = Date.now()
      const prompt = [
        'Responda usando exclusivamente JSON válido conforme o schema fornecido.',
        'Você é um modelo alternativo do assistente Meu Treino.',
        'Para executar uma ferramenta, preencha message.tool_calls com argumentos JSON serializados como string.',
        'Não invente ferramentas: use somente as definições recebidas.',
        `Mensagens: ${JSON.stringify(fields.messages ?? [])}`,
        `Ferramentas disponíveis: ${JSON.stringify(fields.tools ?? [])}`,
      ].join('\n\n')
      const result = await generateGeminiJson(apiKey, {
        model,
        prompt,
        systemInstruction: 'Mantenha as regras, permissões e confirmações presentes nas mensagens do sistema. Nunca execute uma ação diretamente; apenas solicite a ferramenta estruturada quando apropriado.',
        responseSchema: GEMINI_CHAT_SCHEMA,
        maxOutputTokens: Math.min(fields.max_tokens, 1_024),
        timeoutMs: 25_000,
      }, fetcher)
      console.info(JSON.stringify({ event: 'chat_provider', provider: 'gemini', model, reason,
        status: result.ok ? 200 : result.reason === 'http' ? result.status : 502,
        latencyMs: Date.now() - started }))
      if (!result.ok) {
        const status = result.reason === 'http' && result.status === 429 ? 429 : 502
        return { ok: false as const, response: jsonResponse(status,
          { error: `error: Gemini indisponível (${result.reason === 'http' ? result.status : 'falha de comunicação'}).` }, origin) }
      }
      try {
        const data = JSON.parse(result.text) as Record<string, unknown>
        const choices = Array.isArray(data.choices) ? data.choices : []
        const message = choices[0] && typeof choices[0] === 'object'
          ? (choices[0] as Record<string, unknown>).message : undefined
        if (!message || typeof message !== 'object') throw new Error('resposta sem mensagem')
        return { ok: true as const, data: withDiagnostics(data, model, 'gemini') }
      } catch {
        return { ok: false as const, response: jsonResponse(502,
          { error: 'error: resposta inválida do Gemini.' }, origin) }
      }
    }

    if (!groqApiKey) return callGemini('groq_not_configured')

    const callGroq = async (model: string, effort = effectiveReasoningEffort, maxTokens = fields.max_tokens) => {
      const attempt = ++groqAttempt
      const started = Date.now()
      const body = JSON.stringify(buildGroqBody({ ...fields, max_tokens: maxTokens }, model, effort))
      const metrics = {
        event: 'chat_provider', provider: 'groq', inferenceId, model, attempt,
        ...(adaptiveContext ? { turnId: contextTurn?.id, round: contextTurn?.round } : {}),
        tools: Array.isArray(fields.tools) ? fields.tools.length : 0,
        estimatedInputTokens: estimateContextTokens(body),
      }
      const reservation = await reserveGroq(env.GROQ_QUOTA, 'chat', metrics.estimatedInputTokens + maxTokens)
        .catch(() => null)
      if (!reservation) return { response: new Response(null, { status: 503 }), data: null }
      if ('retryAfter' in reservation) return {
        data: null,
        response: Response.json({ error: { message: 'Groq quota cooldown' } }, {
          status: 429, headers: { 'Retry-After': String(reservation.retryAfter) },
        }),
      }
      const response = await fetcher(GROQ_CHAT_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${groqApiKey}`,
          'Content-Type': 'application/json',
        },
        body,
      }).catch(() => {
        console.info(JSON.stringify({ ...metrics, status: 'network_error', latencyMs: Date.now() - started }))
        return new Response(null, { status: 502 })
      })
      const data = response.ok ? await response.json().catch(() => null) : null
      const usage = groqUsage(data?.usage)
      const actual = usage.inputTokens !== undefined && usage.outputTokens !== undefined
        ? usage.inputTokens - Math.min(usage.inputTokens, usage.cachedTokens ?? 0) + usage.outputTokens : undefined
      const retryAfter = await reportGroq(env.GROQ_QUOTA, 'chat', reservation.id, response, actual)
      console.info(JSON.stringify({
        ...metrics, status: response.status, latencyMs: Date.now() - started,
        ...groqUsage(data?.usage), ...groqLimits(response.headers),
      }))
      if (response.status === 429 && retryAfter && !response.headers.has('retry-after')) {
        const headers = new Headers(response.headers)
        headers.set('Retry-After', String(retryAfter))
        return { response: new Response(response.body, { status: 429, headers }), data }
      }
      return { response, data }
    }

    let model = turnFallbackModel ?? primaryModel
    let { response: upstreamRes, data } = await callGroq(model)
    if (
      !upstreamRes.ok &&
      !turnFallbackModel &&
      fallbackModel &&
      fallbackModel !== primaryModel &&
      canCallProvider() &&
      (await shouldRetryWithFallback(upstreamRes))
    ) {
      model = fallbackModel
      turnFallbackModel = model
      fallbackStatus = upstreamRes.status
      const fallback = await callGroq(model)
      upstreamRes = fallback.response
      data = fallback.data
    }

    if (!upstreamRes.ok) {
      if (upstreamRes.status === 401 || upstreamRes.status === 403) {
        return {
          ok: false,
          response: jsonResponse(
            502,
            { error: 'error: falha de autenticação do provedor de IA.' },
            origin,
          ),
        }
      }
      if (upstreamRes.status === 429) {
        const gemini = await callGemini('groq_rate_limit')
        if (gemini.ok) return gemini
        return { ok: false, response: await groqRateLimitResponse(upstreamRes, model, origin, nowMs) }
      }
      const gemini = await callGemini(`groq_http_${upstreamRes.status}`)
      if (gemini.ok) return gemini
      return {
        ok: false,
        response: jsonResponse(
          502,
          { error: `error: serviço de IA temporariamente indisponível (${upstreamRes.status}).` },
          origin,
        ),
      }
    }

    if (!data) return { ok: false, response: jsonResponse(502, { error: 'error: resposta inválida da Groq.' }, origin) }
    const choice = Array.isArray(data.choices) ? data.choices[0] : undefined
    if (choice?.finish_reason !== 'length') return { ok: true, data: withDiagnostics(data, model) }

    // Refaça só a geração interrompida, com o mesmo histórico e resultados das ferramentas.
    const retryEffort = isGptOssModel(model) ? 'low' : effectiveReasoningEffort
    const retryMaxTokens =
      fields.max_tokens === DEFAULT_MAX_TOKENS ? CHAT_RECOVERY_MAX_TOKENS : fields.max_tokens
    if (canCallProvider() && (!adaptiveContext || contextTurn?.round === 0) &&
      (retryMaxTokens > fields.max_tokens || retryEffort !== effectiveReasoningEffort)) {
      const retry = await callGroq(model, retryEffort, retryMaxTokens).catch(() => null)
      if (retry?.response.status === 429) {
        const gemini = await callGemini('groq_retry_rate_limit')
        if (gemini.ok) return gemini
        return { ok: false, response: await groqRateLimitResponse(retry.response, model, origin, nowMs) }
      }
      const retryData = retry?.data
      const retryChoice = Array.isArray(retryData?.choices) ? retryData.choices[0] : undefined
      const retryMessage = retryChoice?.message
      const hasText = typeof retryMessage?.content === 'string' && retryMessage.content.trim().length > 0
      const hasTools = Array.isArray(retryMessage?.tool_calls) && retryMessage.tool_calls.length > 0
      if (retryChoice?.finish_reason !== 'length' && (hasText || hasTools)) {
        return { ok: true, data: withDiagnostics(retryData, model) }
      }
    }
    return {
      ok: false,
      response: jsonResponse(
        502,
        {
          code: 'chat_output_limit',
          error: 'error: o assistente atingiu o limite de geração. Tente pedir uma resposta mais curta.',
        },
        origin,
      ),
    }
  }

  if (adaptiveContext && contextTurn) {
    const { messages, plan, tokenEstimate } = adaptiveContext
    const turn = contextTurn
    const catalog = new Map<string, unknown>()
    for (const definition of [...(validatedFields.tools ?? []), ...AGENT_TOOLS]) {
      const name = (definition as { function?: { name?: unknown } } | null)?.function?.name
      if (typeof name === 'string' && !catalog.has(name)) catalog.set(name, definition)
    }
    const executed = turn.outcomes.filter(({ name }) => isKnownContextTool(name) && catalog.has(name))
    if (executed.length && turn.round > 0) {
      console.info(JSON.stringify({ event: 'chat_tool_execution', turnId: turn.id, round: turn.round - 1,
        total: executed.length, tools: executed }))
    }
    const synthesis = validatedFields.tool_choice === 'none' || turn.round === CONTEXT_POLICY.maxToolRounds ||
      turn.calls >= CONTEXT_POLICY.maxProviderCalls - 2
    const infer = async (selection: Set<string>, recovering = false) => {
      const offered = synthesis ? [] : [...catalog.keys()].filter((name) => selection.has(name))
      const tools = offered.map((name) => catalog.get(name))
      console.info(JSON.stringify({ event: 'chat_context', turnId: turn.id, round: turn.round, recovering,
        profile: plan.profile, domains: plan.domains,
        estimatedTokens: { ...tokenEstimate, tools: tools.length ? estimateContextTokens(JSON.stringify(tools)) : 0 } }))
      const response = await callChatWithFallback({
        ...validatedFields, messages, tools: tools.length ? tools : undefined,
        tool_choice: tools.length ? 'auto' : undefined,
      })
      return { response, offered }
    }
    try {
      let inference = await infer(plan.selected)
      const choice = () => {
        const data = inference.response.ok ? inference.response.data.choices : null
        return Array.isArray(data) ? data[0] : null
      }
      const recovery = recoveryTools(choice()?.message?.content, plan)
      if (!synthesis && turn.round === 0 && recovery && [...recovery].some((name) => catalog.has(name) && !plan.selected.has(name)) &&
        turn.calls + groqAttempt < CONTEXT_POLICY.maxProviderCalls - 2) {
        inference = await infer(recovery, true)
      }
      if (!inference.response.ok) return inference.response.response
      const message = choice()?.message
      const toolCalls: Array<{ id?: unknown; type?: unknown; function?: { name?: string; arguments?: unknown } }> =
        Array.isArray(message?.tool_calls) ? message.tool_calls : []
      const invalid = toolCalls.length > CONTEXT_POLICY.maxToolCallsPerRound ||
        toolCalls.some((call) => call?.type !== 'function' || typeof call.id !== 'string' ||
          !inference.offered.includes(call?.function?.name ?? '') || typeof call.function?.arguments !== 'string') ||
        new Set(toolCalls.map((call) => call?.id)).size !== toolCalls.length
      const unfinished = recoveryTools(message?.content, plan)
      const data = invalid || unfinished
        ? { choices: [{ message: { role: 'assistant', content: 'Quais dados você quer que eu consulte para responder?' } }] }
        : inference.response.data
      return jsonResponse(200, sanitizeGroqResponse({
        ...data, context_calls: turn.calls + groqAttempt, context_offered_tools: inference.offered,
      }, secretsToRedact), origin)
    } catch {
      return jsonResponse(502, { error: 'error: falha de comunicação com o provedor de IA.' }, origin)
    }
  }

  let effectiveTools = simpleMitaConversation ? undefined : validatedFields.tools
  let effectiveToolChoice = simpleMitaConversation ? undefined : validatedFields.tool_choice

  if (userIsOwner && !simpleMitaConversation && !compactSocial && !validatedFields.stream && validatedFields.tool_choice !== 'none') {
    const hasAgentInstruction = workingMessages.some(
      (m) =>
        m?.role === 'system' &&
        typeof m?.content === 'string' &&
        m.content.includes('dispatch_pc_task'),
    )
    if (!hasAgentInstruction) {
      const existingSystemIdx = workingMessages.findIndex((m) => m?.role === 'system')
      if (existingSystemIdx >= 0 && typeof workingMessages[existingSystemIdx]?.content === 'string') {
        workingMessages[existingSystemIdx] = {
          ...workingMessages[existingSystemIdx],
          content: `${workingMessages[existingSystemIdx].content}\n\n${WORKER_AGENT_SYSTEM_INSTRUCTION}`,
        }
      } else {
        workingMessages.unshift({
          role: 'system',
          content: WORKER_AGENT_SYSTEM_INSTRUCTION,
        })
      }
    } else {
      const systemMessage = workingMessages.find((m) => m?.role === 'system' && typeof m.content === 'string')
      systemMessage.content += `\n\n${DADOS_ES_SYSTEM_INSTRUCTION}`
    }

    if (validatedFields.tools === undefined) {
      effectiveTools = [...AGENT_TOOLS]
      effectiveToolChoice = 'auto'
    } else if (Array.isArray(validatedFields.tools) && validatedFields.tools.length > 0) {
      const existingNames = new Set(
        validatedFields.tools
          .map((t: any) => (typeof t?.function?.name === 'string' ? t.function.name : ''))
          .filter(Boolean),
      )
      effectiveTools = [
        ...validatedFields.tools,
        ...AGENT_TOOLS.filter((t) => !existingNames.has(t.function.name)),
      ]
      if (effectiveToolChoice === undefined) {
        effectiveToolChoice = 'auto'
      }
    }
  }

  if (routingPlan && Array.isArray(effectiveTools)) {
    effectiveTools = effectiveTools.filter((tool) => {
      const name = (tool as { function?: { name?: string } })?.function?.name
      return name !== undefined && routingPlan.selected.has(name)
    })
    if (effectiveTools.length === 0) {
      effectiveTools = undefined
      effectiveToolChoice = undefined
    }
  }

  if (mitaDateContext) {
    const system = workingMessages.find((message) => message?.role === 'system')
    system.content += `\n\n${mitaDateContext}`
  }

  const completedAgentTools = new Map<string, Record<string, unknown>>()
  const agentTrace: Array<{ step: number; tool: string; args: Record<string, unknown>; result: Record<string, unknown> }> = []

  try {
    if (!userIsOwner || simpleMitaConversation || compactSocial || validatedFields.stream || validatedFields.tool_choice === 'none') {
      const single = await callChatWithFallback({
        ...validatedFields,
        messages: workingMessages,
        tools: effectiveTools,
        tool_choice: effectiveToolChoice,
      })
      if (!single.ok) return single.response
      return jsonResponse(200, sanitizeGroqResponse(single.data, secretsToRedact), origin)
    }

    let lastData: Record<string, unknown> | null = null
    for (let step = 0; step < MAX_AGENT_TOOL_STEPS; step++) {
      const turnRes = await callChatWithFallback({
        ...validatedFields,
        messages: workingMessages,
        tools: effectiveTools,
        tool_choice: effectiveToolChoice,
      })
      if (!turnRes.ok) return turnRes.response

      lastData = turnRes.data
      const firstChoice = Array.isArray((lastData as any).choices) ? (lastData as any).choices[0] : undefined
      const assistantMsg = firstChoice?.message
      const toolCalls = Array.isArray(assistantMsg?.tool_calls) ? assistantMsg.tool_calls : []

      if (toolCalls.length === 0) {
        const sanitized = sanitizeGroqResponse(lastData, secretsToRedact)
        if (agentTrace.length > 0) {
          sanitized.agent_steps = agentTrace
        }
        return jsonResponse(200, sanitized, origin)
      }

      if (routingPlan && toolCalls.some((tc: any) => !routingPlan.selected.has(tc?.function?.name))) {
        return jsonResponse(502, { error: 'error: o modelo solicitou uma ferramenta indisponível para este pedido.' }, origin)
      }
      const allServerAgentTools = toolCalls.every(
        (tc: any) => typeof tc?.function?.name === 'string' && AGENT_TOOL_NAMES.has(tc.function.name),
      )
      if (!allServerAgentTools) {
        const sanitized = sanitizeGroqResponse(lastData, secretsToRedact)
        if (agentTrace.length > 0) {
          sanitized.agent_steps = agentTrace
        }
        return jsonResponse(200, sanitized, origin)
      }

      workingMessages.push({
        role: 'assistant',
        content: typeof assistantMsg?.content === 'string' ? assistantMsg.content : null,
        tool_calls: toolCalls,
      })

      for (const tc of toolCalls) {
        const toolName = String(tc?.function?.name ?? '')
        let parsedArgs: Record<string, unknown> = {}
        try {
          parsedArgs =
            typeof tc?.function?.arguments === 'string' && tc.function.arguments.trim()
              ? (JSON.parse(tc.function.arguments) as Record<string, unknown>)
              : {}
        } catch {
          parsedArgs = {}
        }

        const key = cloudPreference ? toolArgumentsKey(toolName, parsedArgs) : undefined
        let result = key ? completedAgentTools.get(key) : undefined
        if (!result) {
          result = await executeAgentTool(toolName, parsedArgs, env, { fetcher, nowMs })
          if (key) completedAgentTools.set(key, result)
          agentTrace.push({ step: step + 1, tool: toolName, args: parsedArgs, result })
        }
        workingMessages.push({
          role: 'tool',
          tool_call_id: String(tc?.id ?? `call_${step}`),
          content: JSON.stringify(result),
        })
      }
    }

    // Após esgotar os 6 passos de tool calling, solicita uma resposta final de síntese sem novas tools
    const finalTurn = await callChatWithFallback({
      ...validatedFields,
      messages: workingMessages,
      tools: effectiveTools,
      tool_choice: 'none',
    })
    if (!finalTurn.ok) return finalTurn.response

    const sanitizedFinal = sanitizeGroqResponse(finalTurn.data, secretsToRedact)
    if (agentTrace.length > 0) {
      sanitizedFinal.agent_steps = agentTrace
    }
    return jsonResponse(200, sanitizedFinal, origin)
  } catch {
    return jsonResponse(502, { error: 'error: falha de comunicação com o provedor de IA.' }, origin)
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    return handleRequest(request, env)
  },
  async scheduled(
    event: { scheduledTime?: number } | unknown,
    env: Env,
    ctx?: { waitUntil?: (promise: Promise<unknown>) => void },
  ): Promise<void> {
    const scheduledMs =
      event && typeof event === 'object' && typeof (event as any).scheduledTime === 'number'
        ? ((event as any).scheduledTime as number)
        : Date.now()
    const shouldRunIfes = new Date(scheduledMs).getUTCMinutes() % 20 === 0
    const shouldRunMoodle = new Date(scheduledMs).getUTCMinutes() % 30 === 0

    const task = (async () => {
      await processDuePushReminders(env, { nowMs: scheduledMs }).catch(async (err) => {
        console.error('[push-reminders-cron] erro não tratado:', err)
        await notifyDiscordHealthWebhook(env.DISCORD_HEALTH_WEBHOOK_URL, {
          title: '🚨 Erro no cron de lembretes (meu-treino)',
          description: err instanceof Error ? err.message : String(err),
          color: 0xef4444,
        })
      })
      if (shouldRunIfes) {
        await runIfesCron(env, { nowMs: scheduledMs }).catch(async (err) => {
          console.error('[ifes-cron] erro não tratado:', err)
          await notifyDiscordHealthWebhook(env.DISCORD_HEALTH_WEBHOOK_URL, {
            title: '🚨 Erro crítico no cron IFES (meu-treino)',
            description: err instanceof Error ? err.message : String(err),
            color: 0xef4444,
          })
        })
      }
      if (shouldRunMoodle) {
        await runMoodleSyncCron(env, { nowMs: scheduledMs }).catch(async (err) => {
          console.error('[moodle-cron] erro não tratado:', err)
          await notifyDiscordHealthWebhook(env.DISCORD_HEALTH_WEBHOOK_URL, {
            title: '🚨 Erro crítico no cron AVA (meu-treino)',
            description: err instanceof Error ? err.message : String(err),
            color: 0xef4444,
          })
        })
      }
      await runDailyAutomationsCron(env, {
        nowMs: scheduledMs,
        listTodayEvents: async (dateStr) => {
          const out = await listar_eventos(
            {
              inicio: `${dateStr}T00:00:00-03:00`,
              fim: `${dateStr}T23:59:59-03:00`,
            },
            env,
          )
          const items = Array.isArray((out as any)?.events) ? (out as any).events : []
          return items.map((ev: any) => ({
            summary: typeof ev?.titulo === 'string' ? ev.titulo : typeof ev?.summary === 'string' ? ev.summary : 'Compromisso',
            start: typeof ev?.inicio === 'string' ? ev.inicio : typeof ev?.start === 'string' ? ev.start : '',
          }))
        },
      }).catch((err) => {
        console.error('[daily-automations-cron] erro:', err)
      })
    })()

    if (ctx && typeof ctx.waitUntil === 'function') {
      ctx.waitUntil(task)
    } else {
      await task
    }
  },
}
