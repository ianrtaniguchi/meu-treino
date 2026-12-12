import { openDatabaseSync } from 'expo-sqlite'
import { randomUUID } from 'expo-crypto'
import { TABLE_NAMES } from '../../src/data/types'
import type { Backup, BodyEntry, CloudRecord, Exercise, Expense, ExpenseLimit, Food, Meal, RecurringExpense, Routine, Session, Setting, TableName, BusStopFavorite } from '../../src/data/types'
import { canSync, chooseRecord, toRecord, type Row } from './records'

const sqlite = openDatabaseSync('meu-treino.sqlite')
sqlite.execSync(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS records (
    scope TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL,
    json TEXT NOT NULL, dirty INTEGER NOT NULL, PRIMARY KEY (scope, id)
  );
  CREATE INDEX IF NOT EXISTS records_scope_table ON records(scope, name);
  CREATE TABLE IF NOT EXISTS device_settings (key TEXT PRIMARY KEY, json TEXT NOT NULL);
`)

let scope = 'guest'
let revision = 0
const listeners = new Set<() => void>()
export const subscribeStore = (callback: () => void) => {
  listeners.add(callback)
  return () => { listeners.delete(callback) }
}
export const getRevision = () => revision
function changed() {
  revision++
  for (const callback of listeners) callback()
}

export function setScope(user: string | null) {
  scope = user ?? 'guest'
  changed()
}
export const getScope = () => scope

export const uid = randomUUID

export function recordsFor(owner: string, options: { table?: TableName; dirty?: boolean } = {}) {
  const { table, dirty } = options
  return sqlite.getAllSync<{json: string}>(
    'SELECT json FROM records WHERE scope = ? AND (? IS NULL OR name = ?) AND (? = 0 OR dirty = 1)',
    [owner, table ?? null, table ?? null, dirty ? 1 : 0],
  ).map(({json}) => JSON.parse(json) as CloudRecord)
}

function read(owner: string, id: string): CloudRecord | undefined {
  const row = sqlite.getFirstSync<{json: string}>('SELECT json FROM records WHERE scope = ? AND id = ?', [owner, id])
  return row ? JSON.parse(row.json) as CloudRecord : undefined
}

function save(owner: string, record: CloudRecord, dirty: boolean) {
  sqlite.runSync(
    'INSERT OR REPLACE INTO records (scope, id, name, json, dirty) VALUES (?, ?, ?, ?, ?)',
    [owner, record.id, record.table, JSON.stringify(record), dirty ? 1 : 0],
  )
}

export function putRow(table: TableName, value: object, preserveTime = false) {
  const row = value as Row
  const id = toRecord(table, row).id
  const previous = read(scope, id)
  const updatedAt = preserveTime && row.updatedAt !== undefined
    ? row.updatedAt
    : Math.max(Date.now(), (previous?.updatedAt ?? 0) + 1)
  const record = toRecord(table, { ...row, updatedAt })
  save(scope, record, canSync(record))
  changed()
}

export const DB_VERSION = 6
export const pkOf = (table: TableName) => table === 'settings' ? 'key' : 'id'
export const recordDocId = (table: TableName, pk: string) => table + ':' + pk
export const isSyncableSettingKey = (key: string) => canSync(toRecord('settings', { key }))
export const migrateSessionV2 = (row: Session) => ({ ...row, notes: row.notes ?? '', entries: row.entries ?? [] })
export const migrateBodyV2 = (row: BodyEntry) => ({ ...row, measures: row.measures ?? {} })
export const migrateRecordV3 = (row: Row, now = Date.now()) => ({
  ...row, updatedAt: typeof row.updatedAt === 'number' ? row.updatedAt : now,
  deleted: typeof row.deleted === 'boolean' ? row.deleted : false,
})

export function importRows(backup: Backup, replace: boolean, exclude: (key: string) => boolean) {
  const owner = scope
  sqlite.withTransactionSync(() => {
    if (replace) {
      sqlite.runSync("DELETE FROM records WHERE scope = ? AND name != 'settings'", [owner])
      for (const record of recordsFor(owner, { table: 'settings' })) {
        if (!exclude(record.pk)) sqlite.runSync('DELETE FROM records WHERE scope = ? AND id = ?', [owner, record.id])
      }
    }
    for (const table of TABLE_NAMES) {
      for (const row of backup.tables[table]) {
        if (table === 'settings' && exclude(row.key)) continue
        const record = toRecord(table, row)
        if (replace || !read(owner, record.id)) save(owner, record, canSync(record))
      }
    }
  })
  changed()
}

export function getRows<T>(table: TableName, includeDeleted = false) {
  return recordsFor(scope, { table }).filter(r => includeDeleted || !r.deleted).map(r => r.payload as T)
}

export function mergeSnapshot(owner: string, remote: CloudRecord[]) {
  sqlite.withTransactionSync(() => {
    for (const record of remote) {
      const existing = read(owner, record.id)
      if (chooseRecord(existing, record) === record) save(owner, record, false)
    }
  })
  changed()
}

export function acknowledge(owner: string, sent: CloudRecord[]) {
  sqlite.withTransactionSync(() => {
    for (const record of sent) {
      if (read(owner, record.id)?.updatedAt === record.updatedAt) {
        sqlite.runSync('UPDATE records SET dirty = 0 WHERE scope = ? AND id = ?', [owner, record.id])
      }
    }
  })
  changed()
}

export function mergeGuestData(owner: string) {
  sqlite.withTransactionSync(() => {
    for (const record of recordsFor('guest', { dirty: true })) {
      if (!canSync(record)) continue
      const current = read(owner, record.id)
      if (chooseRecord(current, record) === record) save(owner, record, true)
    }
  })
  changed()
}

export function deviceValue<T>(key: string, fallback: T): T {
  const entry = sqlite.getFirstSync<{json: string}>('SELECT json FROM device_settings WHERE key = ?', [key])
  return entry ? JSON.parse(entry.json) as T : fallback
}

export function setDeviceValue(key: string, value: unknown) {
  sqlite.runSync('INSERT OR REPLACE INTO device_settings (key, json) VALUES (?, ?)', [key, JSON.stringify(value)])
  changed()
}

function table<T extends object>(name: TableName) {
  return {
    toArray: async () => getRows<T>(name, true),
    put: async (value: T) => putRow(name, value),
    get: async (key: string) => (await getRawRecord<T>(name, key)),
    where: (field: keyof T) => ({
      equals: (value: string) => ({
        toArray: async () => getRows<T>(name, true).filter(row => row[field] === value),
        count: async () => getRows<T>(name).filter(row => row[field] === value).length,
      }),
      between: (start: string, end: string, includeStart: boolean, includeEnd: boolean) => ({
        toArray: async () => getRows<T>(name, true).filter(row => {
          const value = String(row[field])
          return (includeStart ? value >= start : value > start) && (includeEnd ? value <= end : value < end)
        }),
        count: async () => getRows<T>(name).filter(row => {
          const value = String(row[field])
          return (includeStart ? value >= start : value > start) && (includeEnd ? value <= end : value < end)
        }).length,
      }),
    }),
  }
}

export const db = {
  exercises: table<Exercise>('exercises'),
  routines: table<Routine>('routines'),
  sessions: table<Session>('sessions'),
  meals: table<Meal>('meals'),
  foods: table<Food>('foods'),
  body: table<BodyEntry>('body'),
  expenses: table<Expense>('expenses'),
  recurringExpenses: table<RecurringExpense>('recurringExpenses'),
  expenseLimits: table<ExpenseLimit>('expenseLimits'),
  busStopFavorites: table<BusStopFavorite>('busStopFavorites'),
  settings: table<Setting>('settings'),
}

export async function getRawRecord<T>(name: TableName, key: string) {
  return read(scope, name + ':' + key)?.payload as T | undefined
}

export async function getSetting<T>(key: string, fallback: T) {
  const setting = await getRawRecord<Setting>('settings', key)
  return setting && !setting.deleted ? setting.value as T : fallback
}

export async function setSetting(key: string, value: unknown) {
  putRow('settings', { key, value })
}

export async function runApplyingRemote<T>(action: () => Promise<T>) {
  return action()
}
