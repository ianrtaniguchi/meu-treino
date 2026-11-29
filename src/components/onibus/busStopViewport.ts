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
