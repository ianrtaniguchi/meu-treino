import { describe, expect, it } from 'vitest'
import { clusterProjectedBusStops, getVisibleBusStops } from '../src/components/onibus/busStopViewport'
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
