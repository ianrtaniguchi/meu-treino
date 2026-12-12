import { router, Stack } from 'expo-router'
import { useState, useSyncExternalStore } from 'react'
import { Alert, Linking, View } from 'react-native'
import { collection, getDocs, limit, orderBy, query } from 'firebase/firestore'
import { OWNER_UID } from '../../src/assistantConfig'
import { dayTotals, today } from '../../src/data/stats'
import type { BodyEntry, Expense, Meal, Session } from '../../src/data/types'
import { Action, Card, Field, Label, Page, useTheme } from './ui'
import { deviceValue, getRevision, getRows, putRow, subscribeStore, uid } from './store'
import { firestore, useAccount } from './firebase'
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
  const [weight, setWeight] = useState('')
  const [news, setNews] = useState<{ id: string; title: string; url: string }[]>([])
  const [newsState, setNewsState] = useState('')
  const c = useTheme()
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
    {name === 'treino' && (() => {
      const sessions = getRows<Session>('sessions')
      const trained = new Set(sessions.map(item => item.date))
      const dates = Array.from({ length: 84 }, (_, index) => {
        const date = new Date()
        date.setDate(date.getDate() - 83 + index)
        return today(date)
      })
      return <>
        <Card><Label>Últimas 12 semanas</Label>
          <View accessibilityLabel={trained.size + ' dias com treinos registrados'} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
            {dates.map(date => <View key={date} style={{ width: 13, height: 13, borderRadius: 3, backgroundColor: trained.has(date) ? c.accent : c.border }} />)}
          </View>
        </Card>
        <Label size={20}>Sessões recentes</Label>
        {sessions.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 10).map(item =>
          <Card key={item.id}><Label>{item.date}</Label><Label muted>{item.entries.length} exercícios</Label></Card>)}
      </>
    })()}
    {name === 'dieta' && (() => {
      const meals = getRows<Meal>('meals').filter(item => item.date === today())
      const totals = dayTotals(meals)
      return <>
        <Card><Label>{Math.round(totals.kcal)} kcal hoje</Label><Label muted>Proteína {Math.round(totals.p)} g · Carboidrato {Math.round(totals.c)} g · Gordura {Math.round(totals.g)} g</Label></Card>
        {meals.flatMap(meal => meal.items.map((item, index) => <Card key={meal.id + index}><Label>{item.name}</Label><Label muted>{item.qty} · {item.kcal} kcal</Label></Card>))}
      </>
    })()}
    {name === 'corpo' && <>
      <Card><Field accessibilityLabel="Peso em quilos" placeholder="Peso (kg)" value={weight} onChangeText={setWeight} keyboardType="decimal-pad" />
        <Action label="Registrar peso" disabled={!(Number(weight.replace(',', '.')) > 0)} onPress={() => {
          const date = today()
          const previous = getRows<BodyEntry>('body').find(entry => entry.date === date)
          putRow('body', { ...previous, id: previous?.id ?? uid(), date, weight: Number(weight.replace(',', '.')), measures: previous?.measures ?? {} })
          setWeight('')
        }} />
      </Card>
      {getRows<BodyEntry>('body').sort((a, b) => b.date.localeCompare(a.date)).map(entry =>
        <Card key={entry.id}><Label>{entry.date}</Label><Label muted>{entry.weight ?? '—'} kg</Label></Card>)}
    </>}
    {name === 'gastos' && getRows<Expense>('expenses').sort((a,b) => b.date.localeCompare(a.date)).map(entry =>
      <Card key={entry.id}><Label>{entry.category}</Label><Label muted>{entry.date} · {(entry.amountCents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</Label></Card>)}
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
        <Action label="Mesclar snapshot" onPress={() => Alert.alert('Mesclar snapshot?', undefined, [
          { text: 'Cancelar', style: 'cancel' }, { text: 'Mesclar', onPress: () => mergeBackup(item.backup) },
        ])} />
      </Card>)}
    </>}
  </Page>
}
