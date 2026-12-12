interface LocalModel {
  key: string
  type: string
  display_name?: string
  max_context_length?: number
  loaded_instances: { id: string }[]
}

export interface LocalModelsNamespace {
  idFromName(name: string): unknown
  get(id: unknown): { fetch(request: Request): Promise<Response> }
}

interface LocalModelsEnv {
  CF_ACCESS_CLIENT_ID?: string
  CF_ACCESS_CLIENT_SECRET?: string
  LOCAL_MODEL_IDLE_SECONDS?: string
}

interface LocalModelsState {
  waitUntil(promise: Promise<unknown>): void
  storage: {
    get<T>(key: string): Promise<T | undefined>
    put(key: string, value: unknown): Promise<void>
    delete(key: string): Promise<boolean>
    setAlarm(time: number): Promise<void>
  }
}

type Lease = { key: string; instance: string; expires: number }
type LoadEvent = { progress: number } | { loaded: true } | { error: string }

class LocalModelError extends Error {
  constructor(message: string, readonly status = 503) {
    super(message)
  }
}

function upstreamFailure(path: string, response: Response) {
  const status = response.status
  const detail = `HTTP ${status} em ${path}`
  if (status === 401 || status === 403) {
    return new LocalModelError(`Falha de autenticação ou permissão entre o Worker e a origem (${detail}). Confira o Cloudflare Access e a autenticação do LM Studio.`, 502)
  }
  if (status >= 300 && status < 400) {
    const login = /\/cdn-cgi\/access\/login(?:\/|\?|$)|\.cloudflareaccess\.com\//i.test(response.headers.get('Location') ?? '')
    return new LocalModelError(`${login ? 'O Cloudflare Access redirecionou para o login' : 'A origem redirecionou a requisição'} (${detail}).`, 502)
  }
  if (status === 404 || status === 405) return new LocalModelError(`Endpoint ou recurso do LM Studio indisponível (${detail}).`, 502)
  if ([408, 504, 522, 524].includes(status)) return new LocalModelError(`Tempo limite na comunicação com a origem (${detail}).`, 504)
  if ([502, 503, 521, 523, 530].includes(status)) return new LocalModelError(`A origem do túnel está indisponível (${detail}).`)
  return new LocalModelError(`${path.includes('/chat') ? 'Falha de inferência' : 'Operação recusada'} no LM Studio (${detail}).`, 502)
}

export class LocalModels {
  private pending = Promise.resolve()

  constructor(
    private readonly state: LocalModelsState,
    private readonly env: LocalModelsEnv,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  private exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.pending.then(operation)
    this.pending = result.then(() => undefined, () => undefined)
    return result
  }

