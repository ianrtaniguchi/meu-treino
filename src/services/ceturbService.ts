import { ASSISTANT_WORKER_URL } from '../assistantConfig'
import {
  findTerminalHubForStop,
  getCeturbLinesForTerminalHub,
  GV_TERMINAL_HUBS,
  normalizeViaName,
} from '../data/gvTerminals'
import type { BusStop } from '../data/types'
import type {
  CeturbDayScheduleGroup,
  CeturbDayTab,
  CeturbDepartureSlot,
  CeturbExtraDayTab,
  CeturbFareBundle,
  CeturbItineraryRaw,
  CeturbLine,
  CeturbLineItineraryBundle,
  CeturbLineRaw,
  CeturbLineScheduleBundle,
  CeturbModalCategory,
  CeturbObservation,
  CeturbObservationRaw,
  CeturbScheduleDayKey,
  CeturbScheduleRaw,
  CeturbStreetStop,
  FareBreakdown,
  FareLegBreakdown,
  FareLegInput,
  FarePaymentMethod,
  GeocontrolItineraryInfo,
  GeocontrolVehiclePosition,
  IntegracaoTemporalPITGrid,
  RouteCalculationResult,
  RouteCalculationSuggestion,
  RouteOption,
} from '../types/ceturb'

const DIRECT_CETURB_ONIBUS_URL = 'https://api.onibus.ceturb.es.gov.br'

const STORAGE_KEY_LINES = 'meu_treino_ceturb_lines_v1'
const STORAGE_KEY_FAVORITES = 'meu_treino_ceturb_favorites_v1'
const STORAGE_KEY_RECENTS = 'meu_treino_ceturb_recents_v1'
const STORAGE_KEY_SCHED_PREFIX = 'meu_treino_ceturb_sched_v1_'
const STORAGE_KEY_ITIN_PREFIX = 'meu_treino_ceturb_itin_v1_'
const STORAGE_KEY_INTEGRATIONS = 'meu_treino_ceturb_integrations_v2'
const STORAGE_KEY_FARES = 'meu_treino_ceturb_fares_v2'
const STORAGE_KEY_STOP_DETAILS_PREFIX = 'meu_treino_geocontrol_stops_v2_'
const STORAGE_KEY_FAVORITE_STOPS = 'meu_treino_geocontrol_favorites_v1'

const LOCAL_LINES_TTL_MS = 24 * 60 * 60_000 // 24h
const LOCAL_SCHED_TTL_MS = 6 * 60 * 60_000 // 6h
const LOCAL_ITIN_TTL_MS = 24 * 60 * 60_000 // 24h
const LOCAL_STOP_DETAILS_TTL_MS = 6 * 60 * 60_000 // 6h
const GEOCONTROL_SEARCH_CACHE_TTL_MS = 6 * 60 * 60_000
const GEOCONTROL_ITINERARIES_CACHE_TTL_MS = 6 * 60 * 60_000
const GEOCONTROL_STOP_IDS_PER_REQUEST = 50
const GEOCONTROL_REGION_SEARCH_TERMS = ['av', 'rua', 'terminal', 'vitoria', 'serra']
const CLIENT_TIMEOUT_MS = 12_000

const geocontrolSearchCache = new Map<string, { data: GeocontrolJson; savedAt: number }>()
const geocontrolRegionSearchCache = new Map<string, { data: GeocontrolJson[]; savedAt: number }>()
const geocontrolItinerariesCache = new Map<string, { data: GeocontrolJson; savedAt: number }>()

interface CeturbCorridorsAsset {
  version: number
  updatedAt: string
  lines: CeturbLineRaw[]
  corridors: Record<string, string[]>
}

let corridorsAssetCache: CeturbCorridorsAsset | null = null
let corridorsLoadPromise: Promise<CeturbCorridorsAsset | null> | null = null

export type GeocontrolJson =
  | string
  | number
  | boolean
  | null
  | GeocontrolJson[]
  | { [key: string]: GeocontrolJson | undefined }

/**
 * Fallback local com as principais linhas da Grande Vitória (Transcol + Aquaviário + Bike GV)
 * para garantir funcionamento imediato mesmo totalmente offline no 1º uso.
 */
export const FALLBACK_CETURB_LINES_RAW: CeturbLineRaw[] = [
  { Linha: '0500', Descricao: 'T. VILA VELHA / T. ITACIBÁ VIA 3ª PONTE' },
  { Linha: '0501', Descricao: 'T. JACARAIPE / T. ITAPARICA VIA T. CARAPINA/3ª PONTE' },
  { Linha: '0502', Descricao: 'T. LARANJEIRAS / T. ITACIBÁ VIA RETA DA PENHA' },
  { Linha: '0503', Descricao: 'T. LARANJEIRAS / T. VILA VELHA VIA CAMBURI / AV. VITÓRIA' },
  { Linha: '0504', Descricao: 'T. JACARAÍPE / T. ITACIBÁ VIA RETA DA PENHA' },
  { Linha: '0505', Descricao: 'T. LARANJEIRAS / T. ITACIBÁ VIA CAMBURI / BEIRA MAR' },
  { Linha: '0506', Descricao: 'T. LARANJEIRAS / T. ITACIBÁ VIA MARUÍPE / E. PORTO' },
  { Linha: '0507', Descricao: 'T. LARANJEIRAS / T. IBES VIA RETA DA PENHA / 3ª PONTE' },
  { Linha: '0508', Descricao: 'T. LARANJEIRAS / T. ITAPARICA VIA 3ª PONTE / RETA DA PENHA' },
  { Linha: '0509', Descricao: 'T. CARAPINA / T. CAMPO GRANDE VIA AV. VITÓRIA / BEIRA MAR' },
  { Linha: '0510', Descricao: 'T. CARAPINA / T. ITAPARICA VIA CAMBURI / 3ª PONTE' },
  { Linha: '0514', Descricao: 'T. VILA VELHA / T. IBES VIA T. SÃO TORQUATO' },
  { Linha: '0515', Descricao: 'T. LARANJEIRAS / T. CAMPO GRANDE VIA BEIRA MAR' },
  { Linha: '0516', Descricao: 'T. JACARAÍPE / T. SÃO TORQUATO VIA MARUÍPE' },
  { Linha: '0518', Descricao: 'T. LARANJEIRAS / T. IBES VIA SERAFIM DERENZI' },
  { Linha: '0519', Descricao: 'T. CARAPINA / T. IBES VIA RETA DA PENHA / 3ª PONTE' },
  { Linha: '0520', Descricao: 'T. CARAPINA / T. VILA VELHA VIA RETA DA PENHA / 3ª PONTE' },
  { Linha: '0525', Descricao: 'T. VILA VELHA / T. ITACIBÁ VIA T. JARDIM AMÉRICA' },
  { Linha: '0526', Descricao: 'T. CAMPO GRANDE / T. ITAPARICA VIA T. JARDIM AMÉRICA' },
  { Linha: '0535', Descricao: 'T. CARAPINA / T. CAMPO GRANDE VIA T. JARDIM AMÉRICA / SERAFIM DERENZI' },
  { Linha: '0551', Descricao: 'T. JACARAÍPE / T. ITAPARICA VIA 3ª PONTE - EXPRESSO' },
  { Linha: '0559', Descricao: 'T. LARANJEIRAS / T. SÃO TORQUATO VIA MARUÍPE' },
  { Linha: '0560', Descricao: 'T. LARANJEIRAS / T. ITAPARICA VIA CAMBURI / 3ª PONTE' },
  { Linha: '0572', Descricao: 'T. LARANJEIRAS / T. SÃO TORQUATO VIA CAMBURI / AV. VITÓRIA' },
  { Linha: '0591', Descricao: 'SERRA / T. CAMPO GRANDE VIA T. CARAPINA / BR-101' },
  { Linha: '0800', Descricao: 'T. LARANJEIRAS / SERRA SEDE' },
  { Linha: '0073', Descricao: 'TABUAZEIRO CIRCULAR' },
  { Linha: '073N', Descricao: 'TABUAZEIRO / BAIRRO DA PENHA VIA BEIRA MAR' },
  { Linha: '073S', Descricao: 'TABUAZEIRO / JUCUTUQUARA VIA BEIRA MAR' },
  { Linha: '0400', Descricao: 'VILA VELHA / PRAIA SANTA HELENA - VIA 3ª PONTE (BIKE GV)' },
  { Linha: '0401', Descricao: 'PORTO DE SANTANA / PRAÇA DO PAPA VIA RODOVIÁRIA - AQUAVIÁRIO' },
  { Linha: '0402', Descricao: 'PRAÇA DO PAPA / PRAINHA - AQUAVIÁRIO' },
  { Linha: '0403', Descricao: 'PORTO DE SANTANA / PRAINHA VIA RODOVIÁRIA - AQUAVIÁRIO' },
]

export const FALLBACK_TEMPORAL_INTEGRATIONS: IntegracaoTemporalPITGrid[] = [
  {
    codigo: 101,
    linha1: 500,
    linha_origem: '500',
    linha_origem_completo: '500 - T. VILA VELHA / T. ITACIBÁ VIA 3ª PONTE',
    tp_origem: 'Troncal',
    linha2: 508,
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
    linha1: 501,
    linha_origem: '501',
    linha_origem_completo: '501 - T. JACARAÍPE / T. ITAPARICA VIA T. CARAPINA / 3ª PONTE',
    tp_origem: 'Troncal',
    linha2: 503,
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
    linha1: 506,
    linha_origem: '506',
    linha_origem_completo: '506 - T. LARANJEIRAS / T. ITACIBÁ VIA MARUÍPE / E. PORTO',
    tp_origem: 'Troncal',
    linha2: 507,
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
    linha1: 504,
    linha_origem: '504',
    linha_origem_completo: '504 - T. JACARAÍPE / T. ITACIBÁ VIA RETA DA PENHA',
    tp_origem: 'Troncal',
    linha2: 515,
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
    linha1: 510,
    linha_origem: '510',
    linha_origem_completo: '510 - T. CARAPINA / T. ITAPARICA VIA CAMBURI / 3ª PONTE',
    tp_origem: 'Troncal',
    linha2: 520,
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
    linha1: 103,
    linha_origem: '103',
    linha_origem_completo: 'LINHAS MUNICIPAIS DE VITÓRIA (VERDINHO) INTEGRADAS AO TRANSCOL',
    tp_origem: 'Municipal / Alimentadora',
    linha2: 503,
    linha_destino: '503',
    linha_destino_completo: 'LINHAS TRONCAIS TRANSCOL (SENTIDO COMPLEMENTAR COM CARTÃO GV)',
    tp_destino: 'Troncal',
    local: 'Corredores de Vitória (Av. Vitória, Reta da Penha, Maruípe, Beira-Mar, Camburi e Santo Antônio)',
    tempo_para_integracao: '01:30',
    tempo: '90 min',
    origem: 'Sistema Integrado GVBus',
    dt_atualizacao: '2026-01-15',
  },
]

