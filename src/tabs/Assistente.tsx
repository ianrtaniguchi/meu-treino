import { useLiveQuery } from 'dexie-react-hooks'
import { useContext, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { OWNER_UID } from '../assistantConfig'
import { AssistantMarkdown } from '../lib/assistantMarkdown'
import { uid } from '../data/db'
import { ChromeNavContext, PromptTitle } from '../components/TerminalChrome'
import { useUi } from '../components/ui'
import { dayTotals } from '../data/stats'
import { useSyncStatus } from '../hooks'
import { formatCents } from '../lib/expenses'
import {
  applyConfirmedDraft,
  cancelPushReminderCard,
  clearAssistantHistory,
  confirmCalendarCard,
  containsSensitiveFinancialMessage,
  DEFAULT_PERSONAS,
  fetchAssistantPersonas,
  getSelectedPersonaId,
  loadAssistantHistory,
  saveAssistantHistory,
  sendAssistantTurn,
  setSelectedPersonaId,
  type AssistantDraft,
  type AssistantPersona,
  type CalendarCardItem,
  type ChatTurnMessage,
  type EventDraft,
  type ExpenseDraft,
  type MealDraft,
  type PushReminderCardItem,
} from '../lib/assistant'
import {
  analyzeAssistantPhoto,
  extractVideoFrames,
  fetchAssistantSuggestions,
} from '../lib/assistantMedia'
import Icon from '../components/Icons'
import { useTheme } from '../lib/theme'
import {
  startAudioRecording,
  transcribeAudioClip,
  type ActiveAudioRecorder,
} from '../lib/audioRecorder'
import {
  clearAssistantTtsCache,
  getAudioContextClass,
  isAutoTtsEnabled,
  setAutoTtsEnabled,
  speakAssistantMessage,
  stopAssistantSpeech,
} from '../lib/assistantTts'
import {
  recordIrisTurn,
  runIrisConversation,
  supportsIrisWake,
  waitForIris,
  type IrisReply,
} from '../lib/irisConversation'

const MEAL_LABELS: Record<string, string> = {
  cafe: 'café da manhã',
  almoco: 'almoço',
  jantar: 'jantar',
  lanche: 'lanche',
}

export type AssistantRetryPayload =
  | { kind: 'text'; text: string; userMsg: ChatTurnMessage; priorHistory: ChatTurnMessage[] }
  | { kind: 'photo'; file: File; text: string; userMsg: ChatTurnMessage; priorHistory: ChatTurnMessage[] }
  | {
      kind: 'video'
      file: File
      frames: Blob[]
      text: string
      userMsg: ChatTurnMessage
      priorHistory: ChatTurnMessage[]
    }

export interface AssistantFailedTurn {
  id: string
  message: string
  retryPayload: AssistantRetryPayload
}

export function formatAssistantErrorMessage(raw: unknown): string {
  const text = (raw instanceof Error ? raw.message : String(raw ?? '')).trim()
  const cleaned = text.replace(/^error:\s*/i, '').trim()
  if (!cleaned) {
    return 'Não foi possível obter resposta do assistente. Tente novamente.'
  }
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1)
}

export function mergeVisibleMessages(
  history: ChatTurnMessage[],
  pendingUserMsg: ChatTurnMessage | null,
): ChatTurnMessage[] {
  if (!pendingUserMsg) return history
  if (history.some((m) => m.id === pendingUserMsg.id)) return history
  return [...history, pendingUserMsg]
}

export function computeIsNearBottom(
  metrics: { scrollHeight: number; scrollTop: number; clientHeight: number },
  threshold = 72,
): boolean {
  return metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight <= threshold
}

function fallbackSuggestions(now = new Date(), workoutLogged = false, _mealsLogged = 0): string[] {
  const hour = now.getHours()
  if (hour < 10) return ['Vou treinar agora', 'Registrar meu café', 'Criar lembrete de água', 'Como está meu peso?']
  if (hour < 15) return ['Vou registrar meu almoço', 'Quanto falta de proteína hoje?', workoutLogged ? 'Como foi meu treino hoje?' : 'Vou treinar agora', 'Criar lembrete de água']
  if (hour < 18) return ['Registrar meu lanche', 'Quanto falta de proteína hoje?', workoutLogged ? 'Revisar meu treino' : 'Vou treinar agora', 'Criar lembrete de treino']
  return ['Vou registrar meu jantar', workoutLogged ? 'Como foi meu treino hoje?' : 'Vou treinar agora', 'Quanto falta de proteína hoje?', 'Criar lembrete de amanhã']
}

export { AssistantMarkdown }

export function AssistantTypingBubble({ label = 'Pensando...' }: { label?: string }) {
  return (
    <div className="assistant-message-row assistant" data-testid="assistant-loading-row">
      <div
        className="assistant-bubble assistant assistant-typing-bubble"
        role="status"
        aria-live="polite"
        aria-label={label}
      >
        <div className="assistant-typing-dots" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
        <span className="assistant-typing-label">{label}</span>
      </div>
    </div>
  )
}

