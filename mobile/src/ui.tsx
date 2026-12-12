import { useSyncExternalStore, type ReactNode } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native'
import { deviceValue, getRevision, setDeviceValue, subscribeStore } from './store'

export const themes = {
  Obsidian: { bg: '#0b0d11', surface: '#171b23', border: '#363d4d', text: '#f4f1e9', muted: '#b1b5c2', accent: '#d8bb7e', ink: '#12100b', light: false },
  Editorial: { bg: '#f5f4f0', surface: '#ffffff', border: '#c9c4b8', text: '#24201b', muted: '#615b50', accent: '#735726', ink: '#ffffff', light: true },
  Quartzo: { bg: '#faf2f5', surface: '#fffbfc', border: '#d9bec9', text: '#321f28', muted: '#725461', accent: '#8e3150', ink: '#ffffff', light: true },
}

export type ThemeName = keyof typeof themes
export const setTheme = (name: ThemeName) => setDeviceValue('theme', name)
export function useTheme() {
  useSyncExternalStore(subscribeStore, getRevision)
  const name = deviceValue<ThemeName>('theme', 'Obsidian')
  return { ...themes[name], name }
}

export function Label({ children, muted, size = 16 }: { children: ReactNode; muted?: boolean; size?: number }) {
  const c = useTheme()
  return <Text style={{ color: muted ? c.muted : c.text, fontSize: size }}>{children}</Text>
}

export function Action({ label, onPress, primary, disabled }: { label: string; onPress: () => void; primary?: boolean; disabled?: boolean }) {
  const c = useTheme()
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
    style={({pressed}) => [styles.action, { backgroundColor: primary ? c.accent : c.surface, borderColor: c.border, opacity: disabled || pressed ? 0.58 : 1 }]}>
    <Text style={{ color: primary ? c.ink : c.text, fontWeight: '600', textAlign: 'center' }}>{label}</Text>
  </Pressable>
}

export function Field({ style, ...props }: TextInputProps) {
  const c = useTheme()
  return <TextInput {...props} placeholderTextColor={c.muted}
    style={[styles.field, { color: c.text, backgroundColor: c.surface, borderColor: c.border }, style]} />
}

export function Page({ title, children }: { title: string; children: ReactNode }) {
  const c = useTheme()
  return <ScrollView keyboardShouldPersistTaps="handled" style={{ backgroundColor: c.bg }}
    contentContainerStyle={styles.page} contentInsetAdjustmentBehavior="automatic">
    <Text accessibilityRole="header" style={{ color: c.text, fontSize: 36, fontWeight: '700' }}>{title}</Text>
    {children}
  </ScrollView>
}

export function Card({ children }: { children: ReactNode }) {
  const c = useTheme()
  return <View style={{ padding: 16, gap: 12, borderRadius: 18, backgroundColor: c.surface }}>{children}</View>
}

const styles = StyleSheet.create({
  page: { padding: 18, paddingBottom: 32, gap: 16, width: '100%', maxWidth: 680, alignSelf: 'center' },
  action: { minHeight: 44, paddingHorizontal: 14, paddingVertical: 11, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, justifyContent: 'center' },
  field: { minHeight: 46, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, padding: 12, fontSize: 16 },
})