export const FALLBACK_FARES: CeturbFareBundle = {
  updatedAt: '2026-01-12',
  currency: 'BRL',
  rulesSummary: [
    'Tarifa vigente Ceturb-ES (jan/2026): R$ 5,10 de segunda a sábado e R$ 4,50 aos domingos e feriados com Cartão GV Cidadão/Pré-pago. O antigo Serviço Seletivo foi descontinuado e unificado ao Transcol.',
    'Integração física gratuita nos 10 Terminais Urbanos (Laranjeiras, Carapina, Jacaraípe, Vila Velha, Itaparica, Ibes, São Torquato, Jardim América, Itacibá e Campo Grande) sem cobrança de segunda passagem.',
    'Integração temporal/modal com Cartão GV (Integra GV / Aquaviário GV linhas 401, 402 e 403 / Municipais integradas de Vitória): até 2 integrações (3 embarques) dentro de 90 min pagando apenas uma tarifa.',
    'Estudante (Cartão Transcol Escolar): meia-passagem de R$ 2,55 em dias úteis e sábados; bloqueado aos domingos comuns (salvo portarias como Enem).',
    'SITRIP (Sistema Intermunicipal Rodoviário): tarifas calculadas por seção origem → destino e tipo de serviço, sem integração com o Cartão GV metropolitano.',
  ],
  modals: [
    {
      id: 'transcol-util',
      modal: 'Transcol & Municipais Integradas (Seg–Sáb)',
      category: 'Transcol',
      price: 5.1,
      studentPrice: 2.55,
      integrationWindowMinutes: 90,
      paymentMethods: ['Cartão GV', 'Kim+ QR Code', 'NFC'],
      notes: 'Tarifa única integrada nos 10 terminais urbanos e integração temporal via Cartão GV (até 2 integrações em 90 min).',
    },
    {
      id: 'transcol-domingo',
      modal: 'Transcol (Domingos / Feriados)',
      category: 'Transcol',
      price: 4.5,
      studentPrice: null,
      studentNote: 'Cartão Escolar bloqueado aos domingos comuns (salvo Enem); utilize Cartão GV Cidadão (R$ 4,50).',
      integrationWindowMinutes: 90,
      paymentMethods: ['Cartão GV Cidadão', 'Kim+ QR Code'],
      notes: 'Tarifa promocional reduzida aos domingos e feriados com Cartão GV.',
    },
    {
      id: 'aquaviario',
      modal: 'Aquaviário GV (401 / 402 / 403)',
      category: 'Aquaviário',
      price: 5.1,
      studentPrice: 2.55,
      integrationWindowMinutes: 90,
      paymentMethods: ['Cartão GV'],
      notes: 'Integrado ao Transcol com Cartão GV (até 2 integrações gratuitas em 90 min; R$ 4,50 aos domingos).',
    },
    {
      id: 'bikegv',
      modal: 'Bike GV (Linha 0400 · Terceira Ponte)',
      category: 'Bike GV',
      price: 2.55,
      studentPrice: 2.55,
      studentNote: 'Tarifa única equivalente a 50% da tarifa convencional (R$ 2,55 por embarque).',
      integrationWindowMinutes: 0,
      paymentMethods: ['Cartão GV'],
      notes: 'Serviço exclusivo para ciclistas e bicicletas entre Vila Velha e Vitória pela Terceira Ponte.',
    },
  ],
}

// ---------- Utilitários de Normalização e Storage ----------

function getStorage(): Storage | null {
  try {
    if (typeof globalThis !== 'undefined' && (globalThis as any).localStorage) {
      return (globalThis as any).localStorage as Storage
    }
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage
    }
  } catch {
    // ignore
  }
  return null
}

function readStorageJson<T>(key: string): T | null {
  const storage = getStorage()
  if (!storage) return null
  try {
    const raw = storage.getItem(key)
    if (!raw) return null
    return JSON.parse(raw) as T
  } catch {
    return null
  }
}

function writeStorageJson(key: string, value: unknown): void {
  const storage = getStorage()
  if (!storage) return
  try {
    storage.setItem(key, JSON.stringify(value))
  } catch {
    // Ignora QuotaExceededError
  }
}

/**
 * Converte código da Ceturb (ex.: "0500", "0073", "073N", "501") em formato padronizado:
 * - `id`: 4 caracteres com zero à esquerda ("0500", "0073", "073N")
 * - `code`: sem zeros à esquerda desnecessários ("500", "73", "73N")
 */
export function normalizeLineCode(rawCode: string): { id: string; code: string } {
  const trimmed = String(rawCode ?? '').trim().toUpperCase()
  if (!trimmed) return { id: '0000', code: '0' }
  const id = trimmed.padStart(4, '0')
  const stripped = trimmed.replace(/^0+(?=[1-9A-Z])/, '') || '0'
  return { id, code: stripped }
}

export function inferModalCategory(id: string, name: string): CeturbModalCategory {
  const upperName = name.toUpperCase()
  if (id === '0400' || upperName.includes('BIKE GV')) return 'bikegv'
  if (
    id === '0401' ||
    id === '0402' ||
    id === '0403' ||
    upperName.includes('AQUAVIÁRIO') ||
    upperName.includes('AQUAVIARIO') ||
    upperName.includes('ESTAÇÃO PRAÇA DO PAPA') ||
    upperName.includes('ESTAÇÃO PRAINHA') ||
    upperName.includes('ESTAÇÃO PORTO DE SANTANA')
  ) {
    return 'aquaviario'
  }
  const num = Number.parseInt(id.replace(/\D/g, ''), 10)
  if (Number.isFinite(num) && num >= 500 && num <= 599) return 'transcol'
  if (Number.isFinite(num) && num > 0 && num < 400) return 'municipal'
  if (upperName.includes('SELETIVO')) return 'seletivo'
  return 'alimentadora'
}

export function mapRawLineToCeturbLine(raw: CeturbLineRaw): CeturbLine {
  const { id, code } = normalizeLineCode(raw.Linha)
  const name = String(raw.Descricao ?? '').trim().replace(/\s+/g, ' ')
  return {
    id,
    code,
    name,
    category: inferModalCategory(id, name),
  }
}

export function removeAccents(str: string): string {
  return str.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}

export function filterLines(lines: CeturbLine[], query: string): CeturbLine[] {
  const q = removeAccents(query.trim())
  if (!q) return lines

  // Expansão inteligente para termos populares como "ifes", "ufes", "3 ponte", "camburi"
  const aliases: Record<string, string[]> = {
    ifes: ['av. vitoria', 'jucutuquara', '500', '503', '504', '506', '509', '515', '572'],
    ufes: ['reta da penha', 'fernando ferrari', '501', '502', '504', '506', '507', '508', '520'],
    aquaviario: ['0401', '0402', '0403', 'estacao praca do papa', 'estacao prainha', 'porto de santana'],
  }
  const extraMatches = aliases[q] ?? []

  return lines.filter((line) => {
    const codeNorm = line.code.toLowerCase()
    const idNorm = line.id.toLowerCase()
    const nameNorm = removeAccents(line.name)
    if (codeNorm.includes(q) || idNorm.includes(q) || nameNorm.includes(q)) {
      return true
    }
    return extraMatches.some(
      (alias) => codeNorm === alias || idNorm === alias || nameNorm.includes(alias),
    )
  })
}

// ---------- Favoritos e Recentes (localStorage isolado por UID quando autenticado) ----------

function getScopedFavoritesKey(): string {
  return getScopedStorageKey(STORAGE_KEY_FAVORITES)
}

function getScopedStorageKey(baseKey: string): string {
  const storage = getStorage()
  const activeUid = storage?.getItem('meu_treino_active_uid')?.trim()
  return activeUid ? `${baseKey}_${activeUid}` : baseKey
}

export function getFavoriteLineIds(): string[] {
  const key = getScopedFavoritesKey()
  const list = readStorageJson<unknown>(key) ?? readStorageJson<unknown>(STORAGE_KEY_FAVORITES)
  if (!Array.isArray(list)) return []
  return list
    .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
    .map((x) => normalizeLineCode(x).id)
}

export function toggleFavoriteLineId(lineId: string): string[] {
  const normId = normalizeLineCode(lineId).id
  const current = getFavoriteLineIds()
  const next = current.includes(normId)
    ? current.filter((id) => id !== normId)
    : [normId, ...current]
  writeStorageJson(getScopedFavoritesKey(), next)
  return next
}

export function getFavoriteStopIds(): number[] {
  const favoriteIds = readStorageJson<unknown>(getScopedStorageKey(STORAGE_KEY_FAVORITE_STOPS))
  if (!Array.isArray(favoriteIds)) return []
  return [...new Set(favoriteIds.filter((id): id is number => Number.isSafeInteger(id) && id > 0))]
}

export function toggleFavoriteStopId(stopId: number): number[] {
  if (!Number.isSafeInteger(stopId) || stopId <= 0) {
    throw new Error('O identificador do ponto de parada é inválido.')
  }
  const current = getFavoriteStopIds()
  const next = current.includes(stopId)
    ? current.filter((id) => id !== stopId)
    : [stopId, ...current]
  writeStorageJson(getScopedStorageKey(STORAGE_KEY_FAVORITE_STOPS), next)
  return next
}

export function getRecentLineIds(): string[] {
  const list = readStorageJson<unknown>(STORAGE_KEY_RECENTS)
  if (!Array.isArray(list)) return []
  return list
    .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
    .map((x) => normalizeLineCode(x).id)
}

export function recordRecentLineId(lineId: string): string[] {
  const normId = normalizeLineCode(lineId).id
  const current = getRecentLineIds().filter((id) => id !== normId)
  const next = [normId, ...current].slice(0, 8)
  writeStorageJson(STORAGE_KEY_RECENTS, next)
  return next
}

// ---------- Cálculo de Horários e Próxima Saída ----------

export function parseTimeToMinutes(timeStr: string): number | null {
  const m = String(timeStr ?? '').trim().match(/^(\d{1,2}):(\d{2})$/)
  if (!m) return null
  const hh = Number.parseInt(m[1], 10)
  const mm = Number.parseInt(m[2], 10)
  if (hh < 0 || hh > 29 || mm < 0 || mm > 59) return null
  return hh * 60 + mm
}

export function getActiveDayTabForDate(now = new Date()): CeturbDayTab {
  const day = now.getDay() // 0 = Domingo, 6 = Sábado
  if (day === 0) return 'domingo'
  if (day === 6) return 'sabado'
  return 'uteis'
}

export function mapRawScheduleDayKey(
  tpHorario: number,
  descricaoHora: string,
): CeturbScheduleDayKey | null {
  if (tpHorario === 1) return 'uteis'
  if (tpHorario === 2) return 'sabado'
  if (tpHorario === 3) return 'domingo'
  if (tpHorario === 4) return 'atipicos'
  if (tpHorario === 11) return 'feriados'

  const desc = removeAccents(String(descricaoHora ?? ''))
  if (desc.includes('atipic')) return 'atipicos'
  if (desc.includes('uteis') || desc.includes('util') || desc.includes('segunda a sexta')) {
    return 'uteis'
  }
  if (desc.includes('sabado')) return 'sabado'
  if (desc.includes('domingo')) return 'domingo'
  if (desc.includes('feriado')) return 'feriados'
  return null
}

export function mapRawDayToTab(tpHorario: number, descricaoHora: string): CeturbDayTab | null {
  const key = mapRawScheduleDayKey(tpHorario, descricaoHora)
  if (key === 'uteis' || key === 'sabado' || key === 'domingo') return key
  return null
}

/**
 * Encontra o próximo horário de saída com base no relógio atual.
 * Retorna o slot, quantos minutos faltam e o índice na lista ordenada.
 */
