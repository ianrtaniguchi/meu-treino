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

export function clusterProjectedBusStops(
  points: ProjectedBusStop[],
  cellSizePx: number,
): BusStopCluster[] {
  const cells = new Map<string, ProjectedBusStop[]>()
  for (const point of points) {
    const key = `${Math.floor(point.x / cellSizePx)}:${Math.floor(point.y / cellSizePx)}`
    const cell = cells.get(key)
    if (cell) cell.push(point)
    else cells.set(key, [point])
  }

  return [...cells.values()].map((cell) => ({
    stops: cell.map(({ stop }) => stop),
    x: cell.reduce((sum, point) => sum + point.x, 0) / cell.length,
    y: cell.reduce((sum, point) => sum + point.y, 0) / cell.length,
  }))
}
