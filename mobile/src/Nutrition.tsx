import { useState, useSyncExternalStore } from 'react'
import { Alert, View } from 'react-native'
import { launchCameraAsync, launchImageLibraryAsync, requestCameraPermissionsAsync } from 'expo-image-picker'
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator'
import { File } from 'expo-file-system'
import { addDays, dayTotals, fmtLong, fmtNum, num, today } from '../../src/data/stats'
import { mealId, mealTypeForHour, validateMealAnalysis } from '../../src/lib/mealPhoto'
import { DEFAULT_GOALS } from '../../src/data/seed'
import type { Food, Goals, Meal, MealItem, MealType } from '../../src/data/types'
import { useAccount } from './firebase'
import { workerRequest } from './nativeWorker'
import { getRevision, getRows, putRow, setSetting, subscribeStore, uid } from './store'
import { Action, Card, Field, Label, Page, useTheme } from './ui'

const mealTypes: [MealType, string][] = [['cafe', 'Café da manhã'], ['almoco', 'Almoço'], ['jantar', 'Jantar'], ['lanche', 'Lanches']]
const macroFields = [['kcal', 'Calorias'], ['p', 'Proteínas (g)'], ['c', 'Carboidratos (g)'], ['g', 'Gorduras (g)']] as const
const emptyItem: MealItem = { name: '', qty: '', kcal: 0, p: 0, c: 0, g: 0 }

type MealEdit = { type: MealType; value: MealItem; index?: number }

function MacroFields({ value, update }: { value: Goals; update: (key: keyof Goals, amount: number) => void }) {
  return macroFields.map(([key, label]) => <View key={key} style={{ gap: 4 }}>
    <Label muted>{label}</Label>
    <Field accessibilityLabel={label} placeholder="0" keyboardType="decimal-pad" value={String(value[key] || '')}
      onChangeText={text => update(key, Math.max(0, num(text)))} />
  </View>)
}

