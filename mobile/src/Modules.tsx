import { router, Stack } from 'expo-router'
import { useState, useSyncExternalStore } from 'react'
import { Alert, Linking } from 'react-native'
import { collection, getDocs, limit, orderBy, query } from 'firebase/firestore'
import { OWNER_UID } from '../../src/assistantConfig'
import { Action, Card, Label, Page } from './ui'
import { deviceValue, getRevision, subscribeStore } from './store'
import { firestore, useAccount } from './firebase'
import { Expenses } from './Expenses'
import { Body } from './Body'
import { Nutrition } from './Nutrition'
import { Workout } from './Workout'
import { Unlock } from './security'
import { mergeBackup, saveSnapshot, snapshots } from './backup'

const links = {
  treino: 'Treino', dieta: 'Dieta', corpo: 'Corpo', gastos: 'Gastos', faculdade: 'Faculdade',
  noticias: 'Notícias', onibus: 'Ônibus', snapshots: 'Snapshots',
}

export type ModuleName = keyof typeof links

export function Modules({ area }: { area: string }) {
  const { user } = useAccount()
  const options: ModuleName[] = area === 'fitness' ? ['treino', 'dieta', 'corpo'] : area === 'transport' ? ['onibus'] :
    ['treino', 'dieta', 'corpo', ...(user?.uid === OWNER_UID ? ['gastos', 'faculdade', 'noticias'] as const : []), 'onibus']
  return <Page title={area === 'home' ? 'Hoje' : area === 'fitness' ? 'Treino' : 'Ônibus'}>
    {area === 'home' && <Label muted>Olá{user?.displayName ? ', ' + user.displayName.split(' ')[0] : ''}.</Label>}
    {options.map(name => <Action key={name} label={links[name]} onPress={() => router.push({ pathname: '/module/[name]', params: { name } })} />)}
  </Page>
}

export function ModuleScreen({ name }: { name: string }) {
  const { ready, user } = useAccount()
  useSyncExternalStore(subscribeStore, getRevision)
  const [unlocked, setUnlocked] = useState(false)
  const [news, setNews] = useState<{ id: string; title: string; url: string }[]>([])
  const [newsState, setNewsState] = useState('')
  if (!(name in links)) return <Page title="Meu Treino"><Label>Seção indisponível.</Label></Page>
  const moduleName = name as ModuleName
  const title = links[moduleName]
  const ownerOnly = name === 'faculdade' || name === 'noticias' || name === 'gastos'
  if (ownerOnly && (!ready || user?.uid !== OWNER_UID)) return <Page title={title}>
    <Label muted>{ready ? 'Esta área é reservada à conta proprietária.' : 'Verificando acesso…'}</Label>
  </Page>
  if (name === 'gastos' && !unlocked) return deviceValue('lockEnabled', false)
    ? <Unlock title="Gastos" onUnlock={() => setUnlocked(true)} />
    : <Page title={title}><Label>Ative a proteção do app em Configurações para abrir Gastos.</Label></Page>

  if (name === 'treino') return <>
    <Stack.Screen options={{ title }} />
    <Workout />
  </>

  if (name === 'gastos') return <>
    <Stack.Screen options={{ title }} />
    <Expenses />
  </>
  if (name === 'dieta' || name === 'corpo') return <>
    <Stack.Screen options={{ title }} />
    {name === 'dieta' ? <Nutrition /> : <Body />}
  </>

  async function refreshNews() {
    setNewsState('Carregando…')
    try {
      const result = await getDocs(query(collection(firestore, 'ifesNoticias'), orderBy('publishedAt', 'desc'), limit(50)))
      setNews(result.docs.map(doc => ({ id: doc.id, title: String(doc.data().title ?? ''), url: String(doc.data().url ?? '') })))
      setNewsState(result.empty ? 'Nenhuma notícia disponível.' : '')
    } catch {
      setNewsState('Não foi possível atualizar as notícias.')
    }
  }

  return <Page title={title}>
    <Stack.Screen options={{ title }} />
    {name === 'faculdade' && <Label muted>Sincronização do cache disponível pela conta. A interface de Faculdade ainda está em implementação.</Label>}
    {name === 'onibus' && <Label muted>Mapa, linhas e horários aguardam a integração nativa com o Worker.</Label>}
    {name === 'noticias' && <>
      <Action label="Atualizar notícias" onPress={() => void refreshNews()} />
      {newsState ? <Label muted>{newsState}</Label> : null}
      {news.map(item => <Action key={item.id} label={item.title} onPress={() => {
        if (/^https:\/\//i.test(item.url)) void Linking.openURL(item.url)
      }} />)}
    </>}
    {name === 'snapshots' && <>
      <Action label="Criar snapshot" onPress={() => saveSnapshot()} />
      {snapshots().map(item => <Card key={item.id}>
        <Label>{item.label} · {new Date(item.backup.exportedAt).toLocaleString('pt-BR')}</Label>
        <Action label="Restaurar snapshot" onPress={() => Alert.alert('Restaurar snapshot?', undefined, [
          { text: 'Cancelar', style: 'cancel' }, { text: 'Restaurar', style: 'destructive', onPress: () => mergeBackup(item.backup, true) },
        ])} />
      </Card>)}
    </>}
  </Page>
}
