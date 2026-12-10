import { findTerminalHubForStop, type GvTerminalHub } from '../../data/gvTerminals'
import type { BusStop } from '../../data/types'

export interface GeographicBounds {
  north: number
  south: number
  east: number
  west: number
}

export interface ProjectedBusStop {
  stop: BusStop
  x: number
  y: number
}

export interface BusStopCluster {
  stops: BusStop[]
  x: number
  y: number
  terminalHub?: GvTerminalHub
}

export interface Coordinates {
  lat: number
  lon: number
}

export interface NearbyBusStop {
  stop: BusStop
  distance: number
}

export function busStopDistanceMeters(first: Coordinates, second: Coordinates): number {
  const radians = (degrees: number) => (degrees * Math.PI) / 180
  const lat1 = radians(first.lat)
  const lat2 = radians(second.lat)
  const deltaLat = lat2 - lat1
  const deltaLon = radians(second.lon - first.lon)
  const haversine =
    Math.sin(deltaLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLon / 2) ** 2
  return 6_371_008.8 * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine))
}

export function findNearbyBusStops(
  stops: BusStop[],
  location: Coordinates,
  radiusMeters = 200,
): NearbyBusStop[] {
  return stops
    .map((stop) => ({
      stop,
      distance: busStopDistanceMeters(location, { lat: stop.lat, lon: stop.lon }),
    }))
    .filter(({ distance }) => distance <= radiusMeters)
    .sort((first, second) => first.distance - second.distance)
}

export function getBusStopsForAggregation(
  stops: BusStop[],
  selectedStop: BusStop,
  radiusMeters = 120,
  maxStops = 3,
): BusStop[] {
  const nearbyStops = findNearbyBusStops(
    stops,
    { lat: selectedStop.lat, lon: selectedStop.lon },
    radiusMeters,
  ).filter(({ stop }) => stop.id !== selectedStop.id)
  return [selectedStop, ...nearbyStops.map(({ stop }) => stop)].slice(0, maxStops)
}

export function getVisibleBusStops(stops: BusStop[], bounds: GeographicBounds): BusStop[] {
  return stops.filter(
    (stop) =>
      stop.lat <= bounds.north &&
      stop.lat >= bounds.south &&
      stop.lon <= bounds.east &&
      stop.lon >= bounds.west,
  )
}

export function getClusterRadiusPxForZoom(zoom: number): number {
  if (zoom <= 12) return 72
  if (zoom <= 14) return 58
  if (zoom <= 16) return 46
  if (zoom === 17) return 34
  return 28
}

/**
 * Clusterização espacial por raio euclidiano em pixels (sem artefatos de grade),
 * seguida de passo de fusão para evitar bolhas coladas/sobrepostas em terminais e avenidas.
 */
export function clusterProjectedBusStops(
  points: ProjectedBusStop[],
  radiusPx: number,
): BusStopCluster[] {
  if (points.length === 0) return []
  const radiusSq = radiusPx * radiusPx

  interface MutableCluster {
    stops: BusStop[]
    sumX: number
    sumY: number
    x: number
    y: number
  }

  const clusters: MutableCluster[] = []
  for (const point of points) {
    let bestCluster: MutableCluster | null = null
    let bestDistSq = Number.POSITIVE_INFINITY
    for (const cluster of clusters) {
      const dx = point.x - cluster.x
      const dy = point.y - cluster.y
      const distSq = dx * dx + dy * dy
      if (distSq <= radiusSq && distSq < bestDistSq) {
        bestCluster = cluster
        bestDistSq = distSq
      }
    }
    if (bestCluster) {
      bestCluster.stops.push(point.stop)
      bestCluster.sumX += point.x
      bestCluster.sumY += point.y
      bestCluster.x = bestCluster.sumX / bestCluster.stops.length
      bestCluster.y = bestCluster.sumY / bestCluster.stops.length
    } else {
      clusters.push({
        stops: [point.stop],
        sumX: point.x,
        sumY: point.y,
        x: point.x,
        y: point.y,
      })
    }
  }

  // Passo secundário para fundir clusters cujos centróides ainda ficaram próximos demais
  const minSeparation = radiusPx * 0.72
  const minSepSq = minSeparation * minSeparation
  const merged: MutableCluster[] = []
  for (const cluster of clusters) {
    const target = merged.find((existing) => {
      const dx = existing.x - cluster.x
      const dy = existing.y - cluster.y
      return dx * dx + dy * dy <= minSepSq
    })
    if (target) {
      target.stops.push(...cluster.stops)
      target.sumX += cluster.sumX
      target.sumY += cluster.sumY
      target.x = target.sumX / target.stops.length
      target.y = target.sumY / target.stops.length
    } else {
      merged.push(cluster)
    }
  }

  return merged.map(({ stops, x, y }) => ({ stops, x, y }))
}

export interface TerminalHubStops {
  hub: GvTerminalHub
  stops: BusStop[]
}

export function groupTerminalMarkers<T>(
  points: Array<{ value: T; x: number; y: number }>,
  markerSize: number,
): Array<{ values: T[]; x: number; y: number }> {
  const groups = points.map(({ value, x, y }) => ({ values: [value], x, y }))
  for (let i = 0; i < groups.length; i++) {
    const first = groups[i]
    const match = groups.findIndex((other, j) =>
      j > i && Math.abs(first.x - other.x) < markerSize && Math.abs(first.y - other.y) < markerSize,
    )
    if (match === -1) continue

    const [other] = groups.splice(match, 1)
    const firstCount = first.values.length
    const otherCount = other.values.length
    const total = firstCount + otherCount
    first.x = (first.x * firstCount + other.x * otherCount) / total
    first.y = (first.y * firstCount + other.y * otherCount) / total
    first.values.push(...other.values)
    // O novo centro pode tocar um grupo que já foi examinado.
    i = -1
  }
  return groups
}

export interface TerminalAwareClusterResult {
  terminalHubs: TerminalHubStops[]
  clusters: BusStopCluster[]
}

/**
 * Em zoom <= 16, consolida todas as plataformas dentro de cada Terminal Urbano / Estação
 * em um único marcador limpo do terminal. Em zoom >= 17, separa as plataformas respeitando
 * distância mínima em tela para não sobrepor círculos.
 */
export function buildTerminalAwareClusters(
  stops: BusStop[],
  zoom: number,
  project: (stop: BusStop) => { x: number; y: number },
  selectedStopId?: string,
): TerminalAwareClusterResult {
  const terminalBuckets = new Map<string, TerminalHubStops>()
  const streetPoints: ProjectedBusStop[] = []
  const collapseTerminals = zoom < 17

  for (const stop of stops) {
    if (collapseTerminals && stop.id !== selectedStopId) {
      const hub = findTerminalHubForStop(stop)
      if (hub) {
        const bucket = terminalBuckets.get(hub.id)
        if (bucket) bucket.stops.push(stop)
        else terminalBuckets.set(hub.id, { hub, stops: [stop] })
        continue
      }
    }
    const pt = project(stop)
    streetPoints.push({ stop, x: pt.x, y: pt.y })
  }

  const radiusPx = getClusterRadiusPxForZoom(zoom)
  const clusters = clusterProjectedBusStops(streetPoints, radiusPx).map((cluster) => {
    if (cluster.stops.length > 1) {
      const hub = findTerminalHubForStop(cluster.stops[0])
      if (hub) return { ...cluster, terminalHub: hub }
    }
    return cluster
  })

  return {
    terminalHubs: [...terminalBuckets.values()],
    clusters,
  }
}
