(() => {
  const STORAGE_KEY = 'meuTreinoQAcademicoBundle'
  const AUTO_SYNC_INTERVAL_MS = 5 * 60 * 1000

  async function fetchJson(path) {
    const res = await fetch(path, {
      credentials: 'include',
      headers: {
        Accept: 'application/json, text/plain, */*',
        'X-Requested-With': 'XMLHttpRequest',
      },
    })
    if (!res.ok) return null
    try {
      return await res.json()
    } catch {
      return null
    }
  }

  async function collectAndSave() {
    const student = await fetchJson('/webapp/api/autenticacao/usuario-autenticado')
    if (!student || (!student.matricula && !student.login && !student.nomePessoa)) {
      return { ok: false, error: 'Faça login no Q-Acadêmico primeiro.' }
    }

    const nowIso = new Date().toISOString()
    const [diarios, horarios, timeline, periodos] = await Promise.all([
      fetchJson(`/webapp/api/dashboard/aluno/diarios?ativosNaData=${encodeURIComponent(nowIso)}&opcao=1`),
      fetchJson('/webapp/api/dashboard/comum/horarios'),
      fetchJson('/webapp/api/timeline/mensagens?mensagensPorPagina=10&pagina=0'),
      fetchJson('/webapp/api/diarios/aluno/periodos'),
    ])

    let boletim = null
    let schedule = null
    const period = Array.isArray(periodos) && periodos.length > 0 ? periodos[0] : null
    if (period && typeof period.anoLetivo === 'number' && typeof period.periodoLetivo === 'number') {
      ;[boletim, schedule] = await Promise.all([
        fetchJson(`/webapp/api/boletim/disciplinas?anoLetivo=${period.anoLetivo}&periodoLetivo=${period.periodoLetivo}`),
        fetchJson(`/webapp/api/horario-individual/obter-horario?anoLet=${period.anoLetivo}&periodoLet=${period.periodoLetivo}`),
      ])
    }

    const bundle = {
      syncedAt: nowIso,
      student,
      periodos,
      diarios,
      horarios,
      schedule,
      timeline,
      boletim,
    }

    await chrome.storage.local.set({ [STORAGE_KEY]: bundle })
    let cloudUploaded = false
    try {
      const uploadRes = await chrome.runtime.sendMessage({ type: 'QACADEMICO_UPLOAD_CLOUD', payload: bundle })
      cloudUploaded = Boolean(uploadRes && uploadRes.uploaded)
    } catch {
      cloudUploaded = false
    }
    return {
      ok: true,
      cloudUploaded,
      syncedAt: nowIso,
      disciplinesCount: Array.isArray(diarios) ? diarios.length : 0,
      studentName: student.nomePessoa || student.matricula || '',
    }
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg && msg.type === 'QACADEMICO_COLLECT_NOW') {
      collectAndSave()
        .then(sendResponse)
        .catch((err) => sendResponse({ ok: false, error: String(err && err.message ? err.message : err) }))
      return true
    }
    return false
  })

  // Sincronização automática discreta ao abrir o dashboard (máx 1x a cada 5 min)
  chrome.storage.local.get(STORAGE_KEY).then((res) => {
    const prev = res?.[STORAGE_KEY]
    const prevMs = prev?.syncedAt ? Date.parse(prev.syncedAt) : 0
    if (!Number.isFinite(prevMs) || Date.now() - prevMs > AUTO_SYNC_INTERVAL_MS) {
      void collectAndSave()
    }
  })
})()
