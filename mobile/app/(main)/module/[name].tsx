import { useLocalSearchParams } from 'expo-router'
import { ModuleScreen } from '../../../src/Modules'

export default function ModuleRoute() {
  const { name } = useLocalSearchParams<{ name: string }>()
  return <ModuleScreen key={name} name={name ?? ''} />
}
