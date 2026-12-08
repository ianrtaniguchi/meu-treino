(() => {
  const STORAGE_KEY = 'meuTreinoQAcademicoBundle'
  const AUTH_KEY = 'meuTreinoFirebaseAuth'

  function deliver(bundle) {
    if (!bundle || typeof bundle !== 'object') return
    window.postMessage(
      {
        source: 'meu-treino-qacademico-ext',
        type: 'QACADEMICO_SYNC_PAYLOAD',
        payload: bundle,
      },
      window.location.origin,
    )
  }

  window.addEventListener('message', (event) => {
    if (event.origin !== window.location.origin) return
    const msg = event.data
    if (!msg || typeof msg !== 'object') return
    if (msg.source === 'meu-treino-app' && msg.type === 'QACADEMICO_FIREBASE_AUTH' && msg.auth) {
      void chrome.storage.local.set({ [AUTH_KEY]: msg.auth })
    }
  })

  // Solicita vínculo de conta ao app caso ele já tenha carregado antes da extensão
  window.postMessage(
    { source: 'meu-treino-qacademico-ext', type: 'QACADEMICO_EXT_PING' },
    window.location.origin,
  )

  chrome.storage.local.get(STORAGE_KEY).then((res) => {
    if (res && res[STORAGE_KEY]) {
      deliver(res[STORAGE_KEY])
    }
  })

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes[STORAGE_KEY]?.newValue) return
    deliver(changes[STORAGE_KEY].newValue)
  })
})()
