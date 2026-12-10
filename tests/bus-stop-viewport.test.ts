import { describe, expect, it } from 'vitest'
import {
  buildTerminalAwareClusters,
  busStopDistanceMeters,
  clusterProjectedBusStops,
  groupTerminalMarkers,
  findNearbyBusStops,
  getBusStopsForAggregation,
  getVisibleBusStops,
} from '../src/components/onibus/busStopViewport'
import type { BusStop } from '../src/data/types'

const stop = (id: string, lat: number, lon: number): BusStop => ({
  id,
  lat,
  lon,
  municipality: 'Vitória',
  name: null,
  ref: id,
  operator: null,
  shelter: false,
  direction: null,
  routeRefs: [],
})

describe('bus stop viewport rendering helpers', () => {
  it('calculates the distance between stop coordinates in meters', () => {
    expect(busStopDistanceMeters({ lat: 0, lon: 0 }, { lat: 0, lon: 0 })).toBe(0)
    expect(busStopDistanceMeters({ lat: 0, lon: 0 }, { lat: 0, lon: 0.001 })).toBeCloseTo(111.2, 0)
  })

  it('finds nearby stops by Haversine distance and aggregates the three closest within 120 m', () => {
    const selected = stop('selected', 0, 0)
    const near = stop('near', 0, 0.0004)
    const farther = stop('farther', 0, 0.0009)
    const beyondAggregationRadius = stop('outside-aggregation', 0, 0.0012)
    const outsideGpsRadius = stop('outside-gps', 0, 0.002)

    expect(
      findNearbyBusStops(
        [outsideGpsRadius, beyondAggregationRadius, farther, selected, near],
        { lat: 0, lon: 0 },
        200,
      ).map(({ stop: candidate }) => candidate.id),
    ).toEqual(['selected', 'near', 'farther', 'outside-aggregation'])
    expect(
      getBusStopsForAggregation(
        [outsideGpsRadius, beyondAggregationRadius, farther, selected, near],
        selected,
      ).map((candidate) => candidate.id),
    ).toEqual(['selected', 'near', 'farther'])
  })

  it('filters data to the current map viewport', () => {
    const visible = stop('visible', -20.3, -40.3)
    const outside = stop('outside', -20.5, -40.3)

    expect(
      getVisibleBusStops([visible, outside], {
        north: -20.2,
        south: -20.4,
        east: -40.2,
        west: -40.4,
      }),
    ).toEqual([visible])
  })

  it('groups dense projected points into viewport clusters without grid-edge collisions', () => {
    const first = stop('first', -20.3, -40.3)
    const second = stop('second', -20.31, -40.31)
    const far = stop('far', -20.4, -40.4)

    const clusters = clusterProjectedBusStops(
      [
        { stop: first, x: 20, y: 30 },
        { stop: second, x: 25, y: 35 },
        { stop: far, x: 100, y: 100 },
      ],
      64,
    )

    expect(clusters.map((cluster) => cluster.stops)).toEqual([[first, second], [far]])
    expect(clusters[0]).toMatchObject({ x: 22.5, y: 32.5 })

    // Pontos em lados opostos de uma linha 64px (x=63 e x=65) devem fundir sem colidir
    const left = stop('left', -20.3, -40.3)
    const right = stop('right', -20.3, -40.3001)
    const mergedAcrossBoundary = clusterProjectedBusStops(
      [
        { stop: left, x: 63, y: 63 },
        { stop: right, x: 65, y: 65 },
      ],
      40,
    )
    expect(mergedAcrossBoundary).toHaveLength(1)
  })

  it('consolidates dense terminal platforms into a single terminal hub at zoom < 17 and expands at zoom >= 17', () => {
    // 10 plataformas dentro do Terminal Laranjeiras (-20.19345, -40.25553)
    const platforms = Array.from({ length: 10 }, (_, idx) => ({
      ...stop(`plat-${idx + 1}`, -20.19345 + idx * 0.00005, -40.25553 + idx * 0.00005),
      municipality: 'Serra',
      ref: String(idx + 1),
    }))
    const streetStop = stop('street-1', -20.3155, -40.3128)

    const lowZoom = buildTerminalAwareClusters(
      [...platforms, streetStop],
      14,
      (s) => ({ x: s.lon * 10_000, y: s.lat * 10_000 }),
    )
    expect(lowZoom.terminalHubs).toHaveLength(1)
    expect(lowZoom.terminalHubs[0].hub.id).toBe('t-laranjeiras')
    expect(lowZoom.terminalHubs[0].stops).toHaveLength(10)
    expect(lowZoom.clusters).toHaveLength(1)

    const highZoom = buildTerminalAwareClusters(
      platforms,
      18,
      (s, idx = Number(s.ref) - 1) => ({ x: idx * 45, y: 0 }),
    )
    expect(highZoom.terminalHubs).toHaveLength(0)
    expect(highZoom.clusters).toHaveLength(10)
  })
})

it('agrupa terminais cujos marcadores se sobrepõem e preserva todos após aproximar', () => {
  const overview = [
    { value: 'terminal', x: 20, y: 30 },
    { value: 'aquaviário', x: 46, y: 56 },
    { value: 'outro', x: 95, y: 72 },
  ]
  expect(groupTerminalMarkers(overview, 28).map((group) => group.values))
    .toEqual([['terminal', 'aquaviário'], ['outro']])
  const zoomed = overview.map((point) => ({ ...point, x: point.x * 2, y: point.y * 2 }))
  expect(groupTerminalMarkers(zoomed, 28).map((group) => group.values))
    .toEqual([['terminal'], ['aquaviário'], ['outro']])
})
