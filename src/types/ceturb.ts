/**
 * Tipagem forte baseada nos schemas reais das APIs oficiais da Ceturb-ES e Governo do ES:
 * 1) https://api.partidas.ceturb.es.gov.br/swagger/v1/swagger.json (+ controllers na raiz `/`)
 *    - /api/transcolquadrohorario/ObterTodosOsQuadrosDeHorarios
 *    - /api/transcolquadrohorario/ObterQuadrosDeHorariosPorCodigoLinha/{codigo_linha}
 *    - /api/aquaviarioquadrohorario/ObterTodosOsQuadrosDeHorarios
 *    - /api/aquaviarioquadrohorario/ObterQuadrosDeHorariosPorCodigoDeLinhaPorBuscaExata
 *    - /api/transcolitinerariotranscol/ObterItinerariosDoTranscol
 *    - /api/transcolitinerariotranscol/ObterItineariosPorLinhaPorBuscaExata
 *    - IntegracaoTemporalPITGrid (/api/transcolintegracaotemporal/ObterTodasAsIntegracoesTemporais)
 *    - SITRIPQuadroTarifario (/api/sitripquadrotarifario/RetornarQuadrosTarifariosDoSITRIP)
 * 2) https://api.onibus.ceturb.es.gov.br/openapi/v1.json
 *    - /api/ConsultaLinha
 *    - /api/BuscaHorarios/{id}
 *    - /api/BuscaHorarioObse/{id}
 *    - /api/BuscaItinerarios/{id}
 * 3) https://dados.es.gov.br/api/3/action/datastore_search (CKAN Ceturb-ES)
 */

// ---------- Schemas Brutos da API (api.onibus.ceturb.es.gov.br & normalizados pelo Worker) ----------

/** Resposta de `GET /api/ConsultaLinha?Tipo_Linha=T` */
export interface CeturbLineRaw {
  /** Código da linha com zero à esquerda (ex.: "0500", "0501", "0073", "073N", "0401") */
  Linha: string
  /** Descrição oficial da linha (ex.: "T. VILA VELHA / T. ITACIBÁ VIA 3ª PONTE") */
  Descricao: string
}

/** Resposta de `GET /api/BuscaHorarios/{id}` e contrato normalizado de `api.partidas` */
export interface CeturbScheduleRaw {
  /** Nome do terminal/estação de partida (ex.: "TERMINAL JACARAIPE", "PORTO DE SANTANA") */
  Desc_Terminal?: string
  desc_terminal?: string
  /** Descrição do grupo de dia (ex.: "DIAS ÚTEIS", "SÁBADO", "DOMINGOS", "ATÍPICOS ENTRE FERIADOS", "FERIADO") */
  Descricao_Hora?: string
  descricao_hora?: string
  /** Nome completo da linha */
  Descricao_Linha?: string
  descricao_linha?: string
  /** Data de início da vigência do quadro de horários (ex.: "12/08/2026") */
  Dt_Inicio?: string
  dt_inicio?: string
  /** Horário de partida no formato "HH:MM" (ex.: "05:15", "16:33") */
  Hora_Saida?: string
  hora_saida?: string
  /** Código da linha (ex.: "0501", "0401", "073N") */
  Linha?: string
  codigo_linha?: string
  /** Código numérico do tipo de dia: 1 = Dias Úteis, 2 = Sábado, 3 = Domingos, 4 = Atípicos, 11 = Feriado */
  TP_Horario?: number
  tp_horario?: number
  /** Sequência do terminal (1 = terminal principal, 2 = terminal secundário/retorno) */
  Terminal_Seq?: number
  terminal_seq?: number
  /** Letra de observação associada à partida (ex.: " ", "L", "W", "N", "S") */
  Tipo_Orientacao?: string
  tipo_orientacao?: string
  /** Descrição opcional de orientação embutida no registro da api.partidas */
  Descricao_Orientacao?: string
  descricao_orientacao?: string
}

/** Resposta de `GET /api/BuscaHorarioObse/{id}` */
export interface CeturbObservationRaw {
  /** Código de 1 caractere da observação (ex.: "L", "W", "N", "S") */
  Tipo_Orientacao?: string
  tipo_orientacao?: string
  /** Texto explicativo da observação (ex.: "VOLTA DIRETO DO T. JACARAÍPE PARA O POSTO COLISEU") */
  Descricao_Orientacao?: string
  descricao_orientacao?: string
}

/** Resposta de `GET /api/BuscaItinerarios/{id}` e `transcolitinerariotranscol` */
export interface CeturbItineraryRaw {
  /** Nome do logradouro/via (pode vir com espaços à direita na API original) */
  Desc_Via?: string
  desc_via?: string
  logradouro?: string
  /** Nome completo da linha */
  Descricao_Linha?: string
  descricao_linha?: string
  /** Código da linha */
  Linha?: string
  codigo_linha?: string
  /** Mensagem de status do processamento (ex.: "Processamento sem Erro") */
  Mensagem?: string
  /** Sentido da viagem: "I" = Ida, "V" = Volta */
  Sentido?: 'I' | 'V' | string
  sentido?: string
  /** Ordem numérica da via no trajeto */
  Sequencia?: number
  sequencia?: number
  /** Tipo de registro (ex.: "D") */
  Tipo?: string
}

// ---------- Schemas Brutos da API (api.partidas.ceturb.es.gov.br) ----------

/**
 * Schema `IntegracaoTemporalPITGrid` do `swagger/v1/swagger.json` (OpenAPI 3.0.4).
 * Nota: na especificação oficial OpenAPI 3.0.4, `linha1` e `linha2` são `string | null`
 * (aceitamos também `number` por compatibilidade retroativa com fixtures locais).
 */
