import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db, getRawRecord, waitPendingOutbox } from '../src/data/db'
import {
  BUS_STOPS_ATTRIBUTION,
  BUS_STOPS_LICENSE,
  cacheBusStopLines,
  cacheBusStopSchedules,
  ensureBusStopsCached,
  listBusStopFavorites,
  removeBusStopFavorite,
  saveBusStopFavorite,
  getCachedBusStopLines,
  getCachedBusStopSchedules,
  getCachedBusStops,
  parseBusStopsAsset,
} from '../src/data/busStops'
import { BUS_STOP_DATASET_VERSION } from '../src/data/busStopDatasetVersion'

const stopRow = [
  'node/101',
  -20.3155,
  -40.3128,
  'Vitória',
  null,
  '6052',
  'ceturb',
  false,
  null,
  ['500'],
  'Avenida Vitória',
]

function asset(overrides: Record<string, unknown> = {}) {
  return {
    version: BUS_STOP_DATASET_VERSION,
    attribution: BUS_STOPS_ATTRIBUTION,
    license: BUS_STOPS_LICENSE,
    stops: [stopRow],
    ...overrides,
  }
}

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('bus stop local cache', () => {
  it('validates attribution and writes the compact OSM dataset into Dexie', async () => {
    expect(() => parseBusStopsAsset(asset({ attribution: 'missing' }))).toThrow(/atribuição OSM/)

    const fetchAsset = vi.fn(async () => new Response(JSON.stringify(asset()), { status: 200 }))
    expect(await ensureBusStopsCached(fetchAsset)).toMatchObject({ status: 'downloaded' })
    expect(await getCachedBusStops()).toEqual([
      {
        id: 'node/101',
        lat: -20.3155,
        lon: -40.3128,
        municipality: 'Vitória',
        name: null,
        ref: '6052',
        operator: 'ceturb',
        shelter: false,
        direction: null,
        routeRefs: ['500'],
        street: 'Avenida Vitória',
      },
    ])
    expect(await db.busStopCacheMeta.get('bus-stops')).toMatchObject({
      datasetVersion: BUS_STOP_DATASET_VERSION,
      attribution: BUS_STOPS_ATTRIBUTION,
      license: BUS_STOPS_LICENSE,
    })

    expect(await ensureBusStopsCached(fetchAsset)).toMatchObject({ status: 'cached' })
    expect(fetchAsset).toHaveBeenCalledTimes(1)
  })

  it('retains cached points when the asset cannot be fetched offline', async () => {
    await ensureBusStopsCached(async () => new Response(JSON.stringify(asset()), { status: 200 }))
    await db.busStopCacheMeta.update('bus-stops', { datasetVersion: 'older-dataset' })

    expect(await ensureBusStopsCached(async () => {
      throw new TypeError('offline')
    })).toMatchObject({ status: 'offline-cache', warning: 'offline' })
    expect(await db.busStops.count()).toBe(1)
  })

  it('caches enriched lines and previously consulted schedules per stop', async () => {
    const lines = [{ id: '500', name: 'Linha 500', ref: '500', operator: 'Ceturb' }]
    const schedules = [{ time: '08:15', lineId: '500', direction: 'Terminal Centro' }]

    await cacheBusStopLines(
      'node/101',
      lines,
      'geocontrol',
      1_800_000_000_000,
      {
        address: 'Av. Vitória, 10',
        reference: 'Jucutuquara',
        direction: 'Centro',
        geocontrolStopId: 6052,
      },
    )
    await cacheBusStopSchedules('node/101', '2026-11-28', schedules, 1_800_000_000_001)
    await cacheBusStopSchedules(
      'node/101',
      '2026-11-28',
      [{ time: '08:45', lineId: '501', terminalName: 'Terminal Praia' }],
      1_800_000_000_002,
      '501',
    )
    await cacheBusStopSchedules(
      'node/101',
      '2026-11-28',
      [{ time: '09:10', lineId: '500', terminalName: 'Terminal Centro' }],
      1_800_000_000_003,
      '0500',
    )

    expect(await getCachedBusStopLines('node/101')).toMatchObject({
      source: 'geocontrol',
      queriedAt: 1_800_000_000_000,
      lines,
      address: 'Av. Vitória, 10',
      reference: 'Jucutuquara',
      direction: 'Centro',
      geocontrolStopId: 6052,
    })
    expect(await getCachedBusStopSchedules('node/101', '2026-11-28')).toMatchObject({
      serviceDate: '2026-11-28',
      queriedAt: 1_800_000_000_003,
      schedules: [
        { time: '08:45', lineId: '501', terminalName: 'Terminal Praia' },
        { time: '09:10', lineId: '500', terminalName: 'Terminal Centro' },
      ],
    })
  })

  it('stores favorites under slash-safe IDs and propagates removal as a tombstone', async () => {
    await saveBusStopFavorite('node/101', 'Casa')

    expect(await listBusStopFavorites()).toMatchObject([
      { id: 'node%2F101', stopId: 'node/101', nickname: 'Casa' },
    ])
    await removeBusStopFavorite('node/101')
    await waitPendingOutbox()

    expect(await listBusStopFavorites()).toEqual([])
    expect(await getRawRecord('busStopFavorites', 'node%2F101')).toMatchObject({ deleted: true })
  })
})
