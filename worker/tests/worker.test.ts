import { LocalModels } from '../src/local-models'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { notifyDiscordHealthWebhook } from '../src/ifes'
import {
  apagar_evento,
  buildFirestoreUserDocUrl,
  check_pc_status,
  criar_evento,
  delegate_github_task,
  dispatch_pc_task,
  editar_evento,
  get_pc_task_status,
  GITHUB_API_BASE_URL,
  GOOGLE_CALENDAR_EVENTS_URL,
  GOOGLE_JWKS_URL,
  GOOGLE_OAUTH_TOKEN_URL,
  GROQ_CHAT_URL,
  GROQ_TRANSCRIBE_URL,
  FISH_AUDIO_TTS_URL,
  DEFAULT_FISH_AUDIO_REFERENCE_ID,
  DEFAULT_FISH_AUDIO_MODEL,
  handleRequest,
  isValidGroqApiKey,
  listar_eventos,
  normalizeAudioFilename,
  parseFacultyScheduleContent,
  resetWorkerCachesForTest,
  resume_pc_task,
  MoodleAttemptLimiter,
  type Env,
  type JsonWebKeyWithKid,
} from '../src/index'
import { decodeFirestoreDoc, encodeFirestoreFields } from '../src/ifes'
import { computeNextReminderTriggerAtUtc, normalizeReminderRecurrence } from '../src/ifes'

describe('lembretes push mensais', () => {
  it('avança um vencimento mensal preservando o dia, horário e o último dia de meses curtos', () => {
    expect(normalizeReminderRecurrence('monthly', 1)).toBe('monthly')
    expect(normalizeReminderRecurrence('monthly', 32)).toBe('none')
    expect(computeNextReminderTriggerAtUtc(
      '2026-02-28T12:00:00.000Z',
      'monthly',
      Date.parse('2026-02-28T12:00:00.000Z'),
      1,
    )).toBe('2026-03-31T12:00:00.000Z')
    expect(computeNextReminderTriggerAtUtc(
      '2026-03-30T12:00:00.000Z',
      'monthly',
      Date.parse('2026-03-30T12:00:00.000Z'),
      31,
    )).toBe('2026-04-29T12:00:00.000Z')
  })
})

