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
    let pushBody: string | undefined
    const fetcher: typeof fetch = async (input, init) => {
      const url = String(input)
      if (url === 'https://oauth2.googleapis.com/token') {
        return Response.json({ access_token: 'access-test', expires_in: 3600 })
      }
      if (url.endsWith('/meta/dailyBriefing')) return new Response(null, { status: init?.method === 'PATCH' ? 200 : 404 })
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
    const result = await runDailyAutomationsCron({
      OWNER_UID: 'owner-1',
      FCM_SERVICE_ACCOUNT: JSON.stringify({
        project_id: 'meu-treino-2007',
        client_email: 'test@example.com',
        private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
      }),
      GEMINI_API_KEY: 'gemini-test-secret',
      GEMINI_BRIEFING_MODEL: 'gemini-briefing-test',
    }, {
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
