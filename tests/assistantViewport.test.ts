import { describe, expect, it } from 'vitest'
import { getAssistantKeyboardViewport } from '../src/lib/assistantViewport'

const viewport = {
  layoutHeight: 844,
  restingHeight: 844,
  height: 488,
  offsetTop: 0,
  scale: 1,
  composerFocused: true,
  keyboardWasOpen: false,
  coarsePointer: true,
}

describe('área visível do Assistente com o teclado aberto', () => {
  it('mantém a altura quando o Safari desloca a janela visível para cima do teclado', () => {
    expect(getAssistantKeyboardViewport({ ...viewport, offsetTop: 326 })).toEqual({
      top: 326,
      height: 488,
    })
  })

  it('ajusta o chat se o navegador também reduz a altura do layout', () => {
    expect(getAssistantKeyboardViewport({ ...viewport, layoutHeight: 488 })).toEqual({
      top: 0,
      height: 488,
    })
  })

  it('restaura o chat quando o teclado fecha mesmo se o Safari mantiver um deslocamento', () => {
    expect(getAssistantKeyboardViewport({
      ...viewport, height: 844, offsetTop: 24, keyboardWasOpen: true,
    })).toBeNull()
  })

  it('preserva o estado durante o fechamento animado após o campo perder o foco', () => {
    expect(getAssistantKeyboardViewport({
      ...viewport, composerFocused: false, keyboardWasOpen: true,
    })).toEqual({ top: 0, height: 488 })
  })

  it('ignora zoom manual, mudanças pequenas e foco fora do campo de mensagem', () => {
    expect(getAssistantKeyboardViewport({ ...viewport, scale: 1.5 })).toBeNull()
    expect(getAssistantKeyboardViewport({ ...viewport, height: 790 })).toBeNull()
    expect(getAssistantKeyboardViewport({ ...viewport, composerFocused: false })).toBeNull()
  })
})
