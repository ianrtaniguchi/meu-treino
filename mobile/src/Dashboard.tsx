import { useState, useSyncExternalStore } from 'react'
import { router } from 'expo-router'
import { View } from 'react-native'
import { OWNER_UID } from '../../src/assistantConfig'
import { dayTotals, fmtNum, today } from '../../src/data/stats'
import { DEFAULT_GOALS } from '../../src/data/seed'
import { getNextFacultyClass, getNextFacultyDeadline, type FacultyData } from '../../src/lib/faculty'
import type { Expense, Goals, Meal, RecurringExpense, Session } from '../../src/data/types'
import { formatCents, monthKey, summarizeMonth } from '../../src/lib/expenses'
import { useAccount } from './firebase'
import { deviceValue, getRevision, getRows, getScope, setSetting, subscribeStore } from './store'
import { Unlock } from './security'
import { Action, Card, Label, Page } from './ui'

const modules = [
  ['treino', 'Treino do dia'], ['dieta', 'Dieta e macros'], ['faculdade', 'Faculdade'],
  ['onibus', 'Próximo ônibus favorito'], ['noticias', 'Notícias do IFES'], ['agenda', 'Agenda Google'], ['gastos', 'Gastos'],
] as const
type Module = typeof modules[number][0]
type Configuration = { version: number; order: string[]; enabledMap: Record<string, boolean> }

export function Dashboard({ openAssistant }: { openAssistant: () => void }) {
  useSyncExternalStore(subscribeStore, getRevision)
  const { user } = useAccount()
  const [editing, setEditing] = useState(false)
  const [summary, setSummary] = useState(false)
  const [unlocking, setUnlocking] = useState(false)
  const owner = user?.uid === OWNER_UID
  const allowed = modules.filter(([id]) => owner || id === 'treino' || id === 'dieta')
  const settings = getRows<{ key: string; value: unknown }>('settings')
  const value = <T,>(key: string) => settings.find(row => row.key === key)?.value as T | undefined
  const saved = value<Configuration>('todayModulesConfig')
  const config = { version: 2, order: [...new Set([...(saved?.order ?? []), ...modules.map(([id]) => id)])], enabledMap: saved?.enabledMap ?? {} }
  const order = config.order.flatMap(id => allowed.filter(([key]) => key === id))
  const name = value<string>('profileName') || user?.displayName
  const date = today()
  const sessions = getRows<Session>('sessions').filter(row => row.date === date)
  const macros = dayTotals(getRows<Meal>('meals').filter(row => row.date === date))
  const goals = value<Goals>('goals') ?? DEFAULT_GOALS
  const faculty = owner ? value<FacultyData>('faculdadeData') : undefined
  const next = faculty ? getNextFacultyClass(faculty.classes, faculty.courses) : null
  const due = faculty ? getNextFacultyDeadline(faculty.deadlines, faculty.courses) : null
  const favoriteLines = deviceValue<string[]>('favoriteBusLines:' + getScope(), [])
  const hour = new Date().getHours()
  const salutation = hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite'

  function open(id: Module) {
    if (id === 'agenda') openAssistant()
    else router.push({ pathname: '/module/[name]', params: { name: id } })
  }

  if (unlocking) return <Unlock title="Resumo de Gastos" onCancel={() => setUnlocking(false)} onUnlock={() => { setSummary(true); setUnlocking(false) }} />
  if (editing) return <Page title="Personalizar Hoje">
    {order.map(([id,label], index) => <Card key={id}>
      <Label>{label}</Label>
      <View style={{ gap: 8, flexDirection: 'row', flexWrap: 'wrap' }}>
        <Action label={config.enabledMap[id] === false ? 'Mostrar' : 'Ocultar'} onPress={() => void setSetting('todayModulesConfig', {
          ...config, enabledMap: { ...config.enabledMap, [id]: config.enabledMap[id] === false },
        })} />
        <Action label="Subir" disabled={index === 0} onPress={() => {
          const current = config.order.indexOf(id)
          const target = config.order.indexOf(order[index - 1][0])
          const newOrder = [...config.order]
          const moved = newOrder.splice(current, 1)[0]
          newOrder.splice(target, 0, moved)
          void setSetting('todayModulesConfig', { ...config, order: newOrder })
        }} />
      </View>
    </Card>)}
    <Action primary label="Concluir" onPress={() => setEditing(false)} />
  </Page>

  const info: Record<Module, string> = {
    treino: sessions.length ? sessions.map(item => item.name).join(' · ') : 'Nenhum treino registrado hoje.',
    dieta: fmtNum(macros.kcal) + ' / ' + goals.kcal + ' kcal · ' + fmtNum(macros.p) + ' g de proteína',
    faculdade: next ? 'Próxima aula · ' + next.course.name : due ? 'Próximo prazo · ' + due.course.name : 'Aulas, avaliações e prazos.',
    onibus: favoriteLines.length ? 'Linha favorita · ' + favoriteLines[0] : 'Nenhuma linha favorita.',
    noticias: 'IFES · Campus Vitória',
    agenda: 'Compromissos pelo Assistente.',
    gastos: summary ? formatCents(summarizeMonth(getRows<Expense>('expenses'), getRows<RecurringExpense>('recurringExpenses'), monthKey()).totalCents)
      : 'Desbloqueie para visualizar o resumo.',
  }
  return <Page title="Hoje">
    <Label size={25}>{salutation}{name ? ', ' + name.split(' ')[0] : ''}.</Label>
    <Action label="Personalizar cards" onPress={() => setEditing(true)} />
    {order.filter(([id]) => config.enabledMap[id] !== false).map(([id, label]) => <Card key={id}>
      <Label size={20}>{label}</Label>
      <Label muted>{info[id]}</Label>
      {id === 'gastos' && !summary && deviceValue('lockEnabled', false) &&
        <Action label="Desbloquear resumo" onPress={() => setUnlocking(true)} />}
      <Action label={'Abrir ' + label} onPress={() => open(id)} />
    </Card>)}
  </Page>
}
