import type { BusStop, BusStopLine, BusStopSchedule } from '../../data/types'
import { findTerminalHubForStop, isPlatformRef, normalizeViaName } from '../../data/gvTerminals'
import type { GeocontrolJson } from '../../services/ceturbService'
import type { CeturbLine, CeturbLineScheduleBundle, GeocontrolItineraryInfo } from '../../types/ceturb'
import { busStopDistanceMeters } from './busStopViewport'

export interface GeocontrolStopCandidate {
  id: number
  ref?: string
  latitude?: number
  longitude?: number
  name?: string
  address?: string
  reference?: string
  direction?: string
}

export interface GeocontrolStopDetail extends GeocontrolStopCandidate {
  ref: string
  name: string
  address: string
  reference: string
  direction: string
}

export interface GeocontrolEstimate {
  lineId?: string
  lineName?: string
  direction?: string
  minutes: number
  itineraryId?: number
  vehicleId?: number
  prefix?: string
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
    const lineRef = normalizeLineRef(line.ref || line.id)
    if (!lineRef) continue
    const direction = line.direction || (/^linha\s/i.test(line.name) ? '' : line.name)
    const key = `${lineRef}:${normalizeKey(direction)}`
    const current = merged.get(key)
    merged.set(key, current ? { ...current, ...line } : line)
  }
  return [...merged.values()]
}

export function mergeGeocontrolEstimates(
  ...groups: GeocontrolEstimate[][]
): GeocontrolEstimate[] {
  const merged = new Map<string, GeocontrolEstimate>()
  for (const estimate of groups.flat()) {
    const line = normalizeLineRef(estimate.lineId || estimate.lineName || '')
    const direction = normalizeKey(estimate.direction || estimate.lineName || '')
    const key = `${line}:${direction}`
    const current = merged.get(key)
    if (!current || estimate.minutes < current.minutes) merged.set(key, estimate)
  }
  return [...merged.values()]
}

const STOP_COLLECTION_KEYS = new Set([
  'dados',
  'data',
  'resultados',
  'pontos',
  'pontosdeparada',
  'estimativas',
  'previsoes',
  'items',
  'rows',
])

function stopRecordsFrom(value: GeocontrolJson): Record<string, GeocontrolJson>[] {
  if (Array.isArray(value)) return value.filter(isRecord)
  if (!isRecord(value)) return []

  for (const [key, nested] of Object.entries(value)) {
    if (STOP_COLLECTION_KEYS.has(normalizeKey(key))) {
      const nestedRecords = stopRecordsFrom(nested)
      if (nestedRecords.length > 0) return nestedRecords
    }
  }
  return [value]
}

export function extractGeocontrolStopIds(value: GeocontrolJson): number[] {
  const ids = new Set<number>()
  const collect = (node: GeocontrolJson) => {
    if (typeof node === 'number') {
      if (Number.isSafeInteger(node) && node > 0) ids.add(node)
      return
    }
    if (Array.isArray(node)) {
      node.forEach(collect)
      return
    }
    if (!isRecord(node)) return
    for (const [key, nested] of Object.entries(node)) {
      if (STOP_COLLECTION_KEYS.has(normalizeKey(key))) {
        collect(nested)
      }
    }
  }
  collect(value)
  return [...ids]
}

export function extractGeocontrolStops(value: GeocontrolJson): GeocontrolStopDetail[] {
  return stopRecordsFrom(value)
    .map((record): GeocontrolStopDetail | null => {
      const idText = scalarField(record, [
        'idPontoDeParada',
        'pontoDeParadaId',
        'pontoId',
        'id',
        'codigo',
        'codigoPonto',
      ])
      const id = Number(idText)
      if (!Number.isSafeInteger(id) || id <= 0) return null
      const latitudeText = scalarField(record, ['latitude', 'lat', 'y']).replace(',', '.')
      const longitudeText = scalarField(record, ['longitude', 'lon', 'lng', 'long', 'x']).replace(',', '.')
      const latitude = latitudeText ? Number(latitudeText) : Number.NaN
      const longitude = longitudeText ? Number(longitudeText) : Number.NaN
      return {
        id,
        ref: scalarField(record, ['identificador', 'codigoPonto', 'codigo', 'ref', 'numeroPonto']),
        name:
          scalarField(record, ['nome', 'nomePonto', 'nomePontoDeParada', 'descricao']) ||
          `Ponto ${id}`,
        address: scalarField(record, ['endereco', 'logradouro', 'rua', 'localizacao']),
        reference: scalarField(record, ['referencia', 'pontoReferencia', 'complemento', 'bairro']),
        direction: scalarField(record, ['sentido', 'direcao', 'destino', 'descricaoSentido']),
        ...(Number.isFinite(latitude) && Math.abs(latitude) <= 90 ? { latitude } : {}),
        ...(Number.isFinite(longitude) && Math.abs(longitude) <= 180 ? { longitude } : {}),
      }
    })
    .filter((stop): stop is GeocontrolStopDetail => stop !== null)
}

