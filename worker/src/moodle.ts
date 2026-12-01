export interface MoodleAttemptLimiterNamespaceLike {
  idFromName(name: string): unknown
  get(id: unknown): { fetch(request: Request): Promise<Response> }
}

interface SqlCursorLike<T> {
  toArray(): T[]
}

interface SqlStorageLike {
  exec<T = Record<string, unknown>>(query: string, ...bindings: (string | number)[]): SqlCursorLike<T>
}

interface MoodleAttemptLimiterState {
  storage: { sql: SqlStorageLike }
}

const MOODLE_ATTEMPT_WINDOW_MS = 60 * 60 * 1000
const MOODLE_MAX_ATTEMPTS = 5

export class MoodleAttemptLimiter {
  constructor(private readonly state: MoodleAttemptLimiterState) {
    this.state.storage.sql.exec(
      'CREATE TABLE IF NOT EXISTS attempts (id INTEGER PRIMARY KEY AUTOINCREMENT, attempted_at INTEGER NOT NULL)',
    )
  }

  async fetch(request: Request): Promise<Response> {
    if (request.method !== 'POST') {
      return Response.json({ allowed: false }, { status: 405 })
    }

    let nowMs: number
    try {
      const body = (await request.json()) as { nowMs?: unknown }
      if (typeof body.nowMs !== 'number' || !Number.isFinite(body.nowMs)) {
        return Response.json({ allowed: false }, { status: 400 })
      }
      nowMs = body.nowMs
    } catch {
      return Response.json({ allowed: false }, { status: 400 })
    }

    this.state.storage.sql.exec('DELETE FROM attempts WHERE attempted_at <= ?', nowMs - MOODLE_ATTEMPT_WINDOW_MS)
    const attempts = this.state.storage.sql.exec<{ count: number }>(
      'SELECT COUNT(*) AS count FROM attempts',
    ).toArray()[0]?.count ?? 0
    if (attempts >= MOODLE_MAX_ATTEMPTS) {
      return Response.json({ allowed: false })
    }

    this.state.storage.sql.exec('INSERT INTO attempts (attempted_at) VALUES (?)', nowMs)
    return Response.json({ allowed: true })
  }
}
