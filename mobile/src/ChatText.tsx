import { Linking, Text, View } from 'react-native'
import { useTheme } from './ui'

export function ChatText({ content }: { content: string }) {
  const colors = useTheme()
  return <View style={{ gap: 6 }}>
    {content.split(/\n+/).filter(Boolean).map((source, index) => {
      const heading = /^#{1,6}\s+/.test(source)
      const line = source.replace(/^#{1,6}\s+/, '').replace(/^\s*[-*]\s+/, '• ')
      const inline = line.split(/(\[[^\]]+\]\(https?:\/\/[^)\s]+\)|\*\*[^*]+\*\*|`[^`]+`)/g)
      return <Text key={index} selectable style={{ color: colors.text, fontSize: heading ? 19 : 16, lineHeight: heading ? 24 : 23, fontWeight: heading ? '700' : '400' }}>
        {inline.map((fragment, key) => {
          const link = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/.exec(fragment)
          if (link) return <Text key={key} accessibilityRole="link" style={{ color: colors.accent, textDecorationLine: 'underline' }}
            onPress={() => void Linking.openURL(link[2]).catch(() => undefined)}>{link[1]}</Text>
          if (fragment.startsWith('**') && fragment.endsWith('**')) return <Text key={key} style={{ fontWeight: '700' }}>{fragment.slice(2, -2)}</Text>
          if (fragment.startsWith('`') && fragment.endsWith('`')) return <Text key={key} style={{ fontFamily: 'Menlo', fontSize: 14 }}>{fragment.slice(1, -1)}</Text>
          return <Text key={key}>{fragment}</Text>
        })}
      </Text>
    })}
  </View>
}
