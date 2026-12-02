import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { SYNCABLE_SETTINGS } from '../src/data/db'
import { parseBusStopsAsset } from '../src/data/busStops'
import type { BusStop } from '../src/data/types'
import BusStopPanel from '../src/components/onibus/BusStopPanel'
import {
  extractGeocontrolStopIds,
  extractGeocontrolStops,
  getClosestGeocontrolStopDistance,
  getGeocontrolEstimates,
  getGeocontrolBusStopLines,
  getGeocontrolBusStopLinesForStops,
  getGeocontrolProgrammedSchedules,
  getOsmBusStopLines,
  getUpcomingCeturbSchedules,
  mergeBusStopLines,
  mergeGeocontrolEstimates,
  matchesGeocontrolStop,
  selectBestGeocontrolStopMatch,
} from '../src/components/onibus/busStopDetails'
import { normalizeScheduleBundle } from '../src/services/ceturbService'
import type { GeocontrolJson } from '../src/services/ceturbService'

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
    const response: GeocontrolJson = {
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
    expect(matchesGeocontrolStop(stop, { id: 14, ref: '6052' })).toBe(true)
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

  it('limits Geocontrol line aggregation to spatially matched stop IDs', () => {
    const response: GeocontrolJson = {
      dados: [
        {
          idPontoDeParada: 10,
          linhas: [{ codigoLinha: '500', nomeLinha: 'Linha 500', destino: 'Centro' }],
        },
        {
          idPontoDeParada: 11,
          linhas: [{ codigoLinha: '501', nomeLinha: 'Linha 501', destino: 'Bairro' }],
        },
      ],
    }

    expect(getGeocontrolBusStopLinesForStops(response, [10])).toEqual([
      {
        id: 'geocontrol:500',
        name: 'Linha 500',
        ref: '500',
        direction: 'Centro',
      },
    ])
  })

  it('extracts live estimates in minutes without treating programmed times as estimates', () => {
    const response = {
      dados: [
        {
          estimativas: [
            { linha: '500', previsao: '5 minutos' },
            { codigoLinha: '501', minutos: 12 },
          ],
          horariosProgramados: [{ linha: '503', hora: '08:15' }],
        },
      ],
    }

    expect(getGeocontrolEstimates(response)).toEqual([
      { lineId: '500', minutes: 5 },
      { lineId: '501', minutes: 12 },
    ])
  })

  it('merges nearby stop lines and predictions by route plus direction, keeping the shortest ETA', () => {
    expect(mergeBusStopLines(
      [{ id: 'a', ref: '500', name: 'Linha 500', direction: 'Centro' }],
      [
        { id: 'b', ref: '0500', name: 'Linha 500', direction: 'Centro' },
        { id: 'c', ref: '500', name: 'Linha 500', direction: 'Bairro' },
      ],
    )).toHaveLength(2)

    expect(mergeGeocontrolEstimates(
      [
        { lineId: '500', direction: 'Centro', minutes: 8 },
        { lineId: '500', direction: 'Bairro', minutes: 4 },
      ],
      [
        { lineId: '0500', direction: 'Centro', minutes: 3 },
        { lineId: '500', direction: 'Bairro', minutes: 9 },
      ],
    )).toEqual([
      { lineId: '0500', direction: 'Centro', minutes: 3 },
      { lineId: '500', direction: 'Bairro', minutes: 4 },
    ])
  })

  it('returns the next departures published for each terminal on the current service day', () => {
    const bundle = normalizeScheduleBundle(
      '0500',
      [
        {
          Desc_Terminal: 'Terminal Centro',
          Descricao_Hora: 'DIAS ÚTEIS',
          Descricao_Linha: 'Centro / Bairro',
          Dt_Inicio: '01/01/2026',
          Hora_Saida: '07:30',
          Linha: '0500',
          TP_Horario: 1,
          Terminal_Seq: 1,
          Tipo_Orientacao: '',
        },
        {
          Desc_Terminal: 'Terminal Centro',
          Descricao_Hora: 'DIAS ÚTEIS',
          Descricao_Linha: 'Centro / Bairro',
          Dt_Inicio: '01/01/2026',
          Hora_Saida: '08:15',
          Linha: '0500',
          TP_Horario: 1,
          Terminal_Seq: 1,
          Tipo_Orientacao: '',
        },
        {
          Desc_Terminal: 'Terminal Centro',
          Descricao_Hora: 'DIAS ÚTEIS',
          Descricao_Linha: 'Centro / Bairro',
          Dt_Inicio: '01/01/2026',
          Hora_Saida: '09:00',
          Linha: '0500',
          TP_Horario: 1,
          Terminal_Seq: 1,
          Tipo_Orientacao: '',
        },
      ],
      [],
    )

    expect(getUpcomingCeturbSchedules(bundle, '500', new Date(2026, 10, 25, 8, 0), 2)).toEqual([
      { time: '08:15', lineId: '500', terminalName: 'Terminal Centro' },
      { time: '09:00', lineId: '500', terminalName: 'Terminal Centro' },
    ])
  })

  it('sorts Ceturb terminal departures chronologically across terminals and single-digit hours', () => {
    const bundle = normalizeScheduleBundle(
      '0500',
      [
        {
          Desc_Terminal: 'Terminal B',
          Descricao_Hora: 'SÁBADO',
          Descricao_Linha: 'Centro / Bairro',
          Dt_Inicio: '01/01/2026',
          Hora_Saida: '10:00',
          Linha: '0500',
          TP_Horario: 2,
          Terminal_Seq: 2,
          Tipo_Orientacao: '',
        },
        {
          Desc_Terminal: 'Terminal A',
          Descricao_Hora: 'SÁBADO',
          Descricao_Linha: 'Centro / Bairro',
          Dt_Inicio: '01/01/2026',
          Hora_Saida: '8:45',
          Linha: '0500',
          TP_Horario: 2,
          Terminal_Seq: 1,
          Tipo_Orientacao: 'L',
        },
      ],
      [],
    )

    // 2026-11-28 is a Saturday
    expect(getUpcomingCeturbSchedules(bundle, '500', new Date(2026, 10, 28, 8, 0), 5)).toEqual([
      { time: '8:45', lineId: '500', terminalName: 'Terminal A', direction: 'L' },
      { time: '10:00', lineId: '500', terminalName: 'Terminal B' },
    ])
  })

  it('clarifies terminal departure times and renders accessible favorite control in BusStopPanel', () => {
    const html = renderToStaticMarkup(
      createElement(BusStopPanel, {
        stop,
        isFavorite: false,
        nickname: '',
        lines: [{ id: '0500', name: 'Terminal A / Terminal B', ref: '500' }],
        schedules: [],
        direction: 'Centro',
        loadingLines: false,
        enrichmentWarning: null,
        estimates: [],
        liveStatus: 'ready',
        loadingScheduleLineId: null,
        scheduleMessage: null,
        favoriteError: null,
        savingFavorite: false,
        onClose: () => {},
        onToggleFavorite: () => {},
        onSaveNickname: () => {},
        onSelectRoute: () => {},
        onLoadSchedules: () => {},
      }),
    )

    expect(html).toContain('bus-stop-favorite-button')
    expect(html).toContain('partidas do terminal, não horário de passagem neste ponto')
  })

  it('shows the specific reason when live estimates cannot be shown and hides stale estimates', () => {
    expect(SYNCABLE_SETTINGS.has('geocontrolLiveEnabled')).toBe(true)

    const cases = [
      { liveStatus: 'disabled', expected: 'Previsão desligada nas configurações' },
      { liveStatus: 'auth-required', expected: 'Faça login' },
      { liveStatus: 'no-match', expected: 'Sem correspondência para este ponto' },
      { liveStatus: 'unavailable', expected: 'Serviço não respondeu' },
      { liveStatus: 'offline', expected: 'Serviço não respondeu' },
    ] as const

    for (const { liveStatus, expected } of cases) {
      const html = renderToStaticMarkup(
        createElement(BusStopPanel, {
          stop,
          isFavorite: false,
          nickname: '',
          lines: [{ id: '0500', name: 'Terminal A / Terminal B', ref: '500' }],
          schedules: [],
          direction: 'Centro',
          loadingLines: false,
          enrichmentWarning: null,
          estimates: [{ lineId: '500', minutes: 7 }],
          estimatesUpdatedAt: 1_795_951_800_000,
          liveStatus,
          loadingScheduleLineId: null,
          scheduleMessage: null,
          favoriteError: null,
          savingFavorite: false,
          onClose: () => {},
          onToggleFavorite: () => {},
          onSaveNickname: () => {},
          onSelectRoute: () => {},
          onLoadSchedules: () => {},
        }),
      )

      expect(html).toContain(expected)
      expect(html).not.toContain('7 min')
      expect(html).not.toContain('Última atualização:')
      expect(html).not.toContain('role="alert"')
    }
  })

  it('shows last updated timestamp when live estimate data is ready', () => {
    const html = renderToStaticMarkup(
      createElement(BusStopPanel, {
        stop,
        isFavorite: false,
        nickname: '',
        lines: [{ id: '0500', name: 'Terminal A / Terminal B', ref: '500' }],
        schedules: [],
        direction: 'Centro',
        loadingLines: false,
        enrichmentWarning: null,
        estimates: [{ lineId: '500', minutes: 7 }],
        estimatesUpdatedAt: new Date(2026, 10, 29, 8, 30).getTime(),
        liveStatus: 'ready',
        loadingScheduleLineId: null,
        scheduleMessage: null,
        favoriteError: null,
        savingFavorite: false,
        onClose: () => {},
        onToggleFavorite: () => {},
        onSaveNickname: () => {},
        onSelectRoute: () => {},
        onLoadSchedules: () => {},
      }),
    )

    expect(html).toContain('500: 7 min')
    expect(html).toContain('Última atualização:')
    expect(html).toContain('29/11')
  })

  it('preserves OSM routeRefs from bus-stops.json and reports honestly when a stop has no linked lines', () => {
    const rawAsset = JSON.parse(
      readFileSync(resolve(process.cwd(), 'public', 'data', 'bus-stops.json'), 'utf8'),
    )
    const asset = parseBusStopsAsset(rawAsset)
    const stop6147 = asset.stops.find((entry) => entry[5] === '6147')
    const linkedStop = asset.stops.find((entry) => entry[9].length > 0)

    expect(stop6147).toBeDefined()
    expect(stop6147?.[9]).toEqual([])
    expect(linkedStop).toBeDefined()

    const linkedBusStop: BusStop = {
      id: linkedStop![0],
      lat: linkedStop![1],
      lon: linkedStop![2],
      municipality: linkedStop![3],
      name: linkedStop![4],
      ref: linkedStop![5],
      operator: linkedStop![6],
      shelter: linkedStop![7],
      direction: linkedStop![8],
      routeRefs: linkedStop![9],
      street: linkedStop![10],
    }
    const resolvedLines = getOsmBusStopLines(linkedBusStop, [])
    expect(resolvedLines.length).toBeGreaterThan(0)

    const unlinkedHtml = renderToStaticMarkup(
      createElement(BusStopPanel, {
        stop: { ...stop, routeRefs: [] },
        isFavorite: false,
        nickname: '',
        lines: [],
        schedules: [],
        direction: '',
        loadingLines: false,
        enrichmentWarning: null,
        estimates: [],
        liveStatus: 'ready',
        loadingScheduleLineId: null,
        scheduleMessage: null,
        favoriteError: null,
        savingFavorite: false,
        onClose: () => {},
        onToggleFavorite: () => {},
        onSaveNickname: () => {},
        onSelectRoute: () => {},
        onLoadSchedules: () => {},
      }),
    )

    expect(unlinkedHtml).toContain('Nenhuma linha vinculada a este ponto no OpenStreetMap ou no serviço.')
  })

  it('extracts numeric stop IDs and identificador/logradouro details from Geocontrol payloads', () => {
    const searchPayload: GeocontrolJson = { pontosDeParada: [6233, 6234] }
    expect(extractGeocontrolStopIds(searchPayload)).toEqual([6233, 6234])

    const detailPayload: GeocontrolJson = {
      pontosDeParada: [
        {
          id: 6233,
          identificador: '110376v',
          descricao: 'Em Frente a Antiga Casa do Cidadão Nº 147',
          logradouro: 'Rua Coronel Monjardim',
          municipio: 'VITÓRIA',
          latitude: -20.3181068,
          longitude: -40.3381927,
        },
      ],
    }
    expect(extractGeocontrolStops(detailPayload)).toEqual([
      {
        id: 6233,
        ref: '110376v',
        name: 'Em Frente a Antiga Casa do Cidadão Nº 147',
        address: 'Rua Coronel Monjardim',
        reference: '',
        direction: '',
        latitude: -20.3181068,
        longitude: -40.3381927,
      },
    ])
  })

  it('matches Geocontrol stops by ref or nearest compatible point within 100 meters', () => {
    const p6147: BusStop = {
      ...stop,
      id: 'node/4834757983',
      lat: -20.28865,
      lon: -40.29684,
      ref: '6147',
      operator: 'pmv',
      street: 'Avenida Central',
      direction: 'Centro',
      routeRefs: [],
    }

    const nearest = { id: 9001, ref: '110500v', latitude: -20.28872, longitude: -40.29684 }
    const compatible = {
      id: 9002,
      ref: '110501v',
      latitude: -20.28935,
      longitude: -40.29684,
      address: 'Av. Central',
      direction: 'Centro',
    }
    const outsideRadius = { id: 9003, latitude: -20.2902, longitude: -40.29684 }

    expect(selectBestGeocontrolStopMatch(p6147, [compatible, nearest])?.id).toBe(9002)
    expect(selectBestGeocontrolStopMatch(p6147, [outsideRadius])).toBeUndefined()
    expect(selectBestGeocontrolStopMatch(p6147, [nearest, { id: 9004, ref: '6147' }])?.id).toBe(9004)
    expect(getClosestGeocontrolStopDistance(p6147, [outsideRadius])).toBeGreaterThan(100)
  })

  it('computes live estimate minutes from Geocontrol horarioNaOrigem and horarioDoServidor', () => {
    const serverTime = 1_795_951_800_000
    const payload: GeocontrolJson = {
      horarioDoServidor: serverTime,
      pontoDeOrigemId: 6233,
      estimativas: [
        { linhaId: 800, horarioNaOrigem: serverTime + 15 * 60_000 },
        { linhaId: 506, horarioNaOrigem: serverTime - 20_000 },
      ],
    }

    expect(getGeocontrolEstimates(payload)).toEqual([
      { lineId: '800', minutes: 15 },
      { lineId: '506', minutes: 0 },
    ])
  })
})
