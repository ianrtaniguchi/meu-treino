import { getApps, initializeApp } from 'firebase/app'
import * as FirebaseAuth from 'firebase/auth'
import {
  getAuth, initializeAuth, onAuthStateChanged,
  GoogleAuthProvider, signInWithCredential, signInWithEmailAndPassword, sendPasswordResetEmail,
  signOut, type Persistence, type User,
} from 'firebase/auth'
import { collection, doc, getDocsFromServer, getFirestore, runTransaction } from 'firebase/firestore'
import { useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import { GoogleSignin, isSuccessResponse } from '@react-native-google-signin/google-signin'
import * as SecureStore from 'expo-secure-store'
import { firebaseConfig } from '../../src/firebaseConfig'
import { acknowledge, deviceValue, mergeGuestData, mergeSnapshot, recordsFor, setDeviceValue, setScope, subscribeStore } from './store'
import { canSync, isCloudRecord } from './records'

const keyOf = (key: string) => key.replace(/[^\w.-]/g, '_')
const persistence = {
  async getItem(raw: string) {
    return SecureStore.getItemAsync(keyOf(raw))
  },
  async setItem(raw: string, value: string) {
    await SecureStore.setItemAsync(keyOf(raw), value)
  },
  async removeItem(raw: string) {
    await SecureStore.deleteItemAsync(keyOf(raw))
  },
}

const { getReactNativePersistence } = FirebaseAuth as typeof FirebaseAuth & {
  getReactNativePersistence(storage: typeof persistence): Persistence
}

const existingApp = getApps()[0]
const app = existingApp ?? initializeApp(firebaseConfig)
const auth = existingApp ? getAuth(app) : initializeAuth(app, {
  persistence: getReactNativePersistence(persistence),
})
export const firestore = getFirestore(app)
export const getFirebaseAuth = () => auth

const googleClientId = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID
export const googleEnabled = Boolean(googleClientId)
if (googleClientId) GoogleSignin.configure({ iosClientId: googleClientId })

export async function signInGoogle() {
  if (!googleEnabled) throw new Error('Cliente Google iOS ainda não configurado neste build.')
  const login = await GoogleSignin.signIn()
  if (!isSuccessResponse(login)) return
  const token = login.data.idToken
  if (!token) throw new Error('O Google não retornou a credencial da conta.')
  await signInWithCredential(auth, GoogleAuthProvider.credential(token))
}

export const signInEmail = (email: string, password: string) => signInWithEmailAndPassword(auth, email.trim(), password)
export const resetPassword = (email: string) => sendPasswordResetEmail(auth, email.trim())
export const signOutAccount = () => signOut(auth)

type State = { ready: boolean; user: User | null; syncing: boolean; error: string | null; guestCount: number }
let state: State = { ready: false, user: null, syncing: false, error: null, guestCount: 0 }
const listeners = new Set<() => void>()
const setState = (patch: Partial<State>) => {
  state = { ...state, ...patch }
  for (const callback of listeners) callback()
}
export const getSyncStatus = () => state
export const useAccount = () => useSyncExternalStore(callback => {
  listeners.add(callback)
  return () => { listeners.delete(callback) }
}, getSyncStatus)

let inFlight: Promise<void> | null = null
export function syncRecords() {
  if (!state.user || state.guestCount || inFlight) return inFlight ?? Promise.resolve()
  const owner = state.user.uid
  setState({ syncing: true, error: null })
  inFlight = (async () => {
    try {
      const ref = collection(firestore, 'users', owner, 'records')
      const cloud = await getDocsFromServer(ref)
      const records = cloud.docs.map(item => ({ ...item.data(), id: item.id })).filter(isCloudRecord).filter(canSync)
      mergeSnapshot(owner, records)
      if (auth.currentUser?.uid !== owner) return
      const outbox = recordsFor(owner, { dirty: true }).filter(canSync)
      for (let i = 0; i < outbox.length && auth.currentUser?.uid === owner; i += 50) {
        const batch = outbox.slice(i, i + 50)
        const newer = await runTransaction(firestore, async transaction => {
          const refs = batch.map(item => doc(ref, item.id))
          const snapshots = await Promise.all(refs.map(item => transaction.get(item)))
          const updated = []
          for (const [index, record] of batch.entries()) {
            const data = { ...snapshots[index].data(), id: snapshots[index].id }
            if (isCloudRecord(data) && data.updatedAt >= record.updatedAt) {
              updated.push(data)
            } else {
              transaction.set(refs[index], record)
            }
          }
          return updated
        })
        mergeSnapshot(owner, newer)
        acknowledge(owner, batch)
      }
      setDeviceValue('lastSync:' + owner, Date.now())
    } catch {
      if (state.user?.uid === owner) setState({ error: 'Sincronização indisponível. Os dados locais serão reenviados.' })
    } finally {
      inFlight = null
      setState({ syncing: false })
      if (state.user && state.user.uid !== owner) void syncRecords()
    }
  })()
  return inFlight
}

export function resolveGuestData(include: boolean) {
  const user = state.user
  if (!user) return
  if (include) mergeGuestData(user.uid)
  setDeviceValue('firstLogin:' + user.uid, true)
  setState({ guestCount: 0 })
  void syncRecords()
}

onAuthStateChanged(auth, user => {
  setScope(user?.uid ?? null)
  const guestCount = user && !deviceValue('firstLogin:' + user.uid, false)
    ? recordsFor('guest', { dirty: true }).filter(canSync).length
    : 0
  setState({ user, ready: true, error: null, guestCount })
  if (!guestCount && user) {
    setDeviceValue('firstLogin:' + user.uid, true)
    void syncRecords()
  }
})

let syncTimer: ReturnType<typeof setTimeout>
subscribeStore(() => {
  if (!state.user || state.syncing || state.guestCount || !recordsFor(state.user.uid, { dirty: true }).length) return
  clearTimeout(syncTimer)
  syncTimer = setTimeout(() => { void syncRecords() }, 800)
})
AppState.addEventListener('change', next => {
  if (next === 'active') void syncRecords()
})