export function findNextDeparture(
  departures: CeturbDepartureSlot[],
  now = new Date(),
): {
  slot: CeturbDepartureSlot
  index: number
  minutesUntil: number
  isTomorrow: boolean
} | null {
  if (!departures || departures.length === 0) return null
  const currentMinutes = now.getHours() * 60 + now.getMinutes()

  for (let i = 0; i < departures.length; i++) {
    const slot = departures[i]
    if (slot.minutesFromMidnight >= currentMinutes) {
      return {
        slot,
        index: i,
        minutesUntil: slot.minutesFromMidnight - currentMinutes,
        isTomorrow: false,
      }
    }
  }

  // Se já passaram todos os ônibus do dia, aponta o primeiro do próximo ciclo
  const first = departures[0]
  return {
    slot: first,
    index: 0,
    minutesUntil: 24 * 60 - currentMinutes + first.minutesFromMidnight,
    isTomorrow: true,
  }
}

export function normalizeScheduleBundle(
  lineId: string,
  rawSchedules: CeturbScheduleRaw[],
  rawObservations: CeturbObservationRaw[],
  fallbackLineName = '',
  nowMs = Date.now(),
): CeturbLineScheduleBundle {
  const { id, code } = normalizeLineCode(lineId)

  const emptyDays: Record<CeturbDayTab, CeturbDayScheduleGroup> = {
    uteis: { dayTab: 'uteis', label: 'Dias Úteis', terminals: [] },
    sabado: { dayTab: 'sabado', label: 'Sábados', terminals: [] },
    domingo: { dayTab: 'domingo', label: 'Domingos', terminals: [] },
  }

  const extraDays: Record<CeturbExtraDayTab, CeturbDayScheduleGroup> = {
    feriados: { dayTab: 'feriados', label: 'Feriados', terminals: [] },
    atipicos: { dayTab: 'atipicos', label: 'Atípicos', terminals: [] },
  }

  const terminalBuckets: Record<
    CeturbScheduleDayKey,
    Map<string, { terminalName: string; terminalSeq: number; slots: Map<string, CeturbDepartureSlot> }>
  > = {
    uteis: new Map(),
    sabado: new Map(),
    domingo: new Map(),
    feriados: new Map(),
    atipicos: new Map(),
  }

  const obsMap = new Map<string, CeturbObservation>()
  let lineName = fallbackLineName
  let effectiveDate: string | null = null

  for (const row of rawSchedules) {
    if (!row || typeof row !== 'object') continue
    const rawDescLinha = row.Descricao_Linha ?? row.descricao_linha
    if (!lineName && typeof rawDescLinha === 'string' && rawDescLinha.trim()) {
      lineName = rawDescLinha.trim()
    }
    const rawDtInicio = row.Dt_Inicio ?? row.dt_inicio
    if (!effectiveDate && typeof rawDtInicio === 'string' && rawDtInicio.trim()) {
      effectiveDate = rawDtInicio.trim()
    }

    const tp = Number(row.TP_Horario ?? row.tp_horario)
    const descHora = String(row.Descricao_Hora ?? row.descricao_hora ?? '')
    const dayKey = mapRawScheduleDayKey(tp, descHora)
    if (!dayKey) continue

    const rawTime = String(row.Hora_Saida ?? row.hora_saida ?? '').trim()
    const time = rawTime.replace(/^(\d{1,2}:\d{2}):\d{2}$/, '$1')
    const mins = parseTimeToMinutes(time)
    if (mins === null) continue

    const terminalName =
      String(row.Desc_Terminal ?? row.desc_terminal ?? 'TERMINAL').trim() || 'TERMINAL'
    const terminalSeq = Number(row.Terminal_Seq ?? row.terminal_seq) || 1
    const rawNote = String(row.Tipo_Orientacao ?? row.tipo_orientacao ?? '').trim()
    const noteCode = rawNote.length > 0 ? rawNote : null
    const inlineNoteDesc = String(
      row.Descricao_Orientacao ?? row.descricao_orientacao ?? '',
    )
      .trim()
      .replace(/\s+/g, ' ')
    if (noteCode && inlineNoteDesc && !obsMap.has(noteCode)) {
      obsMap.set(noteCode, { code: noteCode, description: inlineNoteDesc })
    }

    const dayMap = terminalBuckets[dayKey]
    const termKey = `${terminalSeq}:${terminalName}`
    let termGroup = dayMap.get(termKey)
    if (!termGroup) {
      termGroup = { terminalName, terminalSeq, slots: new Map() }
      dayMap.set(termKey, termGroup)
    }

    const slotKey = `${time}:${noteCode ?? ''}`
    if (!termGroup.slots.has(slotKey)) {
      termGroup.slots.set(slotKey, {
        time,
        minutesFromMidnight: mins,
        noteCode,
      })
    }
  }

  const buildSortedTerminals = (dayKey: CeturbScheduleDayKey) =>
    Array.from(terminalBuckets[dayKey].values())
      .sort((a, b) => a.terminalSeq - b.terminalSeq || a.terminalName.localeCompare(b.terminalName))
      .map((g) => ({
        terminalName: g.terminalName,
        terminalSeq: g.terminalSeq,
        departures: Array.from(g.slots.values()).sort(
          (a, b) => a.minutesFromMidnight - b.minutesFromMidnight,
        ),
      }))

  for (const dayTab of ['uteis', 'sabado', 'domingo'] as CeturbDayTab[]) {
    emptyDays[dayTab].terminals = buildSortedTerminals(dayTab)
  }
  extraDays.feriados.terminals = buildSortedTerminals('feriados')
  extraDays.atipicos.terminals = buildSortedTerminals('atipicos')

  // Se uma linha operar apenas com código de Feriado (11) sem grupo separado de Domingo (3), usa Feriados como fallback de domingo
  if (emptyDays.domingo.terminals.length === 0 && extraDays.feriados.terminals.length > 0) {
    emptyDays.domingo.terminals = extraDays.feriados.terminals
  }

  for (const ob of rawObservations) {
    if (!ob || typeof ob !== 'object') continue
    const codeStr = String(ob.Tipo_Orientacao ?? ob.tipo_orientacao ?? '').trim()
    const descStr = String(ob.Descricao_Orientacao ?? ob.descricao_orientacao ?? '')
      .trim()
      .replace(/\s+/g, ' ')
    if (codeStr && descStr && !obsMap.has(codeStr)) {
      obsMap.set(codeStr, { code: codeStr, description: descStr })
    }
  }

  const hasExtra =
    extraDays.feriados.terminals.length > 0 || extraDays.atipicos.terminals.length > 0

  return {
    lineId: id,
    lineCode: code,
    lineName: lineName || `Linha ${code}`,
    effectiveDate,
    days: emptyDays,
    ...(hasExtra ? { extraDays } : {}),
    observations: Array.from(obsMap.values()).sort((a, b) => a.code.localeCompare(b.code)),
    fetchedAt: nowMs,
  }
}

export function normalizeItineraryBundle(
  lineId: string,
  rawList: CeturbItineraryRaw[],
  fallbackLineName = '',
  nowMs = Date.now(),
): CeturbLineItineraryBundle {
  const { id, code } = normalizeLineCode(lineId)
  let lineName = fallbackLineName

  const ida: CeturbStreetStop[] = []
  const volta: CeturbStreetStop[] = []

  for (let idx = 0; idx < rawList.length; idx++) {
    const item = rawList[idx]
    if (!item || typeof item !== 'object') continue
    const rawDescLinha = item.Descricao_Linha ?? item.descricao_linha
    if (!lineName && typeof rawDescLinha === 'string' && rawDescLinha.trim()) {
      lineName = rawDescLinha.trim()
    }
    const street = String(item.Desc_Via ?? item.desc_via ?? item.logradouro ?? '')
      .trim()
      .replace(/\s+/g, ' ')
    if (!street) continue
    const sequence = Number(item.Sequencia ?? item.sequencia) || idx + 1
    const sentido = String(item.Sentido ?? item.sentido ?? 'I')
      .trim()
      .toUpperCase()
    if (sentido === 'V' || sentido === 'VOLTA' || sentido === '2') {
      volta.push({ sequence, street })
    } else {
      ida.push({ sequence, street })
    }
  }

  ida.sort((a, b) => a.sequence - b.sequence)
  volta.sort((a, b) => a.sequence - b.sequence)

  return {
    lineId: id,
    lineCode: code,
    lineName: lineName || `Linha ${code}`,
    ida,
    volta,
    fetchedAt: nowMs,
  }
}

function hasAnyScheduleDepartures(bundle: CeturbLineScheduleBundle | null | undefined): boolean {
  if (!bundle) return false
  const mainCount = (['uteis', 'sabado', 'domingo'] as CeturbDayTab[]).reduce(
    (sum, k) =>
      sum + (bundle.days?.[k]?.terminals?.reduce((acc, t) => acc + t.departures.length, 0) ?? 0),
    0,
  )
  if (mainCount > 0) return true
  const extraCount = (['feriados', 'atipicos'] as CeturbExtraDayTab[]).reduce(
    (sum, k) =>
      sum +
      (bundle.extraDays?.[k]?.terminals?.reduce((acc, t) => acc + t.departures.length, 0) ?? 0),
    0,
  )
  return extraCount > 0
}

function hasAnyItineraryStops(bundle: CeturbLineItineraryBundle | null | undefined): boolean {
  if (!bundle) return false
  return (bundle.ida?.length ?? 0) > 0 || (bundle.volta?.length ?? 0) > 0
}

function extractNumericBaseAndSuffix(code: string): {
  isNumeric: boolean
  numericBase: string | null
  alphaSuffix: string | null
} {
  const clean = code.trim().toUpperCase()
  if (/^\d+$/.test(clean)) {
    return { isNumeric: true, numericBase: String(Number.parseInt(clean, 10)), alphaSuffix: null }
  }
  const m = clean.match(/^0*(\d+)([A-Z]+)$/)
  if (m) {
    return {
      isNumeric: false,
      numericBase: String(Number.parseInt(m[1], 10)),
      alphaSuffix: m[2],
    }
  }
  return { isNumeric: false, numericBase: null, alphaSuffix: null }
}

// ---------- Funções Principais de Serviço (ceturbService) ----------

export interface CeturbServiceOptions {
  fetcher?: typeof fetch
  forceRefresh?: boolean
  workerBaseUrl?: string
}

function getWorkerBaseUrl(override?: string): string {
  return (override ?? ASSISTANT_WORKER_URL ?? '').trim().replace(/\/+$/, '')
}

export class GeocontrolHttpError extends Error {
  readonly status: number
  readonly code?: string

