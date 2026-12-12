import { router } from 'expo-router'
import { getMainNavTabsSettingKey, normalizeMainNavTabs } from '../../src/lib/navigation'
import { deviceValue, getRows, setDeviceValue } from './store'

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

export function getStartTab(): 'hoje' | 'assistente' {
  const preference = deviceValue<string>('startTab', 'hoje')
  return preference === 'assistente' || preference === 'assistant' ? 'assistente' : 'hoje'
}

export function saveStartTab(tab: ReturnType<typeof getStartTab>) {
  setDeviceValue('startTab', tab)
}

export function rootTab(tab?: string) {
  return tab === 'hoje' || tab === 'assistente' || tab === 'config' ? tab : undefined
}

export function navigateTab(tab: Tab) {
  if (tab === 'hoje' || tab === 'assistente' || tab === 'config') {
    router.navigate({ pathname: '/', params: { tab } })
  } else {
    router.navigate({ pathname: '/module/[name]', params: { name: tab } })
  }
}
