import { OWNER_UID } from '../../src/assistantConfig'
import { getMainNavTabsSettingKey, normalizeMainNavTabs } from '../../src/lib/navigation'
import { getRows } from './store'

export const tabLabels = {
  hoje: 'Hoje', treino: 'Treino', dieta: 'Dieta', corpo: 'Corpo', noticias: 'Notícias',
  faculdade: 'Faculdade', gastos: 'Gastos', onibus: 'Ônibus', config: 'Config', assistente: 'Assistente',
} as const

export type Tab = keyof typeof tabLabels

export function getNav(uid?: string) {
  const settings = getRows<{ key: string; value: unknown }>('settings')
  const scope = getMainNavTabsSettingKey(uid)
  const saved = settings.find(row => row.key === scope) ?? settings.find(row => row.key === 'mainNavTabs')
  return normalizeMainNavTabs(saved?.value, uid)
}

export function privateTab(tab: Tab, uid?: string) {
  return (tab === 'gastos' || tab === 'faculdade' || tab === 'noticias') && uid !== OWNER_UID
}
