const STORAGE_KEY = 'meuTreinoQAcademicoBundle'
const statusText = document.getElementById('statusText')
const syncBtn = document.getElementById('syncBtn')
const feedback = document.getElementById('feedback')

async function renderStatus() {
  const res = await chrome.storage.local.get(STORAGE_KEY)
  const bundle = res?.[STORAGE_KEY]
  if (!bundle || !bundle.syncedAt) {
    statusText.textContent = 'Nenhum dado capturado ainda. Abra o Q-Acadêmico logado e clique em Sincronizar.'
    return
  }
  const nome = bundle.student?.nomePessoa || bundle.student?.matricula || 'Aluno'
  const count = Array.isArray(bundle.diarios) ? bundle.diarios.length : 0
  const when = new Date(bundle.syncedAt).toLocaleString('pt-BR')
  statusText.replaceChildren()
  const b = document.createElement('b')
  b.textContent = nome
  statusText.append(b, document.createElement('br'), `${count} disciplinas · ${when}`)
}

syncBtn.addEventListener('click', async () => {
  feedback.className = ''
  feedback.textContent = ''
  syncBtn.disabled = true
  syncBtn.textContent = 'Sincronizando...'
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
    if (!tab?.id || !tab.url || !tab.url.startsWith('https://academico.ifes.edu.br/webapp/')) {
      throw new Error('Abra a aba do Q-Acadêmico (/webapp/dashboard) primeiro.')
    }
    const resp = await chrome.tabs.sendMessage(tab.id, { type: 'QACADEMICO_COLLECT_NOW' })
    if (!resp?.ok) {
      throw new Error(resp?.error || 'Não foi possível ler os dados do portal.')
    }
    feedback.className = 'ok'
    feedback.textContent = resp.cloudUploaded
      ? `Enviado direto para a nuvem (${resp.disciplinesCount} disciplinas)!`
      : `Sincronizado (${resp.disciplinesCount} disciplinas). Abra o Meu Treino 1x para vincular sua conta na nuvem.`
    await renderStatus()
  } catch (err) {
    feedback.className = 'err'
    feedback.textContent = err instanceof Error ? err.message : String(err)
  } finally {
    syncBtn.disabled = false
    syncBtn.textContent = 'Sincronizar agora'
  }
})

void renderStatus()