  constructor(status: number, message: string, code?: string) {
    super(message)
    this.name = 'GeocontrolHttpError'
    this.status = status
    this.code = code
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  fetcher: typeof fetch,
  timeoutMs = CLIENT_TIMEOUT_MS,
): Promise<Response> {
  const controller = typeof AbortController !== 'undefined' && timeoutMs > 0 ? new AbortController() : null
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null
  try {
    return await fetcher(url, {
      ...init,
      ...(controller ? { signal: controller.signal } : {}),
    })
  } finally {
    if (timer !== null) clearTimeout(timer)
  }
}

async function safeReadJson<T = unknown>(response: Response): Promise<T | null> {
  if (response.status === 204 || response.status === 205 || response.status === 304) {
    return null
  }
  const text = await response.text()
  const trimmed = text.trim()
  if (!trimmed) return null
  try {
    return JSON.parse(trimmed) as T
  } catch {
    return null
  }
}

/**
 * Proxy para os endpoints Geocontrol de previsão ao vivo e detalhes de paradas.
 * ATENÇÃO: esses endpoints não são documentados publicamente e podem mudar sem aviso;
 * o recurso pode ser desligado em Configurações (`geocontrolLiveEnabled`).
 */
async function postGeocontrol(
  endpoint: string,
  payload: Record<string, GeocontrolJson>,
  options: CeturbServiceOptions = {},
): Promise<GeocontrolJson> {
  const workerUrl = getWorkerBaseUrl(options.workerBaseUrl)
  if (!workerUrl) {
    throw new GeocontrolHttpError(
      503,
      'O serviço de ônibus em tempo real não está configurado.',
      'GEOCONTROL_UNCONFIGURED',
    )
  }

  let response: Response
  try {
    response = await fetchWithTimeout(
      `${workerUrl}/geocontrol/${endpoint}`,
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        cache: 'no-store',
      },
      options.fetcher ?? fetch,
    )
  } catch (error) {
    const isTimeout = error instanceof Error && error.name === 'AbortError'
    throw new GeocontrolHttpError(
      isTimeout ? 504 : 502,
      isTimeout
        ? 'O serviço Geocontrol demorou para responder.'
        : 'Falha de conexão ao consultar o serviço Geocontrol.',
      isTimeout ? 'GEOCONTROL_TIMEOUT' : 'GEOCONTROL_NETWORK_ERROR',
    )
  }

  if (!response.ok) {
    const errorPayload = await safeReadJson<{ error?: unknown; code?: unknown }>(response)
    const msg =
      typeof errorPayload?.error === 'string' && errorPayload.error.trim()
        ? errorPayload.error.trim()
        : `Falha ao consultar dados Geocontrol (${response.status}).`
    const code = typeof errorPayload?.code === 'string' ? errorPayload.code : undefined
    throw new GeocontrolHttpError(response.status, msg, code)
  }

  if (response.status === 204 || response.status === 205 || response.status === 304) {
    return []
  }

  const rawText = await response.text()
  const trimmed = rawText.trim()
  if (!trimmed) {
    return []
  }

  try {
    return JSON.parse(trimmed) as GeocontrolJson
  } catch {
    throw new GeocontrolHttpError(
      502,
      'Resposta inválida do serviço Geocontrol.',
      'GEOCONTROL_INVALID_PAYLOAD',
    )
  }
}

export async function pesquisarPontosDeParada(
  texto: string,
  options: CeturbServiceOptions = {},
): Promise<GeocontrolJson> {
  const query = texto.trim()
  if (!query) throw new Error('Informe um nome, rua ou referência para buscar pontos.')
  const cacheKey = query.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase()
  const nowMs = Date.now()
  const cached = geocontrolSearchCache.get(cacheKey)
  if (!options.forceRefresh && cached && nowMs - cached.savedAt < GEOCONTROL_SEARCH_CACHE_TTL_MS) {
    return cached.data
  }
  const data = await postGeocontrol('pesquisarPontosDeParada', { texto: query }, options)
  geocontrolSearchCache.set(cacheKey, { data, savedAt: nowMs })
  return data
}

export async function pesquisarPontosDeParadaPorTermos(
  termos: string[],
  options: CeturbServiceOptions = {},
): Promise<GeocontrolJson[]> {
  const queries = [...new Set(termos.map((term) => term.trim()).filter(Boolean))]
  if (queries.length === 0) throw new Error('Informe um nome, rua ou referência para buscar pontos.')
  const cacheKey = queries
    .map((query) => query.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase())
    .sort()
    .join('|')
  const nowMs = Date.now()
  const cached = geocontrolRegionSearchCache.get(cacheKey)
  if (!options.forceRefresh && cached && nowMs - cached.savedAt < GEOCONTROL_SEARCH_CACHE_TTL_MS) {
    return cached.data
  }

  const results: GeocontrolJson[] = []
  let firstError: unknown
  for (let i = 0; i < queries.length; i += 3) {
    const batch = queries.slice(i, i + 3)
    const settled = await Promise.allSettled(
      batch.map((query) => pesquisarPontosDeParada(query, options)),
    )
    for (const outcome of settled) {
      if (outcome.status === 'fulfilled') {
        results.push(outcome.value)
      } else {
        firstError ??= outcome.reason
      }
    }
  }
  if (results.length === 0 && firstError) throw firstError
  geocontrolRegionSearchCache.set(cacheKey, { data: results, savedAt: nowMs })
  return results
}

export function getGeocontrolRegionSearchTerms(): string[] {
  return [...GEOCONTROL_REGION_SEARCH_TERMS]
}

export async function listarPontosDeParada(
  listaIds: number[],
  options: CeturbServiceOptions = {},
): Promise<GeocontrolJson> {
  const ids = [...new Set(listaIds)]
  if (ids.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
    throw new Error('A lista contém um identificador de ponto inválido.')
  }
  if (ids.length === 0) return []
  if (ids.length > GEOCONTROL_STOP_IDS_PER_REQUEST) {
    const responses: GeocontrolJson[] = []
    for (let index = 0; index < ids.length; index += GEOCONTROL_STOP_IDS_PER_REQUEST) {
      const response = await listarPontosDeParada(
        ids.slice(index, index + GEOCONTROL_STOP_IDS_PER_REQUEST),
        options,
      )
      responses.push(...(Array.isArray(response) ? response : [response]))
    }
    return responses
  }

  const sortedIds = [...ids].sort((a, b) => a - b)
  const storageKey = `${STORAGE_KEY_STOP_DETAILS_PREFIX}${sortedIds.join(',')}`
  const nowMs = Date.now()
  const cached = readStorageJson<{ data: GeocontrolJson; savedAt: number }>(storageKey)
  if (!options.forceRefresh && cached && nowMs - cached.savedAt < LOCAL_STOP_DETAILS_TTL_MS) {
    return cached.data
  }

  try {
    const data = await postGeocontrol('listarPontosDeParada', { listaIds: ids }, options)
    writeStorageJson(storageKey, { data, savedAt: nowMs })
    return data
  } catch (error) {
    // Se Geocontrol oscilar (5xx/503/timeout), preserva e devolve o estado em cache no localStorage
    if (cached && cached.data !== undefined) {
      return cached.data
    }
    throw error
  }
}

export async function listarItinerarios(
  options: CeturbServiceOptions = {},
): Promise<GeocontrolJson> {
  const nowMs = Date.now()
  const cached = geocontrolItinerariesCache.get('all')
  if (!options.forceRefresh && cached && nowMs - cached.savedAt < GEOCONTROL_ITINERARIES_CACHE_TTL_MS) {
    return cached.data
  }
  const data = await postGeocontrol('listarItinerarios', {}, options)
  geocontrolItinerariesCache.set('all', { data, savedAt: nowMs })
  return data
}

export async function getItinerario(
  itinerarioId: number,
  options: CeturbServiceOptions = {},
): Promise<GeocontrolJson> {
  if (!Number.isSafeInteger(itinerarioId) || itinerarioId <= 0) {
    throw new Error('O identificador do itinerário é inválido.')
  }
  const cacheKey = `itin:${itinerarioId}`
  const nowMs = Date.now()
  const cached = geocontrolItinerariesCache.get(cacheKey)
  if (!options.forceRefresh && cached && nowMs - cached.savedAt < GEOCONTROL_ITINERARIES_CACHE_TTL_MS) {
    return cached.data
  }
  const data = await postGeocontrol('getItinerario', { itinerarioId }, options)
  geocontrolItinerariesCache.set(cacheKey, { data, savedAt: nowMs })
  return data
}

export async function obterUltimaPosicaoDoVeiculo(
  veiculoIds: number[] = [],
  options: CeturbServiceOptions = {},
): Promise<GeocontrolJson> {
  const ids = [...new Set(veiculoIds)]
  if (ids.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
    throw new Error('A lista contém um identificador de veículo inválido.')
  }
  return postGeocontrol(
    'obterUltimaPosicaoDoVeiculo',
    ids.length > 0 ? { veiculoIds: ids } : {},
    options,
  )
}

function asGeoRecord(v: GeocontrolJson): Record<string, GeocontrolJson> | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
    ? (v as Record<string, GeocontrolJson>)
    : null
}

function pickGeoString(rec: Record<string, GeocontrolJson>, keys: string[]): string {
  const lowerKeys = new Set(keys.map((k) => k.toLowerCase()))
  for (const [k, val] of Object.entries(rec)) {
    if (lowerKeys.has(k.toLowerCase()) && (typeof val === 'string' || typeof val === 'number')) {
      const s = String(val).trim()
      if (s) return s
    }
  }
  return ''
}

function pickGeoNum(rec: Record<string, GeocontrolJson>, keys: string[]): number | undefined {
  const s = pickGeoString(rec, keys).replace(',', '.')
  if (!s) return undefined
  const n = Number(s)
  return Number.isFinite(n) ? n : undefined
}

function collectGeoRecords(value: GeocontrolJson, depth = 0): Record<string, GeocontrolJson>[] {
  if (depth > 5) return []
  if (Array.isArray(value)) {
    return value.flatMap((entry) => collectGeoRecords(entry, depth + 1))
  }
  const rec = asGeoRecord(value)
  if (!rec) return []
  for (const key of ['dados', 'data', 'itinerarios', 'veiculos', 'posicoes', 'resultados', 'items']) {
    if (rec[key] !== undefined && (Array.isArray(rec[key]) || asGeoRecord(rec[key]))) {
      const nested = collectGeoRecords(rec[key], depth + 1)
      if (nested.length > 0) return nested
    }
  }
  return [rec]
}

export function parseGeocontrolItineraries(value: GeocontrolJson): GeocontrolItineraryInfo[] {
  const out = new Map<number, GeocontrolItineraryInfo>()
  for (const rec of collectGeoRecords(value)) {
    const id = pickGeoNum(rec, ['itinerarioId', 'idItinerario', 'id'])
    if (!id || !Number.isSafeInteger(id) || id <= 0) continue
    const rawLine = pickGeoString(rec, [
      'identificadorLinha',
      'codigoLinha',
      'linha',
      'numeroLinha',
      'linhaCodigo',
    ])
    const lineNorm = rawLine ? normalizeLineCode(rawLine) : null
    const lineName = pickGeoString(rec, ['descricaoLinha', 'nomeLinha', 'descricao'])
    const direction = pickGeoString(rec, ['sentido', 'direcao', 'bandeira', 'destino'])
    const bandeira = pickGeoString(rec, ['bandeira', 'destino'])
    const coordsRaw = rec.coordenadas ?? rec.pontos ?? rec.tracado ?? rec.geometria
    const coordinates: Array<[number, number]> = []
    if (Array.isArray(coordsRaw)) {
      for (const pt of coordsRaw) {
        const ptRec = asGeoRecord(pt)
        if (!ptRec) continue
        const lat = pickGeoNum(ptRec, ['latitude', 'lat', 'y'])
        const lon = pickGeoNum(ptRec, ['longitude', 'lon', 'lng', 'x'])
        if (lat !== undefined && lon !== undefined && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
          coordinates.push([lat, lon])
        }
      }
    }
    out.set(id, {
      itineraryId: id,
      ...(lineNorm ? { lineId: lineNorm.id, lineCode: lineNorm.code } : {}),
      ...(lineName ? { lineName } : {}),
      ...(direction ? { direction } : {}),
      ...(bandeira ? { bandeira } : {}),
      ...(coordinates.length > 0 ? { coordinates } : {}),
    })
  }
  return [...out.values()]
}