function normalizePointCode(value: string): string {
  const clean = value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
  const m = clean.match(/^(\d{5,})[A-Z]$/)
  return m ? m[1] : clean
}

function matchesGeocontrolStopByRef(stop: BusStop, candidate: GeocontrolStopCandidate): boolean {
  const refText = stop.ref?.trim()
  if (!refText) return false
  const refId = Number(refText)
  if (Number.isSafeInteger(refId) && refId > 0 && candidate.id === refId) return true
  const candidateRef = candidate.ref?.trim()
  if (!candidateRef) return false
  return (
    candidateRef === refText ||
    normalizeLineRef(candidateRef) === normalizeLineRef(refText) ||
    normalizePointCode(candidateRef) === normalizePointCode(refText)
  )
}

export function matchesGeocontrolStop(
  stop: BusStop,
  candidate: GeocontrolStopCandidate,
  maxDistanceMeters = 100,
): boolean {
  if (matchesGeocontrolStopByRef(stop, candidate)) return true
  if (candidate.latitude === undefined || candidate.longitude === undefined) return false
  return busStopDistanceMeters(
    { lat: stop.lat, lon: stop.lon },
    { lat: candidate.latitude, lon: candidate.longitude },
  ) <= maxDistanceMeters
}

function compatibleText(first: string | null | undefined, second: string | null | undefined): boolean {
  const normalizedFirst = normalizeKey(first?.trim() || '')
  const normalizedSecond = normalizeKey(second?.trim() || '')
  if (!normalizedFirst || !normalizedSecond) return false
  return (
    normalizedFirst === normalizedSecond ||
    (Math.min(normalizedFirst.length, normalizedSecond.length) >= 4 &&
      (normalizedFirst.includes(normalizedSecond) || normalizedSecond.includes(normalizedFirst)))
  )
}

function hasCompatibleStopContext(stop: BusStop, candidate: GeocontrolStopCandidate): boolean {
  const osmPlaces = [stop.street, stop.name]
  const geocontrolPlaces = [candidate.address, candidate.name, candidate.reference]
  const placeMatches = osmPlaces.some((osmPlace) =>
    geocontrolPlaces.some((geocontrolPlace) => compatibleText(osmPlace, geocontrolPlace)),
  )
  const directionMatches = compatibleText(stop.direction, candidate.direction)
  return placeMatches || directionMatches
}

export function getClosestGeocontrolStopDistance(
  stop: BusStop,
  candidates: GeocontrolStopCandidate[],
): number | undefined {
  let closestDistance = Number.POSITIVE_INFINITY
  for (const candidate of candidates) {
    if (candidate.latitude === undefined || candidate.longitude === undefined) continue
    const distance = busStopDistanceMeters(
      { lat: stop.lat, lon: stop.lon },
      { lat: candidate.latitude, lon: candidate.longitude },
    )
    if (distance < closestDistance) closestDistance = distance
  }
  return Number.isFinite(closestDistance) ? closestDistance : undefined
}

