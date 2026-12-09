import { describe, expect, it } from 'vitest'
import { getSaoPauloTimeParts, runDailyAutomationsCron } from '../src/dailyAutomations'

describe('dailyAutomations — Briefing Matinal e Revisão Semanal', () => {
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
