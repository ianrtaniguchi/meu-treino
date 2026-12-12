import { useCallback, useState, useSyncExternalStore } from 'react'
import { router, useFocusEffect } from 'expo-router'
import { Pressable, Switch, Text, View, useWindowDimensions } from 'react-native'
import { OWNER_UID } from '../../src/assistantConfig'
import { dayTotals, fmtNum, today } from '../../src/data/stats'
import { DEFAULT_GOALS } from '../../src/data/seed'
import { EMPTY_FACULTY_DATA, FACULDADE_SETTING_KEY, getLowestFacultyCourseMargin, getNextFacultyClass, getNextFacultyDeadline, type FacultyData } from '../../src/lib/faculty'
import type { Expense, Goals, Meal, RecurringExpense, Session } from '../../src/data/types'
import { formatCents, getNextRecurringDueDate, monthKey, summarizeMonth } from '../../src/lib/expenses'
import { getQAcademicoAttendanceAlerts, normalizeQAcademicoCache, QACADEMICO_CACHE_SETTING_KEY } from '../../src/lib/qacademico'
import { useAccount } from './firebase'
import { deviceValue, getRevision, getRows, getScope, setSetting, subscribeStore } from './store'
import { Unlock } from './security'
import { Action, Card, Label, Page } from './ui'
import { Icon, type IconName } from './components/Icon'
import { IconButton } from './components/IconButton'
import { EmptyState } from './components/EmptyState'
import { Sheet } from './components/Sheet'
import { getContextualGreeting } from './components/TerminalChrome'
import { useNews } from './News'
import { control, space, type, useTheme } from './theme'

const modules = [
  ['treino', 'Treino do Dia'], ['dieta', 'Dieta e Macros'], ['faculdade', 'Faculdade'],
  ['onibus', 'Próximo Ônibus Favorito'], ['noticias', 'Notícias do IFES'], ['agenda', 'Agenda Google'],
  ['push', 'Lembretes Push'], ['gastos', 'Gastos'],
] as const
type Module = typeof modules[number][0]
type Configuration = { version: number; order: string[]; enabledMap: Record<string, boolean> }