const GV_LAT_MIN = -20.85
const GV_LAT_MAX = -19.8
const GV_LON_MIN = -40.8
const GV_LON_MAX = -40.0
const DEFAULT_VEHICLE_MAX_AGE_MS = 15 * 60_000
const MAX_FUTURE_SKEW_MS = 5 * 60_000

function isValidGrandeVitoriaCoord(lat: number, lon: number): boolean {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false
  if (Math.abs(lat) < 0.001 && Math.abs(lon) < 0.001) return false
  return lat >= GV_LAT_MIN && lat <= GV_LAT_MAX && lon >= GV_LON_MIN && lon <= GV_LON_MAX
}

function parseGeoTimestampMs(rec: Record<string, GeocontrolJson>): number | undefined {
  const keys = [
    'dataHora',
    'dataHoraTransmissao',
    'dataTransmissao',
    'ultimaAtualizacao',
    'horario',
    'timestamp',
    'horarioDoServidor',
  ]
  const lowerKeys = new Set(keys.map((k) => k.toLowerCase()))
  for (const [k, val] of Object.entries(rec)) {
    if (!lowerKeys.has(k.toLowerCase())) continue
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      if (val > 1_000_000_000_000) return val
      if (val > 1_000_000_000) return val * 1000
    } else if (typeof val === 'string') {
      const trimmed = val.trim()
      if (!trimmed) continue
      const num = Number(trimmed)
      if (Number.isFinite(num) && num > 0) {
        if (num > 1_000_000_000_000) return num
        if (num > 1_000_000_000) return num * 1000
      }
      const parsed = Date.parse(trimmed)
      if (Number.isFinite(parsed) && parsed > 1_000_000_000_000) return parsed
    }
  }
  return undefined
}

function normalizeGeoDirection(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  const upper = trimmed.toUpperCase()
  if (upper === 'I' || upper === 'IDA') return 'Ida'
  if (upper === 'V' || upper === 'VOLTA') return 'Volta'
  return trimmed
}

export interface ParseVehiclePositionsOptions {
  itineraryIndex?: ReadonlyMap<number, GeocontrolItineraryInfo>
  nowMs?: number
  maxAgeMs?: number
}

export function parseGeocontrolVehiclePositions(
  value: GeocontrolJson,
  options: ParseVehiclePositionsOptions = {},
): GeocontrolVehiclePosition[] {
  const out = new Map<number, GeocontrolVehiclePosition>()
  const nowMs = options.nowMs ?? Date.now()
  const maxAgeMs = options.maxAgeMs ?? DEFAULT_VEHICLE_MAX_AGE_MS
  const rootRec = asGeoRecord(value)
  const rootTs = rootRec ? parseGeoTimestampMs(rootRec) : undefined

  for (const rec of collectGeoRecords(value)) {
    const vehicleId = pickGeoNum(rec, ['veiculoId', 'idVeiculo', 'veiculo', 'id'])
    const lat = pickGeoNum(rec, ['latitude', 'lat', 'y'])
    const lon = pickGeoNum(rec, ['longitude', 'lon', 'lng', 'long', 'x'])
    if (
      !vehicleId ||
      !Number.isSafeInteger(vehicleId) ||
      vehicleId <= 0 ||
      lat === undefined ||
      lon === undefined ||
      !isValidGrandeVitoriaCoord(lat, lon)
    ) {
      continue
    }

    const parsedTs = parseGeoTimestampMs(rec) ?? rootTs
    if (parsedTs !== undefined) {
      if (nowMs - parsedTs > maxAgeMs) continue
      if (parsedTs - nowMs > MAX_FUTURE_SKEW_MS) continue
    }
    const updatedAtMs = parsedTs ?? nowMs

    const itineraryId = pickGeoNum(rec, ['itinerarioId', 'idItinerario', 'itineraryId'])
    const itinInfo =
      itineraryId && Number.isSafeInteger(itineraryId)
        ? options.itineraryIndex?.get(itineraryId)
        : undefined

    const rawLine = pickGeoString(rec, [
      'codigoLinha',
      'identificadorLinha',
      'linha',
      'numeroLinha',
      'linhaCodigo',
      'lineCode',
      'linhaId',
    ])
    const lineNorm = rawLine
      ? normalizeLineCode(rawLine)
      : itinInfo?.lineCode
        ? normalizeLineCode(itinInfo.lineCode)
        : itinInfo?.lineId
          ? normalizeLineCode(itinInfo.lineId)
          : null

    const rawPrefix = pickGeoString(rec, ['prefixo', 'identificador', 'numeroOrdem', 'ordem', 'codigoVeiculo'])
    const plate = pickGeoString(rec, ['placa', 'placaVeiculo'])
    const prefix = rawPrefix || plate
    const rawDirection =
      pickGeoString(rec, ['sentido', 'sentidoLinha', 'destino', 'bandeira', 'direcaoSentido']) ||
      itinInfo?.direction ||
      itinInfo?.bandeira ||
      ''
    const direction = normalizeGeoDirection(rawDirection)
    const speed = pickGeoNum(rec, ['velocidade', 'speed'])
    const bearing = pickGeoNum(rec, ['direcao', 'rumo', 'heading', 'bearing', 'angulo'])

    out.set(vehicleId, {
      vehicleId,
      ...(prefix ? { prefix } : {}),
      ...(plate ? { plate } : {}),
      ...(lineNorm ? { lineId: lineNorm.id, lineCode: lineNorm.code } : {}),
      ...(itineraryId && Number.isSafeInteger(itineraryId) ? { itineraryId } : {}),
      ...(direction ? { direction } : {}),
      lat,
      lon,
      ...(speed !== undefined ? { speed } : {}),
      ...(bearing !== undefined ? { bearing } : {}),
      updatedAtMs,
      ...(typeof rec.acessivel === 'boolean' ? { accessible: rec.acessivel } : {}),
      ...(typeof rec.arCondicionado === 'boolean' ? { airConditioned: rec.arCondicionado } : {}),
    })
  }
  return [...out.values()]
}

export async function ensureCeturbCorridorsLoaded(
  fetchAsset: typeof fetch = fetch,
): Promise<CeturbCorridorsAsset | null> {
  if (corridorsAssetCache) return corridorsAssetCache
  if (corridorsLoadPromise) return corridorsLoadPromise
  corridorsLoadPromise = (async () => {
    try {
      const base =
        typeof import.meta !== 'undefined' && (import.meta as any).env?.BASE_URL
          ? String((import.meta as any).env.BASE_URL)
          : '/'
      const response = await fetchAsset(`${base}data/ceturb-corridors.json`)
      if (!response.ok) return null
      const data = (await safeReadJson<CeturbCorridorsAsset>(response)) ?? null
      if (data && data.corridors && typeof data.corridors === 'object') {
        corridorsAssetCache = data
        return data
      }
      return null
    } catch {
      return null
    } finally {
      corridorsLoadPromise = null
    }
  })()
  return corridorsLoadPromise
}

export function getLoadedCeturbCorridors(): CeturbCorridorsAsset | null {
  return corridorsAssetCache
}

export function setCeturbCorridorsForTest(asset: CeturbCorridorsAsset | null): void {
  corridorsAssetCache = asset
}

export function findCorridorLinesForStop(
  stop: Pick<BusStop, 'lat' | 'lon' | 'name' | 'street' | 'municipality'>,
  allLines: CeturbLine[],
  corridors: Record<string, string[]> | null = corridorsAssetCache?.corridors ?? null,
): CeturbLine[] {
  const byId = new Map<string, CeturbLine>()
  const addLine = (line: CeturbLine) => {
    if (!byId.has(line.id)) byId.set(line.id, line)
  }

  // 1. Terminal Urbano / Rodoviária / Estação Aquaviária -> todas as linhas daquele terminal
  const hub = findTerminalHubForStop(stop)
  if (hub) {
    for (const line of getCeturbLinesForTerminalHub(hub, allLines)) {
      addLine(line)
    }
  }

  // 2. Cruzamento exato ou por via principal no índice oficial de itinerários da Ceturb
  if (corridors) {
    const lookupByCode = new Map<string, CeturbLine>()
    for (const line of allLines) {
      lookupByCode.set(line.code.toUpperCase(), line)
      lookupByCode.set(line.id.toUpperCase(), line)
    }
    const candidates = [normalizeViaName(stop.street), normalizeViaName(stop.name)].filter(Boolean)
    const matchedCodes = new Set<string>()
    for (const via of candidates) {
      const exact = corridors[via]
      if (Array.isArray(exact)) {
        exact.forEach((code) => matchedCodes.add(code))
      } else if (via.length >= 10) {
        for (const [corridorStreet, codes] of Object.entries(corridors)) {
          if (corridorStreet.includes(via) || via.includes(corridorStreet)) {
            codes.forEach((code) => matchedCodes.add(code))
          }
        }
      }
    }
    for (const code of matchedCodes) {
      const norm = normalizeLineCode(code)
      const line = lookupByCode.get(norm.code.toUpperCase()) ?? lookupByCode.get(norm.id.toUpperCase())
      if (line) addLine(line)
      else {
        addLine({
          id: norm.id,
          code: norm.code,
          name: `Linha ${norm.code}`,
          category: inferModalCategory(norm.id, ''),
        })
      }
    }
  }

  return [...byId.values()].sort((a, b) => a.code.localeCompare(b.code, 'pt-BR', { numeric: true }))
}

/**
 * 1. `fetchLines()`: Lista todas as linhas do sistema Transcol / Aquaviário / Bike GV.
 * Usa cache local (`localStorage`), proxy com cache do Cloudflare Worker e fallback direto/offline.
 */
