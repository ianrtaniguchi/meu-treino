import { useRef, useState, type FormEvent } from 'react'
import { ASSISTANT_WORKER_URL } from '../assistantConfig'
import { getFirebaseAuth } from '../data/sync'
import { useUi } from './ui'

interface Account {
  id: string
  platform: string
  label: string
}

const PLATFORM_NAMES: Record<string, string> = {
  twitter: 'X', bluesky: 'Bluesky', threads: 'Threads', linkedin: 'LinkedIn',
  facebook: 'Facebook', telegram: 'Telegram',
}

async function requestZernio<T>(uid: string, path: 'accounts' | 'posts', body?: object): Promise<T> {
  const user = getFirebaseAuth().currentUser
  if (user?.uid !== uid) throw new Error('Entre novamente para acessar a Zernio.')
  const response = await fetch(`${ASSISTANT_WORKER_URL.replace(/\/+$/, '')}/zernio/${path}`, {
    method: body ? 'POST' : 'GET',
    cache: 'no-store',
    headers: {
      Authorization: `Bearer ${await user.getIdToken()}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const result = await response.json().catch(() => null)
  if (!response.ok || !result) {
    throw new Error(typeof result?.error === 'string' ? result.error : 'Falha ao comunicar com a Zernio.')
  }
  return result as T
}

export function ZernioPublishing({ uid }: { uid: string }) {
  const { confirm } = useUi()
  const [accounts, setAccounts] = useState<Account[] | null>(null)
  const [accountId, setAccountId] = useState('')
  const [content, setContent] = useState('')
  const [mode, setMode] = useState<'draft' | 'schedule'>('draft')
  const [localTime, setLocalTime] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const pending = useRef<{ payload: string; requestId: string }>()
  const account = accounts?.find(item => item.id === accountId)
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone

  async function loadAccounts() {
    setBusy(true)
    setError('')
    try {
      const result = await requestZernio<{ accounts: Account[] }>(uid, 'accounts')
      setAccounts(result.accounts)
      setAccountId(previous => result.accounts.some(item => item.id === previous) ? previous : '')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Falha ao consultar as contas.')
    } finally {
      setBusy(false)
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !account || !content.trim()) return
    setError('')
    setMessage('')

    const scheduled = mode === 'schedule' ? new Date(localTime) : undefined
    if (scheduled && !(scheduled.getTime() >= Date.now() + 120_000)) {
      setError('Escolha um horário pelo menos 2 minutos no futuro.')
      return
    }
    const body = { accountId, content: content.trim(), scheduledFor: scheduled?.toISOString() }
    setBusy(true)
    try {
      if (scheduled) {
        const date = scheduled.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })
        if (!await confirm(`Agendar publicação em ${account.label} (${PLATFORM_NAMES[account.platform]}) para ${date} (${timezone})?`, 'Agendar')) return
      }
      const payload = JSON.stringify(body)
      if (pending.current?.payload !== payload) pending.current = { payload, requestId: crypto.randomUUID() }
      const { post } = await requestZernio<{ post: { id: string; status: string } }>(uid, 'posts', {
        ...body, requestId: pending.current.requestId,
      })
      const status = post.status === 'draft' ? 'Rascunho salvo' : post.status === 'scheduled' ? 'Publicação agendada' : `Status na Zernio: ${post.status}`
      setMessage(`${status}. ID ${post.id}`)
      setContent('')
      setLocalTime('')
      pending.current = undefined
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Falha ao enviar o post.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <h2>publicações · Zernio</h2>
      <div className="card stack" aria-busy={busy}>
        <button type="button" disabled={busy} onClick={() => void loadAccounts()}>
          {accounts === null ? 'carregar contas conectadas' : 'atualizar contas'}
        </button>
        {accounts?.length === 0 && <p className="muted small">Conecte uma conta compatível com posts de texto no painel da Zernio.</p>}
        {accounts && accounts.length > 0 && (
          <form onSubmit={submit}>
            <fieldset className="stack" disabled={busy} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
              <label className="f">
                Conta de publicação
                <select value={accountId} onChange={event => setAccountId(event.target.value)} required>
                  <option value="">Selecione uma conta</option>
                  {accounts.map(item => (
                    <option key={item.id} value={item.id}>{PLATFORM_NAMES[item.platform]} · {item.label}</option>
                  ))}
                </select>
              </label>
              <label className="f">
                Texto do post
                <textarea value={content} onChange={event => setContent(event.target.value)} maxLength={25_000} required />
              </label>
              <label className="f">
                Tipo de publicação
                <select value={mode} onChange={event => setMode(event.target.value === 'schedule' ? 'schedule' : 'draft')}>
                  <option value="draft">Rascunho</option>
                  <option value="schedule">Agendamento</option>
                </select>
              </label>
              {mode === 'schedule' && (
                <label className="f">
                  Data e hora ({timezone})
                  <input type="datetime-local" value={localTime} onChange={event => setLocalTime(event.target.value)} required />
                </label>
              )}
              <button className="primary" disabled={!account || !content.trim()}>
                {mode === 'draft' ? 'salvar rascunho' : 'revisar agendamento'}
              </button>
            </fieldset>
          </form>
        )}
        {error && <div className="lock-err" role="alert">{error}</div>}
        {message && <div className="green small" role="status">{message}</div>}
      </div>
    </>
  )
}
