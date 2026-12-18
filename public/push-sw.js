/* Service Worker auxiliar para Web Push (FCM HTTP v1 / iOS 16.4+ PWA) */
/* Importado pelo Service Worker principal do Workbox via importScripts('push-sw.js') */

// Configuração idêntica a src/firebaseConfig.ts para garantir consistência no Service Worker
const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyBjEDSa778wMBEEpWeiEZLQPngJu_RFuDI',
  authDomain: 'meu-treino-2007.firebaseapp.com',
  projectId: 'meu-treino-2007',
  storageBucket: 'meu-treino-2007.firebasestorage.app',
  messagingSenderId: '604959128508',
  appId: '1:604959128508:web:8232667f3eda747dc3c9b9',
}
self.__FIREBASE_CONFIG__ = FIREBASE_CONFIG

function getScopeBaseUrl() {
  return (self.registration && self.registration.scope) || self.location.origin + '/'
}

function cleanPushText(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
}

self.addEventListener('push', (event) => {
  let payload = {}
  if (event.data) {
    try {
      payload = event.data.json() || {}
    } catch {
      try {
        payload = { notification: { title: 'Notícias do Ifes', body: event.data.text() } }
      } catch {
        payload = {}
      }
    }
  }

  const notif = payload.notification || {}
  const data = payload.data || (notif && notif.data) || {}
  const title = cleanPushText(notif.title) || cleanPushText(data.title) || 'Meu Treino'
  const message = cleanPushText(notif.body) || cleanPushText(data.body)
  const body = message === title ? '' : message
  const scopeBase = getScopeBaseUrl()
  const route = data.route || 'noticias'
  const defaultTabUrl = new URL(scopeBase)
  defaultTabUrl.searchParams.set('tab', route)
  const url =
    data.url ||
    (payload.fcmOptions && payload.fcmOptions.link) ||
    defaultTabUrl.href
  const newsId = data.newsId || 'ifes-noticias'
  const categories = ['workout', 'briefing', 'faculty', 'news', 'reminder']
  const hasCategory = categories.includes(data.category)
  const category = hasCategory ? data.category : 'news'
  const receivedAt = Date.now()
  const iconUrl = new URL('icon-192.png', scopeBase).toString()
  const badgeUrl = new URL('push-badge.png', scopeBase).toString()
  const options = {
    body,
    tag: hasCategory && category !== 'news' ? `${category}:${newsId}` : newsId,
    data: {
      url, route, newsId, receivedAt, category,
      exercise: data.exercise,
      muscleGroup: data.muscleGroup,
      progress: data.progress,
      calories: data.calories,
      motivationalLine: data.motivationalLine,
    },
  }

  const work = (async () => {
    try {
      const windowClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      })
      for (const client of windowClients) {
        if (!client.url.startsWith(scopeBase)) continue
        client.postMessage({
          type: 'IFES_PUSH_RECEIVED',
          title,
          body,
          url,
          route,
          newsId,
          receivedAt,
          category,
          exercise: data.exercise,
          muscleGroup: data.muscleGroup,
          progress: data.progress,
          calories: data.calories,
          motivationalLine: data.motivationalLine,
        })
      }
    } catch {
      // ignora falha ao notificar clientes abertos
    }

    try {
      await self.registration.showNotification(title, {
        ...options,
        icon: iconUrl,
        badge: badgeUrl,
        timestamp: receivedAt,
        lang: 'pt-BR',
      })
    } catch {
      await self.registration.showNotification(title, options)
    }
  })()

  event.waitUntil(work)
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const data = (event.notification && event.notification.data) || {}
  const route = data.route || 'noticias'
  const articleUrl = data.url || ''

  const handleClick = (async () => {
    const scopeUrl = getScopeBaseUrl()
    const windowClients = await self.clients.matchAll({
      type: 'window',
      includeUncontrolled: true,
    })

    for (const client of windowClients) {
      if (client.url.startsWith(scopeUrl) && 'focus' in client) {
        try {
          await client.focus()
        } catch {
          // prossegue mesmo se focus falhar
        }
        client.postMessage({
          type: 'IFES_OPEN_TAB',
          tab: route,
          url: articleUrl,
        })
        return
      }
    }

    const targetUrl = new URL(scopeUrl)
    targetUrl.searchParams.set('tab', route)
    if (self.clients.openWindow) {
      await self.clients.openWindow(targetUrl.toString())
    }
  })()

  event.waitUntil(handleClick)
})