export async function fetchLines(options: CeturbServiceOptions = {}): Promise<CeturbLine[]> {
  const fetcher = options.fetcher ?? fetch
  const nowMs = Date.now()

  if (!options.forceRefresh) {
    const cached = readStorageJson<{ lines: CeturbLine[]; savedAt: number }>(STORAGE_KEY_LINES)
    if (cached && Array.isArray(cached.lines) && cached.lines.length > 0) {
      if (nowMs - cached.savedAt < LOCAL_LINES_TTL_MS) {
        return cached.lines
      }
    }
  }

  const workerUrl = getWorkerBaseUrl(options.workerBaseUrl)
  let rawLines: CeturbLineRaw[] | null = null

  // Tenta via proxy do Cloudflare Worker primeiro (evita bloqueio de CORS no navegador)
  if (workerUrl) {
    try {
      const res = await fetchWithTimeout(
        `${workerUrl}/ceturb/lines?tipo=T`,
        { method: 'GET', headers: { Accept: 'application/json' } },
        fetcher,
      )
      if (res.ok) {
        const json = await safeReadJson<{ lines?: unknown }>(res)
        if (Array.isArray(json?.lines) && json.lines.length > 0) {
          rawLines = json.lines as CeturbLineRaw[]
        }
      }
    } catch {
      // prossegue para fallback direto ou cache
    }
  }

  // Fallback direto na API da Ceturb caso o Worker não esteja acessível no ambiente
  if (!rawLines) {
    try {
      const res = await fetchWithTimeout(
        `${DIRECT_CETURB_ONIBUS_URL}/api/ConsultaLinha?Tipo_Linha=T`,
        { method: 'GET', headers: { Accept: 'application/json' } },
        fetcher,
      )
      if (res.ok) {
        const json = await safeReadJson<unknown>(res)
        if (Array.isArray(json) && json.length > 0) {
          rawLines = json as CeturbLineRaw[]
        }
      }
    } catch {
      // usa cache local expirado ou fallback embutido
    }
  }

  if (rawLines && rawLines.length > 0) {
    const normalized = rawLines
      .filter((r) => r && typeof r.Linha === 'string' && typeof r.Descricao === 'string')
      .map(mapRawLineToCeturbLine)
      .sort((a, b) => a.id.localeCompare(b.id))
    writeStorageJson(STORAGE_KEY_LINES, { lines: normalized, savedAt: nowMs })
    return normalized
  }

  const staleCached = readStorageJson<{ lines: CeturbLine[]; savedAt: number }>(STORAGE_KEY_LINES)
  if (staleCached && Array.isArray(staleCached.lines) && staleCached.lines.length > 0) {
    return staleCached.lines
  }

  if (corridorsAssetCache?.lines?.length) {
    return corridorsAssetCache.lines.map(mapRawLineToCeturbLine).sort((a, b) => a.id.localeCompare(b.id))
  }

  return FALLBACK_CETURB_LINES_RAW.map(mapRawLineToCeturbLine)
}

/**
 * 2. `fetchSchedules(lineId)`: Busca quadro completo de horários (Dias Úteis, Sábados, Domingos,
 * Feriados e Atípicos) e observações de partida via Worker (`api.partidas` -> `api.onibus`)
 * sem corromper o estado em cache no `localStorage` durante falhas `5xx`/`503`.
 */
export async function fetchSchedules(
  lineId: string,
  options: CeturbServiceOptions & { lineName?: string } = {},
): Promise<CeturbLineScheduleBundle> {
  const fetcher = options.fetcher ?? fetch
  const nowMs = Date.now()
  const { id, code } = normalizeLineCode(lineId)
  const storageKey = `${STORAGE_KEY_SCHED_PREFIX}${id}`
  const existingCached = readStorageJson<CeturbLineScheduleBundle>(storageKey)

  if (
    !options.forceRefresh &&
    existingCached &&
    existingCached.lineId === id &&
    hasAnyScheduleDepartures(existingCached) &&
    nowMs - existingCached.fetchedAt < LOCAL_SCHED_TTL_MS
  ) {
    return { ...existingCached, fromCache: true }
  }

  const workerUrl = getWorkerBaseUrl(options.workerBaseUrl)
  let rawSchedules: CeturbScheduleRaw[] | null = null
  let rawObservations: CeturbObservationRaw[] = []
  let source: string | undefined
  let upstreamStale = false

  if (workerUrl) {
    try {
      const res = await fetchWithTimeout(
        `${workerUrl}/ceturb/schedules?line=${encodeURIComponent(id)}`,
        { method: 'GET', headers: { Accept: 'application/json' } },
        fetcher,
      )
      if (res.ok) {
        const json = await safeReadJson<{
          schedules?: unknown
          observations?: unknown
          source?: unknown
          stale?: unknown
        }>(res)
        if (Array.isArray(json?.schedules)) {
          rawSchedules = json.schedules as CeturbScheduleRaw[]
          rawObservations = Array.isArray(json?.observations)
            ? (json.observations as CeturbObservationRaw[])
            : []
          source = typeof json?.source === 'string' ? json.source : undefined
          upstreamStale = json?.stale === true
        }
      }
    } catch {
      // Tenta chamada direta ou cache local
    }
  }

  if (!rawSchedules) {
    try {
      const parsedCode = extractNumericBaseAndSuffix(code)
      if (parsedCode.numericBase) {
        const schedUrl = `${DIRECT_CETURB_ONIBUS_URL}/api/BuscaHorarios/${encodeURIComponent(parsedCode.numericBase)}`
        const obseUrl = `${DIRECT_CETURB_ONIBUS_URL}/api/BuscaHorarioObse/${encodeURIComponent(parsedCode.numericBase)}`

        const [sRes, oRes] = await Promise.all([
          fetchWithTimeout(schedUrl, { method: 'GET', headers: { Accept: 'application/json' } }, fetcher),
          fetchWithTimeout(obseUrl, { method: 'GET', headers: { Accept: 'application/json' } }, fetcher).catch(
            () => null,
          ),
        ])
        if (sRes.ok) {
          const sJson = await safeReadJson<unknown>(sRes)
          if (Array.isArray(sJson)) {
            let rows = sJson as CeturbScheduleRaw[]
            if (parsedCode.alphaSuffix) {
              const filtered = rows.filter(
                (r) =>
                  String(r?.Tipo_Orientacao ?? '')
                    .trim()
                    .toUpperCase() === parsedCode.alphaSuffix,
              )
              if (filtered.length > 0) rows = filtered
            }
            rawSchedules = rows
            source = 'ceturb-onibus-direct'
          }
        }
        if (oRes && oRes.ok) {
          const oJson = await safeReadJson<unknown>(oRes)
          if (Array.isArray(oJson)) {
            rawObservations = oJson as CeturbObservationRaw[]
          }
        }
      }
    } catch {
      // Fallback para cache local se offline ou bloqueado por CORS
    }
  }

  if (rawSchedules) {
    const bundle = normalizeScheduleBundle(
      id,
      rawSchedules,
      rawObservations,
      options.lineName ?? existingCached?.lineName ?? '',
      nowMs,
    )
    if (source) bundle.source = source
    if (upstreamStale) bundle.stale = true

    // Nunca sobrescreve um cache local válido caso o upstream devolva array vazio anômalo
    if (!hasAnyScheduleDepartures(bundle) && hasAnyScheduleDepartures(existingCached)) {
      return { ...existingCached!, fromCache: true, stale: true }
    }

    if (hasAnyScheduleDepartures(bundle)) {
      writeStorageJson(storageKey, bundle)
    }
    recordRecentLineId(id)
    return bundle
  }

  if (existingCached) {
    return { ...existingCached, fromCache: true, stale: true }
  }

  throw new Error(
    `Não foi possível carregar os horários da linha ${code}. Verifique sua conexão ou tente novamente.`,
  )
}

/**
 * 2b. `syncBulkSchedules(lineIds)`: Pré-aquece/sincroniza quadros de horários em lote
 * via `/ceturb/schedules/bulk` (`ObterTodosOsQuadrosDeHorarios` na `api.partidas` com fallback para `api.onibus`),
 * salvando apenas quadros válidos no `localStorage`.
 */
export async function syncBulkSchedules(
  lineIds: string[] = [],
  options: CeturbServiceOptions = {},
): Promise<Record<string, CeturbLineScheduleBundle>> {
  const workerUrl = getWorkerBaseUrl(options.workerBaseUrl)
  if (!workerUrl) return {}
  const fetcher = options.fetcher ?? fetch
  const nowMs = Date.now()

  const normalizedIds = [
    ...new Set(
      lineIds
        .map((raw) => raw.trim())
        .filter(Boolean)
        .map((raw) => normalizeLineCode(raw).id),
    ),
  ].slice(0, 12)

  const query =
    normalizedIds.length > 0 ? `?lines=${encodeURIComponent(normalizedIds.join(','))}` : ''

  try {
    const res = await fetchWithTimeout(
      `${workerUrl}/ceturb/schedules/bulk${query}`,
      { method: 'GET', headers: { Accept: 'application/json' } },
      fetcher,
    )
    if (!res.ok) return {}
    const json = await safeReadJson<{
      schedulesByLine?: Record<
        string,
        { schedules?: unknown; observations?: unknown; source?: unknown }
      >
      source?: unknown
    }>(res)
    const map = json?.schedulesByLine
    if (!map || typeof map !== 'object') return {}

    const out: Record<string, CeturbLineScheduleBundle> = {}
    for (const [rawKey, entry] of Object.entries(map)) {
      if (!entry || !Array.isArray(entry.schedules)) continue
      const { id } = normalizeLineCode(rawKey)
      const storageKey = `${STORAGE_KEY_SCHED_PREFIX}${id}`
      const existing = readStorageJson<CeturbLineScheduleBundle>(storageKey)
      const bundle = normalizeScheduleBundle(
        id,
        entry.schedules as CeturbScheduleRaw[],
        Array.isArray(entry.observations) ? (entry.observations as CeturbObservationRaw[]) : [],
        existing?.lineName ?? '',
        nowMs,
      )
      bundle.source =
        typeof entry.source === 'string'
          ? entry.source
          : typeof json?.source === 'string'
            ? json.source
            : undefined
      if (hasAnyScheduleDepartures(bundle)) {
        writeStorageJson(storageKey, bundle)
        out[id] = bundle
      }
    }
    return out
  } catch {
    return {}
  }
}

/**
 * 3. `fetchItinerary(lineId)`: Busca o itinerário rua a rua (Ida e Volta) da linha
 * priorizando `api.partidas` via Worker com fallback para `api.onibus` e preservação do `localStorage`.
 */
export async function fetchItinerary(
  lineId: string,
  options: CeturbServiceOptions & { lineName?: string } = {},
): Promise<CeturbLineItineraryBundle> {
  const fetcher = options.fetcher ?? fetch
  const nowMs = Date.now()
  const { id, code } = normalizeLineCode(lineId)
  const storageKey = `${STORAGE_KEY_ITIN_PREFIX}${id}`
  const existingCached = readStorageJson<CeturbLineItineraryBundle>(storageKey)

  if (
    !options.forceRefresh &&
    existingCached &&
    existingCached.lineId === id &&
    hasAnyItineraryStops(existingCached) &&
    nowMs - existingCached.fetchedAt < LOCAL_ITIN_TTL_MS
  ) {
    return { ...existingCached, fromCache: true }
  }

  const workerUrl = getWorkerBaseUrl(options.workerBaseUrl)
  let rawItinerary: CeturbItineraryRaw[] | null = null
  let source: string | undefined
  let upstreamStale = false

  if (workerUrl) {
    try {
      const res = await fetchWithTimeout(
        `${workerUrl}/ceturb/itinerary?line=${encodeURIComponent(id)}`,
        { method: 'GET', headers: { Accept: 'application/json' } },
        fetcher,
      )
      if (res.ok) {
        const json = await safeReadJson<{ itinerary?: unknown; source?: unknown; stale?: unknown }>(res)
        if (Array.isArray(json?.itinerary)) {
          rawItinerary = json.itinerary as CeturbItineraryRaw[]
          source = typeof json?.source === 'string' ? json.source : undefined
          upstreamStale = json?.stale === true
        }
      }
    } catch {
      // Fallback direto
    }
  }

  if (!rawItinerary) {
    try {
      const parsedCode = extractNumericBaseAndSuffix(code)
      if (parsedCode.numericBase) {
        const itinUrl = `${DIRECT_CETURB_ONIBUS_URL}/api/BuscaItinerarios/${encodeURIComponent(parsedCode.numericBase)}`
        const res = await fetchWithTimeout(
          itinUrl,
          { method: 'GET', headers: { Accept: 'application/json' } },
          fetcher,
        )
        if (res.ok) {
          const json = await safeReadJson<unknown>(res)
          if (Array.isArray(json)) {
            rawItinerary = json as CeturbItineraryRaw[]
            source = 'ceturb-onibus-direct'
          }
        }
      }
    } catch {
      // Fallback cache
    }
  }

  if (rawItinerary) {
    const bundle = normalizeItineraryBundle(
      id,
      rawItinerary,
      options.lineName ?? existingCached?.lineName ?? '',
      nowMs,
    )
    if (source) bundle.source = source
    if (upstreamStale) bundle.stale = true

    if (!hasAnyItineraryStops(bundle) && hasAnyItineraryStops(existingCached)) {
      return { ...existingCached!, fromCache: true, stale: true }
    }

    if (hasAnyItineraryStops(bundle)) {
      writeStorageJson(storageKey, bundle)
    }
    return bundle
  }

  if (existingCached) {
    return { ...existingCached, fromCache: true, stale: true }
  }

  throw new Error(`Não foi possível carregar o itinerário da linha ${code}.`)
}

