import { useFocusEffect } from 'expo-router'
import { useCallback, useState, useSyncExternalStore } from 'react'
import { Alert } from 'react-native'
import { OWNER_UID } from '../../src/assistantConfig'
import { Action, Card, Label, Page } from './ui'
import { deviceValue, getRevision, getScope, subscribeStore } from './store'
import { useAccount } from './firebase'
import { Transport } from './Transport'
import { Faculty } from './Faculty'
import { Expenses } from './Expenses'
import { Body } from './Body'
import { Nutrition } from './Nutrition'
import { News } from './News'
import { Workout } from './Workout'
import { Unlock } from './security'
import { mergeBackup, saveSnapshot, snapshots } from './backup'

const modules = {
  treino: { title: 'Treino', Screen: Workout }, dieta: { title: 'Dieta', Screen: Nutrition },
  corpo: { title: 'Corpo', Screen: Body }, gastos: { title: 'Gastos', Screen: Expenses },
  faculdade: { title: 'Faculdade', Screen: Faculty }, noticias: { title: 'Notícias', Screen: News },
  onibus: { title: 'Ônibus', Screen: Transport }, snapshots: { title: 'Snapshots', Screen: Snapshots },
}

export function ModuleScreen({ name }: { name: string }) {
  const { ready, user } = useAccount()
  useSyncExternalStore(subscribeStore, getRevision)
  const [unlocked, setUnlocked] = useState(false)
  useFocusEffect(useCallback(() => () => setUnlocked(false), [user?.uid]))
  if (!Object.prototype.hasOwnProperty.call(modules, name)) return <Page title="Meu Treino"><Label>Seção indisponível.</Label></Page>
  const { title, Screen } = modules[name as keyof typeof modules]
  const restricted = name === 'faculdade' || name === 'noticias' || name === 'gastos'
  if (restricted && (!ready || user?.uid !== OWNER_UID)) return <Page title={title}>
    <Label muted>{ready ? 'Esta área é reservada à conta proprietária.' : 'Verificando acesso…'}</Label>
  </Page>
  if (name === 'gastos' && !unlocked) return deviceValue('lockEnabled', false)
    ? <Unlock title="Gastos" onUnlock={() => setUnlocked(true)} />
    : <Page title={title}><Label>Ative a proteção do app em Configurações para abrir Gastos.</Label></Page>
  return <Screen />
}

function Snapshots() {
  const owner = getScope()
  return <Page title="Snapshots">
    <Action label="Criar snapshot" onPress={() => saveSnapshot()} />
    {snapshots().map(item => <Card key={item.id}>
      <Label>{item.label} · {new Date(item.backup.exportedAt).toLocaleString('pt-BR')}</Label>
      <Action label="Restaurar snapshot" onPress={() => Alert.alert('Restaurar snapshot?', undefined, [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Restaurar', style: 'destructive', onPress: () => { if (getScope() === owner) mergeBackup(item.backup, true) } },
      ])} />
    </Card>)}
  </Page>
}
