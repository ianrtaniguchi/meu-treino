import { router } from 'expo-router'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { Alert, ScrollView, View } from 'react-native'
import { impactAsync, ImpactFeedbackStyle } from 'expo-haptics'
import { addDays, exerciseHistory, fmtNum, lastPerformance, num, personalRecord, today, weeklyCounts } from '../../src/data/stats'
import type { Exercise, Routine, Session } from '../../src/data/types'
import { BUILTIN_EXERCISES, BUILTIN_FOODS } from '../../src/data/seed'
import { Action, Card, Field, Label, Page, useTheme } from './ui'
import { deviceValue, getRevision, getRows, getScope, putRow, setDeviceValue, subscribeStore, uid } from './store'
import { useAccount } from './firebase'

export function CatalogSeed() {
  const { user, ready } = useAccount()
  useEffect(() => {
    if (!ready) return
    const currentExercises = new Set(getRows<Exercise>('exercises', true).map(row => row.id))
    const currentFoods = new Set(getRows<{ id: string }>('foods', true).map(row => row.id))
    for (const exercise of BUILTIN_EXERCISES) {
      if (!currentExercises.has(exercise.id)) putRow('exercises', exercise, true)
    }
    for (const food of BUILTIN_FOODS) {
      if (!currentFoods.has(food.id)) putRow('foods', food, true)
    }
  }, [ready, user?.uid])
  return null
}

type Screen = 'Painel' | 'Histórico' | 'Exercícios' | 'Rotinas'

