(() => {
  const STORAGE_KEY = 'meuTreinoQAcademicoBundle'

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
