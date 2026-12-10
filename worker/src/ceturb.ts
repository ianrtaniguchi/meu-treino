/**
 * Rotas de proxy CORS, normalização e cache resiliente para as APIs oficiais da Ceturb-ES
 * (Transcol, Aquaviário, Bike GV e SITRIP) e Portal de Dados Abertos do Governo do ES (CKAN).
 *
 * Hierarquia de fontes oficiais mapeadas:
 * 1) Primária — API de Partidas (`https://api.partidas.ceturb.es.gov.br`)
 *    Swagger (`swagger/v1/swagger.json`) + Controllers listados no dashboard HTML raiz (`/`):
 *    - POST /api/auth/login (`CredencialLogin`: `{ login, password, identificador }`)
 *    - GET  /api/transcolquadrohorario/ObterTodosOsQuadrosDeHorarios
 *    - GET  /api/transcolquadrohorario/ObterQuadrosDeHorariosPorCodigoLinha/{codigo_linha}
 *    - GET  /api/transcolquadrohorario/ObterQuadrosDeHorariosPorEmpresaPorBuscaExata/{empresa}
 *    - GET  /api/transcolquadrohorario/RetornarQuadrosDeHorariosDoTranscol
 *    - GET  /api/aquaviarioquadrohorario/ObterTodosOsQuadrosDeHorarios
 *    - GET  /api/aquaviarioquadrohorario/ObterQuadrosDeHorariosPorCodigoDeLinhaPorBuscaExata?codigo_linha={codigo_linha}
 *    - GET  /api/aquaviarioquadrohorario/RetornarQuadrosDeHorariosDoAquaviario
 *    - GET  /api/aquaviarioquadrohorarioevento/RetornarQuadrosDeHorariosDoAquaviario
 *    - GET  /api/transcolitinerariotranscol/ObterItinerariosDoTranscol
 *    - GET  /api/transcolitinerariotranscol/ObterItineariosPorLinhaPorBuscaExata?linha={linha}
 *    - GET  /api/transcolitinerariotranscol/ObterItineariosPorLinhaEVoltaPorEstarContido?codigo_linha={codigo_linha}&volta={volta}
 *    - GET  /api/transcolintegracaotemporal/ObterTodasAsIntegracoesTemporais
 *    - GET  /api/sitripquadrohorario/RetornarQuadrosDeHorariosDoSITRIP
 *    - POST /api/sitripquadrohorario/ObterQuadrosDeHorariosPorLinhaOperacaoDiaPorBuscaExata
 *    - GET  /api/sitripquadrotarifario/RetornarQuadrosTarifariosDoSITRIP
 *    - GET  /api/sitripquadrotarifario/ObterQuadrosTarifariosPorTipoDeServicoPorBuscaExata?tipo_servico={tipo_servico}
 *    - GET  /api/sitripquadrotarifario/ObterQuadrosDeTarifariosPorOrigemDestinoPorBuscaExata?origem={origem}&destino={destino}
 *    - GET  /api/sitripseccaotarifariabruta/RetornarQuadrosTarifariosDoSITRIP
 *
 * 2) Fallback Operacional — API Ônibus (`https://api.onibus.ceturb.es.gov.br/openapi/v1.json`)
 *    - GET  /api/ConsultaLinha?Tipo_Linha=T
 *    - GET  /api/BuscaHorarios/{id} (e ?Linha={int32})
 *    - GET  /api/BuscaHorarioObse/{id} (e ?Linha={int32})
 *    - GET  /api/BuscaItinerarios/{id} (e ?Linha={int32})
 *
 * 3) Complemento Cadastral — Portal de Dados Abertos ES (`https://dados.es.gov.br/api/3/action`)
 *    - GET  /datastore_search?resource_id=1cf67c73-eb8b-412b-89a1-4916bfca5508 (`integracao-total`)
 *    - GET  /datastore_search?resource_id=d8e6a5c5-f71e-45c0-8728-6b6cc88f508d (`rotulos-das-linhas`)
 */

export const CETURB_ONIBUS_BASE_URL = 'https://api.onibus.ceturb.es.gov.br'
export const CETURB_PARTIDAS_BASE_URL = 'https://api.partidas.ceturb.es.gov.br'
export const DADOS_ES_CKAN_BASE_URL = 'https://dados.es.gov.br/api/3/action'
export const CKAN_INTEGRACAO_TOTAL_RESOURCE_ID = '1cf67c73-eb8b-412b-89a1-4916bfca5508'
export const CKAN_ROTULOS_LINHAS_RESOURCE_ID = 'd8e6a5c5-f71e-45c0-8728-6b6cc88f508d'

export const CETURB_PARTIDAS_ROUTES = {
  authLogin: '/api/auth/login',
  transcolSchedulesAll: '/api/transcolquadrohorario/ObterTodosOsQuadrosDeHorarios',
  transcolSchedulesLegacyAll: '/api/transcolquadrohorario/RetornarQuadrosDeHorariosDoTranscol',
  transcolSchedulesByLine: (code: string) =>
    `/api/transcolquadrohorario/ObterQuadrosDeHorariosPorCodigoLinha/${encodeURIComponent(code)}`,
  aquaviarioSchedulesAll: '/api/aquaviarioquadrohorario/ObterTodosOsQuadrosDeHorarios',
  aquaviarioSchedulesLegacyAll: '/api/aquaviarioquadrohorario/RetornarQuadrosDeHorariosDoAquaviario',
  aquaviarioEventSchedulesAll:
    '/api/aquaviarioquadrohorarioevento/RetornarQuadrosDeHorariosDoAquaviario',
  aquaviarioSchedulesByLine: (code: string) =>
    `/api/aquaviarioquadrohorario/ObterQuadrosDeHorariosPorCodigoDeLinhaPorBuscaExata?codigo_linha=${encodeURIComponent(code)}`,
  transcolItinerariesAll: '/api/transcolitinerariotranscol/ObterItinerariosDoTranscol',
  // Nota: grafia "ObterItinearios..." conforme controller publicado na raiz de api.partidas.ceturb.es.gov.br
  transcolItineraryByLine: (code: string) =>
    `/api/transcolitinerariotranscol/ObterItineariosPorLinhaPorBuscaExata?linha=${encodeURIComponent(code)}`,
  transcolItineraryByLineAndDirection: (code: string, volta: string) =>
    `/api/transcolitinerariotranscol/ObterItineariosPorLinhaEVoltaPorEstarContido?codigo_linha=${encodeURIComponent(code)}&volta=${encodeURIComponent(volta)}`,
  temporalIntegrationsAll: '/api/transcolintegracaotemporal/ObterTodasAsIntegracoesTemporais',
  sitripSchedulesAll: '/api/sitripquadrohorario/RetornarQuadrosDeHorariosDoSITRIP',
  sitripSchedulesByLine:
    '/api/sitripquadrohorario/ObterQuadrosDeHorariosPorLinhaOperacaoDiaPorBuscaExata',
  sitripFaresAll: '/api/sitripquadrotarifario/RetornarQuadrosTarifariosDoSITRIP',
  sitripFaresByService: (tipoServico: string) =>
    `/api/sitripquadrotarifario/ObterQuadrosTarifariosPorTipoDeServicoPorBuscaExata?tipo_servico=${encodeURIComponent(tipoServico)}`,
  sitripFaresByOriginDest: (origem: string, destino: string) =>
    `/api/sitripquadrotarifario/ObterQuadrosDeTarifariosPorOrigemDestinoPorBuscaExata?origem=${encodeURIComponent(origem)}&destino=${encodeURIComponent(destino)}`,
  sitripFaresBrutaAll: '/api/sitripseccaotarifariabruta/RetornarQuadrosTarifariosDoSITRIP',
} as const

export interface CeturbPartidasAuthEnv {
  /** Token JWT estático opcional para `api.partidas.ceturb.es.gov.br` */
  CETURB_PARTIDAS_JWT?: string
  /** Credenciais opcionais para login automático em `POST /api/auth/login` da `api.partidas` */
  CETURB_PARTIDAS_LOGIN?: string
  CETURB_PARTIDAS_PASSWORD?: string
  CETURB_PARTIDAS_IDENTIFICADOR?: string
}

/**
 * Endpoints de previsão em tempo real da Geocontrol (gvbus-previsao.geocontrol.com.br).
 * ATENÇÃO: estes endpoints NÃO são documentados publicamente e podem mudar ou ficar
 * indisponíveis sem aviso prévio.
 */
export const GEOCONTROL_BASE_URL =
  'https://gvbus-previsao.geocontrol.com.br/pontual-previsao/Previsao'

export const GEOCONTROL_ENDPOINTS = [
  'pesquisarPontosDeParada',
  'listarPontosDeParada',
  'listarItinerarios',
  'getItinerario',
  'obterUltimaPosicaoDoVeiculo',
] as const

export type GeocontrolEndpoint = (typeof GEOCONTROL_ENDPOINTS)[number]

export function isAllowedGeocontrolEndpoint(endpoint: string): endpoint is GeocontrolEndpoint {
  return (GEOCONTROL_ENDPOINTS as readonly string[]).includes(endpoint)
}

const LINES_CACHE_TTL_MS = 6 * 60 * 60_000 // 6 horas
const SCHEDULES_CACHE_TTL_MS = 60 * 60_000 // 1 hora
const BULK_SCHEDULES_CACHE_TTL_MS = 2 * 60 * 60_000 // 2 horas
const ITINERARY_CACHE_TTL_MS = 6 * 60 * 60_000 // 6 horas
const INTEGRATIONS_CACHE_TTL_MS = 12 * 60 * 60_000 // 12 horas
const FARES_CACHE_TTL_MS = 12 * 60 * 60_000 // 12 horas
const PARTIDAS_JWT_CACHE_TTL_MS = 45 * 60_000 // 45 minutos
const GEOCONTROL_STATIC_CACHE_TTL_MS = 6 * 60 * 60_000 // 6 horas (itinerários)
const UPSTREAM_TIMEOUT_MS = 10_000
const PRIMARY_PARTIDAS_TIMEOUT_MS = 5_500
const RETRY_DELAY_MS = 180
const MAX_BULK_FALLBACK_LINES = 12

interface CacheEntry<T> {
  data: T
  expiresAt: number
}

interface NormalizedSchedulePayload {
  schedules: Record<string, unknown>[]
  observations: Record<string, unknown>[]
  source: string
}

const ceturbMemoryCache = new Map<string, CacheEntry<unknown>>()
const ceturbStaleCache = new Map<string, unknown>()
const geocontrolStaticCache = new Map<string, CacheEntry<string>>()
let partidasTokenCache: { token: string; expiresAt: number } | null = null

export function resetCeturbCachesForTest(): void {
  ceturbMemoryCache.clear()
  ceturbStaleCache.clear()
  geocontrolStaticCache.clear()
  partidasTokenCache = null
}

