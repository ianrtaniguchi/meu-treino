import { useEffect, useState } from 'react'
import { router } from 'expo-router'
import { DEFAULT_PERSONAS, fetchAssistantPersonas } from '../../src/lib/assistant'
import { useAccount } from '../src/firebase'
import { workerUrl } from '../src/nativeWorker'
import { setDeviceValue, deviceValue } from '../src/store'
import { Action, Card, Label, Page } from '../src/ui'

export default function Personas() {
  const [list, setList] = useState(DEFAULT_PERSONAS)
  const { user } = useAccount()
  const active = deviceValue('persona', 'jarvis')
  useEffect(() => {
    let ignore = false
    if (user) void fetchAssistantPersonas({ workerUrl }).then(personas => {
      if (!ignore && personas.length) setList(personas)
    }).catch(() => undefined)
    return () => { ignore = true }
  }, [user])
  return <Page title="Escolha o agente">
    {list.map(persona => <Card key={persona.id}>
      <Label muted>{persona.quando_usar}</Label>
      <Action label={persona.nome} primary={active === persona.id} onPress={() => {
        setDeviceValue('persona', persona.id)
        router.back()
      }} />
    </Card>)}
  </Page>
}
