import { router } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Alert, AppState, FlatList, Image, Pressable, StyleSheet, View } from 'react-native'
import Ionicons from '@expo/vector-icons/Ionicons'
import { AudioModule, RecordingPresets, setAudioModeAsync, useAudioPlayer, useAudioRecorder, useAudioRecorderState } from 'expo-audio'
import { File, Paths } from 'expo-file-system'
import * as ImagePicker from 'expo-image-picker'
import { impactAsync, ImpactFeedbackStyle } from 'expo-haptics'
import { applyConfirmedDraft, clearAssistantHistory, confirmCalendarCard, containsSensitiveFinancialMessage, DEFAULT_PERSONAS,
  fetchAssistantLocalModels, loadAssistantHistory, saveAssistantHistory, sendAssistantTurn, type AssistantDraft, type ChatTurnMessage,
} from '../../src/lib/assistant'
import { ChatText } from './ChatText'
import { formatCents } from '../../src/lib/expenses'
import { nativePhoto, nativeSuggestions } from './assistantData'
import { analyzeVideo } from './video'
import { useIrisRecognition } from './iris'
import { irisWakeCommand, runIrisConversation } from '../../src/lib/irisConversation'
import { OWNER_UID } from '../../src/assistantConfig'
import { useAccount } from './firebase'
import { workerRequest, workerUrl } from './nativeWorker'
import { deviceValue, getScope, setDeviceValue, uid } from './store'
import { Action, Card, Field, Label, useTheme } from './ui'

const logo = require('../../assets/branding/logo-transparent.png')
const starters = ['Resuma meu treino da semana', 'Como está minha dieta hoje?', 'Mostre a evolução do meu peso']
const unavailable = new Set(['create_push_reminder', 'list_push_reminders', 'cancel_push_reminder'])

const nativeChatFetch: typeof fetch = async (input, init) => {
  let body = init?.body
  if (typeof body === 'string') {
    const payload = JSON.parse(body)
    if (Array.isArray(payload.tools)) {
      payload.tools = payload.tools.filter((tool: { function?: {name?: string} }) => !unavailable.has(tool.function?.name ?? ''))
      body = JSON.stringify(payload)
    }
  }
  return fetch(input, { ...init, body })
}

export function Assistant({ onAccount }: { onAccount: () => void }) {
  const account = useAccount()
  return <Conversation key={account.user?.uid ?? 'guest'} onAccount={onAccount} />
}