export function Nutrition() {
  useSyncExternalStore(subscribeStore, getRevision)
  const c = useTheme()
  const { user } = useAccount()
  const [date, setDate] = useState(today())
  const [edit, setEdit] = useState<MealEdit | null>(null)
  const [foodEdit, setFoodEdit] = useState<Food | null>(null)
  const [goalEdit, setGoalEdit] = useState<Goals | null>(null)
  const [library, setLibrary] = useState(false)
  const [search, setSearch] = useState('')
  const [photoItems, setPhotoItems] = useState<MealItem[] | null>(null)
  const [photoType, setPhotoType] = useState<MealType>(mealTypeForHour)
  const [feedback, setFeedback] = useState('')
  const [busy, setBusy] = useState(false)

  const meals = getRows<Meal>('meals')
  const foods = getRows<Food>('foods').sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.name.localeCompare(b.name))
  const todayMeals = meals.filter(item => item.date === date)
  const totals = dayTotals(todayMeals)
  const goals = getRows<{ key: string; value: Goals }>('settings').find(item => item.key === 'goals')?.value ?? DEFAULT_GOALS

  function addItems(type: MealType, items: MealItem[]) {
    const current = todayMeals.find(item => item.type === type)
    if (current) putRow('meals', { ...current, items: [...current.items, ...items] })
    else putRow('meals', { id: mealId(date, type), date, type, items, createdAt: Date.now() })
  }

  function saveMeal() {
    if (!edit?.value.name.trim()) return
    const item = { ...edit.value, name: edit.value.name.trim() }
    const index = edit.index
    const meal = todayMeals.find(row => row.type === edit.type)
    if (meal && index !== undefined) {
      putRow('meals', { ...meal, items: meal.items.map((value, position) => position === index ? item : value) })
    } else {
      addItems(edit.type, [item])
    }
    setEdit(null)
  }

  async function analyze(camera: boolean) {
    if (busy || !user) return
    setBusy(true)
    setFeedback('')
    try {
      if (camera && !(await requestCameraPermissionsAsync()).granted) throw new Error('Permita a câmera nos Ajustes do iPhone.')
      const launch = camera ? launchCameraAsync : launchImageLibraryAsync
      const selection = await launch({ mediaTypes: ['images'], quality: 0.7 })
      if (selection.canceled) return
      const asset = selection.assets[0]
      const editor = ImageManipulator.manipulate(asset.uri)
      if (Math.max(asset.width, asset.height) > 1024) editor.resize(asset.width > asset.height ? { width: 1024 } : { height: 1024 })
      const file = await (await editor.renderAsync()).saveAsync({ base64: true, format: SaveFormat.JPEG, compress: 0.72 })
      try {
        if (!file.base64 || file.base64.length > 1_390_000) throw new Error('Escolha uma imagem menor.')
        const result = validateMealAnalysis(await workerRequest('/analyze-meal', { image: 'data:image/jpeg;base64,' + file.base64 }))
        if (result.length) setPhotoItems(result)
        else setFeedback('Nenhum alimento identificado na foto.')
      } finally { new File(file.uri).delete() }
    } catch (failure) {
      setFeedback(failure instanceof Error ? failure.message : String(failure))
    } finally { setBusy(false) }
  }

  if (goalEdit) return <Page title="Metas diárias">
    <MacroFields value={goalEdit} update={(key, value) => setGoalEdit({ ...goalEdit, [key]: value })} />
    <Action primary label="Salvar metas" onPress={() => { void setSetting('goals', goalEdit); setGoalEdit(null) }} />
    <Action label="Cancelar" onPress={() => setGoalEdit(null)} />
  </Page>

  if (foodEdit) return <Page title="Alimento salvo">
    <Field placeholder="Nome" accessibilityLabel="Nome do alimento" value={foodEdit.name} onChangeText={name => setFoodEdit({ ...foodEdit, name })} />
    <Field placeholder="Porção de referência" accessibilityLabel="Porção de referência" value={foodEdit.qty} onChangeText={qty => setFoodEdit({ ...foodEdit, qty })} />
    <MacroFields value={foodEdit} update={(key, value) => setFoodEdit({ ...foodEdit, [key]: value })} />
    <Action primary label="Salvar alimento" disabled={!foodEdit.name.trim()} onPress={() => { putRow('foods', foodEdit); setFoodEdit(null) }} />
    <Action label="Cancelar" onPress={() => setFoodEdit(null)} />
  </Page>

  if (library) return <Page title="Alimentos salvos">
    <Action label="Voltar" onPress={() => setLibrary(false)} />
    <Action primary label="Novo alimento" onPress={() => setFoodEdit({ ...emptyItem, id: uid(), favorite: false })} />
    <Field placeholder="Buscar alimentos" accessibilityLabel="Buscar alimentos" value={search} onChangeText={setSearch} />
    {foods.filter(food => food.name.toLowerCase().includes(search.toLowerCase())).map(food => <Card key={food.id}>
      <Label>{food.name} · {food.qty}</Label><Label muted>{food.kcal} kcal</Label>
      <Action label={food.favorite ? 'Remover favorito' : 'Favoritar'} onPress={() => putRow('foods', { ...food, favorite: !food.favorite })} />
      <Action label="Editar" onPress={() => setFoodEdit(food)} />
      <Action label="Excluir" onPress={() => Alert.alert('Excluir alimento?', food.name, [
        { text: 'Cancelar', style: 'cancel' }, { text: 'Excluir', style: 'destructive', onPress: () => putRow('foods', { ...food, deleted: true }) },
      ])} />
    </Card>)}
  </Page>

  if (edit) return <Page title="Alimento da refeição">
    <Field placeholder="Nome" accessibilityLabel="Nome do alimento" value={edit.value.name} onChangeText={name => setEdit({ ...edit, value: { ...edit.value, name } })} />
    <Field placeholder="Porção" accessibilityLabel="Porção" value={edit.value.qty} onChangeText={qty => setEdit({ ...edit, value: { ...edit.value, qty } })} />
    <MacroFields value={edit.value} update={(key, value) => setEdit({ ...edit, value: { ...edit.value, [key]: value } })} />
    <Action primary label="Salvar na refeição" disabled={!edit.value.name.trim()} onPress={saveMeal} />
    <Action label="Cancelar" onPress={() => setEdit(null)} />
    {edit.index === undefined && <>
      <Label size={20}>Usar alimento salvo</Label>
      <Field placeholder="Buscar" accessibilityLabel="Buscar alimento salvo" value={search} onChangeText={setSearch} />
      {foods.filter(food => food.name.toLowerCase().includes(search.toLowerCase())).slice(0, 30).map(food =>
        <Action key={food.id} label={food.name + ' · ' + food.qty} onPress={() => {
          const { name, qty, kcal, p, c, g } = food
          setEdit({ ...edit, value: { name, qty, kcal, p, c, g } })
        }} />)}
    </>}
  </Page>

  return <Page title="Dieta">
    <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
      <Action label="Anterior" onPress={() => setDate(addDays(date, -1))} />
      <Label>{fmtLong(date)}</Label>
      <Action label="Próximo" onPress={() => setDate(addDays(date, 1))} />
    </View>
    <Card>
      {macroFields.map(([key, title]) => <Label key={key}>{title} · {fmtNum(totals[key])} / {fmtNum(goals[key])}</Label>)}
      <Action label="Editar metas" onPress={() => setGoalEdit(goals)} />
      <Action label="Alimentos salvos" onPress={() => { setSearch(''); setLibrary(true) }} />
      <Action label={busy ? 'Analisando…' : 'Analisar foto'} disabled={busy || !user} onPress={() => Alert.alert('Foto da refeição', undefined, [
        { text: 'Cancelar', style: 'cancel' }, { text: 'Galeria', onPress: () => void analyze(false) }, { text: 'Câmera', onPress: () => void analyze(true) },
      ])} />
      {feedback && <Label muted>{feedback}</Label>}
    </Card>
    {photoItems && <Card>
      <Label size={20}>Revisar alimentos da foto</Label>
      {photoItems.map((item, index) => <View key={index} style={{ gap: 8 }}>
        <Field accessibilityLabel="Alimento identificado" value={item.name} onChangeText={name => setPhotoItems(photoItems.map((row, i) => i === index ? { ...row, name } : row))} />
        <Field accessibilityLabel="Quantidade identificada" value={item.qty} onChangeText={qty => setPhotoItems(photoItems.map((row, i) => i === index ? { ...row, qty } : row))} />
        <Action label="Remover item" onPress={() => setPhotoItems(photoItems.filter((_, i) => i !== index))} />
      </View>)}
      {mealTypes.map(([type, title]) => <Action key={type} label={title} primary={type === photoType} onPress={() => setPhotoType(type)} />)}
      <Action primary label="Salvar itens da foto" disabled={!photoItems.length || photoItems.some(item => !item.name.trim())}
        onPress={() => { addItems(photoType, photoItems); setPhotoItems(null) }} />
      <Action label="Descartar" onPress={() => setPhotoItems(null)} />
    </Card>}
    {mealTypes.map(([type, title]) => {
      const meal = todayMeals.find(item => item.type === type)
      return <Card key={type}>
        <Label size={20}>{title}</Label>
        {meal?.items.map((item, index) => <View key={index} style={{ borderBottomColor: c.border, borderBottomWidth: 1, paddingBottom: 8, gap: 6 }}>
          <Action label={item.name + ' · ' + item.qty + ' · ' + item.kcal + ' kcal'} onPress={() => setEdit({ type, value: item, index })} />
          <Action label="Remover alimento" onPress={() => putRow('meals', { ...meal, items: meal.items.filter((_, position) => position !== index) })} />
        </View>)}
        <Action label="Adicionar alimento" onPress={() => { setSearch(''); setEdit({ type, value: emptyItem }) }} />
      </Card>
    })}
    <Card>
      <Label size={20}>Últimos sete dias</Label>
      {Array.from({ length: 7 }, (_, index) => addDays(today(), -index)).map(day => {
        const total = dayTotals(meals.filter(meal => meal.date === day))
        return <Action key={day} label={fmtLong(day) + ' · ' + fmtNum(total.kcal) + ' kcal'} onPress={() => setDate(day)} />
      })}
    </Card>
  </Page>
}
