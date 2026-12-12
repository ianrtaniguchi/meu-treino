import type { ReactNode } from 'react'
import { StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import { space, type, useTheme } from '../theme'

export function PromptTitle({ title, rightSlot, size = 'large' }: {
  title: string
  rightSlot?: ReactNode
  size?: 'large' | 'compact'
}) {
  const c = useTheme()
  const { width } = useWindowDimensions()
  const fontSize = size === 'compact' ? type.title.compact
    : Math.min(type.title.max, Math.max(type.title.min, width * type.title.ratio))
  return <View style={[styles.header, {
    borderColor: c.glassHeaderBorder, paddingVertical: size === 'compact' ? space[1] : space[3],
  }]}>
    <Text accessibilityRole="header" allowFontScaling style={{
      flex: 1, color: c.text, fontFamily: type.serif, fontSize,
      lineHeight: fontSize * type.title.lineHeight, letterSpacing: fontSize * type.title.tracking,
    }}>{title}</Text>
    {rightSlot}
  </View>
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: space[2], borderBottomWidth: 1 },
})
