import { useRef, useState } from 'react'
import { Alert, View } from 'react-native'
import { OWNER_UID } from '../../src/assistantConfig'
import { useAccount } from '../src/firebase'
import { workerRequest } from '../src/nativeWorker'
import { uid } from '../src/store'
import { Action, Card, Field, Label, Page } from '../src/ui'

type SocialAccount = { id: string; platform: string; label: string }
const names: Record<string, string> = { twitter: 'X', bluesky: 'Bluesky', threads: 'Threads', linkedin: 'LinkedIn', facebook: 'Facebook', telegram: 'Telegram' }

export default function Publishing() {
  const { user } = useAccount()
  const [accounts, setAccounts] = useState<SocialAccount[] | null>(null)
  const [accountId, setAccountId] = useState('')
  const [content, setContent] = useState('')
  const [scheduled, setScheduled] = useState(false)
  const [when, setWhen] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState('')
  const pending = useRef<{ payload: string; requestId: string } | null>(null)
  const account = accounts?.find(value => value.id === accountId)
  if (user?.uid !== OWNER_UID) return <Page title="Publicações"><Label>Área reservada à conta proprietária.</Label></Page>

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setResult('')
    try { await action() }
    catch (error) { setResult(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(false) }
  }
  function submit() {
    if (!account || !content.trim() || busy) return
    const date = scheduled && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(when)
      ? new Date(when.replace(' ', 'T')) : null
    if (scheduled && (!date || !Number.isFinite(date.getTime()) || date.getTime() < Date.now() + 120_000)) {
      setResult('Escolha uma data e hora pelo menos 2 minutos no futuro.')
      return
    }
    const body = { accountId, content: content.trim(), scheduledFor: date?.toISOString() }
    const send = () => void run(async () => {
      const payload = JSON.stringify(body)
      if (pending.current?.payload !== payload) pending.current = { payload, requestId: uid() }
      const { post } = await workerRequest<{ post: { id: string; status: string } }>('/zernio/posts', {
        ...body, requestId: pending.current.requestId,
      })
      setResult((post.status === 'draft' ? 'Rascunho salvo.' : 'Publicação agendada.') + ' ID ' + post.id)
      pending.current = null
      setContent('')
      setWhen('')
    })
    if (!date) return send()
    Alert.alert('Agendar publicação?', account.label + ' · ' + date.toLocaleString('pt-BR'), [
      { text: 'Cancelar', style: 'cancel' }, { text: 'Agendar', onPress: send },
    ])
  }

  return <Page title="Publicações">
    <Card>
      <Action label="Carregar contas Zernio" disabled={busy} onPress={() => void run(async () => {
        const data = await workerRequest<{ accounts: SocialAccount[] }>('/zernio/accounts')
        setAccounts(data.accounts)
        if (!data.accounts.some(item => item.id === accountId)) setAccountId('')
      })} />
      {accounts?.length === 0 && <Label muted>Nenhuma conta ativa para posts de texto na Zernio.</Label>}
      {accounts?.map(item => <Action key={item.id} label={(names[item.platform] ?? item.platform) + ' · ' + item.label}
        primary={accountId === item.id} onPress={() => setAccountId(item.id)} />)}
    </Card>
    {account && <Card>
      <Field multiline accessibilityLabel="Texto do post" placeholder="Texto do post" maxLength={25_000} value={content} onChangeText={setContent} />
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <Action label="Rascunho" primary={!scheduled} onPress={() => setScheduled(false)} />
        <Action label="Agendamento" primary={scheduled} onPress={() => setScheduled(true)} />
      </View>
      {scheduled && <Field accessibilityLabel="Data e hora local" placeholder="AAAA-MM-DD HH:MM" value={when} onChangeText={setWhen} />}
      <Action primary label={scheduled ? 'Revisar agendamento' : 'Salvar rascunho'} disabled={busy || !content.trim()} onPress={submit} />
    </Card>}
    {result ? <Label>{result}</Label> : null}
  </Page>
}
