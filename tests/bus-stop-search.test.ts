import { describe, expect, it } from 'vitest'
import type { BusStop, BusStopFavorite } from '../src/data/types'
import { searchBusStops } from '../src/components/onibus/busStopSearch'

const stops: BusStop[] = [
  {
    id: 'node/1',
    lat: -20.3155,
    lon: -40.3128,
    municipality: 'Vitória',
    name: null,
    ref: '6052',
    operator: null,
    shelter: false,
    direction: null,
    routeRefs: [],
    street: 'Avenida Vitória',
  },
  {
    id: 'way/2',
    lat: -20.31,
    lon: -40.31,
    municipality: 'Vila Velha',
    name: 'Praça Central',
    ref: '7001',
    operator: null,
    shelter: false,
    direction: null,
    routeRefs: [],
    street: null,
  },
]

const favorites: BusStopFavorite[] = [
  { id: 'node%2F1', stopId: 'node/1', nickname: 'Faculdade' },
]

describe('offline bus stop search', () => {
  it('finds stops by ref, generated label, street, and saved nickname', () => {
    expect(searchBusStops(stops, '6052')).toEqual([stops[0]])
    expect(searchBusStops(stops, 'Ponto #6052')).toEqual([stops[0]])
    expect(searchBusStops(stops, 'avenida vitoria')).toEqual([stops[0]])
    expect(searchBusStops(stops, 'faculdade', favorites)).toEqual([stops[0]])
  })

  it('uses previously cached address data and limits the result list', () => {
    const addresses = new Map([['way/2', 'Rua das Flores, Centro']])
    expect(searchBusStops(stops, 'flores', [], addresses)).toEqual([stops[1]])
    expect(searchBusStops([...stops, ...stops], 'vitoria', [], new Map(), 1)).toHaveLength(1)
  })
})
