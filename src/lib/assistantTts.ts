import { ASSISTANT_WORKER_URL } from '../assistantConfig'
import { getFirebaseAuth } from '../data/sync'
import { humanizeLatexForSpeech } from './assistantMarkdown'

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
 * Remove marcações Markdown, emojis e URLs longas para que a síntese de voz soe natural.
 */
export function cleanTextForSpeech(raw: string): string {
  return humanizeLatexForSpeech(raw)
    .replace(/```[\s\S]*?```/g, ' bloco de código ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/https?:\/\/\S+/g, 'link')
    .replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, '')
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

export function getAudioContextClass(): typeof AudioContext | undefined {
  if (typeof window === 'undefined') return undefined
  return (
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  )
}

/**
 * Reproduz o áudio decodificado via AudioBufferSourceNode com um pequeno lead-in (80 ms)
 * para nunca cortar o início da frase, aplicando processamento robótico estilo JARVIS:
 * - Filtro passa-banda (220 Hz - 4800 Hz) + realce de presença em 2.2 kHz
 * - Modulação em anel sutil (60 Hz) para textura eletrônica/robótica
 * - Ressonância metálica dupla (7 ms e 13 ms com feedback)
 * - Compressor dinâmico para manter a voz firme e uniforme
 */
async function playWithJarvisDsp(
  blob: Blob,
  isCancelled: () => boolean,
  onStart: () => void,
  onEnd: () => void,
  onError: (msg: string) => void,
  options?: SpeakMessageOptions,
): Promise<boolean> {
  const AudioCtx = getAudioContextClass()
  if (!AudioCtx) return false

  let ctx: AudioContext | null = null
  function releaseContext() {
    if (ctx && !options?.audioContext) void ctx.close().catch(() => {})
    ctx = null
  }
  try {
    ctx = options?.audioContext ?? new AudioCtx()
    if (ctx.state === 'suspended') {
      await ctx.resume()
    }
    if (isCancelled()) {
      releaseContext()
      return true
    }

    const arrayBuf = await blob.arrayBuffer()
    if (isCancelled()) {
      releaseContext()
      return true
    }

    const audioBuffer = await ctx.decodeAudioData(arrayBuf)
    if (isCancelled()) {
      releaseContext()
      return true
    }

    const source = ctx.createBufferSource()
    source.buffer = audioBuffer

    if (options?.useRoboticDsp === false) {
      source.connect(ctx.destination)
      const cleanup = () => {
        source.onended = null
        try { source.stop() } catch { /* já encerrado */ }
        source.disconnect()
        releaseContext()
        if (activeCleanup === cleanup) activeCleanup = null
      }
      source.onended = () => {
        cleanup()
        onEnd()
      }
      activeCleanup = cleanup
      source.start(ctx.currentTime + 0.08)
      onStart()
      return true
    }

    // 1. Modelagem espectral de IA/comunicador (remove calor humano grave e excesso de ar)
    const highpass = ctx.createBiquadFilter()
    highpass.type = 'highpass'
    highpass.frequency.value = 220

    const lowpass = ctx.createBiquadFilter()
    lowpass.type = 'lowpass'
    lowpass.frequency.value = 4800

    const presence = ctx.createBiquadFilter()
    presence.type = 'peaking'
    presence.frequency.value = 2200
    presence.Q.value = 1.6
    presence.gain.value = 4.5

    // 2. Textura robótica via modulação sutil em 60 Hz (AM/ring-mod leve)
    const modGain = ctx.createGain()
    modGain.gain.value = 0.86
    const lfo = ctx.createOscillator()
    lfo.type = 'sine'
    lfo.frequency.value = 60
    const lfoDepth = ctx.createGain()
    lfoDepth.gain.value = 0.14
    lfo.connect(lfoDepth)
    lfoDepth.connect(modGain.gain)

    // 3. Ressonância metálica dupla (efeito sintético estilo JARVIS)
    const delayA = ctx.createDelay(0.1)
    delayA.delayTime.value = 0.007
    const fbA = ctx.createGain()
    fbA.gain.value = 0.24
    delayA.connect(fbA)
    fbA.connect(delayA)

    const delayB = ctx.createDelay(0.1)
    delayB.delayTime.value = 0.013
    const fbB = ctx.createGain()
    fbB.gain.value = 0.2
    delayB.connect(fbB)
    fbB.connect(delayB)

    const dryGain = ctx.createGain()
    dryGain.gain.value = 0.85
    const wetGain = ctx.createGain()
    wetGain.gain.value = 0.3

    // 4. Compressor final para entrega robótica consistente
    const compressor = ctx.createDynamicsCompressor()
    compressor.threshold.value = -18
    compressor.knee.value = 12
    compressor.ratio.value = 5
    compressor.attack.value = 0.003
    compressor.release.value = 0.12

    source.connect(highpass)
    highpass.connect(lowpass)
    lowpass.connect(presence)
    presence.connect(modGain)

    modGain.connect(dryGain)
    dryGain.connect(compressor)

    modGain.connect(delayA)
    modGain.connect(delayB)
    delayA.connect(wetGain)
    delayB.connect(wetGain)
    wetGain.connect(compressor)

    compressor.connect(ctx.destination)

    const cleanup = () => {
      source.onended = null
      try {
        source.stop()
      } catch {
        // ignora
      }
      try {
        lfo.stop()
      } catch {
        // ignora
      }
      try {
        source.disconnect()
        lfo.disconnect()
        lfoDepth.disconnect()
        highpass.disconnect()
        lowpass.disconnect()
        presence.disconnect()
        modGain.disconnect()
        delayA.disconnect()
        fbA.disconnect()
        delayB.disconnect()
        fbB.disconnect()
        dryGain.disconnect()
        wetGain.disconnect()
        compressor.disconnect()
      } catch {
        // ignora
      }
      releaseContext()
      if (activeCleanup === cleanup) {
        activeCleanup = null
      }
    }

    activeCleanup = cleanup
    source.onended = () => {
      cleanup()
      onEnd()
    }

    // Pequeno lead-in de 80 ms para evitar que o hardware de áudio corte a primeira sílaba
    const startAt = ctx.currentTime + 0.08
    lfo.start(startAt)
    source.start(startAt)
    onStart()
    return true
  } catch (err) {
    releaseContext()
    if (!isCancelled() && err instanceof Error && err.name === 'NotAllowedError') {
      onError('error: toque em "Ouvir" para liberar a reprodução de áudio no navegador.')
      return true
    }
    return false
  }
}

export interface SpeakMessageCallbacks {
  onLoading?: () => void
  onStart?: () => void
  onEnd?: () => void
  onError?: (message: string) => void
}

export interface SpeakMessageOptions {
  voiceId?: string
  useRoboticDsp?: boolean
  audioContext?: AudioContext
}

export async function speakAssistantMessage(
  cacheKey: string,
  text: string,
  callbacks?: SpeakMessageCallbacks,
  options?: SpeakMessageOptions,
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
    const voiceId = options?.voiceId?.trim() || undefined
    const effectiveCacheKey = `${cacheKey}::${voiceId || 'default'}`
    let blob = audioBlobCache.get(effectiveCacheKey)
    if (!blob) {
      blob = await fetchAssistantTtsAudio(clean, voiceId ? { voiceId } : undefined)
      if (cancelled) return
      audioBlobCache.set(effectiveCacheKey, blob)
    }

    if (cancelled) return

    const useDsp = options?.useRoboticDsp !== false
    if (useDsp || options?.audioContext) {
      const playedWithDsp = await playWithJarvisDsp(
        blob,
        () => cancelled,
        () => callbacks?.onStart?.(),
        () => callbacks?.onEnd?.(),
        (msg) => callbacks?.onError?.(msg),
        options,
      )
      if (playedWithDsp || cancelled) return
      if (options?.audioContext) {
        callbacks?.onError?.('error: falha ao reproduzir a resposta no modo conversa.')
        return
      }
    }

    // Fallback para HTMLAudioElement se Web Audio / decodeAudioData não estiver disponível
    const objectUrl = URL.createObjectURL(blob)
    const audio = new Audio(objectUrl)
    audio.preload = 'auto'

    const cleanup = () => {
      cancelled = true
      audio.onended = null
      audio.onerror = null
      try {
        audio.pause()
        audio.currentTime = 0
      } catch {
        // ignora
      }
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

    await new Promise<void>((resolve) => {
      if (audio.readyState >= 3) {
        resolve()
        return
      }
      const onReady = () => {
        audio.removeEventListener('canplaythrough', onReady)
        resolve()
      }
      audio.addEventListener('canplaythrough', onReady, { once: true })
      setTimeout(resolve, 250)
    })

    if (cancelled) {
      cleanup()
      return
    }

    try {
      await audio.play()
    } catch (error) {
      if (!cancelled) {
        cleanup()
        const typedError = error as Error
        const message = typedError?.name === 'NotAllowedError'
          ? 'error: toque em "Ouvir" para liberar a reprodução de áudio no navegador.'
          : typedError?.message || 'falha ao reproduzir áudio da resposta.'
        callbacks?.onError?.(message.startsWith('error:') ? message : 'error: ' + message)
      }
      return
    }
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