function bytesToBase64Url(bytes: Uint8Array): string {
  const b64 = Buffer.from(bytes).toString('base64')
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function jsonToBase64Url(obj: unknown): string {
  return bytesToBase64Url(new TextEncoder().encode(JSON.stringify(obj)))
}

let privateKey: CryptoKey
let publicJwk: JsonWebKeyWithKid
const KID = 'test-key-id-1'
const PROJECT_ID = 'meu-treino-2007'
const MY_UID = 'uid-autorizado-12345'
const ALLOWED_ORIGIN = 'https://treino.taniguchi.dev'
const VALID_FIRESTORE_KEY = 'gsk_ChaveValidaDeTesteNoFirestore1234567890ABCD'

async function signTestJwt(
  payload: Record<string, unknown>,
  header: Record<string, unknown> = { alg: 'RS256', kid: KID, typ: 'JWT' },
): Promise<string> {
  const h = jsonToBase64Url(header)
  const p = jsonToBase64Url(payload)
  const signingInput = new TextEncoder().encode(`${h}.${p}`)
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', privateKey, signingInput)
  return `${h}.${p}.${bytesToBase64Url(new Uint8Array(sig))}`
}

function makeBaseEnv(): Env {
  return {
    GROQ_API_KEY: VALID_FIRESTORE_KEY,
    GROQ_MODEL: 'openai/gpt-oss-120b',
    GEMINI_API_KEY: 'gemini-test-secret',
    GROQ_REASONING_EFFORT: 'medium',
    FIREBASE_PROJECT_ID: PROJECT_ID,
    OWNER_UID: MY_UID,
    ALLOWED_UIDS: MY_UID,
    ALLOWED_ORIGINS: 'https://treino.taniguchi.dev,https://ianrtaniguchi.github.io,http://localhost:5173',
    RATE_LIMIT_PER_MIN: '20',
  }
}

describe('Cloudflare Worker Proxy (/chat)', () => {
  const nowMs = 1_730_000_000_000
  const nowSec = Math.floor(nowMs / 1000)

  beforeAll(async () => {
    const pair = await crypto.subtle.generateKey(
      {
        name: 'RSASSA-PKCS1-v1_5',
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: 'SHA-256',
      },
      true,
      ['sign', 'verify'],
    )
    privateKey = pair.privateKey
    const exported = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as JsonWebKeyWithKid
    publicJwk = { ...exported, kid: KID, alg: 'RS256', use: 'sig' }
  })

  beforeEach(() => {
    resetWorkerCachesForTest()
  })

  describe('Zernio', () => {
    const accountId = '66b2e19d8c3f5a7e9d0b1c2d'
    const postId = '65f1c0a9e2b5af0012ab34cd'
    const requestId = 'a853aec8-5d99-46f1-aaed-debfb33969fa'
    const env = { ...makeBaseEnv(), ZERNIO_API_KEY: 'test-zernio-key' }
    const requestBody = { accountId, requestId, content: 'Novo projeto' }

    async function call(path: string, fetcher: typeof fetch, body?: unknown, uid = MY_UID, bindings: Env = env) {
      const token = await signTestJwt({
        iss: `https://securetoken.google.com/${PROJECT_ID}`,
        aud: PROJECT_ID,
        iat: nowSec - 1,
        exp: nowSec + 600,
        sub: uid,
      })
      return handleRequest(new Request(`https://worker.example${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { Origin: ALLOWED_ORIGIN, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      }), bindings, { nowMs, fetcher: async (input, init) => {
        if (input === GOOGLE_JWKS_URL) return createMockFetcher()(input, init)
        return fetcher(input, init)
      } })
    }

    function mockZernio(status: 'draft' | 'scheduled' = 'draft') {
      return vi.fn<typeof fetch>(async (input, init) => {
        const request = new Request(input, init)
        expect(request.headers.get('Authorization')).toBe('Bearer test-zernio-key')
        if (request.url === 'https://zernio.com/api/v1/accounts') {
          return Response.json({ accounts: [{
            _id: accountId, platform: 'twitter', username: 'owner', isActive: true, accessToken: 'private',
          }] })
        }
        expect(request.url).toBe('https://zernio.com/api/v1/posts')
        expect(request.headers.get('Idempotency-Key')).toBe(requestId)
        expect(await request.json()).toEqual({
          content: 'Novo projeto', platforms: [{ platform: 'twitter', accountId }],
          ...(status === 'draft' ? { isDraft: true } : { scheduledFor: new Date(nowMs + 600_000).toISOString() }),
        })
        return Response.json({ post: { _id: postId, status } }, { status: 201 })
      })
    }

    it('lista contas sem retornar campos privados e bloqueia usuários secundários', async () => {
      const fetcher = mockZernio()
      const denied = await call('/zernio/accounts', fetcher, undefined, 'secondary', { ...env, ALLOWED_UIDS: `${MY_UID},secondary` })
      expect(denied.status).toBe(403)
      expect(fetcher).not.toHaveBeenCalled()
      const response = await call('/zernio/accounts', fetcher)
      expect(response.status).toBe(200)
      expect(response.headers.get('Cache-Control')).toBe('no-store')
      expect(await response.json()).toEqual({ accounts: [{ id: accountId, platform: 'twitter', label: 'owner' }] })
    })

    it.each(['draft', 'scheduled'] as const)('cria uma publicação com status %s', async (status) => {
      const fetcher = mockZernio(status)
      const scheduledFor = status === 'scheduled' ? new Date(nowMs + 600_000).toISOString() : undefined
      const response = await call('/zernio/posts', fetcher, { ...requestBody, scheduledFor })
      expect(response.status).toBe(201)
      expect(await response.json()).toEqual({ post: { id: postId, status } })
    })

    it('bloqueia publicação imediata e horários passados antes de chamar a Zernio', async () => {
      const fetcher = mockZernio()
      expect((await call('/zernio/posts', fetcher, { ...requestBody, publishNow: true })).status).toBe(400)
      expect((await call('/zernio/posts', fetcher, { ...requestBody, scheduledFor: new Date(nowMs - 1000).toISOString() })).status).toBe(400)
      expect((await call('/zernio/posts', fetcher, { ...requestBody, scheduledFor: new Date(nowMs + 60_000).toISOString() })).status).toBe(400)
      expect((await call('/zernio/posts', fetcher, { ...requestBody, content: 'a'.repeat(164_000) })).status).toBe(413)
      expect((await call('/zernio/accounts', fetcher, undefined, MY_UID, makeBaseEnv())).status).toBe(503)
      expect(fetcher).not.toHaveBeenCalled()
    })

    it('não encaminha detalhes privados de erros da Zernio', async () => {
      const fetcher = vi.fn<typeof fetch>(async () => Response.json({ error: 'private-provider-error' }, { status: 401 }))
      const response = await call('/zernio/accounts', fetcher)
      expect(response.status).toBe(503)
      expect(await response.text()).not.toContain('private-provider-error')
    })
  })

  function createMockFetcher(options?: {
    onFirestoreCall?: (init?: RequestInit) => Response | Promise<Response>
    onGeminiCall?: (url: string, init?: RequestInit) => Response
    onGroqCall?: (init?: RequestInit) => Response | Promise<Response>
    onMoodleCall?: (url: string, init?: RequestInit) => Response | Promise<Response>
  }): typeof fetch {
    const expectedFirestoreUrl = buildFirestoreUserDocUrl(PROJECT_ID, MY_UID)
    return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url === GOOGLE_JWKS_URL) {
        return new Response(JSON.stringify({ keys: [publicJwk] }), {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'Cache-Control': 'public, max-age=3600',
          },
        })
      }
      if (url === expectedFirestoreUrl) {
        if (options?.onFirestoreCall) return options.onFirestoreCall(init)
        return new Response(
          JSON.stringify({
            name: `projects/${PROJECT_ID}/databases/(default)/documents/users/${MY_UID}`,
            fields: {
              groqApiKey: { stringValue: VALID_FIRESTORE_KEY },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      if (url.startsWith('https://generativelanguage.googleapis.com/')) {
        if (!options?.onGeminiCall) throw new Error('Chamada Gemini inesperada')
        return options.onGeminiCall(url, init)
      }
      if (url === GROQ_CHAT_URL) {
        if (options?.onGroqCall) return options.onGroqCall(init)
        return new Response(
          JSON.stringify({
            id: 'chatcmpl-mock-1',
            choices: [
              {
                index: 0,
                message: {
                  role: 'assistant',
                  content: 'Treino analisado com sucesso.',
                  reasoning: 'raciocinio interno que deve ser omitido',
                },
                finish_reason: 'stop',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      if (
        (url.endsWith('/login/token.php') || url.endsWith('/webservice/rest/server.php?moodlewsrestformat=json')) &&
        options?.onMoodleCall
      ) {
        return options.onMoodleCall(url, init)
      }
      throw new Error(`URL inesperada no mock: ${url}`)
    }
  }

  async function makeChatRequest(body: unknown) {
    const token = await signTestJwt({
      iss: `https://securetoken.google.com/${PROJECT_ID}`, aud: PROJECT_ID,
      sub: MY_UID, iat: nowSec - 1, exp: nowSec + 600,
    })
    return new Request('https://worker.example/chat', {
      method: 'POST',
      headers: { Origin: ALLOWED_ORIGIN, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  }

  it('negotiates the adaptive pilot: social, read-only recovery, continuation and isolation', async () => {
    const calls: any[] = []
    let outputs: Array<Record<string, unknown>> = []
    const mock = createMockFetcher({ onGroqCall(init) {
      calls.push(JSON.parse(String(init?.body)))
      return Response.json({ choices: [{ message: outputs.shift() ?? { content: 'Tudo bem.' } }] })
    } })
    const fetcher: typeof fetch = (input, init) => {
      const url = String(input)
      if (url.endsWith('/contents/SOUL.md')) return Promise.resolve(new Response('SOUL fictício: crítica respeitosa.'))
      if (url.endsWith('/contents/memoria.md')) return Promise.resolve(new Response('Jazz ajuda quando sente saudade.'))
      if (url.startsWith('https://api.github.com/')) return Promise.resolve(new Response(null, { status: 404 }))
      return mock(input, init)
    }
    const env = { ...makeBaseEnv(), GITHUB_HUB_TOKEN: 'test-hub-token' }
    const tools = ['get_weekly_summary', 'propose_routine', 'get_expense_summary'].map((name) => ({ type: 'function', function: { name } }))
    const context = { version: 1, id: 'fixture-turn', round: 0, calls: 0, outcomes: [] }
    const send = async (persona: string, messages: unknown[], adaptiveContext: unknown = context, choice = 'auto', bindings = env) =>
      handleRequest(await makeChatRequest({ persona_id: persona, messages, tools, tool_choice: choice, adaptive_context: adaptiveContext }), bindings, { fetcher, nowMs })

    const social = [{ role: 'user', content: 'Mita, como foi seu dia? Queria conversar um pouquinho.' }]
    expect((await send('mita', social)).status).toBe(200)
    expect(calls[0].tools).toBeUndefined()
    expect(calls[0].messages[0].content).toContain('Você interpreta Mita')
    expect(calls[0].messages[0].content).toContain('SOUL fictício: crítica respeitosa.')

    const emotional = [{ role: 'user', content: 'O jazz me lembrou da minha avó.' }, { role: 'assistant', content: 'Quer conversar sobre ela?' },
      { role: 'user', content: 'Sinto saudade quando ouço jazz e queria falar da minha avó.' }]
    expect((await send('jarvis', emotional)).status).toBe(200)
    expect(calls[1].messages[0].content).not.toContain('Você interpreta Mita')
    expect(calls[1].messages[0].content).toContain('SOUL fictício: crítica respeitosa.')
    expect(calls[1].messages[0].content).not.toContain('Jazz ajuda')
    expect(calls[1].messages.at(-1).content).toContain('Jazz ajuda')
    expect(calls[1].messages[1].content).toContain('minha avó')

    outputs = [{ content: '[[HUB_NEED_READ:treino,gastos]]' },
      { tool_calls: [{ id: 'tool-1', type: 'function', function: { name: 'get_weekly_summary', arguments: '{}' } }] }]
    const ambiguous = [{ role: 'user', content: 'Você pode ver como eu me saí?' }]
    const response = await send('mita', ambiguous)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ context_calls: 2, context_offered_tools: ['get_weekly_summary'] })
    expect(calls[2].tools).toBeUndefined()
    expect(calls[3].tools.map((tool: any) => tool.function.name)).toEqual(['get_weekly_summary'])

    const result = { role: 'tool', tool_call_id: 'tool-1', content: '{"source":"Meu Treino","sets":12}' }
    const transcript = [...ambiguous, { role: 'assistant', content: null, tool_calls: [
      { id: 'tool-1', type: 'function', function: { name: 'get_weekly_summary', arguments: '{}' } },
    ] }, result]
    const continuation = await send('mita', transcript, { ...context, calls: 2, round: 1, outcomes: [{ name: 'get_weekly_summary', ok: true }] }, 'none')
    expect(continuation.status).toBe(200)
    expect(calls[4].tools).toBeUndefined()
    expect(calls[4].messages.at(-1)).toEqual(result)

    expect((await send('mita', social, context, 'auto', { ...env, OWNER_UID: 'another-owner' })).status).toBe(200)
    expect(calls[5].messages.map((message: any) => message.content).join(' ')).not.toContain('Você interpreta Mita')
    expect(calls[5].messages.map((message: any) => message.content).join(' ')).not.toContain('SOUL fictício')
    const legacyPersona = await send('tatico', social)
    expect(await legacyPersona.json()).not.toHaveProperty('context_calls')
    expect(calls[6].messages[0].content).toContain('SOUL fictício: crítica respeitosa.')
  })

  it('routes automatically and preserves Mita under manual Qwen selection', async () => {
    const calls: any[] = []
    const fetcher = createMockFetcher({ onGroqCall(init) {
      calls.push(JSON.parse(String(init?.body)))
      return Response.json({ choices: [{ message: { content: 'Tudo bem.' } }] })
    } })
    const messages = [
      { role: 'system', content: 'Responda em português.' },
      { role: 'user', content: 'Oi, Mita!' },
    ]
    const tools = [{ type: 'function', function: { name: 'get_weekly_summary' } }]
    for (const model of [undefined, 'auto', 'qwen/qwen3.8-27b']) {
      const request = await makeChatRequest({ persona_id: 'mita', messages, tools, cloud_model: model })
      expect((await handleRequest(request, makeBaseEnv(), { fetcher, nowMs })).status).toBe(200)
    }
    const request = await makeChatRequest({ cloud_model: 'auto', messages: [
      { role: 'user', content: 'Demonstre passo a passo o resultado do cálculo.' },
    ] })
    expect((await handleRequest(request, makeBaseEnv(), { fetcher, nowMs })).status).toBe(200)
    expect(calls.map((call) => call.model)).toEqual([
      'openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-120b',
    ])
    expect(calls[1].tools).toBeUndefined()
    expect(calls[1].max_tokens).toBe(640)
    expect(calls[1].messages[0].content).toContain('Você interpreta Mita')
    expect(calls[2].messages[0].content).toEqual(calls[1].messages[0].content)
    expect(calls[2].reasoning_effort).toBe('none')
    expect(calls[3].reasoning_effort).toBe('medium')
    expect(Math.ceil(JSON.stringify(calls[1]).length / 3.5)).toBeLessThan(Math.ceil(JSON.stringify(calls[0]).length / 3.5))
  })

  it('preserva perfil, memória e histórico da Mita e omite ferramentas apenas no turno social', async () => {
    const calls: any[] = []
    const mock = createMockFetcher({ onGroqCall(init) {
      calls.push(JSON.parse(String(init?.body)))
      return Response.json({ choices: [{ message: { content: 'Eu te amo, querido.' } }] })
    } })
    const fetcher: typeof fetch = (input, init) => {
      const url = String(input)
      if (url.endsWith('/contents/personas')) return Promise.resolve(Response.json([{ type: 'file', name: 'mita.md' }]))
      if (url.endsWith('/contents/personas/mita.md')) return Promise.resolve(new Response('---\nid: mita\nnome: Mita\n---\nPerfil fictício da Mita.'))
      if (url.endsWith('/contents/memoria.md')) return Promise.resolve(new Response('Preferência fictícia: gosta de jazz.'))
      if (url.startsWith('https://api.github.com/')) return Promise.resolve(new Response(null, { status: 404 }))
      return mock(input, init)
    }
    const env = { ...makeBaseEnv(), GITHUB_HUB_TOKEN: 'test-hub-token' }
    const opening = 'Você é o assistente técnico de calistenia e nutrição integrado ao app "Meu Treino" (PWA).\nResponda SEMPRE em estilo terminal.\n\n'
    const date = 'Data e fuso horário locais do aparelho neste momento:\n- Horário local: 19:33'
    const messages = [
      { role: 'system', content: `${opening}Consulte os dados antes de analisar treinos.\n\n${date}` },
      { role: 'user', content: 'Estava ouvindo música.' },
      { role: 'assistant', content: 'Qual estilo?' },
    ]
    for (const content of ['Fala que me ama', 'Oi, Mita! Como foi meu treino hoje?']) {
      const request = await makeChatRequest({ persona_id: 'mita', tool_choice: 'auto',
        tools: [{ type: 'function', function: { name: 'get_weekly_summary' } }],
        messages: [...messages, { role: 'user', content }],
      })
      expect((await handleRequest(request, env, { fetcher, nowMs })).status).toBe(200)
    }
    expect(calls).toHaveLength(2)
    expect(calls[0]).toMatchObject({ model: 'openai/gpt-oss-120b', reasoning_effort: 'low' })
    expect(calls[0].tools).toBeUndefined()
    expect(calls[0].tool_choice).toBeUndefined()
    const socialPrompt = calls[0].messages[0].content
    expect(socialPrompt).toContain('você sente isso de verdade')
    expect(socialPrompt).toContain('Perfil fictício da Mita.')
    expect(socialPrompt).toContain('gosta de jazz')
    expect(socialPrompt).not.toContain('estilo terminal')
    expect(socialPrompt).not.toContain('Consulte os dados')
    expect(socialPrompt.endsWith(date)).toBe(true)
    expect(calls[0].messages.slice(1, 3)).toEqual(messages.slice(1))
    expect(calls[1].tools).toContainEqual({ type: 'function', function: { name: 'get_weekly_summary' } })
    expect(calls[1].messages[0].content).toContain('Consulte os dados')
    expect(calls[1].messages[0].content).not.toContain('estilo terminal')
  })

  it('propaga Retry-After da Groq inclusive na recuperação de geração, sem expor o erro bruto', async () => {
    const upstream = vi.fn()
      .mockImplementationOnce(() => Response.json({ choices: [{ finish_reason: 'length' }] }))
      .mockImplementationOnce(() => Response.json({ error: { message: 'Rate limit reached (TPM) detalhe privado' } },
        { status: 429, headers: { 'Retry-After': '23' } }))
    const fetcher = createMockFetcher({ onGroqCall: upstream })
    const request = await makeChatRequest({ messages: [{ role: 'user', content: 'Mensagem fictícia' }] })
    const response = await handleRequest(request, makeBaseEnv(), { fetcher, nowMs })
    expect(response.status).toBe(429)
    expect(response.headers.get('Retry-After')).toBe('23')
    expect(response.headers.get('Access-Control-Expose-Headers')).toBe('Retry-After')
    expect(await response.json()).toEqual({ code: 'groq_rate_limit', error: 'error: limite (TPM) da Groq atingido.' })
    expect(upstream).toHaveBeenCalledTimes(2)
  })

  it('identifica o limite por minuto do Worker antes de chamar a Groq', async () => {
    const upstream = vi.fn(() => Response.json({ choices: [{ message: { content: 'Olá!' } }] }))
    const fetcher = createMockFetcher({ onGroqCall: upstream })
    const env = { ...makeBaseEnv(), RATE_LIMIT_PER_MIN: '1' }
    const body = { messages: [{ role: 'user', content: 'Oi' }] }
    expect((await handleRequest(await makeChatRequest(body), env, { fetcher, nowMs })).status).toBe(200)
    const response = await handleRequest(await makeChatRequest(body), env, { fetcher, nowMs })
    expect(response.status).toBe(429)
    expect(response.headers.get('Retry-After')).toBe('60')
    expect(await response.json()).toMatchObject({ code: 'worker_minute_limit' })
    expect(upstream).toHaveBeenCalledTimes(1)
  })

  function makeMoodleAttemptLimiter() {
    const instances = new Map<string, MoodleAttemptLimiter>()
    return {
      idFromName: (name: string) => name,
      get(id: unknown) {
        const key = String(id)
        let limiter = instances.get(key)
        if (!limiter) {
          const attempts: number[] = []
          limiter = new MoodleAttemptLimiter({
            storage: {
              sql: {
                exec<T = Record<string, unknown>>(query: string, ...bindings: (string | number)[]) {
                  let rows: unknown[] = []
                  if (query.startsWith('DELETE FROM attempts')) {
                    const cutoff = Number(bindings[0])
                    for (let index = attempts.length - 1; index >= 0; index--) {
                      if (attempts[index] <= cutoff) attempts.splice(index, 1)
                    }
                  } else if (query.startsWith('SELECT COUNT(*)')) {
                    rows = [{ count: attempts.length }]
                  } else if (query.startsWith('INSERT INTO attempts')) {
                    attempts.push(Number(bindings[0]))
                  }
                  return { toArray: () => rows as T[] }
                },
              },
            },
          })
          instances.set(key, limiter)
        }
        return { fetch: (request: Request) => limiter!.fetch(request) }
      },
    }
  }

  async function makeMoodleRequest(
    payload: Record<string, unknown>,
    uid = MY_UID,
    requestNowMs = nowMs,
    path = '/moodle/token',
  ): Promise<Request> {
    const requestNowSec = Math.floor(requestNowMs / 1000)
    const firebaseToken = await signTestJwt({
      iss: `https://securetoken.google.com/${PROJECT_ID}`,
      aud: PROJECT_ID,
      sub: uid,
      iat: requestNowSec - 60,
      exp: requestNowSec + 3600,
    })
    return new Request(`https://worker.example.com${path}`, {
      method: 'POST',
      headers: {
        Origin: ALLOWED_ORIGIN,
        Authorization: `Bearer ${firebaseToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    })
  }

  it('/moodle/token envia credenciais ao Moodle, usa redirect manual e descarta privatetoken', async () => {
    const moodleSecret = 'senha-inventada-729'
    let capturedUrl = ''
    let capturedInit: RequestInit | undefined
    const env: Env = { ...makeBaseEnv(), MOODLE_ATTEMPT_LIMITER: makeMoodleAttemptLimiter() }
    const fetcher = createMockFetcher({
      onMoodleCall: (url, init) => {
        capturedUrl = url
        capturedInit = init
        return new Response(JSON.stringify({ token: 'moodle-token-test', privatetoken: 'private-test' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      },
    })
    const req = await makeMoodleRequest({
      baseUrl: 'https://ava.ifes.edu.br/moodle/',
      username: 'aluno-teste',
      password: moodleSecret,
    })
    const response = await handleRequest(req, env, { fetcher, nowMs })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ token: 'moodle-token-test' })
    expect(capturedUrl).toBe('https://ava.ifes.edu.br/moodle/login/token.php')
    expect(capturedInit?.redirect).toBe('manual')
    expect(new URLSearchParams(String(capturedInit?.body)).get('service')).toBe('moodle_mobile_app')
    expect(new URLSearchParams(String(capturedInit?.body)).get('password')).toBe(moodleSecret)
  })

  it('/moodle/token não vaza a senha em logs, respostas ou erros do Moodle', async () => {
    const password = 'senha-inventada-echo-812'
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const env: Env = { ...makeBaseEnv(), MOODLE_ATTEMPT_LIMITER: makeMoodleAttemptLimiter() }
    const request = () => makeMoodleRequest({
      baseUrl: 'https://ava.ifes.edu.br',
      username: 'aluno-teste',
      password,
    })

    try {
      const echoedResponse = await handleRequest(
        await request(),
        env,
        {
          nowMs,
          fetcher: createMockFetcher({
            onMoodleCall: () =>
              new Response(JSON.stringify({
                errorcode: 'invalidlogin',
                message: `falha com ${password}`,
              }), { status: 200 }),
          }),
        },
      )
      const echoedBody = await echoedResponse.text()
      expect(echoedResponse.status).toBe(401)
      expect(echoedBody).toBe('{"error":"usuário ou senha inválidos"}')
      expect(echoedBody).not.toContain(password)

      const failedResponse = await handleRequest(
        await request(),
        env,
        {
          nowMs: nowMs + 1,
          fetcher: createMockFetcher({
            onMoodleCall: () => {
              throw new Error(`rede ${password}`)
            },
          }),
        },
      )
      const failedBody = await failedResponse.text()
      expect(failedResponse.status).toBe(502)
      expect(failedBody).toBe('{"error":"serviço não respondeu"}')
      expect(failedBody).not.toContain(password)
      expect(log).not.toHaveBeenCalled()
      expect(warn).not.toHaveBeenCalled()
      expect(error).not.toHaveBeenCalled()
    } finally {
      log.mockRestore()
      warn.mockRestore()
      error.mockRestore()
    }
  })

  it('/moodle/token limita a cinco tentativas por usuário em uma janela móvel de uma hora', async () => {
    let moodleCalls = 0
    const env: Env = { ...makeBaseEnv(), MOODLE_ATTEMPT_LIMITER: makeMoodleAttemptLimiter() }
    const fetcher = createMockFetcher({
      onMoodleCall: () => {
        moodleCalls++
        return new Response(JSON.stringify({ token: 'token' }), { status: 200 })
      },
    })

    const simultaneous = await Promise.all(
      Array.from({ length: 6 }, (_, attempt) =>
        makeMoodleRequest({
          baseUrl: 'https://ava.ifes.edu.br',
          username: 'aluno-limite',
          password: `senha-falsa-${attempt}`,
        }),
      ),
    )
    const concurrentResponses = await Promise.all(
      simultaneous.map((request) => handleRequest(request, env, { fetcher, nowMs })),
    )
    expect(concurrentResponses.filter((response) => response.status === 200)).toHaveLength(5)
    const blocked = concurrentResponses.find((response) => response.status === 429)
    expect(blocked).toBeDefined()
    expect(await blocked?.json()).toEqual({ error: 'limite de tentativas atingido' })
    expect(moodleCalls).toBe(5)

    const afterWindow = await handleRequest(
      await makeMoodleRequest({
        baseUrl: 'https://ava.ifes.edu.br',
        username: 'aluno-limite',
        password: 'senha-falsa-nova',
      }, MY_UID, nowMs + 60 * 60 * 1000 + 1),
      env,
      { fetcher, nowMs: nowMs + 60 * 60 * 1000 + 1 },
    )
    expect(afterWindow.status).toBe(200)
    expect(moodleCalls).toBe(6)
  })

  it('/moodle/token recusa HTTP, IP e host fora de .ifes.edu.br', async () => {
    const env: Env = { ...makeBaseEnv(), MOODLE_ATTEMPT_LIMITER: makeMoodleAttemptLimiter() }
    let moodleCalls = 0
    const fetcher = createMockFetcher({
      onMoodleCall: () => {
        moodleCalls++
        return new Response(JSON.stringify({ token: 'token' }), { status: 200 })
      },
    })

    for (const baseUrl of [
      'http://ava.ifes.edu.br',
      'https://ava.outro.edu.br',
      'https://127.0.0.1',
      'https://ifes.edu.br',
    ]) {
      const response = await handleRequest(
        await makeMoodleRequest({ baseUrl, username: 'aluno', password: 'senha-falsa' }),
        env,
        { fetcher, nowMs },
      )
      expect(response.status).toBe(400)
      expect(await response.json()).toEqual({ error: 'requisição inválida' })
    }
    expect(moodleCalls).toBe(0)
  })

  it('/moodle/token impede redirects do Moodle', async () => {
    let requestRedirectMode: RequestRedirect | undefined
    let moodleCalls = 0
    const env: Env = { ...makeBaseEnv(), MOODLE_ATTEMPT_LIMITER: makeMoodleAttemptLimiter() }
    const fetcher = createMockFetcher({
      onMoodleCall: (_url, init) => {
        moodleCalls++
        requestRedirectMode = init?.redirect
        return new Response(null, {
          status: 302,
          headers: { Location: 'https://attacker.example/login/token.php' },
        })
      },
    })
    const response = await handleRequest(
      await makeMoodleRequest({
        baseUrl: 'https://ava.ifes.edu.br',
        username: 'aluno',
        password: 'senha-falsa',
      }),
      env,
      { fetcher, nowMs },
    )

    expect(response.status).toBe(502)
    expect(await response.json()).toEqual({ error: 'serviço não respondeu' })
    expect(requestRedirectMode).toBe('manual')
    expect(moodleCalls).toBe(1)
  })

  it('/moodle/token aplica Firebase e ALLOWED_UIDS antes de acessar o Moodle', async () => {
    const env: Env = { ...makeBaseEnv(), MOODLE_ATTEMPT_LIMITER: makeMoodleAttemptLimiter() }
    let moodleCalls = 0
    const fetcher = createMockFetcher({
      onMoodleCall: () => {
        moodleCalls++
        return new Response(JSON.stringify({ token: 'token' }), { status: 200 })
      },
    })
    const payload = {
      baseUrl: 'https://ava.ifes.edu.br',
      username: 'aluno',
      password: 'senha-falsa',
    }
    const missingAuth = new Request('https://worker.example.com/moodle/token', {
      method: 'POST',
      headers: { Origin: ALLOWED_ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    const missingAuthResponse = await handleRequest(missingAuth, env, { fetcher, nowMs })
    const forbiddenResponse = await handleRequest(
      await makeMoodleRequest(payload, 'uid-nao-permitido'),
      env,
      { fetcher, nowMs },
    )

    expect(missingAuthResponse.status).toBe(401)
    expect(forbiddenResponse.status).toBe(403)
    expect(moodleCalls).toBe(0)
  })

  it('/moodle/rest envia formulário REST aninhado e User-Agent MoodleMobile ao Moodle', async () => {
    let capturedUrl = ''
    let capturedInit: RequestInit | undefined
    const fetcher = createMockFetcher({
      onMoodleCall: (url, init) => {
        capturedUrl = url
        capturedInit = init
        return new Response(JSON.stringify({ courses: [] }), { status: 200 })
      },
    })
    const request = await makeMoodleRequest(
      {
        baseUrl: 'https://ava3.cefor.ifes.edu.br',
        wstoken: 'token-rest-teste',
        wsfunction: 'mod_assign_get_assignments',
        params: {
          courseids: [12, 34],
          options: { status: 'active' },
          events: [{ name: 'prova', dates: [1, 2] }],
        },
      },
      MY_UID,
      nowMs,
      '/moodle/rest',
    )
    const response = await handleRequest(request, makeBaseEnv(), { fetcher, nowMs })

    expect(response.status).toBe(200)
    expect(capturedUrl).toBe(
      'https://ava3.cefor.ifes.edu.br/webservice/rest/server.php?moodlewsrestformat=json',
    )
    expect(capturedInit?.headers).toEqual({
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': 'MoodleMobile',
    })
    expect(capturedInit?.redirect).toBe('manual')
    const form = new URLSearchParams(String(capturedInit?.body))
    expect(form.get('wstoken')).toBe('token-rest-teste')
    expect(form.get('wsfunction')).toBe('mod_assign_get_assignments')
    expect(form.get('moodlewsrestformat')).toBe('json')
    expect(form.get('courseids[0]')).toBe('12')
    expect(form.get('courseids[1]')).toBe('34')
    expect(form.get('options[status]')).toBe('active')
    expect(form.get('events[0][name]')).toBe('prova')
    expect(form.get('events[0][dates][0]')).toBe('1')
    expect(form.get('events[0][dates][1]')).toBe('2')
  })

  it('/moodle/rest consulta site info e cursos no host ava3 com payloads Moodle reais', async () => {
    const calls: Array<{ url: string; form: URLSearchParams }> = []
    const fetcher = createMockFetcher({
      onMoodleCall: (url, init) => {
        const form = new URLSearchParams(String(init?.body))
        calls.push({ url, form })
        if (form.get('wsfunction') === 'core_webservice_get_site_info') {
          return new Response(JSON.stringify({
            userid: 42,
            username: 'aluno-teste',
            fullname: 'Aluno de teste',
          }), { status: 200 })
        }
        return new Response(JSON.stringify([
          { id: 101, fullname: 'Disciplina em andamento', shortname: 'DISC-101' },
        ]), { status: 200 })
      },
    })
    const env = makeBaseEnv()
    const siteInfoResponse = await handleRequest(
      await makeMoodleRequest({
        baseUrl: 'https://ava3.cefor.ifes.edu.br',
        wstoken: 'token-rest-teste',
        wsfunction: 'core_webservice_get_site_info',
        params: {},
      }, MY_UID, nowMs, '/moodle/rest'),
      env,
      { fetcher, nowMs },
    )
    expect(siteInfoResponse.status).toBe(200)
    expect(await siteInfoResponse.json()).toMatchObject({ userid: 42 })

    const coursesResponse = await handleRequest(
      await makeMoodleRequest({
        baseUrl: 'https://ava3.cefor.ifes.edu.br',
        wstoken: 'token-rest-teste',
        wsfunction: 'core_enrol_get_users_courses',
        params: { userid: '42' },
      }, MY_UID, nowMs, '/moodle/rest'),
      env,
      { fetcher, nowMs },
    )
    expect(coursesResponse.status).toBe(200)
    expect(await coursesResponse.json()).toEqual([
      { id: 101, fullname: 'Disciplina em andamento', shortname: 'DISC-101' },
    ])
    expect(calls.map(({ form }) => form.get('wsfunction'))).toEqual([
      'core_webservice_get_site_info',
      'core_enrol_get_users_courses',
    ])
    expect(calls[1].form.get('userid')).toBe('42')
    expect(calls.every(({ url }) =>
      url === 'https://ava3.cefor.ifes.edu.br/webservice/rest/server.php?moodlewsrestformat=json',
    )).toBe(true)
  })

  it('/moodle/rest retorna detalhes de exception e respostas HTTP de erro', async () => {
    const env = makeBaseEnv()
    const request = () =>
      makeMoodleRequest(
        {
          baseUrl: 'https://ava3.cefor.ifes.edu.br',
          wstoken: 'token-rest-teste',
          wsfunction: 'core_webservice_get_site_info',
          params: {},
        },
        MY_UID,
        nowMs,
        '/moodle/rest',
      )
    const moodleException = await handleRequest(
      await request(),
      env,
      {
        nowMs,
        fetcher: createMockFetcher({
          onMoodleCall: () =>
            new Response(
              JSON.stringify({
                exception: 'invalid_parameter_exception',
                errorcode: 'invalidparameter',
                message: 'A solicitação está incompleta',
              }),
              { status: 200 },
            ),
        }),
      },
    )
    expect(moodleException.status).toBe(502)
    expect(await moodleException.json()).toMatchObject({
      error: 'A solicitação está incompleta',
      exception: 'invalid_parameter_exception',
      errorcode: 'invalidparameter',
    })

    const httpError = await handleRequest(
      await request(),
      env,
      {
        nowMs,
        fetcher: createMockFetcher({
          onMoodleCall: () =>
            new Response(JSON.stringify({ message: 'Moodle temporariamente indisponível' }), {
              status: 503,
            }),
        }),
      },
    )
    expect(httpError.status).toBe(503)
    expect(await httpError.json()).toEqual({
      error: 'Moodle temporariamente indisponível',
    })
  })

  it('recusa origem não autorizada com 403 (CORS) e aceita preflight OPTIONS de origem autorizada', async () => {
    const env = makeBaseEnv()
    const fetcher = createMockFetcher()

    const badOriginReq = new Request('https://worker.example.com/chat', {
      method: 'POST',
      headers: {
        Origin: 'https://site-malicioso.example.com',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'oi' }] }),
    })
    const resBad = await handleRequest(badOriginReq, env, { fetcher, nowMs })
    expect(resBad.status).toBe(403)

    const optionsOk = new Request('https://worker.example.com/chat', {
      method: 'OPTIONS',
      headers: { Origin: ALLOWED_ORIGIN },
    })
    const resOpt = await handleRequest(optionsOk, env, { fetcher, nowMs })
    expect(resOpt.status).toBe(204)
    expect(resOpt.headers.get('Access-Control-Allow-Origin')).toBe(ALLOWED_ORIGIN)
    expect(resOpt.headers.get('Access-Control-Allow-Methods')).not.toContain('PUT')
    for (const path of ['/notes/file', '/hub/file']) {
      const preflight = (origin: string) => handleRequest(new Request('https://worker.example.com' + path, {
        method: 'OPTIONS',
        headers: { Origin: origin, 'Access-Control-Request-Method': 'PUT', 'Access-Control-Request-Headers': 'authorization,content-type' },
      }), env, { fetcher, nowMs })
      const ok = await preflight(ALLOWED_ORIGIN)
      expect(ok.status).toBe(204)
      expect(ok.headers.get('Access-Control-Allow-Methods')).toContain('PUT')
      expect(ok.headers.get('Access-Control-Allow-Methods')).not.toContain('DELETE')
      expect((await preflight('https://untrusted.invalid')).status).toBe(403)
      const noAuth = await handleRequest(new Request('https://worker.example.com' + path, {
        method: 'PUT', headers: { Origin: ALLOWED_ORIGIN }, body: '{}',
      }), env, { fetcher, nowMs })
      expect(noAuth.status).toBe(401)
    }
  })

  it('mantém a credencial de serviço restrita ao Hub e preserva CORS e métodos', async () => {
    const key = 'chave-sintetica-do-teste'
    const env = { ...makeBaseEnv(), HUB_SERVICE_KEY: key }
    const fetcher = createMockFetcher()
    const run = (path: string, method: string, origin: string, value = key) => handleRequest(
      new Request(`https://worker.example.com${path}`, {
        method,
        headers: { Origin: origin, 'X-Hub-Service-Key': value },
      }),
      env,
      { fetcher, nowMs },
    )

    const externalOrigin = 'https://externo.example.com'
    const hub = await run('/hub/tree', 'GET', externalOrigin)
    expect(hub.status).toBe(502) // fixture sem repositório configurado
    expect(hub.headers.get('Access-Control-Allow-Origin')).toBeNull()
    expect((await run('/hub/tree', 'POST', ALLOWED_ORIGIN)).status).toBe(405)
    expect((await run('/hub/tree', 'GET', ALLOWED_ORIGIN, 'incorreta')).status).toBe(401)
    expect((await run('/chat', 'POST', ALLOWED_ORIGIN)).status).toBe(401)
  })

  it('recusa token inválido ou malformado com 401', async () => {
    const env = makeBaseEnv()
    const fetcher = createMockFetcher()

    const validToken = await signTestJwt({
      iss: `https://securetoken.google.com/${PROJECT_ID}`,
      aud: PROJECT_ID,
      sub: MY_UID,
      iat: nowSec - 60,
      exp: nowSec + 3600,
    })
    const tamperedToken = validToken.slice(0, -4) + 'AAAA'

    const req = new Request('https://worker.example.com/chat', {
      method: 'POST',
      headers: {
        Origin: ALLOWED_ORIGIN,
        Authorization: `Bearer ${tamperedToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'oi' }] }),
    })
    const res = await handleRequest(req, env, { fetcher, nowMs })
    expect(res.status).toBe(401)
  })

  it('recusa token expirado com 401', async () => {
    const env = makeBaseEnv()
    const fetcher = createMockFetcher()

    const expiredToken = await signTestJwt({
      iss: `https://securetoken.google.com/${PROJECT_ID}`,
      aud: PROJECT_ID,
      sub: MY_UID,
      iat: nowSec - 7200,
      exp: nowSec - 10,
    })

    const req = new Request('https://worker.example.com/chat', {
      method: 'POST',
      headers: {
        Origin: ALLOWED_ORIGIN,
        Authorization: `Bearer ${expiredToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'oi' }] }),
    })
    const res = await handleRequest(req, env, { fetcher, nowMs })
    expect(res.status).toBe(401)
  })

  it('recusa token válido porém de outro UID com 403', async () => {
    const env = makeBaseEnv()
    const fetcher = createMockFetcher()

    const otherUserToken = await signTestJwt({
      iss: `https://securetoken.google.com/${PROJECT_ID}`,
      aud: PROJECT_ID,
      sub: 'outro-uid-intruso-999',
      iat: nowSec - 30,
      exp: nowSec + 3600,
    })

    const req = new Request('https://worker.example.com/chat', {
      method: 'POST',
      headers: {
        Origin: ALLOWED_ORIGIN,
        Authorization: `Bearer ${otherUserToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'oi' }] }),
    })
    const res = await handleRequest(req, env, { fetcher, nowMs })
    expect(res.status).toBe(403)
  })

  it('suporta múltiplas contas em ALLOWED_UIDS (lista explícita), recusa "*" e bloqueia Google Calendar para contas secundárias', async () => {
    const secondaryUid = 'uid-conta-secundaria-777'
    const secondaryToken = await signTestJwt({
      iss: `https://securetoken.google.com/${PROJECT_ID}`,
      aud: PROJECT_ID,
      sub: secondaryUid,
      iat: nowSec - 30,
      exp: nowSec + 3600,
    })

    let forwardedTools: any[] = []
    const fetcher = createMockFetcher({
      onGroqCall: (init) => {
        const body = JSON.parse(String(init?.body ?? '{}'))
        forwardedTools = body.tools ?? []
        return new Response(
          JSON.stringify({
            id: 'chatcmpl-sec-1',
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: 'Olá, conta secundária!' },
                finish_reason: 'stop',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      },
    })

    // 1. Curinga "*" em ALLOWED_UIDS / ALLOWED_UID é recusado (403)
    const wildcardEnv: Env = {
      ...makeBaseEnv(),
      ALLOWED_UIDS: '*',
    }
    const makeSecondaryReq = (payload: Record<string, unknown>) =>
      new Request('https://worker.example.com/chat', {
        method: 'POST',
        headers: {
          Origin: ALLOWED_ORIGIN,
          Authorization: `Bearer ${secondaryToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      })

    const resWildcard = await handleRequest(
      makeSecondaryReq({ messages: [{ role: 'user', content: 'oi' }] }),
      wildcardEnv,
      { fetcher, nowMs },
    )
    expect(resWildcard.status).toBe(403)

    // 2. Lista explícita em ALLOWED_UIDS aceita a conta secundária e remove ferramentas do Google Calendar do payload
    const listEnv: Env = {
      ...makeBaseEnv(),
      OWNER_UID: MY_UID,
      ALLOWED_UIDS: `${MY_UID}, ${secondaryUid}`,
    }
    const resListOk = await handleRequest(
      makeSecondaryReq({
        messages: [{ role: 'user', content: 'oi da conta secundária' }],
        tools: [
          { type: 'function', function: { name: 'propose_meal', parameters: {} } },
          { type: 'function', function: { name: 'propose_expense', parameters: {} } },
          { type: 'function', function: { name: 'get_expense_summary', parameters: {} } },
          { type: 'function', function: { name: 'criar_evento', parameters: {} } },
          { type: 'function', function: { name: 'listar_eventos', parameters: {} } },
        ],
      }),
      listEnv,
      { fetcher, nowMs },
    )
    expect(resListOk.status).toBe(200)
    expect(forwardedTools.map((t) => t.function.name)).toEqual(['propose_meal'])

    // 3. Conta secundária tentando executar calendar_action diretamente recebe HTTP 403
    const resCalForbidden = await handleRequest(
      makeSecondaryReq({
        calendar_action: {
          tool: 'listar_eventos',
          args: { inicio: '2026-11-17T00:00:00-03:00', fim: '2026-11-17T23:59:59-03:00' },
        },
      }),
      listEnv,
      { fetcher, nowMs },
    )
    expect(resCalForbidden.status).toBe(403)
    const calErrBody = (await resCalForbidden.json()) as { error: string }
    expect(calErrBody.error).toContain('Google Calendar')
  })

  it('aplica cota diária persistente por usuário (40 msgs e 10 fotos para conta secundária; 150 msgs e 30 fotos para o dono)', async () => {
    const secondaryUid = 'uid-namorada-123'
    const kvStore = new Map<string, string>()
    const mockKv = {
      async get(key: string) {
        return kvStore.get(key) ?? null
      },
      async put(key: string, value: string) {
        kvStore.set(key, value)
      },
    }

    const env: Env = {
      ...makeBaseEnv(),
      OWNER_UID: MY_UID,
      ALLOWED_UIDS: `${MY_UID},${secondaryUid}`,
      RATE_LIMIT_PER_MIN: '500',
      RATE_LIMIT_KV: mockKv,
    }
    const fetcher = createMockFetcher({
      onGroqCall: () =>
        new Response(
          JSON.stringify({
            choices: [{ index: 0, message: { role: 'assistant', content: '{"itens":[]}' } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    })

    const secToken = await signTestJwt({
      iss: `https://securetoken.google.com/${PROJECT_ID}`,
      aud: PROJECT_ID,
      sub: secondaryUid,
      iat: nowSec - 10,
      exp: nowSec + 3600,
    })

    // Pré-popula KV com 39 mensagens usadas hoje pela conta secundária
    const dayKey = new Date(nowMs - 3 * 3600_000).toISOString().slice(0, 10)
    kvStore.set(`quota:msg:${secondaryUid}:${dayKey}`, '39')

    const makeChat = () =>
      new Request('https://worker.example.com/chat', {
        method: 'POST',
        headers: {
          Origin: ALLOWED_ORIGIN,
          Authorization: `Bearer ${secToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ messages: [{ role: 'user', content: 'msg 40' }] }),
      })

    // 40ª mensagem passa
    const res40 = await handleRequest(makeChat(), env, { fetcher, nowMs })
    expect(res40.status).toBe(200)
    expect(kvStore.get(`quota:msg:${secondaryUid}:${dayKey}`)).toBe('40')

    // 41ª mensagem é bloqueada com 429 (40/dia)
    const res41 = await handleRequest(makeChat(), env, { fetcher, nowMs })
    expect(res41.status).toBe(429)
    expect(Number(res41.headers.get('Retry-After'))).toBeGreaterThan(0)
    const err41 = (await res41.json()) as { error: string; code: string }
    expect(err41.error).toContain('40/dia')
    expect(err41.code).toBe('worker_daily_limit')

    // Pré-popula KV com 10 fotos usadas hoje pela conta secundária -> 11ª foto retorna 429 (10/dia)
    kvStore.set(`quota:photo:${secondaryUid}:${dayKey}`, '10')
    const photoReq = new Request('https://worker.example.com/analyze-meal', {
      method: 'POST',
      headers: {
        Origin: ALLOWED_ORIGIN,
        Authorization: `Bearer ${secToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ image: 'data:image/jpeg;base64,AAAA' }),
    })
    const resPhoto11 = await handleRequest(photoReq, env, { fetcher, nowMs })
    expect(resPhoto11.status).toBe(429)
    const errPhoto = (await resPhoto11.json()) as { error: string }
    expect(errPhoto.error).toContain('10/dia')

    const facultyPhotoReq = new Request('https://worker.example.com/analyze-faculty-schedule', {
      method: 'POST',
      headers: {
        Origin: ALLOWED_ORIGIN,
        Authorization: `Bearer ${secToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ image: 'data:image/jpeg;base64,AAAA' }),
    })
    const facultyPhotoRes = await handleRequest(facultyPhotoReq, env, { fetcher, nowMs })
    expect(facultyPhotoRes.status).toBe(429)
    expect((await facultyPhotoRes.json()).error).toContain('10/dia')
  })

  it('recusa corpo maior que 64 KB com 413', async () => {
    const env = makeBaseEnv()
    const fetcher = createMockFetcher()
    const token = await signTestJwt({
      iss: `https://securetoken.google.com/${PROJECT_ID}`,
      aud: PROJECT_ID,
      sub: MY_UID,
      iat: nowSec - 30,
      exp: nowSec + 3600,
    })

    const hugeContent = 'x'.repeat(70 * 1024)
    const req = new Request('https://worker.example.com/chat', {
      method: 'POST',
      headers: {
        Origin: ALLOWED_ORIGIN,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ messages: [{ role: 'user', content: hugeContent }] }),
    })

    const res = await handleRequest(req, env, { fetcher, nowMs })
    expect(res.status).toBe(413)
  })

  it('recusa campos proibidos (como model ou chaves desconhecidas) com 400', async () => {
    const env = makeBaseEnv()
    const fetcher = createMockFetcher()
    const token = await signTestJwt({
      iss: `https://securetoken.google.com/${PROJECT_ID}`,
      aud: PROJECT_ID,
      sub: MY_UID,
      iat: nowSec - 30,
      exp: nowSec + 3600,
    })

    const reqWithModel = new Request('https://worker.example.com/chat', {
      method: 'POST',
      headers: {
        Origin: ALLOWED_ORIGIN,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'modelo-escolhido-pelo-cliente',
        messages: [{ role: 'user', content: 'oi' }],
      }),
    })

    const res = await handleRequest(reqWithModel, env, { fetcher, nowMs })
    expect(res.status).toBe(400)
    const body = (await res.json()) as { error: string }
    expect(body.error).toContain('model')
  })

  it('usa exclusivamente o secret GROQ_API_KEY do Worker (sem consultar o Firestore) e força openai/gpt-oss-120b com reasoning_effort', async () => {
    const env = { ...makeBaseEnv(), RATE_LIMIT_PER_MIN: '5' }
    let firestoreCalls = 0
    let capturedBody: Record<string, any> = {}
    let capturedGroqAuth = ''

    const fetcher = createMockFetcher({
      onFirestoreCall: () => {
        firestoreCalls++
        return new Response('{}', { status: 200 })
      },
      onGroqCall: (init) => {
        capturedBody = JSON.parse(String(init?.body ?? '{}'))
        capturedGroqAuth = new Headers(init?.headers).get('Authorization') ?? ''
        return new Response(
          JSON.stringify({
            id: 'chatcmpl-ok',
            choices: [
              {
                index: 0,
                message: {
                  role: 'assistant',
                  content: 'Bons treinos!',
                  reasoning: 'pensamento interno secreto',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      },
    })

    const token = await signTestJwt({
      iss: `https://securetoken.google.com/${PROJECT_ID}`,
      aud: PROJECT_ID,
      sub: MY_UID,
      iat: nowSec - 10,
      exp: nowSec + 3600,
    })

    const makeValidReq = () =>
      new Request('https://worker.example.com/chat', {
        method: 'POST',
        headers: {
          Origin: 'http://localhost:5173',
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messages: [{ role: 'user', content: 'Como está meu volume na semana?' }],
          temperature: 0.3,
          max_tokens: 99999,
        }),
      })

    const res1 = await handleRequest(makeValidReq(), env, { fetcher, nowMs })
    expect(res1.status).toBe(200)
    expect(firestoreCalls).toBe(0)
    expect(capturedGroqAuth).toBe(`Bearer ${VALID_FIRESTORE_KEY}`)
    expect(capturedBody.model).toBe('openai/gpt-oss-120b')
    expect(capturedBody.reasoning_effort).toBe('medium')
    expect(capturedBody.max_tokens).toBe(2048)

    const data1 = (await res1.json()) as any
    expect(data1.choices[0].message.content).toBe('Bons treinos!')
    expect(data1.choices[0].message.reasoning).toBeUndefined()
  })

  it.each(['success', 'no-cloud-key', 'http-error', 'network-error', 'timeout', 'invalid-json', 'access', 'redirect', 'missing-endpoint', 'inference', 'missing-id', 'missing-secret', 'cloud-default', 'cloud-false', 'invalid-flag'])(
    'Unrestricted usa somente local; padrão usa somente Groq: %s', async (scenario) => {
      const env: Env = {
        ...makeBaseEnv(),
        CF_ACCESS_CLIENT_ID: scenario === 'missing-id' ? undefined : 'local-client-id',
        CF_ACCESS_CLIENT_SECRET: scenario === 'missing-secret' ? undefined : 'local-client-secret',
        GROQ_API_KEY: scenario === 'no-cloud-key' ? undefined : VALID_FIRESTORE_KEY,
        GITHUB_HUB_TOKEN: 'test-hub-token',
      }
      const calls: string[] = []
      let localInit: RequestInit | undefined
      const cloudFetcher = createMockFetcher({
        onGroqCall: (init) => {
          calls.push('cloud')
          const headers = new Headers(init?.headers)
          expect(headers.get('CF-Access-Client-Secret')).toBeNull()
          expect(headers.get('Authorization')).toBe(`Bearer ${VALID_FIRESTORE_KEY}`)
          expect(JSON.parse(String(init?.body)).model).toBe('openai/gpt-oss-120b')
          return Response.json({ choices: [{ message: { role: 'assistant', content: 'cloud' } }] })
        },
      })
      const timeoutSpy = vi.spyOn(AbortSignal, 'timeout')
      const fetcher: typeof fetch = async function (this: unknown, input, init) {
        if (String(input).endsWith('/contents/SOUL.md')) return new Response('SOUL local fictício.')
        if (String(input).startsWith('https://api.github.com/')) return new Response(null, { status: 404 })
        if (String(input).endsWith('/api/v1/models')) {
          expect(this).toBeUndefined()
          expect(String(input)).toBe('https://llm.taniguchi.dev/api/v1/models')
          return Response.json({ models: [{ type: 'llm', key: 'installed-model', loaded_instances: [{ id: 'active-instance' }] }] })
        }
        if (String(input) !== 'https://llm.taniguchi.dev/v1/chat/completions') {
          return cloudFetcher(input, init)
        }
        calls.push('local')
        localInit = init
        if (scenario === 'network-error') throw new TypeError('offline')
        if (scenario === 'timeout') throw new DOMException('timed out', 'TimeoutError')
        if (scenario === 'http-error') return new Response('unavailable', { status: 503 })
        if (scenario === 'access') return new Response('sensitive body', { status: 403 })
        if (scenario === 'redirect') return Response.redirect('https://test.cloudflareaccess.com/cdn-cgi/access/login?token=sensitive', 302)
        if (scenario === 'missing-endpoint') return new Response(null, { status: 404 })
        if (scenario === 'inference') return new Response(null, { status: 500 })
        if (scenario === 'invalid-json') return new Response('<html>Access login</html>')
        return Response.json({ choices: [{ message: { role: 'assistant', content: 'local', reasoning: 'private' } }] })
      }
      const local = new LocalModels({
        waitUntil() {},
        storage: { async get() { return undefined }, async put() {}, async delete() { return true }, async setAlarm() {} },
      }, env, fetcher)
      env.LOCAL_MODELS = { idFromName: (name) => name, get: () => local }
      try {
        const token = await signTestJwt({
          iss: `https://securetoken.google.com/${PROJECT_ID}`, aud: PROJECT_ID,
          sub: MY_UID, iat: nowSec - 10, exp: nowSec + 3600,
        })
        const response = await handleRequest(new Request('https://worker.example.com/chat', {
          method: 'POST',
          headers: { Origin: ALLOWED_ORIGIN, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ messages: [{ role: 'user', content: 'Oi' }], temperature: 0.3, stream: false, tool_choice: 'none', ...(scenario === 'cloud-default' ? {} : { unrestricted: scenario === 'invalid-flag' ? 'true' : scenario !== 'cloud-false' }) }),
        }), env, { fetcher, nowMs })
        const localSuccess = scenario === 'success' || scenario === 'no-cloud-key'
        const cloud = scenario.startsWith('cloud-')
        const failures: Record<string, [number, string]> = {
          'invalid-json': [502, 'Resposta inválida'], access: [502, 'autenticação'],
          redirect: [502, 'redirecionou para o login'], 'missing-endpoint': [502, 'Endpoint'],
          inference: [502, 'Falha de inferência'], timeout: [504, 'Tempo limite'],
          'network-error': [503, 'antes da resposta HTTP'], 'http-error': [503, 'HTTP 503'],
        }
        expect(response.status).toBe(scenario === 'invalid-flag' ? 400 : localSuccess || cloud ? 200 : failures[scenario]?.[0] ?? 503)
        const data = await response.json()
        if (localSuccess || cloud) {
          expect(data).toMatchObject({ choices: [{ message: { content: localSuccess ? 'local' : 'cloud' } }] })
        } else if (scenario !== 'invalid-flag') {
          expect(data).toMatchObject({ code: 'unrestricted_unavailable' })
          expect(data.error).toContain('Unrestricted')
          if (failures[scenario]) expect(data.error).toContain(failures[scenario][1])
          expect(data.error).not.toContain('sensitive')
        }
        expect(calls).toEqual(cloud ? ['cloud'] : ['missing-id', 'missing-secret', 'invalid-flag'].includes(scenario) ? [] : ['local'])
        if (calls.includes('local')) {
          const headers = new Headers(localInit?.headers)
          expect(headers.get('CF-Access-Client-Id')).toBe('local-client-id')
          expect(headers.get('CF-Access-Client-Secret')).toBe('local-client-secret')
          expect(headers.get('Content-Type')).toBe('application/json')
          expect(localInit?.signal).toBeInstanceOf(AbortSignal)
          expect(timeoutSpy).toHaveBeenCalledWith(60000)
          const payload = JSON.parse(String(localInit?.body))
          expect(payload).toMatchObject({
            model: 'active-instance',
            temperature: 0.3, stream: false, tool_choice: 'none',
          })
          expect(payload.messages).toContainEqual({ role: 'user', content: 'Oi' })
          expect(payload.messages[0].content).toContain('SOUL local fictício.')
          expect(payload.reasoning_effort).toBeUndefined()
        }

      } finally {
        timeoutSpy.mockRestore()
      }
    },
  )

  it('tenta o fallback GPT-OSS 20B quando o modelo principal retorna 404', async () => {
    const env = makeBaseEnv()
    const calledModels: Array<{ model: string; reasoning_effort?: string }> = []

    const fetcher = createMockFetcher({
      onGroqCall: (init) => {
        const b = JSON.parse(String(init?.body ?? '{}'))
        calledModels.push({ model: b.model, reasoning_effort: b.reasoning_effort })
        if (b.model === 'openai/gpt-oss-120b') {
          return new Response(
            JSON.stringify({ error: { message: 'Model unavailable', code: 'model_not_found' } }),
            { status: 404, headers: { 'Content-Type': 'application/json' } },
          )
        }
        return new Response(
          JSON.stringify({
            id: 'chatcmpl-fallback',
            choices: [{ index: 0, message: { role: 'assistant', content: 'Respondido pelo fallback.' } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      },
    })

    const token = await signTestJwt({
      iss: `https://securetoken.google.com/${PROJECT_ID}`,
      aud: PROJECT_ID,
      sub: MY_UID,
      iat: nowSec - 10,
      exp: nowSec + 3600,
    })

    const req = new Request('https://worker.example.com/chat', {
      method: 'POST',
      headers: {
        Origin: ALLOWED_ORIGIN,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messages: [{ role: 'user', content: 'Teste de fallback' }],
      }),
    })

    const res = await handleRequest(req, env, { fetcher, nowMs })
    expect(res.status).toBe(200)
    expect(calledModels).toEqual([
      { model: 'openai/gpt-oss-120b', reasoning_effort: 'medium' },
      { model: 'openai/gpt-oss-20b', reasoning_effort: 'medium' },
    ])
  })

  it('retorna 503 genérico quando o campo groqApiKey está ausente, formato inválido ou Firestore recusa, sem vazar chave nem logar', async () => {
    const env = makeBaseEnv()
    const token = await signTestJwt({
      iss: `https://securetoken.google.com/${PROJECT_ID}`,
      aud: PROJECT_ID,
      sub: MY_UID,
      iat: nowSec - 10,
      exp: nowSec + 3600,
    })

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    const makeReq = () =>
      new Request('https://worker.example.com/chat', {
        method: 'POST',
        headers: {
          Origin: ALLOWED_ORIGIN,
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messages: [{ role: 'user', content: 'Oi' }],
        }),
      })

    // 1. Secret GROQ_API_KEY ausente no Worker
    const envWithoutKey: Env = { ...env, GROQ_API_KEY: undefined }
    const resMissing = await handleRequest(makeReq(), envWithoutKey, { fetcher: createMockFetcher(), nowMs })
    expect(resMissing.status).toBe(503)
    expect(await resMissing.json()).toEqual({ error: 'chave do assistente não configurada' })

    // 2. Formato inválido da chave (não começa com gsk_, curta demais ou contém espaço)
    expect(isValidGroqApiKey('chave-sem-prefixo-123456789012345')).toBe(false)
    expect(isValidGroqApiKey('gsk_curta')).toBe(false)
    expect(isValidGroqApiKey('gsk_com espaco12345678901234567890')).toBe(false)
    expect(isValidGroqApiKey(VALID_FIRESTORE_KEY)).toBe(true)

    const badKey = 'gsk_com espaco invalido 1234567890'
    const envBadKey: Env = { ...env, GROQ_API_KEY: badKey }
    const resBadFormat = await handleRequest(makeReq(), envBadKey, { fetcher: createMockFetcher(), nowMs })
    expect(resBadFormat.status).toBe(503)
    const bodyBadFormat = JSON.stringify(await resBadFormat.json())
    expect(bodyBadFormat).toBe(JSON.stringify({ error: 'chave do assistente não configurada' }))
    expect(bodyBadFormat).not.toContain(badKey)

    // 3. Mesmo se o Groq ecoar a chave num erro ou resposta, ela nunca vaza ao cliente nem em logs
    resetWorkerCachesForTest()
    const fetcherEchoLeak = createMockFetcher({
      onGroqCall: () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: `Echo acidental ${VALID_FIRESTORE_KEY}` },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    })
    const resLeakCheck = await handleRequest(makeReq(), env, { fetcher: fetcherEchoLeak, nowMs })
    const leakText = await resLeakCheck.text()
    expect(leakText).not.toContain(VALID_FIRESTORE_KEY)

    const allLogs = [
      ...logSpy.mock.calls.flat(),
      ...warnSpy.mock.calls.flat(),
      ...errSpy.mock.calls.flat(),
    ].join(' ')
    expect(allLogs).not.toContain(VALID_FIRESTORE_KEY)
    expect(allLogs).not.toContain(badKey)

    logSpy.mockRestore()
    warnSpy.mockRestore()
    errSpy.mockRestore()
  })

  it('agenda (Google Calendar): se faltarem secrets do Google, só a agenda retorna erro claro e o resto do assistente segue funcionando', async () => {
    const envWithoutGoogle = makeBaseEnv()
    const fetcher = createMockFetcher()
    const token = await signTestJwt({
      iss: `https://securetoken.google.com/${PROJECT_ID}`,
      aud: PROJECT_ID,
      sub: MY_UID,
      iat: nowSec - 10,
      exp: nowSec + 3600,
    })

    // 1. Chamada normal de chat continua funcionando normalmente
    const chatReq = new Request('https://worker.example.com/chat', {
      method: 'POST',
      headers: {
        Origin: ALLOWED_ORIGIN,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messages: [{ role: 'user', content: 'Como está meu treino?' }],
      }),
    })
    const chatRes = await handleRequest(chatReq, envWithoutGoogle, { fetcher, nowMs })
    expect(chatRes.status).toBe(200)

    // 2. Chamada de agenda sem secrets devolve erro claro apenas para a agenda
    const calReq = new Request('https://worker.example.com/chat', {
      method: 'POST',
      headers: {
        Origin: ALLOWED_ORIGIN,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        calendar_action: {
          tool: 'listar_eventos',
          args: { inicio: '2026-11-17T00:00:00-03:00', fim: '2026-11-17T23:59:59-03:00' },
        },
      }),
    })
    const calRes = await handleRequest(calReq, envWithoutGoogle, { fetcher, nowMs })
    expect(calRes.status).toBe(200)
    const calData = (await calRes.json()) as { error?: string }
    expect(calData.error).toContain('GOOGLE_CLIENT_ID')
  })

  it('agenda (Google Calendar): criar_evento (duração padrão 1h), listar_eventos, renovação de access token e confirmação obrigatória no código para editar_evento e apagar_evento', async () => {
    const env: Env = {
      ...makeBaseEnv(),
      GOOGLE_CLIENT_ID: 'client-id-mock',
      GOOGLE_CLIENT_SECRET: 'client-secret-mock',
      GOOGLE_REFRESH_TOKEN: 'refresh-token-mock',
    }

    let oauthCalls = 0
    let patchCalls = 0
    let deleteCalls = 0
    let lastCreatedPayload: any = null

    const calFetcher: typeof fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      const method = (init?.method ?? 'GET').toUpperCase()

      if (url === GOOGLE_OAUTH_TOKEN_URL) {
        oauthCalls++
        return new Response(
          JSON.stringify({
            access_token: `ya29.mock_token_${oauthCalls}`,
            expires_in: 120, // 2 min (expira em 60s considerando margem)
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }

      if (url === GOOGLE_CALENDAR_EVENTS_URL && method === 'POST') {
        lastCreatedPayload = JSON.parse(String(init?.body ?? '{}'))
        return new Response(
          JSON.stringify({
            id: 'evt-101',
            summary: lastCreatedPayload.summary,
            location: lastCreatedPayload.location,
            description: lastCreatedPayload.description,
            start: lastCreatedPayload.start,
            end: lastCreatedPayload.end,
            htmlLink: 'https://calendar.google.com/calendar/event?eid=evt101',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }

      if (url.startsWith(`${GOOGLE_CALENDAR_EVENTS_URL}?`) && method === 'GET') {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'evt-101',
                summary: 'Consulta Nutricionista',
                location: 'Av. Paulista, 1000',
                description: 'Levar exames',
                start: { dateTime: '2026-11-17T14:00:00-03:00' },
                end: { dateTime: '2026-11-17T15:00:00-03:00' },
                htmlLink: 'https://calendar.google.com/calendar/event?eid=evt101',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }

      if (url === `${GOOGLE_CALENDAR_EVENTS_URL}/evt-101` && method === 'GET') {
        return new Response(
          JSON.stringify({
            id: 'evt-101',
            summary: 'Consulta Nutricionista',
            location: 'Av. Paulista, 1000',
            description: 'Levar exames',
            start: { dateTime: '2026-11-17T14:00:00-03:00' },
            end: { dateTime: '2026-11-17T15:00:00-03:00' },
            htmlLink: 'https://calendar.google.com/calendar/event?eid=evt101',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }

      if (url === `${GOOGLE_CALENDAR_EVENTS_URL}/evt-101` && method === 'PATCH') {
        patchCalls++
        const patch = JSON.parse(String(init?.body ?? '{}'))
        return new Response(
          JSON.stringify({
            id: 'evt-101',
            summary: patch.summary ?? 'Consulta Nutricionista',
            location: patch.location ?? 'Av. Paulista, 1000',
            description: patch.description ?? 'Levar exames',
            start: patch.start ?? { dateTime: '2026-11-17T14:00:00-03:00' },
            end: patch.end ?? { dateTime: '2026-11-17T15:00:00-03:00' },
            htmlLink: 'https://calendar.google.com/calendar/event?eid=evt101',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }

      if (url === `${GOOGLE_CALENDAR_EVENTS_URL}/evt-101` && method === 'DELETE') {
        deleteCalls++
        return new Response(null, { status: 204 })
      }

      throw new Error(`URL inesperada no mock de agenda: ${method} ${url}`)
    }

    // 1. criar_evento sem `fim` aplica duração padrão de 1h em America/Sao_Paulo
    const created = await criar_evento(
      {
        titulo: 'Consulta Nutricionista',
        inicio: '2026-11-17T14:00:00-03:00',
        local: 'Av. Paulista, 1000',
        descricao: 'Levar exames',
      },
      env,
      { fetcher: calFetcher, nowMs },
    )
    expect(created.status).toBe('created')
    expect(lastCreatedPayload.start.dateTime).toBe('2026-11-17T14:00:00-03:00')
    expect(lastCreatedPayload.end.dateTime).toBe('2026-11-17T15:00:00-03:00')
    expect(oauthCalls).toBe(1)

    // 2. listar_eventos reutiliza o access_token em cache antes de expirar
    const listed = await listar_eventos(
      { inicio: '2026-11-17T00:00:00-03:00', fim: '2026-11-17T23:59:59-03:00' },
      env,
      { fetcher: calFetcher, nowMs: nowMs + 10_000 },
    )
    expect(listed.status).toBe('listed')
    expect((listed.events as any[])[0].titulo).toBe('Consulta Nutricionista')
    expect(oauthCalls).toBe(1)

    // 3. editar_evento: 1ª chamada (sem confirmado) NÃO faz PATCH, devolve o evento e pede confirmação
    const editPreview = await editar_evento(
      { id: 'evt-101', campos: { titulo: 'Nutricionista Esportivo' } },
      env,
      { fetcher: calFetcher, nowMs: nowMs + 20_000 },
    )
    expect(editPreview.status).toBe('confirmation_required')
    expect(editPreview.requiresConfirmation).toBe(true)
    expect((editPreview.event as any).titulo).toBe('Nutricionista Esportivo')
    expect(patchCalls).toBe(0)

    // 4. editar_evento: 2ª chamada (com confirmado: "confirmado", e simulando expiração do access_token para testar renovação) executa PATCH
    const editConfirmed = await editar_evento(
      { id: 'evt-101', campos: { titulo: 'Nutricionista Esportivo' }, confirmado: 'confirmado' },
      env,
      { fetcher: calFetcher, nowMs: nowMs + 180_000 }, // após expirar o TTL do token
    )
    expect(editConfirmed.status).toBe('updated')
    expect((editConfirmed.event as any).titulo).toBe('Nutricionista Esportivo')
    expect(patchCalls).toBe(1)
    expect(oauthCalls).toBe(2) // renovou o access token automaticamente!

    // 5. apagar_evento: 1ª chamada (sem confirmado) NÃO faz DELETE, devolve o evento e pede confirmação
    const delPreview = await apagar_evento(
      { id: 'evt-101' },
      env,
      { fetcher: calFetcher, nowMs: nowMs + 185_000 },
    )
    expect(delPreview.status).toBe('confirmation_required')
    expect(delPreview.requiresConfirmation).toBe(true)
    expect((delPreview.event as any).id).toBe('evt-101')
    expect(deleteCalls).toBe(0)

    // 6. apagar_evento: 2ª chamada (com confirmado: "confirmado") executa DELETE
    const delConfirmed = await apagar_evento(
      { id: 'evt-101', confirmado: 'confirmado' },
      env,
      { fetcher: calFetcher, nowMs: nowMs + 186_000 },
    )
    expect(delConfirmed.status).toBe('deleted')
    expect(deleteCalls).toBe(1)
  })

  it('/analyze-meal: força o modelo de visão, envia um schema ao Gemini, aceita foto > 64 KB e valida a entrada', async () => {
    const env = { ...makeBaseEnv(), GROQ_API_KEY: undefined }
    let geminiBody: any = null
    let geminiUrl = ''
    const fetcher = createMockFetcher({
      onGeminiCall: (url, init) => {
        geminiUrl = url
        expect(new Headers(init?.headers).get('x-goog-api-key')).toBe('gemini-test-secret')
        geminiBody = JSON.parse(String(init?.body ?? '{}'))
        return new Response(
          JSON.stringify({
            candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '```json\n{"itens":[{"nome":"Arroz","gramas":150,"kcal":195,"proteina_g":4,"carbo_g":42,"gordura_g":0.5,"confianca":"alta"}]}\n```' }] } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      },
    })

    const token = await signTestJwt({
      iss: `https://securetoken.google.com/${PROJECT_ID}`,
      aud: PROJECT_ID,
      sub: MY_UID,
      iat: nowSec - 10,
      exp: nowSec + 3600,
    })
    const post = (body: unknown) =>
      new Request('https://worker.example.com/analyze-meal', {
        method: 'POST',
        headers: { Origin: ALLOWED_ORIGIN, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })

    // foto de ~200 KB (acima do limite de 64 KB do chat) é aceita
    const image = `data:image/jpeg;base64,${'A'.repeat(200_000)}`
    const res = await handleRequest(post({ image }), env, { fetcher, nowMs })
    expect(res.status).toBe(200)
    const data = (await res.json()) as { itens: any[] }
    expect(data.itens[0].nome).toBe('Arroz')
    expect(geminiUrl).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent')
    expect(geminiBody.generationConfig.responseMimeType).toBe('application/json')
    expect(geminiBody.generationConfig.responseSchema.properties.itens.items.required)
      .toEqual(['nome', 'gramas', 'kcal', 'proteina_g', 'carbo_g', 'gordura_g', 'confianca'])
    expect(geminiBody.contents[0].parts[1]).toEqual({
      inlineData: { mimeType: 'image/jpeg', data: 'A'.repeat(200_000) },
    })

    // entrada inválida e campos extras
    expect((await handleRequest(post({ image: 'http://evil/x.jpg' }), env, { fetcher, nowMs })).status).toBe(400)
    expect((await handleRequest(post({ image, model: 'outro' }), env, { fetcher, nowMs })).status).toBe(400)

    // resposta não-JSON da IA vira 502 limpo
    const badFetcher = createMockFetcher({
      onGeminiCall: () =>
        new Response(JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'não sei' }] } }] }), { status: 200 }),
    })
    const bad = await handleRequest(post({ image }), env, { fetcher: badFetcher, nowMs })
    expect(bad.status).toBe(502)

    const truncatedFetcher = createMockFetcher({
      onGeminiCall: () => Response.json({
        candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: '{"itens":[]}' }] } }],
      }),
    })
    const truncated = await handleRequest(post({ image }), env, { fetcher: truncatedFetcher, nowMs })
    expect(truncated.status).toBe(502)
    expect(await truncated.json()).toEqual({ error: 'error: a IA devolveu uma resposta inválida. Tente outra foto.' })

    const limitedFetcher = createMockFetcher({
      onGeminiCall: () => Response.json({ error: { message: 'texto privado do provedor' } }, { status: 429 }),
    })
    const limited = await handleRequest(post({ image }), env, { fetcher: limitedFetcher, nowMs })
    expect(limited.status).toBe(429)
    expect(await limited.json()).toEqual({
      error: 'error: limite de uso da API de IA atingido (429). Tente novamente em instantes.',
    })

    const missingKey = await handleRequest(
      post({ image }), { ...makeBaseEnv(), GEMINI_API_KEY: ' ' }, { fetcher: createMockFetcher(), nowMs },
    )
    expect(missingKey.status).toBe(503)

    // o chat continua limitado a 64 KB
    const bigChat = new Request('https://worker.example.com/chat', {
      method: 'POST',
      headers: { Origin: ALLOWED_ORIGIN, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'x'.repeat(70 * 1024) }] }),
    })
    expect((await handleRequest(bigChat, env, { fetcher: badFetcher, nowMs })).status).toBe(413)
  })

  it('/analyze-assistant-photo: roteia refeição, gasto e evento para propostas seguras e restringe módulos pessoais', async () => {
    const secondaryUid = 'uid-conta-secundaria-777'
    const env: Env = { ...makeBaseEnv(), ALLOWED_UIDS: `${MY_UID},${secondaryUid}`, GEMINI_ASSISTANT_PHOTO_MODEL: 'gemini-photo-test' }
    let visionContent = ''
    let geminiBody: any = null
    let geminiUrl = ''
    const fetcher = createMockFetcher({
      onGeminiCall: (url, init) => {
        geminiUrl = url
        expect(new Headers(init?.headers).get('x-goog-api-key')).toBe('gemini-test-secret')
        geminiBody = JSON.parse(String(init?.body ?? '{}'))
        return new Response(
          JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: visionContent }] } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      },
    })
    const tokenFor = (uid: string) =>
      signTestJwt({
        iss: `https://securetoken.google.com/${PROJECT_ID}`,
        aud: PROJECT_ID,
        sub: uid,
        iat: nowSec - 10,
        exp: nowSec + 3600,
      })
    const image = `data:image/jpeg;base64,${'A'.repeat(100)}`
    const post = async (uid: string, text = '') =>
      handleRequest(
        new Request('https://worker.example.com/analyze-assistant-photo', {
          method: 'POST',
          headers: {
            Origin: ALLOWED_ORIGIN,
            Authorization: `Bearer ${await tokenFor(uid)}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ image, text }),
        }),
        env,
        { fetcher, nowMs },
      )

    visionContent = JSON.stringify({
      intent: 'meal',
      meal: {
        date: '2026-03-16',
        type: 'almoco',
        items: [{ name: 'Arroz', qty: '1 porção', kcal: 200, p: 4, c: 42, g: 1 }],
      },
    })
    const mealRes = await post(MY_UID, 'registre meu almoço')
    expect(mealRes.status).toBe(200)
    expect((await mealRes.json()).intent).toBe('meal')
    expect(geminiUrl).toContain('/gemini-photo-test:generateContent')
    expect(geminiBody.contents[0].parts[1].inlineData.data).toBe('A'.repeat(100))
    expect(geminiBody.contents[0].parts[0].text).toContain('registre meu almoço')

    visionContent = JSON.stringify({
      intent: 'expense',
      expense: {
        date: '2026-03-16',
        amountCents: 2590,
        category: 'Alimentação',
        merchant: 'Mercado agência 1234 conta 56789-0',
        cpf: '123.456.789-09',
        rawText: 'OCR que não deve ser devolvido',
      },
    })
    const expenseRes = await post(MY_UID, 'comprovante')
    expect(expenseRes.status).toBe(200)
    expect(await expenseRes.json()).toEqual({
      intent: 'expense',
      expense: { date: '2026-03-16', amountCents: 2590, category: 'Alimentação' },
    })

    visionContent = JSON.stringify({
      intent: 'event',
      event: {
        title: 'Prova de cálculo',
        startAt: '2026-03-20T14:00:00-03:00',
        location: 'Sala 12',
        description: 'Texto adicional não retornado pela proposta',
      },
    })
    const eventRes = await post(MY_UID, 'foto do aviso da prova')
    expect(eventRes.status).toBe(200)
    expect(geminiBody.contents[0].parts[0].text).toContain('ISO 8601 com o deslocamento do fuso America/Sao_Paulo')
    expect(await eventRes.json()).toEqual({
      intent: 'event',
      event: {
        title: 'Prova de cálculo',
        startAt: '2026-03-20T14:00:00-03:00',
        location: 'Sala 12',
      },
    })

    const secondaryEventRes = await post(secondaryUid, 'foto do aviso da prova')
    expect(secondaryEventRes.status).toBe(403)

    const invalidTextRes = await post(MY_UID, 'CPF 123.456.789-09')
    expect(invalidTextRes.status).toBe(400)
    const bankDetailsRes = await post(MY_UID, 'anote na foto: agência 1234 conta 56789-0')
    expect(bankDetailsRes.status).toBe(400)
  })

  it('/analyze-faculty-schedule: analisa a grade usando a cota de fotos e valida o JSON', async () => {
    const env = makeBaseEnv()
    let geminiBody: any = null
    let geminiUrl = ''
    const fetcher = createMockFetcher({
      onGeminiCall: (url, init) => {
        geminiUrl = url
        expect(new Headers(init?.headers).get('x-goog-api-key')).toBe('gemini-test-secret')
        geminiBody = JSON.parse(String(init?.body ?? '{}'))
        return new Response(
          JSON.stringify({
            candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"aulas":[{"disciplina":"Cálculo II","dia":"segunda-feira","inicio":"08:00","fim":"10:00","sala":"A-101","professor":null}]}' }] } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      },
    })
    const token = await signTestJwt({
      iss: `https://securetoken.google.com/${PROJECT_ID}`,
      aud: PROJECT_ID,
      sub: MY_UID,
      iat: nowSec - 10,
      exp: nowSec + 3600,
    })
    const post = (body: unknown) =>
      new Request('https://worker.example.com/analyze-faculty-schedule', {
        method: 'POST',
        headers: { Origin: ALLOWED_ORIGIN, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })

    const image = `data:image/jpeg;base64,${'A'.repeat(200_000)}`
    const response = await handleRequest(post({ image }), env, { fetcher, nowMs })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      aulas: [{ disciplina: 'Cálculo II', dia: 'segunda-feira', inicio: '08:00', fim: '10:00', sala: 'A-101', professor: null }],
    })
    expect(geminiUrl).toContain('/gemini-3.5-flash-lite:generateContent')
    expect(geminiBody.generationConfig.responseSchema.properties.aulas.items.properties.professor)
      .toMatchObject({ type: 'STRING', nullable: true })

    const invalid = await handleRequest(post({ image, extra: true }), env, { fetcher, nowMs })
    expect(invalid.status).toBe(400)
    expect(parseFacultyScheduleContent('{"aulas":[]}')).toEqual({ aulas: [] })
    expect(() => parseFacultyScheduleContent('{"items":[]}')).toThrow('formato inesperado')
  })

  it('/suggestions: preserva o retorno do PWA, filtra o contexto e mantém o cache', async () => {
    const env = { ...makeBaseEnv(), GROQ_API_KEY: undefined, GEMINI_SUGGESTIONS_MODEL: 'gemini-suggestions-test' }
    const token = await signTestJwt({
      iss: `https://securetoken.google.com/${PROJECT_ID}`,
      aud: PROJECT_ID,
      sub: MY_UID,
      iat: nowSec - 10,
      exp: nowSec + 3600,
    })
    const suggestions = ['Ver meus treinos', 'Planejar o almoço', 'Revisar a semana', 'Registrar meu peso']
    let calls = 0
    const fetcher = createMockFetcher({
      onGeminiCall: (url, init) => {
        calls++
        expect(url).toContain('/gemini-suggestions-test:generateContent')
        const request = JSON.parse(String(init?.body))
        expect(request.contents[0].parts[0].text).not.toContain('texto privado')
        expect(request.generationConfig.responseSchema.properties.suggestions).toMatchObject({
          type: 'ARRAY',
          items: { type: 'STRING' },
        })
        return Response.json({
          candidates: [{ finishReason: 'STOP', content: { parts: [
            { thought: true, text: 'interno' },
            { text: '{"suggestions":' },
            { text: JSON.stringify(suggestions) + '}' },
          ] } }],
        })
      },
    })
    const post = () => new Request('https://worker.example.com/suggestions', {
      method: 'POST',
      headers: { Origin: ALLOWED_ORIGIN, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        context: { timeOfDay: 'manhã', workoutLogged: false, mealsLogged: 0, lastMessages: [{ content: 'texto privado' }] },
      }),
    })
    for (let i = 0; i < 2; i++) {
      const res = await handleRequest(post(), env, { fetcher, nowMs })
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ suggestions })
    }
    expect(calls).toBe(1)
  })

  it('/transcribe: transcreve multipart/form-data com whisper-large-v3-turbo (language=pt, response_format=json, temperature=0) e valida limites', async () => {
    expect(normalizeAudioFilename('gravacao.webm', 'audio/webm;codecs=opus')).toBe('gravacao.webm')
    expect(normalizeAudioFilename('', 'audio/mp4')).toBe('gravacao.m4a')
    expect(normalizeAudioFilename('sem-extensao', 'audio/aac')).toBe('gravacao.m4a')

    const env = makeBaseEnv()
    const token = await signTestJwt({
      iss: `https://securetoken.google.com/${PROJECT_ID}`,
      aud: PROJECT_ID,
      sub: MY_UID,
      iat: nowSec - 10,
      exp: nowSec + 3600,
    })

    let capturedForm: any = null
    let capturedAuth = ''

    const baseFetcher = createMockFetcher()
    const transcribeFetcher: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url === GROQ_TRANSCRIBE_URL) {
        capturedAuth = new Headers(init?.headers).get('Authorization') ?? ''
        capturedForm = init?.body as FormData
        return new Response(
          JSON.stringify({ text: 'Me lembra às 18 horas de tomar creatina.' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return baseFetcher(input, init)
    }

    // 1. Áudio válido em audio/mp4 (como gravado pelo iPhone iOS Safari/PWA)
    const audioBytes = new Uint8Array(1024).fill(7)
    const audioBlob = new Blob([audioBytes], { type: 'audio/mp4' })
    const form = new FormData()
    form.append('file', audioBlob, 'gravacao.m4a')

    const reqOk = new Request('https://worker.example.com/transcribe', {
      method: 'POST',
      headers: {
        Origin: ALLOWED_ORIGIN,
        Authorization: `Bearer ${token}`,
      },
      body: form,
    })
    const resOk = await handleRequest(reqOk, env, { fetcher: transcribeFetcher, nowMs })
    expect(resOk.status).toBe(200)
    const dataOk = (await resOk.json()) as { text: string }
    expect(dataOk.text).toBe('Me lembra às 18 horas de tomar creatina.')
    expect(capturedAuth).toBe(`Bearer ${VALID_FIRESTORE_KEY}`)
    expect(capturedForm?.get('model')).toBe('whisper-large-v3-turbo')
    expect(capturedForm?.get('language')).toBe('pt')
    expect(capturedForm?.get('response_format')).toBe('json')
    expect(capturedForm?.get('temperature')).toBe('0')
    const uploadedFile = capturedForm?.get('file') as File
    expect(uploadedFile.name).toBe('gravacao.m4a')

    // 2. Áudio vazio / muito curto (< 256 bytes) -> 400
    const tinyForm = new FormData()
    tinyForm.append('file', new Blob([new Uint8Array(10)], { type: 'audio/webm' }), 'gravacao.webm')
    const reqTiny = new Request('https://worker.example.com/transcribe', {
      method: 'POST',
      headers: {
        Origin: ALLOWED_ORIGIN,
        Authorization: `Bearer ${token}`,
      },
      body: tinyForm,
    })
    const resTiny = await handleRequest(reqTiny, env, { fetcher: transcribeFetcher, nowMs })
    expect(resTiny.status).toBe(400)
  })

  it('/tts: sintetiza voz via Fish Audio (Jarvis) com texto limpo e valida text / FISH_AUDIO_API_KEY', async () => {
    const token = await signTestJwt({
      iss: `https://securetoken.google.com/${PROJECT_ID}`,
      aud: PROJECT_ID,
      sub: MY_UID,
      iat: nowSec - 10,
      exp: nowSec + 3600,
    })

    // 1. Sem FISH_AUDIO_API_KEY -> 503
    const envNoKey = makeBaseEnv()
    const baseFetcher = createMockFetcher()
    const reqNoKey = new Request('https://worker.example.com/tts', {
      method: 'POST',
      headers: {
        Origin: ALLOWED_ORIGIN,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ text: 'Sistemas online, senhor.' }),
    })
    const resNoKey = await handleRequest(reqNoKey, envNoKey, { fetcher: baseFetcher, nowMs })
    expect(resNoKey.status).toBe(503)

    // 2. Com FISH_AUDIO_API_KEY -> chama Fish Audio, limpa markdown/emojis e retorna audio/mpeg
    const envWithKey: Env = {
      ...makeBaseEnv(),
      FISH_AUDIO_API_KEY: 'fa_test_key_123456',
    }
    let capturedUrl = ''
    let capturedAuth = ''
    let capturedModelHeader = ''
    let capturedBody: Record<string, any> = {}

    const ttsFetcher: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url === FISH_AUDIO_TTS_URL) {
        capturedUrl = url
        const headers = new Headers(init?.headers)
        capturedAuth = headers.get('Authorization') ?? ''
        capturedModelHeader = headers.get('model') ?? ''
        capturedBody = JSON.parse(String(init?.body ?? '{}'))
        return new Response(new Uint8Array([0x49, 0x44, 0x33, 0x03]), {
          status: 200,
          headers: { 'Content-Type': 'audio/mpeg' },
        })
      }
      return baseFetcher(input, init)
    }

    const reqOk = new Request('https://worker.example.com/tts', {
      method: 'POST',
      headers: {
        Origin: ALLOWED_ORIGIN,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ text: '**Todos** os sistemas operacionais 🤖🔥.' }),
    })
    const resOk = await handleRequest(reqOk, envWithKey, { fetcher: ttsFetcher, nowMs })
    expect(resOk.status).toBe(200)
    expect(resOk.headers.get('Content-Type')).toBe('audio/mpeg')
    expect(capturedUrl).toBe(FISH_AUDIO_TTS_URL)
    expect(capturedAuth).toBe('Bearer fa_test_key_123456')
    expect(capturedModelHeader).toBe(DEFAULT_FISH_AUDIO_MODEL)
    expect(capturedBody.reference_id).toBe(DEFAULT_FISH_AUDIO_REFERENCE_ID)
    expect(capturedBody.format).toBe('mp3')
    expect(capturedBody.latency).toBeUndefined()
    expect(capturedBody.text).toBe('Todos os sistemas operacionais .')
    const audioOut = new Uint8Array(await resOk.arrayBuffer())
    expect(Array.from(audioOut)).toEqual([0x49, 0x44, 0x33, 0x03])

    // 3. Texto vazio -> 400
    const reqEmpty = new Request('https://worker.example.com/tts', {
      method: 'POST',
      headers: {
        Origin: ALLOWED_ORIGIN,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ text: '   ' }),
    })
    const resEmpty = await handleRequest(reqEmpty, envWithKey, { fetcher: ttsFetcher, nowMs })
    expect(resEmpty.status).toBe(400)
  })
})

describe('Agente Autônomo no Worker (PC Windows, Fila Firestore, Retomada CONTINUAR, GitHub e Loop 6 passos)', () => {
  const nowMs = 1_735_000_000_000
  const nowSec = Math.floor(nowMs / 1000)
  let saJson = ''
  let testJwtPrivateKey: CryptoKey
  let testPublicJwk: JsonWebKeyWithKid

  beforeAll(async () => {
    const pair = await crypto.subtle.generateKey(
      {
        name: 'RSASSA-PKCS1-v1_5',
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: 'SHA-256',
      },
      true,
      ['sign', 'verify'],
    )
    testJwtPrivateKey = pair.privateKey
    const exportedJwk = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as JsonWebKeyWithKid
    testPublicJwk = { ...exportedJwk, kid: KID, alg: 'RS256', use: 'sig' }

    const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey))
    const pemBody = Buffer.from(pkcs8)
      .toString('base64')
      .replace(/(.{64})/g, '$1\n')
    saJson = JSON.stringify({
      type: 'service_account',
      project_id: PROJECT_ID,
      private_key_id: 'sa-key-1',
      private_key: `-----BEGIN PRIVATE KEY-----\n${pemBody}\n-----END PRIVATE KEY-----\n`,
      client_email: `pc-agent@${PROJECT_ID}.iam.gserviceaccount.com`,
      token_uri: 'https://oauth2.googleapis.com/token',
    })
  })

  beforeEach(() => {
    resetWorkerCachesForTest()
  })

  async function signOwnerJwt(sub = MY_UID): Promise<string> {
    const h = jsonToBase64Url({ alg: 'RS256', kid: KID, typ: 'JWT' })
    const p = jsonToBase64Url({
      iss: `https://securetoken.google.com/${PROJECT_ID}`,
      aud: PROJECT_ID,
      sub,
      iat: nowSec - 30,
      exp: nowSec + 3600,
    })
    const sig = await crypto.subtle.sign(
      'RSASSA-PKCS1-v1_5',
      testJwtPrivateKey,
      new TextEncoder().encode(`${h}.${p}`),
    )
    return `${h}.${p}.${bytesToBase64Url(new Uint8Array(sig))}`
  }

  function createAgentMockEnv(extra?: Partial<Env>): Env {
    return {
      ...makeBaseEnv(),
      FCM_SERVICE_ACCOUNT: saJson,
      RATE_LIMIT_PER_MIN: '500',
      ...extra,
    }
  }

  function createMemoryFirestoreFetcher(options?: {
    initialDeviceStatus?: Record<string, unknown> | null
    initialQueue?: Record<string, Record<string, unknown>>
    onGroqCall?: (body: Record<string, any>, stepIndex: number) => Response | Promise<Response>
    onGitHubCall?: (url: string, init?: RequestInit) => Response | Promise<Response>
  }) {
    let deviceStatus: Record<string, unknown> | null = options?.initialDeviceStatus ?? null
    const queue = new Map<string, Record<string, unknown>>(
      Object.entries(options?.initialQueue ?? {}),
    )
    const quotas = new Map<string, Record<string, unknown>>()
    let groqCalls = 0

    const fetcher: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      const method = (init?.method ?? 'GET').toUpperCase()

      if (url === GOOGLE_JWKS_URL) {
        return new Response(JSON.stringify({ keys: [testPublicJwk] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'cache-control': 'max-age=3600' },
        })
      }

      if (url === 'https://oauth2.googleapis.com/token') {
        return new Response(
          JSON.stringify({ access_token: 'fs-sa-token-mock', expires_in: 3600 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }

      const docsPrefix = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`
      if (url.startsWith(`${docsPrefix}/usageQuotas/`)) {
        const qId = decodeURIComponent(url.slice(`${docsPrefix}/usageQuotas/`.length).split('?')[0])
        if (method === 'GET') {
          const doc = quotas.get(qId)
          if (!doc) return new Response('{}', { status: 404 })
          return new Response(
            JSON.stringify({
              name: `projects/${PROJECT_ID}/databases/(default)/documents/usageQuotas/${qId}`,
              ...encodeFirestoreFields(doc),
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        }
        if (method === 'PATCH') {
          const parsed = JSON.parse(String(init?.body ?? '{}'))
          const decoded = decodeFirestoreDoc(parsed)
          quotas.set(qId, decoded)
          return new Response(
            JSON.stringify({
              name: `projects/${PROJECT_ID}/databases/(default)/documents/usageQuotas/${qId}`,
              ...encodeFirestoreFields(decoded),
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        }
      }

      if (url === `${docsPrefix}/device_status/pc_windows` && method === 'GET') {
        if (!deviceStatus) {
          return new Response(JSON.stringify({ error: { code: 404, status: 'NOT_FOUND' } }), { status: 404 })
        }
        return new Response(
          JSON.stringify({
            name: `projects/${PROJECT_ID}/databases/(default)/documents/device_status/pc_windows`,
            ...encodeFirestoreFields(deviceStatus),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }

      if (url.startsWith(`${docsPrefix}/agent_queue`) && !url.includes('/agent_queue/') && method === 'GET') {
        const documents = [...queue.entries()].map(([id, fields]) => ({
          name: `projects/${PROJECT_ID}/databases/(default)/documents/agent_queue/${id}`,
          ...encodeFirestoreFields(fields),
        }))
        return new Response(JSON.stringify({ documents }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }

      if (url.startsWith(`${docsPrefix}/agent_queue/`)) {
        const taskId = decodeURIComponent(url.slice(`${docsPrefix}/agent_queue/`.length).split('?')[0])
        if (method === 'GET') {
          const doc = queue.get(taskId)
          if (!doc) return new Response('{}', { status: 404 })
          return new Response(
            JSON.stringify({
              name: `projects/${PROJECT_ID}/databases/(default)/documents/agent_queue/${taskId}`,
              ...encodeFirestoreFields(doc),
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        }
        if (method === 'PATCH') {
          const parsed = JSON.parse(String(init?.body ?? '{}'))
          const decoded = decodeFirestoreDoc(parsed)
          queue.set(taskId, decoded)
          return new Response(
            JSON.stringify({
              name: `projects/${PROJECT_ID}/databases/(default)/documents/agent_queue/${taskId}`,
              ...encodeFirestoreFields(decoded),
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        }
      }

      if (url.startsWith(GITHUB_API_BASE_URL) && options?.onGitHubCall) {
        return options.onGitHubCall(url, init)
      }

      if (url === GROQ_CHAT_URL && options?.onGroqCall) {
        const body = JSON.parse(String(init?.body ?? '{}'))
        const res = await options.onGroqCall(body, groqCalls)
        groqCalls++
        return res
      }

      throw new Error(`URL inesperada no mock do agente: ${method} ${url}`)
    }

    return {
      fetcher,
      setDeviceStatus: (next: Record<string, unknown> | null) => {
        deviceStatus = next
      },
      getQueue: () => queue,
      getGroqCalls: () => groqCalls,
    }
  }

  it('PC online (< 90s): check_pc_status retorna online e dispatch_pc_task grava em agent_queue como queued', async () => {
    const env = createAgentMockEnv()
    const sim = createMemoryFirestoreFetcher({
      initialDeviceStatus: {
        online: true,
        lastSeen: new Date(nowMs - 15_000).toISOString(),
        agyRunning: true,
        hostname: 'PC-IAN',
      },
    })

    const status = await check_pc_status(env, { fetcher: sim.fetcher, nowMs })
    expect(status.online).toBe(true)
    expect(status.agyRunning).toBe(true)
    expect(status.secondsSinceLastSeen).toBe(15)
    expect(status.hostname).toBe('PC-IAN')

    const dispatched = await dispatch_pc_task(
      {
        prompt: 'Rode npm test no workspace',
        mode: 'shell',
        source: 'mobile',
        requireAgy: false,
      },
      env,
      { fetcher: sim.fetcher, nowMs },
    )
    expect(dispatched.status).toBe('queued')
    expect(typeof dispatched.taskId).toBe('string')
    expect(sim.getQueue().get(String(dispatched.taskId))).toMatchObject({
      prompt: 'Rode npm test no workspace',
      mode: 'shell',
      source: 'mobile',
      requireAgy: false,
      status: 'queued',
    })

    const queried = await get_pc_task_status({ taskId: String(dispatched.taskId) }, env, {
      fetcher: sim.fetcher,
      nowMs,
    })
    expect(queried.found).toBe(true)
    expect((queried.task as any).status).toBe('queued')
  })

  it('PC offline pelo celular (lastSeen >= 90s): dispatch_pc_task grava waiting_pc_power e orienta enviar CONTINUAR', async () => {
    const env = createAgentMockEnv()
    const sim = createMemoryFirestoreFetcher({
      initialDeviceStatus: {
        online: true,
        // 120 segundos atrás -> acima do limite de 90s, deve ser considerado offline!
        lastSeen: new Date(nowMs - 120_000).toISOString(),
        agyRunning: false,
        hostname: 'PC-IAN',
      },
    })

    const status = await check_pc_status(env, { fetcher: sim.fetcher, nowMs })
    expect(status.online).toBe(false)
    expect(status.status).toBe('offline')
    expect(status.secondsSinceLastSeen).toBe(120)

    const dispatched = await dispatch_pc_task(
      {
        prompt: 'Implemente nova rota no worker',
        mode: 'agy',
        source: 'mobile',
        requireAgy: true,
      },
      env,
      { fetcher: sim.fetcher, nowMs },
    )
    expect(dispatched.status).toBe('waiting_pc_power')
    expect(String(dispatched.message)).toContain('CONTINUAR')
    expect(sim.getQueue().get(String(dispatched.taskId))?.status).toBe('waiting_pc_power')

    // Se source === "pc" mesmo com heartbeat antigo, entra direto como queued
    const fromPc = await dispatch_pc_task(
      { prompt: 'git status', mode: 'shell', source: 'pc' },
      env,
      { fetcher: sim.fetcher, nowMs },
    )
    expect(fromPc.status).toBe('queued')
  })

  it('retomada com CONTINUAR (resume_pc_task) e loop multi-step de agente no /chat (até 6 passos)', async () => {
    const env = createAgentMockEnv()
    const token = await signOwnerJwt(MY_UID)
    const sim = createMemoryFirestoreFetcher({
      initialDeviceStatus: {
        online: false,
        lastSeen: new Date(nowMs - 300_000).toISOString(),
        agyRunning: false,
      },
      initialQueue: {
        task_old: {
          prompt: 'Tarefa antiga pendente',
          mode: 'agy',
          source: 'mobile',
          requireAgy: true,
          status: 'waiting_pc_power',
          createdAt: new Date(nowMs - 600_000).toISOString(),
          updatedAt: new Date(nowMs - 600_000).toISOString(),
        },
        task_recent: {
          prompt: 'Refatorar módulo de treino',
          mode: 'agy',
          source: 'mobile',
          requireAgy: true,
          status: 'waiting_pc_power',
          createdAt: new Date(nowMs - 60_000).toISOString(),
          updatedAt: new Date(nowMs - 60_000).toISOString(),
        },
      },
      onGroqCall: (body, step) => {
        if (step === 0) {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    role: 'assistant',
                    content: null,
                    tool_calls: [
                      {
                        id: 'tc_resume',
                        type: 'function',
                        function: { name: 'resume_pc_task', arguments: '{}' },
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        }
        if (step === 1) {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    role: 'assistant',
                    content: null,
                    tool_calls: [
                      {
                        id: 'tc_status',
                        type: 'function',
                        function: {
                          name: 'get_pc_task_status',
                          arguments: JSON.stringify({ taskId: 'task_recent' }),
                        },
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        }
        const toolMsgs = (body.messages ?? []).filter((m: any) => m.role === 'tool')
        const resumeResult = JSON.parse(toolMsgs[0].content)
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  role: 'assistant',
                  content: `Tarefa ${resumeResult.taskId} retomada com status ${resumeResult.status}!`,
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      },
    })

    // 1. Enquanto o PC ainda está offline, resume_pc_task mantém waiting_pc_power
    const stillOffline = await resume_pc_task({}, env, { fetcher: sim.fetcher, nowMs })
    expect(stillOffline.found).toBe(true)
    expect(stillOffline.resumed).toBe(false)
    expect(stillOffline.status).toBe('waiting_pc_power')
    expect(sim.getQueue().get('task_recent')?.status).toBe('waiting_pc_power')

    // 2. Usuário liga o PC -> daemon envia heartbeat online (< 90s) e envia "CONTINUAR" no /chat
    sim.setDeviceStatus({
      online: true,
      lastSeen: new Date(nowMs - 5_000).toISOString(),
      agyRunning: true,
      hostname: 'PC-IAN',
    })

    const chatRes = await handleRequest(
      new Request('https://worker.example.com/chat', {
        method: 'POST',
        headers: {
          Origin: ALLOWED_ORIGIN,
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messages: [{ role: 'user', content: 'CONTINUAR' }],
        }),
      }),
      env,
      { fetcher: sim.fetcher, nowMs },
    )

    expect(chatRes.status).toBe(200)
    const chatJson = (await chatRes.json()) as any
    expect(chatJson.choices[0].message.content).toContain('task_recent')
    expect(chatJson.choices[0].message.content).toContain('queued')
    expect(sim.getGroqCalls()).toBe(3)
    expect(chatJson.agent_steps).toHaveLength(2)
    expect(chatJson.agent_steps.map((s: any) => s.tool)).toEqual([
      'resume_pc_task',
      'get_pc_task_status',
    ])
    expect(sim.getQueue().get('task_recent')?.status).toBe('queued')
    expect(sim.getQueue().get('task_old')?.status).toBe('waiting_pc_power')
  })

  it('limita o loop multi-step a 6 passos de tool calling e faz chamada final de síntese com tool_choice=none', async () => {
    const env = createAgentMockEnv()
    const token = await signOwnerJwt(MY_UID)
    const seenToolChoices: Array<unknown> = []

    const sim = createMemoryFirestoreFetcher({
      initialDeviceStatus: {
        online: true,
        lastSeen: new Date(nowMs - 5_000).toISOString(),
        agyRunning: true,
        hostname: 'PC-IAN',
      },
      onGroqCall: (body, step) => {
        seenToolChoices.push(body.tool_choice)
        if (step < 6) {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    role: 'assistant',
                    content: null,
                    tool_calls: [
                      {
                        id: `tc_step_${step}`,
                        type: 'function',
                        function: { name: 'check_pc_status', arguments: '{}' },
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        }
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  role: 'assistant',
                  content: 'Resumo final após 6 passos de verificação.',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      },
    })

    const res = await handleRequest(
      new Request('https://worker.example.com/chat', {
        method: 'POST',
        headers: {
          Origin: ALLOWED_ORIGIN,
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messages: [{ role: 'user', content: 'Verifique continuamente o PC' }],
        }),
      }),
      env,
      { fetcher: sim.fetcher, nowMs },
    )

    expect(res.status).toBe(200)
    const json = (await res.json()) as any
    expect(json.agent_steps).toHaveLength(6)
    expect(seenToolChoices).toEqual(['auto', 'auto', 'auto', 'auto', 'auto', 'auto', 'none'])
    expect(json.choices[0].message.content).toBe('Resumo final após 6 passos de verificação.')
  })

  it('delegação GitHub (delegate_github_task) cria Issue com labels/Copilot, trata ausência de GITHUB_TOKEN e restringe agente ao OWNER_UID', async () => {
    // 1. Sem GITHUB_TOKEN configurado -> retorna orientação clara sem crashar
    const envNoGh = createAgentMockEnv({ GITHUB_TOKEN: undefined })
    const noTokenRes = await delegate_github_task(
      { title: 'Corrigir bug offline', description: 'Detalhes' },
      envNoGh,
      { nowMs },
    )
    expect(noTokenRes.ok).toBe(false)
    expect(noTokenRes.configured).toBe(false)
    expect(String(noTokenRes.error)).toContain('GITHUB_TOKEN')

    // 2. Com GITHUB_TOKEN configurado -> cria Issue (incluindo fallback se assignee Copilot não for aceito com 422)
    const secretGhToken = 'ghp_TestSecretToken1234567890'
    const envWithGh = createAgentMockEnv({
      GITHUB_TOKEN: secretGhToken,
      GITHUB_REPO: 'ianrtaniguchi/meu-treino',
    })
    const githubPayloads: any[] = []
    const sim = createMemoryFirestoreFetcher({
      onGitHubCall: async (url, init) => {
        expect(url).toBe('https://api.github.com/repos/ianrtaniguchi/meu-treino/issues')
        expect(new Headers(init?.headers).get('Authorization')).toBe(`Bearer ${secretGhToken}`)
        const payload = JSON.parse(String(init?.body ?? '{}'))
        githubPayloads.push(payload)
        if (Array.isArray(payload.assignees) && payload.assignees.includes('copilot-swe-agent')) {
          return new Response(JSON.stringify({ message: 'Validation Failed' }), { status: 422 })
        }
        return new Response(
          JSON.stringify({
            number: 42,
            title: payload.title,
            html_url: 'https://github.com/ianrtaniguchi/meu-treino/issues/42',
            state: 'open',
            labels: (payload.labels ?? []).map((name: string) => ({ name })),
            assignees: [],
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        )
      },
    })

    const created = await delegate_github_task(
      {
        title: 'Adicionar filtro de treinos',
        description: 'Implementar filtro por categoria na aba Treino.',
        assignCopilot: true,
      },
      envWithGh,
      { fetcher: sim.fetcher, nowMs },
    )
    expect(created.ok).toBe(true)
    expect(created.issueNumber).toBe(42)
    expect(created.htmlUrl).toBe('https://github.com/ianrtaniguchi/meu-treino/issues/42')
    expect(created.labels).toEqual(['agent-task', 'copilot'])
    expect(githubPayloads).toHaveLength(2)

    // 3. Conta secundária não pode usar agent_action (HTTP 403)
    const secUid = 'uid-secundaria-sem-acesso'
    const secEnv = createAgentMockEnv({ ALLOWED_UIDS: `${MY_UID},${secUid}` })
    const secToken = await signOwnerJwt(secUid)
    const forbiddenRes = await handleRequest(
      new Request('https://worker.example.com/chat', {
        method: 'POST',
        headers: {
          Origin: ALLOWED_ORIGIN,
          Authorization: `Bearer ${secToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ agent_action: { tool: 'check_pc_status', args: {} } }),
      }),
      secEnv,
      { fetcher: sim.fetcher, nowMs },
    )
    expect(forbiddenRes.status).toBe(403)
  })
})

