import { useEffect, useState } from 'react'
import type { ForegroundPush } from '../lib/notifications'

export default function PushBanner({ push, onOpen, onDismiss }: {
  push: ForegroundPush
  onOpen: () => void
  onDismiss: () => void
}) {
  const [focused, setFocused] = useState(false)
  const receivedAt = new Date(push.receivedAt)

  useEffect(() => {
    if (focused) return
    const timer = window.setTimeout(onDismiss, 10_000)
    return () => window.clearTimeout(timer)
  }, [focused, onDismiss, push])

  return (
    <button
      type="button"
      className="push-banner"
      aria-label={['Abrir notificação', push.title, push.body].filter(Boolean).join('. ')}
      onClick={onOpen}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onDismiss()
      }}
    >
      <img className="push-banner-icon" src={`${import.meta.env.BASE_URL}icon-192.png`} alt="" width="44" height="44" />
      <span className="push-banner-content">
        <span className="push-banner-header">
          <strong>{push.title}</strong>
          <time dateTime={receivedAt.toISOString()} title={receivedAt.toLocaleString('pt-BR')}>agora</time>
        </span>
        {push.body && <span className="push-banner-message">{push.body}</span>}
      </span>
    </button>
  )
}
