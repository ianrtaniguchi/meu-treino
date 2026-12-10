import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

const scope = 'https://example.com/meu-treino/'
const source = readFileSync(new URL('../public/push-sw.js', import.meta.url), 'utf8')

function loadPushWorker() {
  const handlers = new Map<string, (event: object) => void>()
  const showNotification = vi.fn(async (_title: string, _options: NotificationOptions) => {})
  const client = { url: scope, postMessage: vi.fn() }
  const clients = { matchAll: async () => [client] }

  runInNewContext(source, {
    URL,
    self: {
      addEventListener: (name: string, handler: (event: object) => void) => handlers.set(name, handler),
      registration: { scope, showNotification },
      clients,
    },
  })

  const push = (data: object) => new Promise<void>((resolve, reject) => {
    handlers.get('push')!({
      data: { json: () => data },
      waitUntil: (task: Promise<void>) => { void task.then(resolve, reject) },
    })
  })
  return { push, client, showNotification }
}

describe('push do Meu Treino', () => {
  const payload = {
    notification: { title: '  Lembrete  ', body: 'Revisar   a agenda às 20h.' },
    data: { route: 'assistente', newsId: 'agenda-1' },
  }

  it('mantém o texto legível nos dois avisos e usa uma silhueta própria na barra do sistema', async () => {
    const { push, client, showNotification } = loadPushWorker()
    await push(payload)

    expect(client.postMessage).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Lembrete', body: 'Revisar a agenda às 20h.', route: 'assistente',
    }))
    expect(showNotification).toHaveBeenCalledWith('Lembrete', expect.objectContaining({
      icon: scope + 'icon-192.png',
      badge: scope + 'push-badge.png',
      timestamp: expect.any(Number),
    }))
  })

  it('mantém o destino quando o navegador rejeita os recursos visuais', async () => {
    const { push, showNotification } = loadPushWorker()
    showNotification.mockRejectedValueOnce(new Error('Ícone indisponível'))
    await push(payload)

    expect(showNotification).toHaveBeenNthCalledWith(2, 'Lembrete', expect.objectContaining({
      body: 'Revisar a agenda às 20h.',
      tag: 'agenda-1',
      data: expect.objectContaining({ route: 'assistente' }),
    }))
  })
})