/**
 * 4. `fetchTemporalIntegration()`: Consulta regras e matriz de conexões de integração temporal.
 */
export async function fetchTemporalIntegration(
  options: CeturbServiceOptions = {},
): Promise<IntegracaoTemporalPITGrid[]> {
  const fetcher = options.fetcher ?? fetch
  const nowMs = Date.now()

  if (!options.forceRefresh) {
    const cached = readStorageJson<{ items: IntegracaoTemporalPITGrid[]; savedAt: number }>(
      STORAGE_KEY_INTEGRATIONS,
    )
    if (cached && Array.isArray(cached.items) && cached.items.length > 0) {
      if (nowMs - cached.savedAt < LOCAL_LINES_TTL_MS) {
        return cached.items
      }
    }
  }

  const workerUrl = getWorkerBaseUrl(options.workerBaseUrl)
  if (workerUrl) {
    try {
      const res = await fetchWithTimeout(
        `${workerUrl}/ceturb/integrations`,
        { method: 'GET', headers: { Accept: 'application/json' } },
        fetcher,
      )
      if (res.ok) {
        const json = await safeReadJson<{ integrations?: unknown }>(res)
        if (Array.isArray(json?.integrations) && json.integrations.length > 0) {
          const items = json.integrations as IntegracaoTemporalPITGrid[]
          writeStorageJson(STORAGE_KEY_INTEGRATIONS, { items, savedAt: nowMs })
          return items
        }
      }
    } catch {
      // Usa cache ou fallback
    }
  }

  const stale = readStorageJson<{ items: IntegracaoTemporalPITGrid[]; savedAt: number }>(
    STORAGE_KEY_INTEGRATIONS,
  )
  if (stale && Array.isArray(stale.items) && stale.items.length > 0) {
    return stale.items
  }

  return FALLBACK_TEMPORAL_INTEGRATIONS
}

/**
 * 5. `fetchFares()`: Consulta tabela tarifária atualizada (Transcol, Aquaviário, Bike GV e SITRIP).
 * Preserva o estado em cache no `localStorage` caso o Worker/upstream retorne `5xx`/`503`.
 */
export async function fetchFares(
  options: CeturbServiceOptions & { origin?: string; destination?: string } = {},
): Promise<CeturbFareBundle> {
  const fetcher = options.fetcher ?? fetch
  const nowMs = Date.now()
  const hasOdFilter = Boolean(options.origin?.trim() && options.destination?.trim())
  const cached = !hasOdFilter
    ? readStorageJson<{ bundle: CeturbFareBundle; savedAt: number }>(STORAGE_KEY_FARES)
    : null

  if (!options.forceRefresh && cached && cached.bundle && Array.isArray(cached.bundle.modals)) {
    if (nowMs - cached.savedAt < LOCAL_LINES_TTL_MS) {
      return cached.bundle
    }
  }

  const workerUrl = getWorkerBaseUrl(options.workerBaseUrl)
  if (workerUrl) {
    try {
      const params = hasOdFilter
        ? `?origem=${encodeURIComponent(options.origin!.trim())}&destino=${encodeURIComponent(options.destination!.trim())}`
        : ''
      const res = await fetchWithTimeout(
        `${workerUrl}/ceturb/fares${params}`,
        { method: 'GET', headers: { Accept: 'application/json' } },
        fetcher,
      )
      if (res.ok) {
        const json = await safeReadJson<CeturbFareBundle>(res)
        if (json && Array.isArray(json.modals) && json.modals.length > 0) {
          if (!hasOdFilter) {
            writeStorageJson(STORAGE_KEY_FARES, { bundle: json, savedAt: nowMs })
          }
          return json
        }
      }
    } catch {
      // Usa cache salvo ou fallback
    }
  }

  if (cached && cached.bundle && Array.isArray(cached.bundle.modals) && cached.bundle.modals.length > 0) {
    return cached.bundle
  }

  return FALLBACK_FARES
}

const TRANSCOL_FARE_WEEKDAY = 5.1
const TRANSCOL_FARE_SUNDAY = 4.5
const TRANSCOL_FARE_STUDENT = 2.55
const BIKE_GV_FARE = 2.55
const INTEGRATED_BUS_CATEGORIES = new Set<CeturbModalCategory>([
  'transcol',
  'alimentadora',
  'municipal',
  'aquaviario',
])

function roundCurrency(value: number): number {
  return Math.round(value * 100) / 100
}

function getLegBasePrice(
  leg: FareLegInput,
  dayType: CeturbDayTab,
  paymentMethod: FarePaymentMethod,
): number {
  if (leg.category === 'bikegv') return BIKE_GV_FARE
  if (leg.category === 'seletivo') return roundCurrency(leg.customFare ?? TRANSCOL_FARE_WEEKDAY)
  if (dayType === 'domingo') return TRANSCOL_FARE_SUNDAY
  if (paymentMethod === 'estudante') return TRANSCOL_FARE_STUDENT
  return TRANSCOL_FARE_WEEKDAY
}

/**
 * Calcula tarifa exata Ceturb-ES / Cartão GV considerando:
 * - Tarifa única integrada (R$ 5,10 Seg–Sáb | R$ 4,50 Domingos c/ Cartão GV | R$ 2,55 Estudante)
 * - Integração física gratuita nos 10 Terminais Urbanos
 * - Integração temporal/modal com Cartão GV (até 2 integrações / 3 embarques em 90 min,
 *   incluindo Transcol, linhas municipais integradas e Aquaviário GV)
 * - Sem cobrança dupla indevida quando há integração válida.
 */
export function calculateIntegratedFare(
  legs: FareLegInput[],
  options: {
    dayType?: CeturbDayTab
    paymentMethod?: FarePaymentMethod
  } = {},
): FareBreakdown {
  const dayType = options.dayType ?? getActiveDayTabForDate(new Date())
  const paymentMethod = options.paymentMethod ?? 'cartao-gv'
  const safeLegs: FareLegInput[] = legs.length > 0 ? legs : [{ category: 'transcol' }]

  const breakdown: FareLegBreakdown[] = []
  let baseFare = 0
  let finalFare = 0
  let integrationCount = 0
  let hasActiveIntegratedAnchor = false
  let hasTerminalTransfer = false
  let hasTemporalTransfer = false
  let hasAquaviarioTransfer = false
  let hasUnintegratedExtra = false
  let sundayStudentNotice = false

  for (let i = 0; i < safeLegs.length; i++) {
    const leg = safeLegs[i]
    const isIntegratedModal = INTEGRATED_BUS_CATEGORIES.has(leg.category)
    const legBase = getLegBasePrice(leg, dayType, paymentMethod)
    if (dayType === 'domingo' && paymentMethod === 'estudante' && isIntegratedModal) {
      sundayStudentNotice = true
    }

    baseFare = roundCurrency(baseFare + legBase)

    if (!isIntegratedModal) {
      finalFare = roundCurrency(finalFare + legBase)
      breakdown.push({
        order: i + 1,
        category: leg.category,
        lineCode: leg.lineCode,
        basePrice: legBase,
        chargedPrice: legBase,
        discountApplied: 0,
        reason:
          leg.category === 'bikegv'
            ? 'Bike GV (tarifa dedicada R$ 2,55)'
            : 'Serviço diferenciado sem integração tarifária automática',
      })
      continue
    }

    if (!hasActiveIntegratedAnchor) {
      hasActiveIntegratedAnchor = true
      finalFare = roundCurrency(finalFare + legBase)
      breakdown.push({
        order: i + 1,
        category: leg.category,
        lineCode: leg.lineCode,
        basePrice: legBase,
        chargedPrice: legBase,
        discountApplied: 0,
        reason:
          dayType === 'domingo'
            ? '1º embarque · tarifa promocional de domingo (Cartão GV)'
            : paymentMethod === 'estudante'
              ? '1º embarque · meia-passagem estudantil'
              : '1º embarque · tarifa única integrada',
      })
      continue
    }

    const viaTerminal = leg.viaTerminal === true
    const windowMinutes = leg.minutesSinceFirstBoarding ?? 45
    const cardSupportsTemporal = paymentMethod === 'cartao-gv' || paymentMethod === 'estudante'
    const withinLimit = integrationCount < 2
    const canIntegrateTemporal =
      cardSupportsTemporal &&
      !leg.isSameLineReturn &&
      windowMinutes <= 90

    if ((viaTerminal || canIntegrateTemporal) && withinLimit) {
      integrationCount += 1
      if (viaTerminal) hasTerminalTransfer = true
      else hasTemporalTransfer = true
      if (leg.category === 'aquaviario' || safeLegs[i - 1]?.category === 'aquaviario') {
        hasAquaviarioTransfer = true
      }

      breakdown.push({
        order: i + 1,
        category: leg.category,
        lineCode: leg.lineCode,
        basePrice: legBase,
        chargedPrice: 0,
        discountApplied: legBase,
        reason: viaTerminal
          ? 'Integração física gratuita no terminal (sem 2ª passagem)'
          : leg.category === 'aquaviario'
            ? 'Integração modal Aquaviário ↔ Transcol gratuita (90 min Cartão GV)'
            : 'Integração temporal gratuita via Cartão GV (até 90 min)',
      })
    } else {
      hasUnintegratedExtra = true
      finalFare = roundCurrency(finalFare + legBase)
      let reason = 'Nova passagem cobrada'
      if (!withinLimit) {
        reason = 'Limite de 2 integrações gratuitas por viagem atingido'
      } else if (leg.isSameLineReturn) {
        reason = 'Retorno imediato na mesma linha não gera integração gratuita'
      } else if (windowMinutes > 90) {
        reason = 'Janela temporal acima de 90 min fora de terminal'
      } else if (!cardSupportsTemporal) {
        reason = 'Fora do terminal, NFC/QR avulso cobra nova tarifa (use Cartão GV para isenção)'
      }
      breakdown.push({
        order: i + 1,
        category: leg.category,
        lineCode: leg.lineCode,
        basePrice: legBase,
        chargedPrice: legBase,
        discountApplied: 0,
        reason,
      })
    }
  }

  const integrationDiscount = roundCurrency(Math.max(0, baseFare - finalFare))
  const integrationApplied = integrationDiscount > 0

  let integrationType: FareBreakdown['integrationType'] = 'direto'
  if (safeLegs.length > 1) {
    if (!integrationApplied) integrationType = 'sem-integracao'
    else if (hasAquaviarioTransfer) integrationType = 'modal-aquaviario'
    else if (hasTerminalTransfer && hasTemporalTransfer) integrationType = 'misto'
    else if (hasTerminalTransfer) integrationType = 'terminal'
    else integrationType = 'temporal'
  }

  const notes: string[] = []
  if (safeLegs.length === 1) {
    notes.push('Viagem direta em embarque único.')
  } else if (integrationApplied && !hasUnintegratedExtra) {
    notes.push(
      hasTerminalTransfer && !hasTemporalTransfer
        ? 'Integração física no terminal aplicada: você paga apenas 1 passagem.'
        : hasAquaviarioTransfer
          ? 'Integração Cartão GV entre Aquaviário e Transcol aplicada (até 90 min): sem cobrança dupla.'
          : 'Integração temporal Cartão GV (até 90 min) aplicada: sem cobrança dupla.',
    )
  } else if (integrationApplied && hasUnintegratedExtra) {
    notes.push('Integração parcial aplicada nos trechos elegíveis.')
  } else {
    notes.push('Trechos sem regra de integração gratuita entre si.')
  }
  if (sundayStudentNotice) {
    notes.push('Cartão Escolar não opera em domingos comuns (salvo Enem); considerada tarifa cidadã de domingo (R$ 4,50).')
  }

  return {
    baseFare,
    integrationDiscount,
    finalFare,
    integrationApplied,
    integrationType,
    dayType,
    paymentMethod,
    explanation: notes.join(' '),
    legs: breakdown,
  }
}

