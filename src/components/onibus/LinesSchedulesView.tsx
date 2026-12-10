import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type TouchEvent as ReactTouchEvent,
} from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import {
  ensureCeturbCorridorsLoaded,
  fetchItinerary,
  fetchSchedules,
  filterLines,
  findCorridorLinesForStop,
  GeocontrolHttpError,
  listarItinerarios,
  listarPontosDeParada,
  obterUltimaPosicaoDoVeiculo,
  parseGeocontrolItineraries,
  parseGeocontrolVehiclePositions,
  pesquisarPontosDeParadaPorTermos,
  type GeocontrolJson,
} from '../../services/ceturbService'
import {
  findTerminalHubForStop,
  getCeturbLinesForTerminalHub,
  GV_TERMINAL_HUBS,
  isPlatformRef,
  type GvTerminalHub,
} from '../../data/gvTerminals'
import type { CeturbLine, GeocontrolItineraryInfo, GeocontrolVehiclePosition } from '../../types/ceturb'
import {
  cacheBusStopLines,
  cacheBusStopSchedules,
  ensureBusStopsCached,
  getCachedBusStopLines,
  getCachedBusStopSchedules,
  getCachedBusStops,
  removeBusStopFavorite,
  saveBusStopFavorite,
} from '../../data/busStops'
import { db } from '../../data/db'
import { useSetting } from '../../hooks'
import type {
  BusStop,
  BusStopFavorite,
  BusStopLine,
  BusStopLineCache,
  BusStopSchedule,
} from '../../data/types'
import {
  buildTerminalAwareClusters,
  busStopDistanceMeters,
  findNearbyBusStops,
  getBusStopsForAggregation,
  getVisibleBusStops,
  groupTerminalMarkers,
  type TerminalHubStops,
} from './busStopViewport'
import {
  extractGeocontrolStopIds,
  extractGeocontrolStops,
  getClosestGeocontrolStopDistance,
  getGeocontrolBusStopLinesForStops,
  getGeocontrolProgrammedSchedulesForStops,
  getOsmBusStopLines,
  getUpcomingCeturbSchedules,
  mergeBusStopLines,
  normalizeLineRef,
  resolveStopDisplayMetadata,
  selectBestGeocontrolStopMatch,
  type GeocontrolStopDetail,
} from './busStopDetails'
import { normalizeBusStopSearchText, searchBusStops } from './busStopSearch'
import BusStopPanel, { type LiveEstimateStatus } from './BusStopPanel'
import LineDetailView from './LineDetailView'

interface LinesSchedulesViewProps {
  lines: CeturbLine[]
  loading: boolean
  error: string | null
  favoriteIds: string[]
  onToggleFavorite: (lineId: string) => void
  onRefreshLines: () => void
  selectedLine: CeturbLine | null
  onSelectLine: (line: CeturbLine | null) => void
  mode?: 'mapa' | 'linhas'
  initialLineQuery?: string
  onOpenRoutePlanner?: (destinationQuery?: string) => void
  onSwitchMode?: (mode: 'mapa' | 'linhas', query?: string) => void
}

const QUICK_FILTERS = ['500', '501', '503', '506', '507', '508', 'Ifes', 'Aquaviário']
const LIVE_POLL_INTERVAL_MS = 18_000

type SheetSnap = 'peek' | 'half' | 'full'

function SearchIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none">
      <circle cx="10.8" cy="10.8" r="6.3" stroke="currentColor" strokeWidth="1.8" />
      <path d="m15.5 15.5 4 4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  )
}

function StarIcon({ active }: { active: boolean }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16">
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

function GpsIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="17" height="17" fill="none">
      <circle cx="12" cy="12" r="3.5" stroke="currentColor" strokeWidth="1.8" />
      <path d="M12 2v3M12 19v3M2 12h3M19 12h3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  )
}

