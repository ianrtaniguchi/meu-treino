interface AssistantViewportMetrics {
  layoutHeight: number
  restingHeight: number
  height: number
  offsetTop: number
  scale: number
  composerFocused: boolean
  keyboardWasOpen: boolean
  coarsePointer: boolean
}

export function getAssistantKeyboardViewport(metrics: AssistantViewportMetrics) {
  const heightLoss = Math.max(metrics.layoutHeight, metrics.restingHeight) - metrics.height
  if (
    !metrics.coarsePointer ||
    (!metrics.composerFocused && !metrics.keyboardWasOpen) ||
    Math.abs(metrics.scale - 1) > 0.02 ||
    heightLoss < 96
  ) {
    return null
  }
  return {
    top: Math.max(0, Math.round(metrics.offsetTop)),
    height: Math.floor(metrics.height),
  }
}

export function observeAssistantKeyboard(
  isComposerFocused: () => boolean,
  onHeightChange: () => void,
): () => void {
  const root = document.documentElement
  const viewport = window.visualViewport
  const touchPointer = window.matchMedia('(any-pointer: coarse)')
  let restingHeight = window.innerHeight
  let layoutWidth = window.innerWidth
  let previousHeight: number | null = null
  let frame: number | undefined

  const update = () => {
    const layoutHeight = window.innerHeight
    const height = viewport?.height ?? layoutHeight
    const scale = viewport?.scale ?? 1
    const composerFocused = isComposerFocused()
    if (window.innerWidth !== layoutWidth) {
      layoutWidth = window.innerWidth
      restingHeight = layoutHeight
    }
    const keyboard = getAssistantKeyboardViewport({
      layoutHeight,
      restingHeight,
      height,
      offsetTop: viewport?.offsetTop ?? 0,
      scale,
      composerFocused,
      keyboardWasOpen: previousHeight !== null,
      coarsePointer: touchPointer.matches,
    })
    if (!keyboard && !composerFocused && scale === 1) restingHeight = layoutHeight

    if (keyboard) {
      root.style.setProperty('--assistant-vv-top', `${keyboard.top}px`)
      root.style.setProperty('--assistant-vv-height', `${keyboard.height}px`)
      root.dataset.assistantKeyboard = 'open'
    } else if (previousHeight !== null) {
      reset()
    }

    const nextHeight = keyboard?.height ?? null
    if (previousHeight !== nextHeight) {
      previousHeight = nextHeight
      onHeightChange()
    }
  }

  const scheduleUpdate = () => {
    if (frame !== undefined) return
    frame = window.requestAnimationFrame(() => {
      frame = undefined
      update()
    })
  }
  const reset = () => {
    delete root.dataset.assistantKeyboard
    root.style.removeProperty('--assistant-vv-top')
    root.style.removeProperty('--assistant-vv-height')
  }

  update()
  viewport?.addEventListener('resize', scheduleUpdate)
  viewport?.addEventListener('scroll', scheduleUpdate)
  window.addEventListener('resize', scheduleUpdate)
  document.addEventListener('focusin', scheduleUpdate)
  document.addEventListener('focusout', scheduleUpdate)
  return () => {
    viewport?.removeEventListener('resize', scheduleUpdate)
    viewport?.removeEventListener('scroll', scheduleUpdate)
    window.removeEventListener('resize', scheduleUpdate)
    document.removeEventListener('focusin', scheduleUpdate)
    document.removeEventListener('focusout', scheduleUpdate)
    if (frame !== undefined) window.cancelAnimationFrame(frame)
    reset()
  }
}
