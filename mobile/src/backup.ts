import { Alert } from 'react-native'
import { getDocumentAsync } from 'expo-document-picker'
import { File, Paths } from 'expo-file-system'
import { shareAsync } from 'expo-sharing'
import { TABLE_NAMES, type Backup, type TableName } from '../../src/data/types'
import { deviceValue, getScope, getRows, putRow, setDeviceValue, uid } from './store'

type Snapshot = { id: string; label: string; backup: Backup }
const privateSetting = (key: string) => /^(lock|assistantHistory|sync|moodleToken)/i.test(key)
const snapshotKey = () => 'snapshots:' + getScope()
export const snapshots = () => deviceValue<Snapshot[]>(snapshotKey(), [])

function currentBackup(): Backup {
  const tables = Object.fromEntries(TABLE_NAMES.map(name => [
    name,
    getRows<Record<string, unknown>>(name, true).filter(row => name !== 'settings' || !privateSetting(String(row.key))),
  ])) as Backup['tables']
  return { app: 'meu-treino-pwa', schemaVersion: 6, exportedAt: new Date().toISOString(), tables }
}

export function saveSnapshot(label = 'Manual') {
  setDeviceValue(snapshotKey(), [{ id: uid(), label, backup: currentBackup() }, ...snapshots()].slice(0, 10))
}

export function parseNativeBackup(contents: string): Backup {
  const raw = JSON.parse(contents)
  if (raw?.app !== 'meu-treino-pwa' || !Number.isInteger(raw.schemaVersion) || raw.schemaVersion < 1 || raw.schemaVersion > 6 ||
      !raw.tables || typeof raw.tables !== 'object') throw new Error('Arquivo de backup inválido.')
  const tables = {} as Backup['tables']
  for (const table of TABLE_NAMES) {
    const rows = raw.tables[table] ?? []
    if (!Array.isArray(rows)) throw new Error('Tabela inválida no backup.')
    tables[table] = rows.flatMap(row => {
      if (!row || typeof row !== 'object') throw new Error('Registro inválido no backup.')
      const key = row[table === 'settings' ? 'key' : 'id']
      if (typeof key !== 'string' || !key || key.includes('/')) throw new Error('Identificador inválido no backup.')
      if (table === 'settings' && privateSetting(key)) return []
      const next = { ...row, updatedAt: typeof row.updatedAt === 'number' ? row.updatedAt : Date.now(), deleted: row.deleted === true }
      if (table === 'sessions') {
        next.notes ??= ''
        next.entries ??= []
      }
      if (table === 'body') next.measures ??= {}
      return [next]
    })
  }
  return { app: 'meu-treino-pwa', schemaVersion: 6, exportedAt: String(raw.exportedAt ?? ''), tables }
}

export async function exportBackup() {
  const backup = currentBackup()
  const file = new File(Paths.cache, 'meu-treino-' + backup.exportedAt.slice(0, 10) + '-' + uid() + '.json')
  file.write(JSON.stringify(backup, null, 2))
  try {
    await shareAsync(file.uri, { mimeType: 'application/json', UTI: 'public.json' })
  } finally {
    if (file.exists) file.delete()
  }
}

export function mergeBackup(backup: Backup) {
  for (const name of TABLE_NAMES) {
    const field = name === 'settings' ? 'key' : 'id'
    const existing = new Set(getRows<Record<string, unknown>>(name, true).map(row => row[field]))
    for (const row of backup.tables[name]) {
      if (existing.has(row[field])) continue
      putRow(name, row, true)
      existing.add(row[field])
    }
  }
}

export async function pickBackup() {
  const result = await getDocumentAsync({ type: ['application/json', 'public.json'], copyToCacheDirectory: true })
  if (result.canceled) return
  const file = new File(result.assets[0].uri)
  const backup = parseNativeBackup(await file.text())
  const count = TABLE_NAMES.reduce((sum, name) => sum + backup.tables[name].length, 0)
  Alert.alert('Importar backup', count + ' registros. A mesclagem preserva o que já existe neste aparelho.', [
    { text: 'Cancelar', style: 'cancel' },
    { text: 'Mesclar', onPress: () => mergeBackup(backup) },
  ])
}
