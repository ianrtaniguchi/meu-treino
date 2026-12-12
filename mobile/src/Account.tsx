import { useState } from 'react'
import { View } from 'react-native'
import { googleEnabled, resetPassword, resolveGuestData, signInEmail, signInGoogle, signOutAccount, syncRecords, useAccount } from './firebase'
import { Action, Card, Field, Label, Page, setTheme, useTheme } from './ui'
import { deviceValue, setDeviceValue, setSetting } from './store'
import { setPin } from './security'
import { exportBackup, pickBackup } from './backup'
import { router } from 'expo-router'

export function Account() {
  const { ready, user, syncing, error, guestCount } = useAccount()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [pin, setPinInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState('')
  const c = useTheme()
  async function act(work: () => Promise<unknown>, success = '') {
    if (busy) return
    setFeedback('')
    setBusy(true)
    try {
      await work()
      setFeedback(success)
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason)
      setFeedback(message.includes('auth/invalid-credential') ? 'E-mail ou senha inválidos.' : message)
    } finally {
      setBusy(false)
    }
  }
  return <Page title="Configurações">
    <Card>
      <Label size={21}>Conta e sincronização</Label>
      {!ready ? <Label muted>Carregando conta…</Label> : user ? <>
        <Label>{user.displayName || user.email || 'Conta conectada'}</Label>
        {guestCount > 0 && <>
          <Label>Há {guestCount} registros locais. Deseja mesclá-los com esta conta?</Label>
          <Action label="Mesclar e sincronizar" onPress={() => resolveGuestData(true)} />
          <Action label="Usar dados da nuvem" onPress={() => resolveGuestData(false)} />
        </>}
        <Field accessibilityLabel="Nome do perfil" value={name} onChangeText={setName} placeholder="Nome do perfil" />
        <Action label="Salvar nome" disabled={!name.trim()} onPress={() => void act(() => setSetting('profileName', name.trim()), 'Nome salvo.')} />
        <Action label={syncing ? 'Sincronizando…' : 'Sincronizar agora'} disabled={syncing || guestCount > 0} onPress={() => void syncRecords()} />
        {error && <Label muted>{error}</Label>}
        <Action label="Sair da conta" onPress={() => void act(signOutAccount)} />
      </> : <>
        {googleEnabled && <Action primary label="Entrar com Google" disabled={busy} onPress={() => void act(signInGoogle)} />}
        <Field accessibilityLabel="E-mail" value={email} onChangeText={setEmail} placeholder="E-mail" autoCapitalize="none" keyboardType="email-address" textContentType="username" />
        <Field accessibilityLabel="Senha" value={password} onChangeText={setPassword} placeholder="Senha" secureTextEntry textContentType="password" />
        <Action label="Entrar com e-mail" disabled={!email || !password || busy} onPress={() => void act(() => signInEmail(email, password))} />
        <Action label="Redefinir senha" disabled={!email || busy} onPress={() => void act(() => resetPassword(email), 'Link de redefinição solicitado.')} />
      </>}
      {feedback ? <Label>{feedback}</Label> : null}
    </Card>
    <Card>
      <Label size={21}>Aparência</Label>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {(['Obsidian', 'Editorial', 'Quartzo'] as const).map(theme => <Action key={theme} label={theme} primary={theme === c.name} onPress={() => setTheme(theme)} />)}
      </View>
      <Action label={deviceValue('startTab', 'assistant') === 'assistant' ? 'Abrir em Hoje' : 'Abrir no Assistente'}
        onPress={() => {
          setDeviceValue('startTab', deviceValue('startTab', 'assistant') === 'assistant' ? 'home' : 'assistant')
        }} />
    </Card>
    <Card>
      <Label size={21}>Segurança</Label>
      {!deviceValue('lockEnabled', false) && <>
        <Field accessibilityLabel="Crie o PIN de reserva" placeholder="Crie o PIN de reserva" secureTextEntry keyboardType="number-pad" maxLength={12} value={pin} onChangeText={setPinInput} />
        <Action label="Ativar trava com Face ID e PIN" disabled={pin.length < 6 || busy}
          onPress={() => void act(() => setPin(pin), 'Trava ativada.')} />
      </>}
      {deviceValue('lockEnabled', false) && <Label muted>Proteção do aparelho ativa.</Label>}
    </Card>
    <Card>
      <Label size={21}>Backup</Label>
      <Action label="Exportar JSON" onPress={() => void act(exportBackup)} />
      <Action label="Importar JSON" onPress={() => void act(pickBackup)} />
      <Action label="Snapshots" onPress={() => router.push('/module/snapshots')} />
    </Card>
    {feedback ? <Label>{feedback}</Label> : null}
  </Page>
}
