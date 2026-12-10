import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { findTerminalHubForStop, GV_TERMINAL_HUBS, normalizeViaName } from '../../data/gvTerminals'
import type { BusStop } from '../../data/types'
import { useSetting } from '../../hooks'
import {
  fetchItinerary,
  fetchSchedules,
  findNextDeparture,
  getActiveDayTabForDate,
  getItinerario,
  listarItinerarios,
  obterUltimaPosicaoDoVeiculo,
  parseGeocontrolItineraries,
  parseGeocontrolVehiclePositions,
} from '../../services/ceturbService'
import type {
  CeturbLine,
  CeturbLineItineraryBundle,
  CeturbLineScheduleBundle,
  CeturbScheduleDayKey,
  GeocontrolItineraryInfo,
  GeocontrolVehiclePosition,
} from '../../types/ceturb'
import { normalizeLineRef } from './busStopDetails'

interface LineDetailViewProps {
  line: CeturbLine
  isFavorite: boolean
  onToggleFavorite: (lineId: string) => void
  onBack: () => void
  busStops?: BusStop[]
  onSelectStop?: (stop: BusStop) => void
}

const BASE_DAY_TABS: Array<{ key: CeturbScheduleDayKey; label: string }> = [
  { key: 'uteis', label: 'Útil' },
  { key: 'sabado', label: 'Sábado' },
  { key: 'domingo', label: 'Domingo' },
]

const EXTRA_DAY_TABS: Array<{ key: 'feriados' | 'atipicos'; label: string }> = [
  { key: 'feriados', label: 'Feriado' },
  { key: 'atipicos', label: 'Atípico' },
]

const VEHICLE_POLL_INTERVAL_MS = 18_000
const TRANSIENT_GPS_HOLD_MS = 45_000
const ITINERARY_RETRY_COOLDOWN_MS = 60_000

function orderRouteCoordinates(
  points: Array<{ lat: number; lon: number; label: string }>,
  startAnchor?: { lat: number; lon: number },
): Array<[number, number]> {
  if (points.length <= 2) return points.map((p) => [p.lat, p.lon])
  const remaining = [...points]
  let current = startAnchor ?? remaining[0]
  if (!startAnchor) {
    // Escolhe o ponto mais distante da média como ponta inicial aproximada
    const meanLat = remaining.reduce((s, p) => s + p.lat, 0) / remaining.length
    const meanLon = remaining.reduce((s, p) => s + p.lon, 0) / remaining.length
    let maxIdx = 0
    let maxDist = -1
    for (let i = 0; i < remaining.length; i++) {
      const d = (remaining[i].lat - meanLat) ** 2 + (remaining[i].lon - meanLon) ** 2
      if (d > maxDist) {
        maxDist = d
        maxIdx = i
      }
    }
    current = remaining.splice(maxIdx, 1)[0]
  }
  const ordered: Array<[number, number]> = [[current.lat, current.lon]]
  while (remaining.length > 0) {
    let bestIdx = 0
    let bestDist = Number.POSITIVE_INFINITY
    for (let i = 0; i < remaining.length; i++) {
      const d = (remaining[i].lat - current.lat) ** 2 + (remaining[i].lon - current.lon) ** 2
      if (d < bestDist) {
        bestDist = d
        bestIdx = i
      }
    }
    const next = remaining.splice(bestIdx, 1)[0]
    ordered.push([next.lat, next.lon])
    current = next
  }
  return ordered
}

