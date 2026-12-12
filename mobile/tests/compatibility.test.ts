import 'fake-indexeddb/auto'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { parseBackup } from '../../src/data/backup'
import { TABLE_NAMES } from '../../src/data/types'
import { normalizeMainNavTabs } from '../../src/lib/navigation'
import { OWNER_UID } from '../../src/assistantConfig'

test('um backup iOS com as tabelas e os identificadores compartilhados é lido pelo PWA', () => {
  const tables = Object.fromEntries(TABLE_NAMES.map(table => [table, [] as object[]]))
  tables.meals.push({
    id: 'meal-2026-12-12-almoco', date: '2026-12-12', type: 'almoco',
    items: [{ name: 'Arroz', qty: '100 g', kcal: 130, p: 3, c: 28, g: 0 }],
    createdAt: 12345, updatedAt: 12345, deleted: false,
  })
  tables.body.push({ id: 'body-2026-12-12', date: '2026-12-12', weight: 70, measures: {} })
  const backup = parseBackup(JSON.stringify({
    app: 'meu-treino-pwa', schemaVersion: 6, exportedAt: '2026-12-12T00:00:00Z', tables,
  }))
  assert.deepEqual(backup.tables.meals, tables.meals)
  assert.deepEqual(backup.tables.body, tables.body)
})

test('o parser compartilhado continua aceitando backups anteriores às tabelas de gastos', () => {
  const tables = Object.fromEntries(TABLE_NAMES.filter(table =>
    !['expenses', 'expenseLimits', 'recurringExpenses', 'busStopFavorites'].includes(table),
  ).map(table => [table, [] as object[]]))
  tables.sessions.push({ id: 'antigo', date: '2026-12-01' })
  const converted = parseBackup(JSON.stringify({ app: 'meu-treino-pwa', schemaVersion: 1, tables }))
  assert.equal(converted.schemaVersion, 6)
  assert.deepEqual(converted.tables.sessions[0].entries, [])
  assert.equal(converted.tables.sessions[0].deleted, false)
  assert.deepEqual(converted.tables.expenses, [])
})

test('os atalhos privados são filtrados para visitantes e contas comuns', () => {
  const config = ['gastos', 'faculdade', 'noticias', 'corpo']
  assert.ok(normalizeMainNavTabs(config, OWNER_UID).includes('gastos'))
  assert.ok(!normalizeMainNavTabs(config, 'visitante').includes('gastos'))
  assert.ok(!normalizeMainNavTabs(config).includes('faculdade'))
})
