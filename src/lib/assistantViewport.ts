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

export function observeAppKeyboard(): () => void {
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
    const active = document.activeElement
    const composerFocused =
      (active instanceof HTMLTextAreaElement && !active.readOnly) ||
      (active instanceof HTMLInputElement && !active.readOnly &&
        ['text', 'search', 'email', 'password', 'tel', 'url', 'number'].includes(active.type))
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
    if (!keyboard && scale === 1) {
      // iOS may retain a shorter fixed-position containing block after launch
      // or resume. Size the shell from the measured window instead of that block.
      const appHeight = Math.max(layoutHeight, height)
      root.style.setProperty('--app-viewport-height', `${Math.round(appHeight)}px`)
      if (!composerFocused) restingHeight = appHeight
    }

    if (keyboard) {
      root.style.setProperty('--keyboard-viewport-top', `${keyboard.top}px`)
      root.style.setProperty('--keyboard-viewport-height', `${keyboard.height}px`)
      root.dataset.keyboard = 'open'
    } else if (previousHeight !== null) {
      reset()
    }

    previousHeight = keyboard?.height ?? null
  }

  const scheduleUpdate = () => {
    if (frame !== undefined) return
    frame = window.requestAnimationFrame(() => {
      frame = undefined
      update()
    })
  }
  const reset = () => {
    delete root.dataset.keyboard
    root.style.removeProperty('--keyboard-viewport-top')
    root.style.removeProperty('--keyboard-viewport-height')
  }

  update()
  viewport?.addEventListener('resize', scheduleUpdate)
  viewport?.addEventListener('scroll', scheduleUpdate)
  window.addEventListener('resize', scheduleUpdate)
  window.addEventListener('pageshow', scheduleUpdate)
  window.addEventListener('orientationchange', scheduleUpdate)
  document.addEventListener('visibilitychange', scheduleUpdate)
  // Safari can settle its standalone viewport after the first paint without resize.
  const settleTimers = [100, 500, 1000].map(delay => window.setTimeout(scheduleUpdate, delay))
  document.addEventListener('focusin', scheduleUpdate)
  document.addEventListener('focusout', scheduleUpdate)
  return () => {
    viewport?.removeEventListener('resize', scheduleUpdate)
    viewport?.removeEventListener('scroll', scheduleUpdate)
    window.removeEventListener('resize', scheduleUpdate)
    window.removeEventListener('pageshow', scheduleUpdate)
    window.removeEventListener('orientationchange', scheduleUpdate)
    document.removeEventListener('visibilitychange', scheduleUpdate)
    settleTimers.forEach(timer => window.clearTimeout(timer))
    root.style.removeProperty('--app-viewport-height')
    document.removeEventListener('focusin', scheduleUpdate)
    document.removeEventListener('focusout', scheduleUpdate)
    if (frame !== undefined) window.cancelAnimationFrame(frame)
    reset()
  }
}