function LineRouteMap({
  line,
  direction,
  busStops,
  itineraryBundle,
  geocontrolTrace,
  vehicles,
  gpsStatus,
  onSelectStop,
}: {
  line: CeturbLine
  direction: 'ida' | 'volta'
  busStops: BusStop[]
  itineraryBundle: CeturbLineItineraryBundle | null
  geocontrolTrace: Array<[number, number]>
  vehicles: GeocontrolVehiclePosition[]
  gpsStatus: 'live' | 'scheduled' | 'loading' | 'disabled' | 'offline'
  onSelectStop?: (stop: BusStop) => void
}) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<L.Map | null>(null)
  const overlayRef = useRef<L.LayerGroup | null>(null)
  const fittedLineRef = useRef<string>('')

  const lineRefNorm = normalizeLineRef(line.code || line.id)

  const matchedStops = useMemo(() => {
    const directOsm = busStops.filter((s) =>
      s.routeRefs.some((r) => normalizeLineRef(r) === lineRefNorm),
    )
    if (directOsm.length > 0) return directOsm
    if (!itineraryBundle) return []
    const vias = (direction === 'ida' ? itineraryBundle.ida : itineraryBundle.volta)
      .map((s) => normalizeViaName(s.street))
      .filter((v) => v.length >= 6)
    const viaSet = new Set(vias)
    return busStops.filter((s) => {
      const ns = normalizeViaName(s.street)
      if (ns && viaSet.has(ns)) return true
      const hub = findTerminalHubForStop(s)
      if (hub && hub.lineTokens.some((tok) => normalizeViaName(line.name).includes(tok))) {
        return true
      }
      return false
    })
  }, [busStops, direction, itineraryBundle, line.name, lineRefNorm])

  const terminalAnchors = useMemo(() => {
    const lineNorm = normalizeViaName(line.name)
    return GV_TERMINAL_HUBS.filter((hub) =>
      hub.lineTokens.some((tok) => lineNorm.includes(tok)),
    )
  }, [line.name])

  const polylinePoints = useMemo<Array<[number, number]>>(() => {
    if (geocontrolTrace.length >= 2) return geocontrolTrace
    const rawPts: Array<{ lat: number; lon: number; label: string }> = [
      ...terminalAnchors.map((h) => ({ lat: h.lat, lon: h.lon, label: h.shortName })),
      ...matchedStops.slice(0, 80).map((s) => ({
        lat: s.lat,
        lon: s.lon,
        label: s.name || s.street || s.ref || 'Parada',
      })),
    ]
    if (rawPts.length < 2) return []
    const anchor =
      direction === 'volta' && terminalAnchors.length > 1
        ? terminalAnchors[terminalAnchors.length - 1]
        : terminalAnchors[0]
    return orderRouteCoordinates(rawPts, anchor)
  }, [direction, geocontrolTrace, matchedStops, terminalAnchors])

  useEffect(() => {
    const node = containerRef.current
    if (!node) return
    const map = L.map(node, {
      center: [-20.3155, -40.3128],
      zoom: 12,
      scrollWheelZoom: false,
      attributionControl: false,
    })
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      updateWhenIdle: true,
    }).addTo(map)
    mapRef.current = map
    overlayRef.current = L.layerGroup().addTo(map)
    window.setTimeout(() => map.invalidateSize(), 0)
    return () => {
      map.remove()
      mapRef.current = null
      overlayRef.current = null
      fittedLineRef.current = ''
    }
  }, [])

  useEffect(() => {
    const map = mapRef.current
    const layer = overlayRef.current
    if (!map || !layer) return
    layer.clearLayers()

    if (polylinePoints.length >= 2) {
      L.polyline(polylinePoints, {
        color: '#b89b5e',
        weight: 4,
        opacity: 0.85,
        dashArray: geocontrolTrace.length >= 2 ? undefined : '7 6',
      }).addTo(layer)
    }

    for (const hub of terminalAnchors) {
      const icon = L.divIcon({
        className: 'bus-terminal-hub-pin',
        html: `<span>${hub.shortName}</span>`,
        iconSize: [110, 26],
        iconAnchor: [55, 13],
      })
      L.marker([hub.lat, hub.lon], { icon, title: hub.name }).addTo(layer)
    }

    for (const stop of matchedStops.slice(0, 60)) {
      const marker = L.circleMarker([stop.lat, stop.lon], {
        radius: 5,
        color: '#0b0d11',
        weight: 1.5,
        fillColor: '#d4bc8b',
        fillOpacity: 0.9,
      })
      if (onSelectStop) marker.on('click', () => onSelectStop(stop))
      marker.bindTooltip(stop.name || stop.street || `Ponto #${stop.ref || ''}`)
      marker.addTo(layer)
    }

    for (const bus of vehicles) {
      const icon = L.divIcon({
        className: 'bus-live-vehicle-pin',
        html: `<span>🚌 ${bus.lineCode || line.code}</span>`,
        iconSize: [68, 26],
        iconAnchor: [34, 13],
      })
      const ageSec = Math.max(0, Math.round((Date.now() - bus.updatedAtMs) / 1000))
      const label = [
        `Ônibus ${bus.prefix || bus.plate || bus.vehicleId}`,
        bus.direction || '',
        ageSec < 120 ? `há ${ageSec}s` : '',
      ]
        .filter(Boolean)
        .join(' · ')
      L.marker([bus.lat, bus.lon], { icon, zIndexOffset: 1200, title: label })
        .bindTooltip(label)
        .addTo(layer)
    }

    const fitKey = `${line.id}:${direction}`
    if (fittedLineRef.current !== fitKey) {
      const pts: Array<[number, number]> = [
        ...polylinePoints,
        ...vehicles.map((v): [number, number] => [v.lat, v.lon]),
      ]
      if (pts.length > 0) {
        map.fitBounds(L.latLngBounds(pts), { padding: [24, 24], maxZoom: 14 })
        fittedLineRef.current = fitKey
      }
    }
  }, [geocontrolTrace.length, line.code, line.id, direction, matchedStops, onSelectStop, polylinePoints, terminalAnchors, vehicles])

  return (
    <div className="card bus-glass-card stack" style={{ padding: 12, gap: 10 }}>
      <div className="row between">
        <div className="row" style={{ gap: 8 }}>
          <b>Mapa da rota ({direction === 'ida' ? 'Ida' : 'Volta'})</b>
          <span className={`bus-live-pill mini ${gpsStatus === 'live' ? 'live' : 'scheduled'}`}>
            {gpsStatus === 'live' ? `GPS Oficial · ${vehicles.length}` : 'Programado'}
          </span>
        </div>
        <span className="muted small">
          {matchedStops.length} parada(s)
        </span>
      </div>
      <div
        ref={containerRef}
        className="bus-stops-map bus-line-map"
        role="application"
        aria-label={`Mapa da linha ${line.code}`}
      />
      <div className="muted small">
        {gpsStatus === 'live'
          ? 'Posição dos ônibus atualizada automaticamente a cada 18s (pausa quando em segundo plano).'
          : gpsStatus === 'loading'
            ? 'Consultando rastreamento GPS ao vivo para esta linha…'
            : 'Traçado baseado nos terminais e paradas mapeadas; sem transmissão GPS ao vivo disponível no momento.'}
      </div>
    </div>
  )
}

