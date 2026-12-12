import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AppState, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import * as LocalAuthentication from 'expo-local-authentication'
import * as SecureStore from 'expo-secure-store'
import * as Crypto from 'expo-crypto'
import { deviceValue, setDeviceValue } from './store'
import { Action, Field, Label, useTheme } from './ui'

const PIN_KEY = 'screen-pin'

async function hash(pin: string, salt: string) {
  return Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, salt + ':' + pin)
}

export async function setPin(pin: string) {
  if (!/^\d{6,12}$/.test(pin)) throw new Error('Use um PIN de 6 a 12 dígitos.')
  const salt = Crypto.randomUUID()
  const digest = await hash(pin, salt)
  await SecureStore.setItemAsync(PIN_KEY, salt + ':' + digest)
  setDeviceValue('lockEnabled', true)
}

export function Unlock({ onUnlock, onCancel, title = 'Meu Treino' }: { onUnlock: () => void; onCancel?: () => void; title?: string }) {
  const [pin, setInput] = useState('')
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const c = useTheme()
  async function biometric() {
    if (busy) return
    setBusy(true)
    try {
      const result = await LocalAuthentication.authenticateAsync({ promptMessage: 'Desbloquear ' + title, disableDeviceFallback: true })
      if (result.success) onUnlock()
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  async function validate() {
    if (busy) return
    setBusy(true)
    try {
      const [salt, expected] = (await SecureStore.getItemAsync(PIN_KEY) ?? '').split(':')
      if (salt && expected && await hash(pin, salt) === expected) return onUnlock()
      setFailed(true)
      setAttempt(attempt + 1)
      setInput('')
      await new Promise(resolve => setTimeout(resolve, Math.min(8000, 500 * Math.pow(2, attempt))))
    } finally {
      setBusy(false)
    }
  }
  return <View style={{ flex: 1, padding: 24, justifyContent: 'center', backgroundColor: c.bg, gap: 14 }}>
    <Label size={32}>{title}</Label>
    <Label muted>Desbloqueie para continuar.</Label>
    <Action label="Usar Face ID" onPress={() => void biometric()} disabled={busy} />
    <Field value={pin} onChangeText={setInput} placeholder="PIN do app" secureTextEntry keyboardType="number-pad" maxLength={12} />
    <Action primary label="Desbloquear com PIN" onPress={() => void validate()} disabled={!pin || busy} />
    {failed && <Label>Verifique o PIN ou use o Face ID.</Label>}
    {onCancel && <Action label="Cancelar" onPress={onCancel} />}
  </View>
}

export function SecurityGate({ children }: { children: ReactNode }) {
  const [locked, setLocked] = useState(() => deviceValue('lockEnabled', false))
  const backgroundAt = useRef<number | null>(null)
  useEffect(() => {
    const subscription = AppState.addEventListener('change', next => {
      if (next === 'background') backgroundAt.current = Date.now()
      if (next === 'active' && backgroundAt.current !== null) {
        const timeout = deviceValue('lockTimeout', 0)
        if (deviceValue('lockEnabled', false) && Date.now() - backgroundAt.current >= timeout * 60_000) setLocked(true)
        backgroundAt.current = null
      }
    })
    return () => subscription.remove()
  }, [])
  if (locked) return <SafeAreaView style={{ flex: 1 }}><Unlock onUnlock={() => setLocked(false)} /></SafeAreaView>
  return children
}
