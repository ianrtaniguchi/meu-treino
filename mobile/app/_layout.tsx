import { Stack } from 'expo-router'
import { useCallback, useEffect } from 'react'
import { AppState, Text, View } from 'react-native'
import { useAccount } from '../src/firebase'
import { autoSnapshot } from '../src/backup'
import { StatusBar } from 'expo-status-bar'
import { initialWindowMetrics, SafeAreaProvider } from 'react-native-safe-area-context'
import { type, useTheme } from '../src/theme'
import Ionicons from '@expo/vector-icons/Ionicons'
import { useFonts } from 'expo-font'
import * as SplashScreen from 'expo-splash-screen'
import { CatalogSeed } from '../src/Workout'
import { SecurityGate } from '../src/security'

void SplashScreen.preventAutoHideAsync().catch(console.error)

const fonts = {
  [type.serif]: require('../assets/fonts/Newsreader-400.ttf'),
  [type.serifMedium]: require('../assets/fonts/Newsreader-500.ttf'),
  [type.sans]: require('../assets/fonts/Inter-400.ttf'),
  [type.sansMedium]: require('../assets/fonts/Inter-500.ttf'),
  [type.sansBold]: require('../assets/fonts/Inter-700.ttf'),
  [type.sansSemibold]: require('../assets/fonts/Inter-600.ttf'),
  [type.mono]: require('../assets/fonts/JetBrainsMono-400.ttf'),
  ...Ionicons.font,
}

export default function Layout() {
  const c = useTheme()
  const [fontsLoaded, fontError] = useFonts(fonts)
  const { user, ready, syncing } = useAccount()
  useEffect(() => {
    if (!ready || syncing) return
    autoSnapshot()
    const app = AppState.addEventListener('change', next => { if (next === 'active') autoSnapshot() })
    return () => app.remove()
  }, [ready, syncing, user?.uid])
  const hideSplash = useCallback(() => { void SplashScreen.hideAsync().catch(console.error) }, [])
  if (!fontsLoaded && !fontError) return null
  if (fontError) return <View onLayout={hideSplash} style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: c.bg }}>
    <Text accessibilityRole="alert" style={{ color: c.text }}>Não foi possível carregar as fontes. Reabra o app.</Text>
  </View>
  return <SafeAreaProvider initialMetrics={initialWindowMetrics}>
    <View style={{ flex: 1 }} onLayout={hideSplash}>
      <StatusBar style={c.light ? 'dark' : 'light'} />
      <CatalogSeed />
      <SecurityGate>
        <Stack screenOptions={{
          headerStyle: { backgroundColor: c.bg }, headerTintColor: c.text, headerTitleStyle: { fontFamily: type.serif },
          contentStyle: { backgroundColor: c.bg }, headerBackButtonDisplayMode: 'minimal',
        }}>
          <Stack.Screen name="(main)" options={{ headerShown: false }} />
          <Stack.Screen name="personas" options={{ title: 'Personas', presentation: 'formSheet', sheetAllowedDetents: [0.55, 1] }} />
          <Stack.Screen name="publicacoes" options={{ title: 'Zernio', presentation: 'formSheet' }} />
        </Stack>
      </SecurityGate>
    </View>
  </SafeAreaProvider>
}
