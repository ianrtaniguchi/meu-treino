import Zernio, { ZernioApiError } from '@zernio/node'

const TEXT_PLATFORMS = new Set(['twitter', 'bluesky', 'threads', 'linkedin', 'facebook', 'telegram'])
const ACCOUNT_ID = /^[a-f0-9]{24}$/i
const REQUEST_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const POST_FIELDS = new Set(['accountId', 'content', 'requestId', 'scheduledFor'])
const MAX_CONTENT_LENGTH = 25_000
const MAX_REQUEST_BYTES = 160 * 1024
const MIN_SCHEDULE_DELAY = 120_000

function failure(status: number, error: string) {
  return { status, body: { error } }
}

async function listTextAccounts(client: Zernio) {
  const accounts = []
  let cursor: string | undefined
  do {
    const { data } = await client.accounts.listAccounts(cursor ? { query: { cursor } } : {})
    for (const account of data.accounts) {
      if (!account.isActive || account.needsReconnection || !TEXT_PLATFORMS.has(account.platform)) continue
      accounts.push({
        id: account._id,
        platform: account.platform,
        label: account.displayName || account.username || account._id,
      })
    }
    const pagination = data.pagination
    cursor = pagination && 'nextCursor' in pagination ? pagination.nextCursor ?? undefined : undefined
  } while (cursor)
  return accounts
}

async function readPostBody(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let bytes = 0
  let text = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return text + decoder.decode()
      bytes += value.byteLength
      if (bytes > MAX_REQUEST_BYTES) {
        await reader.cancel()
        return null
      }
      text += decoder.decode(value, { stream: true })
    }
  } finally {
    reader.releaseLock()
  }
}

export async function handleZernioRequest(
  request: Request,
  apiKey: string | undefined,
  fetcher: typeof fetch,
  now: () => number,
) {
  if (!apiKey?.trim()) return failure(503, 'A integração com a Zernio ainda não está configurada.')

  const client = new Zernio({
    apiKey: apiKey.trim(),
    timeout: 10_000,
    fetch: (input, init) => fetcher(new Request(input, { ...init, redirect: 'error' })),
  })

  try {
    if (request.method === 'GET') {
      return { status: 200, body: { accounts: await listTextAccounts(client) } }
    }

    let input: unknown
    try {
      if (!request.body) return failure(400, 'Envie os dados do post em JSON.')
      const text = await readPostBody(request.body)
      if (text === null) return failure(413, 'Os dados do post excedem o tamanho permitido.')
      input = JSON.parse(text)
    } catch {
      return failure(400, 'Envie os dados do post em JSON.')
    }
    if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !POST_FIELDS.has(key))) {
      return failure(400, 'Campos de publicação inválidos.')
    }
    const { accountId, content, requestId, scheduledFor } = input as Record<string, unknown>
    if (typeof accountId !== 'string' || !ACCOUNT_ID.test(accountId) ||
        typeof content !== 'string' || !content.trim() || content.length > MAX_CONTENT_LENGTH ||
        typeof requestId !== 'string' || !REQUEST_ID.test(requestId)) {
      return failure(400, 'Selecione uma conta e escreva um texto válido para o post.')
    }

    let scheduledTime: number | undefined
    if (scheduledFor !== undefined) {
      scheduledTime = typeof scheduledFor === 'string' ? Date.parse(scheduledFor) : NaN
      if (!Number.isFinite(scheduledTime) || new Date(scheduledTime).toISOString() !== scheduledFor ||
          scheduledTime < now() + MIN_SCHEDULE_DELAY) {
        return failure(400, 'Escolha um horário pelo menos 2 minutos no futuro.')
      }
    }

    const account = (await listTextAccounts(client)).find(item => item.id === accountId)
    if (!account) return failure(400, 'Selecione uma conta ativa para publicações de texto.')
    // Zernio treats past schedule times as immediate publication. Check again after listing accounts.
    if (scheduledTime !== undefined && scheduledTime < now() + MIN_SCHEDULE_DELAY) {
      return failure(400, 'Escolha um horário pelo menos 2 minutos no futuro.')
    }

    const { data } = await client.posts.createPost({
      headers: { 'Idempotency-Key': requestId },
      body: {
        content: content.trim(),
        platforms: [{ platform: account.platform, accountId }],
        ...(scheduledTime === undefined ? { isDraft: true } : { scheduledFor: new Date(scheduledTime).toISOString() }),
      },
    })
    if (!('post' in data) || !data.post?._id || !data.post.status) {
      return failure(502, 'A Zernio não confirmou o status do post. Confira o painel ou tente novamente.')
    }
    return { status: 201, body: { post: { id: data.post._id, status: data.post.status } } }
  } catch (error) {
    if (error instanceof ZernioApiError) {
      if (error.statusCode === 400 || error.statusCode === 422) {
        return failure(400, 'A Zernio recusou o post. Confira o texto, o limite da plataforma e o horário.')
      }
      if (error.statusCode === 401 || error.statusCode === 403) {
        return failure(503, 'A Zernio recusou a chave ou o acesso à conta. Confira a configuração no painel da Zernio.')
      }
      if (error.statusCode === 402) return failure(402, 'Confira o plano e a forma de pagamento no painel da Zernio.')
      if (error.statusCode === 409) return failure(409, 'A Zernio identificou um post duplicado. Confira o painel da Zernio.')
      if (error.statusCode === 429) return failure(429, 'Limite de requisições da Zernio atingido. Tente novamente mais tarde.')
    }
    return failure(502, 'Sem resposta da Zernio. Confira o painel ou tente novamente.')
  }
}
