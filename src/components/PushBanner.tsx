import { useEffect, useState } from 'react'
import type { ForegroundPush } from '../lib/notifications'

export default function PushBanner({ push, onOpen, onDismiss }: {
  push: ForegroundPush
  onOpen: () => void
  onDismiss: () => void
}) {
  const [focused, setFocused] = useState(false)
  const receivedAt = new Date(push.receivedAt)
  const workout = push.category === 'workout'
  const progress = push.progress?.match(/\d+(?:[.,]\d+)?/)?.[0]

  useEffect(() => {
    if (focused) return
    const timer = window.setTimeout(onDismiss, 10_000)
    return () => window.clearTimeout(timer)
  }, [focused, onDismiss, push])

  return (
    <button
      type="button"
      className="push-banner"
      data-category={push.category}
      data-workout={workout ? 'true' : undefined}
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
        {workout && (push.exercise || push.muscleGroup || push.progress || push.calories || push.motivationalLine) && (
          <span className="push-banner-workout" aria-label="Resumo do treino">
            <span className="push-banner-workout-meta">
              {push.muscleGroup && <span>{push.muscleGroup}</span>}
              {push.calories && <span>{push.calories} kcal</span>}
            </span>
            {push.exercise && <strong>{push.exercise}</strong>}
            {progress && <span className="push-banner-progress" aria-label={`${progress}% concluído`}><span style={{ width: `${Math.min(100, Number(progress.replace(',', '.')) || 0)}%` }} /></span>}
            {push.motivationalLine && <span className="push-banner-motivation">{push.motivationalLine}</span>}
          </span>
        )}
      </span>
    </button>
  )
}
