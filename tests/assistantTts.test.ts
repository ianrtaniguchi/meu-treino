import { describe, expect, it } from 'vitest'
import { cleanTextForSpeech, MAX_TTS_CHARS } from '../src/lib/assistantTts'

describe('assistantTts', () => {
  it('remove marcações Markdown, emojis e URLs antes de enviar para o TTS', () => {
    const raw = '## Resumo\n- **Treino**: `barra fixa` e *flexões* 💪🔥\nVeja https://example.com/treino\n\nTudo certo!'
    expect(cleanTextForSpeech(raw)).toBe('Resumo, Treino: barra fixa e flexões , Veja link. Tudo certo!')
  })

  it('limita o texto ao máximo permitido para TTS', () => {
    const longText = 'a'.repeat(MAX_TTS_CHARS + 200)
    expect(cleanTextForSpeech(longText).length).toBe(MAX_TTS_CHARS)
  })
})
