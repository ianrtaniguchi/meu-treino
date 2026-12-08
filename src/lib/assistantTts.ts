import { ASSISTANT_WORKER_URL } from '../assistantConfig'
import { getFirebaseAuth } from '../data/sync'

export const MAX_TTS_CHARS = 2500
const AUTO_TTS_STORAGE_KEY = 'meu-treino:assistant-auto-tts'

const audioBlobCache = new Map<string, Blob>()
let activeCleanup: (() => void) | null = null

export function isAutoTtsEnabled(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(AUTO_TTS_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

export function setAutoTtsEnabled(enabled: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.setItem(AUTO_TTS_STORAGE_KEY, enabled ? '1' : '0')
  } catch {
    // ignora erro de storage
  }
}

/**
 * Remove marcações Markdown e URLs longas para que a síntese de voz soe natural.
 */
export function cleanTextForSpeech(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, ' bloco de código ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/https?:\/\/\S+/g, 'link')
    .replace(/\r?\n{2,}/g, '. ')
    .replace(/\r?\n/g, ', ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, MAX_TTS_CHARS)
}

export async function fetchAssistantTtsAudio(
  text: string,
  options?: { voiceId?: string },
): Promise<Blob> {
  const clean = cleanTextForSpeech(text)
  if (!clean) {
    throw new Error('error: texto vazio para síntese de voz.')
  }

  let user: { getIdToken: () => Promise<string> } | null = null
  try {
    user = getFirebaseAuth().currentUser
  } catch {
    user = null
  }
  if (!user) {
    throw new Error('error: entre na sua conta na aba Configurações para usar a voz do assistente.')
  }

  const idToken = await user.getIdToken()
  const baseUrl = ASSISTANT_WORKER_URL.replace(/\/+$/, '')
  const res = await fetch(`${baseUrl}/tts`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      text: clean,
      ...(options?.voiceId ? { voiceId: options.voiceId } : {}),
    }),
  })

  if (!res.ok) {
    const errBody = await res.json().catch(() => null) as { error?: string } | null
    const msg = errBody?.error || `error: falha ao gerar áudio (${res.status}).`
    throw new Error(msg.startsWith('error:') ? msg : `error: ${msg}`)
  }

  return res.blob()
}

export function stopAssistantSpeech(): void {
  if (activeCleanup) {
    activeCleanup()
    activeCleanup = null
  }
}

/**
 * Aplica um filtro sutil estilo JARVIS (corte de graves + realce de presença + leve ressonância metálica)
 * usando Web Audio API, com fallback automático para reprodução direta.
 */
function attachJarvisAudioGraph(audio: HTMLAudioElement): (() => void) | null {
  const AudioCtx =
    typeof window !== 'undefined'
      ? (window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)
      : undefined
  if (!AudioCtx) return null

  try {
    const ctx = new AudioCtx()
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {})
    }

    const source = ctx.createMediaElementSource(audio)

    // Corte de graves para soar mais limpo e sintético
    const highpass = ctx.createBiquadFilter()
    highpass.type = 'highpass'
    highpass.frequency.value = 150

    // Realce de presença/inteligibilidade estilo intercomunicador IA
    const presence = ctx.createBiquadFilter()
    presence.type = 'peaking'
    presence.frequency.value = 2800
    presence.Q.value = 1.4
    presence.gain.value = 3.5

    // Leve ressonância metálica curta (11 ms) típica do JARVIS
    const delay = ctx.createDelay(0.1)
    delay.delayTime.value = 0.011
    const wetGain = ctx.createGain()
    wetGain.gain.value = 0.14
    const dryGain = ctx.createGain()
    dryGain.gain.value = 0.94

    source.connect(highpass)
    highpass.connect(presence)

    presence.connect(dryGain)
    dryGain.connect(ctx.destination)

    presence.connect(delay)
    delay.connect(wetGain)
    wetGain.connect(ctx.destination)

    return () => {
      try {
        source.disconnect()
        highpass.disconnect()
        presence.disconnect()
        delay.disconnect()
        wetGain.disconnect()
        dryGain.disconnect()
      } catch {
        // ignora
      }
      void ctx.close().catch(() => {})
    }
  } catch {
    return null
  }
}

export interface SpeakMessageCallbacks {
  onLoading?: () => void
  onStart?: () => void
  onEnd?: () => void
  onError?: (message: string) => void
}

export async function speakAssistantMessage(
  cacheKey: string,
  text: string,
  callbacks?: SpeakMessageCallbacks,
): Promise<void> {
  stopAssistantSpeech()

  const clean = cleanTextForSpeech(text)
  if (!clean) {
    callbacks?.onEnd?.()
    return
  }

  let cancelled = false
  activeCleanup = () => {
    cancelled = true
  }

  try {
    callbacks?.onLoading?.()
    let blob = audioBlobCache.get(cacheKey)
    if (!blob) {
      blob = await fetchAssistantTtsAudio(clean)
      if (cancelled) return
      audioBlobCache.set(cacheKey, blob)
    }

    if (cancelled) return

    const objectUrl = URL.createObjectURL(blob)
    const audio = new Audio(objectUrl)
    const disposeGraph = attachJarvisAudioGraph(audio)

    const cleanup = () => {
      audio.onended = null
      audio.onerror = null
      try {
        audio.pause()
        audio.currentTime = 0
      } catch {
        // ignora
      }
      disposeGraph?.()
      URL.revokeObjectURL(objectUrl)
      if (activeCleanup === cleanup) {
        activeCleanup = null
      }
    }

    activeCleanup = cleanup

    audio.onended = () => {
      cleanup()
      callbacks?.onEnd?.()
    }
    audio.onerror = () => {
      cleanup()
      callbacks?.onError?.('error: falha ao reproduzir áudio da resposta.')
    }

    await audio.play()
    if (!cancelled) {
      callbacks?.onStart?.()
    }
  } catch (e) {
    if (cancelled) return
    stopAssistantSpeech()
    const msg = (e as Error)?.message || 'error: falha ao sintetizar voz.'
    callbacks?.onError?.(msg.startsWith('error:') ? msg : `error: ${msg}`)
  }
}

export function clearAssistantTtsCache(): void {
  audioBlobCache.clear()
}