function getCached<T>(key: string, nowMs: number): T | null {
  const entry = ceturbMemoryCache.get(key)
  if (!entry) return null
  if (nowMs >= entry.expiresAt) {
    ceturbMemoryCache.delete(key)
    return null
  }
  return entry.data as T
}

function getStaleCached<T>(key: string): T | null {
  return (ceturbStaleCache.get(key) as T | undefined) ?? null
}

function setCached<T>(key: string, data: T, ttlMs: number, nowMs: number): void {
  if (ceturbMemoryCache.size > 600) {
    const oldestKey = ceturbMemoryCache.keys().next().value
    if (oldestKey) ceturbMemoryCache.delete(oldestKey)
  }
  if (ceturbStaleCache.size > 600) {
    const oldestStaleKey = ceturbStaleCache.keys().next().value
    if (oldestStaleKey) ceturbStaleCache.delete(oldestStaleKey)
  }
  ceturbMemoryCache.set(key, { data, expiresAt: nowMs + ttlMs })
  ceturbStaleCache.set(key, data)
}

export interface NormalizedCeturbLineParam {
  padded: string
  shortCode: string
  pathSegment: string
  isNumeric: boolean
  numericBase: string | null
  alphaSuffix: string | null
  isAquaviario: boolean
}

export function normalizeCeturbLineParam(raw: string | null): NormalizedCeturbLineParam | null {
  const clean = (raw ?? '').trim().toUpperCase()
  if (!clean || !/^[0-9A-Z]{1,6}$/.test(clean)) return null
  const isNumeric = /^\d+$/.test(clean)
  if (isNumeric) {
    const num = Number.parseInt(clean, 10)
    const padded = String(num).padStart(4, '0')
    const shortCode = String(num)
    const isAquaviario = padded === '0401' || padded === '0402' || padded === '0403'
    return {
      padded,
      shortCode,
      pathSegment: shortCode,
      isNumeric: true,
      numericBase: shortCode,
      alphaSuffix: null,
      isAquaviario,
    }
  }
  const padded = clean.padStart(4, '0')
  const shortCode = clean.replace(/^0+(?=[1-9A-Z])/, '') || clean
  const alphaMatch = clean.match(/^0*(\d+)([A-Z]+)$/)
  const numericBase = alphaMatch ? String(Number.parseInt(alphaMatch[1], 10)) : null
  const alphaSuffix = alphaMatch ? alphaMatch[2] : null
  return {
    padded,
    shortCode,
    pathSegment: clean,
    isNumeric: false,
    numericBase,
    alphaSuffix,
    isAquaviario: false,
  }
}

/**
 * Dataset oficial de referência das conexões de Integração Temporal fora dos terminais (PIT / Cartão GV),
 * usado como base e fallback estruturado caso `api.partidas.ceturb.es.gov.br` exija JWT interno.
 * Segue exatamente o schema `IntegracaoTemporalPITGrid` do `swagger/v1/swagger.json`.
 */
export const DEFAULT_TEMPORAL_INTEGRATIONS = [
  {
    codigo: 101,
    linha1: '500',
    linha_origem: '500',
    linha_origem_completo: '500 - T. VILA VELHA / T. ITACIBÁ VIA 3ª PONTE',
    tp_origem: 'Troncal',
    linha2: '508',
    linha_destino: '508',
    linha_destino_completo: '508 - T. LARANJEIRAS / T. ITAPARICA VIA 3ª PONTE / RETA DA PENHA',
    tp_destino: 'Troncal',
    local: 'Av. Vitória / Ifes Campus Vitória (Jucutuquara) e Praça do Cauê',
    tempo_para_integracao: '01:30',
    tempo: '90 min',
    origem: 'PIT / Cartão GV',
    dt_atualizacao: '2026-01-15',
  },
  {
    codigo: 102,
    linha1: '501',
    linha_origem: '501',
    linha_origem_completo: '501 - T. JACARAÍPE / T. ITAPARICA VIA T. CARAPINA / 3ª PONTE',
    tp_origem: 'Troncal',
    linha2: '503',
    linha_destino: '503',
    linha_destino_completo: '503 - T. LARANJEIRAS / T. VILA VELHA VIA CAMBURI / AV. VITÓRIA',
    tp_destino: 'Troncal',
    local: 'Av. Fernando Ferrari (UFES) / Reta da Penha / Av. Vitória (Ifes)',
    tempo_para_integracao: '01:30',
    tempo: '90 min',
    origem: 'PIT / Cartão GV',
    dt_atualizacao: '2026-01-15',
  },
  {
    codigo: 103,
    linha1: '506',
    linha_origem: '506',
    linha_origem_completo: '506 - T. LARANJEIRAS / T. ITACIBÁ VIA MARUÍPE / E. PORTO',
    tp_origem: 'Troncal',
    linha2: '507',
    linha_destino: '507',
    linha_destino_completo: '507 - T. LARANJEIRAS / T. IBES VIA RETA DA PENHA / 3ª PONTE',
    tp_destino: 'Troncal',
    local: 'Av. Fernando Ferrari / Reta da Penha / Av. Maruípe',
    tempo_para_integracao: '01:30',
    tempo: '90 min',
    origem: 'PIT / Cartão GV',
    dt_atualizacao: '2026-01-15',
  },
  {
    codigo: 104,
    linha1: '504',
    linha_origem: '504',
    linha_origem_completo: '504 - T. JACARAÍPE / T. ITACIBÁ VIA RETA DA PENHA',
    tp_origem: 'Troncal',
    linha2: '515',
    linha_destino: '515',
    linha_destino_completo: '515 - T. LARANJEIRAS / T. CAMPO GRANDE VIA BEIRA MAR',
    tp_destino: 'Troncal',
    local: 'Av. Marechal Mascarenhas de Moraes (Beira-Mar) / Centro de Vitória / Ifes',
    tempo_para_integracao: '01:30',
    tempo: '90 min',
    origem: 'PIT / Cartão GV',
    dt_atualizacao: '2026-01-15',
  },
  {
    codigo: 105,
    linha1: '510',
    linha_origem: '510',
    linha_origem_completo: '510 - T. CARAPINA / T. ITAPARICA VIA CAMBURI / 3ª PONTE',
    tp_origem: 'Troncal',
    linha2: '520',
    linha_destino: '520',
    linha_destino_completo: '520 - T. CARAPINA / T. VILA VELHA VIA RETA DA PENHA / 3ª PONTE',
    tp_destino: 'Troncal',
    local: 'Shopping Vitória / Praça do Cauê / Praia do Canto',
    tempo_para_integracao: '01:30',
    tempo: '90 min',
    origem: 'PIT / Cartão GV',
    dt_atualizacao: '2026-01-15',
  },
  {
    codigo: 106,
    linha1: '0401',
    linha_origem: '0401',
    linha_origem_completo:
      '401 / 402 / 403 - AQUAVIÁRIO GV (PORTO DE SANTANA, RODOVIÁRIA, PRAÇA DO PAPA E PRAINHA)',
    tp_origem: 'Aquaviário',
    linha2: '500',
    linha_destino: '500',
    linha_destino_completo: '500 / 503 / 508 / 515 - LINHAS TRANSCOL (CONEXÃO CARTÃO GV)',
    tp_destino: 'Troncal',
    local:
      'Estação Praça do Papa (Enseada do Suá), Estação Prainha (Vila Velha), Estação Rodoviária (Vitória) e Estação Porto de Santana (Cariacica)',
    tempo_para_integracao: '01:30',
    tempo: '90 min',
    origem: 'Aquaviário GV / Transcol',
    dt_atualizacao: '2026-05-29',
  },
  {
    codigo: 107,
    linha1: '103',
    linha_origem: '103',
    linha_origem_completo: 'LINHAS MUNICIPAIS DE VITÓRIA INTEGRADAS AO TRANSCOL',
    tp_origem: 'Municipal / Alimentadora',
    linha2: '503',
    linha_destino: '503',
    linha_destino_completo: 'LINHAS TRONCAIS TRANSCOL (SENTIDO COMPLEMENTAR COM CARTÃO GV)',
    tp_destino: 'Troncal',
    local:
      'Corredores de Vitória (Av. Vitória, Reta da Penha, Maruípe, Beira-Mar, Camburi e Santo Antônio)',
    tempo_para_integracao: '01:30',
    tempo: '90 min',
    origem: 'Sistema Integrado GVBus',
    dt_atualizacao: '2026-01-15',
  },
]

export const DEFAULT_CETURB_FARES = {
  updatedAt: '2026-01-12',
  currency: 'BRL',
  rulesSummary: [
    'Tarifa vigente Ceturb-ES (jan/2026): R$ 5,10 de segunda a sábado e R$ 4,50 aos domingos e feriados com Cartão GV Cidadão/Pré-pago. O antigo Serviço Seletivo foi descontinuado e unificado ao Sistema Transcol.',
    'Integração física gratuita nos 10 Terminais Urbanos (Laranjeiras, Carapina, Jacaraípe, Vila Velha, Itaparica, Ibes, São Torquato, Jardim América, Itacibá e Campo Grande) sem cobrança de segunda passagem.',
    'Integração temporal e modal com Cartão GV (Integra GV / Aquaviário GV linhas 401, 402 e 403 / linhas municipais integradas de Vitória): permite até 2 integrações (3 embarques) dentro de 90 minutos pagando apenas uma tarifa.',
    'Estudante (Cartão Transcol Escolar): paga meia-passagem (R$ 2,55) em dias úteis e sábados; bloqueado aos domingos comuns (salvo portarias especiais como Enem).',
    'SITRIP (Sistema de Transporte Rodoviário Intermunicipal de Passageiros do ES): tarifado por seção quilométrica e tipo de serviço (Convencional, Executivo/Seletivo), sem integração temporal com o Cartão GV metropolitano.',
  ],
  modals: [
    {
      id: 'transcol-util',
      modal: 'Transcol & Municipais Integradas (Seg–Sáb)',
      category: 'Transcol',
      price: 5.1,
      studentPrice: 2.55,
      integrationWindowMinutes: 90,
      paymentMethods: ['Cartão GV', 'Kim+ QR Code', 'NFC Crédito/Débito'],
      notes:
        'Tarifa única com integração nos 10 terminais urbanos e integração temporal via Cartão GV (até 2 integrações em 90 min).',
    },
    {
      id: 'transcol-domingo',
      modal: 'Transcol (Domingos e Feriados)',
      category: 'Transcol',
      price: 4.5,
      studentPrice: null as number | null,
      studentNote:
        'Cartão Escolar indisponível aos domingos comuns (salvo Enem); use Cartão GV Cidadão (R$ 4,50).',
      integrationWindowMinutes: 90,
      paymentMethods: ['Cartão GV Cidadão', 'Kim+ QR Code'],
      notes:
        'Tarifa promocional reduzida aos domingos e feriados exclusiva para pagamento eletrônico com Cartão GV.',
    },
    {
      id: 'aquaviario',
      modal: 'Sistema Aquaviário GV (Linhas 401, 402, 403)',
      category: 'Aquaviário',
      price: 5.1,
      studentPrice: 2.55,
      integrationWindowMinutes: 90,
      paymentMethods: ['Cartão GV'],
      notes:
        'Mesma tarifa do Transcol (R$ 4,50 aos domingos com Cartão GV) nas estações Praça do Papa, Prainha, Rodoviária e Porto de Santana, com até 2 integrações gratuitas em 90 min.',
    },
    {
      id: 'bikegv',
      modal: 'Bike GV (Linha 0400 · Terceira Ponte)',
      category: 'Bike GV',
      price: 2.55,
      studentPrice: 2.55,
      studentNote: 'Tarifa única equivalente a 50% da tarifa do Transcol (R$ 2,55 por embarque).',
      integrationWindowMinutes: 0,
      paymentMethods: ['Cartão GV'],
      notes:
        'Transporte de ciclistas e bicicletas entre Vila Velha e Praia Santa Helena (Vitória) via Terceira Ponte.',
    },
  ],
  sitripSections: [] as Array<{
    lineCode: string
    origin: string
    destination: string
    serviceType: string
    price: number
    company?: string
  }>,
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status === 502 || status === 503 || status === 504
}

