import { useState, useSyncExternalStore } from 'react'
import { Alert, View } from 'react-native'
import { DEFAULT_EXPENSE_CATEGORIES, containsFinancialIdentifier, formatCents, getNextRecurringDueDate,
  monthKey, parseMoneyToCents, shiftMonth, summarizeMonth } from '../../src/lib/expenses'
import { fmtLong, today } from '../../src/data/stats'
import type { Expense, ExpenseLimit, RecurringExpense } from '../../src/data/types'
import { getRevision, getRows, putRow, setSetting, subscribeStore, uid } from './store'
import { Action, Card, Field, Label, Page, useTheme } from './ui'

type Editor = { kind: 'expense' | 'recurring'; id?: string; category: string; amount: string; detail: string; day: string; date: string }
const fromCents = (value: number) => (value / 100).toFixed(2).replace('.', ',')

export function Expenses() {
  useSyncExternalStore(subscribeStore, getRevision)
  const c = useTheme()
  const [month, setMonth] = useState(monthKey())
  const [editor, setEditor] = useState<Editor | null>(null)
  const [categoryName, setCategoryName] = useState('')
  const [limitInput, setLimitInput] = useState<Record<string, string>>({})
  const [feedback, setFeedback] = useState('')
  const expenses = getRows<Expense>('expenses')
  const recurring = getRows<RecurringExpense>('recurringExpenses')
  const limits = getRows<ExpenseLimit>('expenseLimits')
  const custom = getRows<{ key: string; value: string[] }>('settings').find(row => row.key === 'expenseCategories')?.value ?? []
  const categories = [...new Set([...DEFAULT_EXPENSE_CATEGORIES, ...custom, ...expenses.map(value => value.category), ...recurring.map(value => value.category)])]
  const summary = summarizeMonth(expenses, recurring, month)

  function open(kind: Editor['kind']) {
    setFeedback('')
    setEditor({ kind, category: '', amount: '', detail: '', day: '1', date: today() })
  }

  function save() {
    if (!editor) return
    const amountCents = parseMoneyToCents(editor.amount)
    const detail = editor.detail.trim()
    if (!amountCents || !editor.category) { setFeedback('Informe o valor e a categoria.'); return }
    if (containsFinancialIdentifier(detail)) { setFeedback('Use um nome curto, sem número de cartão ou conta.'); return }
    if (editor.kind === 'expense') {
      const parsed = new Date(editor.date + 'T12:00:00')
      if (!/^\d{4}-\d{2}-\d{2}$/.test(editor.date) || Number.isNaN(parsed.getTime()) || today(parsed) !== editor.date) {
        setFeedback('Informe uma data válida no formato AAAA-MM-DD.'); return
      }
      putRow('expenses', {
        id: editor.id ?? uid(), category: editor.category, amountCents, date: editor.date, merchantNote: detail || undefined,
        origin: expenses.find(row => row.id === editor.id)?.origin ?? 'manual',
      })
    } else {
      const dayOfMonth = Number(editor.day)
      if (!detail || !Number.isInteger(dayOfMonth) || dayOfMonth < 1 || dayOfMonth > 31) { setFeedback('Informe o nome e um dia entre 1 e 31.'); return }
      putRow('recurringExpenses', { ...recurring.find(row => row.id === editor.id), id: editor.id ?? uid(), name: detail, amountCents, dayOfMonth, category: editor.category })
    }
    setFeedback('')
    setEditor(null)
  }

  if (editor) return <Page title={editor.kind === 'expense' ? 'Lançamento' : 'Gasto fixo'}>
    <Field keyboardType="decimal-pad" accessibilityLabel="Valor em reais" placeholder="Valor em reais" value={editor.amount} onChangeText={amount => setEditor({ ...editor, amount })} />
    <Field accessibilityLabel="Nome ou observação" placeholder="Nome ou observação" value={editor.detail} onChangeText={detail => setEditor({ ...editor, detail })} />
    {editor.kind === 'expense'
      ? <Field keyboardType="numbers-and-punctuation" accessibilityLabel="Data" placeholder="AAAA-MM-DD" value={editor.date} onChangeText={date => setEditor({ ...editor, date })} />
      : <Field keyboardType="number-pad" accessibilityLabel="Dia do mês" placeholder="Dia do mês" value={editor.day} onChangeText={day => setEditor({ ...editor, day })} />}
    <Label size={20}>Categoria</Label>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {categories.map(category => <Action key={category} label={category} primary={category === editor.category} onPress={() => setEditor({ ...editor, category })} />)}
    </View>
    {feedback && <Label>{feedback}</Label>}
    <Action label="Salvar" primary onPress={save} />
    <Action label="Cancelar" onPress={() => { setEditor(null); setFeedback('') }} />
  </Page>

  return <Page title="Gastos">
    <Card>
      <View style={{ flexDirection: 'row', gap: 8, justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}>
        <Action label="Mês anterior" onPress={() => setMonth(shiftMonth(month, -1))} />
        <Label>{month}</Label>
        <Action label="Próximo mês" onPress={() => setMonth(shiftMonth(month, 1))} />
      </View>
      <Label size={30}>{formatCents(summary.totalCents)}</Label>
      <Label muted>Lançamentos {formatCents(summary.expensesCents)} · Fixos {formatCents(summary.recurringCents)}</Label>
      {summary.byCategory.map(item => <View key={item.category} style={{ gap: 5 }}>
        <Label>{item.category} · {formatCents(item.totalCents)}</Label>
        <View style={{ backgroundColor: c.border, borderRadius: 4, height: 6 }}>
          <View style={{ width: (Math.min(100, 100 * item.totalCents / (summary.totalCents || 1)) + '%') as `${number}%`, height: 6, backgroundColor: c.accent, borderRadius: 4 }} />
        </View>
      </View>)}
    </Card>
    <Label size={22}>Lançamentos</Label>
    <Action primary label="Novo gasto" onPress={() => open('expense')} />
    {expenses.filter(row => row.date.startsWith(month)).sort((a, b) => b.date.localeCompare(a.date)).map(row => <Card key={row.id}>
      <Label>{row.category} · {formatCents(row.amountCents)}</Label>
      <Label muted>{fmtLong(row.date)}{row.merchantNote ? ' · ' + row.merchantNote : ''}</Label>
      <Action label="Editar" onPress={() => setEditor({
        kind: 'expense', id: row.id, amount: fromCents(row.amountCents), category: row.category, date: row.date, detail: row.merchantNote ?? '', day: '',
      })} />
      <Action label="Excluir" onPress={() => remove('Excluir lançamento?', () => putRow('expenses', { ...row, deleted: true }))} />
    </Card>)}
    <Label size={22}>Limites mensais</Label>
    {categories.map(category => {
      const limit = limits.find(row => row.category === category)
      const used = summary.byCategory.find(row => row.category === category)?.totalCents ?? 0
      return <Card key={category}>
        <Label>{category}{limit ? ' · ' + Math.round(100 * used / limit.monthlyLimitCents) + '% do limite' : ''}</Label>
        <Field accessibilityLabel={'Limite para ' + category} placeholder={limit ? fromCents(limit.monthlyLimitCents) : 'R$'} keyboardType="decimal-pad"
          value={limitInput[category] ?? ''} onChangeText={value => setLimitInput(previous => ({ ...previous, [category]: value }))} />
        {limit && <Action label="Remover limite" onPress={() => remove('Remover limite?', () => putRow('expenseLimits', { ...limit, deleted: true }))} />}
        <Action label="Salvar limite" disabled={!parseMoneyToCents(limitInput[category] ?? '')} onPress={() => {
          putRow('expenseLimits', { id: limit?.id ?? uid(), category, monthlyLimitCents: parseMoneyToCents(limitInput[category]) })
          setLimitInput(previous => ({ ...previous, [category]: '' }))
        }} />
      </Card>
    })}
    <Label size={22}>Fixos e assinaturas</Label>
    <Action label="Novo gasto fixo" onPress={() => open('recurring')} />
    {recurring.map(row => <Card key={row.id}>
      <Label>{row.name} · {formatCents(row.amountCents)}</Label>
      <Label muted>{row.category} · Vence em {fmtLong(getNextRecurringDueDate(row.dayOfMonth, today()))}</Label>
      <Action label="Editar" onPress={() => setEditor({
        kind: 'recurring', id: row.id, date: '', day: String(row.dayOfMonth), category: row.category,
        amount: fromCents(row.amountCents), detail: row.name,
      })} />
      <Action label="Excluir" onPress={() => remove('Excluir gasto fixo?', () => putRow('recurringExpenses', { ...row, deleted: true }))} />
    </Card>)}
    <Label size={22}>Categorias</Label>
    <Field accessibilityLabel="Nova categoria" placeholder="Nova categoria" maxLength={40} value={categoryName} onChangeText={setCategoryName} />
    <Action label="Adicionar categoria" disabled={!categoryName.trim() || categories.some(value => value.toLowerCase() === categoryName.trim().toLowerCase())}
      onPress={() => { void setSetting('expenseCategories', [...custom, categoryName.trim()]); setCategoryName('') }} />
  </Page>
}

function remove(title: string, confirm: () => void) {
  Alert.alert(title, undefined, [{ text: 'Cancelar', style: 'cancel' }, { text: 'Excluir', style: 'destructive', onPress: confirm }])
}
