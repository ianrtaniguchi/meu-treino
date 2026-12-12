import { useState } from 'react'
import { Pressable, StyleSheet } from 'react-native'
import { control, radius, useTheme } from '../theme'
import { Icon, type IconName } from './Icon'

export function IconButton({ icon, label, onPress, disabled, selected }: {
  icon: IconName
  label: string
  onPress: () => void
  disabled?: boolean
  selected?: boolean
}) {
  const c = useTheme()
  const [focused, setFocused] = useState(false)
  return <Pressable accessibilityRole="button" accessibilityLabel={label}
    accessibilityState={{ disabled, selected }} disabled={disabled} onPress={onPress}
    onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
    style={({ pressed }) => [styles.button, {
      backgroundColor: pressed ? c.btnBgHover : 'transparent',
      borderColor: focused ? c.text : 'transparent',
      opacity: disabled ? 0.58 : 1,
    }]}>
    <Icon name={icon} color={selected ? c.accentText : c.muted} />
  </Pressable>
}

const styles = StyleSheet.create({
  button: {
    width: control.touchTarget, minHeight: control.touchTarget, borderRadius: radius.md,
    alignItems: 'center', justifyContent: 'center', borderWidth: control.focusRing,
  },
})