describe('notifyDiscordHealthWebhook', () => {
  it('ignora URL ausente ou inválida sem fazer requisição', async () => {
    const fetcher = vi.fn()
    expect(
      await notifyDiscordHealthWebhook(undefined, { title: 'Teste', description: 'Desc' }, fetcher),
    ).toBe(false)
    expect(
      await notifyDiscordHealthWebhook('https://evil.example.com/hook', { title: 'Teste', description: 'Desc' }, fetcher),
    ).toBe(false)
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('envia embed formatado quando a URL de webhook do Discord é válida', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }))
    const ok = await notifyDiscordHealthWebhook(
      'https://discord.com/api/webhooks/123456/abcdef',
      {
        title: '🚨 Alerta: Coletor IFES falhando',
        description: 'HTTP 502',
        color: 0xef4444,
        fields: [{ name: 'Falhas seguidas', value: '3', inline: true }],
      },
      fetcher,
    )
    expect(ok).toBe(true)
    expect(fetcher).toHaveBeenCalledTimes(1)
    const [url, init] = fetcher.mock.calls[0]
    expect(url).toBe('https://discord.com/api/webhooks/123456/abcdef')
    const body = JSON.parse(String(init?.body))
    expect(body.username).toBe('meu-treino • Monitor')
    expect(body.embeds[0].title).toBe('🚨 Alerta: Coletor IFES falhando')
    expect(body.embeds[0].fields[0].value).toBe('3')
  })
})
