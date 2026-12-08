import { useEffect, useMemo, useState } from 'react'
import type { BusStop, BusStopLine, BusStopSchedule } from '../../data/types'
import type { CeturbLine, GeocontrolVehiclePosition } from '../../types/ceturb'
import {
  buildUnifiedStopDepartures,
  normalizeLineRef,
  resolveStopDisplayMetadata,
} from './busStopDetails'

export type LiveEstimateStatus =
  | 'loading'
  | 'ready'
  | 'no-vehicles'
  | 'disabled'
  | 'auth-required'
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
  catalogLines?: CeturbLine[]
  nearbyStops?: BusStop[]
  schedules: BusStopSchedule[]
  address?: string
  reference?: string
  direction: string
  loadingLines: boolean
  enrichmentWarning: string | null
  vehicles: GeocontrolVehiclePosition[]
  vehiclesUpdatedAt?: number | null
  liveStatus: LiveEstimateStatus
  loadingScheduleLineId: string | null
  scheduleMessage: { lineKey: string; text: string } | null
  favoriteError: string | null
  savingFavorite: boolean
  onClose: () => void
  onToggleFavorite: () => void
  onSaveNickname: (nickname: string) => void
  onSelectRoute: (ref: string) => void
  onOpenLineDetail?: (ref: string) => void
  onLoadSchedules: (line: BusStopLine) => void
  onRefreshLive?: () => void
  onBrowseMunicipalityLines?: (municipality: string) => void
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

function liveStatusDescription(
  liveStatus: LiveEstimateStatus,
  activeVehicleCount: number,
): { badge: string; tone: 'live' | 'scheduled' | 'warn'; message: string } {
  if (liveStatus === 'ready' && activeVehicleCount > 0) {
    return {
      badge: 'GPS Oficial Ativo',
      tone: 'live',
      message: `${activeVehicleCount} ônibus transmitindo GPS oficial nas linhas deste ponto (atualiza a cada 18s).`,
    }
  }
  if (liveStatus === 'ready' || liveStatus === 'no-vehicles') {
    return {
      badge: 'Horários Ceturb-ES',
      tone: 'scheduled',
      message: 'Nenhum veículo com GPS oficial ativo nas linhas deste ponto no momento; exibindo próximos horários programados da Ceturb-ES.',
    }
  }
  if (liveStatus === 'loading') {
    return {
      badge: 'Consultando',
      tone: 'scheduled',
      message: 'Consultando GPS oficial dos veículos…',
    }
  }
  if (liveStatus === 'disabled') {
    return {
      badge: 'Programado',
      tone: 'scheduled',
      message: 'GPS ao vivo desativado nas Configurações; exibindo horários programados da Ceturb-ES.',
    }
  }
  if (liveStatus === 'auth-required') {
    return {
      badge: 'Programado',
      tone: 'warn',
      message: 'Faça login para consultar o GPS oficial dos veículos neste ponto.',
    }
  }
  if (liveStatus === 'offline') {
    return {
      badge: 'Offline',
      tone: 'warn',
      message: 'Sem conexão com a internet; exibindo linhas e horários salvos neste aparelho.',
    }
  }
  return {
    badge: 'Programado',
    tone: 'scheduled',
    message: 'Exibindo linhas e horários programados oficiais da Ceturb-ES.',
  }
}