async function sleep(ms: number): Promise<void> {
  if (ms <= 0) return
  await new Promise((resolve) => setTimeout(resolve, ms))
}

async function fetchTextWithTimeoutAndRetry(
  url: string,
  init: RequestInit,
  fetcher: typeof fetch,
  options: { timeoutMs?: number; retryDelayMs?: number; maxAttempts?: number } = {},
): Promise<{
  ok: boolean
  status: number
  text: string
  contentType: string | null
  timedOut: boolean
}> {
  const timeoutMs = options.timeoutMs ?? UPSTREAM_TIMEOUT_MS
  const retryDelayMs = options.retryDelayMs ?? RETRY_DELAY_MS
  const maxAttempts = options.maxAttempts ?? 2

  let lastStatus = 502
  let lastText = ''
  let lastContentType: string | null = null
  let lastTimedOut = false

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const controller =
      typeof AbortController !== 'undefined' && timeoutMs > 0 ? new AbortController() : null
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null
    try {
      const res = await fetcher(url, {
        ...init,
        ...(controller ? { signal: controller.signal } : {}),
      })
      const text = await res.text()
      const contentType = res.headers.get('Content-Type')
      lastStatus = res.status
      lastText = text
      lastContentType = contentType
      lastTimedOut = false

      const shouldRetryEmpty = res.ok && text.trim().length === 0 && res.status !== 204
      if (
        (res.ok && !shouldRetryEmpty) ||
        (!isRetryableStatus(res.status) && !shouldRetryEmpty)
      ) {
        return { ok: res.ok, status: res.status, text, contentType, timedOut: false }
      }
      if (attempt + 1 < maxAttempts) {
        await sleep(retryDelayMs * (attempt + 1))
        continue
      }
      return { ok: res.ok, status: res.status, text, contentType, timedOut: false }
    } catch (error) {
      lastTimedOut = error instanceof Error && error.name === 'AbortError'
      lastStatus = lastTimedOut ? 504 : 502
      lastText = ''
      lastContentType = null
      if (attempt + 1 < maxAttempts) {
        await sleep(retryDelayMs * (attempt + 1))
        continue
      }
    } finally {
      if (timer !== null) clearTimeout(timer)
    }
  }

  return {
    ok: false,
    status: lastStatus,
    text: lastText,
    contentType: lastContentType,
    timedOut: lastTimedOut,
  }
}

async function fetchJsonSafe(
  url: string,
  fetcher: typeof fetch,
  headers: Record<string, string> = {},
  options: {
    timeoutMs?: number
    retryDelayMs?: number
    maxAttempts?: number
    method?: 'GET' | 'POST'
    body?: string
  } = {},
): Promise<{ ok: boolean; status: number; data: unknown }> {
  const method = options.method ?? 'GET'
  const upstream = await fetchTextWithTimeoutAndRetry(
    url,
    {
      method,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'MeuTreinoPWA-CeturbProxy/2.0',
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      ...(options.body ? { body: options.body } : {}),
    },
    fetcher,
    options,
  )
  if (!upstream.ok) {
    return { ok: false, status: upstream.status, data: null }
  }
  const trimmed = upstream.text.trim()
  if (!trimmed) {
    return { ok: false, status: 502, data: null }
  }
  try {
    const data = JSON.parse(trimmed) as unknown
    return { ok: true, status: upstream.status, data }
  } catch {
    return { ok: false, status: 502, data: null }
  }
}

async function resolvePartidasAuthHeaders(
  env: CeturbPartidasAuthEnv | undefined,
  fetcher: typeof fetch,
  nowMs: number,
  options: { timeoutMs?: number; retryDelayMs?: number },
): Promise<Record<string, string>> {
  const staticJwt = env?.CETURB_PARTIDAS_JWT?.trim()
  if (staticJwt) {
    return { Authorization: staticJwt.startsWith('Bearer ') ? staticJwt : `Bearer ${staticJwt}` }
  }
  const login = env?.CETURB_PARTIDAS_LOGIN?.trim()
  const password = env?.CETURB_PARTIDAS_PASSWORD?.trim()
  if (!login || !password) {
    return {}
  }
  if (partidasTokenCache && nowMs < partidasTokenCache.expiresAt) {
    return { Authorization: `Bearer ${partidasTokenCache.token}` }
  }
  const authRes = await fetchJsonSafe(
    `${CETURB_PARTIDAS_BASE_URL}${CETURB_PARTIDAS_ROUTES.authLogin}`,
    fetcher,
    {},
    {
      method: 'POST',
      body: JSON.stringify({
        login,
        password,
        identificador: env?.CETURB_PARTIDAS_IDENTIFICADOR?.trim() || 'meu-treino-pwa',
      }),
      timeoutMs: options.timeoutMs ?? PRIMARY_PARTIDAS_TIMEOUT_MS,
      retryDelayMs: options.retryDelayMs,
      maxAttempts: 1,
    },
  )
  if (authRes.ok && authRes.data && typeof authRes.data === 'object') {
    const obj = authRes.data as Record<string, unknown>
    const tokenCandidate =
      (typeof obj.token === 'string' && obj.token.trim()) ||
      (typeof obj.accessToken === 'string' && obj.accessToken.trim()) ||
      (typeof obj.access_token === 'string' && obj.access_token.trim()) ||
      (typeof obj.jwt === 'string' && obj.jwt.trim()) ||
      ''
    if (tokenCandidate) {
      partidasTokenCache = {
        token: tokenCandidate,
        expiresAt: nowMs + PARTIDAS_JWT_CACHE_TTL_MS,
      }
      return { Authorization: `Bearer ${tokenCandidate}` }
    }
  }
  return {}
}

function asObj(val: unknown): Record<string, unknown> | null {
  return typeof val === 'object' && val !== null && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : null
}

function extractArrayPayload(data: unknown): Record<string, unknown>[] {
  if (Array.isArray(data)) {
    return data.filter((item): item is Record<string, unknown> => asObj(item) !== null)
  }
  const rec = asObj(data)
  if (!rec) return []
  for (const key of ['dados', 'data', 'items', 'resultados', 'quadros', 'horarios', 'itinerarios']) {
    if (Array.isArray(rec[key])) {
      return (rec[key] as unknown[]).filter(
        (item): item is Record<string, unknown> => asObj(item) !== null,
      )
    }
  }
  const resultObj = asObj(rec.result)
  if (resultObj && Array.isArray(resultObj.records)) {
    return (resultObj.records as unknown[]).filter(
      (item): item is Record<string, unknown> => asObj(item) !== null,
    )
  }
  return []
}

function pickStr(rec: Record<string, unknown>, keys: string[]): string {
  const lowerWanted = new Set(keys.map((k) => k.toLowerCase()))
  for (const [k, v] of Object.entries(rec)) {
    if (lowerWanted.has(k.toLowerCase()) && (typeof v === 'string' || typeof v === 'number')) {
      const s = String(v).trim()
      if (s) return s
    }
  }
  return ''
}

function pickNum(rec: Record<string, unknown>, keys: string[]): number | undefined {
  const s = pickStr(rec, keys).replace(',', '.')
  if (!s) return undefined
  const n = Number(s)
  return Number.isFinite(n) ? n : undefined
}

function inferTpHorarioFromText(rawTp: number | undefined, rawDesc: string): number {
  if (rawTp !== undefined && Number.isInteger(rawTp) && rawTp > 0) return rawTp
  const norm = rawDesc
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
  if (norm.includes('ATIPIC')) return 4
  if (norm.includes('SABADO')) return 2
  if (norm.includes('DOMINGO')) return 3
  if (norm.includes('FERIADO')) return 11
  if (norm.includes('UTEIS') || norm.includes('UTIL') || norm.includes('SEGUNDA')) return 1
  return 1
}

function normalizeTimeHHMM(raw: string): string | null {
  const trimmed = raw.trim()
  const match = trimmed.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/)
  if (!match) return null
  const hh = Number.parseInt(match[1], 10)
  const mm = Number.parseInt(match[2], 10)
  if (hh < 0 || hh > 29 || mm < 0 || mm > 59) return null
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
}

/**
 * Converte linhas de horário vindas da `api.partidas` (Transcol ou Aquaviário) ou `api.onibus`
 * para o contrato canônico consumido por `ceturbService.ts` (`CeturbScheduleRaw` + `CeturbObservationRaw`).
 */
