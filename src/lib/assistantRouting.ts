import { isCloudModelPreference, type CloudModelPreference } from '../../shared/assistant-routing'

export interface AssistantRoutingDiagnostics {
  provider: string
  model: string
  reason: 'simple' | 'complex' | 'manual'
  fallbackStatus?: number
  attempts: Array<{
    latencyMs: number
    estimatedInputTokens: number
    inputTokens?: number
    outputTokens?: number
    remainingDailyRequests?: number
    remainingMinuteTokens?: number
  }>
}

let latest: { uid: string; value: AssistantRoutingDiagnostics } | undefined

export function rememberRoutingDiagnostics(uid: string, value: AssistantRoutingDiagnostics) {
  latest = { uid, value }
}

export function getRoutingDiagnostics(uid: string) {
  return latest?.uid === uid ? latest.value : undefined
}

export function getCloudModel(uid?: string | null): CloudModelPreference {
  try {
    const value = localStorage.getItem(`assistantCloudModel:${uid ?? ''}`)
    return isCloudModelPreference(value) ? value : 'auto'
  } catch {
    return 'auto'
  }
}

export function saveCloudModel(uid: string, model: CloudModelPreference) {
  try {
    localStorage.setItem(`assistantCloudModel:${uid}`, model)
    return true
  } catch {
    return false
  }
}

export function getQwenVision(uid?: string | null) {
  try { return localStorage.getItem(`assistantQwenVision:${uid ?? ''}`) === '1' } catch { return false }
}

export function saveQwenVision(uid: string, enabled: boolean) {
  try {
    localStorage.setItem(`assistantQwenVision:${uid}`, enabled ? '1' : '0')
    return true
  } catch {
    return false
  }
}
