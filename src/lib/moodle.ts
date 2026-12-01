import { ASSISTANT_WORKER_URL } from '../assistantConfig'
import { getFirebaseAuth } from '../data/sync'

export const MOODLE_TOKEN_STORAGE_KEY = 'meu_treino_moodle_token'
export const MOODLE_TOKEN_INVALID_EVENT = 'meu-treino:moodle-token-invalid'

interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

interface MoodleTokenInput {
  baseUrl: string
  username: string
  password: string
}

interface MoodleRequestOptions {
  fetcher?: typeof fetch
  getIdToken?: () => Promise<string | null>
  storage?: StorageLike
  workerUrl?: string
}

function getStorage(storage?: StorageLike): StorageLike {
  if (storage) return storage
  if (typeof localStorage === 'undefined') throw new Error('serviço não respondeu')
  return localStorage
}

export function readMoodleToken(storage?: StorageLike): string | null {
  try {
    return getStorage(storage).getItem(MOODLE_TOKEN_STORAGE_KEY)
  } catch {
    throw new Error('serviço não respondeu')
  }
}

export function saveMoodleToken(token: string, storage?: StorageLike): void {
  if (!token) throw new Error('serviço não respondeu')
  try {
    getStorage(storage).setItem(MOODLE_TOKEN_STORAGE_KEY, token)
  } catch {
    throw new Error('serviço não respondeu')
  }
}

export function clearMoodleToken(storage?: StorageLike): void {
  try {
    getStorage(storage).removeItem(MOODLE_TOKEN_STORAGE_KEY)
  } catch {
    throw new Error('serviço não respondeu')
  }
}

export async function requestMoodleToken(
  input: MoodleTokenInput,
  options: MoodleRequestOptions = {},
): Promise<void> {
  try {
    const getIdToken =
      options.getIdToken ??
      (() => getFirebaseAuth().currentUser?.getIdToken() ?? Promise.resolve(null))
    const firebaseToken = await getIdToken()
    if (!firebaseToken) throw new Error()

    const response = await (options.fetcher ?? fetch)(
      `${(options.workerUrl ?? ASSISTANT_WORKER_URL).replace(/\/+$/, '')}/moodle/token`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${firebaseToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(input),
      },
    )
    let payload: unknown
    try {
      payload = await response.json()
    } catch {
      throw new Error('serviço não respondeu')
    }

    if (!response.ok) {
      const error =
        payload && typeof payload === 'object' && !Array.isArray(payload)
          ? (payload as Record<string, unknown>).error
          : null
      if (
        error === 'usuário ou senha inválidos' ||
        error === 'serviço não respondeu' ||
        error === 'limite de tentativas atingido'
      ) {
        throw new Error(error)
      }
      throw new Error('serviço não respondeu')
    }

    const token =
      payload && typeof payload === 'object' && !Array.isArray(payload)
        ? (payload as Record<string, unknown>).token
        : null
    if (typeof token !== 'string' || !token) throw new Error('serviço não respondeu')
    saveMoodleToken(token, options.storage)
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message === 'usuário ou senha inválidos' ||
        error.message === 'serviço não respondeu' ||
        error.message === 'limite de tentativas atingido')
    ) {
      throw error
    }
    throw new Error('serviço não respondeu')
  }
}

export function handleMoodleApiResponse(payload: unknown, storage?: StorageLike): boolean {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false
  const errorcode = (payload as Record<string, unknown>).errorcode
  if (errorcode !== 'invalidtoken') return false

  clearMoodleToken(storage)
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(MOODLE_TOKEN_INVALID_EVENT))
  }
  return true
}
