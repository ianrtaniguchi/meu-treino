import { generateKeyPairSync } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { getSaoPauloTimeParts, runDailyAutomationsCron } from '../src/dailyAutomations'

describe('dailyAutomations — Briefing Matinal e Revisão Semanal', () => {
  it.each([
    [200, 'Senhor, sua reunião é hoje.'],
    [429, 'Bom dia, senhor. Hoje você tem 1 compromisso(s): Reunião.'],
  ])('envia o briefing como texto no push com retorno Gemini %s', async (status, expected) => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const geminiRequests: Array<{ body: unknown; key: string | null }> = []
    let reserved = false
    let pushBody: string | undefined
    const fetcher: typeof fetch = async (input, init) => {
      const url = String(input)
      if (url === 'https://oauth2.googleapis.com/token') {
        return Response.json({ access_token: 'access-test', expires_in: 3600 })
      }
      if (url.includes('/meta/dailyBriefing')) {
        if (init?.method === 'PATCH') {
          expect(url).toContain('currentDocument.exists=false')
          reserved = true
          return Response.json({})
        }
        return reserved
          ? Response.json({ fields: { lastDate: { stringValue: '2026-12-10' } } })
          : new Response(null, { status: 404 })
      }
      if (url === 'https://generativelanguage.googleapis.com/v1beta/models/gemini-briefing-test:generateContent') {
        geminiRequests.push({
          body: JSON.parse(String(init?.body)),
          key: new Headers(init?.headers).get('x-goog-api-key'),
        })
        return Response.json({
          candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"briefing":"Senhor, sua reunião é hoje."}' }] } }],
        }, { status })
      }
      if (url.endsWith('/fcmTokens?pageSize=100')) {
        return Response.json({ documents: [{
          name: 'fcmTokens/device',
          fields: { token: { stringValue: 'device-token-test' }, uid: { stringValue: 'owner-1' } },
        }] })
      }
      if (url.endsWith('/messages:send')) {
        pushBody = JSON.parse(String(init?.body)).message.notification.body
        return Response.json({ name: 'message-test' })
      }
      throw new Error(`Requisição inesperada: ${url}`)
    }
    const env = {
      OWNER_UID: 'owner-1',
      FCM_SERVICE_ACCOUNT: JSON.stringify({
        project_id: 'meu-treino-2007',
        client_email: 'test@example.com',
        private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
      }),
      GEMINI_API_KEY: 'gemini-test-secret',
      GEMINI_BRIEFING_MODEL: 'gemini-briefing-test',
    }
    const result = await runDailyAutomationsCron(env, {
      fetcher,
      nowMs: Date.parse('2026-12-10T10:05:00Z'),
      listTodayEvents: async () => [{ summary: 'Reunião' }],
    })
    expect(result).toEqual({ morningRan: true, weeklyReviewRan: false })
    expect(geminiRequests).toHaveLength(1)
    expect(geminiRequests[0]).toMatchObject({
      key: 'gemini-test-secret',
      body: {
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: { type: 'OBJECT', required: ['briefing'] },
        },
      },
    })
    expect(pushBody).toBe(expected)
    for (const minute of ['10', '15']) {
      await expect(runDailyAutomationsCron(env, {
        fetcher, nowMs: Date.parse(`2026-12-10T10:${minute}:00Z`),
      })).resolves.toEqual({ morningRan: false, weeklyReviewRan: false })
    }
    expect(geminiRequests).toHaveLength(1)
  })

  it.each([200, 403, 500, 409, 412])('bloqueia repetições ou falhas de reserva (%s)', async (status) => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    let claims = 0
    const fetcher: typeof fetch = async (input, init) => {
      const url = String(input)
      if (url === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'test', expires_in: 3600 })
      if (url.includes('/meta/dailyBriefing')) {
        if (init?.method === 'PATCH') {
          claims++
          expect(url).toContain('currentDocument.exists=false')
          return new Response(null, { status })
        }
        if (status === 200) return Response.json({ fields: { lastDate: { stringValue: '2026-12-10' } } })
        return new Response(null, { status: status === 403 ? 403 : 404 })
      }
      throw new Error(`Unexpected downstream request: ${url}`)
    }
    const run = runDailyAutomationsCron({
      OWNER_UID: 'owner-1',
      FCM_SERVICE_ACCOUNT: JSON.stringify({ project_id: 'meu-treino-2007', client_email: 'test@example.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) }),
    }, { fetcher, nowMs: Date.parse('2026-12-10T10:05:00Z') })
    if (status === 403 || status === 500) await expect(run).rejects.toThrow('HTTP')
    else await expect(run).resolves.toEqual({ morningRan: false, weeklyReviewRan: false })
    expect(claims).toBe(status === 200 || status === 403 ? 0 : 1)
  })

  it('converte timestamp UTC para horário de São Paulo corretamente', () => {
    // 2026-12-13 é domingo; 10:05 UTC = 07:05 BRT
    const ms = Date.parse('2026-12-13T10:05:00Z')
    const sp = getSaoPauloTimeParts(ms)
    expect(sp).toEqual({
      dateStr: '2026-12-13',
      weekday: 0,
      hour: 7,
      minute: 5,
    })
  })

  it('não executa fora das janelas configuradas', async () => {
    const ms = Date.parse('2026-12-09T15:00:00Z') // 12:00 BRT
    const res = await runDailyAutomationsCron(
      { OWNER_UID: 'owner-1', FCM_SERVICE_ACCOUNT: '{"client_email":"a","private_key":"b"}' },
      { nowMs: ms },
    )
    expect(res).toEqual({ morningRan: false, weeklyReviewRan: false })
  })
})