export function Workout() {
  useSyncExternalStore(subscribeStore, getRevision)
  const c = useTheme()
  const [screen, setScreen] = useState<Screen>('Painel')
  const [focus, setFocus] = useState<string | null>(null)
  const [routineEdit, setRoutineEdit] = useState<Routine | null>(null)
  const [exerciseEdit, setExerciseEdit] = useState<Exercise | null>(null)
  const [search, setSearch] = useState('')
  const [exerciseHistoryId, showHistory] = useState('')
  const sessions = getRows<Session>('sessions').sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt)
  const exercises = getRows<Exercise>('exercises').sort((a, b) => a.name.localeCompare(b.name))
  const routines = getRows<Routine>('routines')
  const active = sessions.find(row => !row.finishedAt)
  const focused = sessions.find(row => row.id === focus)

  function start(routine?: Routine) {
    const session: Session = {
      id: uid(), date: today(), name: routine?.name ?? 'Treino livre', routineId: routine?.id,
      notes: '', createdAt: Date.now(), entries: (routine?.exerciseIds ?? []).map(exerciseId => ({ exerciseId, sets: [] })),
    }
    putRow('sessions', session)
    setFocus(session.id)
  }
  if (focused) return <Focus session={focused} exercises={exercises} sessions={sessions} close={() => setFocus(null)} />
  if (routineEdit) return <Page title="Rotina">
    <Field accessibilityLabel="Nome da rotina" placeholder="Nome da rotina" value={routineEdit.name}
      onChangeText={name => setRoutineEdit({ ...routineEdit, name })} />
    {exercises.map(exercise => <Action key={exercise.id} label={exercise.name}
      primary={routineEdit.exerciseIds.includes(exercise.id)} onPress={() => setRoutineEdit({
        ...routineEdit, exerciseIds: routineEdit.exerciseIds.includes(exercise.id) ?
          routineEdit.exerciseIds.filter(id => id !== exercise.id) : [...routineEdit.exerciseIds, exercise.id],
      })} />)}
    <Action primary label="Salvar rotina" disabled={!routineEdit.name.trim()} onPress={() => {
      putRow('routines', { ...routineEdit, name: routineEdit.name.trim() })
      setRoutineEdit(null)
    }} />
    <Action label="Cancelar" onPress={() => setRoutineEdit(null)} />
  </Page>

  if (exerciseEdit) return <Page title="Exercício">
    <Field accessibilityLabel="Nome do exercício" placeholder="Nome" value={exerciseEdit.name}
      onChangeText={name => setExerciseEdit({ ...exerciseEdit, name })} />
    <Field accessibilityLabel="Categoria" placeholder="Categoria" value={exerciseEdit.category}
      onChangeText={category => setExerciseEdit({ ...exerciseEdit, category })} />
    <Field accessibilityLabel="Nível de progressão" placeholder="Nível" keyboardType="number-pad" value={String(exerciseEdit.level || '')}
      onChangeText={level => setExerciseEdit({ ...exerciseEdit, level: Number(level) })} />
    <Action label={exerciseEdit.measure === 'reps' ? 'Medida: repetições' : 'Medida: segundos'}
      onPress={() => setExerciseEdit({ ...exerciseEdit, measure: exerciseEdit.measure === 'reps' ? 'time' : 'reps' })} />
    <Action primary label="Salvar exercício" disabled={!exerciseEdit.name.trim() || !exerciseEdit.category.trim() || exerciseEdit.level < 1}
      onPress={() => { putRow('exercises', exerciseEdit); setExerciseEdit(null) }} />
    <Action label="Cancelar" onPress={() => setExerciseEdit(null)} />
  </Page>

  const day = today()
  const heat = Array.from({ length: 84 }, (_, index) => addDays(day, index - 83))
  const counts = new Set(sessions.filter(item => item.entries.length).map(item => item.date))
  const selected = exercises.find(item => item.id === exerciseHistoryId)
  return <Page title="Treino">
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      <Action label="Dieta" onPress={() => router.push({ pathname: '/module/[name]', params: { name: 'dieta' } })} />
      <Action label="Corpo" onPress={() => router.push({ pathname: '/module/[name]', params: { name: 'corpo' } })} />
    </View>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
      {(['Painel', 'Histórico', 'Exercícios', 'Rotinas'] as const).map(section =>
        <Action key={section} label={section} primary={screen === section} onPress={() => setScreen(section)} />)}
    </ScrollView>
    {screen === 'Painel' && <>
      <Card>
        <Label muted>Últimas 12 semanas</Label>
        <View accessibilityLabel={counts.size + ' dias com treino'} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
          {heat.map(date => <View key={date} style={{ width: 13, height: 13, borderRadius: 3, backgroundColor: counts.has(date) ? c.accent : c.border }} />)}
        </View>
      </Card>
      <Action label={active ? 'Retomar treino' : 'Começar treino livre'} primary onPress={() => active ? setFocus(active.id) : start()} />
      {routines.map(routine => <Action key={routine.id} label={'Iniciar ' + routine.name} disabled={!!active} onPress={() => start(routine)} />)}
      <Label size={20}>Sessões recentes</Label>
    </>}
    {screen === 'Histórico' && <Card>
      <Label>Treinos por semana</Label>
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
        {weeklyCounts(sessions, 8).map((value, index) => <View key={index} style={{ flex: 1, gap: 4 }} accessibilityLabel={value.count + ' treinos'}>
          <View style={{ height: Math.max(value.count * 12, 4), backgroundColor: c.accent, borderRadius: 4 }} /><Label muted size={12}>{value.count}</Label>
        </View>)}
      </View>
    </Card>}
    {(screen === 'Painel' || screen === 'Histórico') && (sessions.length ? sessions.slice(0, screen === 'Painel' ? 5 : undefined).map(session =>
      <Action key={session.id} label={session.date + ' · ' + session.name} onPress={() => setFocus(session.id)} />)
      : <Label muted>Nenhuma sessão registrada.</Label>)}
    {screen === 'Rotinas' && <>
      <Action label="Nova rotina" primary onPress={() => setRoutineEdit({ id: uid(), name: '', exerciseIds: [] })} />
      {routines.map(routine => <Card key={routine.id}>
        <Label>{routine.name}</Label><Label muted>{routine.exerciseIds.length} exercícios</Label>
        <Action label="Editar" onPress={() => setRoutineEdit(routine)} />
        <Action label="Excluir rotina" onPress={() => confirmRemoval('Excluir rotina?', () => putRow('routines', { ...routine, deleted: true }))} />
      </Card>)}
    </>}
    {screen === 'Exercícios' && <>
      <Field accessibilityLabel="Buscar exercício" placeholder="Buscar exercício" value={search} onChangeText={setSearch} />
      <Action label="Novo exercício" primary onPress={() => setExerciseEdit({ id: uid(), name: '', category: '', level: 1, measure: 'reps' })} />
      {selected && (() => {
        const history = exerciseHistory(sessions, selected.id)
        const record = personalRecord(history)
        return <Card>
          <Label>{selected.name}</Label><Label muted>{history.length} sessões{record ? ' · Recorde ' + record.value + (selected.measure === 'time' ? ' s' : ' reps') : ''}</Label>
          <Action label="Editar exercício" onPress={() => setExerciseEdit(selected)} />
          {!selected.builtin && <Action label="Excluir exercício" onPress={() => confirmRemoval('Excluir exercício?', () => {
            putRow('exercises', { ...selected, deleted: true }); showHistory('')
          })} />}
          <Action label="Fechar histórico" onPress={() => showHistory('')} />
        </Card>
      })()}
      {exercises.filter(exercise => exercise.name.toLowerCase().includes(search.trim().toLowerCase())).map(exercise =>
        <Action key={exercise.id} label={exercise.name + ' · ' + exercise.category} onPress={() => showHistory(exercise.id)} />)}
    </>}
  </Page>
}

function confirmRemoval(title: string, perform: () => void) {
  Alert.alert(title, undefined, [{ text: 'Cancelar', style: 'cancel' }, { text: 'Excluir', style: 'destructive', onPress: perform }])
}

