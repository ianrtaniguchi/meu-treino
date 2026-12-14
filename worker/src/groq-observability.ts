function count(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

export function groqUsage(usage?: {
  prompt_tokens?: unknown
  completion_tokens?: unknown
  prompt_tokens_details?: { cached_tokens?: unknown }
} | null) {
  return {
    inputTokens: count(usage?.prompt_tokens),
    outputTokens: count(usage?.completion_tokens),
    cachedTokens: count(usage?.prompt_tokens_details?.cached_tokens),
  }
}

export function groqLimits(headers: Headers) {
  const headerCount = (name: string) => {
    const value = headers.get(name)
    return value && /^\d+$/.test(value) ? count(Number(value)) : undefined
  }
  const reset = (name: string) => {
    const value = headers.get(name)
    return value && /^(?:\d+(?:\.\d+)?(?:h|m|s|ms))+$/.test(value) ? value : undefined
  }
  return {
    dailyRequests: headerCount('x-ratelimit-limit-requests'),
    remainingDailyRequests: headerCount('x-ratelimit-remaining-requests'),
    dailyRequestsReset: reset('x-ratelimit-reset-requests'),
    minuteTokens: headerCount('x-ratelimit-limit-tokens'),
    remainingMinuteTokens: headerCount('x-ratelimit-remaining-tokens'),
    minuteTokensReset: reset('x-ratelimit-reset-tokens'),
  }
}
