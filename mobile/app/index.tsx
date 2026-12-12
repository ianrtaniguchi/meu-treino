import { useState } from 'react'
import { KeyboardAvoidingView, Pressable, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Ionicons } from '@expo/vector-icons'
import { selectionAsync } from 'expo-haptics'
import { Assistant } from '../src/Assistant'
import { Account } from '../src/Account'
import { Modules } from '../src/Modules'
import { useTheme } from '../src/ui'
import { deviceValue } from '../src/store'

const tabs = [
  ['home', 'Hoje', 'today-outline'],
  ['fitness', 'Treino', 'barbell-outline'],
  ['assistant', 'Assistente', 'sparkles-outline'],
  ['transport', 'Ônibus', 'bus-outline'],
  ['settings', 'Config', 'settings-outline'],
] as const

export default function Home() {
  const [active, setActive] = useState<string>(() => deviceValue('startTab', 'assistant'))
  const c = useTheme()
  return <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
    <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
      <View style={{ flex: 1 }}>
        {active === 'assistant' ? <Assistant onAccount={() => setActive('settings')} />
          : active === 'settings' ? <Account /> : <Modules area={active} />}
      </View>
      <View accessibilityRole="tablist" style={[styles.tabs, { backgroundColor: c.surface, borderColor: c.border }]}>
        {tabs.map(([name, label, icon]) => {
          const selected = active === name
          return <Pressable accessibilityRole="tab" accessibilityLabel={label} accessibilityState={{ selected }}
            key={name} onPress={() => { setActive(name); void selectionAsync() }}
            style={[styles.tab, selected && { backgroundColor: c.accent, flex: 2.35 }]}>
            <Ionicons name={icon} size={20} color={selected ? c.ink : c.muted} />
            {selected && <Text numberOfLines={1} style={{ color: c.ink, fontWeight: '700', fontSize: 12 }}>{label}</Text>}
          </Pressable>
        })}
      </View>
    </KeyboardAvoidingView>
  </SafeAreaView>
}

const styles = StyleSheet.create({
  tabs: { flexDirection: 'row', borderRadius: 36, borderWidth: StyleSheet.hairlineWidth, marginHorizontal: 12, marginTop: 4, padding: 4 },
  tab: { flex: 1, flexDirection: 'row', minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 32, gap: 5 },
})