export function normalizeUpstreamScheduleRecords(
  items: Record<string, unknown>[],
  fallbackLinePadded?: string,
): { schedules: Record<string, unknown>[]; observations: Record<string, unknown>[] } {
  const schedules: Record<string, unknown>[] = []
  const obsByCode = new Map<string, string>()

  for (const item of items) {
    const rawLine =
      pickStr(item, [
        'Linha',
        'codigo_linha',
        'codigoLinha',
        'cd_linha',
        'nr_linha',
        'numero_linha',
      ]) ||
      fallbackLinePadded ||
      ''
    const normLine = normalizeCeturbLineParam(rawLine)
    const linePadded = normLine?.padded ?? (fallbackLinePadded || rawLine)

    const rawTime = pickStr(item, [
      'Hora_Saida',
      'hora_saida',
      'horaSaida',
      'horario_saida',
      'horario_partida',
      'hora_partida',
      'horario',
      'partida',
      'hr_saida',
    ])
    const time = normalizeTimeHHMM(rawTime)
    if (!time) continue

    const descHora =
      pickStr(item, [
        'Descricao_Hora',
        'descricao_hora',
        'descricaoHora',
        'tipo_dia',
        'dia_operacao',
        'ds_tipo_dia',
        'operacao_dia',
        'dia_semana',
      ]) || 'DIAS ÚTEIS'
    const tpHorario = inferTpHorarioFromText(
      pickNum(item, ['TP_Horario', 'tp_horario', 'tpHorario', 'cd_tipo_horario', 'tipo_horario']),
      descHora,
    )

    const descTerminal =
      pickStr(item, [
        'Desc_Terminal',
        'desc_terminal',
        'descTerminal',
        'terminal',
        'nome_terminal',
        'ponto_partida',
        'estacao_origem',
        'origem',
        'sentido_terminal',
      ]) || 'TERMINAL'
    const terminalSeq =
      pickNum(item, ['Terminal_Seq', 'terminal_seq', 'terminalSeq', 'seq_terminal', 'sequencia_terminal']) ?? 1
    const descLinha = pickStr(item, [
      'Descricao_Linha',
      'descricao_linha',
      'descricaoLinha',
      'nome_linha',
      'ds_linha',
      'linha_descricao',
    ])
    const dtInicio = pickStr(item, [
      'Dt_Inicio',
      'dt_inicio',
      'dtInicio',
      'data_inicio',
      'dt_vigencia',
      'vigencia',
      'dt_atualizacao',
    ])
    const noteCode = pickStr(item, [
      'Tipo_Orientacao',
      'tipo_orientacao',
      'tipoOrientacao',
      'orientacao',
      'cod_observacao',
      'sigla_obs',
    ])
    const noteDesc = pickStr(item, [
      'Descricao_Orientacao',
      'descricao_orientacao',
      'descricaoOrientacao',
      'observacao',
      'ds_orientacao',
      'texto_observacao',
    ])
    if (noteCode && noteDesc && !obsByCode.has(noteCode)) {
      obsByCode.set(noteCode, noteDesc)
    }

    schedules.push({
      Linha: linePadded,
      Hora_Saida: time,
      TP_Horario: tpHorario,
      Descricao_Hora: descHora,
      Desc_Terminal: descTerminal,
      Terminal_Seq: terminalSeq,
      Descricao_Linha: descLinha,
      Dt_Inicio: dtInicio,
      Tipo_Orientacao: noteCode || ' ',
    })
  }

  const observations = [...obsByCode.entries()].map(([code, desc]) => ({
    Tipo_Orientacao: code,
    Descricao_Orientacao: desc,
  }))

  return { schedules, observations }
}

/**
 * Converte registros de itinerário vindos da `api.partidas` ou `api.onibus` para `CeturbItineraryRaw`.
 */
export function normalizeUpstreamItineraryRecords(
  items: Record<string, unknown>[],
  fallbackLinePadded: string,
): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = []
  for (let idx = 0; idx < items.length; idx++) {
    const item = items[idx]
    const via = pickStr(item, [
      'Desc_Via',
      'desc_via',
      'descVia',
      'logradouro',
      'nome_logradouro',
      'via',
      'rua',
      'ds_via',
    ])
    if (!via) continue
    const rawLine =
      pickStr(item, ['Linha', 'codigo_linha', 'codigoLinha', 'linha', 'cd_linha']) ||
      fallbackLinePadded
    const normLine = normalizeCeturbLineParam(rawLine)
    const descLinha = pickStr(item, [
      'Descricao_Linha',
      'descricao_linha',
      'descricaoLinha',
      'nome_linha',
      'ds_linha',
    ])
    const rawSentido = pickStr(item, ['Sentido', 'sentido', 'volta', 'direcao', 'fl_sentido']).toUpperCase()
    const sentido =
      rawSentido === 'V' || rawSentido === 'VOLTA' || rawSentido === '2' || rawSentido === 'S' || rawSentido === 'TRUE'
        ? 'V'
        : 'I'
    const seq = pickNum(item, ['Sequencia', 'sequencia', 'ordem', 'nr_sequencia', 'seq']) ?? idx + 1

    out.push({
      Linha: normLine?.padded ?? fallbackLinePadded,
      Descricao_Linha: descLinha,
      Desc_Via: via,
      Sentido: sentido,
      Sequencia: seq,
    })
  }
  return out
}

export function normalizeUpstreamLineRecords(
  items: Record<string, unknown>[],
): Array<{ Linha: string; Descricao: string }> {
  const byPadded = new Map<string, { Linha: string; Descricao: string }>()
  for (const item of items) {
    const rawCode = pickStr(item, ['Linha', 'codigo_linha', 'codigoLinha', 'linha', 'cd_linha', 'codigo'])
    const rawDesc = pickStr(item, [
      'Descricao',
      'Descricao_Linha',
      'descricao_linha',
      'descricaoLinha',
      'Rotulo',
      'rotulo',
      'nome_linha',
      'descricao',
    ])
    const norm = normalizeCeturbLineParam(rawCode)
    if (!norm || !rawDesc) continue
    if (!byPadded.has(norm.padded)) {
      byPadded.set(norm.padded, {
        Linha: norm.padded,
        Descricao: rawDesc.replace(/\s+/g, ' ').trim(),
      })
    }
  }
  return [...byPadded.values()]
}

export function normalizeSitripFareRecords(items: Record<string, unknown>[]): Array<{
  lineCode: string
  origin: string
  destination: string
  serviceType: string
  price: number
  company?: string
}> {
  const out: Array<{
    lineCode: string
    origin: string
    destination: string
    serviceType: string
    price: number
    company?: string
  }> = []
  for (const item of items) {
    const origin = pickStr(item, ['origem', 'secao_origem', 'municipio_origem', 'local_origem', 'ds_origem'])
    const destination = pickStr(item, [
      'destino',
      'secao_destino',
      'municipio_destino',
      'local_destino',
      'ds_destino',
    ])
    const price = pickNum(item, ['valor', 'tarifa', 'valor_tarifa', 'preco', 'vl_tarifa'])
    if (!origin || !destination || price === undefined || price <= 0) continue
    const lineCode = pickStr(item, ['linha', 'codigo_linha', 'nr_linha', 'cd_linha']) || 'SITRIP'
    const serviceType =
      pickStr(item, ['tipo_servico', 'tipoServico', 'servico', 'categoria', 'modalidade']) ||
      'Convencional'
    const company = pickStr(item, ['empresa', 'operadora', 'nm_empresa'])
    out.push({
      lineCode,
      origin,
      destination,
      serviceType,
      price: Math.round(price * 100) / 100,
      ...(company ? { company } : {}),
    })
  }
  return out
}

export function convertCkanIntegrationsToPitGrid(
  records: Record<string, unknown>[],
  maxPairs = 250,
): Record<string, unknown>[] {
  const grouped = new Map<
    string,
    { l1: string; l2: string; streets: Set<string>; directions: Set<string> }
  >()
  for (const rec of records) {
    const l1 = pickStr(rec, ['Linha Municipal', 'linha_municipal', 'linha1', 'linha_origem'])
    const l2 = pickStr(rec, ['Linha Transcol', 'linha_transcol', 'linha2', 'linha_destino'])
    const street = pickStr(rec, ['Logradouro', 'logradouro', 'local'])
    const dir = pickStr(rec, ['Sentido', 'sentido'])
    if (!l1 || !l2) continue
    const key = `${l1.toUpperCase()}->${l2.toUpperCase()}`
    let entry = grouped.get(key)
    if (!entry) {
      if (grouped.size >= maxPairs) continue
      entry = { l1: l1.toUpperCase(), l2: l2.toUpperCase(), streets: new Set(), directions: new Set() }
      grouped.set(key, entry)
    }
    if (street && entry.streets.size < 5) entry.streets.add(street)
    if (dir) entry.directions.add(dir)
  }

  let seq = 1000
  const converted: Record<string, unknown>[] = []
  for (const entry of grouped.values()) {
    seq += 1
    const streetsList = [...entry.streets]
    const dirsText = entry.directions.size > 0 ? ` (${[...entry.directions].join('/')})` : ''
    converted.push({
      codigo: seq,
      linha1: entry.l1,
      linha_origem: entry.l1,
      linha_origem_completo: `Linha ${entry.l1} (Municipal / Alimentadora Integrada)`,
      tp_origem: 'Municipal / Alimentadora',
      linha2: entry.l2,
      linha_destino: entry.l2,
      linha_destino_completo: `Linha ${entry.l2} (Sistema Transcol)`,
      tp_destino: 'Troncal Transcol',
      local:
        streetsList.length > 0
          ? `${streetsList.join(' · ')}${dirsText}`
          : 'Corredor integrado Cartão GV',
      tempo_para_integracao: '01:30',
      tempo: '90 min',
      origem: 'Portal de Dados Abertos ES / Ceturb-ES',
      dt_atualizacao: '2026-12-01',
    })
  }
  return converted
}

async function fetchSchedulesFromPartidasForLine(
  norm: NormalizedCeturbLineParam,
  authHeaders: Record<string, string>,
  fetcher: typeof fetch,
  fetchOpts: { timeoutMs?: number; retryDelayMs?: number },
): Promise<NormalizedSchedulePayload | null> {
  const partidasOpts = {
    timeoutMs: fetchOpts.timeoutMs ?? PRIMARY_PARTIDAS_TIMEOUT_MS,
    retryDelayMs: fetchOpts.retryDelayMs,
    maxAttempts: 1,
  }

  const candidateUrls = norm.isAquaviario
    ? [
        `${CETURB_PARTIDAS_BASE_URL}${CETURB_PARTIDAS_ROUTES.aquaviarioSchedulesByLine(norm.shortCode)}`,
        `${CETURB_PARTIDAS_BASE_URL}${CETURB_PARTIDAS_ROUTES.aquaviarioSchedulesByLine(norm.padded)}`,
      ]
    : [
        `${CETURB_PARTIDAS_BASE_URL}${CETURB_PARTIDAS_ROUTES.transcolSchedulesByLine(norm.shortCode)}`,
        ...(norm.padded !== norm.shortCode
          ? [`${CETURB_PARTIDAS_BASE_URL}${CETURB_PARTIDAS_ROUTES.transcolSchedulesByLine(norm.padded)}`]
          : []),
      ]

  for (const candidateUrl of candidateUrls) {
    const res = await fetchJsonSafe(candidateUrl, fetcher, authHeaders, partidasOpts)
    if (!res.ok) {
      // Se 401/403/5xx, aborta tentativas adicionais no mesmo host e cai para fallback
      if (res.status === 401 || res.status === 403 || res.status >= 500) break
      continue
    }
    const items = extractArrayPayload(res.data)
    if (items.length === 0) continue
    const normalized = normalizeUpstreamScheduleRecords(items, norm.padded)
    if (normalized.schedules.length > 0) {
      return {
        schedules: normalized.schedules,
        observations: normalized.observations,
        source: norm.isAquaviario ? 'ceturb-partidas-aquaviario' : 'ceturb-partidas-api',
      }
    }
  }
  return null
}

