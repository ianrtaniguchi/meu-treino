import { useEffect, useState } from 'react'
import type { BusStop, BusStopLine, BusStopSchedule } from '../../data/types'
import type { GeocontrolEstimate } from './busStopDetails'
import { normalizeLineRef } from './busStopDetails'

export type LiveEstimateStatus =
  | 'loading'
  | 'ready'
  | 'disabled'
  | 'auth-required'
  | 'no-match'
  | 'unavailable'
  | 'offline'

function formatLastUpdated(timestampMs: number): string {
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(timestampMs))
}

interface BusStopPanelProps {
  stop: BusStop
  isFavorite: boolean
  nickname: string
  lines: BusStopLine[]
  schedules: BusStopSchedule[]
  address?: string
  reference?: string
  direction: string
  loadingLines: boolean
  enrichmentWarning: string | null
  estimates: GeocontrolEstimate[]
  estimatesUpdatedAt?: number | null
  liveStatus: LiveEstimateStatus
  loadingScheduleLineId: string | null
  scheduleMessage: { lineKey: string; text: string } | null
  favoriteError: string | null
  savingFavorite: boolean
  onClose: () => void
  onToggleFavorite: () => void
  onSaveNickname: (nickname: string) => void
  onSelectRoute: (ref: string) => void
  onLoadSchedules: (line: BusStopLine) => void
}

