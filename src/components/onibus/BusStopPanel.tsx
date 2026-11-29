import { useEffect, useState } from 'react'
import type { BusStop, BusStopLine, BusStopSchedule } from '../../data/types'

interface BusStopPanelProps {
  stop: BusStop
  isFavorite: boolean
  nickname: string
  lines: BusStopLine[]
  schedules: BusStopSchedule[]
  address?: string
  reference?: string
  loadingLines: boolean
  enrichmentWarning: string | null
  favoriteError: string | null
  savingFavorite: boolean
  onClose: () => void
  onToggleFavorite: () => void
  onSaveNickname: (nickname: string) => void
  onSelectRoute: (ref: string) => void
}

export default function BusStopPanel({
  stop,
  isFavorite,
  nickname,
  lines,
  schedules,
  address,
  reference,
  loadingLines,
  enrichmentWarning,
  favoriteError,
  savingFavorite,
  onClose,
  onToggleFavorite,
  onSaveNickname,
  onSelectRoute,
}: BusStopPanelProps) {
  const [nicknameDraft, setNicknameDraft] = useState(nickname)
  useEffect(() => setNicknameDraft(nickname), [nickname, stop.id])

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
          <div>{stop.direction || 'Sentido não informado'}</div>
        </div>
        <div>
          <span className="muted small">Previsão ao vivo</span>
          <div>Indisponível</div>
        </div>
      </div>

      <div className="stack" style={{ gap: 6 }}>
        <button
          type="button"
          className={`small ${isFavorite ? 'on' : 'ghost'}`}
          onClick={onToggleFavorite}
          disabled={savingFavorite}
          style={{ minHeight: 44, alignSelf: 'flex-start' }}
          aria-pressed={isFavorite}
        >
          {isFavorite ? 'Remover dos favoritos' : 'Favoritar ponto'}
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
        {loadingLines && lines.length === 0 && (
          <div className="muted small">Consultando vínculos disponíveis...</div>
        )}
        {lines.length > 0 ? (
          <div className="bus-stop-line-list">
            {lines.map((line) => (
              <button
                key={`${line.id}:${line.ref || ''}`}
                type="button"
                className="small bus-stop-line-button"
                onClick={() => line.ref && onSelectRoute(line.ref)}
                disabled={!line.ref}
                aria-label={line.ref ? `Mostrar paradas da linha ${line.ref} no mapa` : line.name}
              >
                {line.ref && <span className="bus-badge">{line.ref}</span>}
                <span>{line.name}</span>
              </button>
            ))}
          </div>
        ) : !loadingLines ? (
          <div className="muted small">Linhas não identificadas para este ponto.</div>
        ) : null}
        {enrichmentWarning && (
          <div className="muted small" role="status">{enrichmentWarning}</div>
        )}
      </div>

      <div className="stack" style={{ gap: 6 }}>
        <b>Horários programados</b>
        {schedules.length > 0 ? (
          <div className="bus-stop-schedule-list">
            {schedules.slice(0, 8).map((schedule, index) => (
              <span key={`${schedule.time}:${schedule.lineId || ''}:${index}`} className="bus-stop-schedule">
                <b>{schedule.time}</b>
                {schedule.lineId && <span className="muted small">Linha {schedule.lineId}</span>}
                {schedule.direction && <span className="muted small">{schedule.direction}</span>}
              </span>
            ))}
          </div>
        ) : (
          <div className="muted small">Horários programados não disponíveis para este ponto.</div>
        )}
      </div>
    </section>
  )
}