async function fetchSchedulesFromOnibusFallback(
  norm: NormalizedCeturbLineParam,
  fetcher: typeof fetch,
  fetchOpts: { timeoutMs?: number; retryDelayMs?: number },
): Promise<{ ok: boolean; payload: NormalizedSchedulePayload | null }> {
  // api.onibus valida `id` e `?Linha=` estritamente como int32 (`^-?(?:0|[1-9]\d*)$`).
  // Para linhas alfanuméricas como `073N` / `073S` / `010B`, consultamos a linha-base numérica (`73`, `10`)
  // e filtramos pela letra de orientação (`Tipo_Orientacao === 'N' | 'S' | 'B'`) quando presente.
  const targetIntSegment = norm.isNumeric ? norm.pathSegment : norm.numericBase
  if (!targetIntSegment) {
    return { ok: false, payload: null }
  }

  const schedUrl = `${CETURB_ONIBUS_BASE_URL}/api/BuscaHorarios/${encodeURIComponent(targetIntSegment)}`
  const obseUrl = `${CETURB_ONIBUS_BASE_URL}/api/BuscaHorarioObse/${encodeURIComponent(targetIntSegment)}`

  const [schedRes, obseRes] = await Promise.all([
    fetchJsonSafe(schedUrl, fetcher, {}, fetchOpts),
    fetchJsonSafe(obseUrl, fetcher, {}, fetchOpts),
  ])

  let rawSchedules = Array.isArray(schedRes.data)
    ? (schedRes.data as Record<string, unknown>[])
    : []

  if (rawSchedules.length === 0 && norm.isNumeric) {
    const altRes = await fetchJsonSafe(
      `${CETURB_ONIBUS_BASE_URL}/api/BuscaHorarios?Linha=${encodeURIComponent(targetIntSegment)}`,
      fetcher,
      {},
      fetchOpts,
    )
    if (Array.isArray(altRes.data) && altRes.data.length > 0) {
      rawSchedules = altRes.data as Record<string, unknown>[]
    }
  }

  if (!schedRes.ok && rawSchedules.length === 0) {
    return { ok: false, payload: null }
  }

  let rawObservations = Array.isArray(obseRes.data)
    ? (obseRes.data as Record<string, unknown>[])
    : []

  if (norm.alphaSuffix && rawSchedules.length > 0) {
    const suffix = norm.alphaSuffix.toUpperCase()
    const matchingSuffixRows = rawSchedules.filter(
      (row) => String(row?.Tipo_Orientacao ?? '').trim().toUpperCase() === suffix,
    )
    if (matchingSuffixRows.length > 0) {
      rawSchedules = matchingSuffixRows.map((row) => ({
        ...row,
        Linha: norm.padded,
      }))
      const matchingObs = rawObservations.filter(
        (ob) => String(ob?.Tipo_Orientacao ?? '').trim().toUpperCase() === suffix,
      )
      if (matchingObs.length > 0) {
        rawObservations = matchingObs
      }
    }
  }

  return {
    ok: true,
    payload: {
      schedules: rawSchedules,
      observations: rawObservations,
      source: 'ceturb-onibus-fallback',
    },
  }
}

async function fetchBulkSchedulesFromPartidas(
  authHeaders: Record<string, string>,
  fetcher: typeof fetch,
  nowMs: number,
  fetchOpts: { timeoutMs?: number; retryDelayMs?: number },
): Promise<Record<string, NormalizedSchedulePayload> | null> {
  const cachedBulk = getCached<Record<string, NormalizedSchedulePayload>>('sched:bulk:all', nowMs)
  if (cachedBulk) return cachedBulk

  const partidasOpts = {
    timeoutMs: fetchOpts.timeoutMs ?? UPSTREAM_TIMEOUT_MS,
    retryDelayMs: fetchOpts.retryDelayMs,
    maxAttempts: 1,
  }

  const [transcolAll, aquaAll] = await Promise.all([
    fetchJsonSafe(
      `${CETURB_PARTIDAS_BASE_URL}${CETURB_PARTIDAS_ROUTES.transcolSchedulesAll}`,
      fetcher,
      authHeaders,
      partidasOpts,
    ),
    fetchJsonSafe(
      `${CETURB_PARTIDAS_BASE_URL}${CETURB_PARTIDAS_ROUTES.aquaviarioSchedulesAll}`,
      fetcher,
      authHeaders,
      partidasOpts,
    ),
  ])

  let transcolItems = transcolAll.ok ? extractArrayPayload(transcolAll.data) : []
  if (transcolItems.length === 0 && transcolAll.status !== 401 && transcolAll.status !== 403) {
    const legacyTranscol = await fetchJsonSafe(
      `${CETURB_PARTIDAS_BASE_URL}${CETURB_PARTIDAS_ROUTES.transcolSchedulesLegacyAll}`,
      fetcher,
      authHeaders,
      partidasOpts,
    )
    if (legacyTranscol.ok) transcolItems = extractArrayPayload(legacyTranscol.data)
  }

  let aquaItems = aquaAll.ok ? extractArrayPayload(aquaAll.data) : []
  if (aquaItems.length === 0 && aquaAll.status !== 401 && aquaAll.status !== 403) {
    const legacyAqua = await fetchJsonSafe(
      `${CETURB_PARTIDAS_BASE_URL}${CETURB_PARTIDAS_ROUTES.aquaviarioSchedulesLegacyAll}`,
      fetcher,
      authHeaders,
      partidasOpts,
    )
    if (legacyAqua.ok) aquaItems = extractArrayPayload(legacyAqua.data)
  }

  const allItems = [...transcolItems, ...aquaItems]
  if (allItems.length === 0) return null

  const groupedRaw = new Map<string, Record<string, unknown>[]>()
  for (const item of allItems) {
    const rawLine = pickStr(item, [
      'Linha',
      'codigo_linha',
      'codigoLinha',
      'cd_linha',
      'nr_linha',
      'numero_linha',
    ])
    const norm = normalizeCeturbLineParam(rawLine)
    if (!norm) continue
    let bucket = groupedRaw.get(norm.padded)
    if (!bucket) {
      bucket = []
      groupedRaw.set(norm.padded, bucket)
    }
    bucket.push(item)
  }

  if (groupedRaw.size === 0) return null

  const byLine: Record<string, NormalizedSchedulePayload> = {}
  for (const [padded, rows] of groupedRaw.entries()) {
    const normalized = normalizeUpstreamScheduleRecords(rows, padded)
    if (normalized.schedules.length > 0) {
      const entry: NormalizedSchedulePayload = {
        schedules: normalized.schedules,
        observations: normalized.observations,
        source: 'ceturb-partidas-bulk',
      }
      byLine[padded] = entry
      setCached(`sched:${padded}`, entry, SCHEDULES_CACHE_TTL_MS, nowMs)
    }
  }

  if (Object.keys(byLine).length === 0) return null
  setCached('sched:bulk:all', byLine, BULK_SCHEDULES_CACHE_TTL_MS, nowMs)
  return byLine
}

