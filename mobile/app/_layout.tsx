import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { useTheme } from '../src/ui'
import { SecurityGate } from '../src/security'

export default function Layout() {
  const c = useTheme()
  return <SafeAreaProvider>
    <StatusBar style={c.light ? 'dark' : 'light'} />
    <SecurityGate>
      <Stack screenOptions={{
        headerStyle: { backgroundColor: c.bg }, headerTintColor: c.text,
        contentStyle: { backgroundColor: c.bg }, headerBackButtonDisplayMode: 'minimal',
      }}>
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="personas" options={{ title: 'Personas', presentation: 'formSheet', sheetAllowedDetents: [0.55, 1] }} />
        <Stack.Screen name="module/[name]" options={{ title: 'Meu Treino' }} />
      </Stack>
    </SecurityGate>
  </SafeAreaProvider>
}
