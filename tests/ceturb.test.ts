import { beforeEach, describe, expect, it } from 'vitest'
import {
  calculateIntegratedFare,
  calculateRoute,
  fetchFares,
  fetchItinerary,
  fetchLines,
  fetchSchedules,
  fetchTemporalIntegration,
  filterLines,
  findNextDeparture,
  getActiveDayTabForDate,
  getFavoriteLineIds,
  normalizeLineCode,
  obterUltimaPosicaoDoVeiculo,
  parseGeocontrolItineraries,
  parseGeocontrolVehiclePositions,
  toggleFavoriteLineId,
} from '../src/services/ceturbService'
import { handleRequest, resetWorkerCachesForTest, type Env } from '../worker/src/index'

const TEST_ENV: Env = {
  ALLOWED_UID: 'uid-teste-123',
  ALLOWED_ORIGINS: 'https://ianrtaniguchi.github.io,http://localhost:5173',
}

const memoryStorage = new Map<string, string>()
const mockLocalStorage = {
  getItem: (k: string) => memoryStorage.get(k) ?? null,
  setItem: (k: string, v: string) => {
    memoryStorage.set(k, String(v))
  },
  removeItem: (k: string) => {
    memoryStorage.delete(k)
  },
  clear: () => {
    memoryStorage.clear()
  },
}