  private async request<T>(path: string, read: (response: Response) => Promise<T>, body?: unknown, timeout = 5000) {
    const id = this.env.CF_ACCESS_CLIENT_ID?.trim()
    const secret = this.env.CF_ACCESS_CLIENT_SECRET?.trim()
    if (!id || !secret) throw new LocalModelError('Credenciais do túnel local ausentes.')
    const started = Date.now()
    const signal = AbortSignal.timeout(timeout)
    let status: number | undefined
    try {
      const fetcher = this.fetcher
      const response = await fetcher('https://llm.taniguchi.dev' + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          'CF-Access-Client-Id': id,
          'CF-Access-Client-Secret': secret,
          'Content-Type': 'application/json',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal,
        redirect: 'manual',
      })
      status = response.status
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined)
        throw upstreamFailure(path, response)
      }
      const result = await read(response)
      console.info(JSON.stringify({ event: 'local_model_response', path, status, elapsed_ms: Date.now() - started }))
      return result
    } catch (error) {
      const reason = error instanceof Error ? error.name : 'unknown'
      console.warn(JSON.stringify({ event: 'local_model_request_error', path, status, reason, elapsed_ms: Date.now() - started }))
      if (error instanceof LocalModelError) throw error
      if (signal.aborted || reason === 'TimeoutError') throw new LocalModelError(`Tempo limite de ${timeout / 1000} s ao consultar ${path}.`, 504)
      if (error instanceof SyntaxError) throw new LocalModelError(`Resposta inválida do LM Studio em ${path} (HTTP ${status}).`, 502)
      throw new LocalModelError(`Falha de conexão com llm.taniguchi.dev em ${path}${status ? ' durante a leitura da resposta' : ' antes da resposta HTTP'}.`)
    }
  }

  private async models(): Promise<LocalModel[]> {
    const data = await this.request('/api/v1/models', response => response.json() as Promise<{ models?: LocalModel[] }>)
    if (!Array.isArray(data?.models)) throw new LocalModelError('Catálogo inválido do LM Studio.', 502)
    return data.models.filter((model) => model.type === 'llm' && typeof model.key === 'string' &&
      Array.isArray(model.loaded_instances))
  }

  private async unload(instance: string) {
    await this.request('/api/v1/models/unload', response => response.text(), { instance_id: instance }, 30000)
  }

  private async warmUp(model: LocalModel, emit: (event: LoadEvent) => void) {
    emit({ progress: 0 })
    await this.request('/api/v1/chat', response => this.readProgress(response, emit), {
      model: model.key,
      input: 'Responda apenas OK.',
      stream: true,
      store: false,
      max_output_tokens: 8,
      context_length: Math.min(model.max_context_length || 4096, 4096),
    }, 90000)
  }

  private async readProgress(response: Response, emit: (event: LoadEvent) => void) {
    if (!response.body) throw new LocalModelError('O LM Studio não retornou o progresso.')
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
    let buffer = ''
    let finished = false
    try {
      while (true) {
        const chunk = await reader.read()
        if (chunk.done) break
        const lines = (buffer + chunk.value).split('\n')
        buffer = lines.pop() ?? ''
        for (const line of lines) {
          if (!line.startsWith('data:')) continue
          const event = JSON.parse(line.slice(5)) as { type: string; progress?: number }
          if (event.type === 'model_load.progress' && typeof event.progress === 'number') {
            emit({ progress: Math.max(0, Math.min(1, event.progress)) })
          }
          if (event.type === 'chat.end') finished = true
          if (event.type === 'error') throw new LocalModelError('O LM Studio não conseguiu carregar o modelo.')
        }
      }
    } finally {
      await reader.cancel().catch(() => undefined)
    }
    if (!finished) throw new LocalModelError('O carregamento do modelo foi interrompido.')
  }

  private async useModel<T>(
    key: string | undefined,
    emit: (event: LoadEvent) => void,
    operation: (instance: string) => Promise<T>,
  ): Promise<T> {
    const models = await this.models()
    const model = key ? models.find((item) => item.key === key) :
      models.find((item) => item.loaded_instances.length > 0) ?? models[0]
    if (!model) throw new LocalModelError('Selecione um modelo conversacional instalado no LM Studio.', 409)
    for (const other of models) {
      if (other.key === model.key) continue
      for (const instance of other.loaded_instances) await this.unload(instance.id)
    }
    let instance: string | undefined
    try {
      if (model.loaded_instances.length === 0) await this.warmUp(model, emit)
      instance = (await this.models()).find((item) => item.key === model.key)?.loaded_instances[0]?.id
      if (!instance) throw new LocalModelError('O LM Studio não confirmou a instância carregada.')
      return await operation(instance)
    } finally {
      // O stream pode falhar mesmo quando o LM Studio termina de carregar a instância.
      if (!instance) {
        const current = (await this.models().catch(() => [])).find((item) => item.key === model.key)
        instance = current?.loaded_instances[0]?.id
      }
      if (instance) {
        const configured = Number(this.env.LOCAL_MODEL_IDLE_SECONDS)
        const seconds = Number.isSafeInteger(configured) && configured > 0 ? Math.min(configured, 86400) : 300
        const expires = Date.now() + seconds * 1000
        await this.state.storage.put('idle', { key: model.key, instance, expires } satisfies Lease)
        await this.state.storage.setAlarm(expires)
      }
    }
  }

  async alarm() {
    await this.exclusive(async () => {
      const lease = await this.state.storage.get<Lease>('idle')
      if (!lease) return
      if (lease.expires > Date.now()) {
        await this.state.storage.setAlarm(lease.expires)
        return
      }
      const model = (await this.models()).find((item) => item.key === lease.key)
      if (model?.loaded_instances.some((instance) => instance.id === lease.instance)) {
        await this.unload(lease.instance)
      }
      await this.state.storage.delete('idle')
    })
  }

  async fetch(request: Request): Promise<Response> {
    const errorResponse = (error: unknown) => Response.json({
      error: error instanceof LocalModelError ? error.message : 'Falha na operação do LM Studio.',
    }, { status: error instanceof LocalModelError ? error.status : 503 })
    try {
      const path = new URL(request.url).pathname
      if (path === '/models') {
        const models = (await this.models()).map((model) => ({
          key: model.key, name: model.display_name || model.key, loaded: model.loaded_instances.length > 0,
        }))
        return Response.json({ ready: models.length > 0, models })
      }
      const { key, fields } = await request.json() as { key?: string; fields?: object }
      if (path === '/chat') {
        return await this.exclusive(() => this.useModel(key, () => {}, async (instance) => {
          const data = await this.request('/v1/chat/completions', response => response.json(), { ...fields, model: instance }, 60000)
          return Response.json(data)
        }))
      }
      if (path !== '/load' || !key) return errorResponse(new LocalModelError('Selecione um modelo.', 400))
      let canceled = false
      const stream = new ReadableStream<Uint8Array>({
        start: (controller) => {
          const encoder = new TextEncoder()
          const emit = (event: LoadEvent) => {
            if (!canceled) controller.enqueue(encoder.encode(JSON.stringify(event) + '\n'))
          }
          const job = this.exclusive(async () => {
            if (canceled) return
            await this.useModel(key, emit, async () => undefined)
            emit({ loaded: true })
          }).catch((error) => {
            emit({ error: error instanceof LocalModelError ? error.message : 'Falha no carregamento do modelo.' })
          }).finally(() => {
            if (!canceled) controller.close()
          })
          this.state.waitUntil(job)
        },
        cancel: () => { canceled = true },
      })
      return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson' } })
    } catch (error) {
      return errorResponse(error)
    }
  }
}
