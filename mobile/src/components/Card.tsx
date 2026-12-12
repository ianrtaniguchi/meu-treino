import { useState, type ReactNode } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { control, radius, space, useTheme } from '../theme'

export function Card({ children, onPress, label, tone = 'default', density = 'default' }: {
  children: ReactNode
  onPress?: () => void
  label?: string
  tone?: 'default' | 'secondary'
  density?: 'default' | 'compact' | 'greeting'
}) {
  const c = useTheme()
  const [focused, setFocused] = useState(false)
  const style = [styles.card, {
    backgroundColor: tone === 'secondary' ? c.surface2 : c.surface,
    borderColor: c.border,
    paddingHorizontal: density === 'default' ? space[4] : space[3],
    paddingVertical: density === 'compact' ? space[2] : density === 'greeting' ? space[3] : space[4],
    gap: density === 'default' ? space[3] : space[1],
  }]
  if (onPress) return <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label}
    onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
    style={({ pressed }) => [...style, {
      minHeight: control.touchTarget,
      backgroundColor: pressed ? c.btnBgHover : c.surface,
      outlineColor: focused ? c.text : 'transparent', outlineWidth: control.focusRing,
    }]}>{children}</Pressable>
  return <View style={style}>{children}</View>
}

const styles = StyleSheet.create({
  card: { minWidth: 0, borderRadius: radius.lg, borderWidth: 1 },
})