export interface IntegracaoTemporalPITGrid {
  codigo: number
  linha1: string | number | null
  linha_origem: string | null
  linha_origem_completo: string | null
  tp_origem: string | null
  linha2: string | number | null
  linha_destino: string | null
  linha_destino_completo: string | null
  tp_destino: string | null
  local: string | null
  tempo_para_integracao: string | null
  tempo: string | null
  origem: string | null
  dt_atualizacao: string | null
}

export interface SitripFareSection {
  lineCode: string
  origin: string
  destination: string
  serviceType: string
  price: number
  company?: string
}

// ---------- Modelos Normalizados para a UI do PWA ----------

export type CeturbModalCategory =
  | 'transcol'
  | 'aquaviario'
  | 'bikegv'
  | 'alimentadora'
  | 'municipal'
  | 'seletivo'

export interface CeturbLine {
  /** Código original com 4 caracteres (ex.: "0500") */
  id: string
  /** Código curto exibido para o usuário sem zeros supérfluos (ex.: "500", "73N", "401") */
  code: string
  /** Nome limpo e legível da linha */
  name: string
  /** Modal / categoria inferida */
  category: CeturbModalCategory
}

export type CeturbDayTab = 'uteis' | 'sabado' | 'domingo'
export type CeturbExtraDayTab = 'feriados' | 'atipicos'
export type CeturbScheduleDayKey = CeturbDayTab | CeturbExtraDayTab

export interface CeturbDepartureSlot {
  /** Horário "HH:MM" */
  time: string
  /** Minutos desde 00:00 (0 a 1439+) para cálculo rápido do próximo ônibus */
  minutesFromMidnight: number
  /** Letra de observação opcional (ex.: "L", "W"), ou null quando normal */
  noteCode: string | null
}

export interface CeturbTerminalSchedule {
  terminalName: string
  terminalSeq: number
  departures: CeturbDepartureSlot[]
}

export interface CeturbDayScheduleGroup {
  dayTab: CeturbScheduleDayKey
  label: string
  terminals: CeturbTerminalSchedule[]
}

export interface CeturbObservation {
  code: string
  description: string
}

export interface CeturbLineScheduleBundle {
  lineId: string
  lineCode: string
  lineName: string
  effectiveDate: string | null
  days: Record<CeturbDayTab, CeturbDayScheduleGroup>
  extraDays?: Partial<Record<CeturbExtraDayTab, CeturbDayScheduleGroup>>
  observations: CeturbObservation[]
  fetchedAt: number
  fromCache?: boolean
  stale?: boolean
  source?: string
}

export interface CeturbStreetStop {
  sequence: number
  street: string
}

export interface CeturbLineItineraryBundle {
  lineId: string
  lineCode: string
  lineName: string
  ida: CeturbStreetStop[]
  volta: CeturbStreetStop[]
  fetchedAt: number
  fromCache?: boolean
  stale?: boolean
  source?: string
}

export interface CeturbFareModal {
  id: string
  modal: string
  category: 'Transcol' | 'Aquaviário' | 'Bike GV' | 'SITRIP' | 'Municipal'
  price: number
  studentPrice: number | null
  studentNote?: string
  integrationWindowMinutes: number
  paymentMethods: string[]
  notes: string
}

export interface CeturbFareBundle {
  updatedAt: string
  currency: string
  rulesSummary: string[]
  modals: CeturbFareModal[]
  sitripSections?: SitripFareSection[]
  source?: string
}

export type FarePaymentMethod = 'cartao-gv' | 'estudante' | 'cartao-nfc-qr'

export interface FareLegInput {
  category: CeturbModalCategory
  viaTerminal?: boolean
  minutesSinceFirstBoarding?: number
  customFare?: number
  lineCode?: string
  isSameLineReturn?: boolean
}

export interface FareLegBreakdown {
  order: number
  category: CeturbModalCategory
  lineCode?: string
  basePrice: number
  chargedPrice: number
  discountApplied: number
  reason: string
}

export interface FareBreakdown {
  baseFare: number
  integrationDiscount: number
  finalFare: number
  integrationApplied: boolean
  integrationType:
    | 'direto'
    | 'terminal'
    | 'temporal'
    | 'modal-aquaviario'
    | 'misto'
    | 'sem-integracao'
  dayType: CeturbDayTab
  paymentMethod: FarePaymentMethod
  explanation: string
  legs: FareLegBreakdown[]
}

export interface RouteCalculationSuggestion {
  line: CeturbLine
  matchReason: string
}

export interface RouteOption {
  id: string
  type: 'direto' | 'terminal' | 'temporal' | 'aquaviario'
  title: string
  lines: CeturbLine[]
  transferHub?: string
  integrationWindowMinutes: number
  estimatedMinutes: number
  fareBreakdown: FareBreakdown
  summary: string
}

export interface RouteCalculationResult {
  origin: string
  destination: string
  status: 'preview' | 'ready'
  engineMessage: string
  suggestedDirectLines: RouteCalculationSuggestion[]
  routeOptions?: RouteOption[]
  fareSummary?: FareBreakdown
  estimatedIntegrationMinutes: number
  calculatedAt: number
}

export interface GeocontrolItineraryInfo {
  itineraryId: number
  lineId?: string
  lineCode?: string
  lineName?: string
  direction?: string
  bandeira?: string
  coordinates?: Array<[number, number]>
}

export interface GeocontrolVehiclePosition {
  vehicleId: number
  prefix?: string
  plate?: string
  lineId?: string
  lineCode?: string
  itineraryId?: number
  direction?: string
  lat: number
  lon: number
  speed?: number
  bearing?: number
  updatedAtMs: number
  accessible?: boolean
  airConditioned?: boolean
}