function localServiceDate(): string {
  const now = new Date()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${day}`
}

function BusStopsMap({
  busStops,
  loadError,
  selectedBusStop,
  userLocation,
  activeRouteRef,
  liveVehicles,
  onSelectBusStop,
  onSelectTerminalHub,
  onSelectTerminalGroup,
  onSelectClusterStops,
  onUserLocationFound,
  onClearRoute,
  favorites,
  focusTarget,
}: {
  busStops: BusStop[]
  loadError: string
  selectedBusStop: BusStop | null
  userLocation: [number, number] | null
  activeRouteRef: string | null
  liveVehicles: GeocontrolVehiclePosition[]
  onSelectBusStop: (stop: BusStop) => void
  onSelectTerminalHub: (hub: GvTerminalHub, stops: BusStop[]) => void
  onSelectTerminalGroup: (group: TerminalHubStops[]) => void
  onSelectClusterStops: (stops: BusStop[], label: string) => void
  onUserLocationFound: (location: [number, number]) => void
  onClearRoute: () => void
  favorites: BusStopFavorite[]
  focusTarget: { lat: number; lon: number; zoom: number; nonce: number } | null
}) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<L.Map | null>(null)
  const markerLayerRef = useRef<L.LayerGroup | null>(null)
  const routeLayerRef = useRef<L.LayerGroup | null>(null)
  const vehicleLayerRef = useRef<L.LayerGroup | null>(null)
  const fittedInitialBoundsRef = useRef(false)
  const [locating, setLocating] = useState(false)
  const [mapError, setMapError] = useState('')
  const [mapVersion, setMapVersion] = useState(0)
  const [offline, setOffline] = useState(!navigator.onLine)
  const [tilesUnavailable, setTilesUnavailable] = useState(false)

  const favoriteByStopId = useMemo(
    () => new Map(favorites.map((favorite) => [favorite.stopId, favorite])),
    [favorites],
  )

  const routeStops = useMemo(() => {
    if (!activeRouteRef) return busStops
    const activeRef = normalizeLineRef(activeRouteRef)
    return busStops.filter((stop) =>
      stop.routeRefs.some((ref) => normalizeLineRef(ref) === activeRef),
    )
  }, [activeRouteRef, busStops])

  const locatedStops = useMemo(() => {
    if (!userLocation || activeRouteRef) return routeStops
    const nearby = routeStops.filter(
      (stop) => L.latLng(userLocation).distanceTo([stop.lat, stop.lon]) <= 10_000,
    )
    const included = new Set(nearby.map((stop) => stop.id))
    for (const stop of routeStops) {
      if (favoriteByStopId.has(stop.id)) included.add(stop.id)
    }
    return routeStops.filter((stop) => included.has(stop.id))
  }, [activeRouteRef, favoriteByStopId, routeStops, userLocation])

  useEffect(() => {
    const node = containerRef.current
    if (!node) return
    const map = L.map(node, {
      center: [-20.3155, -40.3128],
      zoom: 12,
      scrollWheelZoom: false,
      attributionControl: false,
      zoomControl: false,
    })
    L.control.zoom({ position: 'topright' }).addTo(map)
    L.control.attribution({ position: 'bottomleft', prefix: false }).addTo(map)
    const tileLayer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OSM',
      maxZoom: 19,
      updateWhenIdle: true,
      updateWhenZooming: false,
    }).addTo(map)
    tileLayer.on('tileerror', () => setTilesUnavailable(true))
    tileLayer.on('tileload', () => setTilesUnavailable(false))
    const updateViewport = () => setMapVersion((version) => version + 1)
    map.on('moveend zoomend', updateViewport)
    mapRef.current = map
    routeLayerRef.current = L.layerGroup().addTo(map)
    markerLayerRef.current = L.layerGroup().addTo(map)
    vehicleLayerRef.current = L.layerGroup().addTo(map)
    window.setTimeout(() => map.invalidateSize(), 0)
    return () => {
      map.off('moveend zoomend', updateViewport)
      map.remove()
      mapRef.current = null
      markerLayerRef.current = null
      routeLayerRef.current = null
      vehicleLayerRef.current = null
      fittedInitialBoundsRef.current = false
    }
  }, [])

  useEffect(() => {
    const updateOnlineState = () => setOffline(!navigator.onLine)
    window.addEventListener('online', updateOnlineState)
    window.addEventListener('offline', updateOnlineState)
    updateOnlineState()
    return () => {
      window.removeEventListener('online', updateOnlineState)
      window.removeEventListener('offline', updateOnlineState)
    }
  }, [])

  // Renderiza pontos + clusters inteligentes de terminais
  useEffect(() => {
    const map = mapRef.current
    const layer = markerLayerRef.current
    const routeLayer = routeLayerRef.current
    if (!map || !layer || !routeLayer) return
    layer.clearLayers()
    routeLayer.clearLayers()

    if (userLocation) {
      L.circleMarker(userLocation, {
        radius: 7,
        color: '#ffffff',
        weight: 2.5,
        fillColor: '#3b82f6',
        fillOpacity: 1,
      })
        .bindTooltip('Você está aqui')
        .addTo(routeLayer)
    }

    if (activeRouteRef && routeStops.length >= 2) {
      const pts = routeStops.map((s): [number, number] => [s.lat, s.lon])
      L.polyline(pts, {
        color: '#b89b5e',
        weight: 3.5,
        opacity: 0.85,
        dashArray: '6 5',
      }).addTo(routeLayer)
    }

    if (locatedStops.length === 0) return

    if (!userLocation && !fittedInitialBoundsRef.current) {
      const bounds = L.latLngBounds(locatedStops.map((stop) => [stop.lat, stop.lon]))
      map.fitBounds(bounds, { padding: [24, 24], maxZoom: 13 })
      fittedInitialBoundsRef.current = true
    }

    const currentBounds = map.getBounds()
    const visibleStops = getVisibleBusStops(locatedStops, {
      north: currentBounds.getNorth(),
      south: currentBounds.getSouth(),
      east: currentBounds.getEast(),
      west: currentBounds.getWest(),
    })

    const visibleFavorites = visibleStops.filter((stop) => favoriteByStopId.has(stop.id))
    const regularStops = visibleStops.filter((stop) => !favoriteByStopId.has(stop.id))
    const zoom = map.getZoom()

    const { terminalHubs, clusters } = buildTerminalAwareClusters(
      regularStops,
      zoom,
      (stop) => map.latLngToContainerPoint([stop.lat, stop.lon]),
      selectedBusStop?.id,
    )

    const terminalMarkerSize = 28
    const terminalGroups = groupTerminalMarkers(
      terminalHubs.map((entry) => {
        const { x, y } = map.latLngToContainerPoint([entry.hub.lat, entry.hub.lon])
        return { value: entry, x, y }
      }),
      terminalMarkerSize,
    )
    for (const { values, x, y } of terminalGroups) {
      const { hub, stops } = values[0]
      const grouped = values.length > 1
      const label = grouped ? `${values.length} terminais próximos` : `${hub.name} (${stops.length} pontos)`
      const icon = L.divIcon({
        className: `bus-terminal-hub-pin${grouped ? ' grouped' : hub.kind === 'aquaviario' ? ' aqua' : ''}`,
        html: `<span>${grouped ? values.length : stops.length}</span>`,
        iconSize: [terminalMarkerSize, terminalMarkerSize],
        iconAnchor: [terminalMarkerSize / 2, terminalMarkerSize / 2],
      })
      const marker = L.marker(map.containerPointToLatLng([x, y]), {
        icon,
        keyboard: true,
        zIndexOffset: 300,
        title: label,
      })
        .bindTooltip(label, { direction: 'top', offset: [0, -12] })
        .on('click', () => {
          if (grouped) onSelectTerminalGroup(values)
          else onSelectTerminalHub(hub, stops)
        })
        .addTo(layer)
      marker.getElement()?.setAttribute('aria-label', label)
    }

    const addStopMarker = (stop: BusStop, favorite: boolean) => {
      const savedFavorite = favoriteByStopId.get(stop.id)
      const hub = findTerminalHubForStop(stop)
      const terminal = stop.isTerminal === true || Boolean(hub)
      const platformBadge =
        hub && isPlatformRef(stop.ref) ? `P${String(stop.ref).trim()}` : ''
      const name =
        savedFavorite?.nickname.trim() ||
        stop.name ||
        (hub && platformBadge ? `${hub.shortName} · ${platformBadge}` : '') ||
        (stop.ref ? `Ponto #${stop.ref}` : stop.street || 'Ponto de ônibus')

      const isSelected = selectedBusStop?.id === stop.id
      const icon = L.divIcon({
        className: `bus-stop-pin${favorite ? ' favorite' : ''}${terminal ? ' terminal' : ''}${isSelected ? ' selected' : ''}`,
        html: platformBadge ? `<span>${platformBadge}</span>` : '<span></span>',
        iconSize: platformBadge ? [30, 22] : [22, 22],
        iconAnchor: platformBadge ? [15, 11] : [11, 11],
      })
      L.marker([stop.lat, stop.lon], {
        icon,
        keyboard: true,
        title: name,
        alt: name,
        zIndexOffset: isSelected ? 1000 : favorite ? 500 : 0,
      })
        .on('click', () => onSelectBusStop(stop))
        .addTo(layer)
    }

    // 2. Clusters de rua / plataformas próximas
    for (const cluster of clusters) {
      if (cluster.stops.length > 1) {
        const point = map.containerPointToLatLng([cluster.x, cluster.y])
        const isTerminalCluster = Boolean(cluster.terminalHub)
        const icon = L.divIcon({
          className: `bus-stop-cluster-icon${isTerminalCluster ? ' terminal' : ''}`,
          html: `<span>${cluster.stops.length}</span>`,
          iconSize: [38, 38],
          iconAnchor: [19, 19],
        })
        const clusterLabel = cluster.terminalHub
          ? `${cluster.terminalHub.shortName} (${cluster.stops.length} plataformas)`
          : `${cluster.stops.length} pontos próximos`
        L.marker(point, { icon, keyboard: true, title: clusterLabel })
          .on('click', () => {
            if (zoom >= 17) {
              onSelectClusterStops(cluster.stops, clusterLabel)
            } else {
              const clusterBounds = L.latLngBounds(
                cluster.stops.map((s): [number, number] => [s.lat, s.lon]),
              )
              map.fitBounds(clusterBounds, { padding: [48, 48], maxZoom: 18 })
            }
          })
          .addTo(layer)
        continue
      }
      addStopMarker(cluster.stops[0], false)
    }

    for (const stop of visibleFavorites) addStopMarker(stop, true)
  }, [
    activeRouteRef,
    favoriteByStopId,
    locatedStops,
    mapVersion,
    onSelectBusStop,
    onSelectClusterStops,
    onSelectTerminalGroup,
    onSelectTerminalHub,
    routeStops,
    selectedBusStop?.id,
    userLocation,
  ])

  // Renderiza ônibus ao vivo no mapa
  useEffect(() => {
    const layer = vehicleLayerRef.current
    if (!layer) return
    layer.clearLayers()
    for (const bus of liveVehicles) {
      const icon = L.divIcon({
        className: 'bus-live-vehicle-pin',
        html: `<span>🚌 ${bus.lineCode || ''}</span>`,
        iconSize: [64, 24],
        iconAnchor: [32, 12],
      })
      const ageSec = Math.max(0, Math.round((Date.now() - bus.updatedAtMs) / 1000))
      L.marker([bus.lat, bus.lon], {
        icon,
        zIndexOffset: 1200,
        title: `Linha ${bus.lineCode || ''} · Veículo ${bus.prefix || bus.vehicleId}`,
      })
        .bindTooltip(
          `${bus.lineCode ? `Linha ${bus.lineCode} · ` : ''}Ônibus ${bus.prefix || bus.vehicleId}${ageSec < 120 ? ` · há ${ageSec}s` : ''}`,
        )
        .addTo(layer)
    }
  }, [liveVehicles])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !selectedBusStop) return
    map.flyTo([selectedBusStop.lat, selectedBusStop.lon], Math.max(map.getZoom(), 17), {
      duration: 0.45,
    })
  }, [selectedBusStop?.id, selectedBusStop?.lat, selectedBusStop?.lon])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !focusTarget) return
    map.flyTo([focusTarget.lat, focusTarget.lon], focusTarget.zoom, { duration: 0.5 })
  }, [focusTarget])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !activeRouteRef || routeStops.length === 0) return
    map.fitBounds(
      L.latLngBounds(routeStops.map((stop) => [stop.lat, stop.lon])),
      { padding: [28, 28], maxZoom: 15 },
    )
  }, [activeRouteRef, routeStops])

  const centerOnUser = () => {
    if (!navigator.geolocation || locating) {
      if (!navigator.geolocation) setMapError('A localização não está disponível neste aparelho.')
      return
    }
    setLocating(true)
    setMapError('')
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const location: [number, number] = [coords.latitude, coords.longitude]
        onUserLocationFound(location)
        mapRef.current?.flyTo(location, 17, { duration: 0.5 })
        setLocating(false)
      },
      (error) => {
        setMapError(
          error.code === error.PERMISSION_DENIED
            ? 'Permita a localização nos Ajustes para centralizar no seu ponto.'
            : 'Não foi possível obter sua localização agora.',
        )
        setLocating(false)
      },
      { enableHighAccuracy: true, maximumAge: 15_000, timeout: 15_000 },
    )
  }

  return (
    <div className="bus-map-hero">
      <div
        ref={containerRef}
        className="bus-stops-map bus-stops-map-hero"
        role="application"
        aria-label="Mapa interativo de paradas da Grande Vitória"
      />

      {/* Pílula discreta de status no topo do mapa */}
      <div className="bus-map-top-bar">
        <div className="bus-map-status-glass">
          {activeRouteRef ? (
            <>
              <span className="bus-badge">{activeRouteRef}</span>
              <span className="small">{locatedStops.length} paradas no trajeto</span>
            </>
          ) : (
            <span className="small">
              {busStops.length > 0 ? `${busStops.length} pontos` : 'Carregando pontos…'}
              {liveVehicles.length > 0 ? ` · ${liveVehicles.length} ônibus ao vivo` : ''}
              {offline ? ' · offline' : tilesUnavailable ? ' · mapa base indisponível' : ''}
            </span>
          )}
        </div>
      </div>

      {/* Botões flutuantes ao alcance do polegar */}
      <div className="bus-map-fab-stack">
        {activeRouteRef && (
          <button type="button" className="small bus-glass-fab" onClick={onClearRoute}>
            Mapa completo
          </button>
        )}
        <button
          type="button"
          className="small bus-glass-fab primary"
          disabled={locating}
          onClick={centerOnUser}
          aria-label="Mostrar pontos perto da minha localização"
        >
          <GpsIcon />
          <span>{locating ? 'Buscando…' : 'Perto de mim'}</span>
        </button>
      </div>

      {(loadError || mapError) && (
        <div className="bus-map-toast amber small" role="status">
          {loadError || mapError}
        </div>
      )}
    </div>
  )
}