export default function LineDetailView({
  line,
  isFavorite,
  onToggleFavorite,
  onBack,
  busStops = [],
  onSelectStop,
}: LineDetailViewProps) {
  const [now, setNow] = useState<Date>(() => new Date())
  const [dayTab, setDayTab] = useState<CeturbScheduleDayKey>(() => getActiveDayTabForDate(new Date()))
  const [terminalIdx, setTerminalIdx] = useState<number>(0)
  const [sectionView, setSectionView] = useState<'horarios' | 'itinerario'>('horarios')
  const [itineraryDir, setItineraryDir] = useState<'ida' | 'volta'>('ida')
  const [streetFilter, setStreetFilter] = useState<string>('')

  const [scheduleBundle, setScheduleBundle] = useState<CeturbLineScheduleBundle | null>(null)
  const [schedLoading, setSchedLoading] = useState<boolean>(true)
  const [schedError, setSchedError] = useState<string | null>(null)

  const [itineraryBundle, setItineraryBundle] = useState<CeturbLineItineraryBundle | null>(null)
  const [itinLoading, setItinLoading] = useState<boolean>(false)
  const [itinError, setItinError] = useState<string | null>(null)

  const geocontrolLiveSetting = useSetting<boolean>('geocontrolLiveEnabled', true)
  const [vehicles, setVehicles] = useState<GeocontrolVehiclePosition[]>([])
  const [geocontrolTrace, setGeocontrolTrace] = useState<Array<[number, number]>>([])
  const [gpsStatus, setGpsStatus] = useState<'live' | 'scheduled' | 'loading' | 'disabled' | 'offline'>('loading')

  // Atualiza relógio a cada 30s
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 30_000)
    return () => window.clearInterval(id)
  }, [])

  const loadSchedules = useCallback(async (force = false) => {
    setSchedLoading(true)
    setSchedError(null)
    try {
      const data = await fetchSchedules(line.id, { forceRefresh: force, lineName: line.name })
      setScheduleBundle(data)
      setTerminalIdx(0)
    } catch (e) {
      setSchedError((e as Error)?.message || 'Falha ao carregar horários.')
    } finally {
      setSchedLoading(false)
    }
  }, [line.id, line.name])

  const loadItinerary = useCallback(async (force = false) => {
    setItinLoading(true)
    setItinError(null)
    try {
      const data = await fetchItinerary(line.id, { forceRefresh: force, lineName: line.name })
      setItineraryBundle(data)
    } catch (e) {
      setItinError((e as Error)?.message || 'Falha ao carregar itinerário.')
    } finally {
      setItinLoading(false)
    }
  }, [line.id, line.name])

  useEffect(() => {
    setDayTab(getActiveDayTabForDate(new Date()))
    setSectionView('horarios')
    setItineraryBundle(null)
    void loadSchedules(false)
    void loadItinerary(false)
  }, [line.id, loadItinerary, loadSchedules])

  // Sincroniza alternância rápida Ida/Volta com o terminal de saída quando houver 2 terminais
  const resolveDayGroup = useCallback(
    (bundle: CeturbLineScheduleBundle | null, key: CeturbScheduleDayKey) => {
      if (!bundle) return undefined
      if (key === 'feriados' || key === 'atipicos') {
        return bundle.extraDays?.[key]
      }
      return bundle.days[key]
    },
    [],
  )

  const handleToggleDirection = (dir: 'ida' | 'volta') => {
    setItineraryDir(dir)
    const terms = resolveDayGroup(scheduleBundle, dayTab)?.terminals ?? []
    if (terms.length > 1) {
      setTerminalIdx(dir === 'ida' ? 0 : 1)
    }
  }

  // Rastreamento ao vivo de veículos (obterUltimaPosicaoDoVeiculo + listarItinerarios) isolado dos quadros programados
  useEffect(() => {
    if (geocontrolLiveSetting === false) {
      setGpsStatus('disabled')
      setVehicles([])
      return
    }
    if (!navigator.onLine) {
      setGpsStatus('offline')
      setVehicles([])
      return
    }
    if (geocontrolLiveSetting === undefined) return

    let active = true
    let timer: number | undefined
    let matchingItins: GeocontrolItineraryInfo[] = []
    let itineraryIndex: Map<number, GeocontrolItineraryInfo> | undefined
    let lastItinAttemptAt = 0
    let lastLiveSuccessAt = 0
    let lastLiveVehicles: GeocontrolVehiclePosition[] = []
    const normCode = normalizeLineRef(line.code || line.id)

    const pollVehicles = async () => {
      if (!active || document.visibilityState === 'hidden' || !navigator.onLine) return
      try {
        const nowTs = Date.now()
        if (matchingItins.length === 0 && nowTs - lastItinAttemptAt >= ITINERARY_RETRY_COOLDOWN_MS) {
          lastItinAttemptAt = nowTs
          const allItinJson = await listarItinerarios().catch(() => null)
          if (allItinJson) {
            const parsedItins = parseGeocontrolItineraries(allItinJson)
            itineraryIndex = new Map(parsedItins.map((it) => [it.itineraryId, it]))
            matchingItins = parsedItins.filter(
              (it) => normalizeLineRef(it.lineCode || it.lineId || '') === normCode,
            )
            const firstItin = matchingItins[0]
            if (firstItin?.itineraryId) {
              const detailJson = await getItinerario(firstItin.itineraryId).catch(() => null)
              if (detailJson && active) {
                const detailed = parseGeocontrolItineraries(detailJson)
                const withCoords = detailed.find((d) => d.coordinates && d.coordinates.length >= 2)
                if (withCoords?.coordinates) setGeocontrolTrace(withCoords.coordinates)
              }
            }
          }
        }
        const posJson = await obterUltimaPosicaoDoVeiculo([])
        const allVehicles = parseGeocontrolVehiclePositions(posJson, { itineraryIndex })
        const itinIds = new Set(matchingItins.map((i) => i.itineraryId))
        const filtered = allVehicles.filter(
          (v) =>
            normalizeLineRef(v.lineCode || v.lineId || '') === normCode ||
            (v.itineraryId !== undefined && itinIds.has(v.itineraryId)),
        )
        if (active) {
          lastLiveVehicles = filtered
          if (filtered.length > 0) lastLiveSuccessAt = Date.now()
          setVehicles(filtered)
          setGpsStatus(filtered.length > 0 ? 'live' : 'scheduled')
        }
      } catch {
        if (active) {
          // Isola oscilações transitórias (5xx/503) da Geocontrol sem derrubar a visualização nem piscar os pinos imediatamente
          const canHoldRecent =
            navigator.onLine &&
            lastLiveVehicles.length > 0 &&
            Date.now() - lastLiveSuccessAt <= TRANSIENT_GPS_HOLD_MS
          if (!canHoldRecent) {
            lastLiveVehicles = []
            setVehicles([])
            setGpsStatus(navigator.onLine ? 'scheduled' : 'offline')
          }
        }
      }
    }

    setGpsStatus('loading')
    void pollVehicles()
    timer = window.setInterval(() => {
      void pollVehicles()
    }, VEHICLE_POLL_INTERVAL_MS)

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void pollVehicles()
      }
    }
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      active = false
      if (timer !== undefined) window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [geocontrolLiveSetting, line.code, line.id])

  const visibleDayTabs = useMemo(() => {
    const extras = EXTRA_DAY_TABS.filter(
      (tab) => (scheduleBundle?.extraDays?.[tab.key]?.terminals.length ?? 0) > 0,
    )
    return [...BASE_DAY_TABS, ...extras]
  }, [scheduleBundle])

  const dayGroup = resolveDayGroup(scheduleBundle, dayTab) ?? scheduleBundle?.days.uteis
  const terminals = dayGroup?.terminals ?? []
  const activeTerminal = terminals[terminalIdx] ?? terminals[0] ?? null
  const departures = activeTerminal?.departures ?? []

  const todayAutoTab = getActiveDayTabForDate(now)
  const isViewingTodayTab = dayTab === todayAutoTab

  const nextDeparture = useMemo(() => {
    if (!activeTerminal || departures.length === 0) return null
    return findNextDeparture(departures, now)
  }, [activeTerminal, departures, now])

  const observationsMap = useMemo(() => {
    const map = new Map<string, string>()
    for (const ob of scheduleBundle?.observations ?? []) {
      map.set(ob.code, ob.description)
    }
    return map
  }, [scheduleBundle?.observations])

  const filteredStreets = useMemo(() => {
    if (!itineraryBundle) return []
    const list = itineraryDir === 'ida' ? itineraryBundle.ida : itineraryBundle.volta
    const q = streetFilter.trim().toLowerCase()
    if (!q) return list
    return list.filter((s) => s.street.toLowerCase().includes(q))
  }, [itineraryBundle, itineraryDir, streetFilter])

  return (
    <div className="stack">
      {/* Cabeçalho da Linha */}
      <div className="card bus-glass-card stack">
        <div className="row between" style={{ alignItems: 'center' }}>
          <button type="button" className="small" onClick={onBack}>
            ← voltar
          </button>
          <div className="row" style={{ gap: 6 }}>
            <button
              type="button"
              className="small"
              onClick={() => {
                void loadSchedules(true)
                void loadItinerary(true)
              }}
              disabled={schedLoading || itinLoading}
              title="Atualizar dados da Ceturb-ES"
            >
              atualizar
            </button>
            <button
              type="button"
              className={`small ${isFavorite ? 'on' : ''}`}
              onClick={() => onToggleFavorite(line.id)}
              aria-label={isFavorite ? 'Remover dos favoritos' : 'Fixar nos favoritos'}
            >
              {isFavorite ? '★ Fixada' : '☆ Fixar'}
            </button>
          </div>
        </div>

        <div>
          <div className="row" style={{ gap: 8, marginBottom: 6 }}>
            <span className="bus-badge">{line.code}</span>
            <span className="chip">
              {line.category === 'aquaviario'
                ? 'Aquaviário GV'
                : line.category === 'bikegv'
                  ? 'Bike GV'
                  : line.category === 'municipal'
                    ? 'Municipal Integrada'
                    : line.category === 'transcol'
                      ? 'Troncal Transcol'
                      : 'Alimentadora Transcol'}
            </span>
            {scheduleBundle?.effectiveDate && (
              <span className="chip">vigência: {scheduleBundle.effectiveDate}</span>
            )}
            {scheduleBundle?.stale && <span className="chip">cache salvo</span>}
          </div>
          <h3 style={{ fontSize: 16, lineHeight: 1.35 }}>
            {scheduleBundle?.lineName || line.name}
          </h3>
        </div>

        {/* Alternância rápida Ida / Volta */}
        <div className="fitness-seg" role="group" aria-label="Sentido da linha" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
          <button
            type="button"
            className={itineraryDir === 'ida' ? 'on' : ''}
            onClick={() => handleToggleDirection('ida')}
          >
            Sentido Ida {itineraryBundle ? `(${itineraryBundle.ida.length})` : ''}
          </button>
          <button
            type="button"
            className={itineraryDir === 'volta' ? 'on' : ''}
            onClick={() => handleToggleDirection('volta')}
          >
            Sentido Volta {itineraryBundle ? `(${itineraryBundle.volta.length})` : ''}
          </button>
        </div>
      </div>

      {/* Mapa da Rota + Ônibus ao Vivo */}
      <LineRouteMap
        line={line}
        direction={itineraryDir}
        busStops={busStops}
        itineraryBundle={itineraryBundle}
        geocontrolTrace={geocontrolTrace}
        vehicles={vehicles}
        gpsStatus={gpsStatus}
        onSelectStop={onSelectStop}
      />

      {/* Alternador Grade de Horários vs Lista Rua a Rua */}
      <div className="tabs" role="tablist" aria-label="Detalhes da linha">
        <button
          type="button"
          role="tab"
          aria-selected={sectionView === 'horarios'}
          className={sectionView === 'horarios' ? 'on' : ''}
          onClick={() => setSectionView('horarios')}
        >
          Horários ({departures.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={sectionView === 'itinerario'}
          className={sectionView === 'itinerario' ? 'on' : ''}
          onClick={() => setSectionView('itinerario')}
        >
          Ruas do Itinerário ({filteredStreets.length})
        </button>
      </div>

      {sectionView === 'horarios' && (
        <>
          <div
            className="fitness-seg"
            role="tablist"
            aria-label="Tipo de dia"
            style={{
              gridTemplateColumns: `repeat(${visibleDayTabs.length}, minmax(0, 1fr))`,
            }}
          >
            {visibleDayTabs.map((t) => {
              const group = resolveDayGroup(scheduleBundle, t.key)
              const count =
                group?.terminals?.reduce((acc, term) => acc + term.departures.length, 0) ?? 0
              return (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={dayTab === t.key}
                  className={dayTab === t.key ? 'on' : ''}
                  onClick={() => {
                    setDayTab(t.key)
                    setTerminalIdx(0)
                  }}
                >
                  {t.label} {scheduleBundle ? `(${count})` : ''}
                </button>
              )
            })}
          </div>

          {schedLoading && !scheduleBundle && (
            <div className="card muted small">
              Consultando horários oficiais da linha {line.code} na Ceturb-ES…
            </div>
          )}

          {schedError && !schedLoading && (
            <div className="card stack">
              <div className="amber small">{schedError}</div>
              <button type="button" className="small" onClick={() => void loadSchedules(true)}>
                tentar novamente
              </button>
            </div>
          )}

          {scheduleBundle && (
            <>
              {terminals.length > 1 && (
                <div className="card stack">
                  <div className="muted small">Terminal de partida:</div>
                  <div className="chips">
                    {terminals.map((term, idx) => (
                      <button
                        key={`${term.terminalSeq}-${term.terminalName}`}
                        type="button"
                        className={`small ${terminalIdx === idx ? 'on' : ''}`}
                        onClick={() => setTerminalIdx(idx)}
                      >
                        {term.terminalName} ({term.departures.length})
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {activeTerminal && nextDeparture && (
                <div className="card bus-next-card bus-glass-card">
                  <div className="row between">
                    <div>
                      <div className="muted small">
                        Próxima saída programada · {activeTerminal.terminalName}
                      </div>
                      <div className="row" style={{ gap: 10, marginTop: 4 }}>
                        <span className="big green">{nextDeparture.slot.time}</span>
                        {nextDeparture.slot.noteCode && (
                          <span
                            className="bus-note-badge"
                            title={
                              observationsMap.get(nextDeparture.slot.noteCode) ??
                              `Observação ${nextDeparture.slot.noteCode}`
                            }
                          >
                            obs {nextDeparture.slot.noteCode}
                          </span>
                        )}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <span className="tag-pr">
                        {!isViewingTodayTab
                          ? visibleDayTabs.find((d) => d.key === dayTab)?.label
                          : nextDeparture.isTomorrow
                            ? '1º de amanhã'
                            : nextDeparture.minutesUntil === 0
                              ? 'saindo agora'
                              : nextDeparture.minutesUntil < 60
                                ? `em ${nextDeparture.minutesUntil} min`
                                : `em ${Math.floor(nextDeparture.minutesUntil / 60)}h ${nextDeparture.minutesUntil % 60}min`}
                      </span>
                      <div className="muted small" style={{ marginTop: 4 }}>
                        agora: {now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                      </div>
                    </div>
                  </div>
                  {nextDeparture.slot.noteCode && observationsMap.has(nextDeparture.slot.noteCode) && (
                    <div className="muted small" style={{ marginTop: 8 }}>
                      [{nextDeparture.slot.noteCode}] {observationsMap.get(nextDeparture.slot.noteCode)}
                    </div>
                  )}
                </div>
              )}

              {!activeTerminal || departures.length === 0 ? (
                <div className="card muted small">
                  Nenhuma partida cadastrada para {visibleDayTabs.find((d) => d.key === dayTab)?.label} nesta linha.
                </div>
              ) : (
                <div className="card stack">
                  <div className="row between">
                    <b>Saídas de {activeTerminal.terminalName}</b>
                    <span className="muted small">{departures.length} partidas</span>
                  </div>
                  <div className="bus-time-grid">
                    {departures.map((slot, idx) => {
                      const isNext = nextDeparture?.index === idx
                      const isPast =
                        isViewingTodayTab &&
                        !nextDeparture?.isTomorrow &&
                        nextDeparture !== null &&
                        idx < nextDeparture.index
                      return (
                        <div
                          key={`${slot.time}-${slot.noteCode ?? ''}-${idx}`}
                          className={`bus-time-pill${isNext ? ' next' : ''}${isPast ? ' past' : ''}`}
                          title={
                            slot.noteCode
                              ? `${slot.time} — [${slot.noteCode}] ${observationsMap.get(slot.noteCode) ?? ''}`
                              : slot.time
                          }
                        >
                          <span>{slot.time}</span>
                          {slot.noteCode && <sup className="bus-time-sup">{slot.noteCode}</sup>}
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}

              {scheduleBundle.observations.length > 0 && (
                <div className="card stack">
                  <b>Observações de partida</b>
                  {scheduleBundle.observations.map((ob) => (
                    <div key={ob.code} className="row" style={{ alignItems: 'baseline', gap: 8 }}>
                      <span className="bus-note-badge">{ob.code}</span>
                      <span className="small grow">{ob.description}</span>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </>
      )}

      {sectionView === 'itinerario' && (
        <>
          <div className="card stack">
            <input
              type="search"
              placeholder="Filtrar rua, avenida ou bairro no trajeto…"
              value={streetFilter}
              onChange={(e) => setStreetFilter(e.target.value)}
              aria-label="Filtrar rua no itinerário"
            />
          </div>

          {itinLoading && !itineraryBundle && (
            <div className="card muted small">
              Carregando itinerário da linha {line.code} na Ceturb-ES…
            </div>
          )}

          {itinError && !itinLoading && (
            <div className="card stack">
              <div className="amber small">{itinError}</div>
              <button type="button" className="small" onClick={() => void loadItinerary(true)}>
                tentar novamente
              </button>
            </div>
          )}

          {itineraryBundle && (
            <div className="card">
              {filteredStreets.length === 0 ? (
                <div className="muted small">
                  Nenhuma via encontrada para o filtro informado neste sentido.
                </div>
              ) : (
                filteredStreets.map((st) => (
                  <div key={`${itineraryDir}-${st.sequence}-${st.street}`} className="item">
                    <span className="chip" style={{ minWidth: 34, textAlign: 'center' }}>
                      {st.sequence}
                    </span>
                    <span className="small grow">{st.street}</span>
                  </div>
                ))
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}