export function selectBestGeocontrolStopMatch<T extends GeocontrolStopCandidate>(
  stop: BusStop,
  candidates: T[],
  maxDistanceMeters = 100,
): T | undefined {
  const refMatch = candidates.find((candidate) => matchesGeocontrolStopByRef(stop, candidate))
  if (refMatch) return refMatch

  let best: T | undefined
  let bestContextMatch = false
  let bestDistance = Number.POSITIVE_INFINITY
  for (const candidate of candidates) {
    if (candidate.latitude === undefined || candidate.longitude === undefined) continue
    const distance = busStopDistanceMeters(
      { lat: stop.lat, lon: stop.lon },
      { lat: candidate.latitude, lon: candidate.longitude },
    )
    if (distance > maxDistanceMeters) continue
    const contextMatch = hasCompatibleStopContext(stop, candidate)
    if (
      !best ||
      (contextMatch && !bestContextMatch) ||
      (contextMatch === bestContextMatch && distance < bestDistance)
    ) {
      best = candidate
      bestContextMatch = contextMatch
      bestDistance = distance
    }
  }
  return best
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

export function getGeocontrolServerTimestamp(value: GeocontrolJson): number | null {
  if (!isRecord(value)) return null
  for (const [key, field] of Object.entries(value)) {
    if (normalizeKey(key) === 'horariodoservidor' && typeof field === 'number' && Number.isFinite(field) && field > 0) {
      return field
    }
  }
  return null
}

/**
 * Extrai estimativas ao vivo em minutos das respostas da Geocontrol.
 * Resolve `itinerarioId` quando disponível em `itineraryIndex` e preserva `vehicleId`
 * para rastreamento ao vivo dos ônibus no mapa.
 */
export function getGeocontrolEstimates(
  value: GeocontrolJson,
  itineraryIndex?: ReadonlyMap<number, GeocontrolItineraryInfo>,
): GeocontrolEstimate[] {
  const estimates: GeocontrolEstimate[] = []
  const rootServerTime = getGeocontrolServerTimestamp(value)
  const visit = (item: GeocontrolJson, currentServerTime: number | null) => {
    if (Array.isArray(item)) {
      item.forEach((child) => visit(child, currentServerTime))
      return
    }
    if (!isRecord(item)) return

    const itemServerTime = getGeocontrolServerTimestamp(item) ?? currentServerTime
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

    if (minutes === null && itemServerTime !== null) {
      let originTimestamp: number | null = null
      for (const [key, field] of Object.entries(item)) {
        if (normalizeKey(key) === 'horarionaorigem' && typeof field === 'number' && Number.isFinite(field)) {
          originTimestamp = field
          break
        }
      }
      if (originTimestamp !== null) {
        minutes = Math.max(0, Math.round((originTimestamp - itemServerTime) / 60_000))
      }
    }

    if (minutes !== null) {
      const rawItineraryId = Number(scalarField(item, ['itinerarioId', 'idItinerario']))
      const itineraryId =
        Number.isSafeInteger(rawItineraryId) && rawItineraryId > 0 ? rawItineraryId : undefined
      const itinInfo = itineraryId !== undefined ? itineraryIndex?.get(itineraryId) : undefined

      const rawVehicleId = Number(scalarField(item, ['veiculoId', 'idVeiculo', 'veiculo']))
      const vehicleId =
        Number.isSafeInteger(rawVehicleId) && rawVehicleId > 0 ? rawVehicleId : undefined
      const prefix = scalarField(item, ['prefixo', 'numeroOrdem', 'ordem'])

      const rawLineId = scalarField(item, [
        'codigoLinha',
        'identificadorLinha',
        'linha',
        'lineId',
        'linhaId',
        'refLinha',
      ])
      const lineId = itinInfo?.lineCode || rawLineId
      const lineName =
        itinInfo?.lineName || scalarField(item, ['nomeLinha', 'descricaoLinha', 'lineName'])
      const direction =
        scalarField(item, [
          'sentido',
          'direcao',
          'destino',
          'bandeira',
          'destination',
          'terminalName',
        ]) ||
        itinInfo?.direction ||
        itinInfo?.bandeira ||
        ''

      estimates.push({
        ...(lineId ? { lineId } : {}),
        ...(lineName ? { lineName } : {}),
        ...(direction ? { direction } : {}),
        ...(itineraryId !== undefined ? { itineraryId } : {}),
        ...(vehicleId !== undefined ? { vehicleId } : {}),
        ...(prefix ? { prefix } : {}),
        minutes,
      })
    }
    Object.values(item).forEach((child) => visit(child, itemServerTime))
  }
  visit(value, rootServerTime)

  return mergeGeocontrolEstimates(estimates)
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

function stopRecordsForIds(value: GeocontrolJson, stopIds: number[]): Record<string, GeocontrolJson>[] {
  const wantedIds = new Set(stopIds)
  return stopRecordsFrom(value).filter((record) => {
    const id = Number(scalarField(record, [
      'idPontoDeParada',
      'pontoDeParadaId',
      'pontoId',
      'id',
      'codigo',
      'codigoPonto',
    ]))
    return wantedIds.has(id)
  })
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
    const direction = scalarField(entry, ['sentido', 'direcao', 'destino', 'destination'])
    return [{
      id: `geocontrol:${normalizeLineRef(identifier)}`,
      name: name || `Linha ${identifier}`,
      ...(ref ? { ref } : {}),
      ...(direction ? { direction } : {}),
    }]
  })
  return mergeBusStopLines(lines)
}

