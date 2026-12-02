import { describe, expect, it } from 'vitest'
import {
  busStopDistanceMeters,
  clusterProjectedBusStops,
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

  it('groups dense projected points into viewport clusters', () => {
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
  })
})
