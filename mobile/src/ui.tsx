import { useState, type ReactNode } from 'react'
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions, type TextInputProps } from 'react-native'
import { PromptTitle } from './components/PromptTitle'
import { content, control, radius, space, type, useTheme } from './theme'

export { Card } from './components/Card'
export { setTheme, useTheme } from './theme'

export function Label({ children, muted, size = type.control }: { children: ReactNode; muted?: boolean; size?: number }) {
  const c = useTheme()
  return <Text allowFontScaling style={{ color: muted ? c.muted : c.text, fontFamily: type.sans, fontSize: size }}>{children}</Text>
}

export function Action({ label, onPress, primary, disabled, loading }: {
  label: string
  onPress: () => void
  primary?: boolean
  disabled?: boolean
  loading?: boolean
}) {
  const c = useTheme()
  const [focused, setFocused] = useState(false)
  const color = primary ? c.btnPrimaryText : c.text
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: disabled || loading, busy: loading }}
    disabled={disabled || loading} onPress={onPress} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
    style={({ pressed }) => [styles.action, {
      backgroundColor: primary ? c.btnPrimaryBg : pressed ? c.btnBgHover : c.btnBg,
      borderColor: primary ? c.btnPrimaryBorder : c.btnBorder,
      outlineColor: focused ? c.text : 'transparent', outlineWidth: control.focusRing,
      opacity: disabled ? 0.58 : primary && pressed ? 0.82 : 1,
    }]}>
    {loading ? <ActivityIndicator color={color} /> :
      <Text allowFontScaling style={{ color, fontFamily: type.sansSemibold, textAlign: 'center' }}>{label}</Text>}
  </Pressable>
}

export function Field({ style, onFocus, onBlur, ...props }: TextInputProps) {
  const c = useTheme()
  const [focused, setFocused] = useState(false)
  return <TextInput {...props} allowFontScaling={props.allowFontScaling ?? true}
    accessibilityLabel={props.accessibilityLabel ?? props.placeholder} placeholderTextColor={c.muted}
    onFocus={event => { setFocused(true); onFocus?.(event) }}
    onBlur={event => { setFocused(false); onBlur?.(event) }}
    style={[styles.field, {
      color: c.text, backgroundColor: c.surface, borderColor: c.border,
      outlineColor: focused ? c.text : 'transparent', outlineWidth: control.focusRing,
    }, style]} />
}

export function Page({ title, rightSlot, width = 'reading', children }: {
  title: string
  rightSlot?: ReactNode
  width?: keyof typeof content
  children: ReactNode
}) {
  const c = useTheme()
  const viewport = useWindowDimensions()
  const gutter = Math.min(space[6], Math.max(space[4], viewport.width * 0.03))
  return <ScrollView keyboardShouldPersistTaps="handled" style={{ backgroundColor: c.bg }}
    contentInsetAdjustmentBehavior="never" contentContainerStyle={{
      width: '100%', maxWidth: content[width], alignSelf: 'center',
      paddingHorizontal: gutter, paddingBottom: space[4],
    }}>
    <PromptTitle title={title} rightSlot={rightSlot} />
    <View style={{ paddingTop: space[3], gap: space[3] }}>{children}</View>
  </ScrollView>
}

const styles = StyleSheet.create({
  action: {
    minHeight: control.touchTarget, paddingHorizontal: space[3], paddingVertical: space[2],
    borderRadius: radius.md, borderWidth: 1, justifyContent: 'center',
  },
  field: {
    minHeight: control.touchTarget, borderRadius: radius.md, borderWidth: 1,
    padding: space[3], fontFamily: type.sans, fontSize: type.control,
  },
})