function FavoriteStar({ active }: { active: boolean }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18">
      <path
        d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9L12 3Z"
        fill={active ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export default function BusStopPanel({
  stop,
  isFavorite,
  nickname,
  lines,
  schedules,
  address,
  reference,
  direction,
  loadingLines,
  enrichmentWarning,
  estimates,
  estimatesUpdatedAt = null,
  liveStatus,
  loadingScheduleLineId,
  scheduleMessage,
  favoriteError,
  savingFavorite,
  onClose,
  onToggleFavorite,
  onSaveNickname,
  onSelectRoute,
  onLoadSchedules,
}: BusStopPanelProps) {
  const [nicknameDraft, setNicknameDraft] = useState(nickname)
  const [expandedScheduleLineId, setExpandedScheduleLineId] = useState<string | null>(null)
  useEffect(() => setNicknameDraft(nickname), [nickname, stop.id])
  useEffect(() => setExpandedScheduleLineId(null), [stop.id])

  const title =
    nickname.trim() ||
    stop.name ||
    (stop.ref ? `Ponto #${stop.ref}` : 'Ponto sem identificação')
  const place = [address, reference].filter(Boolean).join(' · ')
  const addressSummary = [
    place || 'Endereço não informado',
    stop.municipality,
  ].filter(Boolean).join(' · ')

  return (
    <section className="card stack bus-stop-sheet" role="region" aria-label="Detalhes do ponto de ônibus">
      <div className="row between" style={{ gap: 8 }}>
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <b>{title}</b>
            {stop.isTerminal && <span className="bus-stop-terminal-label">Terminal</span>}
          </div>
          <div className="muted small">
            {addressSummary}
          </div>
        </div>
        <button
          type="button"
          className="small ghost"
          onClick={onClose}
          aria-label="Fechar detalhes do ponto"
          style={{ minHeight: 44, minWidth: 44, flexShrink: 0 }}
        >
          ×
        </button>
      </div>

      <div className="bus-stop-detail-grid">
        <div>
          <span className="muted small">Sentido</span>
          <div>{direction || 'Sentido não informado'}</div>
        </div>
        <div>
          <span className="muted small">Previsão ao vivo</span>
          <div className="bus-stop-estimates" aria-live="polite">
            {liveStatus === 'disabled'
              ? 'Previsão desligada nas configurações.'
              : liveStatus === 'auth-required'
                ? 'Faça login para consultar a previsão ao vivo.'
                : liveStatus === 'no-match'
                  ? 'Sem correspondência para este ponto.'
                  : liveStatus === 'unavailable' || liveStatus === 'offline'
                    ? 'Serviço não respondeu.'
                    : liveStatus === 'loading' && estimates.length === 0
                      ? 'Consultando…'
                      : estimates.length > 0
                        ? estimates.map((estimate, index) => (
                            <span key={`${estimate.lineId || estimate.lineName || 'linha'}:${estimate.direction || ''}:${index}`}>
                              {estimate.lineId || estimate.lineName
                                ? `${estimate.lineId || estimate.lineName}: `
                                : ''}
                              {estimate.direction ? `${estimate.direction} · ` : ''}
                              {estimate.minutes} min
                            </span>
                          ))
                        : 'Sem previsões disponíveis.'}
          </div>
          {liveStatus === 'ready' &&
            estimatesUpdatedAt !== null &&
            Number.isFinite(estimatesUpdatedAt) &&
            estimatesUpdatedAt > 0 && (
              <div className="muted small">
                Última atualização: {formatLastUpdated(estimatesUpdatedAt)}
              </div>
            )}
        </div>
      </div>

      <div className="stack" style={{ gap: 6 }}>
        <button
          type="button"
          className={`small bus-stop-favorite-button${isFavorite ? ' on' : ''}`}
          onClick={onToggleFavorite}
          disabled={savingFavorite}
          aria-pressed={isFavorite}
          aria-label={isFavorite ? 'Remover ponto dos favoritos' : 'Favoritar ponto'}
        >
          <FavoriteStar active={isFavorite} />
          {isFavorite ? 'Favorito' : 'Favoritar ponto'}
        </button>
        {isFavorite && (
          <form
            className="row"
            style={{ gap: 8 }}
            onSubmit={(event) => {
              event.preventDefault()
              onSaveNickname(nicknameDraft)
            }}
          >
            <input
              type="text"
              value={nicknameDraft}
              onChange={(event) => setNicknameDraft(event.target.value)}
              placeholder="Ex.: Faculdade ou Casa"
              aria-label="Apelido do ponto favorito"
              maxLength={40}
              style={{ minHeight: 44, flex: 1, minWidth: 0 }}
            />
            <button
              type="submit"
              className="small"
              disabled={savingFavorite || nicknameDraft.trim() === nickname.trim()}
              style={{ minHeight: 44 }}
            >
              Salvar
            </button>
          </form>
        )}
        {favoriteError && <div className="small red" role="alert">{favoriteError}</div>}
      </div>

      <div className="stack" style={{ gap: 6 }}>
        <b>Linhas</b>
        <div className="muted small">
          Os horários das linhas são do quadro da Ceturb: partidas do terminal, não horário de passagem neste ponto.
        </div>
        {loadingLines && lines.length === 0 && (
          <div className="muted small">Consultando vínculos disponíveis...</div>
        )}
        {lines.length > 0 ? (
          <div className="bus-stop-line-list">
            {lines.map((line) => {
              const lineRef = line.ref || line.id
              const lineKey = normalizeLineRef(lineRef)
              const expanded = expandedScheduleLineId === lineKey
              const lineSchedules = schedules.filter(
                (schedule) => normalizeLineRef(schedule.lineId || '') === lineKey,
              )
              const lineScheduleMessage =
                scheduleMessage?.lineKey === lineKey ? scheduleMessage.text : null
              return (
                <div key={`${line.id}:${line.ref || ''}:${line.direction || ''}`} className="bus-stop-line-entry">
                  <div className="bus-stop-line-actions">
                    <button
                      type="button"
                      className="small bus-stop-line-button"
                      onClick={() => line.ref && onSelectRoute(line.ref)}
                      disabled={!line.ref}
                      aria-label={line.ref ? `Mostrar paradas da linha ${line.ref} no mapa` : line.name}
                    >
                      {line.ref && <span className="bus-badge">{line.ref}</span>}
                      <span>{line.name}{line.direction ? ` · ${line.direction}` : ''}</span>
                    </button>
                    <button
                      type="button"
                      className="small ghost bus-stop-schedule-toggle"
                      aria-expanded={expanded}
                      onClick={() => {
                        setExpandedScheduleLineId(expanded ? null : lineKey)
                        if (!expanded) onLoadSchedules(line)
                      }}
                    >
                      {expanded ? 'Ocultar horários' : 'Horários'}
                    </button>
                  </div>
                  {expanded && (
                    <div className="bus-stop-line-schedules" aria-live="polite">
                      {lineSchedules.length > 0 ? (
                        <>
                          <div className="bus-stop-schedule-list">
                            {lineSchedules.slice(0, 5).map((schedule, index) => (
                              <span
                                key={`${schedule.time}:${schedule.terminalName || ''}:${index}`}
                                className="bus-stop-schedule"
                              >
                                <b>{schedule.time}</b>
                                {schedule.terminalName && (
                                  <span className="muted small">{schedule.terminalName}</span>
                                )}
                              </span>
                            ))}
                          </div>
                          {lineScheduleMessage && loadingScheduleLineId !== lineKey && (
                            <div className="muted small" role="status">{lineScheduleMessage}</div>
                          )}
                          <div className="muted small">
                            Partidas de terminal (quadro da Ceturb), não horário de passagem neste ponto.
                          </div>
                        </>
                      ) : loadingScheduleLineId === lineKey ? (
                        <div className="muted small">Consultando horários da linha…</div>
                      ) : lineScheduleMessage ? (
                        <div className="muted small" role="status">{lineScheduleMessage}</div>
                      ) : (
                        <div className="muted small">Horários desta linha ainda não consultados.</div>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        ) : !loadingLines ? (
          <div className="muted small">
            Nenhuma linha vinculada a este ponto no OpenStreetMap ou no serviço.
          </div>
        ) : null}
        {enrichmentWarning && (
          <div className="muted small" role="status">{enrichmentWarning}</div>
        )}
      </div>

    </section>
  )
}