describe('Ceturb-ES Service & Worker Proxy', () => {
  beforeEach(() => {
    ;(globalThis as any).localStorage = mockLocalStorage
    memoryStorage.clear()
    resetWorkerCachesForTest()
  })

  it('normaliza códigos de linha com e sem zero à esquerda ou sufixos alfanuméricos', () => {
    expect(normalizeLineCode('0500')).toEqual({ id: '0500', code: '500' })
    expect(normalizeLineCode('501')).toEqual({ id: '0501', code: '501' })
    expect(normalizeLineCode('073N')).toEqual({ id: '073N', code: '73N' })
    expect(normalizeLineCode('0401')).toEqual({ id: '0401', code: '401' })
  })

  it('persiste e alterna linhas favoritas no localStorage', () => {
    expect(getFavoriteLineIds()).toEqual([])
    const afterAdd = toggleFavoriteLineId('500')
    expect(afterAdd).toEqual(['0500'])
    expect(getFavoriteLineIds()).toEqual(['0500'])

    const afterSecond = toggleFavoriteLineId('0506')
    expect(afterSecond).toEqual(['0506', '0500'])

    const afterRemove = toggleFavoriteLineId('0500')
    expect(afterRemove).toEqual(['0506'])
  })

  it('destaca corretamente o próximo horário de saída com base no horário atual', () => {
    const slots = [
      { time: '06:00', minutesFromMidnight: 360, noteCode: null },
      { time: '12:30', minutesFromMidnight: 750, noteCode: 'L' },
      { time: '18:45', minutesFromMidnight: 1125, noteCode: null },
    ]

    const morning = new Date(2026, 7, 12, 10, 15, 0)
    const nextMorning = findNextDeparture(slots, morning)
    expect(nextMorning?.slot.time).toBe('12:30')
    expect(nextMorning?.index).toBe(1)
    expect(nextMorning?.minutesUntil).toBe(135)
    expect(nextMorning?.isTomorrow).toBe(false)

    const lateNight = new Date(2026, 7, 12, 22, 0, 0)
    const nextTomorrow = findNextDeparture(slots, lateNight)
    expect(nextTomorrow?.slot.time).toBe('06:00')
    expect(nextTomorrow?.index).toBe(0)
    expect(nextTomorrow?.isTomorrow).toBe(true)
  })

  it('identifica automaticamente a aba do dia (Dias Úteis, Sábados, Domingos)', () => {
    expect(getActiveDayTabForDate(new Date(2026, 7, 12, 12, 0, 0))).toBe('uteis') // Quarta
    expect(getActiveDayTabForDate(new Date(2026, 7, 15, 12, 0, 0))).toBe('sabado') // Sábado
    expect(getActiveDayTabForDate(new Date(2026, 7, 16, 12, 0, 0))).toBe('domingo') // Domingo
  })

  it('filtra linhas por número, nome de terminal e atalhos como "Ifes"', async () => {
    const lines = await fetchLines({
      fetcher: async () => new Response('erro', { status: 500 }),
    })
    expect(lines.length).toBeGreaterThan(10)

    const byCode = filterLines(lines, '500')
    expect(byCode.some((l) => l.code === '500')).toBe(true)

    const byIfes = filterLines(lines, 'ifes')
    expect(byIfes.length).toBeGreaterThan(0)
  })

  it('processa horários e observações reais do schema BuscaHorarios e BuscaHorarioObse', async () => {
    const mockFetcher: typeof fetch = async (input) => {
      const url = String(input)
      if (url.includes('/ceturb/schedules')) {
        return new Response(
          JSON.stringify({
            line: '0501',
            schedules: [
              {
                Desc_Terminal: 'TERMINAL JACARAIPE',
                Descricao_Hora: 'DIAS ÚTEIS',
                Descricao_Linha: 'T. JACARAIPE / T. ITAPARICA VIA T. CARAPINA/3ª PONTE',
                Dt_Inicio: '12/08/2026',
                Hora_Saida: '05:10',
                Linha: '0501',
                TP_Horario: 1,
                Terminal_Seq: 1,
                Tipo_Orientacao: ' ',
              },
              {
                Desc_Terminal: 'TERMINAL JACARAIPE',
                Descricao_Hora: 'DIAS ÚTEIS',
                Descricao_Linha: 'T. JACARAIPE / T. ITAPARICA VIA T. CARAPINA/3ª PONTE',
                Dt_Inicio: '12/08/2026',
                Hora_Saida: '16:33',
                Linha: '0501',
                TP_Horario: 1,
                Terminal_Seq: 1,
                Tipo_Orientacao: 'L',
              },
              {
                Desc_Terminal: 'TERMINAL ITAPARICA',
                Descricao_Hora: 'SÁBADO',
                Descricao_Linha: 'T. JACARAIPE / T. ITAPARICA VIA T. CARAPINA/3ª PONTE',
                Dt_Inicio: '12/08/2026',
                Hora_Saida: '07:00',
                Linha: '0501',
                TP_Horario: 2,
                Terminal_Seq: 2,
                Tipo_Orientacao: ' ',
              },
            ],
            observations: [
              {
                Tipo_Orientacao: 'L',
                Descricao_Orientacao: 'VOLTA DIRETO DO T. JACARAÍPE PARA O POSTO COLISEU',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return new Response('not found', { status: 404 })
    }

    const bundle = await fetchSchedules('501', { fetcher: mockFetcher })
    expect(bundle.lineId).toBe('0501')
    expect(bundle.lineCode).toBe('501')
    expect(bundle.effectiveDate).toBe('12/08/2026')
    expect(bundle.days.uteis.terminals).toHaveLength(1)
    expect(bundle.days.uteis.terminals[0].departures).toHaveLength(2)
    expect(bundle.days.uteis.terminals[0].departures[1].noteCode).toBe('L')
    expect(bundle.days.sabado.terminals[0].terminalName).toBe('TERMINAL ITAPARICA')
    expect(bundle.observations).toEqual([
      { code: 'L', description: 'VOLTA DIRETO DO T. JACARAÍPE PARA O POSTO COLISEU' },
    ])
  })

  it('separa itinerário em Ida (Sentido I) e Volta (Sentido V) ordenado por Sequencia', async () => {
    const mockFetcher: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          line: '0501',
          itinerary: [
            {
              Desc_Via: 'AV. FERNANDO FERRARI          ',
              Descricao_Linha: 'LINHA 501',
              Linha: '0501',
              Sentido: 'I',
              Sequencia: 2,
            },
            {
              Desc_Via: 'TERMINAL JACARAÍPE            ',
              Descricao_Linha: 'LINHA 501',
              Linha: '0501',
              Sentido: 'I',
              Sequencia: 1,
            },
            {
              Desc_Via: 'TERMINAL ITAPARICA            ',
              Descricao_Linha: 'LINHA 501',
              Linha: '0501',
              Sentido: 'V',
              Sequencia: 1,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )

    const itin = await fetchItinerary('501', { fetcher: mockFetcher })
    expect(itin.ida.map((s) => s.street)).toEqual(['TERMINAL JACARAÍPE', 'AV. FERNANDO FERRARI'])
    expect(itin.volta.map((s) => s.street)).toEqual(['TERMINAL ITAPARICA'])
  })

  it('retorna integrações temporais, tarifas e sugestões desacopladas em calculateRoute', async () => {
    const failFetcher: typeof fetch = async () => new Response('err', { status: 500 })
    const integrations = await fetchTemporalIntegration({ fetcher: failFetcher })
    expect(integrations.length).toBeGreaterThan(0)
    expect(integrations[0]).toHaveProperty('tempo_para_integracao')

    const fares = await fetchFares({ fetcher: failFetcher })
    expect(fares.modals.some((m) => m.category === 'Transcol')).toBe(true)

    const route = await calculateRoute('Laranjeiras', 'Vila Velha')
    expect(route.status).toBe('preview')
    expect(route.suggestedDirectLines.length).toBeGreaterThan(0)
  })

  it('Worker faz proxy e cache em memória das rotas /ceturb/lines e /ceturb/schedules com CORS', async () => {
    let upstreamCalls = 0
    const mockFetcher: typeof fetch = async (input) => {
      upstreamCalls += 1
      const url = String(input)
      if (url.includes('ConsultaLinha')) {
        return new Response(
          JSON.stringify([{ Linha: '0500', Descricao: 'T. VILA VELHA / T. ITACIBÁ' }]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return new Response('[]', { status: 200 })
    }

    const req1 = new Request('https://meu-treino-assistant.workers.dev/ceturb/lines?tipo=T', {
      method: 'GET',
      headers: { Origin: 'https://ianrtaniguchi.github.io' },
    })
    const res1 = await handleRequest(req1, TEST_ENV, { fetcher: mockFetcher, nowMs: 1_000 })
    expect(res1.status).toBe(200)
    expect(res1.headers.get('Access-Control-Allow-Origin')).toBe('https://ianrtaniguchi.github.io')
    const body1 = (await res1.json()) as { lines: unknown[]; cached: boolean }
    expect(body1.cached).toBe(false)
    expect(body1.lines).toHaveLength(1)
    expect(upstreamCalls).toBe(1)

    // Segunda chamada dentro do TTL deve vir do cache em memória sem bater na API da Ceturb
    const req2 = new Request('https://meu-treino-assistant.workers.dev/ceturb/lines?tipo=T', {
      method: 'GET',
      headers: { Origin: 'https://ianrtaniguchi.github.io' },
    })
    const res2 = await handleRequest(req2, TEST_ENV, { fetcher: mockFetcher, nowMs: 5_000 })
    expect(res2.status).toBe(200)
    const body2 = (await res2.json()) as { lines: unknown[]; cached: boolean }
    expect(body2.cached).toBe(true)
    expect(upstreamCalls).toBe(1)
  })

  it('calcula tarifas Ceturb-ES 2026 e isenção de integração sem cobrança dupla', async () => {
    const failFetcher: typeof fetch = async () => new Response('err', { status: 500 })
    const fares = await fetchFares({ fetcher: failFetcher })
    expect(fares.modals.find((m) => m.id === 'transcol-util')?.price).toBe(5.1)
    expect(fares.modals.find((m) => m.id === 'transcol-domingo')?.price).toBe(4.5)
    expect(fares.modals.find((m) => m.id === 'bikegv')?.price).toBe(2.55)

    // Integração física via terminal (Alimentadora + Troncal) = apenas R$ 5,10
    const terminalFare = calculateIntegratedFare(
      [
        { category: 'alimentadora', lineCode: '800' },
        { category: 'transcol', lineCode: '500', viaTerminal: true },
      ],
      { dayType: 'uteis', paymentMethod: 'cartao-gv' },
    )
    expect(terminalFare.baseFare).toBe(10.2)
    expect(terminalFare.integrationDiscount).toBe(5.1)
    expect(terminalFare.finalFare).toBe(5.1)
    expect(terminalFare.integrationApplied).toBe(true)
    expect(terminalFare.integrationType).toBe('terminal')

    // Integração temporal + modal (Municipal + Aquaviário + Transcol com Cartão GV em 90 min)
    const multiModal = calculateIntegratedFare(
      [
        { category: 'municipal', lineCode: '103' },
        { category: 'aquaviario', lineCode: '401', minutesSinceFirstBoarding: 25 },
        { category: 'transcol', lineCode: '508', minutesSinceFirstBoarding: 65 },
      ],
      { dayType: 'uteis', paymentMethod: 'cartao-gv' },
    )
    expect(multiModal.baseFare).toBe(15.3)
    expect(multiModal.integrationDiscount).toBe(10.2)
    expect(multiModal.finalFare).toBe(5.1)
    expect(multiModal.integrationType).toBe('modal-aquaviario')

    // Domingo com Cartão GV Cidadão = R$ 4,50 integrado
    const sunday = calculateIntegratedFare(
      [
        { category: 'transcol', lineCode: '501' },
        { category: 'transcol', lineCode: '503', viaTerminal: true },
      ],
      { dayType: 'domingo', paymentMethod: 'cartao-gv' },
    )
    expect(sunday.finalFare).toBe(4.5)
    expect(sunday.integrationDiscount).toBe(4.5)

    // Estudante dia útil = R$ 2,55 integrado
    const student = calculateIntegratedFare(
      [
        { category: 'municipal', lineCode: '112' },
        { category: 'transcol', lineCode: '500', minutesSinceFirstBoarding: 30 },
      ],
      { dayType: 'uteis', paymentMethod: 'estudante' },
    )
    expect(student.finalFare).toBe(2.55)

    // Fora de terminal com NFC/QR avulso não aplica integração temporal
    const avulso = calculateIntegratedFare(
      [
        { category: 'transcol', lineCode: '500' },
        { category: 'transcol', lineCode: '508', viaTerminal: false, minutesSinceFirstBoarding: 30 },
      ],
      { dayType: 'uteis', paymentMethod: 'cartao-nfc-qr' },
    )
    expect(avulso.finalFare).toBe(10.2)
    expect(avulso.integrationApplied).toBe(false)

    // calculateRoute retorna opções comparadas já com tarifa exata
    const route = await calculateRoute('T. Laranjeiras', 'T. Itaparica', {
      dayType: 'uteis',
      paymentMethod: 'cartao-gv',
    })
    expect(route.routeOptions && route.routeOptions.length > 0).toBe(true)
    expect(route.fareSummary?.finalFare).toBe(5.1)
  })

  it('lida com resposta vazia 200 da Geocontrol e faz parse/validação de itinerários e posição de veículos', async () => {
    const emptyRes = await obterUltimaPosicaoDoVeiculo([], {
      workerBaseUrl: 'https://worker.example',
      fetcher: async () => new Response('', { status: 200 }),
    })
    expect(emptyRes).toEqual([])

    const itineraries = parseGeocontrolItineraries({
      dados: [
        {
          idItinerario: 88,
          identificadorLinha: '0500',
          descricaoLinha: 'T. VILA VELHA / T. ITACIBÁ',
          sentido: 'Ida',
          coordenadas: [{ lat: -20.34, lon: -40.29 }],
        },
      ],
    })
    expect(itineraries[0]).toMatchObject({
      itineraryId: 88,
      lineCode: '500',
      direction: 'Ida',
      coordinates: [[-20.34, -40.29]],
    })

    const nowMs = 1_795_951_800_000
    const itineraryIndex = new Map(itineraries.map((it) => [it.itineraryId, it]))
    const vehicles = parseGeocontrolVehiclePositions(
      {
        dados: [
          {
            veiculoId: 3012,
            prefixo: '12345',
            placa: 'ABC1D23',
            codigoLinha: '0500',
            sentido: 'I',
            latitude: -20.315,
            longitude: -40.312,
            velocidade: 34,
            dataHora: nowMs - 30_000,
          },
          {
            veiculoId: 3013,
            itinerarioId: 88,
            placa: 'XYZ9Z99',
            latitude: -20.33,
            longitude: -40.30,
            dataHora: new Date(nowMs - 60_000).toISOString(),
          },
          // Coordenada 0,0 deve ser descartada
          {
            veiculoId: 3014,
            codigoLinha: '0501',
            latitude: 0,
            longitude: 0,
            dataHora: nowMs - 10_000,
          },
          // Coordenada fora da Grande Vitória deve ser descartada
          {
            veiculoId: 3015,
            codigoLinha: '0503',
            latitude: -23.55,
            longitude: -46.63,
            dataHora: nowMs - 10_000,
          },
          // Posição obsoleta (> 15 min) deve ser descartada
          {
            veiculoId: 3016,
            codigoLinha: '0505',
            latitude: -20.31,
            longitude: -40.31,
            dataHora: nowMs - 20 * 60_000,
          },
        ],
      },
      { itineraryIndex, nowMs },
    )
    expect(vehicles).toHaveLength(2)
    expect(vehicles[0]).toMatchObject({
      vehicleId: 3012,
      prefix: '12345',
      plate: 'ABC1D23',
      lineCode: '500',
      direction: 'Ida',
      lat: -20.315,
      lon: -40.312,
      updatedAtMs: nowMs - 30_000,
    })
    expect(vehicles[1]).toMatchObject({
      vehicleId: 3013,
      prefix: 'XYZ9Z99',
      plate: 'XYZ9Z99',
      lineCode: '500',
      direction: 'Ida',
      itineraryId: 88,
    })
  })
})