function Focus({ session, exercises, sessions, close }: { session: Session; exercises: Exercise[]; sessions: Session[]; close: () => void }) {
  const [index, setIndex] = useState(0)
  const [picker, setPicker] = useState(false)
  const [amount, setAmount] = useState('')
  const [load, setLoad] = useState('')
  const [effort, setEffort] = useState('')
  const [now, setNow] = useState(Date.now())
  const restKey = 'restUntil:' + getScope() + ':' + session.id
  const [restUntil, setRestUntil] = useState(() => deviceValue(restKey, 0))
  const entry = session.entries[index]
  const exercise = exercises.find(item => item.id === entry?.exerciseId)
  const last = exercise ? lastPerformance(sessions, exercise.id, session.id) : null
  const rest = Math.max(0, Math.ceil((restUntil - now) / 1000))
  const update = (patch: Partial<Session>) => putRow('sessions', { ...session, ...patch })
  useEffect(() => {
    if (!restUntil) return
    const timer = setInterval(() => setNow(Date.now()), 300)
    return () => clearInterval(timer)
  }, [restUntil])
  useEffect(() => {
    if (restUntil && rest === 0) {
      setRestUntil(0)
      setDeviceValue(restKey, 0)
      void impactAsync(ImpactFeedbackStyle.Medium)
    }
  }, [rest, restUntil, restKey])
  function addSet() {
    if (!entry || num(amount) <= 0) return
    const value = num(amount)
    const rpe = num(effort)
    update({ entries: session.entries.map((item, position) => position === index ? {
      ...item, sets: [...item.sets, { id: uid(), value, load: Math.max(0, num(load)), rpe: rpe > 0 && rpe <= 10 ? rpe : undefined }],
    } : item) })
    void impactAsync(ImpactFeedbackStyle.Light)
    if (!session.finishedAt) {
      const setting = getRows<{ key: string; value: number }>('settings').find(item => item.key === 'restSeconds')
      const until = Date.now() + (setting?.value ?? 90) * 1000
      setNow(Date.now()); setRestUntil(until); setDeviceValue(restKey, until)
    }
  }
  return <Page title={session.finishedAt ? 'Sessão' : 'Modo foco'}>
    <Action label="Voltar ao painel" onPress={close} />
    <Label size={22}>{session.name}</Label>
    {rest > 0 && <Card>
      <Label size={30}>{rest} s</Label><Label muted>Descanso entre séries</Label>
      <Action label="Pular descanso" onPress={() => { setRestUntil(0); setDeviceValue(restKey, 0) }} />
    </Card>}
    {entry && <Card>
      <Label size={23}>{exercise?.name ?? 'Exercício'}</Label>
      <Label muted>{index + 1} de {session.entries.length}{last ? ' · Último treino: ' + last.sets.length + ' séries' : ''}</Label>
      {entry.sets.map((item, position) => <Action key={item.id}
        label={(position + 1) + ' · ' + item.value + (exercise?.measure === 'time' ? ' s' : ' reps') + ' · ' + fmtNum(item.load) + ' kg'}
        onPress={() => confirmRemoval('Excluir série?', () => update({
          entries: session.entries.map((row, i) => i === index ? { ...row, sets: row.sets.filter(candidate => candidate.id !== item.id) } : row),
        }))} />)}
      <Field accessibilityLabel="Repetições ou segundos" placeholder={exercise?.measure === 'time' ? 'Segundos' : 'Repetições'} value={amount} onChangeText={setAmount} keyboardType="number-pad" />
      <Field accessibilityLabel="Carga em quilos" placeholder="Carga (kg)" value={load} onChangeText={setLoad} keyboardType="decimal-pad" />
      <Field accessibilityLabel="Esforço RPE" placeholder="RPE de 1 a 10 (opcional)" value={effort} onChangeText={setEffort} keyboardType="decimal-pad" />
      <Action primary label="Concluir série" disabled={num(amount) <= 0} onPress={addSet} />
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Action label="Anterior" disabled={index === 0} onPress={() => setIndex(index - 1)} />
        <Action label="Próximo" disabled={index === session.entries.length - 1} onPress={() => setIndex(index + 1)} />
      </View>
      <Action label="Remover exercício da sessão" onPress={() => confirmRemoval('Remover exercício?', () => {
        update({ entries: session.entries.filter((_, position) => position !== index) })
        setIndex(Math.max(0, index - 1))
      })} />
    </Card>}
    <Action label={picker ? 'Fechar exercícios' : 'Adicionar exercício'} onPress={() => setPicker(!picker)} />
    {picker && exercises.map(item => <Action key={item.id} label={item.name} onPress={() => {
      update({ entries: [...session.entries, { exerciseId: item.id, sets: [] }] })
      setIndex(session.entries.length); setPicker(false)
    }} />)}
    <Field accessibilityLabel="Notas da sessão" multiline placeholder="Notas da sessão" value={session.notes} onChangeText={notes => update({ notes })} />
    {!session.finishedAt && <Action primary label="Finalizar treino" onPress={() => { update({ finishedAt: Date.now() }); close() }} />}
    <Action label={session.finishedAt ? 'Excluir treino' : 'Descartar treino'} onPress={() => confirmRemoval('Excluir sessão?', () => {
      update({ deleted: true }); close()
    })} />
  </Page>
}