function LiveStopsMapWorkspace({
  lines,
  favoriteLineIds,
  onSelectLineDetail,
  onOpenRoutePlanner,
  onBrowseMunicipality,
}: {
  lines: CeturbLine[]
  favoriteLineIds: string[]
  onSelectLineDetail: (line: CeturbLine) => void
  onOpenRoutePlanner?: (destinationQuery?: string) => void
  onBrowseMunicipality?: (municipality: string) => void
}) {
  const [query, setQuery] = useState('')
  const [selectedBusStop, setSelectedBusStop] = useState<BusStop | null>(null)
  const [clusterPicker, setClusterPicker] = useState<{
    title: string
    stops: BusStop[]
    hub?: GvTerminalHub
    terminals?: TerminalHubStops[]
  } | null>(null)
  const [sheetSnap, setSheetSnap] = useState<SheetSnap>('half')
  const [userLocation, setUserLocation] = useState<[number, number] | null>(null)
  const [busStopLines, setBusStopLines] = useState<BusStopLine[]>([])
  const [busStopSchedules, setBusStopSchedules] = useState<BusStopSchedule[]>([])
  const [busStopAddress, setBusStopAddress] = useState('')
  const [busStopReference, setBusStopReference] = useState('')
  const [busStopDirection, setBusStopDirection] = useState('')
  const [loadingBusStopLines, setLoadingBusStopLines] = useState(false)
  const [busStopEnrichmentWarning, setBusStopEnrichmentWarning] = useState<string | null>(null)
  const geocontrolLiveSetting = useSetting<boolean>('geocontrolLiveEnabled', true)
  const [liveVehicles, setLiveVehicles] = useState<GeocontrolVehiclePosition[]>([])
  const [liveUpdatedAt, setLiveUpdatedAt] = useState<number | null>(null)
  const [liveStatus, setLiveStatus] = useState<LiveEstimateStatus>('loading')
  const [loadingScheduleLineId, setLoadingScheduleLineId] = useState<string | null>(null)
  const [scheduleMessage, setScheduleMessage] = useState<{ lineKey: string; text: string } | null>(null)
  const [activeRouteRef, setActiveRouteRef] = useState<string | null>(null)
  const [savingFavorite, setSavingFavorite] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [favoriteError, setFavoriteError] = useState<string | null>(null)
  const [corridorsReady, setCorridorsReady] = useState(false)
  const [focusTarget, setFocusTarget] = useState<{
    lat: number
    lon: number
    zoom: number
    nonce: number
  } | null>(null)
  const [liveRefreshNonce, setLiveRefreshNonce] = useState(0)
  const dragStartYRef = useRef<number | null>(null)

  const busStops = useLiveQuery(() => getCachedBusStops(), [], [] as BusStop[]) ?? []
  const favorites = useLiveQuery(
    () => db.busStopFavorites.toArray(),
    [],
    [] as BusStopFavorite[],
  ) ?? []
  const lineCache = useLiveQuery(
    () => db.busStopLineCache.toArray(),
    [],
    [] as BusStopLineCache[],
  ) ?? []

  const favoriteByStopId = useMemo(
    () => new Map(favorites.map((favorite) => [favorite.stopId, favorite])),
    [favorites],
  )
  const stopsById = useMemo(() => new Map(busStops.map((stop) => [stop.id, stop])), [busStops])
  const cachedAddresses = useMemo(
    () =>
      new Map(
        lineCache
          .map((cache) => [
            cache.stopId,
            [cache.address, cache.reference].filter(Boolean).join(' '),
          ] as const)
          .filter(([, address]) => Boolean(address)),
      ),
    [lineCache],
  )

  const favoriteLineSet = useMemo(() => new Set(favoriteLineIds), [favoriteLineIds])
  const favoriteLines = useMemo(
    () => lines.filter((l) => favoriteLineSet.has(l.id)),
    [lines, favoriteLineSet],
  )
  const favoriteStops = useMemo(
    () =>
      favorites
        .map((favorite) => ({ favorite, stop: stopsById.get(favorite.stopId) }))
        .filter((entry): entry is { favorite: BusStopFavorite; stop: BusStop } => Boolean(entry.stop)),
    [favorites, stopsById],
  )

  const nearbyGpsStops = useMemo(
    () =>
      userLocation
        ? findNearbyBusStops(busStops, { lat: userLocation[0], lon: userLocation[1] }, 350).slice(0, 6)
        : [],
    [busStops, userLocation],
  )

  const nearbyStopsForSelected = useMemo(
    () =>
      selectedBusStop
        ? getBusStopsForAggregation(busStops, selectedBusStop, 200, 6)
        : [],
    [busStops, selectedBusStop],
  )

  // Busca unificada: Terminais + Linhas + Pontos de Parada
  const hasQuery = query.trim().length > 0
  const matchedTerminals = useMemo(() => {
    if (!hasQuery) return []
    const needle = normalizeBusStopSearchText(query)
    return GV_TERMINAL_HUBS.filter((hub) =>
      [hub.name, hub.shortName, hub.municipality, ...hub.searchAliases]
        .map(normalizeBusStopSearchText)
        .some((text) => text.includes(needle)),
    ).slice(0, 4)
  }, [hasQuery, query])

  const matchedLines = useMemo(
    () => (hasQuery ? filterLines(lines, query).slice(0, 8) : []),
    [hasQuery, lines, query],
  )

  const matchedStops = useMemo(
    () => (hasQuery ? searchBusStops(busStops, query, favorites, cachedAddresses, 16) : []),
    [busStops, cachedAddresses, favorites, hasQuery, query],
  )

  useEffect(() => {
    let active = true
    void ensureBusStopsCached()
      .then((result) => {
        if (active && result.status === 'offline-cache' && result.warning) {
          setLoadError(`Usando pontos salvos neste aparelho. ${result.warning}`)
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setLoadError(
            error instanceof Error
              ? error.message
              : 'Não foi possível carregar o mapa de pontos de ônibus.',
          )
        }
      })
    void ensureCeturbCorridorsLoaded().then((asset) => {
      if (active && asset) setCorridorsReady(true)
    })
    return () => {
      active = false
    }
  }, [])

  // Carregamento completo do ponto selecionado + fallback de linhas + horários Ceturb
  const selectedBusStopId = selectedBusStop?.id
  useEffect(() => {
    const busStop = selectedBusStop
    if (!busStop) {
      return
    }
    let active = true
    let geocontrolStopIds: number[] = []
    const liveEnabled = geocontrolLiveSetting === true
    const serviceDate = localServiceDate()

    const contributingStops =
      nearbyStopsForSelected.length > 0 ? nearbyStopsForSelected : [busStop]
    const osmLines = mergeBusStopLines(
      ...contributingStops.map((stop) => getOsmBusStopLines(stop, lines)),
    )
    const corridorLines: BusStopLine[] = [
      busStop,
      ...contributingStops.slice(0, 2),
    ].flatMap((candidateStop) =>
      findCorridorLinesForStop(candidateStop, lines).map((line) => ({
        id: `ceturb:${line.id}`,
        ref: line.code,
        name: line.name,
        operator: line.category,
      })),
    )

    const initialMergedLines = mergeBusStopLines(osmLines, corridorLines)
    setBusStopLines(initialMergedLines)
    setBusStopSchedules([])
    setBusStopAddress('')
    setBusStopReference('')
    setBusStopDirection('')
    setBusStopEnrichmentWarning(null)
    setLoadingScheduleLineId(null)
    setScheduleMessage(null)
    setLoadingBusStopLines(true)

    const hydrateCeturbSchedules = async (candidateLines: BusStopLine[]) => {
      if (!active || !navigator.onLine || candidateLines.length === 0) return
      const topLines = candidateLines.slice(0, 4)
      await Promise.allSettled(
        topLines.map(async (line) => {
          const lineRef = line.ref || line.id
          const lineKey = normalizeLineRef(lineRef)
          const ceturbLine = lines.find(
            (c) => normalizeLineRef(c.code) === lineKey || normalizeLineRef(c.id) === lineKey,
          )
          if (!ceturbLine) return
          const bundle = await fetchSchedules(ceturbLine.id, { lineName: ceturbLine.name })
          const upcoming = getUpcomingCeturbSchedules(bundle, ceturbLine.code, new Date(), 4)
          if (upcoming.length > 0) {
            await cacheBusStopSchedules(busStop.id, serviceDate, upcoming, Date.now(), ceturbLine.code)
          }
        }),
      )
      if (!active) return
      const freshCache = await getCachedBusStopSchedules(busStop.id, serviceDate)
      if (active && freshCache) {
        setBusStopSchedules(freshCache.schedules)
      }
    }

    const loadDetails = async () => {
      let cachedLineData: BusStopLineCache | undefined
      let candidateId: number | undefined
      try {
        const [lineDataByStop, cachedScheduleData] = await Promise.all([
          Promise.all(contributingStops.map((stop) => getCachedBusStopLines(stop.id))),
          getCachedBusStopSchedules(busStop.id, serviceDate),
        ])
        const cacheByStopId = new Map(
          contributingStops.map((stop, index) => [stop.id, lineDataByStop[index]]),
        )
        cachedLineData = cacheByStopId.get(busStop.id)
        const usableCachedDetails = cachedLineData?.source === 'osm' ? cachedLineData : undefined
        const cachedLines = mergeBusStopLines(
          initialMergedLines,
          ...lineDataByStop.flatMap((entry) => (entry?.lines ? [entry.lines] : [])),
        )

        if (active) {
          setBusStopLines(cachedLines)
          setBusStopAddress(usableCachedDetails?.address || '')
          setBusStopReference(usableCachedDetails?.reference || '')
          setBusStopDirection(usableCachedDetails?.direction || '')
          if (cachedScheduleData) setBusStopSchedules(cachedScheduleData.schedules)
        }

        if (cachedLineData?.source !== 'osm' && initialMergedLines.length > 0) {
          await cacheBusStopLines(busStop.id, initialMergedLines, 'osm')
        }

        void hydrateCeturbSchedules(cachedLines)

        if (!liveEnabled || !navigator.onLine) {
          return
        }

        const candidatesById = new Map<number, GeocontrolStopDetail>()
        const allCandidatesById = new Map<number, GeocontrolStopDetail>()
        const searchResponseByCandidateId = new Map<number, GeocontrolJson>()
        const detailResponses: GeocontrolJson[] = []
        let authFailed = false
        let serviceFailed = false
        let detailStop: GeocontrolStopDetail | undefined

        try {
          const cachedGeoId = lineDataByStop
            .map((e) => e?.geocontrolStopId)
            .find((id): id is number => Number.isSafeInteger(id) && (id ?? 0) > 0)

          const numericRef = Number(busStop.ref)
          const directIds = [
            ...(cachedGeoId ? [cachedGeoId] : []),
            ...(Number.isSafeInteger(numericRef) && numericRef > 0 && numericRef < 100_000 ? [numericRef] : []),
          ]

          if (directIds.length > 0) {
            try {
              const directResponse = await listarPontosDeParada(directIds)
              const directStops = extractGeocontrolStops(directResponse)
              for (const candidate of directStops) {
                allCandidatesById.set(candidate.id, candidate)
                if (
                  candidate.latitude === undefined ||
                  candidate.longitude === undefined ||
                  busStopDistanceMeters(
                    { lat: busStop.lat, lon: busStop.lon },
                    { lat: candidate.latitude, lon: candidate.longitude },
                  ) <= 150
                ) {
                  candidatesById.set(candidate.id, candidate)
                }
              }
              detailStop = selectBestGeocontrolStopMatch(busStop, [...candidatesById.values()], 150)
              candidateId = detailStop?.id
              geocontrolStopIds = [...candidatesById.keys()]
            } catch (error) {
              if (error instanceof GeocontrolHttpError && (error.status === 401 || error.status === 403)) {
                authFailed = true
              } else {
                serviceFailed = true
              }
            }
          }

          if (!candidateId && !serviceFailed && !authFailed) {
            const searchTerms = [
              ...new Set(
                [
                  busStop.ref?.trim(),
                  busStop.street?.trim() && busStop.municipality
                    ? `${busStop.street.trim()}, ${busStop.municipality}`
                    : undefined,
                  busStop.street?.trim(),
                  busStop.name?.trim(),
                ]
                  .filter((term): term is string => Boolean(term))
                  .slice(0, 4),
              ),
            ]
            if (searchTerms.length > 0) {
              const candidateSearches = await pesquisarPontosDeParadaPorTermos(searchTerms)
              for (const candidateSearch of candidateSearches) {
                const directStops = extractGeocontrolStops(candidateSearch)
                for (const candidate of directStops) {
                  allCandidatesById.set(candidate.id, candidate)
                  if (
                    candidate.latitude !== undefined &&
                    candidate.longitude !== undefined &&
                    busStopDistanceMeters(
                      { lat: busStop.lat, lon: busStop.lon },
                      { lat: candidate.latitude, lon: candidate.longitude },
                    ) <= 140
                  ) {
                    candidatesById.set(candidate.id, candidate)
                    searchResponseByCandidateId.set(candidate.id, candidateSearch)
                  }
                }
                const missingIds = [
                  ...new Set([
                    ...extractGeocontrolStopIds(candidateSearch),
                    ...directStops
                      .filter((stop) => stop.latitude === undefined || stop.longitude === undefined)
                      .map((stop) => stop.id),
                  ]),
                ].slice(0, 50)
                if (missingIds.length > 0) {
                  const listedResponse = await listarPontosDeParada(missingIds)
                  for (const candidate of extractGeocontrolStops(listedResponse)) {
                    allCandidatesById.set(candidate.id, candidate)
                    if (
                      candidate.latitude !== undefined &&
                      candidate.longitude !== undefined &&
                      busStopDistanceMeters(
                        { lat: busStop.lat, lon: busStop.lon },
                        { lat: candidate.latitude, lon: candidate.longitude },
                      ) <= 140
                    ) {
                      candidatesById.set(candidate.id, candidate)
                      searchResponseByCandidateId.set(candidate.id, candidateSearch)
                    }
                  }
                }
              }
            }
          }
        } catch (error) {
          if (error instanceof GeocontrolHttpError && (error.status === 401 || error.status === 403)) {
            authFailed = true
          } else {
            serviceFailed = true
          }
        }

        if (!candidateId) {
          detailStop = selectBestGeocontrolStopMatch(busStop, [...candidatesById.values()], 140)
          candidateId = detailStop?.id
        }

        geocontrolStopIds = [...new Set([...geocontrolStopIds, ...candidatesById.keys()])]
        if (geocontrolStopIds.length > 0 && navigator.onLine && !serviceFailed && !authFailed) {
          try {
            const detailResponse = await listarPontosDeParada(geocontrolStopIds, { forceRefresh: true })
            detailResponses.push(detailResponse)
            detailStop =
              extractGeocontrolStops(detailResponse).find((stop) => stop.id === candidateId) ??
              detailStop
          } catch {
            // Ignora falha de enriquecimento; horários oficiais Ceturb-ES continuam disponíveis
          }
        }

        const searchResponses = [...new Set(
          geocontrolStopIds
            .map((id) => searchResponseByCandidateId.get(id))
            .filter((response): response is GeocontrolJson => response !== undefined),
        )]

        let mergedLines = mergeBusStopLines(initialMergedLines, cachedLines)
        if (searchResponses.length > 0 || detailResponses.length > 0) {
          const geocontrolLines = mergeBusStopLines(
            ...searchResponses.map((response) =>
              getGeocontrolBusStopLinesForStops(response, geocontrolStopIds),
            ),
            ...detailResponses.map((response) =>
              getGeocontrolBusStopLinesForStops(response, geocontrolStopIds),
            ),
          )
          mergedLines = mergeBusStopLines(mergedLines, geocontrolLines)
          const details = detailStop
            ? {
                address: detailStop.address || usableCachedDetails?.address,
                reference: detailStop.reference || usableCachedDetails?.reference,
                direction: detailStop.direction || usableCachedDetails?.direction,
                geocontrolStopId: candidateId,
              }
            : { geocontrolStopId: candidateId }
          await cacheBusStopLines(
            busStop.id,
            mergedLines,
            initialMergedLines.length > 0 ? 'osm+geocontrol' : 'geocontrol',
            Date.now(),
            details,
          )

          const schedules = [
            ...searchResponses.flatMap((response) =>
              getGeocontrolProgrammedSchedulesForStops(response, geocontrolStopIds),
            ),
            ...detailResponses.flatMap((response) =>
              getGeocontrolProgrammedSchedulesForStops(response, geocontrolStopIds),
            ),
          ]
          if (schedules.length > 0) {
            await cacheBusStopSchedules(busStop.id, serviceDate, schedules)
          }
          if (active) {
            setBusStopLines(mergedLines)
            setBusStopAddress(detailStop?.address || usableCachedDetails?.address || '')
            setBusStopReference(detailStop?.reference || usableCachedDetails?.reference || '')
            setBusStopDirection(detailStop?.direction || usableCachedDetails?.direction || '')
            const freshScheduleCache = await getCachedBusStopSchedules(busStop.id, serviceDate)
            if (active && freshScheduleCache) setBusStopSchedules(freshScheduleCache.schedules)
          }
          void hydrateCeturbSchedules(mergedLines)
        } else if (active && !candidateId) {
          const closestDistance = getClosestGeocontrolStopDistance(
            busStop,
            [...allCandidatesById.values()],
          )
          if (closestDistance !== undefined) {
            setBusStopEnrichmentWarning(
              `Ponto mais próximo na base Geocontrol a ${Math.round(closestDistance)} m.`,
            )
          }
        }
      } catch {
        // Fallback silencioso para linhas locais e horários Ceturb-ES
      } finally {
        if (active) setLoadingBusStopLines(false)
      }
    }

    void loadDetails()
    return () => {
      active = false
    }
  }, [
    selectedBusStopId,
    nearbyStopsForSelected,
    lines,
    geocontrolLiveSetting,
    corridorsReady,
  ])

  // Polling exclusivo do GPS oficial dos veículos (obterUltimaPosicaoDoVeiculo) a cada 18s
  const stopLineKeysKey = useMemo(
    () => busStopLines.map((l) => normalizeLineRef(l.ref || l.id)).filter(Boolean).sort().join(','),
    [busStopLines],
  )
  useEffect(() => {
    const hasTarget = Boolean(activeRouteRef) || Boolean(selectedBusStopId)
    if (!hasTarget) {
      setLiveVehicles([])
      setLiveUpdatedAt(null)
      setLiveStatus('no-vehicles')
      return
    }
    if (geocontrolLiveSetting === false) {
      setLiveVehicles([])
      setLiveUpdatedAt(null)
      setLiveStatus('disabled')
      return
    }
    if (geocontrolLiveSetting === undefined) {
      setLiveStatus('loading')
      return
    }
    if (!navigator.onLine) {
      setLiveVehicles([])
      setLiveUpdatedAt(null)
      setLiveStatus('offline')
      return
    }

    let active = true
    let gpsInFlight = false
    let hasResponse = false
    let lastLiveSuccessAt = 0
    let lastLiveVehicles: GeocontrolVehiclePosition[] = []
    let itineraryIndex: Map<number, GeocontrolItineraryInfo> | undefined
    let lastItinAttemptAt = 0
    const targetLineKeys = activeRouteRef
      ? new Set([normalizeLineRef(activeRouteRef)])
      : new Set(stopLineKeysKey.split(',').filter(Boolean))

    const pollOfficialGps = async () => {
      if (!active || gpsInFlight || document.visibilityState === 'hidden') return
      if (!navigator.onLine) {
        lastLiveVehicles = []
        setLiveVehicles([])
        setLiveUpdatedAt(null)
        setLiveStatus('offline')
        return
      }
      if (targetLineKeys.size === 0) {
        lastLiveVehicles = []
        setLiveVehicles([])
        setLiveStatus('no-vehicles')
        return
      }
      gpsInFlight = true
      if (!hasResponse) setLiveStatus('loading')
      try {
        const nowTs = Date.now()
        if (!itineraryIndex && nowTs - lastItinAttemptAt >= 60_000) {
          lastItinAttemptAt = nowTs
          const itinJson = await listarItinerarios().catch(() => null)
          if (itinJson) {
            const parsed = parseGeocontrolItineraries(itinJson)
            itineraryIndex = new Map(parsed.map((it) => [it.itineraryId, it]))
          }
        }
        const posJson = await obterUltimaPosicaoDoVeiculo([])
        if (!active) return
        hasResponse = true
        const allVehicles = parseGeocontrolVehiclePositions(posJson, { itineraryIndex })
        const filtered = allVehicles.filter((v) =>
          targetLineKeys.has(normalizeLineRef(v.lineCode || v.lineId || '')),
        )
        lastLiveVehicles = filtered
        if (filtered.length > 0) lastLiveSuccessAt = Date.now()
        setLiveVehicles(filtered)
        setLiveUpdatedAt(Date.now())
        setLiveStatus(filtered.length > 0 ? 'ready' : 'no-vehicles')
      } catch (error) {
        if (!active) return
        if (error instanceof GeocontrolHttpError && (error.status === 401 || error.status === 403)) {
          lastLiveVehicles = []
          setLiveVehicles([])
          setLiveUpdatedAt(null)
          setLiveStatus('auth-required')
        } else {
          // Isola oscilações transitórias 5xx/503 da Geocontrol sem derrubar os horários programados
          const canHoldRecent =
            navigator.onLine &&
            lastLiveVehicles.length > 0 &&
            Date.now() - lastLiveSuccessAt <= 45_000
          if (!canHoldRecent) {
            lastLiveVehicles = []
            setLiveVehicles([])
            setLiveUpdatedAt(null)
            setLiveStatus(navigator.onLine ? 'no-vehicles' : 'offline')
          }
        }
      } finally {
        gpsInFlight = false
      }
    }

    void pollOfficialGps()
    const gpsInterval = window.setInterval(() => {
      void pollOfficialGps()
    }, LIVE_POLL_INTERVAL_MS)

    const onVisibilityOrConnection = () => {
      if (!navigator.onLine) {
        setLiveVehicles([])
        setLiveStatus('offline')
        return
      }
      if (document.visibilityState === 'visible') {
        void pollOfficialGps()
      }
    }

    window.addEventListener('online', onVisibilityOrConnection)
    window.addEventListener('offline', onVisibilityOrConnection)
    document.addEventListener('visibilitychange', onVisibilityOrConnection)

    return () => {
      active = false
      window.clearInterval(gpsInterval)
      window.removeEventListener('online', onVisibilityOrConnection)
      window.removeEventListener('offline', onVisibilityOrConnection)
      document.removeEventListener('visibilitychange', onVisibilityOrConnection)
    }
  }, [
    activeRouteRef,
    selectedBusStopId,
    stopLineKeysKey,
    geocontrolLiveSetting,
    liveRefreshNonce,
  ])

  const selectBusStop = useCallback((stop: BusStop) => {
    setClusterPicker(null)
    setSelectedBusStop(stop)
    setActiveRouteRef(null)
    setFavoriteError(null)
    setSheetSnap('half')
  }, [])

  const handleSelectTerminalHub = useCallback((hub: GvTerminalHub, stops: BusStop[]) => {
    setSelectedBusStop(null)
    setActiveRouteRef(null)
    setClusterPicker({ title: hub.name, stops, hub })
    setSheetSnap('half')
  }, [])

  const handleSelectTerminalGroup = useCallback((terminals: TerminalHubStops[]) => {
    setSelectedBusStop(null)
    setActiveRouteRef(null)
    setClusterPicker({ title: 'Terminais próximos', stops: [], terminals })
    setSheetSnap('half')
  }, [])

  const handleSelectClusterStops = useCallback((stops: BusStop[], title: string) => {
    setSelectedBusStop(null)
    setClusterPicker({ title, stops })
    setSheetSnap('half')
  }, [])

  const handleUserLocationFound = useCallback(
    (location: [number, number]) => {
      setUserLocation(location)
      const closestStop = findNearbyBusStops(
        busStops,
        { lat: location[0], lon: location[1] },
        250,
      )[0]
      if (closestStop) selectBusStop(closestStop.stop)
    },
    [busStops, selectBusStop],
  )

  const showRouteStops = useCallback((ref: string) => {
    setSelectedBusStop(null)
    setClusterPicker(null)
    setActiveRouteRef(ref)
    setSheetSnap('peek')
    void fetchItinerary(ref).catch(() => null)
  }, [])

  const handleOpenLineByRef = useCallback(
    (ref: string) => {
      const key = normalizeLineRef(ref)
      const found =
        lines.find((l) => normalizeLineRef(l.code) === key || normalizeLineRef(l.id) === key) ?? {
          id: ref.padStart(4, '0'),
          code: key || ref,
          name: `Linha ${ref}`,
          category: 'transcol',
        }
      onSelectLineDetail(found)
    },
    [lines, onSelectLineDetail],
  )

  const toggleFavorite = async () => {
    if (!selectedBusStop) return
    setSavingFavorite(true)
    setFavoriteError(null)
    try {
      if (favoriteByStopId.has(selectedBusStop.id)) {
        await removeBusStopFavorite(selectedBusStop.id)
      } else {
        await saveBusStopFavorite(selectedBusStop.id, '')
      }
    } catch (error) {
      setFavoriteError(error instanceof Error ? error.message : 'Não foi possível salvar o favorito.')
    } finally {
      setSavingFavorite(false)
    }
  }

  const saveNickname = async (nickname: string) => {
    if (!selectedBusStop || !favoriteByStopId.has(selectedBusStop.id)) return
    setSavingFavorite(true)
    setFavoriteError(null)
    try {
      await saveBusStopFavorite(selectedBusStop.id, nickname)
    } catch (error) {
      setFavoriteError(error instanceof Error ? error.message : 'Não foi possível salvar o apelido.')
    } finally {
      setSavingFavorite(false)
    }
  }

  const loadSchedulesForLine = async (line: BusStopLine) => {
    if (!selectedBusStop) return
    const lineRef = line.ref || line.id
    const lineKey = normalizeLineRef(lineRef)
    setLoadingScheduleLineId(lineKey)
    setScheduleMessage(null)
    try {
      const cached = await getCachedBusStopSchedules(selectedBusStop.id, localServiceDate())
      if (!navigator.onLine) {
        if (cached?.schedules.some((s) => normalizeLineRef(s.lineId || '') === lineKey)) {
          setBusStopSchedules(cached.schedules)
          setScheduleMessage({ lineKey, text: 'Exibindo horários salvos neste aparelho.' })
        } else {
          setScheduleMessage({ lineKey, text: 'Horários programados indisponíveis offline.' })
        }
        return
      }

      const ceturbLine = lines.find(
        (candidate) =>
          normalizeLineRef(candidate.code) === lineKey ||
          normalizeLineRef(candidate.id) === lineKey,
      )
      const bundle = await fetchSchedules(ceturbLine?.id || lineRef, { lineName: line.name })
      const upcoming = getUpcomingCeturbSchedules(bundle, lineRef)
      await cacheBusStopSchedules(
        selectedBusStop.id,
        localServiceDate(),
        upcoming,
        Date.now(),
        lineRef,
      )
      const refreshed = await getCachedBusStopSchedules(selectedBusStop.id, localServiceDate())
      if (refreshed) setBusStopSchedules(refreshed.schedules)
      if (upcoming.length === 0) {
        setScheduleMessage({ lineKey, text: 'Sem partidas restantes cadastradas hoje para esta linha.' })
      }
    } catch {
      const cached = await getCachedBusStopSchedules(selectedBusStop.id, localServiceDate())
      if (cached?.schedules.some((s) => normalizeLineRef(s.lineId || '') === lineKey)) {
        setBusStopSchedules(cached.schedules)
        setScheduleMessage({ lineKey, text: 'Exibindo horários salvos localmente.' })
      } else {
        setScheduleMessage({ lineKey, text: 'Não foi possível carregar os horários desta linha.' })
      }
    } finally {
      setLoadingScheduleLineId(null)
    }
  }

  const handleDragStart = (event: ReactTouchEvent<HTMLDivElement>) => {
    dragStartYRef.current = event.touches[0]?.clientY ?? null
  }

  const handleDragEnd = (event: ReactTouchEvent<HTMLDivElement>) => {
    const startY = dragStartYRef.current
    dragStartYRef.current = null
    if (startY === null) return
    const endY = event.changedTouches[0]?.clientY ?? startY
    const delta = endY - startY
    if (delta < -35) {
      setSheetSnap((prev) => (prev === 'peek' ? 'half' : 'full'))
    } else if (delta > 35) {
      setSheetSnap((prev) => (prev === 'full' ? 'half' : 'peek'))
    }
  }

  const cycleSheetSnap = () => {
    setSheetSnap((prev) => (prev === 'peek' ? 'half' : prev === 'half' ? 'full' : 'peek'))
  }

  const clusterHubLines = useMemo(() => {
    if (!clusterPicker?.hub) return []
    return getCeturbLinesForTerminalHub(clusterPicker.hub, lines).slice(0, 24)
  }, [clusterPicker, lines])

  return (
    <div className="bus-map-workspace">
      <BusStopsMap
        busStops={busStops}
        loadError={loadError}
        selectedBusStop={selectedBusStop}
        userLocation={userLocation}
        activeRouteRef={activeRouteRef}
        liveVehicles={liveVehicles}
        onSelectBusStop={selectBusStop}
        onSelectTerminalHub={handleSelectTerminalHub}
        onSelectTerminalGroup={handleSelectTerminalGroup}
        onSelectClusterStops={handleSelectClusterStops}
        onUserLocationFound={handleUserLocationFound}
        onClearRoute={() => setActiveRouteRef(null)}
        favorites={favorites}
        focusTarget={focusTarget}
      />

      {/* Bottom Sheet Deslizável em Liquid Glass */}
      <section
        className={`bus-bottom-sheet snap-${sheetSnap}`}
        aria-label="Painel rápido de transporte"
      >
        <div
          className="bus-sheet-handle-wrap"
          onTouchStart={handleDragStart}
          onTouchEnd={handleDragEnd}
        >
          <button
            type="button"
            className="bus-sheet-handle-btn"
            onClick={cycleSheetSnap}
            aria-label="Alternar altura do painel"
            title="Arraste ou toque para expandir/recolher"
          >
            <span className="bus-sheet-pill" aria-hidden="true" />
          </button>
          <div className="bus-sheet-snap-controls">
            <button
              type="button"
              className="small ghost"
              onClick={() => setSheetSnap(sheetSnap === 'full' ? 'half' : 'full')}
              style={{ minHeight: 32, padding: '2px 10px' }}
            >
              {sheetSnap === 'full' ? 'Reduzir' : 'Expandir'}
            </button>
          </div>
        </div>

        <div className="bus-sheet-scroll">
          {selectedBusStop ? (
            <BusStopPanel
              stop={selectedBusStop}
              isFavorite={Boolean(favoriteByStopId.get(selectedBusStop.id))}
              nickname={favoriteByStopId.get(selectedBusStop.id)?.nickname || ''}
              lines={busStopLines}
              catalogLines={lines}
              nearbyStops={nearbyStopsForSelected}
              schedules={busStopSchedules}
              address={busStopAddress || selectedBusStop.street || ''}
              reference={busStopReference}
              direction={busStopDirection || selectedBusStop.direction || ''}
              loadingLines={loadingBusStopLines}
              enrichmentWarning={busStopEnrichmentWarning}
              vehicles={liveVehicles}
              vehiclesUpdatedAt={liveUpdatedAt}
              liveStatus={liveStatus}
              loadingScheduleLineId={loadingScheduleLineId}
              scheduleMessage={scheduleMessage}
              favoriteError={favoriteError}
              savingFavorite={savingFavorite}
              onClose={() => setSelectedBusStop(null)}
              onToggleFavorite={() => void toggleFavorite()}
              onSaveNickname={(nickname) => void saveNickname(nickname)}
              onSelectRoute={showRouteStops}
              onOpenLineDetail={handleOpenLineByRef}
              onLoadSchedules={(line) => void loadSchedulesForLine(line)}
              onRefreshLive={() => setLiveRefreshNonce((n) => n + 1)}
              onBrowseMunicipalityLines={onBrowseMunicipality}
            />
          ) : clusterPicker?.terminals ? (
            <div className="stack">
              <div className="row between">
                <b>{clusterPicker.title}</b>
                <button type="button" className="small ghost" onClick={() => setClusterPicker(null)} aria-label="Fechar seleção">×</button>
              </div>
              {clusterPicker.terminals.map(({ hub, stops }) => (
                <button
                  key={hub.id}
                  type="button"
                  className="item tap plain-action"
                  onClick={() => handleSelectTerminalHub(hub, stops)}
                >
                  <span className="grow">{hub.name}</span>
                  <span className="muted small">{stops.length} paradas</span>
                </button>
              ))}
            </div>
          ) : clusterPicker ? (
            <div className="stack">
              <div className="row between" style={{ gap: 8 }}>
                <div>
                  <b>{clusterPicker.title}</b>
                  <div className="muted small">
                    {clusterPicker.stops.length} plataforma(s) / parada(s) neste ponto
                  </div>
                </div>
                <div className="row" style={{ gap: 6 }}>
                  {clusterPicker.hub && (
                    <button
                      type="button"
                      className="small primary"
                      onClick={() => {
                        setFocusTarget({
                          lat: clusterPicker.hub!.lat,
                          lon: clusterPicker.hub!.lon,
                          zoom: 18,
                          nonce: Date.now(),
                        })
                        setClusterPicker(null)
                        setSheetSnap('peek')
                      }}
                    >
                      Aproximar plataformas
                    </button>
                  )}
                  <button
                    type="button"
                    className="small ghost"
                    onClick={() => setClusterPicker(null)}
                    aria-label="Fechar seleção"
                  >
                    ×
                  </button>
                </div>
              </div>

              {clusterHubLines.length > 0 && (
                <div className="stack" style={{ gap: 6 }}>
                  <span className="muted small">Linhas atendidas neste terminal:</span>
                  <div className="chips">
                    {clusterHubLines.map((l) => (
                      <button
                        key={l.id}
                        type="button"
                        className="small"
                        onClick={() => onSelectLineDetail(l)}
                        title={l.name}
                      >
                        <span className="bus-badge">{l.code}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="stack" style={{ gap: 4 }}>
                <span className="muted small">Escolha uma plataforma ou parada:</span>
                {clusterPicker.stops.slice(0, 12).map((stop) => {
                  const meta = resolveStopDisplayMetadata(stop, {
                    nickname: favoriteByStopId.get(stop.id)?.nickname,
                  })
                  return (
                    <button
                      key={stop.id}
                      type="button"
                      className="item tap plain-action"
                      onClick={() => selectBusStop(stop)}
                    >
                      <span className="grow">
                        <span style={{ display: 'block', fontWeight: 600 }}>{meta.title}</span>
                        <span className="muted small" style={{ display: 'block' }}>{meta.address}</span>
                      </span>
                      <span className="green small">abrir →</span>
                    </button>
                  )
                })}
              </div>
            </div>
          ) : (
            <div className="stack">
              {/* Busca Unificada (Linha, Ponto, Terminal ou Destino) */}
              <form
                className="bus-unified-search"
                onSubmit={(e: FormEvent<HTMLFormElement>) => {
                  e.preventDefault()
                  setSheetSnap('full')
                }}
              >
                <span className="bus-search-icon" aria-hidden="true">
                  <SearchIcon />
                </span>
                <input
                  type="search"
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value)
                    if (event.target.value.trim()) setSheetSnap('full')
                  }}
                  placeholder="Buscar linha, ponto, terminal ou destino…"
                  aria-label="Buscar linha, ponto, terminal ou destino"
                />
                {query && (
                  <button
                    type="button"
                    className="small ghost"
                    onClick={() => setQuery('')}
                    aria-label="Limpar busca"
                    style={{ minHeight: 36, minWidth: 36, padding: 0 }}
                  >
                    ×
                  </button>
                )}
              </form>

              {hasQuery ? (
                <div className="stack" style={{ gap: 12 }}>
                  {onOpenRoutePlanner && (
                    <button
                      type="button"
                      className="small bus-route-shortcut"
                      onClick={() => onOpenRoutePlanner(query.trim())}
                    >
                      <span>Calcular rota e tarifa até "{query.trim()}"</span>
                      <span className="green">simular →</span>
                    </button>
                  )}

                  {matchedTerminals.length > 0 && (
                    <div className="stack" style={{ gap: 6 }}>
                      <span className="muted small">Terminais e Estações</span>
                      <div className="chips">
                        {matchedTerminals.map((hub) => (
                          <button
                            key={hub.id}
                            type="button"
                            className="small on"
                            onClick={() => {
                              setFocusTarget({ lat: hub.lat, lon: hub.lon, zoom: 17, nonce: Date.now() })
                              const hubStops = busStops.filter(
                                (s) => findTerminalHubForStop(s)?.id === hub.id,
                              )
                              handleSelectTerminalHub(hub, hubStops)
                            }}
                          >
                            {hub.shortName}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {matchedLines.length > 0 && (
                    <div className="stack" style={{ gap: 4 }}>
                      <span className="muted small">Linhas ({matchedLines.length})</span>
                      {matchedLines.map((line) => (
                        <button
                          key={line.id}
                          type="button"
                          className="item tap plain-action"
                          onClick={() => onSelectLineDetail(line)}
                        >
                          <span className="bus-badge">{line.code}</span>
                          <span className="grow" style={{ fontSize: 13.5, fontWeight: 500 }}>
                            {line.name}
                          </span>
                          <span className="green small">horários →</span>
                        </button>
                      ))}
                    </div>
                  )}

                  {matchedStops.length > 0 && (
                    <div className="stack" style={{ gap: 4 }}>
                      <span className="muted small">Pontos de parada ({matchedStops.length})</span>
                      {matchedStops.map((stop) => {
                        const fav = favoriteByStopId.get(stop.id)
                        const meta = resolveStopDisplayMetadata(stop, { nickname: fav?.nickname })
                        return (
                          <button
                            key={stop.id}
                            type="button"
                            className="item tap plain-action"
                            onClick={() => selectBusStop(stop)}
                          >
                            <span className="grow">
                              <span style={{ display: 'block', fontWeight: 600 }}>{meta.title}</span>
                              <span className="muted small" style={{ display: 'block' }}>{meta.address}</span>
                            </span>
                            {fav && <StarIcon active />}
                          </button>
                        )
                      })}
                    </div>
                  )}

                  {matchedTerminals.length === 0 && matchedLines.length === 0 && matchedStops.length === 0 && (
                    <div className="muted small">
                      Nenhum resultado encontrado para "{query}". Tente código da linha (500, 503), rua ou terminal.
                    </div>
                  )}
                </div>
              ) : (
                <>
                  {/* Atalhos rápidos de Favoritos */}
                  {(favoriteStops.length > 0 || favoriteLines.length > 0) && (
                    <div className="stack" style={{ gap: 6 }}>
                      <span className="muted small">Favoritos</span>
                      <div className="bus-hscroll">
                        {favoriteStops.map(({ favorite, stop }) => {
                          const meta = resolveStopDisplayMetadata(stop, {
                            nickname: favorite.nickname,
                          })
                          return (
                            <button
                              key={favorite.id}
                              type="button"
                              className="small bus-quick-chip on"
                              onClick={() => selectBusStop(stop)}
                            >
                              <StarIcon active />
                              <span>{meta.title}</span>
                            </button>
                          )
                        })}
                        {favoriteLines.map((fav) => (
                          <button
                            key={fav.id}
                            type="button"
                            className="small bus-quick-chip"
                            onClick={() => onSelectLineDetail(fav)}
                          >
                            <span className="bus-badge">{fav.code}</span>
                            <span>{fav.name.split('/')[0]?.trim()}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Atalhos rápidos de Pontos Próximos ou Terminais */}
                  {nearbyGpsStops.length > 0 ? (
                    <div className="stack" style={{ gap: 4 }}>
                      <span className="muted small">Pontos próximos</span>
                      {nearbyGpsStops.map(({ stop, distance }) => {
                        const meta = resolveStopDisplayMetadata(stop, {
                          nickname: favoriteByStopId.get(stop.id)?.nickname,
                        })
                        return (
                          <button
                            key={stop.id}
                            type="button"
                            className="item tap plain-action"
                            onClick={() => selectBusStop(stop)}
                          >
                            <span className="grow">
                              <span style={{ display: 'block', fontWeight: 600 }}>{meta.title}</span>
                              <span className="muted small" style={{ display: 'block' }}>{meta.address}</span>
                            </span>
                            <span className="chip">{Math.round(distance)} m</span>
                          </button>
                        )
                      })}
                    </div>
                  ) : (
                    <div className="stack" style={{ gap: 6 }}>
                      <span className="muted small">Terminais e polos rápidos</span>
                      <div className="bus-hscroll">
                        {GV_TERMINAL_HUBS.slice(0, 11).map((hub) => (
                          <button
                            key={hub.id}
                            type="button"
                            className="small bus-quick-chip"
                            onClick={() => {
                              setFocusTarget({ lat: hub.lat, lon: hub.lon, zoom: 17, nonce: Date.now() })
                              const hubStops = busStops.filter(
                                (s) => findTerminalHubForStop(s)?.id === hub.id,
                              )
                              handleSelectTerminalHub(hub, hubStops)
                            }}
                          >
                            <span>{hub.shortName}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  )
}

export default function LinesSchedulesView({
  lines,
  loading,
  error,
  favoriteIds,
  onToggleFavorite,
  onRefreshLines,
  selectedLine,
  onSelectLine,
  mode,
  initialLineQuery = '',
  onOpenRoutePlanner,
  onSwitchMode,
}: LinesSchedulesViewProps) {
  const [query, setQuery] = useState<string>(initialLineQuery)
  const [internalView, setInternalView] = useState<'linhas' | 'ao-vivo'>('ao-vivo')
  const busStops = useLiveQuery(() => getCachedBusStops(), [], [] as BusStop[]) ?? []

  useEffect(() => {
    if (initialLineQuery) setQuery(initialLineQuery)
  }, [initialLineQuery])

  const effectiveMode: 'mapa' | 'linhas' =
    mode ?? (internalView === 'ao-vivo' ? 'mapa' : 'linhas')

  const favoriteSet = useMemo(() => new Set(favoriteIds), [favoriteIds])
  const favoriteLines = useMemo(
    () => lines.filter((l) => favoriteSet.has(l.id)),
    [lines, favoriteSet],
  )
  const filteredLines = useMemo(() => filterLines(lines, query), [lines, query])
  const visibleLines = useMemo(
    () => (query.trim() ? filteredLines.slice(0, 80) : filteredLines.slice(0, 50)),
    [filteredLines, query],
  )

  if (selectedLine) {
    return (
      <LineDetailView
        line={selectedLine}
        isFavorite={favoriteSet.has(selectedLine.id)}
        onToggleFavorite={onToggleFavorite}
        onBack={() => onSelectLine(null)}
        busStops={busStops}
      />
    )
  }

  return (
    <div className="stack">
      {!mode && (
        <div className="tabs" role="tablist" aria-label="Consulta de ônibus">
          <button
            type="button"
            role="tab"
            aria-selected={effectiveMode === 'mapa'}
            className={effectiveMode === 'mapa' ? 'on' : ''}
            onClick={() => setInternalView('ao-vivo')}
          >
            Mapa & Pontos
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={effectiveMode === 'linhas'}
            className={effectiveMode === 'linhas' ? 'on' : ''}
            onClick={() => setInternalView('linhas')}
          >
            Linhas
          </button>
        </div>
      )}

      {effectiveMode === 'mapa' ? (
        <LiveStopsMapWorkspace
          lines={lines}
          favoriteLineIds={favoriteIds}
          onSelectLineDetail={(line) => onSelectLine(line)}
          onOpenRoutePlanner={onOpenRoutePlanner}
          onBrowseMunicipality={(muni) => {
            setQuery(muni)
            if (onSwitchMode) onSwitchMode('linhas', muni)
            else setInternalView('linhas')
          }}
        />
      ) : (
        <div className="stack">
          <div className="card bus-glass-card stack">
            <div className="row between">
              <b>Favoritas</b>
              <span className="muted small">{favoriteLines.length}</span>
            </div>
            {favoriteLines.length === 0 ? (
              <div className="muted small">Toque em Fixar em qualquer linha para acesso em 1 toque.</div>
            ) : (
              <div className="chips">
                {favoriteLines.map((fav) => (
                  <button
                    key={fav.id}
                    type="button"
                    className="small on"
                    onClick={() => onSelectLine(fav)}
                    title={fav.name}
                  >
                    <span className="bus-badge">{fav.code}</span>
                    <span>{fav.name.length > 24 ? `${fav.name.slice(0, 24)}…` : fav.name}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="card stack">
            <input
              type="search"
              placeholder="Buscar linha, terminal ou bairro (ex.: 500, Ifes, Carapina)…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Buscar linha de ônibus"
            />
            <div className="chips">
              {QUICK_FILTERS.map((tag) => {
                const active = query.toLowerCase() === tag.toLowerCase()
                return (
                  <button
                    key={tag}
                    type="button"
                    className={`small ${active ? 'on' : ''}`}
                    onClick={() => setQuery(active ? '' : tag)}
                  >
                    {tag}
                  </button>
                )
              })}
              {query && (
                <button type="button" className="small ghost" onClick={() => setQuery('')}>
                  limpar
                </button>
              )}
            </div>
          </div>

          {error && (
            <div className="card stack">
              <div className="amber small">{error}</div>
              <button type="button" className="small" onClick={onRefreshLines}>
                tentar atualizar catálogo
              </button>
            </div>
          )}

          <div className="card">
            <div className="row between" style={{ marginBottom: 8 }}>
              <b>
                {query.trim()
                  ? `Resultados (${filteredLines.length})`
                  : `Linhas Grande Vitória (${lines.length})`}
              </b>
              <button
                type="button"
                className="small ghost"
                onClick={onRefreshLines}
                disabled={loading}
              >
                {loading ? 'atualizando…' : 'sincronizar'}
              </button>
            </div>

            {visibleLines.length === 0 ? (
              <div className="muted small">
                Nenhuma linha encontrada para "{query}". Tente código (500, 507) ou terminal (Carapina, Itaparica).
              </div>
            ) : (
              visibleLines.map((line) => {
                const fav = favoriteSet.has(line.id)
                return (
                  <div key={line.id} className="item" style={{ justifyContent: 'space-between' }}>
                    <button
                      type="button"
                      className="row grow tap plain-action"
                      style={{ gap: 10 }}
                      onClick={() => onSelectLine(line)}
                    >
                      <span className="bus-badge">{line.code}</span>
                      <span className="grow">
                        <span style={{ display: 'block', fontWeight: 600, fontSize: 13.5 }}>{line.name}</span>
                        <span className="muted small" style={{ display: 'block' }}>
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
                      </span>
                    </button>
                    <button
                      type="button"
                      className={`small ${fav ? 'on' : 'ghost'}`}
                      onClick={() => onToggleFavorite(line.id)}
                      aria-label={
                        fav ? `Remover linha ${line.code} dos favoritos` : `Favoritar linha ${line.code}`
                      }
                    >
                      {fav ? '★' : '☆'}
                    </button>
                  </div>
                )
              })
            )}

            {filteredLines.length > visibleLines.length && (
              <div className="muted small" style={{ paddingTop: 10, textAlign: 'center' }}>
                Exibindo {visibleLines.length} de {filteredLines.length} linhas. Refine a busca acima.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
