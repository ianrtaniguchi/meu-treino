import { createRequire } from 'node:module'

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite')
import { afterEach, expect, it, vi } from 'vitest'
import { GroqQuota, providerRetryAfter } from '../src/groq-quota'

afterEach(() => vi.useRealTimers())

it('reserves capacity across concurrent calls, reconciles usage, and honors provider cooldown', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-13T12:00:00Z'))
  const sqlite = new DatabaseSync(':memory:')
  const eager = new GroqQuota({
    storage: { sql: { exec: <T>(query: string, ...args: (string | number)[]) => {
      const rows = sqlite.prepare(query).all(...args) as T[]
      return { toArray: () => rows }
    } } },
  })
  const send = async (path: string, body: object) => (await eager.fetch(new Request('https://quota.test/' + path, {
    method: 'POST', body: JSON.stringify({ lane: 'chat', ...body }),
  }))).json() as Promise<{ id?: string; retryAfter?: number }>
  const [first, second] = await Promise.all([send('reserve', { tokens: 5000 }), send('reserve', { tokens: 5000 })])
  expect(first.id).toBeDefined()
  expect(second.retryAfter).toBe(60)
  await send('finish', { id: first.id, tokens: 2000, status: 200 })
  const accepted = await send('reserve', { tokens: 5000 })
  expect(accepted.id).toBeDefined()
  await send('finish', { id: accepted.id, status: 429, retryAfter: 125 })
  expect((await send('reserve', { lane: 'audio' })).retryAfter).toBe(125)
  vi.advanceTimersByTime(125_000)
  expect((await send('reserve', { tokens: 5000 })).id).toBeDefined()
  sqlite.close()
})

it('reads seconds and HTTP-date Retry-After', () => {
  expect(providerRetryAfter(new Headers({ 'Retry-After': '2' }), 0)).toBe(2)
  expect(providerRetryAfter(new Headers({ 'Retry-After': 'Thu, 01 Jan 1970 00:00:15 GMT' }), 0)).toBe(15)
})
