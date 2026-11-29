import { describe, expect, it } from 'vitest'
import type { BusStop } from '../src/data/types'
import {
  getGeocontrolBusStopLines,
  getGeocontrolProgrammedSchedules,
  getOsmBusStopLines,
  matchesGeocontrolStop,
} from '../src/components/onibus/busStopDetails'

const stop: BusStop = {
  id: 'node/100',
  lat: -20.3155,
  lon: -40.3128,
  municipality: 'Vitória',
  name: null,
  ref: '6052',
  operator: null,
  shelter: false,
  direction: null,
  routeRefs: ['0500', '500', '0514'],
}

describe('bus stop detail helpers', () => {
  it('deduplicates OSM route refs and resolves exact Ceturb line codes', () => {
    const lines = getOsmBusStopLines(stop, [
      { id: '0500', code: '500', name: 'Terminal A / Terminal B', category: 'transcol' },
    ])

    expect(lines).toHaveLength(2)
    expect(lines[0]).toMatchObject({
      name: 'Terminal A / Terminal B',
      ref: '500',
      operator: 'transcol',
    })
    expect(lines[1]).toMatchObject({ name: 'Linha 0514', ref: '0514' })
  })

  it('only reads explicitly programmed schedule fields, not live estimates', () => {
    const response = {
      dados: [
        {
          estimativas: [{ linha: '500', previsao: '5 min' }],
          horariosProgramados: [
            { hora: '6:15', codigoLinha: '500', sentido: 'Centro' },
            { hora: '06:15', codigoLinha: '500', sentido: 'Centro' },
          ],
        },
      ],
    }

    expect(getGeocontrolProgrammedSchedules(response)).toEqual([
      { time: '06:15', lineId: '500', direction: 'Centro' },
    ])
  })

  it('matches Geocontrol stops by exact ref or by nearby coordinates only', () => {
    expect(matchesGeocontrolStop(stop, { id: 6052 })).toBe(true)
    expect(
      matchesGeocontrolStop(stop, {
        id: 1,
        latitude: -20.31555,
        longitude: -40.3128,
      }),
    ).toBe(true)
    expect(matchesGeocontrolStop(stop, { id: 1, latitude: -20.32, longitude: -40.31 })).toBe(false)
  })

  it('extracts line data only from recognized Geocontrol line collections', () => {
    const response = {
      data: [{ linhas: [{ codigoLinha: '0500', nomeLinha: 'Terminal A / Terminal B' }] }],
    }

    expect(getGeocontrolBusStopLines(response)).toEqual([
      {
        id: 'geocontrol:500',
        name: 'Terminal A / Terminal B',
        ref: '0500',
      },
    ])
  })
})
