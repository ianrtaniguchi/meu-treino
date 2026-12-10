import { beforeEach, describe, expect, it } from 'vitest'
import {
  GEOCONTROL_BASE_URL,
  GEOCONTROL_ENDPOINTS,
  handleCeturbProxyRequest,
  handleGeocontrolProxyRequest,
  resetCeturbCachesForTest,
} from '../src/ceturb'

const corsHeaders = {
  'Access-Control-Allow-Origin': 'https://example.test',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
}

describe('Geocontrol proxy allowlist', () => {
  beforeEach(() => {
    resetCeturbCachesForTest()
  })

  it.each(GEOCONTROL_ENDPOINTS)('forwards the allowed endpoint %s', async (endpoint) => {
    let forwardedUrl = ''
    let forwardedInit: RequestInit | undefined
    const fetcher: typeof fetch = async (input, init) => {
      forwardedUrl = String(input)
      forwardedInit = init
      return new Response(JSON.stringify({ ok: true }), {
        headers: { 'Content-Type': 'application/json' },
      })
    }

    const response = await handleGeocontrolProxyRequest(
      new URL(`https://worker.test/geocontrol/${endpoint}`),
      new Request(`https://worker.test/geocontrol/${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ probe: true }),
      }),
      corsHeaders,
      { fetcher, retryDelayMs: 0 },
    )

    expect(response.status).toBe(200)
    expect(forwardedUrl).toBe(`${GEOCONTROL_BASE_URL}/${endpoint}`)
    expect(forwardedInit?.method).toBe('POST')
    expect(new Headers(forwardedInit?.headers).get('Content-Type')).toBe('application/json')
    expect(forwardedInit?.body).toBe(JSON.stringify({ probe: true }))
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(
      corsHeaders['Access-Control-Allow-Origin'],
    )
    if (endpoint === 'obterUltimaPosicaoDoVeiculo') {
      expect(response.headers.get('Cache-Control')).toBe('no-store')
    }
  })

  it('rejects endpoints outside the allowlist without contacting the upstream', async () => {
    let requested = false
    const fetcher: typeof fetch = async () => {
      requested = true
      return new Response(JSON.stringify({ ok: true }))
    }
    const endpoint = 'proximaRota'
    const url = new URL(`https://worker.test/geocontrol/${endpoint}`)

    const response = await handleGeocontrolProxyRequest(
      url,
      new Request(url, { method: 'POST', body: '{}' }),
      corsHeaders,
      { fetcher },
    )

    expect(response.status).toBe(403)
    expect(requested).toBe(false)
  })

  it('returns 400 when the endpoint segment is missing', async () => {
    const response = await handleGeocontrolProxyRequest(
      new URL('https://worker.test/geocontrol/'),
      new Request('https://worker.test/geocontrol/', { method: 'POST', body: '{}' }),
      corsHeaders,
    )

    expect(response.status).toBe(400)
  })

  it('normalizes empty 200/204 responses into [] JSON without failing', async () => {
    const fetcher: typeof fetch = async () => new Response('', { status: 200 })

    const response = await handleGeocontrolProxyRequest(
      new URL('https://worker.test/geocontrol/obterUltimaPosicaoDoVeiculo'),
      new Request('https://worker.test/geocontrol/obterUltimaPosicaoDoVeiculo', {
        method: 'POST',
        body: JSON.stringify({}),
      }),
      corsHeaders,
      { fetcher, retryDelayMs: 0 },
    )

    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toContain('application/json')
    expect(await response.json()).toEqual([])
  })

  it('retries once on transient 503 HTML outage and returns structured JSON if still down', async () => {
    let attempts = 0
    const html503Fetcher: typeof fetch = async () => {
      attempts += 1
      return new Response('<html><body><h1>503 Service Unavailable</h1></body></html>', {
        status: 503,
        headers: { 'Content-Type': 'text/html' },
      })
    }

    const downRes = await handleGeocontrolProxyRequest(
      new URL('https://worker.test/geocontrol/pesquisarPontosDeParada'),
      new Request('https://worker.test/geocontrol/pesquisarPontosDeParada', {
        method: 'POST',
        body: JSON.stringify({ texto: 'vitoria' }),
      }),
      corsHeaders,
      { fetcher: html503Fetcher, retryDelayMs: 0 },
    )

    expect(attempts).toBe(2)
    expect(downRes.status).toBe(503)
    expect(downRes.headers.get('Content-Type')).toContain('application/json')
    const downJson = (await downRes.json()) as { code: string; retryable: boolean }
    expect(downJson.code).toBe('GEOCONTROL_UNAVAILABLE')
    expect(downJson.retryable).toBe(true)

    let recoverAttempt = 0
    const recoverFetcher: typeof fetch = async () => {
      recoverAttempt += 1
      if (recoverAttempt === 1) return new Response('503', { status: 503 })
      return new Response(JSON.stringify({ pontosDeParada: [6233] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    const okRes = await handleGeocontrolProxyRequest(
      new URL('https://worker.test/geocontrol/pesquisarPontosDeParada'),
      new Request('https://worker.test/geocontrol/pesquisarPontosDeParada', {
        method: 'POST',
        body: JSON.stringify({ texto: 'vitoria' }),
      }),
      corsHeaders,
      { fetcher: recoverFetcher, retryDelayMs: 0 },
    )
    expect(recoverAttempt).toBe(2)
    expect(okRes.status).toBe(200)
    expect(await okRes.json()).toEqual({ pontosDeParada: [6233] })
  })

  it('serves stale /ceturb/lines cache when upstream returns 429 empty body and returns updated 2026 fares', async () => {
    let call = 0
    const fetcher: typeof fetch = async () => {
      call += 1
      if (call === 1) {
        return new Response(JSON.stringify([{ Linha: '0500', Descricao: 'T. VV / T. ITACIBA' }]), {
          status: 200,
        })
      }
      return new Response('', { status: 429 })
    }

    const freshRes = await handleCeturbProxyRequest(
      new URL('https://worker.test/ceturb/lines?tipo=T'),
      new Request('https://worker.test/ceturb/lines?tipo=T'),
      corsHeaders,
      { fetcher, nowMs: 1_000, retryDelayMs: 0 },
    )
    expect(freshRes.status).toBe(200)

    const staleRes = await handleCeturbProxyRequest(
      new URL('https://worker.test/ceturb/lines?tipo=T'),
      new Request('https://worker.test/ceturb/lines?tipo=T'),
      corsHeaders,
      { fetcher, nowMs: 10 * 60 * 60_000, retryDelayMs: 0 },
    )
    expect(staleRes.status).toBe(200)
    const staleJson = (await staleRes.json()) as { stale?: boolean; lines: unknown[] }
    expect(staleJson.stale).toBe(true)
    expect(staleJson.lines).toHaveLength(1)

    const faresRes = await handleCeturbProxyRequest(
      new URL('https://worker.test/ceturb/fares'),
      new Request('https://worker.test/ceturb/fares'),
      corsHeaders,
      {
        fetcher: async () => new Response('', { status: 401 }),
        retryDelayMs: 0,
      },
    )
    expect(faresRes.status).toBe(200)
    const fares = (await faresRes.json()) as { modals: Array<{ id: string; price: number }> }
    expect(fares.modals.find((m) => m.id === 'transcol-util')?.price).toBe(5.1)
    expect(fares.modals.find((m) => m.id === 'transcol-domingo')?.price).toBe(4.5)
    expect(fares.modals.find((m) => m.id === 'bikegv')?.price).toBe(2.55)
  })

  it('prioritizes api.partidas.ceturb.es.gov.br (with optional JWT login) for schedules, bulk sync, itineraries, SITRIP and Aquaviário', async () => {
    const calledUrls: string[] = []
    const fetcher: typeof fetch = async (input, init) => {
      const u = String(input)
      calledUrls.push(u)
      if (u.endsWith('/api/auth/login')) {
        return new Response(JSON.stringify({ token: 'jwt-partidas-123' }), { status: 200 })
      }
      const auth = new Headers(init?.headers).get('Authorization')
      expect(auth).toBe('Bearer jwt-partidas-123')

      if (u.includes('ObterTodosOsQuadrosDeHorarios') && u.includes('transcolquadrohorario')) {
        return new Response(
          JSON.stringify({
            dados: [
              {
                codigo_linha: '501',
                descricao_linha: 'T. JACARAÍPE / T. ITAPARICA',
                hora_saida: '06:10',
                tp_horario: 1,
                descricao_hora: 'DIAS ÚTEIS',
                desc_terminal: 'TERMINAL JACARAIPE',
                terminal_seq: 1,
                tipo_orientacao: 'L',
                descricao_orientacao: 'VOLTA DIRETO DO T. JACARAÍPE',
                dt_inicio: '12/08/2026',
              },
            ],
          }),
          { status: 200 },
        )
      }
      if (u.includes('ObterTodosOsQuadrosDeHorarios') && u.includes('aquaviarioquadrohorario')) {
        return new Response(
          JSON.stringify([
            {
              codigo_linha: '0401',
              descricao_linha: 'PORTO DE SANTANA / PRAÇA DO PAPA VIA RODOVIÁRIA - AQUAVIÁRIO',
              hora_saida: '06:15',
              tp_horario: 1,
              descricao_hora: 'DIAS ÚTEIS',
              desc_terminal: 'PORTO DE SANTANA',
            },
          ]),
          { status: 200 },
        )
      }
      if (u.includes('ObterItineariosPorLinhaPorBuscaExata')) {
        return new Response(
          JSON.stringify([
            { codigo_linha: '501', desc_via: 'AV. FERNANDO FERRARI', sentido: 'I', sequencia: 1 },
            { codigo_linha: '501', desc_via: 'RETA DA PENHA', sentido: 'V', sequencia: 1 },
          ]),
          { status: 200 },
        )
      }
      if (u.includes('RetornarQuadrosTarifariosDoSITRIP')) {
        return new Response(
          JSON.stringify([
            {
              linha: '015',
              origem: 'VITÓRIA',
              destino: 'GUARAPARI',
              tipo_servico: 'Convencional',
              valor: 21.5,
            },
          ]),
          { status: 200 },
        )
      }
      return new Response('[]', { status: 200 })
    }

    const env = {
      CETURB_PARTIDAS_LOGIN: 'svc_user',
      CETURB_PARTIDAS_PASSWORD: 'svc_password',
    }

    const bulkRes = await handleCeturbProxyRequest(
      new URL('https://worker.test/ceturb/schedules/bulk'),
      new Request('https://worker.test/ceturb/schedules/bulk'),
      corsHeaders,
      { fetcher, env, nowMs: 1_000, retryDelayMs: 0 },
    )
    expect(bulkRes.status).toBe(200)
    const bulkBody = (await bulkRes.json()) as {
      source: string
      lineCount: number
      schedulesByLine: Record<string, { schedules: unknown[]; observations: unknown[] }>
    }
    expect(bulkBody.source).toBe('ceturb-partidas-bulk')
    expect(bulkBody.lineCount).toBe(2)
    expect(bulkBody.schedulesByLine['0501'].schedules).toHaveLength(1)
    expect(bulkBody.schedulesByLine['0501'].observations).toEqual([
      { Tipo_Orientacao: 'L', Descricao_Orientacao: 'VOLTA DIRETO DO T. JACARAÍPE' },
    ])
    expect(bulkBody.schedulesByLine['0401'].schedules).toHaveLength(1)

    // Subsequent single-line query for 501 is served directly from the warmed bulk cache
    const callsBeforeSingle = calledUrls.length
    const singleRes = await handleCeturbProxyRequest(
      new URL('https://worker.test/ceturb/schedules?line=501'),
      new Request('https://worker.test/ceturb/schedules?line=501'),
      corsHeaders,
      { fetcher, env, nowMs: 2_000, retryDelayMs: 0 },
    )
    expect(singleRes.status).toBe(200)
    expect(calledUrls.length).toBe(callsBeforeSingle)

    const itinRes = await handleCeturbProxyRequest(
      new URL('https://worker.test/ceturb/itinerary?line=501'),
      new Request('https://worker.test/ceturb/itinerary?line=501'),
      corsHeaders,
      { fetcher, env, nowMs: 2_000, retryDelayMs: 0 },
    )
    expect(itinRes.status).toBe(200)
    const itinBody = (await itinRes.json()) as { source: string; itinerary: Array<{ Sentido: string }> }
    expect(itinBody.source).toBe('ceturb-partidas-api')
    expect(itinBody.itinerary).toHaveLength(2)

    const faresRes = await handleCeturbProxyRequest(
      new URL('https://worker.test/ceturb/fares'),
      new Request('https://worker.test/ceturb/fares'),
      corsHeaders,
      { fetcher, env, nowMs: 2_000, retryDelayMs: 0 },
    )
    const faresBody = (await faresRes.json()) as {
      source: string
      sitripSections: Array<{ origin: string; destination: string; price: number }>
      modals: Array<{ id: string }>
    }
    expect(faresBody.source).toBe('ceturb-partidas-sitrip+gv')
    expect(faresBody.sitripSections[0]).toMatchObject({
      origin: 'VITÓRIA',
      destination: 'GUARAPARI',
      price: 21.5,
    })
    expect(faresBody.modals.some((m) => m.id === 'sitrip-intermunicipal')).toBe(true)
  })

  it('falls back seamlessly from api.partidas (401/503) to api.onibus (including alphanumeric 073N) and CKAN Dados Abertos ES', async () => {
    const fetcher: typeof fetch = async (input) => {
      const u = String(input)
      if (u.includes('api.partidas.ceturb.es.gov.br')) {
        return new Response('', { status: 401 })
      }
      if (u.endsWith('/api/BuscaHorarios/73')) {
        return new Response(
          JSON.stringify([
            {
              Linha: '0073',
              Hora_Saida: '06:05',
              TP_Horario: 1,
              Descricao_Hora: 'DIAS ÚTEIS',
              Desc_Terminal: 'TABUAZEIRO',
              Terminal_Seq: 1,
              Tipo_Orientacao: 'N',
            },
            {
              Linha: '0073',
              Hora_Saida: '07:10',
              TP_Horario: 1,
              Descricao_Hora: 'DIAS ÚTEIS',
              Desc_Terminal: 'TABUAZEIRO',
              Terminal_Seq: 1,
              Tipo_Orientacao: 'S',
            },
          ]),
          { status: 200 },
        )
      }
      if (u.endsWith('/api/BuscaHorarioObse/73')) {
        return new Response(
          JSON.stringify([
            { Tipo_Orientacao: 'N', Descricao_Orientacao: 'LINHA 073N VIA BEIRA MAR' },
            { Tipo_Orientacao: 'S', Descricao_Orientacao: 'LINHA 073S VIA JUCUTUQUARA' },
          ]),
          { status: 200 },
        )
      }
      if (u.includes('dados.es.gov.br/api/3/action/datastore_search')) {
        return new Response(
          JSON.stringify({
            success: true,
            result: {
              records: [
                {
                  'Linha Municipal': '010B',
                  'Linha Transcol': '506',
                  Logradouro: 'AV. VITÓRIA',
                  Sentido: 'Ida',
                },
              ],
            },
          }),
          { status: 200 },
        )
      }
      return new Response('not found', { status: 404 })
    }

    const alphaSchedRes = await handleCeturbProxyRequest(
      new URL('https://worker.test/ceturb/schedules?line=073N'),
      new Request('https://worker.test/ceturb/schedules?line=073N'),
      corsHeaders,
      { fetcher, nowMs: 1_000, retryDelayMs: 0 },
    )
    expect(alphaSchedRes.status).toBe(200)
    const alphaBody = (await alphaSchedRes.json()) as {
      source: string
      line: string
      schedules: Array<{ Hora_Saida: string; Linha: string }>
      observations: Array<{ Tipo_Orientacao: string }>
    }
    expect(alphaBody.source).toBe('ceturb-onibus-fallback')
    expect(alphaBody.line).toBe('073N')
    expect(alphaBody.schedules).toHaveLength(1)
    expect(alphaBody.schedules[0].Hora_Saida).toBe('06:05')
    expect(alphaBody.observations).toEqual([
      { Tipo_Orientacao: 'N', Descricao_Orientacao: 'LINHA 073N VIA BEIRA MAR' },
    ])

    const intRes = await handleCeturbProxyRequest(
      new URL('https://worker.test/ceturb/integrations'),
      new Request('https://worker.test/ceturb/integrations'),
      corsHeaders,
      { fetcher, nowMs: 1_000, retryDelayMs: 0 },
    )
    expect(intRes.status).toBe(200)
    const intBody = (await intRes.json()) as {
      source: string
      integrations: Array<{ linha_origem: string; linha_destino: string; local: string }>
    }
    expect(intBody.source).toBe('dados-es-ckan+pit-reference')
    expect(
      intBody.integrations.some(
        (i) => i.linha_origem === '010B' && i.linha_destino === '506' && i.local.includes('AV. VITÓRIA'),
      ),
    ).toBe(true)
  })
})