const ROUTE_PLACE_ALIASES: Record<string, string[]> = {
  ifes: ['av. vitoria', 'jucutuquara', '500', '503', '504', '506', '509', '515', '572', '101', '112', '73s'],
  ufes: ['fernando ferrari', 'goiabeiras', '501', '503', '504', '506', '507', '508', '520'],
  'praca do papa': ['0401', '0402', 'praca do papa', 'enseada', '500', '508', '515', '520'],
  prainha: ['0402', '0403', 'prainha', '500', '507', '514'],
  'porto de santana': ['0401', '0403', 'porto de santana'],
  rodoviaria: ['0401', '0403', 'rodoviaria', '101', '112', '122'],
  centro: ['beira mar', 'centro', '500', '505', '509', '515', '103', '112', '73n', '73s'],
  camburi: ['camburi', '501', '503', '505', '510', '560', '572'],
  'praia do canto': ['reta da penha', '3a ponte', '500', '507', '508', '520'],
  'campo grande': ['campo grande', '509', '526', '535', '591'],
}

function findLinesForPlace(
  placeQuery: string,
  lines: CeturbLine[],
  corridors: Record<string, string[]> | null,
): { matchedLines: CeturbLine[]; matchedHubName?: string } {
  const normQuery = removeAccents(placeQuery.trim())
  const normVia = normalizeViaName(placeQuery)
  const matched = new Map<string, CeturbLine>()
  const add = (l: CeturbLine) => {
    if (!matched.has(l.id)) matched.set(l.id, l)
  }

  // 1. Checa Terminais / Estações GV
  let matchedHubName: string | undefined
  const hub = GV_TERMINAL_HUBS.find((h) =>
    h.searchAliases.some((alias) => normQuery.includes(alias) || alias.includes(normQuery)),
  )
  if (hub) {
    matchedHubName = hub.shortName
    for (const l of getCeturbLinesForTerminalHub(hub, lines)) add(l)
  }

  // 2. Busca padrão no catálogo de linhas
  for (const l of filterLines(lines, placeQuery)) add(l)

  // 3. Expansão por polos conhecidos (Ifes, UFES, Praça do Papa, etc.)
  for (const [aliasKey, tokens] of Object.entries(ROUTE_PLACE_ALIASES)) {
    if (normQuery.includes(aliasKey)) {
      for (const l of lines) {
        const lineNorm = removeAccents(`${l.code} ${l.id} ${l.name}`)
        if (tokens.some((t) => lineNorm.includes(t))) add(l)
      }
    }
  }

  // 4. Índice oficial de logradouros Ceturb (se carregado)
  if (corridors && normVia.length >= 4) {
    const byCode = new Map(lines.map((l) => [l.code.toUpperCase(), l]))
    for (const [street, codes] of Object.entries(corridors)) {
      if (street.includes(normVia) || normVia.includes(street)) {
        for (const c of codes) {
          const line = byCode.get(c.toUpperCase())
          if (line) add(line)
        }
      }
    }
  }

  return { matchedLines: [...matched.values()], matchedHubName }
}

/**
 * 6. `calculateRoute(origin, destination)`: Motor de rotas Ceturb-ES com comparação de trajetos
 * (direto, via terminal, temporal Cartão GV e Aquaviário) e cálculo exato de tarifa integrada.
 */
export async function calculateRoute(
  origin: string,
  destination: string,
  options: {
    availableLines?: CeturbLine[]
    dayType?: CeturbDayTab
    paymentMethod?: FarePaymentMethod
  } = {},
): Promise<RouteCalculationResult> {
  const cleanOrigin = origin.trim()
  const cleanDest = destination.trim()
  if (!cleanOrigin || !cleanDest) {
    throw new Error('Informe o ponto de origem e o destino para simular a rota.')
  }

  const lines =
    options.availableLines && options.availableLines.length > 0
      ? options.availableLines
      : await fetchLines()
  const corridors = corridorsAssetCache?.corridors ?? null
  const dayType = options.dayType ?? getActiveDayTabForDate(new Date())
  const paymentMethod = options.paymentMethod ?? 'cartao-gv'

  const originRes = findLinesForPlace(cleanOrigin, lines, corridors)
  const destRes = findLinesForPlace(cleanDest, lines, corridors)

  const originSet = new Set(originRes.matchedLines.map((l) => l.id))
  const directLines = destRes.matchedLines.filter((l) => originSet.has(l.id))

  const routeOptions: RouteOption[] = []
  const suggestedDirectLines: RouteCalculationSuggestion[] = []

  // Opção 1: Linhas diretas (1 embarque)
  for (const line of directLines.slice(0, 3)) {
    const fareBreakdown = calculateIntegratedFare(
      [{ category: line.category, lineCode: line.code }],
      { dayType, paymentMethod },
    )
    const optionType = line.category === 'aquaviario' ? 'aquaviario' : 'direto'
    routeOptions.push({
      id: `direct-${line.id}`,
      type: optionType,
      title: `Direto na linha ${line.code}`,
      lines: [line],
      integrationWindowMinutes: 0,
      estimatedMinutes: 35,
      fareBreakdown,
      summary: `Embarque único de ${cleanOrigin} até ${cleanDest} sem troca de linha.`,
    })
    suggestedDirectLines.push({
      line,
      matchReason: `Atende ${cleanOrigin} e ${cleanDest} diretamente (${fareBreakdown.finalFare.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })})`,
    })
  }

  // Opção 2: Conexão via Terminal Urbano compartilhado (2 embarques, integração física grátis)
  const originSample = originRes.matchedLines.slice(0, 12)
  const destSample = destRes.matchedLines.slice(0, 12)
  for (const hub of GV_TERMINAL_HUBS) {
    if (routeOptions.length >= 5) break
    const hubLineIds = new Set(getCeturbLinesForTerminalHub(hub, lines).map((l) => l.id))
    const l1 = originSample.find((l) => hubLineIds.has(l.id) && !directLines.some((d) => d.id === l.id))
    const l2 = destSample.find((l) => hubLineIds.has(l.id) && l.id !== l1?.id)
    if (l1 && l2) {
      const fareBreakdown = calculateIntegratedFare(
        [
          { category: l1.category, lineCode: l1.code },
          { category: l2.category, lineCode: l2.code, viaTerminal: hub.kind !== 'aquaviario' },
        ],
        { dayType, paymentMethod },
      )
      routeOptions.push({
        id: `hub-${hub.id}-${l1.id}-${l2.id}`,
        type: hub.kind === 'aquaviario' ? 'aquaviario' : 'terminal',
        title: `${l1.code} → ${l2.code} via ${hub.shortName}`,
        lines: [l1, l2],
        transferHub: hub.shortName,
        integrationWindowMinutes: 90,
        estimatedMinutes: 48,
        fareBreakdown,
        summary:
          hub.kind === 'aquaviario'
            ? `Conexão modal na ${hub.shortName} com Cartão GV (janela 90 min).`
            : `Integração física gratuita dentro do ${hub.name} (sem pagar 2ª passagem).`,
      })
      if (suggestedDirectLines.length < 5) {
        suggestedDirectLines.push({
          line: l1,
          matchReason: `Conexão com ${l2.code} via ${hub.shortName} (tarifa integrada)`,
        })
      }
    }
  }

  // Opção 3: Integração Temporal Cartão GV (90 min fora dos terminais)
  if (routeOptions.length < 5 && originSample.length > 0 && destSample.length > 0) {
    const l1 = originSample[0]
    const l2 = destSample.find((l) => l.id !== l1.id) ?? destSample[0]
    if (l1 && l2 && l1.id !== l2.id && !routeOptions.some((o) => o.lines.map((x) => x.id).join(',') === `${l1.id},${l2.id}`)) {
      const fareBreakdown = calculateIntegratedFare(
        [
          { category: l1.category, lineCode: l1.code },
          { category: l2.category, lineCode: l2.code, viaTerminal: false, minutesSinceFirstBoarding: 40 },
        ],
        { dayType, paymentMethod },
      )
      routeOptions.push({
        id: `temporal-${l1.id}-${l2.id}`,
        type: 'temporal',
        title: `${l1.code} + ${l2.code} · Integração Temporal`,
        lines: [l1, l2],
        integrationWindowMinutes: 90,
        estimatedMinutes: 45,
        fareBreakdown,
        summary: 'Troca de linha em corredor integrado com Cartão GV dentro de 90 min.',
      })
      if (suggestedDirectLines.length < 5) {
        suggestedDirectLines.push({
          line: l1,
          matchReason: 'Conexão via Terminal Urbano ou Integração Temporal (90 min Cartão GV)',
        })
      }
    }
  }

  if (suggestedDirectLines.length === 0) {
    for (const l of [...originSample.slice(0, 2), ...destSample.slice(0, 2)]) {
      if (!suggestedDirectLines.some((s) => s.line.id === l.id)) {
        suggestedDirectLines.push({
          line: l,
          matchReason: 'Conexão via Terminal Urbano ou Integração Temporal (90 min Cartão GV)',
        })
      }
    }
  }

  const primaryFare =
    routeOptions[0]?.fareBreakdown ??
    calculateIntegratedFare([{ category: 'transcol' }], { dayType, paymentMethod })

  return {
    origin: cleanOrigin,
    destination: cleanDest,
    status: 'preview',
    engineMessage:
      directLines.length > 0
        ? `${directLines.length} linha(s) direta(s) e opções com integração sem cobrança dupla:`
        : 'Opções integradas via terminal ou Cartão GV (sem cobrança dupla dentro da regra):',
    suggestedDirectLines: suggestedDirectLines.slice(0, 5),
    routeOptions: routeOptions.slice(0, 5),
    fareSummary: primaryFare,
    estimatedIntegrationMinutes: 90,
    calculatedAt: Date.now(),
  }
}
