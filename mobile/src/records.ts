import { TABLE_NAMES, type CloudRecord, type TableName } from '../../src/data/types'

export const syncSettings = new Set([
  'goals', 'restSeconds', 'streakGap', 'ifesReadIds', 'profileName',
  'todayModulesConfig', 'faculdadeData', 'faculdadeMoodleCache', 'qacademicoCache',
  'expenseCategories', 'mainNavTabs', 'geocontrolLiveEnabled',
])

export type Row = Record<string, unknown> & { updatedAt?: number; deleted?: boolean }

export function toRecord(table: TableName, row: Row, now = Date.now()): CloudRecord {
  const pk = row[table === 'settings' ? 'key' : 'id']
  if (typeof pk !== 'string' || !pk || pk.includes('/')) throw new Error('Identificador inválido.')
  const updatedAt = row.updatedAt ?? now
  const deleted = row.deleted === true
  return { id: table + ':' + pk, table, pk, updatedAt, deleted, payload: { ...row, updatedAt, deleted } }
}

export function isCloudRecord(value: unknown): value is CloudRecord {
  if (!value || typeof value !== 'object') return false
  const record = value as CloudRecord
  return TABLE_NAMES.includes(record.table) &&
    typeof record.pk === 'string' && Boolean(record.pk) && !record.pk.includes('/') &&
    record.id === record.table + ':' + record.pk &&
    Number.isFinite(record.updatedAt) && typeof record.deleted === 'boolean' &&
    Boolean(record.payload && typeof record.payload === 'object') &&
    record.payload[record.table === 'settings' ? 'key' : 'id'] === record.pk
}

export function canSync(record: CloudRecord) {
  if (record.table === 'settings') {
    return syncSettings.has(record.pk) || record.pk.startsWith('mainNavTabs:')
  }
  return !((record.table === 'exercises' || record.table === 'foods') && record.payload.builtin && record.updatedAt === 1 && !record.deleted)
}

export function chooseRecord(local: CloudRecord | undefined, remote: CloudRecord) {
  return !local || remote.updatedAt > local.updatedAt ? remote : local
}
