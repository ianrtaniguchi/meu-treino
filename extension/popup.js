const STORAGE_KEY = 'meuTreinoQAcademicoBundle'
const AUTH_KEY = 'meuTreinoFirebaseAuth'

const statusText = document.getElementById('statusText')
const syncBtn = document.getElementById('syncBtn')
const feedback = document.getElementById('feedback')
const authLinked = document.getElementById('authLinked')
const authLinkedText = document.getElementById('authLinkedText')
const unlinkBtn = document.getElementById('unlinkBtn')
const loginForm = document.getElementById('loginForm')
const emailInput = document.getElementById('emailInput')
const passInput = document.getElementById('passInput')
const loginBtn = document.getElementById('loginBtn')

async function renderStatus() {
  const res = await chrome.storage.local.get([STORAGE_KEY, AUTH_KEY])
  const bundle = res?.[STORAGE_KEY]
  const auth = res?.[AUTH_KEY]

  if (auth?.uid && auth?.refreshToken) {
    authLinked.hidden = false
    loginForm.hidden = true
    authLinkedText.textContent = `Conta vinculada: ${auth.email || auth.uid}`
  } else {
    authLinked.hidden = true
    loginForm.hidden = false
  }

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

loginForm.addEventListener('submit', async (e) => {
  e.preventDefault()
  feedback.className = ''
  feedback.textContent = ''
  loginBtn.disabled = true
  loginBtn.textContent = 'Entrando...'
  try {
    const resp = await chrome.runtime.sendMessage({
      type: 'QACADEMICO_FIREBASE_SIGNIN',
      email: emailInput.value,
      password: passInput.value,
    })
    if (!resp?.ok) {
      throw new Error(resp?.error || 'Não foi possível entrar.')
    }
    passInput.value = ''
    feedback.className = 'ok'
    feedback.textContent = resp.uploaded
      ? 'Conta vinculada e dados enviados para a nuvem!'
      : 'Conta vinculada! Agora clique em Sincronizar agora no Q-Acadêmico.'
    await renderStatus()
  } catch (err) {
    feedback.className = 'err'
    feedback.textContent = err instanceof Error ? err.message : String(err)
  } finally {
    loginBtn.disabled = false
    loginBtn.textContent = 'Vincular conta'
  }
})

unlinkBtn.addEventListener('click', async () => {
  await chrome.storage.local.remove(AUTH_KEY)
  feedback.className = 'muted'
  feedback.textContent = 'Conta desvinculada.'
  await renderStatus()
})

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
      : `Sincronizado (${resp.disciplinesCount} disciplinas). Entre acima ou abra o Meu Treino 1x para enviar à nuvem.`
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