export async function handleCeturbProxyRequest(
  url: URL,
  request: Request,
  corsHeaders: Record<string, string>,
  deps: {
    fetcher?: typeof fetch
    nowMs?: number
    timeoutMs?: number
    retryDelayMs?: number
    env?: CeturbPartidasAuthEnv
  } = {},
): Promise<Response> {
  const fetcher = deps.fetcher ?? fetch
  const nowMs = deps.nowMs ?? Date.now()
  const fetchOpts = { timeoutMs: deps.timeoutMs, retryDelayMs: deps.retryDelayMs }

  if (request.method !== 'GET') {
    return new Response(
      JSON.stringify({ error: 'error: método não permitido nas rotas /ceturb/* (use GET).' }),
      {
        status: 405,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          ...corsHeaders,
        },
      },
    )
  }

  const respond = (status: number, body: unknown, maxAgeSec = 3600): Response => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders,
    }
    if (status === 200 && maxAgeSec > 0) {
      headers['Cache-Control'] = `public, max-age=${maxAgeSec}, s-maxage=${maxAgeSec}`
    } else {
      headers['Cache-Control'] = 'no-store'
    }
    return new Response(JSON.stringify(body), { status, headers })
  }

  // 1. GET /ceturb/lines
  if (url.pathname === '/ceturb/lines') {
    const tipo = (url.searchParams.get('tipo') ?? 'T').trim().toUpperCase() === 'S' ? 'S' : 'T'
    const cacheKey = `lines:${tipo}`
    const cached = getCached<unknown[]>(cacheKey, nowMs)
    if (cached) {
      return respond(200, { lines: cached, cached: true, source: 'ceturb-api' }, 3600)
    }

    const hasPartidasAuth = Boolean(
      deps.env?.CETURB_PARTIDAS_JWT?.trim() ||
        (deps.env?.CETURB_PARTIDAS_LOGIN?.trim() && deps.env?.CETURB_PARTIDAS_PASSWORD?.trim()),
    )

    // Se houver autenticação configurada na api.partidas, prioriza extrair linhas da api.partidas
    if (hasPartidasAuth && tipo === 'T') {
      const authHeaders = await resolvePartidasAuthHeaders(deps.env, fetcher, nowMs, fetchOpts)
      const partidasItin = await fetchJsonSafe(
        `${CETURB_PARTIDAS_BASE_URL}${CETURB_PARTIDAS_ROUTES.transcolItinerariesAll}`,
        fetcher,
        authHeaders,
        { ...fetchOpts, timeoutMs: fetchOpts.timeoutMs ?? PRIMARY_PARTIDAS_TIMEOUT_MS, maxAttempts: 1 },
      )
      const normalizedPartidasLines = partidasItin.ok
        ? normalizeUpstreamLineRecords(extractArrayPayload(partidasItin.data))
        : []
      if (normalizedPartidasLines.length > 0) {
        setCached(cacheKey, normalizedPartidasLines, LINES_CACHE_TTL_MS, nowMs)
        return respond(
          200,
          { lines: normalizedPartidasLines, cached: false, source: 'ceturb-partidas-api' },
          3600,
        )
      }
    }

    // Consulta catálogo completo ConsultaLinha (Transcol + Aquaviário + Bike GV + Municipais Integradas)
    const upstream = await fetchJsonSafe(
      `${CETURB_ONIBUS_BASE_URL}/api/ConsultaLinha?Tipo_Linha=${encodeURIComponent(tipo)}`,
      fetcher,
      {},
      fetchOpts,
    )
    if (upstream.ok && Array.isArray(upstream.data) && (upstream.data.length > 0 || tipo === 'S')) {
      setCached(cacheKey, upstream.data, LINES_CACHE_TTL_MS, nowMs)
      return respond(200, { lines: upstream.data, cached: false, source: 'ceturb-onibus-api' }, 3600)
    }

    // Fallback para cache stale em memória antes de tentar CKAN
    const stale = getStaleCached<unknown[]>(cacheKey)
    if (stale && stale.length > 0) {
      return respond(
        200,
        { lines: stale, cached: true, stale: true, source: 'ceturb-api-stale' },
        300,
      )
    }

    // Fallback complementar oficial no Portal de Dados Abertos ES (CKAN: rotulos-das-linhas)
    if (tipo === 'T') {
      const ckanRes = await fetchJsonSafe(
        `${DADOS_ES_CKAN_BASE_URL}/datastore_search?resource_id=${CKAN_ROTULOS_LINHAS_RESOURCE_ID}&limit=500`,
        fetcher,
        {},
        { ...fetchOpts, maxAttempts: 1 },
      )
      const ckanLines = ckanRes.ok
        ? normalizeUpstreamLineRecords(extractArrayPayload(ckanRes.data))
        : []
      if (ckanLines.length > 0) {
        setCached(cacheKey, ckanLines, LINES_CACHE_TTL_MS, nowMs)
        return respond(
          200,
          { lines: ckanLines, cached: false, source: 'dados-es-ckan' },
          1800,
        )
      }
    }

    return respond(
      503,
      {
        error: 'error: falha temporária ao consultar linhas nas APIs da Ceturb-ES.',
        code: 'CETURB_LINES_UNAVAILABLE',
        retryable: true,
      },
      0,
    )
  }

  // 2. GET /ceturb/schedules/bulk (ou /ceturb/schedules?bulk=1)
  if (
    url.pathname === '/ceturb/schedules/bulk' ||
    (url.pathname === '/ceturb/schedules' && url.searchParams.get('bulk') === '1')
  ) {
    const requestedLinesRaw = (url.searchParams.get('lines') ?? '')
      .split(',')
      .map((s) => normalizeCeturbLineParam(s))
      .filter((item): item is NormalizedCeturbLineParam => item !== null)
      .slice(0, MAX_BULK_FALLBACK_LINES)

    const authHeaders = await resolvePartidasAuthHeaders(deps.env, fetcher, nowMs, fetchOpts)
    const bulkMap = await fetchBulkSchedulesFromPartidas(authHeaders, fetcher, nowMs, fetchOpts)

    if (bulkMap) {
      const filteredMap =
        requestedLinesRaw.length > 0
          ? Object.fromEntries(
              requestedLinesRaw
                .map((norm) => [norm.padded, bulkMap[norm.padded]] as const)
                .filter(([, val]) => Boolean(val)),
            )
          : bulkMap
      return respond(
        200,
        {
          schedulesByLine: filteredMap,
          lineCount: Object.keys(filteredMap).length,
          source: 'ceturb-partidas-bulk',
          cached: false,
        },
        1800,
      )
    }

    // Fallback automático para api.onibus quando `lines` específicas são pedidas (ex.: favoritos + Aquaviário)
    const fallbackTargets =
      requestedLinesRaw.length > 0
        ? requestedLinesRaw
        : url.searchParams.get('modal') === 'aquaviario'
          ? (['0401', '0402', '0403']
              .map((c) => normalizeCeturbLineParam(c))
              .filter(Boolean) as NormalizedCeturbLineParam[])
          : []

    if (fallbackTargets.length > 0) {
      const schedulesByLine: Record<string, NormalizedSchedulePayload> = {}
      await Promise.all(
        fallbackTargets.map(async (norm) => {
          const cacheKey = `sched:${norm.padded}`
          const memCached = getCached<NormalizedSchedulePayload>(cacheKey, nowMs)
          if (memCached) {
            schedulesByLine[norm.padded] = memCached
            return
          }
          const fb = await fetchSchedulesFromOnibusFallback(norm, fetcher, fetchOpts)
          if (fb.ok && fb.payload && fb.payload.schedules.length > 0) {
            setCached(cacheKey, fb.payload, SCHEDULES_CACHE_TTL_MS, nowMs)
            schedulesByLine[norm.padded] = fb.payload
          } else {
            const stale = getStaleCached<NormalizedSchedulePayload>(cacheKey)
            if (stale) schedulesByLine[norm.padded] = stale
          }
        }),
      )

      if (Object.keys(schedulesByLine).length > 0) {
        return respond(
          200,
          {
            schedulesByLine,
            lineCount: Object.keys(schedulesByLine).length,
            source: 'ceturb-onibus-fallback',
            cached: false,
          },
          1800,
        )
      }
    }

    const staleBulk = getStaleCached<Record<string, NormalizedSchedulePayload>>('sched:bulk:all')
    if (staleBulk) {
      return respond(
        200,
        {
          schedulesByLine: staleBulk,
          lineCount: Object.keys(staleBulk).length,
          source: 'ceturb-partidas-bulk-stale',
          cached: true,
          stale: true,
        },
        300,
      )
    }

    return respond(
      503,
      {
        error:
          'error: sincronização em lote indisponível no momento (informe ?lines=0500,0501 para fallback seletivo).',
        code: 'CETURB_BULK_SCHEDULES_UNAVAILABLE',
        retryable: true,
      },
      0,
    )
  }

  // 3. GET /ceturb/schedules?line=501
  if (url.pathname === '/ceturb/schedules') {
    const norm = normalizeCeturbLineParam(url.searchParams.get('line'))
    if (!norm) {
      return respond(400, { error: 'error: parâmetro "line" inválido ou ausente.' }, 0)
    }

    const cacheKey = `sched:${norm.padded}`
    const cached = getCached<NormalizedSchedulePayload>(cacheKey, nowMs)
    if (cached) {
      return respond(
        200,
        {
          line: norm.padded,
          schedules: cached.schedules,
          observations: cached.observations,
          source: cached.source ?? 'ceturb-cache',
          cached: true,
        },
        1800,
      )
    }

    // Verifica se o índice bulk da api.partidas já está aquecido em memória
    const cachedBulk = getCached<Record<string, NormalizedSchedulePayload>>('sched:bulk:all', nowMs)
    if (cachedBulk?.[norm.padded]) {
      const fromBulk = cachedBulk[norm.padded]
      setCached(cacheKey, fromBulk, SCHEDULES_CACHE_TTL_MS, nowMs)
      return respond(
        200,
        {
          line: norm.padded,
          schedules: fromBulk.schedules,
          observations: fromBulk.observations,
          source: 'ceturb-partidas-bulk',
          cached: true,
        },
        1800,
      )
    }

    // 3a. Prioriza api.partidas.ceturb.es.gov.br (Transcol / Aquaviário)
    const authHeaders = await resolvePartidasAuthHeaders(deps.env, fetcher, nowMs, fetchOpts)
    const partidasPayload = await fetchSchedulesFromPartidasForLine(
      norm,
      authHeaders,
      fetcher,
      fetchOpts,
    )
    if (partidasPayload && partidasPayload.schedules.length > 0) {
      setCached(cacheKey, partidasPayload, SCHEDULES_CACHE_TTL_MS, nowMs)
      return respond(
        200,
        {
          line: norm.padded,
          schedules: partidasPayload.schedules,
          observations: partidasPayload.observations,
          source: partidasPayload.source,
          cached: false,
        },
        1800,
      )
    }

    // 3b. Fallback automático para api.onibus.ceturb.es.gov.br
    const onibusFallback = await fetchSchedulesFromOnibusFallback(norm, fetcher, fetchOpts)
    if (onibusFallback.ok && onibusFallback.payload) {
      // Se veio vazio mas existe cache stale válido anterior, preserva o cache stale!
      if (onibusFallback.payload.schedules.length === 0) {
        const stale = getStaleCached<NormalizedSchedulePayload>(cacheKey)
        if (stale && stale.schedules.length > 0) {
          return respond(
            200,
            {
              line: norm.padded,
              schedules: stale.schedules,
              observations: stale.observations,
              source: stale.source ?? 'ceturb-stale',
              cached: true,
              stale: true,
            },
            300,
          )
        }
      }

      if (onibusFallback.payload.schedules.length > 0) {
        setCached(cacheKey, onibusFallback.payload, SCHEDULES_CACHE_TTL_MS, nowMs)
      }
      return respond(
        200,
        {
          line: norm.padded,
          schedules: onibusFallback.payload.schedules,
          observations: onibusFallback.payload.observations,
          source: onibusFallback.payload.source,
          cached: false,
        },
        onibusFallback.payload.schedules.length > 0 ? 1800 : 60,
      )
    }

    // 3c. Tratamento gracioso de 5xx / 503 com stale-if-error
    const stale = getStaleCached<NormalizedSchedulePayload>(cacheKey)
    if (stale) {
      return respond(
        200,
        {
          line: norm.padded,
          schedules: stale.schedules,
          observations: stale.observations,
          source: stale.source ?? 'ceturb-stale',
          cached: true,
          stale: true,
        },
        300,
      )
    }

    return respond(
      503,
      {
        error: `error: falha temporária ao consultar horários da linha ${norm.padded} na Ceturb-ES.`,
        code: 'CETURB_SCHEDULES_UNAVAILABLE',
        line: norm.padded,
        retryable: true,
      },
      0,
    )
  }

  // 4. GET /ceturb/aquaviario
  if (url.pathname === '/ceturb/aquaviario') {
    type AquaviarioCachePayload = {
      schedulesByLine: Record<string, NormalizedSchedulePayload>
      events: Record<string, unknown>[]
      source: string
    }
    const cacheKey = 'aquaviario:all'
    const cached = getCached<AquaviarioCachePayload>(cacheKey, nowMs)
    if (cached) {
      return respond(200, { ...cached, cached: true }, 1800)
    }

    const authHeaders = await resolvePartidasAuthHeaders(deps.env, fetcher, nowMs, fetchOpts)
    const partidasOpts = {
      timeoutMs: fetchOpts.timeoutMs ?? PRIMARY_PARTIDAS_TIMEOUT_MS,
      retryDelayMs: fetchOpts.retryDelayMs,
      maxAttempts: 1,
    }
    const [aquaMain, aquaEvents] = await Promise.all([
      fetchJsonSafe(
        `${CETURB_PARTIDAS_BASE_URL}${CETURB_PARTIDAS_ROUTES.aquaviarioSchedulesAll}`,
        fetcher,
        authHeaders,
        partidasOpts,
      ),
      fetchJsonSafe(
        `${CETURB_PARTIDAS_BASE_URL}${CETURB_PARTIDAS_ROUTES.aquaviarioEventSchedulesAll}`,
        fetcher,
        authHeaders,
        partidasOpts,
      ),
    ])

    let aquaItems = aquaMain.ok ? extractArrayPayload(aquaMain.data) : []
    if (aquaItems.length === 0 && aquaMain.status !== 401 && aquaMain.status !== 403) {
      const legacyAqua = await fetchJsonSafe(
        `${CETURB_PARTIDAS_BASE_URL}${CETURB_PARTIDAS_ROUTES.aquaviarioSchedulesLegacyAll}`,
        fetcher,
        authHeaders,
        partidasOpts,
      )
      if (legacyAqua.ok) aquaItems = extractArrayPayload(legacyAqua.data)
    }

    const schedulesByLine: Record<string, NormalizedSchedulePayload> = {}
    if (aquaItems.length > 0) {
      const byPadded = new Map<string, Record<string, unknown>[]>()
      for (const item of aquaItems) {
        const rawCode = pickStr(item, ['Linha', 'codigo_linha', 'codigoLinha', 'cd_linha']) || '0401'
        const norm = normalizeCeturbLineParam(rawCode)
        if (!norm) continue
        const bucket = byPadded.get(norm.padded) ?? []
        bucket.push(item)
        byPadded.set(norm.padded, bucket)
      }
      for (const [padded, rows] of byPadded.entries()) {
        const normalized = normalizeUpstreamScheduleRecords(rows, padded)
        if (normalized.schedules.length > 0) {
          schedulesByLine[padded] = {
            schedules: normalized.schedules,
            observations: normalized.observations,
            source: 'ceturb-partidas-aquaviario',
          }
        }
      }
    }

    let source = 'ceturb-partidas-aquaviario'
    if (Object.keys(schedulesByLine).length === 0) {
      source = 'ceturb-onibus-fallback'
      for (const code of ['0401', '0402', '0403']) {
        const norm = normalizeCeturbLineParam(code)!
        const fb = await fetchSchedulesFromOnibusFallback(norm, fetcher, fetchOpts)
        if (fb.ok && fb.payload && fb.payload.schedules.length > 0) {
          schedulesByLine[norm.padded] = fb.payload
          setCached(`sched:${norm.padded}`, fb.payload, SCHEDULES_CACHE_TTL_MS, nowMs)
        }
      }
    }

    if (Object.keys(schedulesByLine).length === 0) {
      const stale = getStaleCached<AquaviarioCachePayload>(cacheKey)
      if (stale) return respond(200, { ...stale, cached: true, stale: true }, 300)
      return respond(
        503,
        {
          error: 'error: horários do Sistema Aquaviário temporariamente indisponíveis.',
          code: 'CETURB_AQUAVIARIO_UNAVAILABLE',
          retryable: true,
        },
        0,
      )
    }

    const events = aquaEvents.ok ? extractArrayPayload(aquaEvents.data) : []
    const payload = { schedulesByLine, events, source }
    setCached(cacheKey, payload, SCHEDULES_CACHE_TTL_MS, nowMs)
    return respond(200, { ...payload, cached: false }, 1800)
  }

  // 5. GET /ceturb/itinerary?line=501
  if (url.pathname === '/ceturb/itinerary') {
    const norm = normalizeCeturbLineParam(url.searchParams.get('line'))
    if (!norm) {
      return respond(400, { error: 'error: parâmetro "line" inválido ou ausente.' }, 0)
    }

    const cacheKey = `itin:${norm.padded}`
    const cached = getCached<{ itinerary: unknown[]; source: string }>(cacheKey, nowMs)
    if (cached) {
      return respond(
        200,
        { line: norm.padded, itinerary: cached.itinerary, source: cached.source, cached: true },
        3600,
      )
    }

    // 5a. Prioriza api.partidas.ceturb.es.gov.br (`transcolitinerariotranscol`)
    const authHeaders = await resolvePartidasAuthHeaders(deps.env, fetcher, nowMs, fetchOpts)
    const partidasOpts = {
      timeoutMs: fetchOpts.timeoutMs ?? PRIMARY_PARTIDAS_TIMEOUT_MS,
      retryDelayMs: fetchOpts.retryDelayMs,
      maxAttempts: 1,
    }
    const partidasCandidates = [
      `${CETURB_PARTIDAS_BASE_URL}${CETURB_PARTIDAS_ROUTES.transcolItineraryByLine(norm.shortCode)}`,
      ...(norm.padded !== norm.shortCode
        ? [`${CETURB_PARTIDAS_BASE_URL}${CETURB_PARTIDAS_ROUTES.transcolItineraryByLine(norm.padded)}`]
        : []),
    ]
    for (const candidateUrl of partidasCandidates) {
      const pRes = await fetchJsonSafe(candidateUrl, fetcher, authHeaders, partidasOpts)
      if (!pRes.ok) {
        if (pRes.status === 401 || pRes.status === 403 || pRes.status >= 500) break
        continue
      }
      const pItems = extractArrayPayload(pRes.data)
      const normalizedItin = normalizeUpstreamItineraryRecords(pItems, norm.padded)
      if (normalizedItin.length > 0) {
        const entry = { itinerary: normalizedItin, source: 'ceturb-partidas-api' }
        setCached(cacheKey, entry, ITINERARY_CACHE_TTL_MS, nowMs)
        return respond(
          200,
          { line: norm.padded, itinerary: normalizedItin, source: entry.source, cached: false },
          3600,
        )
      }
    }

    // 5b. Fallback automático para api.onibus.ceturb.es.gov.br (com suporte a base numérica p/ 073N/073S)
    const targetIntSegment = norm.isNumeric ? norm.pathSegment : norm.numericBase
    let itinerary: unknown[] = []
    let itinOk = false

    if (targetIntSegment) {
      const itinRes = await fetchJsonSafe(
        `${CETURB_ONIBUS_BASE_URL}/api/BuscaItinerarios/${encodeURIComponent(targetIntSegment)}`,
        fetcher,
        {},
        fetchOpts,
      )
      itinOk = itinRes.ok
      itinerary = Array.isArray(itinRes.data) ? itinRes.data : []

      if (itinerary.length === 0) {
        const altRes = await fetchJsonSafe(
          `${CETURB_ONIBUS_BASE_URL}/api/BuscaItinerarios?Linha=${encodeURIComponent(targetIntSegment)}`,
          fetcher,
          {},
          fetchOpts,
        )
        if (altRes.ok) itinOk = true
        if (Array.isArray(altRes.data) && altRes.data.length > 0) {
          itinerary = altRes.data
        }
      }
    }

    if (!itinOk && itinerary.length === 0) {
      const stale = getStaleCached<{ itinerary: unknown[]; source: string }>(cacheKey)
      if (stale) {
        return respond(
          200,
          {
            line: norm.padded,
            itinerary: stale.itinerary,
            source: stale.source,
            cached: true,
            stale: true,
          },
          300,
        )
      }
      return respond(
        503,
        {
          error: `error: falha temporária ao consultar itinerário da linha ${norm.padded} na Ceturb-ES.`,
          code: 'CETURB_ITINERARY_UNAVAILABLE',
          line: norm.padded,
          retryable: true,
        },
        0,
      )
    }

    if (itinerary.length === 0) {
      const stale = getStaleCached<{ itinerary: unknown[]; source: string }>(cacheKey)
      if (stale && stale.itinerary.length > 0) {
        return respond(
          200,
          {
            line: norm.padded,
            itinerary: stale.itinerary,
            source: stale.source,
            cached: true,
            stale: true,
          },
          300,
        )
      }
    }

    const entry = { itinerary, source: 'ceturb-onibus-fallback' }
    if (itinerary.length > 0) {
      setCached(cacheKey, entry, ITINERARY_CACHE_TTL_MS, nowMs)
    }
    return respond(
      200,
      { line: norm.padded, itinerary, source: entry.source, cached: false },
      itinerary.length > 0 ? 3600 : 60,
    )
  }

  // 6. GET /ceturb/integrations
  if (url.pathname === '/ceturb/integrations') {
    const cacheKey = 'integrations:all'
    const cached = getCached<{ integrations: unknown[]; source: string }>(cacheKey, nowMs)
    if (cached) {
      return respond(
        200,
        { integrations: cached.integrations, source: cached.source, cached: true },
        3600,
      )
    }

    const authHeaders = await resolvePartidasAuthHeaders(deps.env, fetcher, nowMs, fetchOpts)
    const upstream = await fetchJsonSafe(
      `${CETURB_PARTIDAS_BASE_URL}${CETURB_PARTIDAS_ROUTES.temporalIntegrationsAll}`,
      fetcher,
      authHeaders,
      {
        timeoutMs: fetchOpts.timeoutMs ?? PRIMARY_PARTIDAS_TIMEOUT_MS,
        retryDelayMs: fetchOpts.retryDelayMs,
        maxAttempts: 1,
      },
    )
    const partidasList = upstream.ok ? extractArrayPayload(upstream.data) : []

    if (partidasList.length > 0) {
      const payload = { integrations: partidasList, source: 'ceturb-partidas-api' }
      setCached(cacheKey, payload, INTEGRATIONS_CACHE_TTL_MS, nowMs)
      return respond(200, { ...payload, cached: false }, 3600)
    }

    // Fallback oficial via Portal de Dados Abertos ES (CKAN: integracao-total) + conexões PIT/Aquaviário
    const ckanRes = await fetchJsonSafe(
      `${DADOS_ES_CKAN_BASE_URL}/datastore_search?resource_id=${CKAN_INTEGRACAO_TOTAL_RESOURCE_ID}&limit=1200`,
      fetcher,
      {},
      {
        timeoutMs: fetchOpts.timeoutMs ?? PRIMARY_PARTIDAS_TIMEOUT_MS,
        retryDelayMs: fetchOpts.retryDelayMs,
        maxAttempts: 1,
      },
    )
    const ckanRecords = ckanRes.ok ? extractArrayPayload(ckanRes.data) : []
    if (ckanRecords.length > 0) {
      const convertedCkan = convertCkanIntegrationsToPitGrid(ckanRecords, 200)
      if (convertedCkan.length > 0) {
        const merged = [...DEFAULT_TEMPORAL_INTEGRATIONS, ...convertedCkan]
        const payload = { integrations: merged, source: 'dados-es-ckan+pit-reference' }
        setCached(cacheKey, payload, INTEGRATIONS_CACHE_TTL_MS, nowMs)
        return respond(200, { ...payload, cached: false }, 3600)
      }
    }

    const stale = getStaleCached<{ integrations: unknown[]; source: string }>(cacheKey)
    if (stale && stale.integrations.length > 0) {
      return respond(200, { ...stale, cached: true, stale: true }, 300)
    }

    const fallbackPayload = {
      integrations: DEFAULT_TEMPORAL_INTEGRATIONS,
      source: 'ceturb-pit-reference',
    }
    setCached(cacheKey, fallbackPayload, INTEGRATIONS_CACHE_TTL_MS, nowMs)
    return respond(200, { ...fallbackPayload, cached: false }, 3600)
  }

  // 7. GET /ceturb/fares (Transcol + Aquaviário + Bike GV + SITRIP Quadro Tarifário)
  if (url.pathname === '/ceturb/fares') {
    const origem = (url.searchParams.get('origem') ?? '').trim()
    const destino = (url.searchParams.get('destino') ?? '').trim()
    const cacheKey = origem && destino ? `fares:${origem.toUpperCase()}:${destino.toUpperCase()}` : 'fares:all'

    const cached = getCached<typeof DEFAULT_CETURB_FARES & { source?: string }>(cacheKey, nowMs)
    if (cached) {
      return respond(200, { ...cached, cached: true }, 3600)
    }

    const authHeaders = await resolvePartidasAuthHeaders(deps.env, fetcher, nowMs, fetchOpts)
    const partidasOpts = {
      timeoutMs: fetchOpts.timeoutMs ?? PRIMARY_PARTIDAS_TIMEOUT_MS,
      retryDelayMs: fetchOpts.retryDelayMs,
      maxAttempts: 1,
    }
    const sitripUrl =
      origem && destino
        ? `${CETURB_PARTIDAS_BASE_URL}${CETURB_PARTIDAS_ROUTES.sitripFaresByOriginDest(origem, destino)}`
        : `${CETURB_PARTIDAS_BASE_URL}${CETURB_PARTIDAS_ROUTES.sitripFaresAll}`

    let sitripRes = await fetchJsonSafe(sitripUrl, fetcher, authHeaders, partidasOpts)
    let sitripItems = sitripRes.ok ? extractArrayPayload(sitripRes.data) : []

    if (
      sitripItems.length === 0 &&
      !origem &&
      !destino &&
      sitripRes.status !== 401 &&
      sitripRes.status !== 403
    ) {
      sitripRes = await fetchJsonSafe(
        `${CETURB_PARTIDAS_BASE_URL}${CETURB_PARTIDAS_ROUTES.sitripFaresBrutaAll}`,
        fetcher,
        authHeaders,
        partidasOpts,
      )
      if (sitripRes.ok) sitripItems = extractArrayPayload(sitripRes.data)
    }

    const sitripSections = normalizeSitripFareRecords(sitripItems).slice(0, 120)
    const modals = [...DEFAULT_CETURB_FARES.modals]
    if (sitripSections.length > 0) {
      const minSitrip = Math.min(...sitripSections.map((s) => s.price))
      modals.push({
        id: 'sitrip-intermunicipal',
        modal: `SITRIP Intermunicipal (${sitripSections.length} seções ativas)`,
        category: 'SITRIP',
        price: minSitrip,
        studentPrice: null,
        studentNote: 'Tarifa calculada por seção intermunicipal (origem → destino) na Ceturb-ES.',
        integrationWindowMinutes: 0,
        paymentMethods: ['Bilhete Rodoviário', 'Cartão / Guichê Operadora'],
        notes: 'Linhas rodoviárias intermunicipais fiscalizadas pela Ceturb-ES (a partir do menor trecho).',
      })
    }

    const bundle = {
      ...DEFAULT_CETURB_FARES,
      modals,
      sitripSections,
      source: sitripSections.length > 0 ? 'ceturb-partidas-sitrip+gv' : 'ceturb-gv-reference',
    }
    setCached(cacheKey, bundle, FARES_CACHE_TTL_MS, nowMs)
    return respond(200, bundle, 3600)
  }

  // 8. GET /ceturb/sitrip (consulta dedicada de seções tarifárias e horários SITRIP na api.partidas)
  if (url.pathname === '/ceturb/sitrip') {
    const origem = (url.searchParams.get('origem') ?? '').trim()
    const destino = (url.searchParams.get('destino') ?? '').trim()
    const tipoServico = (url.searchParams.get('tipo_servico') ?? '').trim()
    const cacheKey = `sitrip:${origem.toUpperCase()}:${destino.toUpperCase()}:${tipoServico.toUpperCase()}`

    const cached = getCached<Record<string, unknown>>(cacheKey, nowMs)
    if (cached) {
      return respond(200, { ...cached, cached: true }, 1800)
    }

    const authHeaders = await resolvePartidasAuthHeaders(deps.env, fetcher, nowMs, fetchOpts)
    const partidasOpts = {
      timeoutMs: fetchOpts.timeoutMs ?? PRIMARY_PARTIDAS_TIMEOUT_MS,
      retryDelayMs: fetchOpts.retryDelayMs,
      maxAttempts: 1,
    }

    const fareUrl =
      origem && destino
        ? `${CETURB_PARTIDAS_BASE_URL}${CETURB_PARTIDAS_ROUTES.sitripFaresByOriginDest(origem, destino)}`
        : tipoServico
          ? `${CETURB_PARTIDAS_BASE_URL}${CETURB_PARTIDAS_ROUTES.sitripFaresByService(tipoServico)}`
          : `${CETURB_PARTIDAS_BASE_URL}${CETURB_PARTIDAS_ROUTES.sitripFaresAll}`

    const [fareRes, schedRes] = await Promise.all([
      fetchJsonSafe(fareUrl, fetcher, authHeaders, partidasOpts),
      fetchJsonSafe(
        `${CETURB_PARTIDAS_BASE_URL}${CETURB_PARTIDAS_ROUTES.sitripSchedulesAll}`,
        fetcher,
        authHeaders,
        partidasOpts,
      ),
    ])

    const sections = fareRes.ok ? normalizeSitripFareRecords(extractArrayPayload(fareRes.data)) : []
    const schedules = schedRes.ok ? extractArrayPayload(schedRes.data).slice(0, 200) : []

    if (sections.length === 0 && schedules.length === 0) {
      const stale = getStaleCached<Record<string, unknown>>(cacheKey)
      if (stale) return respond(200, { ...stale, cached: true, stale: true }, 300)
      return respond(
        200,
        {
          available: false,
          sections: [],
          schedules: [],
          source:
            fareRes.status === 401 || schedRes.status === 401
              ? 'ceturb-sitrip-jwt-required'
              : 'ceturb-sitrip-unavailable',
        },
        300,
      )
    }

    const payload = {
      available: true,
      sections: sections.slice(0, 200),
      schedules,
      source: 'ceturb-partidas-sitrip',
    }
    setCached(cacheKey, payload, FARES_CACHE_TTL_MS, nowMs)
    return respond(200, { ...payload, cached: false }, 1800)
  }

  return respond(404, { error: 'error: rota Ceturb não encontrada.' }, 0)
}

