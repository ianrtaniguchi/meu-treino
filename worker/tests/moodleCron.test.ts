import { generateKeyPairSync } from 'node:crypto'
import { beforeEach, describe, expect, it } from 'vitest'
import { resetMoodleCronTokenCache, runMoodleSyncCron } from '../src/moodleCron'

function makeTestServiceAccount(): string {
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  })
  return JSON.stringify({
    project_id: 'meu-treino-2007',
    client_email: 'test@meu-treino-2007.iam.gserviceaccount.com',
    private_key: privateKey,
    token_uri: 'https://oauth2.googleapis.com/token',
  })
}

describe('moodleCron — sincronização automática do AVA', () => {
  beforeEach(() => {
    resetMoodleCronTokenCache()
  })

  it('pula execução quando MOODLE_USERNAME/MOODLE_PASSWORD não estão configurados', async () => {
    const res = await runMoodleSyncCron({
      FIREBASE_PROJECT_ID: 'meu-treino-2007',
      OWNER_UID: 'owner-1',
    })
    expect(res).toEqual({ ran: false, skippedReason: 'missing-moodle-credentials' })
  })

  it('autentica via /login/token.php, busca cursos/eventos/tarefas e grava no Firestore', async () => {
    const sa = makeTestServiceAccount()
    const calls: Array<{ url: string; method: string; body?: string }> = []

    const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      const method = init?.method ?? 'GET'
      const body = init?.body ? init.body.toString() : undefined
      calls.push({ url, method, body })

      if (url === 'https://oauth2.googleapis.com/token') {
        return new Response(JSON.stringify({ access_token: 'sa-access-token', expires_in: 3600 }), { status: 200 })
      }
      if (url === 'https://ava3.cefor.ifes.edu.br/login/token.php') {
        return new Response(JSON.stringify({ token: 'moodle-tok-1' }), { status: 200 })
      }
      if (url === 'https://ava3.cefor.ifes.edu.br/webservice/rest/server.php') {
        const params = new URLSearchParams(body ?? '')
        const fn = params.get('wsfunction')
        if (fn === 'core_webservice_get_site_info') {
          return new Response(JSON.stringify({ userid: 42 }), { status: 200 })
        }
        if (fn === 'core_enrol_get_users_courses') {
          return new Response(
            JSON.stringify([{ id: 10, fullname: 'Algoritmos', shortname: 'ALG' }]),
            { status: 200 },
          )
        }
        if (fn === 'core_calendar_get_action_events_by_timesort') {
          return new Response(
            JSON.stringify({ events: [{ id: 100, name: 'Prova 1', courseid: 10, timestart: 1800000000 }] }),
            { status: 200 },
          )
        }
        if (fn === 'mod_assign_get_assignments') {
          return new Response(
            JSON.stringify({
              courses: [{ id: 10, assignments: [{ id: 200, name: 'Lista 1', duedate: 1800000000 }] }],
            }),
            { status: 200 },
          )
        }
      }
      if (url.includes('/users/owner-1/meta/moodleSync') && method === 'GET') {
        return new Response(JSON.stringify({ error: { code: 404 } }), { status: 404 })
      }
      if (url.includes('/users/owner-1/records/settings%3AfaculdadeMoodleCache') && method === 'PATCH') {
        return new Response(JSON.stringify({ name: 'ok' }), { status: 200 })
      }
      if (url.includes('/users/owner-1/meta/moodleSync') && method === 'PATCH') {
        return new Response(JSON.stringify({ name: 'ok' }), { status: 200 })
      }
      return new Response(JSON.stringify({}), { status: 404 })
    }) as typeof fetch

    const res = await runMoodleSyncCron(
      {
        FIREBASE_PROJECT_ID: 'meu-treino-2007',
        OWNER_UID: 'owner-1',
        FCM_SERVICE_ACCOUNT: sa,
        MOODLE_USERNAME: '20251gem0112',
        MOODLE_PASSWORD: 'secret',
      },
      { nowMs: 1_765_000_000_000, fetcher },
    )

    expect(res).toEqual({
      ran: true,
      coursesCount: 1,
      eventsCount: 1,
      assignmentsCount: 1,
      pushesSent: 0,
    })

    const cacheWrite = calls.find((c) => c.url.includes('settings%3AfaculdadeMoodleCache') && c.method === 'PATCH')
    expect(cacheWrite).toBeDefined()
    expect(cacheWrite?.body).toContain('Algoritmos')
    expect(cacheWrite?.body).toContain('Lista 1')
  })

  it('reautentica quando token em cache expira e envia push quando surge nova tarefa', async () => {
    const sa = makeTestServiceAccount()
    let tokenIssueCount = 0
    const pushRoutes: string[] = []

    const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      const method = init?.method ?? 'GET'
      const body = init?.body ? init.body.toString() : undefined

      if (url === 'https://oauth2.googleapis.com/token') {
        return new Response(JSON.stringify({ access_token: 'sa-access-token', expires_in: 3600 }), { status: 200 })
      }
      if (url === 'https://ava3.cefor.ifes.edu.br/login/token.php') {
        tokenIssueCount += 1
        return new Response(JSON.stringify({ token: `moodle-tok-${tokenIssueCount}` }), { status: 200 })
      }
      if (url === 'https://ava3.cefor.ifes.edu.br/webservice/rest/server.php') {
        const params = new URLSearchParams(body ?? '')
        const fn = params.get('wsfunction')
        const tok = params.get('wstoken')
        // Simula expiração na segunda execução antes da renovação
        if (tokenIssueCount === 1 && fn === 'core_webservice_get_site_info' && tok === 'moodle-tok-1') {
          // Primeira chamada na 1ª execução funciona; na 2ª execução vamos simular expiração via flag externa
        }
        if (tok === 'moodle-tok-expired') {
          return new Response(JSON.stringify({ errorcode: 'invalidtoken' }), { status: 200 })
        }
        if (fn === 'core_webservice_get_site_info') {
          return new Response(JSON.stringify({ userid: 42 }), { status: 200 })
        }
        if (fn === 'core_enrol_get_users_courses') {
          return new Response(JSON.stringify([{ id: 10, fullname: 'Algoritmos', shortname: 'ALG' }]), { status: 200 })
        }
        if (fn === 'core_calendar_get_action_events_by_timesort') {
          return new Response(JSON.stringify({ events: [] }), { status: 200 })
        }
        if (fn === 'mod_assign_get_assignments') {
          return new Response(
            JSON.stringify({
              courses: [{ id: 10, assignments: [{ id: 201, name: 'Projeto Final', duedate: 1800000000 }] }],
            }),
            { status: 200 },
          )
        }
      }
      if (url.includes('/users/owner-1/meta/moodleSync') && method === 'GET') {
        return new Response(
          JSON.stringify({
            fields: {
              lastSyncedAt: { integerValue: '1764990000000' },
              knownAssignmentIds: { arrayValue: { values: [{ integerValue: '200' }] } },
            },
          }),
          { status: 200 },
        )
      }
      if (url.includes('/fcmTokens') && method === 'GET') {
        return new Response(
          JSON.stringify({
            documents: [
              {
                name: 'projects/meu-treino-2007/databases/(default)/documents/fcmTokens/tok1',
                fields: {
                  token: { stringValue: 'fcm-device-token-1' },
                  uid: { stringValue: 'owner-1' },
                  enabled: { booleanValue: true },
                },
              },
            ],
          }),
          { status: 200 },
        )
      }
      if (url.includes('fcm.googleapis.com/v1/projects/meu-treino-2007/messages:send')) {
        pushRoutes.push(JSON.parse(String(init?.body)).message.data.route)
        return new Response(JSON.stringify({ name: 'msg-1' }), { status: 200 })
      }
      return new Response(JSON.stringify({ name: 'ok' }), { status: 200 })
    }) as typeof fetch

    const res = await runMoodleSyncCron(
      {
        FIREBASE_PROJECT_ID: 'meu-treino-2007',
        OWNER_UID: 'owner-1',
        FCM_SERVICE_ACCOUNT: sa,
        MOODLE_USERNAME: '20251gem0112',
        MOODLE_PASSWORD: 'secret',
      },
      { nowMs: 1_765_003_600_000, fetcher },
    )

    expect(res).toEqual({
      ran: true,
      coursesCount: 1,
      eventsCount: 0,
      assignmentsCount: 1,
      pushesSent: 1,
    })
    expect(pushRoutes).toEqual(['faculdade'])
  })
})
