import { Alert } from 'react-native'
import { getDocumentAsync } from 'expo-document-picker'
import { File, Paths } from 'expo-file-system'
import { shareAsync } from 'expo-sharing'
import { parseBackup } from '../../src/data/backup'
import { LOCK_SETTING_KEYS } from '../../src/lib/lock'
import { TABLE_NAMES, type Backup } from '../../src/data/types'
import { deviceValue, getScope, getRows, importRows, setDeviceValue, uid } from './store'

type Snapshot = { id: string; label: string; backup: Backup }
const privateSetting = (key: string) => LOCK_SETTING_KEYS.has(key) || /^(lock|assistantHistory|sync|moodleToken)/i.test(key)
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
  return parseBackup(contents)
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

export function mergeBackup(backup: Backup, replace = false) {
  if (replace) saveSnapshot('Segurança · Antes de substituir')
  importRows(backup, replace, privateSetting)
}

export async function pickBackup() {
  const result = await getDocumentAsync({ type: ['application/json', 'public.json'], copyToCacheDirectory: true })
  if (result.canceled) return
  const file = new File(result.assets[0].uri)
  const owner = getScope()
  let backup: Backup
  try {
    backup = parseNativeBackup(await file.text())
    const invalid = TABLE_NAMES.some(table => backup.tables[table].some(row => {
      const id = row[table === 'settings' ? 'key' : 'id']
      return !id || id.includes('/')
    }))
    if (invalid) throw new Error('Identificador inválido no backup.')
  } finally { if (file.exists) file.delete() }
  const count = TABLE_NAMES.reduce((sum, name) => sum + backup.tables[name].length, 0)
  Alert.alert('Importar backup', count + ' registros. A mesclagem preserva o que já existe neste aparelho.', [
    { text: 'Cancelar', style: 'cancel' },
    { text: 'Mesclar', onPress: () => { if (getScope() === owner) mergeBackup(backup) } },
    { text: 'Substituir', style: 'destructive', onPress: () => Alert.alert('Substituir dados locais?', 'Um snapshot de segurança será criado antes de substituir os dados deste aparelho.', [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Substituir dados locais', style: 'destructive', onPress: () => { if (getScope() === owner) mergeBackup(backup, true) } },
    ]) },
  ])
}
