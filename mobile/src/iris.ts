import { useCallback, useEffect, useRef } from 'react'
import { AppState } from 'react-native'
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition'

export function useIrisRecognition() {
  const active = useRef<{
    finish: (value: string | null, error?: Error) => void
    latest: string
  } | null>(null)

  useSpeechRecognitionEvent('result', event => {
    if (!active.current) return
    active.current.latest = event.results[0]?.transcript ?? ''
    if (event.isFinal) active.current.finish(active.current.latest.trim() || null)
  })
  useSpeechRecognitionEvent('end', () => {
    const current = active.current
    current?.finish(current.latest.trim() || null)
  })
  useSpeechRecognitionEvent('error', event => {
    active.current?.finish(null, event.error === 'no-speech' || event.error === 'aborted' ?
      undefined : new Error('Reconhecimento de voz indisponível neste iPhone.'))
  })

  const stop = useCallback(() => {
    active.current?.finish(null)
    ExpoSpeechRecognitionModule.abort()
  }, [])

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => { if (state === 'background') stop() })
    return () => {
      subscription.remove()
      if (active.current) stop()
    }
  }, [stop])

  const listen = useCallback(async (signal: AbortSignal) => {
    if (signal.aborted) return null
    if (active.current) throw new Error('O microfone já está em uso pela Iris.')
    const permissions = await ExpoSpeechRecognitionModule.requestMicrophonePermissionsAsync()
    if (!permissions.granted) throw new Error('Permita o microfone para conversar com a Iris.')
    if (signal.aborted) return null
    return new Promise<string | null>((resolve, reject) => {
      const stopListening = () => {
        active.current?.finish(null)
        ExpoSpeechRecognitionModule.abort()
      }
      const timer = setTimeout(() => ExpoSpeechRecognitionModule.stop(), 28_000)
      active.current = {
        latest: '',
        finish(value, error) {
          active.current = null
          clearTimeout(timer)
          signal.removeEventListener('abort', stopListening)
          if (error) reject(error)
          else resolve(value)
        },
      }
      signal.addEventListener('abort', stopListening, { once: true })
      ExpoSpeechRecognitionModule.start({
        lang: 'pt-BR', maxAlternatives: 1, interimResults: true,
        contextualStrings: ['Iris', 'Meu Treino'], requiresOnDeviceRecognition: true,
      })
    })
  }, [])
  return listen
}
