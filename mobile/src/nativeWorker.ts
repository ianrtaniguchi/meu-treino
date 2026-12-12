import { fetch as expoFetch } from 'expo/fetch'
import { ASSISTANT_WORKER_URL } from '../../src/assistantConfig'
import { getFirebaseAuth } from './firebase'

export const workerUrl = process.env.EXPO_PUBLIC_ASSISTANT_WORKER_URL?.replace(/\/+$/, '') || ASSISTANT_WORKER_URL

export async function workerRequest<T>(path: string, body?: object | FormData): Promise<T> {
  const token = await getFirebaseAuth().currentUser?.getIdToken()
  if (!token) throw new Error('Entre na sua conta para usar o Assistente.')
  const form = body instanceof FormData
  const response = await expoFetch(workerUrl + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      Authorization: 'Bearer ' + token,
      ...(body && !form ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? form ? body : JSON.stringify(body) : undefined,
  })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || 'O serviço respondeu com erro ' + response.status + '.')
  return data as T
}