export function AssistantErrorBubble({
  message,
  onRetry,
  disabled = false,
}: {
  message: string
  onRetry?: () => void
  disabled?: boolean
}) {
  return (
    <div className="assistant-message-row assistant" data-testid="assistant-error-row">
      <div className="assistant-bubble assistant assistant-bubble-error" role="alert">
        <div className="assistant-error-text">{message}</div>
        {onRetry && (
          <div className="assistant-error-actions">
            <button
              type="button"
              className="assistant-retry-button"
              disabled={disabled}
              onClick={onRetry}
            >
              <Icon name="refresh" />
              <span>Tentar novamente</span>
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

export interface RunTextTurnParams {
  text: string
  userMsg: ChatTurnMessage
  priorHistory: ChatTurnMessage[]
  activeUid: string | null
  personaId?: string
  temperature?: number
  isRetry?: boolean
  signal?: AbortSignal
  inFlightRef: { current: boolean }
  onStart: (userMsg: ChatTurnMessage) => void
  onStatus: (status: string) => void
  onSuccess: (reply: ChatTurnMessage) => void
  onError: (failed: AssistantFailedTurn) => void
  onFinally: () => void
  saveHistory?: typeof saveAssistantHistory
  sendTurn?: typeof sendAssistantTurn
}

export async function runTextTurnWithGuard(params: RunTextTurnParams): Promise<boolean> {
  if (params.inFlightRef.current || params.signal?.aborted) return false
  params.inFlightRef.current = true
  params.onStart(params.userMsg)

  const saveFn = params.saveHistory ?? saveAssistantHistory
  const sendFn = params.sendTurn ?? sendAssistantTurn
  const nextHistory = params.priorHistory.some((m) => m.id === params.userMsg.id)
    ? params.priorHistory
    : [...params.priorHistory, params.userMsg]

  try {
    if (!params.isRetry) {
      await saveFn(nextHistory, params.activeUid)
    }
    if (params.signal?.aborted) return false
    const reply = await sendFn(params.text, params.priorHistory, {
      userUid: params.activeUid,
      personaId: params.personaId,
      temperature: params.temperature,
      onStatus: params.onStatus,
      signal: params.signal,
    })
    if (params.signal?.aborted) return false
    await saveFn([...nextHistory, reply], params.activeUid)
    if (params.signal?.aborted) return false
    params.onSuccess(reply)
    return true
  } catch (error) {
    if (params.signal?.aborted) return false
    params.onError({
      id: uid(),
      message: formatAssistantErrorMessage(error),
      retryPayload: {
        kind: 'text',
        text: params.text,
        userMsg: params.userMsg,
        priorHistory: params.priorHistory,
      },
    })
    return false
  } finally {
    params.inFlightRef.current = false
    params.onFinally()
  }
}

export default function Assistente() {
  const { toast, confirm } = useUi()
  const [theme, applyTheme] = useTheme()
  const { onNavigateTab } = useContext(ChromeNavContext)
  const syncStatus = useSyncStatus()
  const activeUid = syncStatus.user?.uid ?? null
  const isOwner = activeUid === OWNER_UID
  const history = useLiveQuery(
    () => loadAssistantHistory(activeUid),
    [activeUid],
    [] as ChatTurnMessage[],
  )

  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [loadingStatus, setLoadingStatus] = useState('Pensando...')
  const [pendingUserMsg, setPendingUserMsg] = useState<ChatTurnMessage | null>(null)
  const [failedTurn, setFailedTurn] = useState<AssistantFailedTurn | null>(null)
  const [err, setErr] = useState('')
  const [suggestions, setSuggestions] = useState<string[]>(() => fallbackSuggestions())
  const [selectedPhoto, setSelectedPhoto] = useState<File | null>(null)
  const [photoPreview, setPhotoPreview] = useState<string | null>(null)
  const [selectedVideo, setSelectedVideo] = useState<File | null>(null)
  const [videoPreview, setVideoPreview] = useState<string | null>(null)
  const [videoFrames, setVideoFrames] = useState<Blob[]>([])
  const [mediaMenuOpen, setMediaMenuOpen] = useState(false)
  const [online, setOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine !== false : true,
  )
  const [voiceState, setVoiceState] = useState<'idle' | 'recording' | 'transcribing'>('idle')
  const [recordSec, setRecordSec] = useState(0)
  const [autoTts, setAutoTts] = useState<boolean>(() => isAutoTtsEnabled())
  const [personas, setPersonas] = useState<AssistantPersona[]>(DEFAULT_PERSONAS)
  const [selectedPersonaId, setSelectedPersonaState] = useState<string>(() => getSelectedPersonaId())
  const [personaMenuOpen, setPersonaMenuOpen] = useState(false)
  const [personaMenuPos, setPersonaMenuPos] = useState<{ top: number; right: number; maxHeight: number }>({
    top: 64,
    right: 16,
    maxHeight: 420,
  })
  const personaTriggerRef = useRef<HTMLButtonElement | null>(null)
  const suggestionsRef = useRef<HTMLDivElement | null>(null)
  const activePersona = personas.find((p) => p.id === selectedPersonaId) ?? personas[0] ?? DEFAULT_PERSONAS[0]

  const updatePersonaMenuPosition = () => {
    if (!personaTriggerRef.current || typeof window === 'undefined') return
    const rect = personaTriggerRef.current.getBoundingClientRect()
    const menuWidth = Math.min(window.innerWidth - 24, 372)
    const desiredRight = Math.max(12, window.innerWidth - rect.right)
    const maxRight = Math.max(12, window.innerWidth - 12 - menuWidth)
    const top = Math.min(Math.max(12, window.innerHeight - 240), Math.max(12, rect.bottom + 8))
    const maxHeight = Math.max(200, Math.min(460, window.innerHeight - top - 16))
    setPersonaMenuPos({
      top,
      right: Math.min(desiredRight, maxRight),
      maxHeight,
    })
  }

  const togglePersonaMenu = () => {
    if (!personaMenuOpen) {
      updatePersonaMenuPosition()
    }
    setPersonaMenuOpen((prev) => !prev)
  }

  useEffect(() => {
    if (!personaMenuOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPersonaMenuOpen(false)
    }
    const onResize = () => updatePersonaMenuPosition()
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('resize', onResize)
    }
  }, [personaMenuOpen])

  const getPersonaGlyph = (id: string): string => {
    switch (id) {
      case 'jarvis':
        return '◈'
      case 'tatico':
        return '⚡'
      case 'genio':
        return '✦'
      case 'sabio':
        return '☉'
      case 'sombrio':
        return '◆'
      case 'classico':
        return '✒'
      case 'mita':
        return '♥'
      case 'kawaii':
        return '✿'
      default:
        return '●'
    }
  }

  useEffect(() => {
    if (!isOwner) return
    let cancelled = false
    void fetchAssistantPersonas()
      .then((list) => {
        if (!cancelled && list.length > 0) {
          setPersonas(list)
        }
      })
      .catch(() => {
        // mantém fallback local
      })
    return () => {
      cancelled = true
    }
  }, [isOwner])
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null)
  const [speakingStatus, setSpeakingStatus] = useState<'idle' | 'loading' | 'playing'>('idle')
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null)
  const [showScrollDown, setShowScrollDown] = useState(false)

  const inFlightRef = useRef<boolean>(false)
  const recorderRef = useRef<ActiveAudioRecorder | null>(null)
  const openingRecorder = useRef<AbortController | null>(null)
  const irisSession = useRef<AbortController | null>(null)
  const [irisStatus, setIrisStatus] = useState<string | null>(null)
  const canWakeIris = supportsIrisWake()
  const photoInputRef = useRef<HTMLInputElement | null>(null)
  const galleryInputRef = useRef<HTMLInputElement | null>(null)
  const videoInputRef = useRef<HTMLInputElement | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const messagesContainerRef = useRef<HTMLDivElement | null>(null)
  const isNearBottomRef = useRef<boolean>(true)
  const forceScrollOnNextUpdateRef = useRef<boolean>(false)
  const didInitialScrollRef = useRef<boolean>(false)
  const programmaticScrollUntilRef = useRef<number>(0)

  const displayMessages = mergeVisibleMessages(history, pendingUserMsg)

  const scrollToBottom = (behavior: ScrollBehavior = 'smooth') => {
    if (typeof window === 'undefined') return
    programmaticScrollUntilRef.current = Date.now() + (behavior === 'smooth' ? 460 : 90)
    window.requestAnimationFrame(() => {
      const el = messagesContainerRef.current
      if (!el) return
      if (typeof el.scrollTo === 'function') {
        el.scrollTo({ top: el.scrollHeight, behavior })
      } else {
        el.scrollTop = el.scrollHeight
      }
    })
  }

  const handleMessagesScroll = () => {
    const el = messagesContainerRef.current
    if (!el) return
    const near = computeIsNearBottom({
      scrollHeight: el.scrollHeight,
      scrollTop: el.scrollTop,
      clientHeight: el.clientHeight,
    })
    if (Date.now() < programmaticScrollUntilRef.current) {
      if (near) {
        isNearBottomRef.current = true
        setShowScrollDown(false)
      }
      return
    }
    isNearBottomRef.current = near
    setShowScrollDown(!near && (displayMessages.length > 0 || busy || Boolean(failedTurn)))
  }

  useEffect(() => {
    return () => {
      stopAssistantSpeech()
    }
  }, [])

  // Limpa pendingUserMsg automaticamente assim que o histórico persistido já incluir a mensagem
  useEffect(() => {
    if (pendingUserMsg && history.some((m) => m.id === pendingUserMsg.id)) {
      setPendingUserMsg(null)
    }
  }, [history, pendingUserMsg])

  const handleSpeakMessage = (msgId: string, content: string) => {
    if (irisSession.current) return
    if (speakingMsgId === msgId && speakingStatus !== 'idle') {
      stopAssistantSpeech()
      setSpeakingMsgId(null)
      setSpeakingStatus('idle')
      return
    }
    void speakAssistantMessage(
      msgId,
      content,
      {
        onLoading: () => {
          setSpeakingMsgId(msgId)
          setSpeakingStatus('loading')
        },
        onStart: () => {
          setSpeakingMsgId(msgId)
          setSpeakingStatus('playing')
        },
        onEnd: () => {
          setSpeakingMsgId(null)
          setSpeakingStatus('idle')
        },
        onError: (msg) => {
          setSpeakingMsgId(null)
          setSpeakingStatus('idle')
          setErr(formatAssistantErrorMessage(msg))
        },
      },
      isOwner
        ? {
            voiceId: activePersona.fish_voice_id || undefined,
            useRoboticDsp: activePersona.usar_dsp_robotico,
          }
        : undefined,
    )
  }

  const handleCopyMessage = async (msgId: string, content: string) => {
    const text = content.trim()
    if (!text) return
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text)
      } else if (typeof document !== 'undefined') {
        const ta = document.createElement('textarea')
        ta.value = text
        ta.style.position = 'fixed'
        ta.style.opacity = '0'
        document.body.appendChild(ta)
        ta.select()
        document.execCommand('copy')
        document.body.removeChild(ta)
      }
      setCopiedMsgId(msgId)
      setTimeout(() => {
        setCopiedMsgId((prev) => (prev === msgId ? null : prev))
      }, 1600)
    } catch {
      // ignora erro de permissão de clipboard
    }
  }

  const handleToggleAutoTts = () => {
    if (irisSession.current) return
    const next = !autoTts
    setAutoTts(next)
    setAutoTtsEnabled(next)
    if (!next && speakingStatus !== 'idle') {
      stopAssistantSpeech()
      setSpeakingMsgId(null)
      setSpeakingStatus('idle')
    }
    toast(next ? 'Voz JARVIS automática ativada' : 'Voz JARVIS automática desativada')
  }

  // Auto-scroll suave somente quando abre no fim, envia nova mensagem ou já está perto do fundo
  useEffect(() => {
    if (displayMessages.length === 0 && !busy && !failedTurn) {
      setShowScrollDown(false)
      return
    }
    if (!didInitialScrollRef.current) {
      didInitialScrollRef.current = true
      isNearBottomRef.current = true
      scrollToBottom('auto')
      return
    }
    if (forceScrollOnNextUpdateRef.current || isNearBottomRef.current) {
      forceScrollOnNextUpdateRef.current = false
      isNearBottomRef.current = true
      setShowScrollDown(false)
      scrollToBottom('smooth')
    }
  }, [displayMessages.length, busy, failedTurn?.id, suggestions.length])

  // Ajuste seguro para teclado virtual no mobile/PWA sem puxar a página para cima
  useEffect(() => {
    if (typeof window === 'undefined') return
    const vv = window.visualViewport
    let maxSeenHeight = vv ? vv.height : window.innerHeight
    let prevKeyboardOpen = false

    const updateViewportLayout = () => {
      const currentVvHeight = vv ? vv.height : window.innerHeight
      const currentVvOffsetTop = vv ? vv.offsetTop : 0
      if (currentVvHeight > maxSeenHeight) {
        maxSeenHeight = currentVvHeight
      }
      const keyboardOffset = Math.max(0, window.innerHeight - currentVvHeight - currentVvOffsetTop)
      const activeEl = document.activeElement
      const isComposerFocused = Boolean(
        activeEl && typeof (activeEl as Element).closest === 'function' && (activeEl as Element).closest('.assistant-composer'),
      )
      const isCoarsePointer =
        typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches
      const shrunkContentMode =
        isCoarsePointer && isComposerFocused && maxSeenHeight - currentVvHeight > 120
      const keyboardOpen = keyboardOffset > 40 || shrunkContentMode

      if (keyboardOffset > 40) {
        document.documentElement.style.setProperty('--assistant-vv-height', `${Math.round(currentVvHeight)}px`)
      } else {
        document.documentElement.style.removeProperty('--assistant-vv-height')
      }

      if (keyboardOpen) {
        document.documentElement.setAttribute('data-assistant-keyboard', 'open')
        document.documentElement.style.setProperty('--assistant-footer-bottom', '8px')
        if (window.scrollY > 0) {
          window.scrollTo(0, 0)
        }
        if (!prevKeyboardOpen && isNearBottomRef.current) {
          scrollToBottom('auto')
        }
      } else {
        document.documentElement.removeAttribute('data-assistant-keyboard')
        document.documentElement.style.removeProperty('--assistant-footer-bottom')
      }
      prevKeyboardOpen = keyboardOpen
    }

    updateViewportLayout()
    vv?.addEventListener('resize', updateViewportLayout)
    vv?.addEventListener('scroll', updateViewportLayout)
    window.addEventListener('resize', updateViewportLayout)
    document.addEventListener('focusin', updateViewportLayout)
    document.addEventListener('focusout', updateViewportLayout)
    return () => {
      vv?.removeEventListener('resize', updateViewportLayout)
      vv?.removeEventListener('scroll', updateViewportLayout)
      window.removeEventListener('resize', updateViewportLayout)
      document.removeEventListener('focusin', updateViewportLayout)
      document.removeEventListener('focusout', updateViewportLayout)
      document.documentElement.removeAttribute('data-assistant-keyboard')
      document.documentElement.style.removeProperty('--assistant-vv-height')
      document.documentElement.style.removeProperty('--assistant-footer-bottom')
    }
  }, [])

  useEffect(() => {
    const onStatus = () => setOnline(navigator.onLine !== false)
    window.addEventListener('online', onStatus)
    window.addEventListener('offline', onStatus)
    return () => {
      window.removeEventListener('online', onStatus)
      window.removeEventListener('offline', onStatus)
    }
  }, [])

  useEffect(() => {
    return () => {
      openingRecorder.current?.abort()
      recorderRef.current?.cancel()
      recorderRef.current = null
    }
  }, [])

  useEffect(() => {
    if (voiceState !== 'recording') {
      setRecordSec(0)
      return
    }
    const timer = window.setInterval(() => {
      setRecordSec((s) => s + 1)
    }, 1000)
    return () => window.clearInterval(timer)
  }, [voiceState])

  const canUse = Boolean(syncStatus.user && online)

  useEffect(() => {
    const stopWhenHidden = () => {
      if (document.hidden) irisSession.current?.abort()
    }
    const stopOnDisconnect = () => irisSession.current?.abort()
    document.addEventListener('visibilitychange', stopWhenHidden)
    window.addEventListener('offline', stopOnDisconnect)
    window.addEventListener('pagehide', stopOnDisconnect)
    return () => {
      document.removeEventListener('visibilitychange', stopWhenHidden)
      window.removeEventListener('offline', stopOnDisconnect)
      window.removeEventListener('pagehide', stopOnDisconnect)
      const session = irisSession.current
      irisSession.current = null
      if (session) {
        stopAssistantSpeech()
        session.abort()
      }
    }
    // A troca de conta encerra a sessão na limpeza deste efeito.
  }, [activeUid])

  useEffect(() => {
    setIrisStatus(null)
  }, [activeUid])

  useEffect(() => {
    if (!photoPreview) return
    return () => URL.revokeObjectURL(photoPreview)
  }, [photoPreview])

  useEffect(() => {
    if (!videoPreview) return
    return () => URL.revokeObjectURL(videoPreview)
  }, [videoPreview])

  useEffect(() => {
    if (!activeUid || !canUse) {
      setSuggestions(fallbackSuggestions())
      return
    }
    if (busy) return
    let active = true
    void fetchAssistantSuggestions(activeUid, {
      lastMessages: history.slice(-4).map((message) => ({
        role: message.role,
        content: message.content,
      })),
    })
      .then((items) => {
        if (active && items.length > 0) setSuggestions(items)
      })
      .catch(() => {
        if (!active) return
        setSuggestions((prev) => (prev.length > 0 ? prev : fallbackSuggestions()))
      })
    return () => {
      active = false
    }
  }, [activeUid, canUse, history.length, busy])

  const resetTextareaHeight = () => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto'
    }
  }

  const handlePhotoSelection = (file?: File) => {
    if (!file) return
    setSelectedVideo(null)
    setVideoPreview(null)
    setVideoFrames([])
    setSelectedPhoto(file)
    setPhotoPreview(URL.createObjectURL(file))
    setErr('')
    if (photoInputRef.current) photoInputRef.current.value = ''
    if (galleryInputRef.current) galleryInputRef.current.value = ''
  }

  const handleVideoSelection = async (file?: File) => {
    if (!file) return
    setMediaMenuOpen(false)
    setErr('')
    setSelectedPhoto(null)
    setPhotoPreview(null)
    try {
      const frames = await extractVideoFrames(file)
      setSelectedVideo(file)
      setVideoFrames(frames)
      setVideoPreview(URL.createObjectURL(frames[0]))
      if (videoInputRef.current) videoInputRef.current.value = ''
    } catch (error) {
      setSelectedVideo(null)
      setVideoPreview(null)
      setVideoFrames([])
      setErr(formatAssistantErrorMessage(error))
    }
  }

  const executePhotoRequest = async (
    file: File,
    text: string,
    userMessage: ChatTurnMessage,
    priorHistory: ChatTurnMessage[],
  ) => {
    if (inFlightRef.current || busy || !canUse || !activeUid) return
    inFlightRef.current = true
    setErr('')
    setFailedTurn(null)
    setPendingUserMsg(userMessage)
    setLoadingStatus('Analisando imagem...')
    isNearBottomRef.current = true
    forceScrollOnNextUpdateRef.current = true
    setBusy(true)

    try {
      const analysis = await analyzeAssistantPhoto(file, text)
      let draft: MealDraft | ExpenseDraft | EventDraft | null = null
      let replyText = analysis.message || 'Não consegui identificar dados suficientes para uma proposta.'

      if (analysis.intent === 'meal' && analysis.meal) {
        draft = {
          id: uid(),
          kind: 'meal',
          status: 'pending',
          date: analysis.meal.date,
          mealType: analysis.meal.type,
          items: analysis.meal.items,
        }
        replyText = 'Identifiquei uma refeição. Confira os alimentos e confirme para registrar.'
      } else if (analysis.intent === 'expense' && analysis.expense) {
        if (activeUid !== OWNER_UID) throw new Error('Propostas de Gastos estão disponíveis apenas para o proprietário.')
        draft = {
          id: uid(),
          kind: 'expense',
          status: 'pending',
          date: analysis.expense.date,
          amountCents: analysis.expense.amountCents,
          category: analysis.expense.category,
          merchantNote: analysis.expense.merchant,
        }
        replyText = 'Li os dados essenciais do comprovante. Confira e confirme para salvar; a imagem não fica no histórico.'
      } else if (analysis.intent === 'event' && analysis.event) {
        if (activeUid !== OWNER_UID) throw new Error('Propostas de Agenda estão disponíveis apenas para o proprietário.')
        draft = {
          id: uid(),
          kind: 'event',
          status: 'pending',
          title: analysis.event.title,
          startAt: analysis.event.startAt,
          endAt: analysis.event.endAt,
          location: analysis.event.location,
          description: analysis.event.description,
        }
        replyText = 'Identifiquei um compromisso. Revise os detalhes e confirme para criar o evento na agenda.'
      }

      const assistantMessage: ChatTurnMessage = {
        id: uid(),
        role: 'assistant',
        content: replyText,
        createdAt: Date.now(),
        dataSent: ['foto processada temporariamente no Worker'],
        drafts: draft ? [draft] : undefined,
      }
      await saveAssistantHistory([...priorHistory, userMessage, assistantMessage], activeUid)
      setPendingUserMsg(null)
      if (autoTts && assistantMessage.content.trim()) {
        handleSpeakMessage(assistantMessage.id, assistantMessage.content)
      }
      setInput('')
      resetTextareaHeight()
      setSelectedPhoto(null)
      setPhotoPreview(null)
    } catch (error) {
      setFailedTurn({
        id: uid(),
        message: formatAssistantErrorMessage(error),
        retryPayload: {
          kind: 'photo',
          file,
          text,
          userMsg: userMessage,
          priorHistory,
        },
      })
    } finally {
      inFlightRef.current = false
      setBusy(false)
      setLoadingStatus('Pensando...')
    }
  }

  const handleSendPhoto = async () => {
    if (!selectedPhoto || !canUse || busy || inFlightRef.current || !activeUid) return
    const text = input.trim()
    if (containsSensitiveFinancialMessage(text)) {
      setErr('Não envie números de cartão, banco ou conta ao assistente.')
      return
    }
    const userMessage: ChatTurnMessage = {
      id: `u-${uid()}`,
      role: 'user',
      content: text || 'Foto enviada para análise.',
      createdAt: Date.now(),
    }
    const priorHistory = [...history]
    setInput('')
    resetTextareaHeight()
    setSelectedPhoto(null)
    setPhotoPreview(null)
    await executePhotoRequest(selectedPhoto, text, userMessage, priorHistory)
  }

  const executeVideoRequest = async (
    file: File,
    frames: Blob[],
    text: string,
    userMessage: ChatTurnMessage,
    priorHistory: ChatTurnMessage[],
  ) => {
    if (inFlightRef.current || busy || !canUse || !activeUid) return
    inFlightRef.current = true
    setErr('')
    setFailedTurn(null)
    setPendingUserMsg(userMessage)
    setLoadingStatus('Analisando vídeo...')
    isNearBottomRef.current = true
    forceScrollOnNextUpdateRef.current = true
    setBusy(true)

    try {
      const images = await Promise.all(
        frames.map((frame) => {
          const url = URL.createObjectURL(frame)
          return new Promise<HTMLImageElement>((resolve, reject) => {
            const img = new Image()
            img.onload = () => resolve(img)
            img.onerror = () => reject(new Error('Não consegui preparar os frames do vídeo.'))
            img.src = url
          }).finally(() => URL.revokeObjectURL(url))
        }),
      )
      const columns = images.length <= 2 ? images.length : 2
      const rows = Math.ceil(images.length / columns)
      const cellWidth = 480
      const cellHeight = 270
      const canvas = document.createElement('canvas')
      canvas.width = cellWidth * columns
      canvas.height = cellHeight * rows
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('Não consegui montar os frames do vídeo.')
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      images.forEach((img, index) => {
        const x = (index % columns) * cellWidth
        const y = Math.floor(index / columns) * cellHeight
        const scale = Math.min(cellWidth / img.naturalWidth, cellHeight / img.naturalHeight)
        const width = img.naturalWidth * scale
        const height = img.naturalHeight * scale
        ctx.drawImage(img, x + (cellWidth - width) / 2, y + (cellHeight - height) / 2, width, height)
      })
      const collageBlob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', 0.78),
      )
      if (!collageBlob) throw new Error('Não consegui preparar o vídeo para análise.')
      const collage = new File([collageBlob], 'video-frames.jpg', { type: 'image/jpeg' })
      const analysis = await analyzeAssistantPhoto(
        collage,
        text || 'Analise estes frames extraídos de um vídeo.',
      )
      const assistantMessage: ChatTurnMessage = {
        id: uid(),
        role: 'assistant',
        content: analysis.message || 'Analisei os frames do vídeo.',
        createdAt: Date.now(),
        dataSent: ['3–5 frames do vídeo processados temporariamente'],
      }
      await saveAssistantHistory([...priorHistory, userMessage, assistantMessage], activeUid)
      setPendingUserMsg(null)
      if (autoTts && assistantMessage.content.trim()) {
        handleSpeakMessage(assistantMessage.id, assistantMessage.content)
      }
    } catch (error) {
      setFailedTurn({
        id: uid(),
        message: formatAssistantErrorMessage(error),
        retryPayload: {
          kind: 'video',
          file,
          frames,
          text,
          userMsg: userMessage,
          priorHistory,
        },
      })
    } finally {
      inFlightRef.current = false
      setBusy(false)
      setLoadingStatus('Pensando...')
    }
  }

  const handleSendVideo = async () => {
    if (!selectedVideo || videoFrames.length === 0 || !canUse || busy || inFlightRef.current || !activeUid) return
    const text = input.trim()
    const userMessage: ChatTurnMessage = {
      id: `u-${uid()}`,
      role: 'user',
      content: text || 'Vídeo enviado para análise.',
      createdAt: Date.now(),
    }
    const priorHistory = [...history]
    const framesSnapshot = [...videoFrames]
    const fileSnapshot = selectedVideo
    setInput('')
    resetTextareaHeight()
    setSelectedVideo(null)
    setVideoPreview(null)
    setVideoFrames([])
    await executeVideoRequest(fileSnapshot, framesSnapshot, text, userMessage, priorHistory)
  }

  const executeTextRequest = async (
    text: string,
    userMsg: ChatTurnMessage,
    priorHistory: ChatTurnMessage[],
    isRetry = false,
    irisSignal?: AbortSignal,
  ): Promise<ChatTurnMessage | null> => {
    if (inFlightRef.current || busy) return null
    let replyMessage: ChatTurnMessage | null = null
    await runTextTurnWithGuard({
      text,
      userMsg,
      priorHistory,
      activeUid,
      personaId: isOwner ? activePersona.id : undefined,
      temperature: isOwner ? activePersona.temperatura : undefined,
      isRetry,
      signal: irisSignal,
      inFlightRef,
      onStart: (msg) => {
        setErr('')
        setFailedTurn(null)
        setPendingUserMsg(msg)
        setLoadingStatus('Pensando...')
        isNearBottomRef.current = true
        forceScrollOnNextUpdateRef.current = true
        setBusy(true)
      },
      onStatus: (status) => setLoadingStatus(status),
      onSuccess: (reply) => {
        replyMessage = reply
        setPendingUserMsg(null)
        if (isNearBottomRef.current) {
          forceScrollOnNextUpdateRef.current = true
        }
        if (!irisSignal && autoTts && reply.content.trim()) {
          handleSpeakMessage(reply.id, reply.content)
        }
      },
      onError: (failed) => setFailedTurn(failed),
      onFinally: () => {
        if (irisSignal?.aborted) setPendingUserMsg(null)
        setBusy(false)
        setLoadingStatus('Pensando...')
      },
    })
    return replyMessage
  }

  const handleSend = async (promptText?: string, irisSignal?: AbortSignal): Promise<ChatTurnMessage | null> => {
    if (inFlightRef.current || busy || (irisSession.current && !irisSignal)) return null
    const text = (promptText ?? input).trim()
    if (!text) return null
    setErr('')

    if (containsSensitiveFinancialMessage(text)) {
      setErr('Não envie números de cartão, banco ou conta ao assistente.')
      return null
    }

    if (!online) {
      setErr('Sem conexão com a internet. O assistente funciona apenas online.')
      return null
    }
    if (!syncStatus.user) {
      setErr('Entre na sua conta na aba Configurações para autenticar no assistente.')
      return null
    }

    const priorHistory = irisSignal ? await loadAssistantHistory(activeUid) : [...history]
    if (irisSignal?.aborted) return null
    const userMsg: ChatTurnMessage = {
      id: `u-${uid()}`,
      role: 'user',
      content: text,
      createdAt: Date.now(),
    }

    setInput('')
    resetTextareaHeight()
    setMediaMenuOpen(false)
    return executeTextRequest(text, userMsg, priorHistory, false, irisSignal)
  }

  const handleRetry = async () => {
    if (!failedTurn || inFlightRef.current || busy || irisSession.current) return
    const payload = failedTurn.retryPayload
    if (payload.kind === 'text') {
      await executeTextRequest(payload.text, payload.userMsg, payload.priorHistory, true)
      return
    }
    if (payload.kind === 'photo') {
      await executePhotoRequest(payload.file, payload.text, payload.userMsg, payload.priorHistory)
      return
    }
    if (payload.kind === 'video') {
      await executeVideoRequest(
        payload.file,
        payload.frames,
        payload.text,
        payload.userMsg,
        payload.priorHistory,
      )
    }
  }

  const handleClear = async () => {
    if (busy || inFlightRef.current || irisSession.current) return
    if (displayMessages.length === 0 && !failedTurn) return
    if (!(await confirm('Limpar todo o histórico local de conversa com o assistente?', 'limpar', false))) return
    stopAssistantSpeech()
    clearAssistantTtsCache()
    setSpeakingMsgId(null)
    setSpeakingStatus('idle')
    setPendingUserMsg(null)
    setFailedTurn(null)
    await clearAssistantHistory(activeUid)
    setErr('')
    toast('Histórico do assistente limpo')
  }

  const handleConfirmDraft = async (msgId: string, draft: AssistantDraft) => {
    try {
      const limitAlerts = await applyConfirmedDraft(draft)
      const updated = history.map((m) => {
        if (m.id !== msgId || !m.drafts) return m
        return {
          ...m,
          drafts: m.drafts.map((d) => (d.id === draft.id ? { ...d, status: 'confirmed' as const } : d)),
        }
      })
      await saveAssistantHistory(updated, activeUid)
      const targetTab =
        draft.kind === 'event'
          ? 'assistente'
          : draft.kind === 'expense'
          ? 'gastos'
          : draft.kind === 'meal'
            ? 'dieta'
            : draft.kind === 'body'
              ? 'corpo'
              : 'treino'
      toast(
        limitAlerts.length > 0 ? limitAlerts.join(' ') : 'Rascunho confirmado e salvo',
        onNavigateTab
          ? {
              label: 'abrir',
              run: () => onNavigateTab(targetTab),
            }
          : undefined,
      )
    } catch (e) {
      toast((e as Error).message || 'Falha ao validar rascunho')
    }
  }

  const handleDiscardDraft = async (msgId: string, draftId: string) => {
    const updated = history.map((m) => {
      if (m.id !== msgId || !m.drafts) return m
      return {
        ...m,
        drafts: m.drafts.map((d) => (d.id === draftId ? { ...d, status: 'discarded' as const } : d)),
      }
    })
    await saveAssistantHistory(updated, activeUid)
    toast('Rascunho descartado')
  }

  const handleConfirmCalendarCard = async (msgId: string, card: CalendarCardItem) => {
    try {
      const updatedEvent = await confirmCalendarCard(card)
      const updated = history.map((m) => {
        if (m.id !== msgId || !m.calendarCards) return m
        return {
          ...m,
          calendarCards: m.calendarCards.map((c) =>
            c.id === card.id
              ? {
                  ...c,
                  status: 'confirmed' as const,
                  event: updatedEvent ?? c.event,
                  pendingAction: undefined,
                }
              : c,
          ),
        }
      })
      await saveAssistantHistory(updated, activeUid)
      toast(card.action === 'apagar_evento' ? 'Evento apagado da agenda' : 'Evento atualizado na agenda')
    } catch (e) {
      toast((e as Error).message || 'Falha ao confirmar na agenda')
    }
  }

  const handleCancelReminderCard = async (msgId: string, card: PushReminderCardItem) => {
    try {
      const updatedRem = await cancelPushReminderCard(card)
      const updated = history.map((m) => {
        if (m.id !== msgId || !m.reminderCards) return m
        return {
          ...m,
          reminderCards: m.reminderCards.map((c) =>
            c.id === card.id
              ? {
                  ...c,
                  reminder: updatedRem ?? { ...c.reminder, status: 'cancelled' as const },
                }
              : c,
          ),
        }
      })
      await saveAssistantHistory(updated, activeUid)
      toast('Lembrete push cancelado')
    } catch (e) {
      toast((e as Error).message || 'Falha ao cancelar lembrete')
    }
  }

  const fmtRecTimer = (sec: number) => {
    const mm = String(Math.floor(sec / 60)).padStart(2, '0')
    const ss = String(sec % 60).padStart(2, '0')
    return `${mm}:${ss}`
  }

  const handleStartVoice = async () => {
    if (!canUse || busy || inFlightRef.current || irisSession.current || openingRecorder.current || voiceState !== 'idle') return
    const controller = new AbortController()
    openingRecorder.current = controller
    setErr('')
    try {
      const rec = await startAudioRecording()
      if (controller.signal.aborted) {
        rec.cancel()
        return
      }
      recorderRef.current = rec
      setVoiceState('recording')
    } catch (e) {
      if (!controller.signal.aborted) setErr(formatAssistantErrorMessage(e))
    } finally {
      openingRecorder.current = null
    }
  }

  const handleCancelVoice = () => {
    recorderRef.current?.cancel()
    recorderRef.current = null
    setVoiceState('idle')
  }

  const handleStopAndTranscribe = async (autoSend: boolean) => {
    const rec = recorderRef.current
    if (!rec) {
      setVoiceState('idle')
      return
    }
    recorderRef.current = null
    setErr('')
    setVoiceState('transcribing')
    try {
      const clip = await rec.stop()
      const transcribed = await transcribeAudioClip(clip)
      setVoiceState('idle')
      if (autoSend) {
        const combined = input.trim() ? `${input.trim()} ${transcribed}` : transcribed
        await handleSend(combined)
      } else {
        setInput((prev) => (prev.trim() ? `${prev.trim()} ${transcribed}` : transcribed))
        toast('Áudio transcrito')
      }
    } catch (e) {
      setVoiceState('idle')
      setErr(formatAssistantErrorMessage(e))
    }
  }

  const sendIrisTurn = useRef(handleSend)
  sendIrisTurn.current = handleSend

  const startIris = async (waitForWakeWord: boolean) => {
    if (!canUse || busy || inFlightRef.current || irisSession.current || document.hidden) return
    if (voiceState !== 'idle' || openingRecorder.current || recorderRef.current || input.trim() || selectedPhoto || selectedVideo) return
    const AudioContextClass = getAudioContextClass()
    if (!AudioContextClass) {
      setErr('O modo conversa precisa de suporte a Web Audio.')
      return
    }

    const controller = new AbortController()
    const { signal } = controller
    irisSession.current = controller
    stopAssistantSpeech()
    setSpeakingMsgId(null)
    setSpeakingStatus('idle')
    setErr('')
    setMediaMenuOpen(false)
    setIrisStatus(waitForWakeWord ? 'Aguardando “Iris”…' : 'Ativando microfone…')

    let context: AudioContext | undefined
    const stop = () => {
      if (context && context.state !== 'closed') void context.close().catch(() => {})
      if (irisSession.current === controller) {
        stopAssistantSpeech()
        irisSession.current = null
        setIrisStatus(null)
      }
    }
    signal.addEventListener('abort', stop, { once: true })
    try {
      const audio = context = new AudioContextClass()
      await audio.resume()
      if (signal.aborted) return

      const firstCommand = waitForWakeWord ? await waitForIris(signal) : ''
      if (firstCommand === null || signal.aborted) return

      const speak = (reply: IrisReply) => new Promise<void>((resolve, reject) => {
        const finish = (error?: string) => {
          signal.removeEventListener('abort', abort)
          if (error) reject(new Error(error))
          else resolve()
        }
        const abort = () => finish()
        signal.addEventListener('abort', abort, { once: true })
        setIrisStatus('Iris está respondendo…')
        void speakAssistantMessage(reply.id, reply.content, {
          onEnd: () => finish(),
          onError: (message) => finish(message),
        }, {
          voiceId: isOwner ? activePersona.fish_voice_id || undefined : undefined,
          useRoboticDsp: isOwner ? activePersona.usar_dsp_robotico : undefined,
          audioContext: audio,
        })
      })

      await runIrisConversation(signal, {
        listen: async () => {
          setIrisStatus('Ouvindo…')
          const clip = await recordIrisTurn(audio, signal)
          if (!clip || signal.aborted) return null
          setIrisStatus('Transcrevendo…')
          return transcribeAudioClip(clip, { signal })
        },
        reply: (text) => {
          setIrisStatus('Pensando…')
          return sendIrisTurn.current(text, signal)
        },
        speak,
      }, firstCommand)
    } catch (error) {
      if (!signal.aborted) setErr(formatAssistantErrorMessage(error))
    } finally {
      signal.removeEventListener('abort', stop)
      stop()
    }
  }

  const statusNotice = !syncStatus.user
    ? 'Entre em Configurações para usar o assistente.'
    : !online
      ? 'Offline · conecte-se para enviar mensagens.'
      : err

  return (
    <>
      <PromptTitle
        path="~/assistente"
        rightSlot={
          <div className="assistant-header-actions">
            {isOwner && (
              <div className="assistant-persona-wrap">
                <button
                  ref={personaTriggerRef}
                  type="button"
                  className="assistant-persona-trigger"
                  aria-label="Selecionar persona do assistente"
                  aria-expanded={personaMenuOpen}
                  title={activePersona.quando_usar || activePersona.nome}
                  disabled={busy}
                  onClick={togglePersonaMenu}
                >
                  <span className="assistant-persona-glyph" aria-hidden="true">
                    {getPersonaGlyph(activePersona.id)}
                  </span>
                  <span>{activePersona.nome}</span>
                  <span aria-hidden="true" style={{ fontSize: '0.7rem', opacity: 0.7 }}>
                    {personaMenuOpen ? '▴' : '▾'}
                  </span>
                </button>
                {personaMenuOpen &&
                  typeof document !== 'undefined' &&
                  createPortal(
                    <>
                      <div
                        className="assistant-persona-backdrop"
                        onClick={() => setPersonaMenuOpen(false)}
                        aria-hidden="true"
                      />
                      <div
                        className="assistant-persona-menu"
                        role="listbox"
                        aria-label="Escolher agente"
                        style={{
                          top: `${personaMenuPos.top}px`,
                          right: `${personaMenuPos.right}px`,
                          maxHeight: `${personaMenuPos.maxHeight}px`,
                        }}
                      >
                        <div className="assistant-persona-menu-head">
                          <span>Escolha o agente</span>
                          <span>{personas.length} modos</span>
                        </div>
                        <div className="assistant-persona-list">
                          {personas.map((p) => {
                            const isSelected = p.id === activePersona.id
                            return (
                              <button
                                key={p.id}
                                type="button"
                                role="option"
                                aria-selected={isSelected}
                                className={`assistant-persona-card${isSelected ? ' is-selected' : ''}`}
                                onClick={() => {
                                  setSelectedPersonaState(p.id)
                                  setSelectedPersonaId(p.id)
                                  setPersonaMenuOpen(false)
                                }}
                              >
                                <span className="assistant-persona-card-icon" aria-hidden="true">
                                  {getPersonaGlyph(p.id)}
                                </span>
                                <span className="assistant-persona-card-body">
                                  <span className="assistant-persona-card-top">
                                    <span>{p.nome}</span>
                                    {p.fish_voice_id && <span className="assistant-persona-badge">Voz</span>}
                                    {isSelected && (
                                      <span className="assistant-persona-badge" style={{ marginLeft: 'auto' }}>
                                        Ativo
                                      </span>
                                    )}
                                  </span>
                                  {p.quando_usar && (
                                    <span className="assistant-persona-card-desc">{p.quando_usar}</span>
                                  )}
                                </span>
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    </>,
                    document.body,
                  )}
              </div>
            )}
            {(displayMessages.length > 0 || failedTurn) && (
              <button
                type="button"
                className="assistant-icon-button"
                disabled={busy || Boolean(irisStatus)}
                onClick={() => void handleClear()}
                aria-label="Limpar conversa"
                title="Nova conversa"
              >
                <Icon name="close" />
              </button>
            )}
            <button
              type="button"
              className={`assistant-icon-button${autoTts ? ' is-active' : ''}`}
              disabled={Boolean(irisStatus)}
              onClick={handleToggleAutoTts}
              aria-label={autoTts ? 'Desativar voz automática JARVIS' : 'Ativar voz automática JARVIS'}
              aria-pressed={autoTts}
              title={autoTts ? 'Voz JARVIS automática: ligada' : 'Voz JARVIS automática: desligada'}
            >
              <Icon name={autoTts ? 'volume' : 'volumeOff'} />
            </button>
            <button
              type="button"
              className="assistant-icon-button"
              onClick={() => applyTheme(theme === 'dark' ? 'light' : theme === 'light' ? 'baby' : 'dark')}
              aria-label="Alterar tema"
              title="Tema"
            >
              <Icon name="theme" />
            </button>
            <button
              type="button"
              className="assistant-icon-button"
              onClick={() => onNavigateTab?.('config')}
              aria-label="Abrir configurações"
              title="Configurações"
            >
              <Icon name="settings" />
            </button>
          </div>
        }
      />

      <div className="assistant-page">
        <div className="assistant-messages-wrap">
          <div
            ref={messagesContainerRef}
            className="assistant-messages"
            role="log"
            aria-live="polite"
            onScroll={handleMessagesScroll}
          >
            {displayMessages.length === 0 && !busy && !failedTurn && (
              <div className="assistant-empty">
                <div className="assistant-empty-inner">
                  <div className="assistant-empty-title">Como posso ajudar hoje?</div>
                  <div className="assistant-empty-sub">
                    Treino, dieta, peso, agenda, lembretes ou ações no PC.
                  </div>
                </div>
              </div>
            )}
            {displayMessages.map((m) => (
              <div key={m.id} className={`assistant-message-row ${m.role}`}>
                <div
                  className={`assistant-bubble ${m.role}${m.content.trim() ? ' is-copyable' : ''}`}
                  title={m.content.trim() ? 'Toque para copiar' : undefined}
                  onClick={(e) => {
                    if (!m.content.trim()) return
                    const target = e.target as HTMLElement | null
                    if (target?.closest('button, a, input, textarea')) return
                    const selected = typeof window !== 'undefined' ? window.getSelection()?.toString() : ''
                    if (selected && selected.length > 0) return
                    void handleCopyMessage(m.id, m.content)
                  }}
                >
                  {m.role === 'assistant' ? (
                    <>
                      <AssistantMarkdown content={m.content} />
                      {m.content.trim() && (
                        <div className="assistant-tts-row">
                          <button
                            type="button"
                            className={`assistant-tts-button${
                              speakingMsgId === m.id && speakingStatus === 'loading'
                                ? ' is-loading'
                                : speakingMsgId === m.id && speakingStatus === 'playing'
                                  ? ' is-playing'
                                  : ''
                            }`}
                            onClick={() => handleSpeakMessage(m.id, m.content)}
                            aria-label={
                              speakingMsgId === m.id && speakingStatus === 'playing'
                                ? 'Parar voz JARVIS'
                                : speakingMsgId === m.id && speakingStatus === 'loading'
                                  ? 'Carregando áudio JARVIS'
                                  : 'Ouvir resposta com voz JARVIS'
                            }
                          >
                            {speakingMsgId === m.id && speakingStatus === 'playing' ? (
                              <span className="assistant-tts-eq" aria-hidden="true">
                                <i /><i /><i />
                              </span>
                            ) : (
                              <Icon name="volume" />
                            )}
                            <span>
                              {speakingMsgId === m.id && speakingStatus === 'loading'
                                ? 'Carregando áudio…'
                                : speakingMsgId === m.id && speakingStatus === 'playing'
                                  ? 'Tocando · Parar'
                                  : 'Ouvir'}
                            </span>
                          </button>
                          {copiedMsgId === m.id && (
                            <span className="assistant-copied-pill" role="status">
                              Copiado ✓
                            </span>
                          )}
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      <div className="assistant-user-text">{m.content}</div>
                      {copiedMsgId === m.id && (
                        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '3px' }}>
                          <span className="assistant-copied-pill" role="status">
                            Copiado ✓
                          </span>
                        </div>
                      )}
                    </>
                  )}
                  {m.drafts && m.drafts.map((d) => (
                    <DraftCard
                      key={d.id}
                      draft={d}
                      onConfirm={() => void handleConfirmDraft(m.id, d)}
                      onDiscard={() => void handleDiscardDraft(m.id, d.id)}
                      onOpenSection={
                        onNavigateTab
                          ? () => onNavigateTab(
                              d.kind === 'event' ? 'assistente' : d.kind === 'expense' ? 'gastos' : d.kind === 'meal' ? 'dieta' : d.kind === 'body' ? 'corpo' : 'treino',
                            )
                          : undefined
                      }
                    />
                  ))}
                  {m.calendarCards?.map((c) => (
                    <CalendarEventCard key={c.id} card={c} onConfirm={() => void handleConfirmCalendarCard(m.id, c)} />
                  ))}
                  {m.reminderCards?.map((rc) => (
                    <PushReminderCard key={rc.id} card={rc} onCancel={() => void handleCancelReminderCard(m.id, rc)} />
                  ))}
                </div>
              </div>
            ))}
            {busy && <AssistantTypingBubble label={loadingStatus || 'Pensando...'} />}
            {!busy && failedTurn && (
              <AssistantErrorBubble
                message={failedTurn.message}
                onRetry={() => void handleRetry()}
                disabled={!canUse || busy}
              />
            )}
            {!busy &&
              !failedTurn &&
              displayMessages.length > 0 &&
              displayMessages[displayMessages.length - 1].role === 'user' && (
                <AssistantErrorBubble
                  message="A resposta não foi concluída. Toque para tentar novamente."
                  onRetry={() => {
                    const lastUser = displayMessages[displayMessages.length - 1]
                    const prior = displayMessages.slice(0, -1)
                    void executeTextRequest(lastUser.content, lastUser, prior, true)
                  }}
                  disabled={!canUse || busy}
                />
              )}
          </div>

          {showScrollDown && (
            <button
              type="button"
              className="assistant-scroll-down"
              onClick={() => {
                isNearBottomRef.current = true
                setShowScrollDown(false)
                scrollToBottom('smooth')
              }}
              aria-label="Rolar para a última mensagem"
              title="Ir para o fim"
            >
              <Icon name="arrowDown" />
            </button>
          )}
        </div>

        <div className="assistant-composer-wrap">
          {statusNotice && (
            <div className="assistant-status" role="status">
              <span className={err ? 'assistant-error' : undefined}>{statusNotice}</span>
            </div>
          )}

          <div className="assistant-suggestions-row">
            <div
              ref={suggestionsRef}
              className="assistant-suggestions"
              aria-label="Sugestões rápidas"
              onWheel={(e) => {
                const el = e.currentTarget
                if (el.scrollWidth > el.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                  el.scrollLeft += e.deltaY
                }
              }}
            >
              {suggestions.length === 0
                ? [0, 1, 2].map((index) => <span className="assistant-chip-skeleton" key={index} />)
                : suggestions.map((q) => (
                    <button
                      key={q}
                      type="button"
                      className="assistant-chip"
                      disabled={!canUse || busy}
                      onClick={() => void handleSend(q)}
                    >
                      {q}
                    </button>
                  ))}
            </div>
            {suggestions.length > 0 && (
              <button
                type="button"
                className="assistant-suggestions-next"
                aria-label="Ver mais sugestões"
                title="Rolar sugestões"
                onClick={() => {
                  const el = suggestionsRef.current
                  if (!el) return
                  const atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 8
                  el.scrollTo({ left: atEnd ? 0 : el.scrollLeft + 180, behavior: 'smooth' })
                }}
              >
                ›
              </button>
            )}
          </div>

          {mediaMenuOpen && (
            <div className="assistant-media-menu" role="menu">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMediaMenuOpen(false)
                  photoInputRef.current?.click()
                }}
              >
                <Icon name="camera" /> Tirar foto
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMediaMenuOpen(false)
                  galleryInputRef.current?.click()
                }}
              >
                <Icon name="image" /> Escolher da galeria
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMediaMenuOpen(false)
                  videoInputRef.current?.click()
                }}
              >
                <Icon name="video" /> Vídeo
              </button>
            </div>
          )}

          <input ref={photoInputRef} className="assistant-file-input" type="file" accept="image/*" capture="environment" hidden onChange={(event) => handlePhotoSelection(event.target.files?.[0])} />
          <input ref={galleryInputRef} className="assistant-file-input" type="file" accept="image/*" hidden onChange={(event) => handlePhotoSelection(event.target.files?.[0])} />
          <input ref={videoInputRef} className="assistant-file-input" type="file" accept="video/*" hidden onChange={(event) => void handleVideoSelection(event.target.files?.[0])} />

          {(selectedPhoto || selectedVideo) && (
            <div className="assistant-attachments">
              <div className="assistant-attachment">
                <img src={selectedPhoto ? photoPreview ?? undefined : videoPreview ?? undefined} alt={selectedPhoto ? 'Foto anexada' : 'Vídeo anexado'} />
                <button
                  type="button"
                  aria-label="Remover anexo"
                  onClick={() => {
                    setSelectedPhoto(null)
                    setPhotoPreview(null)
                    setSelectedVideo(null)
                    setVideoPreview(null)
                    setVideoFrames([])
                  }}
                >
                  <Icon name="close" />
                </button>
              </div>
            </div>
          )}

          {voiceState === 'idle' && !irisStatus && (
            <div className="assistant-iris-controls">
              <button
                type="button"
                disabled={!canUse || busy || Boolean(input.trim() || selectedPhoto || selectedVideo)}
                onClick={() => void startIris(false)}
              >
                Conversar com Iris
              </button>
              {canWakeIris && (
                <button
                  type="button"
                  disabled={!canUse || busy || Boolean(input.trim() || selectedPhoto || selectedVideo)}
                  onClick={() => void startIris(true)}
                >
                  Aguardar “Iris”
                </button>
              )}
            </div>
          )}
          <div className="assistant-composer">
            {irisStatus ? (
              <div className="assistant-recording assistant-iris-session">
                <span role="status">{irisStatus}</span>
                <button type="button" aria-label="Encerrar conversa por voz" onClick={() => irisSession.current?.abort()}>
                  <Icon name="stop" />
                </button>
              </div>
            ) : voiceState === 'recording' ? (
              <div className="assistant-recording">
                <button type="button" aria-label="Cancelar gravação" onClick={handleCancelVoice}>
                  <Icon name="trash" />
                </button>
                <div className="assistant-wave" aria-hidden="true"><span /><span /><span /><span /><span /></div>
                <span className="assistant-record-time">{fmtRecTimer(recordSec)}</span>
                <button
                  type="button"
                  className="assistant-send-button"
                  aria-label="Enviar áudio"
                  onClick={() => void handleStopAndTranscribe(true)}
                >
                  <Icon name="send" />
                </button>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  className="assistant-add-button"
                  aria-label="Adicionar anexo"
                  aria-expanded={mediaMenuOpen}
                  disabled={!canUse || busy}
                  onClick={() => setMediaMenuOpen((open) => !open)}
                >
                  <Icon name="plus" />
                </button>
                <textarea
                  ref={textareaRef}
                  rows={1}
                  value={input}
                  disabled={!canUse || busy || voiceState === 'transcribing'}
                  onChange={(event) => {
                    setInput(event.target.value)
                    event.target.style.height = 'auto'
                    event.target.style.height = `${Math.max(40, Math.min(event.target.scrollHeight, 120))}px`
                  }}
                  onKeyDown={(event) => {
                    if (
                      event.key === 'Enter' &&
                      !event.shiftKey &&
                      !event.nativeEvent.isComposing &&
                      typeof window !== 'undefined' &&
                      window.matchMedia?.('(pointer: fine)')?.matches
                    ) {
                      event.preventDefault()
                      if (selectedPhoto) void handleSendPhoto()
                      else if (selectedVideo) void handleSendVideo()
                      else void handleSend()
                    }
                  }}
                  aria-label="Mensagem para o assistente"
                  placeholder={busy ? 'Aguardando resposta…' : 'Pergunte sobre treinos, dieta…'}
                />
                {input.trim() || selectedPhoto || selectedVideo ? (
                  <button
                    type="button"
                    className="assistant-send-button"
                    aria-label="Enviar mensagem"
                    disabled={!canUse || busy}
                    onClick={() => {
                      if (selectedPhoto) void handleSendPhoto()
                      else if (selectedVideo) void handleSendVideo()
                      else void handleSend()
                    }}
                  >
                    <Icon name="send" />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="assistant-mic-button"
                    aria-label="Gravar áudio"
                    disabled={!canUse || busy}
                    onClick={() => void handleStartVoice()}
                  >
                    <Icon name="mic" />
                  </button>
                )}
              </>
            )}
          </div>
          {voiceState === 'transcribing' && (
            <div className="assistant-transcribing">Transcrevendo áudio…</div>
          )}
        </div>
      </div>
    </>
  )
}

