import { db } from './db'
import { BUS_STOP_DATASET_VERSION } from './busStopDatasetVersion'
import type {
  BusStop,
  BusStopCacheMeta,
  BusStopFavorite,
  BusStopLine,
  BusStopLineCache,
  BusStopSchedule,
  BusStopScheduleCache,
} from './types'

export const BUS_STOPS_ATTRIBUTION = '© OpenStreetMap contributors'
export const BUS_STOPS_LICENSE = 'ODbL-1.0'
const BUS_STOPS_CACHE_KEY = 'bus-stops'

type CompactStop = [
  string,
  number,
  number,
  string,
  string | null,
  string | null,
  'pmv' | 'ceturb' | 'other' | null,
  boolean,
  string | null,
  string[],
  string | null,
]

interface BusStopsAsset {
  version: string
  attribution: string
  license: string
  stops: CompactStop[]
}

export interface BusStopsLoadResult {
  status: 'downloaded' | 'cached' | 'offline-cache'
  warning?: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isCompactStop(value: unknown): value is CompactStop {
  if (!Array.isArray(value) || value.length !== 11) return false
  return (
    typeof value[0] === 'string' &&
    /^(node|way)\/[1-9]\d*$/.test(value[0]) &&
    typeof value[1] === 'number' &&
    Number.isFinite(value[1]) &&
    Math.abs(value[1]) <= 90 &&
    typeof value[2] === 'number' &&
    Number.isFinite(value[2]) &&
    Math.abs(value[2]) <= 180 &&
    typeof value[3] === 'string' &&
    (value[4] === null || typeof value[4] === 'string') &&
    (value[5] === null || typeof value[5] === 'string') &&
    (value[6] === null || value[6] === 'pmv' || value[6] === 'ceturb' || value[6] === 'other') &&
    typeof value[7] === 'boolean' &&
    (value[8] === null || typeof value[8] === 'string') &&
    Array.isArray(value[9]) &&
    value[9].every((ref) => typeof ref === 'string') &&
    (value[10] === null || typeof value[10] === 'string')
  )
}

export function parseBusStopsAsset(value: unknown): BusStopsAsset {
  if (
    !isRecord(value) ||
    typeof value.version !== 'string' ||
    value.attribution !== BUS_STOPS_ATTRIBUTION ||
    value.license !== BUS_STOPS_LICENSE ||
    !Array.isArray(value.stops)
  ) {
    throw new Error('O arquivo de pontos de ônibus está inválido ou sem atribuição OSM.')
  }
  const stops = value.stops.filter(isCompactStop)
  if (stops.length !== value.stops.length) {
    throw new Error('O arquivo de pontos de ônibus contém um registro inválido.')
  }
  return {
    version: value.version,
    attribution: value.attribution,
    license: value.license,
    stops,
  }
}

function toBusStop([id, lat, lon, municipality, name, ref, operator, shelter, direction, routeRefs, street]: CompactStop): BusStop {
  return { id, lat, lon, municipality, name, ref, operator, shelter, direction, routeRefs, street }
}

async function saveAsset(asset: BusStopsAsset): Promise<void> {
  if (asset.version !== BUS_STOP_DATASET_VERSION) {
    throw new Error('A versão do asset de pontos não corresponde à versão compilada do app.')
  }
  const meta: BusStopCacheMeta = {
    key: BUS_STOPS_CACHE_KEY,
    datasetVersion: asset.version,
    importedAt: Date.now(),
    attribution: asset.attribution,
    license: asset.license,
  }
  await db.transaction('rw', [db.busStops, db.busStopCacheMeta], async () => {
    await db.busStops.clear()
    await db.busStops.bulkPut(asset.stops.map(toBusStop))
    await db.busStopCacheMeta.put(meta)
  })
}

export async function ensureBusStopsCached(
  fetchAsset: typeof fetch = fetch,
): Promise<BusStopsLoadResult> {
  const meta = await db.busStopCacheMeta.get(BUS_STOPS_CACHE_KEY)
  const cachedCount = await db.busStops.count()
  if (meta?.datasetVersion === BUS_STOP_DATASET_VERSION && cachedCount > 0) {
    return { status: 'cached' }
  }

  let response: Response
  try {
    response = await fetchAsset(`${import.meta.env.BASE_URL}data/bus-stops.json`)
  } catch (error) {
    if (cachedCount > 0) {
      return {
        status: 'offline-cache',
        warning: error instanceof Error ? error.message : 'Falha ao carregar o asset atualizado.',
      }
    }
    throw error
  }
  if (!response.ok) {
    const warning = `Falha ao carregar os pontos de ônibus (HTTP ${response.status}).`
    if (cachedCount > 0) return { status: 'offline-cache', warning }
    throw new Error(warning)
  }
  const asset = parseBusStopsAsset(await response.json())
  await saveAsset(asset)
  return { status: 'downloaded' }
}

export async function getCachedBusStops(): Promise<BusStop[]> {
  return db.busStops.toArray()
}

export async function getCachedBusStopLines(stopId: string): Promise<BusStopLineCache | undefined> {
  return db.busStopLineCache.get(stopId)
}

export async function cacheBusStopLines(
  stopId: string,
  lines: BusStopLine[],
  source: BusStopLineCache['source'],
  queriedAt = Date.now(),
  details: Pick<
    BusStopLineCache,
    'address' | 'reference' | 'direction' | 'geocontrolStopId'
  > = {},
): Promise<void> {
  const cached = await db.busStopLineCache.get(stopId)
  await db.busStopLineCache.put({
    ...cached,
    id: stopId,
    stopId,
    lines,
    source,
    queriedAt,
    ...details,
  })
}

export async function getCachedBusStopSchedules(
  stopId: string,
  serviceDate: string,
): Promise<BusStopScheduleCache | undefined> {
  return db.busStopScheduleCache.get(`${stopId}:${serviceDate}`)
}

export async function cacheBusStopSchedules(
  stopId: string,
  serviceDate: string,
  schedules: BusStopSchedule[],
  queriedAt = Date.now(),
  replaceLineId?: string,
): Promise<void> {
  const existing = await db.busStopScheduleCache.get(`${stopId}:${serviceDate}`)
  const normalize = (value: string | undefined) =>
    (value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^0+(?=\d)/, '')
  const replacementKey = normalize(replaceLineId)
  const retained = (existing?.schedules || []).filter(
    (schedule) => !replacementKey || normalize(schedule.lineId) !== replacementKey,
  )
  const merged = new Map<string, BusStopSchedule>()
  for (const schedule of [...retained, ...schedules]) {
    merged.set(
      `${normalize(schedule.lineId)}:${schedule.time}:${schedule.terminalName || ''}:${schedule.direction || ''}`,
      schedule,
    )
  }
  const entry: BusStopScheduleCache = {
    id: `${stopId}:${serviceDate}`,
    stopId,
    serviceDate,
    schedules: [...merged.values()],
    queriedAt,
  }
  await db.busStopScheduleCache.put(entry)
}

export function busStopFavoriteRecordId(stopId: string): string {
  return encodeURIComponent(stopId)
}

export async function listBusStopFavorites(): Promise<BusStopFavorite[]> {
  return db.busStopFavorites.toArray()
}

export async function saveBusStopFavorite(stopId: string, nickname: string): Promise<void> {
  if (!/^(node|way)\/[1-9]\d*$/.test(stopId)) {
    throw new Error('O identificador do ponto de ônibus é inválido.')
  }
  const cleanNickname = nickname.trim()
  if (cleanNickname.length > 40) {
    throw new Error('O apelido pode ter no máximo 40 caracteres.')
  }
  const id = busStopFavoriteRecordId(stopId)
  await db.busStopFavorites.put({
    id,
    stopId,
    nickname: cleanNickname,
    updatedAt: Date.now(),
    deleted: false,
  })
}

export async function removeBusStopFavorite(stopId: string): Promise<void> {
  await db.busStopFavorites.delete(busStopFavoriteRecordId(stopId))
}
