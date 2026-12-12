import { useState, useSyncExternalStore } from 'react'
import { Alert, ScrollView, View } from 'react-native'
import { addDays, fmtLong, fmtNum, movingAverage, num, today } from '../../src/data/stats'
import type { BodyEntry } from '../../src/data/types'
import { getRevision, getRows, putRow, subscribeStore } from './store'
import { Action, Card, Field, Label, Page, useTheme } from './ui'

const measurements = [
  ['peito', 'Peito'], ['cintura', 'Cintura'], ['quadril', 'Quadril'], ['braco', 'Braço'],
  ['antebraco', 'Antebraço'], ['coxa', 'Coxa'], ['panturrilha', 'Panturrilha'], ['ombros', 'Ombros'],
] as const

export function Body() {
  useSyncExternalStore(subscribeStore, getRevision)
  const c = useTheme()
  const [date, setDate] = useState(today())
  const [weight, setWeight] = useState('')
  const [changes, setChanges] = useState<Record<string, string>>({})
  const [expanded, setExpanded] = useState(false)
  const [metric, setMetric] = useState('peso')
  const records = getRows<BodyEntry>('body').sort((a, b) => a.date.localeCompare(b.date))
  const existing = records.find(item => item.date === date)
  const reading = records.map(record => ({
    date: record.date, value: metric === 'peso' ? record.weight : record.measures[metric],
  })).filter((point): point is { date: string; value: number } => Number.isFinite(point.value))
  const series = reading.slice(-20)
  const average = metric === 'peso' ? movingAverage(reading, 7).at(-1)?.value : undefined
  const max = Math.max(...series.map(point => point.value), 1)
  const min = Math.min(...series.map(point => point.value), max)
  const weights = records.filter(record => record.weight !== undefined)
  const latest = weights.at(-1)?.weight
  const previous = weights.at(-2)?.weight

  function chooseDate(value: string) {
    setDate(value); setWeight(''); setChanges({})
  }
  function save() {
    const measures = { ...existing?.measures }
    for (const [key,value] of Object.entries(changes)) {
      if (num(value) > 0) measures[key] = num(value)
    }
    const value = weight.trim() ? num(weight) : existing?.weight
    if (!(Number(value) > 0) && !Object.keys(measures).length) return
    putRow('body', { ...existing, id: existing?.id ?? 'body-' + date, date, weight: value, measures })
    setWeight(''); setChanges({})
  }
  return <Page title="Corpo">
    <Card>
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <Action label="Anterior" onPress={() => chooseDate(addDays(date, -1))} />
        <Label>{fmtLong(date)}</Label>
        <Action label="Próximo" onPress={() => chooseDate(addDays(date, 1))} />
      </View>
      <Field accessibilityLabel="Peso em quilos" placeholder={existing?.weight ? 'Peso atual: ' + fmtNum(existing.weight) + ' kg' : 'Peso (kg)'}
        value={weight} onChangeText={setWeight} keyboardType="decimal-pad" />
      <Action label={expanded ? 'Ocultar medidas' : 'Medidas (cm)'} onPress={() => setExpanded(!expanded)} />
      {expanded && measurements.map(([key, label]) => <View key={key} style={{ gap: 4 }}>
        <Label muted>{label}</Label>
        <Field accessibilityLabel={label + ' em centímetros'} placeholder={existing?.measures[key] ? String(existing.measures[key]) : 'cm'}
          value={changes[key] ?? ''} onChangeText={value => setChanges({ ...changes, [key]: value })} keyboardType="decimal-pad" />
      </View>)}
      <Action primary label={existing ? 'Atualizar registro' : 'Salvar registro'} onPress={save} />
    </Card>
    <Card>
      <Label size={20}>Evolução</Label>
      {latest !== undefined && <Label muted>Último peso {fmtNum(latest)} kg{previous !== undefined ? ' · Variação ' + fmtNum(latest - previous) + ' kg' : ''}</Label>}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {([['peso', 'Peso'], ...measurements] as const).map(([key, label]) =>
          <Action key={key} label={label} primary={metric === key} onPress={() => setMetric(key)} />)}
      </ScrollView>
      {series.length > 0 ? <View style={{ minHeight: 92, flexDirection: 'row', gap: 4, alignItems: 'flex-end' }}>
        {series.map(point => <View key={point.date} accessible accessibilityLabel={fmtLong(point.date) + ' ' + fmtNum(point.value)}
          style={{ flex: 1, backgroundColor: c.accent, borderRadius: 4, height: 14 + 70 * (point.value - min) / (max - min || 1) }} />)}
      </View> : <Label muted>Nenhum dado para este indicador.</Label>}
      {average !== undefined && <Label muted>Média móvel de 7 dias · {fmtNum(average)} kg</Label>}
    </Card>
    <Label size={20}>Registros</Label>
    {[...records].reverse().map(record => <Card key={record.id}>
      <Action label={fmtLong(record.date) + (record.weight !== undefined ? ' · ' + fmtNum(record.weight) + ' kg' : '')} onPress={() => chooseDate(record.date)} />
      {Object.entries(record.measures).map(([key, value]) => <Label muted key={key}>{measurements.find(row => row[0] === key)?.[1] ?? key} · {fmtNum(value)} cm</Label>)}
      <Action label="Excluir registro" onPress={() => Alert.alert('Excluir registro?', fmtLong(record.date), [
        { text: 'Cancelar', style: 'cancel' }, { text: 'Excluir', style: 'destructive', onPress: () => putRow('body', { ...record, deleted: true }) },
      ])} />
    </Card>)}
  </Page>
}