function DraftCard({
  draft,
  onConfirm,
  onDiscard,
  onOpenSection,
}: {
  draft: AssistantDraft
  onConfirm: () => void
  onDiscard: () => void
  onOpenSection?: () => void
}) {
  const isPending = draft.status === 'pending'
  const isConfirmed = draft.status === 'confirmed'
  const sectionLabel =
    draft.kind === 'event'
      ? 'Assistente › Agenda'
      : draft.kind === 'expense'
      ? 'Hoje › Gastos'
      : draft.kind === 'meal'
      ? 'Treino › Dieta'
      : draft.kind === 'body'
        ? 'Treino › Corpo'
        : 'Treino › Rotinas'

  return (
    <div
      className="card stack assistant-inline-card"
      style={{
        background: 'var(--bg)',
        borderColor:
          draft.status === 'confirmed'
            ? 'var(--green)'
            : draft.status === 'discarded'
              ? 'var(--border)'
              : 'var(--amber)',
      }}
    >
      <div className="row between">
        <b className="small amber">
          [rascunho: {draft.kind === 'event' ? 'evento' : draft.kind === 'expense' ? 'gasto' : draft.kind === 'meal' ? 'refeição' : draft.kind === 'routine' ? 'rotina' : 'peso / medidas'}]
        </b>
        <span className="chip">
          {draft.status === 'pending'
            ? 'aguardando confirmação'
            : draft.status === 'confirmed'
              ? 'salvo'
              : 'descartado'}
        </span>
      </div>

      {draft.kind === 'meal' && (
        <div className="stack small">
          <div>
            data: <b>{draft.date}</b> · tipo: <b>{MEAL_LABELS[draft.mealType] ?? draft.mealType}</b>
          </div>
          {draft.items.map((it, i) => (
            <div key={i} className="muted">
              - {it.name} ({it.qty}): {Math.round(it.kcal)} kcal · P {Math.round(it.p)}g · C {Math.round(it.c)}g · G{' '}
              {Math.round(it.g)}g
            </div>
          ))}
          {(() => {
            const t = dayTotals([{ id: 'tmp', date: draft.date, type: draft.mealType, items: draft.items, createdAt: 0 }])
            return (
              <div>
                total: <b>{Math.round(t.kcal)} kcal</b> · P <b>{Math.round(t.p)}g</b> · C {Math.round(t.c)}g · G{' '}
                {Math.round(t.g)}g
              </div>
            )
          })()}
        </div>
      )}

      {draft.kind === 'routine' && (
        <div className="stack small">
          <div>
            rotina: <b>{draft.name}</b>
          </div>
          <div className="muted">exercícios ({draft.exerciseNames.length}): {draft.exerciseNames.join(' → ')}</div>
        </div>
      )}

      {draft.kind === 'body' && (
        <div className="stack small">
          <div>
            data: <b>{draft.date}</b>
            {draft.weight !== undefined && (
              <>
                {' '}
                · peso: <b>{draft.weight} kg</b>
              </>
            )}
          </div>
          {Object.keys(draft.measures).length > 0 && (
            <div className="muted">
              medidas:{' '}
              {Object.entries(draft.measures)
                .map(([k, v]) => `${k}: ${v}cm`)
                .join(' · ')}
            </div>
          )}
        </div>
      )}

      {draft.kind === 'expense' && (
        <div className="stack small">
          <div>
            data: <b>{draft.date}</b> · categoria: <b>{draft.category}</b> · valor: <b>{formatCents(draft.amountCents)}</b>
          </div>
          {draft.merchantNote && <div className="muted">nota: {draft.merchantNote}</div>}
        </div>
      )}

      {draft.kind === 'event' && (
        <div className="stack small">
          <div>evento: <b>{draft.title}</b></div>
          <div>
            início: <b>{fmtCalendarDateTime(draft.startAt).date} · {fmtCalendarDateTime(draft.startAt).time}</b>
          </div>
          {draft.endAt && (
            <div>
              fim: <b>{fmtCalendarDateTime(draft.endAt).date} · {fmtCalendarDateTime(draft.endAt).time}</b>
            </div>
          )}
          {draft.location && <div className="muted">local: {draft.location}</div>}
          {draft.description && <div className="muted">{draft.description}</div>}
        </div>
      )}

      {isPending && (
        <div className="grid2">
          <button className="primary small" onClick={onConfirm} style={{ minHeight: 44 }}>
            {draft.kind === 'event' ? 'confirmar e criar evento' : 'confirmar e salvar'}
          </button>
          <button className="small" onClick={onDiscard} style={{ minHeight: 44 }}>
            descartar
          </button>
        </div>
      )}
      {isConfirmed && onOpenSection && (
        <button className="small" onClick={onOpenSection}>
          abrir em {sectionLabel}
        </button>
      )}
    </div>
  )
}

