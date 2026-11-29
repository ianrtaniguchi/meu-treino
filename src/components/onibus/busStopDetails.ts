import type { BusStop, BusStopLine, BusStopSchedule } from '../../data/types'
import type { GeocontrolJson } from '../../services/ceturbService'
import type { CeturbLine, CeturbLineScheduleBundle } from '../../types/ceturb'
import { busStopDistanceMeters } from './busStopViewport'

export interface GeocontrolStopCandidate {
  id: number
  ref?: string
  latitude?: number
  longitude?: number
}

export interface GeocontrolEstimate {
  lineId?: string
  lineName?: string
  minutes: number
}

function isRecord(value: GeocontrolJson): value is Record<string, GeocontrolJson> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function normalizeKey(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '')
}

export function normalizeLineRef(value: string): string {
  const normalized = value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
  return normalized.replace(/^0+(?=\d)/, '')
}

function scalarField(record: Record<string, GeocontrolJson>, keys: string[]): string {
  const wanted = new Set(keys.map(normalizeKey))
  for (const [key, value] of Object.entries(record)) {
    if (wanted.has(normalizeKey(key)) && (typeof value === 'string' || typeof value === 'number')) {
      return String(value).trim()
    }
  }
  return ''
}

export function getOsmBusStopLines(stop: BusStop, lines: CeturbLine[]): BusStopLine[] {
  const refs = new Map<string, string>()
  for (const rawRef of stop.routeRefs) {
    const ref = rawRef.trim()
    const normalized = normalizeLineRef(ref)
    if (normalized && !refs.has(normalized)) refs.set(normalized, ref)
  }

  return [...refs].map(([normalized, ref]) => {
    const line = lines.find(
      (candidate) =>
        normalizeLineRef(candidate.code) === normalized ||
        normalizeLineRef(candidate.id) === normalized,
    )
    return {
      id: `osm:${normalized}`,
      name: line?.name || `Linha ${ref}`,
      ref: line?.code || ref,
      ...(line ? { operator: line.category } : {}),
    }
  })
}

export function mergeBusStopLines(...groups: BusStopLine[][]): BusStopLine[] {
  const merged = new Map<string, BusStopLine>()
  for (const line of groups.flat()) {
    const key = normalizeLineRef(line.ref || line.id)
    if (!key) continue
    const current = merged.get(key)
    merged.set(key, current ? { ...current, ...line } : line)
  }
  return [...merged.values()]
}

export function matchesGeocontrolStop(
  stop: BusStop,
  candidate: GeocontrolStopCandidate,
  maxDistanceMeters = 40,
): boolean {
  const refId = stop.ref ? Number(stop.ref) : Number.NaN
  if (
    Number.isSafeInteger(refId) &&
    refId > 0 &&
    (candidate.id === refId || candidate.ref === stop.ref)
  ) return true
  if (candidate.latitude === undefined || candidate.longitude === undefined) return false
  return busStopDistanceMeters(
    { lat: stop.lat, lon: stop.lon },
    { lat: candidate.latitude, lon: candidate.longitude },
  ) <= maxDistanceMeters
}

function estimateMinutes(value: GeocontrolJson, key: string): number | null {
  if (typeof value === 'number') {
    if (/minut|minute|eta/i.test(key)) {
      return Number.isFinite(value) && value >= 0 ? Math.round(value) : null
    }
    if (/previsao|estimativa|tempo/i.test(key) && Number.isFinite(value) && value >= 0 && value <= 300) {
      return Math.round(value)
    }
    return null
  }
  if (typeof value !== 'string') return null
  const text = value.trim()
  const explicitMinutes = /minut|minute|(^|[^a-z])min([^a-z]|$)/i.test(key)
  const match = text.match(/(\d+(?:[.,]\d+)?)\s*(?:min(?:uto)?s?|m\b)?/i)
  if (!match || (!explicitMinutes && !/(?:minut|minute|\d\s*min\b|(^|\s)min(?:\s|$))/i.test(text))) {
    return null
  }
  const minutes = Number(match[1].replace(',', '.'))
  return Number.isFinite(minutes) && minutes >= 0 ? Math.round(minutes) : null
}

/**
 * Extrai estimativas ao vivo em minutos das respostas da Geocontrol.
 * Nota: os endpoints Geocontrol não são documentados publicamente e o formato
 * dos campos pode mudar; em falha ou recurso desligado o painel degrada sem erro.
 */
export function getGeocontrolEstimates(value: GeocontrolJson): GeocontrolEstimate[] {
  const estimates: GeocontrolEstimate[] = []
  const visit = (item: GeocontrolJson) => {
    if (Array.isArray(item)) {
      item.forEach(visit)
      return
    }
    if (!isRecord(item)) return

    const minuteKeys = new Set([
      'minutos',
      'previsaominutos',
      'tempominutos',
      'minutes',
      'etaminutes',
      'previsao',
      'estimativa',
      'tempoestimado',
      'tempo',
      'arrivalestimate',
    ])
    let minutes: number | null = null
    for (const [key, field] of Object.entries(item)) {
      const normalizedKey = normalizeKey(key)
      if (!minuteKeys.has(normalizedKey)) continue
      minutes = estimateMinutes(field, key)
      if (minutes !== null) break
    }

    if (minutes !== null) {
      const lineId = scalarField(item, ['codigoLinha', 'linha', 'lineId', 'refLinha'])
      const lineName = scalarField(item, ['nomeLinha', 'descricaoLinha', 'lineName'])
      estimates.push({
        ...(lineId ? { lineId } : {}),
        ...(lineName ? { lineName } : {}),
        minutes,
      })
    }
    Object.values(item).forEach(visit)
  }
  visit(value)

  return [...new Map(estimates.map((estimate) => [
    `${normalizeLineRef(estimate.lineId || estimate.lineName || '')}:${estimate.minutes}`,
    estimate,
  ])).values()]
}

