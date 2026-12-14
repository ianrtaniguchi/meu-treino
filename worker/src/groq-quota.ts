import { groqLimits } from './groq-observability'

type Lane = 'chat' | 'audio'
type Decision = { id: string } | { retryAfter: number }
type Usage = ReturnType<typeof groqLimits>
type Sql = { exec<T = Record<string, unknown>>(query: string, ...args: (string | number)[]): { toArray(): T[] } }
export interface GroqQuotaBinding {
  idFromName(name: string): unknown
  get(id: unknown): { fetch(request: Request): Promise<Response> }
}

const minute = 60_000
const day = 24 * 60 * minute
const limits = { chat: { rpm: 30, rpd: 1000 }, audio: { rpm: 20, rpd: 2000 } }

export function providerRetryAfter(headers: Headers, now: number) {
  const raw = headers.get('retry-after')?.trim() ?? ''
  const value = /^\d+$/.test(raw) ? Number(raw) : Math.ceil((Date.parse(raw) - now) / 1000)
  return Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

function resetSeconds(raw?: string) {
  const unit = { h: 3600, m: 60, s: 1, ms: 0.001 }
  return Math.ceil([...((raw ?? '').matchAll(/(\d+(?:\.\d+)?)(ms|s|m|h)/g))]
    .reduce((total, [, value, suffix]) => total + Number(value) * unit[suffix as keyof typeof unit], 0))
}

export class GroqQuota {
  private readonly sql: Sql

  constructor(state: { storage: { sql: Sql } }) {
    this.sql = state.storage.sql
    this.sql.exec('CREATE TABLE IF NOT EXISTS requests (id TEXT PRIMARY KEY, lane TEXT NOT NULL, at INTEGER NOT NULL, tokens INTEGER NOT NULL)')
    this.sql.exec('CREATE INDEX IF NOT EXISTS requests_at ON requests (at)')
    this.sql.exec('CREATE TABLE IF NOT EXISTS cooldowns (scope TEXT PRIMARY KEY, until_ms INTEGER NOT NULL)')
  }

  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname
    const now = Date.now()
    if (path === '/status') {
      const cooldowns = this.sql.exec('SELECT scope, until_ms FROM cooldowns WHERE until_ms > ?', now).toArray()
      return Response.json({ cooldowns })
    }
    const body = await request.json() as {
      lane: Lane; id?: string; tokens?: number; status?: number; retryAfter?: number; limits?: Usage
    }
    if (path === '/finish') {
      if (body.id && body.tokens !== undefined) {
        this.sql.exec('UPDATE requests SET tokens = ? WHERE id = ?', body.tokens, body.id)
      }
      const headers = body.limits
      const wait = body.status === 429
        ? Math.max(1, body.retryAfter ?? (headers?.remainingDailyRequests === 0
          ? resetSeconds(headers.dailyRequestsReset) || 60
          : resetSeconds(headers?.minuteTokensReset) || 60))
        : Math.max(headers?.remainingDailyRequests === 0 ? resetSeconds(headers.dailyRequestsReset) || 60 : 0,
          headers?.remainingMinuteTokens === 0 ? resetSeconds(headers.minuteTokensReset) || 60 : 0)
      if (wait > 0) {
        this.sql.exec('INSERT INTO cooldowns VALUES (?, ?) ON CONFLICT(scope) DO UPDATE SET until_ms = MAX(until_ms, excluded.until_ms)',
          body.status === 429 ? 'groq' : body.lane, now + wait * 1000)
      }
      return Response.json({ retryAfter: wait })
    }
    if (path !== '/reserve' || !Object.hasOwn(limits, body.lane)) return new Response(null, { status: 400 })
    this.sql.exec('DELETE FROM requests WHERE at <= ?', now - day)
    const cooldown = this.sql.exec<{ until_ms: number }>(
      "SELECT until_ms FROM cooldowns WHERE scope IN ('groq', ?) ORDER BY until_ms DESC LIMIT 1", body.lane,
    ).toArray()[0]?.until_ms ?? 0
    if (cooldown > now) return Response.json({ retryAfter: Math.ceil((cooldown - now) / 1000) })
    const recent = this.sql.exec<{ at: number; tokens: number }>(
      'SELECT at, tokens FROM requests WHERE lane = ? ORDER BY at', body.lane,
    ).toArray()
    const lastMinute = recent.filter((entry) => entry.at > now - minute)
    const policy = limits[body.lane]
    const tokens = body.tokens ?? 0
    if (recent.length >= policy.rpd || recent.reduce((sum, item) => sum + item.tokens, tokens) > 200_000) {
      return Response.json({ retryAfter: Math.max(1, Math.ceil(((recent[0]?.at ?? now) + day - now) / 1000)) })
    }
    if (lastMinute.length >= policy.rpm || (lastMinute.length > 0 && lastMinute.reduce((sum, item) => sum + item.tokens, tokens) > 8_000)) {
      return Response.json({ retryAfter: Math.max(1, Math.ceil((lastMinute[0].at + minute - now) / 1000)) })
    }
    const id = crypto.randomUUID()
    this.sql.exec('INSERT INTO requests VALUES (?, ?, ?, ?)', id, body.lane, now, tokens)
    return Response.json({ id })
  }
}

export async function quotaRequest(binding: GroqQuotaBinding, path: string, body?: object) {
  const stub = binding.get(binding.idFromName('groq-organization'))
  const response = await stub.fetch(new Request('https://quota.internal' + path, body && {
    method: 'POST', body: JSON.stringify(body),
  }))
  if (!response.ok) throw new Error('Groq quota storage unavailable')
  return response
}

export async function reserveGroq(binding: GroqQuotaBinding | undefined, lane: Lane, tokens = 0): Promise<Decision> {
  return binding
    ? await (await quotaRequest(binding, '/reserve', { lane, tokens })).json() as Decision
    : { id: '' }
}

export async function reportGroq(
  binding: GroqQuotaBinding | undefined, lane: Lane, id: string, response: Response, tokens?: number,
) {
  const retryAfter = providerRetryAfter(response.headers, Date.now())
  if (!binding || !id) return retryAfter
  try {
    const report = await quotaRequest(binding, '/finish', {
      lane, id, status: response.status, retryAfter, tokens, limits: groqLimits(response.headers),
    })
    return retryAfter ?? (await report.json() as { retryAfter: number }).retryAfter
  } catch {
    // Preserve an already generated response and keep the conservative reservation.
    console.warn(JSON.stringify({ event: 'groq_quota_report_failed', lane }))
    return retryAfter
  }
}