function fmtCalendarDateTime(iso: string): { date: string; time: string } {
  if (!iso) return { date: '—', time: '—' }
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return { date: iso, time: '' }
  return {
    date: d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' }),
    time: d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
  }
}

function CalendarEventCard({
  card,
  onConfirm,
}: {
  card: CalendarCardItem
  onConfirm: () => void
}) {
  const { event, status, action } = card
  const startFmt = fmtCalendarDateTime(event.inicio)
  const endFmt = event.fim ? fmtCalendarDateTime(event.fim) : null
  const isPending = status === 'pending_confirmation'

  return (
    <div
      className="card stack small assistant-inline-card"
      style={{
        background: 'var(--bg)',
        borderColor: isPending ? 'var(--amber)' : 'var(--green)',
      }}
    >
      <div className="row between">
        <b className={isPending ? 'amber' : 'green'}>{event.titulo}</b>
        <span className="chip">
          {isPending
            ? action === 'apagar_evento'
              ? 'confirmar exclusão'
              : 'confirmar edição'
            : status === 'confirmed'
              ? 'confirmado'
              : 'agenda'}
        </span>
      </div>
      <div>
        data: <b>{startFmt.date}</b> · hora:{' '}
        <b>
          {startFmt.time}
          {endFmt?.time ? ` – ${endFmt.time}` : ''}
        </b>
      </div>
      {event.local && (
        <div className="muted">
          local: <b>{event.local}</b>
        </div>
      )}
      {event.htmlLink && (
        <div>
          <a
            href={event.htmlLink}
            target="_blank"
            rel="noopener noreferrer"
            className="green"
            style={{ textDecoration: 'underline' }}
          >
            abrir no Google Calendar
          </a>
        </div>
      )}
      {isPending && (
        <button className="primary small block" onClick={onConfirm}>
          Confirmar
        </button>
      )}
    </div>
  )
}