export default function BusStopPanel({
  stop,
  isFavorite,
  nickname,
  lines,
  catalogLines = [],
  nearbyStops = [],
  schedules,
  address,
  reference,
  direction,
  loadingLines,
  enrichmentWarning,
  vehicles,
  vehiclesUpdatedAt = null,
  liveStatus,
  loadingScheduleLineId,
  scheduleMessage,
  favoriteError,
  savingFavorite,
  onClose,
  onToggleFavorite,
  onSaveNickname,
  onSelectRoute,
  onOpenLineDetail,
  onLoadSchedules,
  onRefreshLive,
  onBrowseMunicipalityLines,
}: BusStopPanelProps) {
  const [nicknameDraft, setNicknameDraft] = useState(nickname)
  const [expandedScheduleLineId, setExpandedScheduleLineId] = useState<string | null>(null)
  const [showNicknameEdit, setShowNicknameEdit] = useState(false)

  useEffect(() => {
    setNicknameDraft(nickname)
    setExpandedScheduleLineId(null)
    setShowNicknameEdit(false)
  }, [nickname, stop.id])

  const meta = useMemo(
    () =>
      resolveStopDisplayMetadata(stop, {
        nickname,
        geocontrolAddress: address,
        geocontrolReference: reference,
        geocontrolDirection: direction,
        nearbyStops,
        lines,
      }),
    [stop, nickname, address, reference, direction, nearbyStops, lines],
  )

  const effectiveVehicles = useMemo(
    () => (liveStatus === 'ready' ? vehicles : []),
    [liveStatus, vehicles],
  )

  const unifiedRows = useMemo(
    () => buildUnifiedStopDepartures(lines, effectiveVehicles, schedules, new Date(), catalogLines),
    [lines, effectiveVehicles, schedules, catalogLines],
  )

  const statusInfo = liveStatusDescription(liveStatus, effectiveVehicles.length)

  return (
    <section className="stack bus-stop-panel" role="region" aria-label="Detalhes do ponto de ônibus">
      {/* Cabeçalho do Ponto com Favoritar em 1 toque */}
      <div className="row between" style={{ alignItems: 'flex-start', gap: 10 }}>
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <b style={{ fontSize: 15.5, lineHeight: 1.25 }}>{meta.title}</b>
            {meta.isTerminal && <span className="bus-stop-terminal-label">Terminal</span>}
            {stop.ref && !meta.platformLabel && (
              <span className="chip">#{stop.ref}</span>
            )}
          </div>
          <div className="muted small" style={{ marginTop: 3 }}>
            {meta.address}
          </div>
          <div className="muted small" style={{ marginTop: 2 }}>
            Sentido: <span style={{ color: 'var(--text)' }}>{meta.direction}</span>
          </div>
        </div>

        <div className="row" style={{ gap: 6, flexShrink: 0 }}>
          <button
            type="button"
            className={`small bus-stop-favorite-button${isFavorite ? ' on' : ''}`}
            onClick={onToggleFavorite}
            disabled={savingFavorite}
            aria-pressed={isFavorite}
            aria-label={isFavorite ? 'Remover ponto dos favoritos' : 'Favoritar ponto'}
            title={isFavorite ? 'Remover favorito' : 'Favoritar em 1 toque'}
          >
            <FavoriteStar active={isFavorite} />
            <span>{isFavorite ? 'Salvo' : 'Favoritar'}</span>
          </button>
          <button
            type="button"
            className="small ghost"
            onClick={onClose}
            aria-label="Fechar detalhes do ponto"
            style={{ minHeight: 44, minWidth: 44, padding: 0 }}
          >
            ×
          </button>
        </div>
      </div>

      {/* Apelido rápido quando favoritado */}
      {isFavorite && (
        <div className="stack" style={{ gap: 6 }}>
          {!showNicknameEdit && !nickname.trim() ? (
            <button
              type="button"
              className="small ghost"
              style={{ alignSelf: 'flex-start', paddingInline: 8, minHeight: 36 }}
              onClick={() => setShowNicknameEdit(true)}
            >
              + Definir apelido (ex.: Casa, Ifes)
            </button>
          ) : (
            <form
              className="row"
              style={{ gap: 8 }}
              onSubmit={(event) => {
                event.preventDefault()
                onSaveNickname(nicknameDraft)
                setShowNicknameEdit(false)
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
          {favoriteError && <div className="small red">{favoriteError}</div>}
        </div>
      )}

      {/* Faixa de Status AO VIVO vs Programado */}
      <div className={`bus-live-banner tone-${statusInfo.tone}`} aria-live="polite">
        <div className="row between" style={{ gap: 8 }}>
          <div className="row" style={{ gap: 8 }}>
            <span className={`bus-live-pill ${statusInfo.tone}`}>
              {statusInfo.tone === 'live' && <i className="bus-live-dot" aria-hidden="true" />}
              {statusInfo.badge}
            </span>
            {liveStatus === 'ready' &&
              effectiveVehicles.length > 0 &&
              vehiclesUpdatedAt !== null &&
              Number.isFinite(vehiclesUpdatedAt) &&
              vehiclesUpdatedAt > 0 && (
                <span className="muted small">
                  Última atualização: {formatLastUpdated(vehiclesUpdatedAt)}
                </span>
              )}
          </div>
          {onRefreshLive && (
            <button
              type="button"
              className="small ghost"
              onClick={onRefreshLive}
              style={{ minHeight: 34, padding: '4px 10px' }}
            >
              atualizar
            </button>
          )}
        </div>
        <div className="small muted" style={{ marginTop: 4, lineHeight: 1.4 }}>
          {statusInfo.message}
        </div>
      </div>

      {/* Linhas ordenadas pela chegada mais próxima */}
      <div className="stack" style={{ gap: 8 }}>
        <div className="row between">
          <b>Linhas e próximas chegadas</b>
          <span className="muted small">
            {unifiedRows.length > 0 ? `${unifiedRows.length} linha(s)` : ''}
          </span>
        </div>

        {loadingLines && unifiedRows.length === 0 && (
          <div className="muted small">Consultando linhas e horários disponíveis…</div>
        )}

        {unifiedRows.length > 0 ? (
          <div className="bus-stop-line-list">
            {unifiedRows.map((row) => {
              const lineObj: BusStopLine = lines.find(
                (l) => normalizeLineRef(l.ref || l.id) === row.lineKey,
              ) ?? {
                id: row.lineRef,
                ref: row.lineRef,
                name: row.lineName,
                direction: row.direction || undefined,
              }
              const expanded = expandedScheduleLineId === row.lineKey
              const lineSchedules = schedules.filter(
                (schedule) => normalizeLineRef(schedule.lineId || '') === row.lineKey,
              )
              const lineScheduleMessage =
                scheduleMessage?.lineKey === row.lineKey ? scheduleMessage.text : null

              return (
                <div key={`${row.lineKey}:${row.direction}`} className="bus-stop-line-card">
                  <div className="bus-stop-line-actions">
                    <button
                      type="button"
                      className="bus-stop-line-button plain-action"
                      onClick={() => {
                        if (onOpenLineDetail) onOpenLineDetail(row.lineRef)
                        else onSelectRoute(row.lineRef)
                      }}
                      aria-label={`Abrir linha ${row.lineRef} ${row.lineName}`}
                    >
                      <span className="bus-badge">{row.lineRef}</span>
                      <span className="grow" style={{ minWidth: 0 }}>
                        <span className="bus-line-card-title">{row.lineName}</span>
                        {row.direction && (
                          <span className="muted small bus-line-card-sub">{row.direction}</span>
                        )}
                      </span>
                      <span className="bus-eta-col">
                        {row.nextScheduledTime ? (
                          <>
                            <span className="bus-eta-time">
                              {row.nextScheduledTime}
                              {row.scheduledMinutesUntil !== null && row.scheduledMinutesUntil <= 120
                                ? ` · ${row.scheduledMinutesUntil}m`
                                : ''}
                            </span>
                            <span className="bus-live-pill mini scheduled">Programado</span>
                          </>
                        ) : (
                          <span className="bus-live-pill mini scheduled">Programado</span>
                        )}
                        {row.hasActiveGps && (
                          <span className="bus-live-pill mini live">
                            GPS Oficial Ativo · {row.activeGpsCount}{' '}
                            {row.activeGpsCount === 1 ? 'ônibus' : 'ônibus'}
                          </span>
                        )}
                      </span>
                    </button>

                    {row.hasActiveGps && (
                      <button
                        type="button"
                        className="small"
                        onClick={() => onSelectRoute(row.lineRef)}
                        style={{ minHeight: 36, paddingInline: 10 }}
                      >
                        Ver no mapa
                      </button>
                    )}

                    <button
                      type="button"
                      className="small ghost bus-stop-schedule-toggle"
                      aria-expanded={expanded}
                      onClick={() => {
                        setExpandedScheduleLineId(expanded ? null : row.lineKey)
                        if (!expanded) onLoadSchedules(lineObj)
                      }}
                    >
                      {expanded ? 'Ocultar' : 'Horários'}
                    </button>
                  </div>

                  {expanded && (
                    <div className="bus-stop-line-schedules" aria-live="polite">
                      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="small"
                          onClick={() => onSelectRoute(row.lineRef)}
                          style={{ minHeight: 36 }}
                        >
                          Traçado no mapa
                        </button>
                        {onOpenLineDetail && (
                          <button
                            type="button"
                            className="small primary"
                            onClick={() => onOpenLineDetail(row.lineRef)}
                            style={{ minHeight: 36 }}
                          >
                            Grade completa & Ida/Volta
                          </button>
                        )}
                      </div>
                      {lineSchedules.length > 0 ? (
                        <>
                          <div className="bus-stop-schedule-list">
                            {lineSchedules.slice(0, 6).map((schedule, index) => (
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
                          {lineScheduleMessage && loadingScheduleLineId !== row.lineKey && (
                            <div className="muted small" role="status">{lineScheduleMessage}</div>
                          )}
                          <div className="muted small">
                            Partidas de terminal (quadro oficial Ceturb-ES), não horário exato de passagem neste ponto.
                          </div>
                        </>
                      ) : loadingScheduleLineId === row.lineKey ? (
                        <div className="muted small">Consultando horários da linha na Ceturb-ES…</div>
                      ) : lineScheduleMessage ? (
                        <div className="muted small" role="status">{lineScheduleMessage}</div>
                      ) : (
                        <div className="muted small">Consultando próximas partidas programadas…</div>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        ) : !loadingLines ? (
          <div className="card stack" style={{ marginBottom: 0, background: 'var(--bg)' }}>
            <div className="small muted">
              Esta parada ({stop.municipality}) ainda não possui linhas associadas no mapa offline e o serviço ao vivo não retornou linhas ativas.
            </div>
            <div className="chips">
              {onBrowseMunicipalityLines && (
                <button
                  type="button"
                  className="small"
                  onClick={() => onBrowseMunicipalityLines(stop.municipality)}
                >
                  Explorar linhas de {stop.municipality}
                </button>
              )}
              {onRefreshLive && (
                <button type="button" className="small" onClick={onRefreshLive}>
                  Tentar novamente
                </button>
              )}
            </div>
          </div>
        ) : null}

        {enrichmentWarning && (
          <div className="muted small" role="status">{enrichmentWarning}</div>
        )}
      </div>
    </section>
  )
}