export async function handleGeocontrolProxyRequest(
  url: URL,
  request: Request,
  corsHeaders: Record<string, string>,
  deps: { fetcher?: typeof fetch; nowMs?: number; timeoutMs?: number; retryDelayMs?: number } = {},
): Promise<Response> {
  const rawEndpoint = url.pathname.match(/^\/geocontrol\/([^/]+)$/)?.[1]
  if (!rawEndpoint) {
    return new Response(JSON.stringify({ error: 'Endpoint Geocontrol ausente ou inválido.' }), {
      status: 400,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        ...corsHeaders,
      },
    })
  }

  let endpoint: string
  try {
    endpoint = decodeURIComponent(rawEndpoint)
  } catch {
    return new Response(JSON.stringify({ error: 'Endpoint Geocontrol inválido.' }), {
      status: 400,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        ...corsHeaders,
      },
    })
  }

  const noStore = endpoint === 'obterUltimaPosicaoDoVeiculo'
  const isCacheableStaticEndpoint = endpoint === 'listarItinerarios' || endpoint === 'getItinerario'
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    Vary: 'Origin',
    ...corsHeaders,
  }
  if (noStore) headers['Cache-Control'] = 'no-store'

  const respond = (status: number, body: unknown): Response =>
    new Response(JSON.stringify(body), {
      status,
      headers: status >= 400 ? { ...headers, 'Cache-Control': 'no-store' } : headers,
    })

  if (!isAllowedGeocontrolEndpoint(endpoint)) {
    return respond(403, { error: 'Endpoint Geocontrol não autorizado.' })
  }
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers })
  }
  if (request.method !== 'POST') {
    return respond(405, { error: 'Método não permitido nas rotas /geocontrol/* (use POST).' })
  }

  let body: string
  try {
    body = await request.text()
    if (body.trim()) JSON.parse(body)
    else body = '{}'
  } catch {
    return respond(400, { error: 'O corpo da requisição deve ser um JSON válido.' })
  }

  const nowMs = deps.nowMs ?? Date.now()
  const staticCacheKey = isCacheableStaticEndpoint ? `${endpoint}:${body}` : null
  if (staticCacheKey) {
    const cachedEntry = geocontrolStaticCache.get(staticCacheKey)
    if (cachedEntry && nowMs < cachedEntry.expiresAt) {
      return new Response(cachedEntry.data, {
        status: 200,
        headers: {
          ...headers,
          'Cache-Control': 'public, max-age=3600, s-maxage=3600',
        },
      })
    }
  }

  const upstream = await fetchTextWithTimeoutAndRetry(
    `${GEOCONTROL_BASE_URL}/${encodeURIComponent(endpoint)}`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/plain, */*',
        'User-Agent': 'MeuTreinoPWA-CeturbProxy/2.0',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body,
    },
    deps.fetcher ?? fetch,
    { timeoutMs: deps.timeoutMs, retryDelayMs: deps.retryDelayMs },
  )

  const trimmed = upstream.text.trim()

  if (!upstream.ok) {
    // Se um endpoint estático (listarItinerarios / getItinerario) falhar mas existir versão anterior em memória, serve stale
    if (staticCacheKey) {
      const staleStatic = geocontrolStaticCache.get(staticCacheKey)
      if (staleStatic) {
        return new Response(staleStatic.data, {
          status: 200,
          headers: {
            ...headers,
            'Cache-Control': 'public, max-age=300, s-maxage=300',
          },
        })
      }
    }

    const outStatus =
      upstream.status === 429 ? 429 : upstream.status >= 500 ? upstream.status : 502
    return respond(outStatus, {
      error: upstream.timedOut
        ? 'Serviço de GPS ao vivo (Geocontrol) demorou para responder.'
        : 'Serviço de GPS ao vivo (Geocontrol) temporariamente indisponível.',
      code: upstream.timedOut
        ? 'GEOCONTROL_TIMEOUT'
        : upstream.status === 429
          ? 'GEOCONTROL_RATE_LIMIT'
          : 'GEOCONTROL_UNAVAILABLE',
      upstreamStatus: upstream.status,
      retryable: isRetryableStatus(upstream.status) || upstream.timedOut,
      endpoint,
    })
  }

  // HTTP 204/205/304 ou resposta 200 vazia -> normaliza como array JSON vazio para não quebrar o cliente
  if (
    upstream.status === 204 ||
    upstream.status === 205 ||
    upstream.status === 304 ||
    trimmed.length === 0
  ) {
    return respond(200, [])
  }

  try {
    JSON.parse(trimmed)
  } catch {
    return respond(502, {
      error: 'Resposta inválida do serviço de GPS ao vivo (Geocontrol).',
      code: 'GEOCONTROL_INVALID_PAYLOAD',
      upstreamStatus: upstream.status,
      retryable: true,
      endpoint,
    })
  }

  if (staticCacheKey) {
    if (geocontrolStaticCache.size > 200) {
      const oldestKey = geocontrolStaticCache.keys().next().value
      if (oldestKey) geocontrolStaticCache.delete(oldestKey)
    }
    geocontrolStaticCache.set(staticCacheKey, {
      data: trimmed,
      expiresAt: nowMs + GEOCONTROL_STATIC_CACHE_TTL_MS,
    })
  }

  return new Response(trimmed, {
    status: upstream.status,
    headers: {
      ...headers,
      'Content-Type': 'application/json; charset=utf-8',
    },
  })
}
