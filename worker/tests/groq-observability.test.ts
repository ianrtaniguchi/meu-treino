import { describe, expect, it } from 'vitest'
import { groqLimits, groqUsage } from '../src/groq-observability'

describe('Groq observability', () => {
  it('keeps official dimensions and accepts zero remaining quota', () => {
    const headers = new Headers({
      'x-ratelimit-limit-requests': '1000',
      'x-ratelimit-remaining-requests': '0',
      'x-ratelimit-reset-requests': '2m59.56s',
      'x-ratelimit-limit-tokens': '8000',
      'x-ratelimit-remaining-tokens': '7900',
      'x-ratelimit-reset-tokens': '7.66s',
    })
    expect(groqLimits(headers)).toEqual({
      dailyRequests: 1000, remainingDailyRequests: 0, dailyRequestsReset: '2m59.56s',
      minuteTokens: 8000, remainingMinuteTokens: 7900, minuteTokensReset: '7.66s',
    })
  })

  it('does not log unexpected provider values', () => {
    expect(JSON.stringify(groqLimits(new Headers({
      'x-ratelimit-reset-tokens': 'unexpected provider content',
    })))).toBe('{}')
    expect(groqUsage({
      prompt_tokens: 'invalid', completion_tokens: 20, prompt_tokens_details: { cached_tokens: 0 },
    })).toMatchObject({ inputTokens: undefined, outputTokens: 20, cachedTokens: 0 })
  })
})
