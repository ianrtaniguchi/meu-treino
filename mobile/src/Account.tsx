import { useState } from 'react'
import { View } from 'react-native'
import { googleEnabled, resetPassword, resolveGuestData, signInEmail, signInGoogle, signOutAccount, syncRecords, useAccount } from './firebase'
import { Action, Card, Field, Label, Page, setTheme, useTheme } from './ui'
import { deviceValue, getRows, setDeviceValue, setSetting } from './store'
import { setPin, Unlock } from './security'
import { exportBackup, pickBackup } from './backup'
import { router } from 'expo-router'
import { getAllowedMainNavTabs, getMainNavTabsSettingKey, type MainNavTab } from '../../src/lib/navigation'
import { getNav, tabLabels } from './nav'

export function Account() {
  const { ready, user, syncing, error, guestCount } = useAccount()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [pin, setPinInput] = useState('')
  const [protect, setProtect] = useState(false)
  const [choosingNav, setChoosingNav] = useState(false)
  const [selectedTabs, setSelectedTabs] = useState<MainNavTab[]>([])
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState('')
  const c = useTheme()
  const liveTransit = getRows<{ key: string; value: boolean }>('settings').find(row => row.key === 'geocontrolLiveEnabled')?.value ?? true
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
  if (protect) return <Unlock title="Configurações de segurança" onCancel={() => setProtect(false)} onUnlock={() => {
    setDeviceValue('lockEnabled', false)
    setProtect(false)
  }} />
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
      <Label size={21}>Atalhos da navegação</Label>
      <Action label="Personalizar quatro atalhos" onPress={() => {
        setSelectedTabs(getNav(user?.uid))
        setChoosingNav(!choosingNav)
      }} />
      {choosingNav && <>
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          {getAllowedMainNavTabs(user?.uid).map(item => <Action key={item} label={tabLabels[item]}
            primary={selectedTabs.includes(item)} onPress={() => setSelectedTabs(
              selectedTabs.includes(item) ? selectedTabs.filter(existing => existing !== item)
                : selectedTabs.length < 4 ? [...selectedTabs, item] : selectedTabs,
            )} />)}
        </View>
        <Label muted>{selectedTabs.length} de 4 · O Assistente permanece ao centro.</Label>
        <Action primary label="Salvar atalhos" disabled={selectedTabs.length !== 4}
          onPress={() => { void setSetting(getMainNavTabsSettingKey(user?.uid), selectedTabs); setChoosingNav(false) }} />
      </>}
    </Card>
    <Card>
      <Label size={21}>Segurança</Label>
      {!deviceValue('lockEnabled', false) && <>
        <Field accessibilityLabel="Crie o PIN de reserva" placeholder="Crie o PIN de reserva" secureTextEntry keyboardType="number-pad" maxLength={12} value={pin} onChangeText={setPinInput} />
        <Action label="Ativar trava com Face ID e PIN" disabled={pin.length < 6 || busy}
          onPress={() => void act(() => setPin(pin), 'Trava ativada.')} />
      </>}
      {deviceValue('lockEnabled', false) && <>
        <Label muted>Proteção do aparelho ativa.</Label>
        <Label>Bloquear após {deviceValue('lockTimeout', 0)} min em segundo plano</Label>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {[0, 1, 5, 15, 60].map(minutes => <Action key={minutes} label={minutes + ' min'} primary={deviceValue('lockTimeout', 0) === minutes}
            onPress={() => setDeviceValue('lockTimeout', minutes)} />)}
        </View>
        <Action label="Desativar proteção" onPress={() => setProtect(true)} />
      </>}
    </Card>
    <Card>
      <Label size={21}>Backup</Label>
      <Action label="Exportar JSON" onPress={() => void act(exportBackup)} />
      <Action label="Importar JSON" onPress={() => void act(pickBackup)} />
      <Action label="Snapshots" onPress={() => router.push('/module/snapshots')} />
    </Card>
    <Card>
      <Label size={21}>Ônibus</Label>
      <Action label={liveTransit ? 'Previsão ao vivo ligada' : 'Previsão ao vivo desligada'}
        onPress={() => void setSetting('geocontrolLiveEnabled', !liveTransit)} />
    </Card>
    <Card>
      <Label size={21}>Treino</Label>
      {(['restSeconds', 'streakGap'] as const).map(key => {
        const active = getRows<{ key: string; value: number }>('settings').find(item => item.key === key)?.value ??
          (key === 'restSeconds' ? 90 : 2)
        const step = key === 'restSeconds' ? 15 : 1
        return <View key={key} style={{ gap: 8 }}>
          <Label>{key === 'restSeconds' ? 'Descanso entre séries · ' + active + ' s' : 'Tolerância da sequência · ' + active + ' dias'}</Label>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Action label="Diminuir" onPress={() => void setSetting(key, Math.max(key === 'restSeconds' ? 15 : 0, active - step))} />
            <Action label="Aumentar" onPress={() => void setSetting(key, Math.min(key === 'restSeconds' ? 600 : 7, active + step))} />
          </View>
        </View>
      })}
    </Card>
    {feedback ? <Label>{feedback}</Label> : null}
  </Page>
}
