import { useLocalSearchParams } from 'expo-router'
import { Assistant } from '../../src/Assistant'
import { Account } from '../../src/Account'
import { Dashboard } from '../../src/Dashboard'
import { getStartTab, navigateTab, rootTab } from '../../src/nav'
import { useState } from 'react'

export default function Home() {
  const { tab } = useLocalSearchParams<{ tab?: string }>()
  const [startTab] = useState(getStartTab)
  const active = rootTab(tab) ?? startTab
  if (active === 'assistente') return <Assistant onAccount={() => navigateTab('config')} />
  if (active === 'config') return <Account />
  return <Dashboard openAssistant={() => navigateTab('assistente')} />
}
