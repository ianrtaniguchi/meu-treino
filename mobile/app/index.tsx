import { useState, useSyncExternalStore } from 'react'
import { KeyboardAvoidingView, Pressable, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import Ionicons from '@expo/vector-icons/Ionicons'
import { selectionAsync } from 'expo-haptics'
import { Assistant } from '../src/Assistant'
import { Account } from '../src/Account'
import { Dashboard } from '../src/Dashboard'
import { ModuleScreen } from '../src/Modules'
import { useAccount } from '../src/firebase'
import { getNav, privateTab, tabLabels, type Tab } from '../src/nav'
import { useTheme } from '../src/ui'
import { deviceValue, getRevision, subscribeStore } from '../src/store'

const icons: Record<Tab, keyof typeof Ionicons.glyphMap> = {
  hoje: 'today-outline', treino: 'barbell-outline', dieta: 'nutrition-outline', corpo: 'body-outline', noticias: 'newspaper-outline',
  faculdade: 'school-outline', gastos: 'wallet-outline', onibus: 'bus-outline', config: 'settings-outline', assistente: 'sparkles-outline',
}

export default function Home() {
  const [active, setActive] = useState<Tab>(() => deviceValue<string>('startTab', 'assistant') === 'home' ? 'hoje' : 'assistente')
  const { user } = useAccount()
  useSyncExternalStore(subscribeStore, getRevision)
  const c = useTheme()
  const shortcuts = getNav(user?.uid)
  const tabs: Tab[] = [...shortcuts.slice(0, 2), 'assistente', ...shortcuts.slice(2)]
  const tab = privateTab(active, user?.uid) ? 'hoje' : active
  return <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
    <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
      <View style={{ flex: 1 }}>
        {tab === 'assistente' ? <Assistant onAccount={() => setActive('config')} />
          : tab === 'config' ? <Account /> : tab === 'hoje' ? <Dashboard openAssistant={() => setActive('assistente')} />
            : <ModuleScreen key={tab + ':' + (user?.uid ?? 'guest')} name={tab} />}
      </View>
      <View accessibilityRole="tablist" style={[styles.tabs, { backgroundColor: c.surface, borderColor: c.border }]}>
        {tabs.map(name => {
          const selected = tab === name
          return <Pressable accessibilityRole="tab" accessibilityLabel={tabLabels[name]} accessibilityState={{ selected }}
            key={name} onPress={() => { setActive(name); void selectionAsync() }}
            style={[styles.tab, selected && { backgroundColor: c.accent, flex: 2.35 }]}>
            <Ionicons name={icons[name]} size={20} color={selected ? c.ink : c.muted} />
            {selected && <Text numberOfLines={1} style={{ color: c.ink, fontWeight: '700', fontSize: 12 }}>{tabLabels[name]}</Text>}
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