function Conversation({ onAccount }: { onAccount: () => void }) {
  const { user, ready } = useAccount()
  const c = useTheme()
  const [messages, setMessages] = useState<ChatTurnMessage[]>([])
  const [input, setInput] = useState('')
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [retry, setRetry] = useState('')
  const [photo, setPhoto] = useState<ImagePicker.ImagePickerAsset | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [suggestions, setSuggestions] = useState(starters)
  const [localModel, setLocalModel] = useState<string | undefined>()
  const [irisStatus, setIrisStatus] = useState('')
  const irisSession = useRef<AbortController | null>(null)
  const listenForIris = useIrisRecognition()
  const [playing, setPlaying] = useState<string | null>(null)
  const active = useRef(true)
  const busy = useRef(false)
  const list = useRef<FlatList<ChatTurnMessage>>(null)
  const recording = useAudioRecorder(RecordingPresets.HIGH_QUALITY)
  const recordingState = useAudioRecorderState(recording)
  const player = useAudioPlayer(null)
  const playingFile = useRef<File | null>(null)
  const scope = user?.uid ?? 'guest'
  const persona = deviceValue('persona', 'jarvis')
  const selected = DEFAULT_PERSONAS.find(item => item.id === persona) ?? DEFAULT_PERSONAS[0]

  useEffect(() => {
    active.current = true
    let keep = true
    void loadAssistantHistory(user?.uid).then(history => {
      if (keep) { setMessages(history); setLoaded(true) }
    }).catch(() => {
      if (keep) { setError('O histórico local não pôde ser lido.'); setLoaded(true) }
    })
    return () => {
      keep = false
      active.current = false
      irisSession.current?.abort()
      if (playingFile.current?.exists) playingFile.current.delete()
    }
  }, [user?.uid])

  useEffect(() => {
    let active = true
    if (user) void nativeSuggestions(user.uid).then(next => {
      if (active && next.length) setSuggestions(next)
    }).catch(() => undefined)
    const lifecycle = AppState.addEventListener('change', state => {
      if (state === 'background') irisSession.current?.abort()
    })
    return () => { active = false; lifecycle.remove() }
  }, [user])

  const scrollToEnd = useCallback(() => list.current?.scrollToEnd({ animated: true }), [])
  const sameAccount = () => active.current && getScope() === scope

  const scopedFetch: typeof fetch = async (input, init) => {
    if (!sameAccount()) throw new Error('A sessão mudou. Entre novamente para conversar.')
    const response = await nativeChatFetch(input, init)
    if (!sameAccount()) throw new Error('A sessão mudou. Entre novamente para conversar.')
    return response
  }

  async function persist(next: ChatTurnMessage[]) {
    if (!sameAccount()) return
    setMessages(next)
    await saveAssistantHistory(next, user?.uid)
  }

  function fail(reason: unknown) {
    if (sameAccount()) setError(reason instanceof Error ? reason.message : String(reason))
  }

  async function speak(message: { id: string; content: string }, voice = selected.fish_voice_id) {
    if (playing === message.id) {
      player.pause()
      setPlaying(null)
      return
    }
    const token = await user?.getIdToken()
    if (!token) throw new Error('Entre na sua conta para usar a voz do Assistente.')
    const response = await fetch(workerUrl + '/tts', {
      method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: message.content.slice(0, 2500), voiceId: voice }),
    })
    if (!response.ok) throw new Error('A voz do Assistente está indisponível (' + response.status + ').')
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (!sameAccount()) return
    const audio = new File(Paths.cache, 'assistente-' + uid() + '.mp3')
    audio.write(bytes)
    player.pause()
    const before = playingFile.current
    playingFile.current = audio
    await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true })
    player.replace(audio.uri)
    player.play()
    if (before?.exists) before.delete()
    setPlaying(message.id)
  }

  async function send(value: string) {
    const text = value.trim()
    const attachment = photo
    if (attachment && localModel) { setError('Selecione o modo Nuvem para analisar uma foto.'); return }
    if (busy.current || irisSession.current || recording.isRecording || !loaded || (!text && !attachment)) return
    if (!user) { onAccount(); return }
    if (containsSensitiveFinancialMessage(text)) { setError('Não envie números de cartão, banco ou conta ao Assistente.'); return }
    if (attachment && text.length > 500) { setError('Envie até 500 caracteres junto da foto.'); return }
    busy.current = true
    setStatus('Pensando…')
    setError('')
    setRetry('')
    setInput('')
    const prior = messages
    const question: ChatTurnMessage = { id: uid(), role: 'user', content: text || 'Analise esta foto.', unrestricted: Boolean(localModel), createdAt: Date.now() }
    setMessages([...prior, question])
    try {
      let reply: ChatTurnMessage
      if (attachment) {
        const analysis = attachment.type === 'video'
          ? { content: await analyzeVideo(attachment.uri, text), dataSent: ['4 frames do vídeo'] }
          : await nativePhoto(attachment, text, user.uid === OWNER_UID)
        reply = { id: uid(), role: 'assistant', ...analysis, createdAt: Date.now() }
        setPhoto(null)
      } else {
        reply = await sendAssistantTurn(text, prior, {
          userUid: user.uid, workerUrl, personaId: persona, temperature: selected.temperatura,
          unrestricted: Boolean(localModel), localModel,
          fetcher: scopedFetch, getToken: () => user.getIdToken(), onStatus: setStatus,
        })
      }
      await persist([...prior, question, reply])
      await impactAsync(ImpactFeedbackStyle.Light)
      if (!localModel && deviceValue('autoTts', false)) await speak(reply).catch(fail)
    } catch (reason) {
      if (sameAccount()) {
        setMessages(prior)
        setRetry(text)
        fail(reason)
      }
    } finally {
      busy.current = false
      setStatus('')
    }
  }

  async function startIris(waitForName: boolean) {
    if (irisSession.current) { irisSession.current.abort(); return }
    if (!user || busy.current || localModel || recording.isRecording) return
    const controller = new AbortController()
    irisSession.current = controller
    setError('')
    setIrisStatus(waitForName ? 'Aguardando “Iris”…' : 'Iris está ouvindo…')
    player.pause()
    setPlaying(null)
    try {
      let first = ''
      if (waitForName) {
        let recognized: string | null = null
        while (!controller.signal.aborted) {
          const heard = await listenForIris(controller.signal)
          if (!heard) return
          recognized = irisWakeCommand(heard)
          if (recognized !== null) break
        }
        first = recognized ?? ''
      }
      await runIrisConversation(controller.signal, {
        listen: () => {
          setIrisStatus('Iris está ouvindo…')
          return listenForIris(controller.signal)
        },
        reply: async text => {
          if (!sameAccount()) return null
          setIrisStatus('Iris está pensando…')
          const previous = await loadAssistantHistory(user.uid)
          const iris = DEFAULT_PERSONAS.find(item => item.id === 'iris')
          const reply = await sendAssistantTurn(text, previous, {
            userUid: user.uid, workerUrl, personaId: 'iris', temperature: iris?.temperatura,
            fetcher: scopedFetch, getToken: () => user.getIdToken(),
          })
          if (!sameAccount() || controller.signal.aborted) return null
          await persist([...previous, { id: uid(), role: 'user', content: text, createdAt: Date.now() }, reply])
          return reply
        },
        speak: async reply => {
          setIrisStatus('Iris está respondendo…')
          await speak(reply, DEFAULT_PERSONAS.find(item => item.id === 'iris')?.fish_voice_id)
          await new Promise<void>(resolve => {
            const subscription = player.addListener('playbackStatusUpdate', current => {
              if (current.didJustFinish) finish()
            })
            const timer = setTimeout(finish, 150_000)
            controller.signal.addEventListener('abort', finish, { once: true })
            function finish() {
              subscription.remove()
              clearTimeout(timer)
              controller.signal.removeEventListener('abort', finish)
              resolve()
            }
          })
          setPlaying(null)
        },
      }, first)
    } catch (reason) {
      if (!controller.signal.aborted) fail(reason)
    } finally {
      irisSession.current = null
      player.pause()
      setIrisStatus('')
    }
  }

  async function chooseModel() {
    if (busy.current || irisSession.current) return
    try {
      const models = await fetchAssistantLocalModels({ workerUrl })
      if (!models.length) throw new Error('Nenhum modelo encontrado no LM Studio.')
      Alert.alert('Modelo de conversa', undefined, [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Nuvem · Groq', onPress: () => setLocalModel(undefined) },
        ...models.map(model => ({ text: model.name, onPress: () => setLocalModel(model.key) })),
      ])
    } catch (reason) { fail(reason) }
  }

  async function choosePhoto(camera: boolean, video = false) {
    try {
      if (camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
        throw new Error('Permita o acesso à câmera nos Ajustes do iPhone.')
      }
      const options: ImagePicker.ImagePickerOptions = { mediaTypes: [video ? 'videos' : 'images'], quality: 0.55, videoMaxDuration: 30 }
      const result = await (camera ? ImagePicker.launchCameraAsync(options) : ImagePicker.launchImageLibraryAsync(options))
      if (!result.canceled) setPhoto(result.assets[0])
    } catch (reason) { fail(reason) }
  }

  async function toggleRecording() {
    if (busy.current) return
    if (!user) { onAccount(); return }
    try {
      if (!recording.isRecording) {
        if (!(await AudioModule.requestRecordingPermissionsAsync()).granted) throw new Error('Permita o microfone nos Ajustes do iPhone.')
        await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true })
        await recording.prepareToRecordAsync()
        recording.record({ forDuration: 60 })
        return
      }
      await recording.stop()
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true })
      if (!recording.uri) return
      setStatus('Transcrevendo…')
      const audio = new File(recording.uri)
      const form = new FormData()
      form.append('file', audio, 'gravacao.m4a')
      try {
        const result = await workerRequest<{ text: string }>('/transcribe', form)
        if (sameAccount()) setInput(previous => [previous, result.text].filter(Boolean).join(' '))
      } finally {
        if (audio.exists) audio.delete()
      }
    } catch (reason) { fail(reason) } finally { setStatus('') }
  }

  async function resolveDraft(message: ChatTurnMessage, draft: AssistantDraft, confirm: boolean) {
    if (busy.current || !sameAccount()) return
    busy.current = true
    try {
      if (confirm) await applyConfirmedDraft(draft)
      await persist(messages.map(item => item.id !== message.id ? item : {
        ...item, drafts: item.drafts?.map(value => value.id === draft.id ?
          { ...value, status: confirm ? 'confirmed' : 'discarded' } : value),
      }))
    } catch (reason) { fail(reason) } finally { busy.current = false }
  }

  return <View style={[styles.screen, { backgroundColor: c.bg }]}>
    <View style={styles.heading}>
      <View style={{ flex: 1 }}>
        <Label size={30}>Assistente</Label>
        <Label muted size={14}>{selected.nome}{localModel ? ' · LM Studio' : ''}</Label>
      </View>
      <Icon name="person-circle-outline" label="Escolher persona" onPress={() => router.push('/personas')} />
      <Icon name={deviceValue('autoTts', false) ? 'volume-high-outline' : 'volume-mute-outline'} label="Alternar voz automática"
        onPress={() => setDeviceValue('autoTts', !deviceValue('autoTts', false))} />
      <Icon name="ellipsis-horizontal" label="Opções da conversa" onPress={() => Alert.alert('Conversa', undefined, [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Configurações', onPress: onAccount },
        { text: 'Escolher modelo local', onPress: () => void chooseModel() },
        ...(localModel ? [{ text: 'Voltar à nuvem', onPress: () => setLocalModel(undefined) }] : []),
        ...(user?.uid === OWNER_UID ? [{ text: 'Publicações · Zernio', onPress: () => router.push('/publicacoes') }] : []),
        { text: 'Limpar histórico', style: 'destructive', onPress: () => {
          if (!busy.current) void clearAssistantHistory(user?.uid).then(() => setMessages([])).catch(fail)
        } },
      ])} />
    </View>
    <FlatList ref={list} data={messages} keyExtractor={item => item.id} contentContainerStyle={styles.list}
      keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" onContentSizeChange={scrollToEnd}
      ListEmptyComponent={<View style={styles.empty}>
        <Image source={logo} style={{ width: 86, height: 86 }} resizeMode="contain" accessibilityIgnoresInvertColors />
        <Label size={24}>{ready && loaded ? 'Como posso ajudar?' : 'Abrindo a conversa…'}</Label>
        {user ? suggestions.map(item => <Action key={item} label={item} onPress={() => void send(item)} />) :
          ready && <Action primary label="Entrar para conversar" onPress={onAccount} />}
      </View>}
      renderItem={({ item }) => <View style={{ gap: 8, alignSelf: item.role === 'user' ? 'flex-end' : 'stretch', maxWidth: '100%' }}>
        <Card><ChatText content={item.content} /></Card>
        {item.role === 'assistant' && !item.unrestricted && <Icon name={playing === item.id ? 'pause-outline' : 'volume-medium-outline'}
          label={playing === item.id ? 'Pausar voz' : 'Ouvir resposta'} onPress={() => void speak(item).catch(fail)} />}
        {item.drafts?.filter(draft => draft.kind !== 'expense' || user?.uid === OWNER_UID).map(draft => <Card key={draft.id}>
          <Label>{draft.kind === 'meal' ? draft.items.map(food => food.name).join(', ') :
            draft.kind === 'routine' ? draft.name : draft.kind === 'event' ? draft.title :
            draft.kind === 'body' ? 'Peso ' + draft.weight + ' kg' : 'Gasto · ' + draft.category}</Label>
          {draft.kind === 'meal' && <>
            <Label muted>{draft.date} · {draft.mealType}</Label>
            {draft.items.map((food, index) => <Label key={index} muted>{food.name} · {food.qty} · {Math.round(food.kcal)} kcal</Label>)}
          </>}
          {draft.kind === 'event' && <Label muted>{new Date(draft.startAt).toLocaleString('pt-BR')}{draft.location ? ' · ' + draft.location : ''}</Label>}
          {draft.kind === 'routine' && <Label muted>{draft.exerciseNames.join(' · ')}</Label>}
          {draft.kind === 'expense' && <Label muted>{formatCents(draft.amountCents)} · {draft.date}{draft.merchantNote ? ' · ' + draft.merchantNote : ''}</Label>}
          {draft.status === 'pending' ? <>
            <Action primary label="Confirmar" onPress={() => void resolveDraft(item, draft, true)} />
            <Action label="Descartar" onPress={() => void resolveDraft(item, draft, false)} />
          </> : <Label muted>{draft.status === 'confirmed' ? 'Confirmado' : 'Descartado'}</Label>}
        </Card>)}
        {item.calendarCards?.map(card => <Card key={card.id}>
          <Label>{card.event.titulo}</Label><Label muted>{card.event.inicio}</Label>
          {card.status === 'pending_confirmation' && <Action label="Confirmar exclusão" onPress={() => {
            void confirmCalendarCard(card, { workerUrl }).then(updated => persist(messages.map(message =>
              message.id === item.id ? { ...message, calendarCards: message.calendarCards?.map(entry => entry.id === card.id ? { ...entry, status: 'confirmed', event: updated ?? entry.event } : entry) } : message,
            ))).catch(fail)
          }} />}
        </Card>)}
      </View>} />
    {user && !localModel && <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 10 }}>
      <Action label={irisStatus ? 'Encerrar Iris' : 'Conversar com Iris'} onPress={() => void startIris(false)} disabled={!!status || !!photo || recordingState.isRecording} />
      {!irisStatus && <Action label="Aguardar “Iris”" onPress={() => void startIris(true)} disabled={!!status || !!photo || recordingState.isRecording} />}
    </View>}
    {irisStatus ? <Label muted>{irisStatus}</Label> : null}
    {(status || error) ? <View style={{ paddingHorizontal: 14, gap: 6 }} accessibilityLiveRegion="polite">
      <Label muted>{status || error}</Label>
      {retry && !status && <Action label="Tentar novamente" onPress={() => void send(retry)} />}
    </View> : null}
    {photo && <View style={[styles.composer, { alignItems: 'center' }]}>
      {photo.type !== 'video' && <Image source={{ uri: photo.uri }} style={{ width: 48, height: 48, borderRadius: 8 }} />}
      <Label>{photo.type === 'video' ? 'Vídeo pronto para enviar' : 'Foto pronta para enviar'}</Label>
      <Icon name="close" label="Remover foto" onPress={() => setPhoto(null)} />
    </View>}
    <View style={styles.composer}>
      <Icon name="add-circle-outline" label="Adicionar anexo" disabled={!!irisStatus || Boolean(localModel)} onPress={() => Alert.alert('Adicionar anexo', undefined, [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Galeria', onPress: () => void choosePhoto(false) },
        { text: 'Câmera', onPress: () => void choosePhoto(true) },
        { text: 'Vídeo da galeria', onPress: () => void choosePhoto(false, true) },
      ])} />
      <Field accessibilityLabel="Mensagem" placeholder="Pergunte ao Assistente" multiline value={input}
        maxLength={photo ? 500 : 6000} onChangeText={setInput} style={{ flex: 1, maxHeight: 130 }} />
      <Icon name={recordingState.isRecording ? 'stop-circle-outline' : 'mic-outline'}
        label={recordingState.isRecording ? 'Parar gravação' : 'Gravar mensagem'} disabled={!!irisStatus || Boolean(localModel)} onPress={() => void toggleRecording()} />
      <Icon name="arrow-up-circle" label="Enviar mensagem" disabled={(!input.trim() && !photo) || !!status || !!irisStatus || recordingState.isRecording}
        onPress={() => void send(input)} />
    </View>
  </View>
}

function Icon({ name, label, onPress, disabled }: {
  name: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; disabled?: boolean
}) {
  const c = useTheme()
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} disabled={disabled}
    style={({ pressed }) => ({ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', opacity: pressed || disabled ? 0.45 : 1 })}>
    <Ionicons name={name} size={25} color={c.accent} />
  </Pressable>
}

const styles = StyleSheet.create({
  screen: { flex: 1, width: '100%', maxWidth: 740, alignSelf: 'center' },
  heading: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingBottom: 10 },
  list: { padding: 14, gap: 12, flexGrow: 1 },
  empty: { alignItems: 'center', justifyContent: 'center', flex: 1, gap: 12 },
  composer: { flexDirection: 'row', alignItems: 'flex-end', paddingHorizontal: 6, paddingVertical: 8 },
})
