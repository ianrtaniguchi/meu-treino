import type { ReactNode } from 'react'
import { Text, View } from 'react-native'
import { radius, space, type, useTheme } from '../theme'

export function EmptyState({ title, description, children }: {
  title: string
  description?: string
  children?: ReactNode
}) {
  const c = useTheme()
  return <View style={{ backgroundColor: c.surface2, borderRadius: radius.md, padding: space[3], gap: space[2] }}>
    <Text style={{ color: c.muted, fontFamily: type.sans, fontSize: type.control }}>{title}</Text>
    {description && <Text style={{ color: c.muted, fontFamily: type.sans, fontSize: type.small }}>{description}</Text>}
    {children}
  </View>
}
