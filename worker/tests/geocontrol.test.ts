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
    if (endpoint === 'obterEstimativasPorOrigem' || endpoint === 'obterUltimaPosicaoDoVeiculo') {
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
      new URL('https://worker.test/geocontrol/obterEstimativasPorOrigem'),
      new Request('https://worker.test/geocontrol/obterEstimativasPorOrigem', {
        method: 'POST',
        body: JSON.stringify({ pontoDeOrigemId: 6233 }),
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
    )
    expect(faresRes.status).toBe(200)
    const fares = (await faresRes.json()) as { modals: Array<{ id: string; price: number }> }
    expect(fares.modals.find((m) => m.id === 'transcol-util')?.price).toBe(5.1)
    expect(fares.modals.find((m) => m.id === 'transcol-domingo')?.price).toBe(4.5)
    expect(fares.modals.find((m) => m.id === 'bikegv')?.price).toBe(2.55)
  })
})
