import { Stack, useGlobalSearchParams, usePathname } from 'expo-router'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { AccessibilityInfo, KeyboardAvoidingView } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { BottomNav } from '../../src/components/BottomNav'
import { useAccount } from '../../src/firebase'
import { getNav, getStartTab, rootTab, tabLabels, type Tab } from '../../src/nav'
import { getRevision, subscribeStore } from '../../src/store'
import { useTheme } from '../../src/theme'

export const unstable_settings = { initialRouteName: 'index' }

export default function MainLayout() {
  const c = useTheme()
  const { user } = useAccount()
  useSyncExternalStore(subscribeStore, getRevision)
  const pathname = usePathname()
  const { tab } = useGlobalSearchParams<{ tab?: string }>()
  const [startTab] = useState(getStartTab)
  const [reduceMotion, setReduceMotion] = useState(true)
  useEffect(() => {
    let mounted = true
    void AccessibilityInfo.isReduceMotionEnabled().then(value => {
      if (mounted) setReduceMotion(value)
    }).catch(() => {})
    const listener = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion)
    return () => { mounted = false; listener.remove() }
  }, [])
  const moduleName = pathname.startsWith('/module/') ? pathname.slice('/module/'.length) : ''
  const active = pathname === '/' ? rootTab(tab) ?? startTab
    : Object.prototype.hasOwnProperty.call(tabLabels, moduleName) ? moduleName as Tab : undefined
  return <SafeAreaView edges={['top', 'left', 'right']} style={{ flex: 1, backgroundColor: c.bg }}>
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
      <Stack screenOptions={{
        headerShown: false, contentStyle: { backgroundColor: c.bg },
        animation: reduceMotion ? 'none' : 'default',
      }} />
      <BottomNav active={active} shortcuts={getNav(user?.uid)} />
    </KeyboardAvoidingView>
  </SafeAreaView>
}
