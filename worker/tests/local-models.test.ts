import { expect, it } from 'vitest'
import { LocalModels } from '../src/local-models'

it('termina a conversa antes de descarregar a instância anterior e carregar o modelo escolhido', async () => {
  const models = [
    { type: 'llm', key: 'first', loaded_instances: [{ id: 'first-instance' }] },
    { type: 'llm', key: 'second', loaded_instances: [] as { id: string }[] },
    { type: 'embedding', key: 'embedding', loaded_instances: [{ id: 'embedding-instance' }] },
  ]
  const calls: string[] = []
  let startChat!: () => void
  let finishChat!: () => void
  const chatStarted = new Promise<void>((resolve) => { startChat = resolve })
  const chatFinished = new Promise<void>((resolve) => { finishChat = resolve })
  const storage = new Map()
  let expires = 0
  const local = new LocalModels({
    waitUntil() {},
    storage: {
      async get(key) { return storage.get(key) },
      async put(key, value) { storage.set(key, value) },
      async delete(key) { return storage.delete(key) },
      async setAlarm(time) { expires = time },
    },
  }, { CF_ACCESS_CLIENT_ID: 'test', CF_ACCESS_CLIENT_SECRET: 'test' }, async (input, init) => {
    const path = new URL(String(input)).pathname
    if (path === '/api/v1/models') return Response.json({ models })
    const body = JSON.parse(String(init?.body))
    if (path === '/v1/chat/completions') {
      calls.push('chat:' + body.model)
      startChat()
      await chatFinished
      return Response.json({ choices: [{ message: { content: 'OK' } }] })
    }
    if (path === '/api/v1/models/unload') {
      calls.push('unload:' + body.instance_id)
      const model = models.find((item) => item.loaded_instances.some((instance) => instance.id === body.instance_id))
      if (model) model.loaded_instances = []
      return Response.json({ status: 'unloaded' })
    }
    expect(path).toBe('/api/v1/chat')
    calls.push('warmup:' + body.model)
    models[1].loaded_instances = [{ id: 'second-instance' }]
    return new Response('data: {"type":"model_load.progress","progress":0.5}\n\ndata: {"type":"chat.end"}\n\n')
  })
  const send = (path: string, key: string) => local.fetch(new Request('https://test' + path, {
    method: 'POST', body: JSON.stringify({ key }),
  }))
  const catalog = await (await local.fetch(new Request('https://test/models'))).json()
  expect(catalog).toEqual({ ready: true, models: [
    { key: 'first', name: 'first', loaded: true },
    { key: 'second', name: 'second', loaded: false },
  ] })

  const chat = send('/chat', 'first')
  await chatStarted
  const switchModel = await send('/load', 'second')
  expect(calls).toEqual(['chat:first-instance'])
  finishChat()
  expect((await chat).ok).toBe(true)
  expect(await switchModel.text()).toContain('{"progress":0.5}\n{"loaded":true}')
  expect(calls).toEqual(['chat:first-instance', 'unload:first-instance', 'warmup:second'])
  expect(expires).toBeGreaterThan(Date.now())
  await local.alarm()
  expect(models[1].loaded_instances).toEqual([{ id: 'second-instance' }])
  storage.get('idle').expires = Date.now() - 1
  await local.alarm()
  expect(calls.at(-1)).toBe('unload:second-instance')
  expect(models[2].loaded_instances).toEqual([{ id: 'embedding-instance' }])
})