const RECURRENCE_LABELS: Record<string, string> = {
  none: 'único',
  daily: 'diário',
  weekly: 'semanal',
}

function fmtReminderTriggerAt(iso: string): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  try {
    const parts = new Intl.DateTimeFormat('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(d)
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
    const day = get('day')
    const month = get('month')
    const hour = get('hour')
    const minute = get('minute')
    if (day && month && hour && minute) {
      return `${day}/${month} às ${hour}:${minute}`
    }
  } catch {
    // fallback abaixo
  }
  return `${d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} às ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`
}

function PushReminderCard({
  card,
  onCancel,
}: {
  card: PushReminderCardItem
  onCancel: () => void
}) {
  const { reminder } = card
  const isPending = reminder.status === 'pending'
  const isCancelled = reminder.status === 'cancelled'

  return (
    <div
      className="card stack small assistant-inline-card"
      style={{
        background: 'var(--bg)',
        borderColor: isCancelled ? 'var(--border)' : 'var(--green)',
      }}
    >
      <div className="row between">
        <b className={isCancelled ? 'muted' : 'green'}>[push] {reminder.title}</b>
        <span className="chip">
          {isCancelled
            ? 'cancelado'
            : reminder.status === 'sent'
              ? 'enviado'
              : `agendado · ${RECURRENCE_LABELS[reminder.recurrence] ?? 'único'}`}
        </span>
      </div>
      <div>
        disparo: <b>{fmtReminderTriggerAt(reminder.triggerAt)}</b>
      </div>
      {reminder.body && <div className="muted">{reminder.body}</div>}
      {isPending && (
        <button className="small danger" onClick={onCancel}>
          cancelar lembrete
        </button>
      )}
    </div>
  )
}