export function getGeocontrolBusStopLinesForStops(
  value: GeocontrolJson,
  stopIds: number[],
): BusStopLine[] {
  return mergeBusStopLines(
    ...stopRecordsForIds(value, stopIds).map((record) => getGeocontrolBusStopLines(record)),
  )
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

export function getGeocontrolProgrammedSchedulesForStops(
  value: GeocontrolJson,
  stopIds: number[],
): BusStopSchedule[] {
  return stopRecordsForIds(value, stopIds).flatMap((record) =>
    getGeocontrolProgrammedSchedules(record),
  )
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

export interface ResolvedStopMetadata {
  title: string
  address: string
  direction: string
  isTerminal: boolean
  terminalName?: string
  platformLabel?: string
}

export function resolveStopDisplayMetadata(
  stop: BusStop,
  options: {
    nickname?: string
    geocontrolAddress?: string
    geocontrolReference?: string
    geocontrolDirection?: string
    nearbyStops?: BusStop[]
    lines?: BusStopLine[]
  } = {},
): ResolvedStopMetadata {
  const hub = findTerminalHubForStop(stop)
  const isTerminal = stop.isTerminal === true || Boolean(hub)
  const platformLabel =
    hub && isPlatformRef(stop.ref) ? `Plataforma ${String(stop.ref).trim().padStart(2, '0')}` : undefined

  const nickname = (options.nickname ?? '').trim()
  const rawName = (stop.name ?? '').trim()
  const title =
    nickname ||
    (hub && platformLabel ? `${hub.shortName} · ${platformLabel}` : '') ||
    rawName ||
    (hub ? hub.name : '') ||
    (stop.ref ? `Ponto #${stop.ref}` : stop.street ? `Parada ${stop.street}` : `Parada · ${stop.municipality}`)

  const nearbyWithStreet = (options.nearbyStops ?? []).find(
    (other) => other.id !== stop.id && Boolean(other.street?.trim()),
  )
  const nearbyWithName = (options.nearbyStops ?? []).find(
    (other) => other.id !== stop.id && Boolean(other.name?.trim()),
  )

  const addressParts = [
    options.geocontrolAddress?.trim() ||
      stop.street?.trim() ||
      (hub ? hub.name : '') ||
      (nearbyWithStreet?.street ? `Próx. a ${nearbyWithStreet.street.trim()}` : '') ||
      (nearbyWithName?.name ? `Próx. a ${nearbyWithName.name.trim()}` : ''),
    options.geocontrolReference?.trim() || '',
    stop.municipality,
  ].filter(Boolean)

  const address =
    addressParts.length > 0
      ? [...new Set(addressParts)].join(' · ')
      : `${stop.municipality} · ${stop.lat.toFixed(4)}, ${stop.lon.toFixed(4)}`

  const explicitDir =
    options.geocontrolDirection?.trim() ||
    stop.direction?.trim() ||
    ''

  let direction = explicitDir
  if (!direction) {
    if (hub) {
      direction = platformLabel ? `${hub.shortName} (${platformLabel})` : `Embarque e integração · ${hub.shortName}`
    } else {
      const lineDirs = [
        ...new Set(
          (options.lines ?? [])
            .map((l) => l.direction?.trim() || '')
            .filter(Boolean),
        ),
      ]
      if (lineDirs.length > 0) {
        direction = lineDirs.slice(0, 2).join(' / ')
      } else if (options.lines && options.lines.length > 0) {
        const destinations = [
          ...new Set(
            options.lines
              .map((l) => {
                const parts = l.name.split('/').map((p) => p.trim())
                return parts[parts.length - 1] || ''
              })
              .filter((d) => Boolean(d) && !/^Linha\s/i.test(d)),
          ),
        ]
        if (destinations.length > 0) {
          direction = `Corredor ${destinations.slice(0, 2).join(' / ')}`
        }
      }
    }
  }
  if (!direction) {
    direction = stop.street?.trim()
      ? `Corredor ${stop.street.trim()}`
      : `Parada urbana · ${stop.municipality}`
  }

  return {
    title,
    address,
    direction,
    isTerminal,
    ...(hub ? { terminalName: hub.name } : {}),
    ...(platformLabel ? { platformLabel } : {}),
  }
}

export interface UnifiedStopDepartureRow {
  lineKey: string
  lineRef: string
  lineName: string
  direction: string
  operator?: string
  liveMinutes: number | null
  vehicleId?: number
  prefix?: string
  nextScheduledTime: string | null
  scheduledMinutesUntil: number | null
  scheduledTerminal?: string
  isLive: boolean
  sortMinutes: number
}

function parseClockMinutes(time: string): number | null {
  const m = time.trim().match(/^(\d{1,2}):(\d{2})$/)
  if (!m) return null
  const h = Number.parseInt(m[1], 10)
  const min = Number.parseInt(m[2], 10)
  if (!Number.isFinite(h) || !Number.isFinite(min)) return null
  return h * 60 + min
}

export function buildUnifiedStopDepartures(
  lines: BusStopLine[],
  liveEstimates: GeocontrolEstimate[],
  schedules: BusStopSchedule[],
  now = new Date(),
  catalogLines: CeturbLine[] = [],
): UnifiedStopDepartureRow[] {
  const catalogByRef = new Map<string, CeturbLine>()
  for (const cl of catalogLines) {
    catalogByRef.set(normalizeLineRef(cl.code), cl)
    catalogByRef.set(normalizeLineRef(cl.id), cl)
  }

  const byKey = new Map<string, { lineRef: string; lineName: string; direction: string; operator?: string }>()
  for (const line of lines) {
    const lineRef = (line.ref || line.id || '').trim()
    const key = normalizeLineRef(lineRef)
    if (!key) continue
    const catalogMatch = catalogByRef.get(key)
    const resolvedName =
      catalogMatch?.name ||
      (!/^osm:|^geocontrol:/i.test(line.name) ? line.name : `Linha ${lineRef}`)
    if (!byKey.has(key)) {
      byKey.set(key, {
        lineRef: catalogMatch?.code || lineRef,
        lineName: resolvedName,
        direction: line.direction || '',
        operator: line.operator || catalogMatch?.category,
      })
    }
  }

  for (const est of liveEstimates) {
    const rawRef = (est.lineId || est.lineName || '').trim()
    const key = normalizeLineRef(rawRef)
    if (!key) continue
    const catalogMatch = catalogByRef.get(key)
    if (!byKey.has(key)) {
      byKey.set(key, {
        lineRef: catalogMatch?.code || rawRef,
        lineName: catalogMatch?.name || est.lineName || `Linha ${rawRef}`,
        direction: est.direction || '',
        operator: catalogMatch?.category,
      })
    }
  }

  const nowMinutes = now.getHours() * 60 + now.getMinutes()
  const rows: UnifiedStopDepartureRow[] = []

  for (const [lineKey, meta] of byKey.entries()) {
    const matchingEstimates = liveEstimates
      .filter((est) => normalizeLineRef(est.lineId || est.lineName || '') === lineKey)
      .sort((a, b) => a.minutes - b.minutes)
    const bestLive = matchingEstimates[0] ?? null

    const matchingSchedules = schedules
      .filter((s) => normalizeLineRef(s.lineId || '') === lineKey)
      .map((s) => {
        const mins = parseClockMinutes(s.time)
        const diff = mins === null ? null : mins >= nowMinutes ? mins - nowMinutes : mins + 24 * 60 - nowMinutes
        return { schedule: s, diff }
      })
      .filter((entry): entry is { schedule: BusStopSchedule; diff: number } => entry.diff !== null)
      .sort((a, b) => a.diff - b.diff)

    const bestSched = matchingSchedules[0] ?? null
    const isLive = bestLive !== null
    const sortMinutes = isLive
      ? bestLive.minutes
      : bestSched !== null
        ? bestSched.diff + 10_000
        : 99_999

    rows.push({
      lineKey,
      lineRef: meta.lineRef,
      lineName: meta.lineName,
      direction:
        bestLive?.direction ||
        meta.direction ||
        bestSched?.schedule.direction ||
        bestSched?.schedule.terminalName ||
        '',
      operator: meta.operator,
      liveMinutes: bestLive ? bestLive.minutes : null,
      vehicleId: bestLive?.vehicleId,
      prefix: bestLive?.prefix,
      nextScheduledTime: bestSched ? bestSched.schedule.time : null,
      scheduledMinutesUntil: bestSched ? bestSched.diff : null,
      scheduledTerminal: bestSched?.schedule.terminalName,
      isLive,
      sortMinutes,
    })
  }

  return rows.sort(
    (a, b) =>
      a.sortMinutes - b.sortMinutes ||
      a.lineRef.localeCompare(b.lineRef, 'pt-BR', { numeric: true }),
  )
}

export function getEstimatesVehicleIds(estimates: GeocontrolEstimate[]): number[] {
  return [
    ...new Set(
      estimates
        .map((e) => e.vehicleId)
        .filter((id): id is number => typeof id === 'number' && Number.isSafeInteger(id) && id > 0),
    ),
  ]
}

export function getNormalizedStreetKey(value: string | null | undefined): string {
  return normalizeViaName(value)
}