const COLLECTION_KEYS = new Set(['dados', 'data', 'resultado', 'resultados', 'items', 'rows', 'pontos', 'pontosdeparada'])
const LINE_COLLECTION_KEYS = new Set(['linhas', 'lines', 'linhasassociadas', 'linhasprogramadas'])
const SCHEDULE_COLLECTION_KEYS = new Set([
  'horariosprogramados',
  'horarioprogramado',
  'quadrohorario',
  'horariosprogramadosdoponto',
  'programmedschedules',
  'scheduledtimes',
])

function collectNamedCollections(
  value: GeocontrolJson,
  names: Set<string>,
  found: GeocontrolJson[] = [],
): GeocontrolJson[] {
  if (Array.isArray(value)) {
    for (const child of value) collectNamedCollections(child, names, found)
    return found
  }
  if (!isRecord(value)) return found

  for (const [key, nested] of Object.entries(value)) {
    const normalizedKey = normalizeKey(key)
    if (names.has(normalizedKey)) {
      found.push(nested)
    } else if (COLLECTION_KEYS.has(normalizedKey) && typeof nested === 'object' && nested !== null) {
      collectNamedCollections(nested, names, found)
    }
  }
  return found
}

function collectionRecords(collections: GeocontrolJson[]): GeocontrolJson[] {
  return collections.flatMap((collection) =>
    Array.isArray(collection) ? collection : [collection],
  )
}

export function getGeocontrolBusStopLines(value: GeocontrolJson): BusStopLine[] {
  const records = collectionRecords(collectNamedCollections(value, LINE_COLLECTION_KEYS))
  const lines = records.flatMap((entry): BusStopLine[] => {
    if (typeof entry === 'string' || typeof entry === 'number') {
      const ref = String(entry).trim()
      return ref ? [{ id: `geocontrol:${normalizeLineRef(ref)}`, name: `Linha ${ref}`, ref }] : []
    }
    if (!isRecord(entry)) return []

    const ref = scalarField(entry, ['ref', 'codigoLinha', 'numeroLinha', 'codigo', 'linha'])
    const name = scalarField(entry, ['nome', 'nomeLinha', 'descricaoLinha', 'descricao'])
    if (!ref && !name) return []
    const identifier = ref || name
    return [{
      id: `geocontrol:${normalizeLineRef(identifier)}`,
      name: name || `Linha ${identifier}`,
      ...(ref ? { ref } : {}),
    }]
  })
  return mergeBusStopLines(lines)
}

export function getGeocontrolProgrammedSchedules(value: GeocontrolJson): BusStopSchedule[] {
  const collections = collectNamedCollections(value, SCHEDULE_COLLECTION_KEYS)
  const schedules = collectionRecords(collections).flatMap((entry): BusStopSchedule[] => {
    const time =
      typeof entry === 'string' || typeof entry === 'number'
        ? String(entry).trim()
        : isRecord(entry)
          ? scalarField(entry, ['hora', 'horario', 'horaSaida', 'time', 'departureTime'])
          : ''
    if (!/^(?:[01]?\d|2[0-3]):[0-5]\d$/.test(time)) return []
    const lineId = isRecord(entry) ? scalarField(entry, ['codigoLinha', 'linha', 'lineId']) : ''
    const direction = isRecord(entry) ? scalarField(entry, ['sentido', 'direcao', 'destino']) : ''
    return [{
      time: time.length === 4 ? `0${time}` : time,
      ...(lineId ? { lineId } : {}),
      ...(direction ? { direction } : {}),
    }]
  })
  return [...new Map(schedules.map((schedule) => [
    `${schedule.time}:${schedule.lineId || ''}:${schedule.direction || ''}`,
    schedule,
  ])).values()]
}

export function getUpcomingCeturbSchedules(
  bundle: CeturbLineScheduleBundle,
  lineId: string,
  now = new Date(),
  limit = 5,
): BusStopSchedule[] {
  const dayTab = now.getDay() === 0 ? 'domingo' : now.getDay() === 6 ? 'sabado' : 'uteis'
  const currentMinutes = now.getHours() * 60 + now.getMinutes()
  return bundle.days[dayTab].terminals
    .flatMap((terminal) =>
      terminal.departures
        .filter((departure) => departure.minutesFromMidnight >= currentMinutes)
        .map((departure) => ({
          minutesFromMidnight: departure.minutesFromMidnight,
          schedule: {
            time: departure.time,
            lineId,
            terminalName: terminal.terminalName,
            ...(departure.noteCode ? { direction: departure.noteCode } : {}),
          } satisfies BusStopSchedule,
        })),
    )
    .sort(
      (first, second) =>
        first.minutesFromMidnight - second.minutesFromMidnight ||
        first.schedule.time.localeCompare(second.schedule.time),
    )
    .slice(0, limit)
    .map((entry) => entry.schedule)
}