export function Dashboard({ openAssistant }: { openAssistant: () => void }) {
  useSyncExternalStore(subscribeStore, getRevision)
  const { user } = useAccount()
  const c = useTheme()
  const { width } = useWindowDimensions()
  const [editing, setEditing] = useState(false)
  const [summary, setSummary] = useState(false)
  const [unlocking, setUnlocking] = useState(false)
  const [expanded, setExpanded] = useState<Partial<Record<Module, boolean>>>({})
  useFocusEffect(useCallback(() => () => {
    setSummary(false)
    setUnlocking(false)
    setExpanded({})
  }, [user?.uid]))
  const owner = user?.uid === OWNER_UID
  const { items: news } = useNews(owner)
  const allowed = modules.filter(([id]) => owner || id === 'treino' || id === 'dieta')
  const settings = getRows<{ key: string; value: unknown }>('settings')
  const value = <T,>(key: string) => settings.find(row => row.key === key)?.value as T | undefined
  const saved = value<Configuration>('todayModulesConfig')
  const savedOrder = Array.isArray(saved?.order) ? saved.order : []
  const config: Configuration = {
    version: Math.max(2, saved?.version ?? 0),
    order: [...new Set([...savedOrder, ...modules.map(([id]) => id)])],
    enabledMap: { ...saved?.enabledMap, ...(owner && saved && (saved.version ?? 0) < 2 ? { noticias: true } : {}) },
  }
  const order = config.order.flatMap(id => allowed.filter(([key]) => key === id))
  const visible = order.filter(([id]) => config.enabledMap[id] !== false)
  const emailName = user?.email?.split('@')[0]?.trim() || ''
  const name = value<string>('profileName')?.trim() || user?.displayName?.trim() ||
    (owner || !user ? 'Ian' : emailName.charAt(0).toUpperCase() + emailName.slice(1) || 'Atleta')
  const now = new Date()
  const greeting = getContextualGreeting(now, name)
  const greetingSize = Math.min(type.greeting.max, Math.max(type.greeting.min, width * type.greeting.ratio))
  const date = today()
  const sessions = getRows<Session>('sessions').filter(row => row.date === date)
  const macros = dayTotals(getRows<Meal>('meals').filter(row => row.date === date))
  const goals = value<Goals>('goals') ?? DEFAULT_GOALS
  const faculty = owner ? value<FacultyData>(FACULDADE_SETTING_KEY) ?? EMPTY_FACULTY_DATA : EMPTY_FACULTY_DATA
  const next = getNextFacultyClass(faculty.classes, faculty.courses)
  const due = getNextFacultyDeadline(faculty.deadlines, faculty.courses)
  const margin = getLowestFacultyCourseMargin(faculty.courses, faculty.assessments)
  const q = normalizeQAcademicoCache(owner ? value(QACADEMICO_CACHE_SETTING_KEY) : undefined)
  const alerts = getQAcademicoAttendanceAlerts(q.disciplines)
  const favorite = deviceValue<string[]>('favoriteBusLines:' + getScope(), [])[0]
  const readIds = value<string[]>('ifesReadIds')
  const read = new Set(Array.isArray(readIds) ? readIds : [])
  const unread = news.filter(item => !read.has(item.id)).length
  const expenses = owner && summary ? getRows<RecurringExpense>('recurringExpenses') : []
  const month = owner && summary ? summarizeMonth(getRows<Expense>('expenses'), expenses, monthKey(now)) : null
  const nextBill = expenses.map(item => ({ item, date: getNextRecurringDueDate(item.dayOfMonth, date) }))
    .sort((a, b) => a.date.localeCompare(b.date))[0]

  function open(id: Module) {
    if (id === 'agenda' || id === 'push') openAssistant()
    else router.push({ pathname: '/module/[name]', params: { name: id } })
  }

  const facultyInfo = [
    q.todayClasses.length > 0 ? 'Aulas hoje (Q-Acadêmico): ' + q.todayClasses
      .map(item => item.disciplina + ' (' + item.horarioInicio + ' · ' + (item.sala || 's/ sala') + ')').join(' | ')
      : 'Próxima aula: ' + (next ? next.course.name + ' · ' + next.facultyClass.startTime + ' · ' + next.facultyClass.room : 'nenhuma cadastrada'),
    'Próximo prazo: ' + (due ? due.course.name + ' · ' + due.deadline.date + ' ' + due.deadline.time : 'nenhum pendente'),
    'Menor margem: ' + (margin ? margin.course.name + ' · ' + (margin.margin >= 0 ? '+' : '') + margin.margin.toFixed(1) : 'sem notas registradas'),
  ]
  const summaries: Record<Module, string> = {
    treino: sessions.length ? '✓ Treinou hoje: ' + sessions.map(item => item.name).join(', ') : 'Nenhum treino registrado hoje.',
    dieta: '',
    faculdade: alerts.length ? 'Alerta de faltas' : q.todayClasses.length
      ? q.todayClasses.length + (q.todayClasses.length === 1 ? ' aula hoje' : ' aulas hoje') : next?.course.name ?? 'Horários, prazos e notas',
    onibus: favorite ? 'Linha favorita ' + favorite : 'Nenhuma linha favorita.',
    noticias: news.length ? unread ? unread + (unread === 1 ? ' notícia não lida' : ' notícias não lidas') : 'Todas as notícias lidas'
      : 'Nenhuma notícia recente do IFES Campus Vitória.',
    agenda: 'Compromissos pelo Assistente.',
    push: 'Lembretes e notificações agendadas.',
    gastos: month ? 'Total do mês ' + formatCents(month.totalCents) : 'Valores ocultos · toque para desbloquear Gastos.',
  }

  function renderCard([id, title]: typeof modules[number]) {
    const canExpand = id === 'faculdade' || (id === 'noticias' && news.length > 0) || (id === 'gastos' && month !== null)
    const isExpanded = expanded[id] && canExpand
    const icon: IconName = id === 'agenda' || id === 'push' ? 'assistente' : id
    const requiresUnlock = id === 'gastos' && !month && deviceValue('lockEnabled', false)
    const press = () => {
      if (canExpand) setExpanded(previous => ({ ...previous, [id]: !isExpanded }))
      else if (requiresUnlock) setUnlocking(true)
      else open(id)
    }
    const description = id === 'dieta'
      ? <View style={{ flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', gap: space[1] }}>
        <Label size={type.small}>Calorias: <Text style={{ fontFamily: type.sansBold }}>{fmtNum(macros.kcal)}</Text> / {goals.kcal} kcal</Label>
        <Label size={type.small}>Prot: <Text style={{ fontFamily: type.sansBold }}>{fmtNum(macros.p)}g</Text> / {goals.p}g</Label>
      </View>
      : <Text style={{ color: id === 'treino' && sessions.length ? c.accentText : id === 'faculdade' && alerts.length ? c.redText : c.muted,
        fontFamily: type.sans, fontSize: id === 'treino' ? type.control : type.small }}>{summaries[id]}</Text>
    return <View key={id} style={{ flex: width >= 640 ? 1 : undefined, minWidth: 0 }}>
      <Card density="compact">
        <Pressable accessibilityRole="button" accessibilityState={canExpand ? { expanded: Boolean(isExpanded) } : undefined}
          onPress={press} style={({ pressed }) => ({
            minHeight: control.touchTarget, gap: space[1], opacity: pressed ? 0.72 : 1,
          })}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space[1] }}>
            <Icon name={icon} color={c.accentText} />
            <Text style={{ flex: 1, color: c.text, fontFamily: type.sansBold, fontSize: type.control }}>{title}</Text>
            <View style={{ transform: [{ rotate: isExpanded ? '90deg' : '0deg' }] }}>
              <Icon name="chevronRight" color={c.muted} />
            </View>
          </View>
          {description}
        </Pressable>
        {isExpanded && <View style={{ borderColor: c.border, borderTopWidth: 1, paddingTop: space[2], gap: space[2] }}>
          {id === 'faculdade' && <>
            {(q.todayClasses.length || next || due || margin ? facultyInfo : ['Nenhum horário, prazo ou nota disponível.'])
              .map(line => <Label key={line} muted size={type.small}>{line}</Label>)}
            {alerts.length > 0 && <Text style={{ color: c.redText, fontFamily: type.sans, fontSize: type.small }}>
              Alerta de faltas: {alerts.map(item => item.name + ' (' + (item.faltasRestante <= 0 ? 'limite' : 'restam ' + item.faltasRestante) + ')').join(' · ')}
            </Text>}
            {q.timeline[0] && <Label muted size={type.small}>Aviso recente: {q.timeline[0].assunto}</Label>}
          </>}
          {id === 'noticias' && <Label size={type.small}>{news[0]?.title}</Label>}
          {id === 'gastos' && month && <>
            <Label muted size={type.small}>Categoria mais pesada: {month.byCategory[0]
              ? month.byCategory[0].category + ' · ' + formatCents(month.byCategory[0].totalCents) : 'nenhuma no mês'}</Label>
            <Label muted size={type.small}>Próximo vencimento: {nextBill
              ? nextBill.item.name + ' · ' + nextBill.date : 'nenhum cadastrado'}</Label>
          </>}
          <Action label={'Abrir ' + title} onPress={() => open(id)} />
        </View>}
      </Card>
    </View>
  }

  const rows = width < 640 ? visible.map(item => [item])
    : Array.from({ length: Math.ceil(visible.length / 2) }, (_, index) => visible.slice(index * 2, index * 2 + 2))
  return <Page title="Hoje" width="dashboard" rightSlot={
    <IconButton icon="config" label="Personalizar cards de Hoje" onPress={() => setEditing(true)} />
  }>
    <Card tone="secondary" density="greeting">
      <Text accessibilityRole="header" allowFontScaling style={{
        color: c.text, fontFamily: type.serifMedium, fontSize: greetingSize, lineHeight: greetingSize * type.greeting.lineHeight,
      }}>{greeting.phrase}</Text>
      <Label muted size={type.small}>{greeting.meta}</Label>
    </Card>
    {rows.length ? <View style={{ gap: space[2] }}>
      {rows.map(row => <View key={row[0][0]} style={{ flexDirection: width >= 640 ? 'row' : 'column', alignItems: width >= 640 ? 'flex-start' : 'stretch', gap: space[2] }}>
        {row.map(renderCard)}
        {width >= 640 && row.length === 1 && <View style={{ flex: 1 }} />}
      </View>)}
    </View> : <EmptyState title="Nenhum card ativo no momento." description="Ative os cards que deseja ver no Hoje.">
      <Action label="Personalizar cards" onPress={() => setEditing(true)} />
    </EmptyState>}
    <Sheet visible={editing} title="Personalizar Hoje" onClose={() => setEditing(false)}>
      {order.map(([id, title], index) => <View key={id} style={{ gap: space[2] }}>
        <View style={{ minHeight: control.touchTarget, flexDirection: 'row', alignItems: 'center', gap: space[2] }}>
          <Text style={{ flex: 1, fontFamily: type.sans, color: c.text, fontSize: type.control }}>{title}</Text>
          <Switch accessibilityLabel={title} value={config.enabledMap[id] !== false}
            trackColor={{ true: c.accent, false: c.border }} onValueChange={enabled => {
              void setSetting('todayModulesConfig', { ...config, enabledMap: { ...config.enabledMap, [id]: enabled } })
            }} />
        </View>
        {index > 0 && <Action label={'Subir ' + title} onPress={() => {
          const current = config.order.indexOf(id)
          const target = config.order.indexOf(order[index - 1][0])
          const orderCopy = [...config.order]
          orderCopy.splice(current, 1)
          orderCopy.splice(target, 0, id)
          void setSetting('todayModulesConfig', { ...config, order: orderCopy })
        }} />}
      </View>)}
    </Sheet>
    <Sheet visible={unlocking} title="Resumo de Gastos" onClose={() => setUnlocking(false)}>
      {unlocking && <Unlock title="Gastos" onUnlock={() => {
        setSummary(true)
        setExpanded(previous => ({ ...previous, gastos: true }))
        setUnlocking(false)
      }} />}
    </Sheet>
  </Page>
}
