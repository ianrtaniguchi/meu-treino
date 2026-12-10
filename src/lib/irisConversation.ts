import { startAudioRecording, type RecordedAudioClip } from './audioRecorder'

export function irisWakeCommand(text: string): string | null {
  const match = /^(?:(?:oi|ei|olá)[\s,]+)?[ií]ris(?=$|[\s,.:;!?-])/iu.exec(text.trim())
  return match ? text.trim().slice(match[0].length).replace(/^[\s,.:;!?-]+/, '') : null
}

export function irisRecordingDecision(
  elapsedMs: number,
  lastSpeechMs: number,
  speechMs: number,
): 'listen' | 'send' | 'discard' {
  if (elapsedMs >= 30_000) return speechMs >= 180 ? 'send' : 'discard'
  if (speechMs >= 180 && elapsedMs - lastSpeechMs >= 950) return 'send'
  if (speechMs < 180 && elapsedMs >= 15_000) return 'discard'
  return 'listen'
}

export interface IrisReply {
  id: string
  content: string
}

export async function runIrisConversation(
  signal: AbortSignal,
  turns: {
    listen: () => Promise<string | null>
    reply: (text: string) => Promise<IrisReply | null>
    speak: (reply: IrisReply) => Promise<void>
  },
  firstCommand = '',
): Promise<void> {
  let text: string | null = firstCommand
  while (!signal.aborted) {
    text ||= await turns.listen()
    if (signal.aborted || !text) break
    const reply = await turns.reply(text)
    if (signal.aborted || !reply) break
    await turns.speak(reply)
    text = ''
  }
}

export async function recordIrisTurn(
  context: AudioContext,
  signal: AbortSignal,
): Promise<RecordedAudioClip | null> {
  if (signal.aborted) return null
  const recorder = await startAudioRecording({
    echoCancellation: true,
    noiseSuppression: true,
  })
  if (signal.aborted) {
    recorder.cancel()
    return null
  }

  let source: MediaStreamAudioSourceNode | undefined
  try {
    source = context.createMediaStreamSource(recorder.stream)
    const analyser = context.createAnalyser()
    analyser.fftSize = 1024
    source.connect(analyser)
    const samples = new Float32Array(analyser.fftSize)
    const startedAt = performance.now()
    let lastSpeech = 0
    let speechMs = 0
    const send = await new Promise<boolean>((resolve, reject) => {
      const finish = (result: boolean) => {
        clearInterval(timer)
        signal.removeEventListener('abort', abort)
        track.removeEventListener('ended', ended)
        resolve(result)
      }
      const abort = () => finish(false)
      const ended = () => {
        reject(new Error('O microfone foi desconectado.'))
        finish(false)
      }
      const track = recorder.stream.getAudioTracks()[0]
      const timer = window.setInterval(() => {
        if (track.readyState === 'ended') return ended()
        analyser.getFloatTimeDomainData(samples)
        const rms = Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length)
        const elapsed = performance.now() - startedAt
        if (rms >= 0.018) {
          speechMs += 60
          lastSpeech = elapsed
        }
        const decision = irisRecordingDecision(elapsed, lastSpeech, speechMs)
        if (decision !== 'listen') finish(decision === 'send')
      }, 60)
      signal.addEventListener('abort', abort, { once: true })
      track.addEventListener('ended', ended, { once: true })
    })
    return send && !signal.aborted ? await recorder.stop() : null
  } finally {
    source?.disconnect()
    recorder.cancel()
  }
}

type SpeechResults = ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>

interface LocalRecognition {
  lang: string
  processLocally: boolean
  continuous: boolean
  onresult: ((event: { resultIndex: number; results: SpeechResults }) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void
  abort(): void
}

type LanguageOptions = { langs: string[]; processLocally: true }
type LocalRecognitionClass = {
  new (): LocalRecognition
  available(options: LanguageOptions): Promise<string>
  install(options: LanguageOptions): Promise<boolean>
}

function getLocalRecognition(): LocalRecognitionClass | undefined {
  const api = window as unknown as { SpeechRecognition?: LocalRecognitionClass; webkitSpeechRecognition?: LocalRecognitionClass }
  return [api.SpeechRecognition, api.webkitSpeechRecognition].find(
    (candidate) => candidate && 'available' in candidate && 'processLocally' in candidate.prototype,
  )
}

export function supportsIrisWake(): boolean {
  return typeof window !== 'undefined' && Boolean(getLocalRecognition())
}

export async function waitForIris(signal: AbortSignal): Promise<string | null> {
  const Recognition = getLocalRecognition()
  if (!Recognition) throw new Error('Use o modo conversa. Este navegador não oferece reconhecimento de voz local.')
  const options: LanguageOptions = { langs: ['pt-BR'], processLocally: true }
  const language = await Recognition.available(options)
  if (signal.aborted) return null
  if (language !== 'available') {
    if (language === 'unavailable' || typeof Recognition.install !== 'function' || !(await Recognition.install(options))) {
      throw new Error('Não foi possível ativar o português local neste navegador. Use o modo conversa.')
    }
  }
  if (signal.aborted) return null

  return new Promise((resolve, reject) => {
    const recognition = new Recognition()
    recognition.lang = 'pt-BR'
    recognition.processLocally = true
    recognition.continuous = true
    const finish = (command: string | null, error?: Error) => {
      signal.removeEventListener('abort', abort)
      recognition.onresult = null
      recognition.onerror = null
      recognition.onend = null
      try { recognition.abort() } catch { /* já encerrado */ }
      if (error) reject(error)
      else resolve(command)
    }
    const abort = () => finish(null)
    recognition.onresult = ({ results, resultIndex }) => {
      const text = Array.from(results).slice(resultIndex)
        .filter((result) => result.isFinal)
        .map((result) => result[0]?.transcript ?? '')
        .join(' ')
      const command = irisWakeCommand(text)
      if (command !== null) finish(command)
    }
    recognition.onerror = ({ error }) => {
      if (error === 'no-speech') return
      finish(null, new Error('Falha na escuta local. Verifique a permissão do microfone ou use o modo conversa.'))
    }
    recognition.onend = () => finish(null)
    signal.addEventListener('abort', abort, { once: true })
    try { recognition.start() } catch (error) { finish(null, error as Error) }
  })
}
