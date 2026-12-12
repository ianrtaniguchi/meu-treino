import type { ReactNode } from 'react'
import { Modal, ScrollView, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { content, space, type, useTheme } from '../theme'
import { IconButton } from './IconButton'

export function Sheet({ visible, title, onClose, children }: {
  visible: boolean
  title: string
  onClose: () => void
  children: ReactNode
}) {
  const c = useTheme()
  return <Modal visible={visible} presentationStyle="pageSheet" onRequestClose={onClose}>
    <SafeAreaView accessibilityViewIsModal style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{
        width: '100%', maxWidth: content.dialog, alignSelf: 'center', padding: space[4], gap: space[3],
      }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space[2] }}>
          <Text accessibilityRole="header" style={{ flex: 1, color: c.text, fontFamily: type.serif, fontSize: type.title.compact }}>{title}</Text>
          <IconButton icon="close" label="Fechar" onPress={onClose} />
        </View>
        {children}
      </ScrollView>
    </SafeAreaView>
  </Modal>
}
