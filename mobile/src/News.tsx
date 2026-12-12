import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { Linking } from 'react-native'
import { collection, getDocs, limit, onSnapshot, orderBy, query } from 'firebase/firestore'
import type { IfesNoticia } from '../../src/lib/notifications'
import { firestore } from './firebase'
import { getRevision, getRows, setSetting, subscribeStore } from './store'
import { workerRequest } from './nativeWorker'
import { Action, Card, Label, Page } from './ui'

export function useNews(enabled: boolean) {
  const [items, setItems] = useState<IfesNoticia[]>([])
  const [readState, setReadState] = useState('Carregando notícias…')
  const request = useMemo(() => query(collection(firestore, 'ifesNoticias'), orderBy('publishedAt', 'desc'), limit(50)), [])
  useEffect(() => {
    if (!enabled) { setItems([]); return }
    return onSnapshot(request, result => {
    setItems(result.docs.map(doc => ({ ...doc.data(), id: doc.id }) as IfesNoticia))
    setReadState(result.empty ? 'Nenhuma notícia disponível.' : '')
      }, () => setReadState('O feed do IFES está indisponível.'))
  }, [enabled, request])
  async function refresh() {
    setReadState('Atualizando notícias…')
    try {
      const result = await getDocs(request)
      setItems(result.docs.map(doc => ({ ...doc.data(), id: doc.id }) as IfesNoticia))
      setReadState(result.empty ? 'Nenhuma notícia disponível.' : '')
    } catch { setReadState('Não foi possível atualizar as notícias.') }
  }
  return { items: enabled ? items : [], readState, refresh }
}

export function News() {
  useSyncExternalStore(subscribeStore, getRevision)
  const { items, readState, refresh } = useNews(true)
  const [collector, setCollector] = useState('')
  const setting = getRows<{ key: string; value: string[] }>('settings').find(row => row.key === 'ifesReadIds')
  const ids = new Set(Array.isArray(setting?.value) ? setting.value : [])
  const mark = (list: string[]) => setSetting('ifesReadIds', [...new Set([...ids, ...list])])
  return <Page title="Notícias do IFES">
    <Label muted>Campus Vitória · {items.filter(item => !ids.has(item.id)).length} não lidas</Label>
    <Action label="Atualizar feed" onPress={() => void refresh()} />
    <Action label="Marcar todas como lidas" disabled={!items.some(item => !ids.has(item.id))} onPress={() => void mark(items.map(item => item.id))} />
    <Action label="Verificar coletor" onPress={() => void workerRequest<Record<string, unknown>>('/ifes/status').then(result => {
      setCollector(JSON.stringify(result, null, 2))
    }).catch(() => setCollector('Serviço de diagnóstico indisponível.'))} />
    {collector && <Label muted>{collector}</Label>}
    {readState && <Label muted>{readState}</Label>}
    {items.map(item => <Card key={item.id}>
      <Label size={20}>{item.title}</Label>
      <Label muted>{new Date(item.publishedAt).toLocaleDateString('pt-BR')}{ids.has(item.id) ? '' : ' · Não lida'}</Label>
      {item.summary && <Label>{item.summary}</Label>}
      <Action label="Abrir notícia original" onPress={() => {
        if (/^https:\/\//i.test(item.url)) void mark([item.id]).then(() => Linking.openURL(item.url))
      }} />
      {!ids.has(item.id) && <Action label="Marcar como lida" onPress={() => void mark([item.id])} />}
    </Card>)}
  </Page>
}
