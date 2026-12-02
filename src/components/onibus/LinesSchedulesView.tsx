import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import {
  filterLines,
  GeocontrolHttpError,
  listarPontosDeParada,
  obterEstimativasPorOrigem,
  getGeocontrolRegionSearchTerms,
  pesquisarPontosDeParadaPorTermos,
  fetchSchedules,
  type GeocontrolJson,
} from '../../services/ceturbService'
import type { CeturbLine } from '../../types/ceturb'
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
  busStopDistanceMeters,
  clusterProjectedBusStops,
  findNearbyBusStops,
  getBusStopsForAggregation,
  getVisibleBusStops,
} from './busStopViewport'
import {
  extractGeocontrolStopIds,
  extractGeocontrolStops,
  getClosestGeocontrolStopDistance,
  getGeocontrolEstimates,
  getGeocontrolBusStopLinesForStops,
  getGeocontrolProgrammedSchedulesForStops,
  getGeocontrolServerTimestamp,
  getOsmBusStopLines,
  getUpcomingCeturbSchedules,
  mergeGeocontrolEstimates,
  mergeBusStopLines,
  normalizeLineRef,
  selectBestGeocontrolStopMatch,
  type GeocontrolStopDetail,
} from './busStopDetails'
import { searchBusStops } from './busStopSearch'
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
}

const QUICK_FILTERS = ['500', '501', '503', '506', '507', '508', 'Ifes', 'Aquaviário']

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

function BusStopsMap({
  busStops,
  loadError,
  selectedBusStop,
  userLocation,
  activeRouteRef,
  onSelectBusStop,
  onUserLocationFound,
  onClearRoute,
  favorites,
}: {
  busStops: BusStop[]
  loadError: string
  selectedBusStop: BusStop | null
  userLocation: [number, number] | null
  activeRouteRef: string | null
  onSelectBusStop: (stop: BusStop) => void
  onUserLocationFound: (location: [number, number]) => void
  onClearRoute: () => void
  favorites: BusStopFavorite[]
}) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<L.Map | null>(null)
  const markerLayerRef = useRef<L.LayerGroup | null>(null)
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
      (stop) => L.latLng(userLocation).distanceTo([stop.lat, stop.lon]) <= 8000,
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
    })
    L.control.attribution({ position: 'topright', prefix: false }).addTo(map)
    const tileLayer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>',
      maxZoom: 19,
      updateWhenIdle: true,
      updateWhenZooming: false,
    }).addTo(map)
    tileLayer.on('tileerror', () => setTilesUnavailable(true))
    tileLayer.on('tileload', () => setTilesUnavailable(false))
    const updateViewport = () => setMapVersion((version) => version + 1)
    map.on('moveend zoomend', updateViewport)
    mapRef.current = map
    markerLayerRef.current = L.layerGroup().addTo(map)
    window.setTimeout(() => map.invalidateSize(), 0)
    return () => {
      map.off('moveend zoomend', updateViewport)
      map.remove()
      mapRef.current = null
      markerLayerRef.current = null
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

  useEffect(() => {
    const map = mapRef.current
    const layer = markerLayerRef.current
    if (!map || !layer) return
    layer.clearLayers()
    if (locatedStops.length === 0) return

    if (!userLocation && !fittedInitialBoundsRef.current) {
      const bounds = L.latLngBounds(locatedStops.map((stop) => [stop.lat, stop.lon]))
      map.fitBounds(bounds, { padding: [28, 28], maxZoom: 13 })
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
    const projected = visibleStops
      .filter((stop) => !favoriteByStopId.has(stop.id))
      .map((stop) => ({
      stop,
      ...map.latLngToContainerPoint([stop.lat, stop.lon]),
      }))
    const cellSize = map.getZoom() >= 17 ? 36 : 64
    const clusters = clusterProjectedBusStops(projected, cellSize)

    const addStopMarker = (stop: BusStop, favorite: boolean) => {
      const savedFavorite = favoriteByStopId.get(stop.id)
      const name =
        savedFavorite?.nickname.trim() ||
        stop.name ||
        (stop.ref ? `Ponto #${stop.ref}` : 'Ponto sem identificação')
      const terminal = stop.isTerminal === true
      const icon = L.divIcon({
        className: `bus-stop-pin${favorite ? ' favorite' : ''}${terminal ? ' terminal' : ''}`,
        html: '<span></span>',
        iconSize: [24, 24],
        iconAnchor: [12, 12],
      })
      const marker = L.marker([stop.lat, stop.lon], {
        icon,
        keyboard: true,
        title: name,
        alt: name,
        zIndexOffset: selectedBusStop?.id === stop.id ? 1000 : favorite ? 500 : 0,
      })
      const popup = document.createElement('div')
      const title = document.createElement('strong')
      title.textContent = name
      const details = document.createElement('div')
      details.textContent = [stop.street, stop.municipality].filter(Boolean).join(' · ')
      popup.append(title, details)
      marker
        .bindPopup(popup)
        .on('click', () => onSelectBusStop(stop))
        .addTo(layer)
    }

    for (const cluster of clusters) {
      if (cluster.stops.length > 1) {
        const point = map.containerPointToLatLng([cluster.x, cluster.y])
        const icon = L.divIcon({
          className: 'bus-stop-cluster-icon',
          html: `<span>${cluster.stops.length}</span>`,
          iconSize: [42, 42],
          iconAnchor: [21, 21],
        })
        L.marker(point, { icon, keyboard: true, title: `${cluster.stops.length} pontos de ônibus` })
          .on('click', () => {
            map.flyTo(point, Math.min(map.getZoom() + 2, 18), { duration: 0.35 })
          })
          .addTo(layer)
        continue
      }

      addStopMarker(cluster.stops[0], false)
    }
    for (const stop of visibleFavorites) addStopMarker(stop, true)
  }, [locatedStops, favoriteByStopId, mapVersion, onSelectBusStop, selectedBusStop?.id])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !selectedBusStop) return
    map.once('moveend', () => {
      const verticalOffset = Math.min(Math.round(map.getSize().y * 0.3), 150)
      map.panBy([0, -verticalOffset], { duration: 0.25 })
    })
    map.flyTo([selectedBusStop.lat, selectedBusStop.lon], Math.max(map.getZoom(), 17), {
      duration: 0.6,
    })
  }, [selectedBusStop?.id, selectedBusStop?.lat, selectedBusStop?.lon])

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
        mapRef.current?.flyTo(location, 17, { duration: 0.6 })
        setLocating(false)
      },
      (error) => {
        setMapError(
          error.code === error.PERMISSION_DENIED
            ? 'Permita a localização nos Ajustes para centralizar o mapa.'
            : 'Não foi possível obter sua localização. Tente novamente.',
        )
        setLocating(false)
      },
      { enableHighAccuracy: true, maximumAge: 15_000, timeout: 15_000 },
    )
  }

  return (
    <section className="card stack bus-map-card" aria-label="Mapa de pontos de parada">
      <div className="row between">
        <div>
          <b>Mapa de paradas</b>
          <div className="muted small" role={offline || tilesUnavailable ? 'status' : undefined}>
            {activeRouteRef
              ? `Linha ${activeRouteRef} · ${locatedStops.length} paradas OSM · traçado indisponível`
              : `${busStops.length} pontos carregados${userLocation ? ' · até 8 km' : ' · Grande Vitória'}`}
            {offline ? ' · mapa sem conexão' : tilesUnavailable ? ' · mapa base indisponível' : ''}
          </div>
        </div>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          {activeRouteRef && (
            <button type="button" className="small ghost" onClick={onClearRoute} style={{ minHeight: 44 }}>
              Mapa completo
            </button>
          )}
          <button
            type="button"
            className="small"
            style={{ minHeight: 44 }}
            disabled={locating}
            onClick={centerOnUser}
            aria-label="Mostrar pontos perto da minha localização"
          >
            {locating ? 'localizando…' : 'perto de mim'}
          </button>
        </div>
      </div>
      <div ref={containerRef} className="bus-stops-map" role="application" aria-label="Mapa interativo de paradas" />
      {loadError && <div className="small amber" role="status">{loadError}</div>}
      {mapError && <div className="small amber" role="status">{mapError}</div>}
      {busStops.length === 0 && !loadError && (
        <div className="muted small">Carregando os pontos do cache local...</div>
      )}
      {activeRouteRef && locatedStops.length === 0 && (
        <div className="muted small">Nenhuma parada OSM vinculada a esta linha está disponível no mapa.</div>
      )}
      {!activeRouteRef && userLocation && locatedStops.length === 0 && (
        <div className="muted small">Nenhum ponto encontrado no raio de 8 km.</div>
      )}
      <div className="muted small bus-map-attribution">
        Dados dos pontos: © OpenStreetMap contributors · ODbL
      </div>
    </section>
  )
}

function localServiceDate(): string {
  const now = new Date()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${day}`
}

function LiveStopsView({ lines }: { lines: CeturbLine[] }) {
  const [query, setQuery] = useState('')
  const [selectedBusStop, setSelectedBusStop] = useState<BusStop | null>(null)
  const [userLocation, setUserLocation] = useState<[number, number] | null>(null)
  const [busStopLines, setBusStopLines] = useState<BusStopLine[]>([])
  const [busStopSchedules, setBusStopSchedules] = useState<BusStopSchedule[]>([])
  const [busStopAddress, setBusStopAddress] = useState('')
  const [busStopReference, setBusStopReference] = useState('')
  const [busStopDirection, setBusStopDirection] = useState('')
  const [loadingBusStopLines, setLoadingBusStopLines] = useState(false)
  const [busStopEnrichmentWarning, setBusStopEnrichmentWarning] = useState<string | null>(null)
  const geocontrolLiveSetting = useSetting<boolean>('geocontrolLiveEnabled', true)
  const [liveEstimates, setLiveEstimates] = useState<ReturnType<typeof getGeocontrolEstimates>>([])
  const [liveUpdatedAt, setLiveUpdatedAt] = useState<number | null>(null)
  const [liveStatus, setLiveStatus] = useState<LiveEstimateStatus>('loading')
  const [loadingScheduleLineId, setLoadingScheduleLineId] = useState<string | null>(null)
  const [scheduleMessage, setScheduleMessage] = useState<{ lineKey: string; text: string } | null>(null)
  const [activeRouteRef, setActiveRouteRef] = useState<string | null>(null)
  const [hasSearched, setHasSearched] = useState(false)
  const [savingFavorite, setSavingFavorite] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [searchError, setSearchError] = useState<string | null>(null)
  const [favoriteError, setFavoriteError] = useState<string | null>(null)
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
  const searchResults = useMemo(
    () => (hasSearched ? searchBusStops(busStops, query, favorites, cachedAddresses) : []),
    [busStops, cachedAddresses, favorites, hasSearched, query],
  )
  const favoriteStops = useMemo(
    () =>
      favorites
        .map((favorite) => ({ favorite, stop: stopsById.get(favorite.stopId) }))
        .filter((entry): entry is { favorite: BusStopFavorite; stop: BusStop } => Boolean(entry.stop)),
    [favorites, stopsById],
  )
  const nearbyGpsStops = useMemo(
    () => userLocation
      ? findNearbyBusStops(busStops, { lat: userLocation[0], lon: userLocation[1] }, 200)
      : [],
    [busStops, userLocation],
  )
  const nearbyStopsForSelected = useMemo(
    () => selectedBusStop
      ? getBusStopsForAggregation(busStops, selectedBusStop, 120, 3)
      : [],
    [busStops, selectedBusStop],
  )

  useEffect(() => {
    let active = true
    void ensureBusStopsCached()
      .then((result) => {
        if (active && result.status === 'offline-cache' && result.warning) {
          setLoadError(`Usando os pontos salvos neste aparelho. ${result.warning}`)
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
    return () => {
      active = false
    }
  }, [])

  const selectedBusStopId = selectedBusStop?.id
  useEffect(() => {
    const busStop = selectedBusStop
    if (!busStop) return
    let active = true
    let estimateInterval: number | undefined
    let estimateInFlight = false
    let hasEstimateResponse = false
    let geocontrolStopIds: number[] = []
    const liveEnabled = geocontrolLiveSetting === true
    const liveWaiting = geocontrolLiveSetting === undefined
    const serviceDate = localServiceDate()
    const contributingStops = nearbyStopsForSelected.length > 0
      ? nearbyStopsForSelected
      : [busStop]
    const osmLines = mergeBusStopLines(
      ...contributingStops.map((stop) => getOsmBusStopLines(stop, lines)),
    )
    setBusStopLines(osmLines)
    setBusStopSchedules([])
    setBusStopAddress('')
    setBusStopReference('')
    setBusStopDirection('')
    setBusStopEnrichmentWarning(null)
    setLiveEstimates([])
    setLiveUpdatedAt(null)
    setLiveStatus(
      liveWaiting
        ? 'loading'
        : !liveEnabled
          ? 'disabled'
          : navigator.onLine
            ? 'loading'
            : 'offline',
    )
    setLoadingScheduleLineId(null)
    setScheduleMessage(null)
    setLoadingBusStopLines(true)

    const refreshEstimates = async (stopIds: number[]) => {
      if (!active || estimateInFlight || !liveEnabled) return
      if (!navigator.onLine) {
        setLiveEstimates([])
        setLiveUpdatedAt(null)
        setLiveStatus('offline')
        return
      }
      estimateInFlight = true
      if (!hasEstimateResponse) setLiveStatus('loading')
      try {
        const responses = await Promise.all(
          stopIds.map((stopId) => obterEstimativasPorOrigem(stopId)),
        )
        if (active) {
          hasEstimateResponse = true
          setLiveEstimates(mergeGeocontrolEstimates(
            ...responses.map((response) => getGeocontrolEstimates(response)),
          ))
          setLiveUpdatedAt(
            Math.max(
              ...responses.map((response) => getGeocontrolServerTimestamp(response) ?? 0),
              Date.now(),
            ),
          )
          setLiveStatus('ready')
        }
      } catch (error) {
        if (active) {
          setLiveEstimates([])
          setLiveUpdatedAt(null)
          if (error instanceof GeocontrolHttpError && (error.status === 401 || error.status === 403)) {
            setLiveStatus('auth-required')
          } else {
            setLiveStatus(navigator.onLine ? 'unavailable' : 'offline')
          }
        }
      } finally {
        estimateInFlight = false
      }
    }

    const startEstimatePolling = (stopIds: number[]) => {
      if (!liveEnabled) return
      geocontrolStopIds = stopIds
      void refreshEstimates(stopIds)
      estimateInterval = window.setInterval(() => {
        void refreshEstimates(stopIds)
      }, 30_000)
    }

    const onConnectionChange = () => {
      if (!liveEnabled) return
      if (!navigator.onLine) {
        setLiveEstimates([])
        setLiveStatus('offline')
        return
      }
      if (geocontrolStopIds.length > 0) void refreshEstimates(geocontrolStopIds)
    }
    window.addEventListener('online', onConnectionChange)
    window.addEventListener('offline', onConnectionChange)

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
          osmLines,
          ...lineDataByStop
            .filter((entry) => entry?.source === 'osm')
            .map((entry) => entry?.lines ?? []),
        )
        if (active) {
          setBusStopLines(cachedLines)
          setBusStopAddress(usableCachedDetails?.address || '')
          setBusStopReference(usableCachedDetails?.reference || '')
          setBusStopDirection(usableCachedDetails?.direction || '')
          if (cachedScheduleData) setBusStopSchedules(cachedScheduleData.schedules)
        }

        if (cachedLineData?.source !== 'osm' && osmLines.length > 0) {
          await cacheBusStopLines(busStop.id, osmLines, 'osm')
        }

        if (liveWaiting || !liveEnabled) {
          if (active && !liveEnabled) {
            setLiveEstimates([])
            setLiveStatus('disabled')
          }
          return
        }

        let detailResponse: GeocontrolJson | null = null
        let detailStop: GeocontrolStopDetail | undefined
        const candidatesById = new Map<number, GeocontrolStopDetail>()
        const allCandidatesById = new Map<number, GeocontrolStopDetail>()
        const searchResponseByCandidateId = new Map<number, GeocontrolJson>()
        const detailResponses: GeocontrolJson[] = []
        let authFailed = false
        let serviceFailed = false
        if (navigator.onLine) {
          try {
            const directIds = [...new Set([
              ...lineDataByStop
                .map((entry) => entry?.geocontrolStopId)
                .filter((id): id is number => Number.isSafeInteger(id) && (id ?? 0) > 0),
              ...contributingStops
                .map((stop) => Number(stop.ref))
                .filter((id) => Number.isSafeInteger(id) && id > 0),
            ])]
            if (directIds.length > 0) {
              try {
                const directResponse = await listarPontosDeParada(directIds, { forceRefresh: true })
                const directStops = extractGeocontrolStops(directResponse)
                for (const candidate of directStops) {
                  allCandidatesById.set(candidate.id, candidate)
                  if (
                    candidate.latitude !== undefined &&
                    candidate.longitude !== undefined &&
                    busStopDistanceMeters(
                      { lat: busStop.lat, lon: busStop.lon },
                      { lat: candidate.latitude, lon: candidate.longitude },
                    ) <= 120
                  ) {
                    candidatesById.set(candidate.id, candidate)
                  }
                }
                const spatialStops = [...candidatesById.values()]
                detailStop = selectBestGeocontrolStopMatch(busStop, spatialStops, 120)
                candidateId = detailStop?.id
                geocontrolStopIds = spatialStops.map((stop) => stop.id)
              } catch (error) {
                if (error instanceof GeocontrolHttpError && (error.status === 401 || error.status === 403)) {
                  authFailed = true
                } else {
                  serviceFailed = true
                }
              }
            }

            {
              const searchTerms = [
                ...new Set(
                  [
                    busStop.street?.trim() && busStop.municipality
                      ? `${busStop.street.trim()}, ${busStop.municipality}`
                      : undefined,
                    busStop.street?.trim(),
                    busStop.ref?.trim(),
                    busStop.name?.trim(),
                  ].filter((term): term is string => Boolean(term)),
                ),
              ]
              const collectCandidates = async (terms: string[]) => {
                const candidateSearches = await pesquisarPontosDeParadaPorTermos(terms)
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
                      ) <= 120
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
                  ].filter(
                    (id) =>
                      !directStops.some(
                        (stop) =>
                          stop.id === id &&
                          stop.latitude !== undefined &&
                          stop.longitude !== undefined,
                      ),
                  )
                  if (missingIds.length > 0) {
                    const listedResponse = await listarPontosDeParada(missingIds)
                    const listedStops = extractGeocontrolStops(listedResponse)
                    for (const candidate of listedStops) {
                      allCandidatesById.set(candidate.id, candidate)
                      if (
                        candidate.latitude !== undefined &&
                        candidate.longitude !== undefined &&
                        busStopDistanceMeters(
                          { lat: busStop.lat, lon: busStop.lon },
                          { lat: candidate.latitude, lon: candidate.longitude },
                        ) <= 120
                      ) {
                        candidatesById.set(candidate.id, candidate)
                        searchResponseByCandidateId.set(candidate.id, candidateSearch)
                      }
                    }
                  }
                }
              }
              await collectCandidates(searchTerms)
              const closestDistance = getClosestGeocontrolStopDistance(
                busStop,
                [...allCandidatesById.values()],
              )
              if (!busStop.street?.trim() || closestDistance === undefined || closestDistance > 120) {
                const nearbyStreetTerms = busStops
                  .filter(
                    (neighbor) =>
                      neighbor.id !== busStop.id &&
                      neighbor.street?.trim() &&
                      busStopDistanceMeters(
                        { lat: busStop.lat, lon: busStop.lon },
                        { lat: neighbor.lat, lon: neighbor.lon },
                      ) <= 500,
                  )
                  .sort(
                    (first, second) =>
                      busStopDistanceMeters(
                        { lat: busStop.lat, lon: busStop.lon },
                        { lat: first.lat, lon: first.lon },
                      ) -
                      busStopDistanceMeters(
                        { lat: busStop.lat, lon: busStop.lon },
                        { lat: second.lat, lon: second.lon },
                      ),
                  )
                  .map((neighbor) => `${neighbor.street!.trim()}, ${busStop.municipality}`)
                await collectCandidates([
                  ...nearbyStreetTerms.slice(0, 8),
                  ...getGeocontrolRegionSearchTerms(),
                ])
              }
            }
          } catch (error) {
            if (error instanceof GeocontrolHttpError && (error.status === 401 || error.status === 403)) {
              authFailed = true
            } else {
              serviceFailed = true
            }
          }
        }

        if (!candidateId) {
          detailStop = selectBestGeocontrolStopMatch(busStop, [...candidatesById.values()], 120)
          candidateId = detailStop?.id
        }

        geocontrolStopIds = [...new Set([...geocontrolStopIds, ...candidatesById.keys()])]
        if (geocontrolStopIds.length > 0 && navigator.onLine) {
          try {
            detailResponse = await listarPontosDeParada(geocontrolStopIds, { forceRefresh: true })
            detailResponses.push(detailResponse)
            detailStop =
              extractGeocontrolStops(detailResponse).find((stop) => stop.id === candidateId) ??
              detailStop
          } catch (error) {
            if (error instanceof GeocontrolHttpError && (error.status === 401 || error.status === 403)) {
              authFailed = true
            } else {
              serviceFailed = true
            }
          }
        }
        const searchResponses = [...new Set(
          geocontrolStopIds
            .map((id) => searchResponseByCandidateId.get(id))
            .filter((response): response is GeocontrolJson => response !== undefined),
        )]

        let mergedLines = mergeBusStopLines(osmLines, cachedLines)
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
            osmLines.length > 0 ? 'osm+geocontrol' : 'geocontrol',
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
            if (active) {
              if (freshScheduleCache) setBusStopSchedules(freshScheduleCache.schedules)
              setBusStopEnrichmentWarning(null)
            }
          }
        }

        if (candidateId) {
          if (!geocontrolStopIds.includes(candidateId)) geocontrolStopIds.unshift(candidateId)
          if (navigator.onLine) startEstimatePolling(geocontrolStopIds)
        } else if (active) {
          setLiveEstimates([])
          setLiveUpdatedAt(null)
          const closestDistance = getClosestGeocontrolStopDistance(
            busStop,
            [...allCandidatesById.values()],
          )
          if (closestDistance !== undefined) {
            setBusStopEnrichmentWarning(
              `Ponto oficial mais próximo a ${Math.round(closestDistance)} m; nenhum ponto encontrado em até 120 m.`,
            )
          }
          setLiveStatus(
            !navigator.onLine
              ? 'offline'
              : authFailed
                ? 'auth-required'
                : serviceFailed
                  ? 'unavailable'
                  : 'no-match',
          )
        }
      } catch {
        if (active) {
          setLiveEstimates([])
          setLiveStatus(navigator.onLine ? 'unavailable' : 'offline')
        }
      } finally {
        if (active) setLoadingBusStopLines(false)
      }
    }

    void loadDetails()
    return () => {
      active = false
      if (estimateInterval !== undefined) window.clearInterval(estimateInterval)
      window.removeEventListener('online', onConnectionChange)
      window.removeEventListener('offline', onConnectionChange)
    }
  }, [selectedBusStopId, nearbyStopsForSelected, lines, geocontrolLiveSetting, busStops])
  const search = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const text = query.trim()
    if (!text) {
      setSearchError('Digite um nome, número, apelido ou rua para buscar.')
      return
    }
    setSearchError(null)
    setHasSearched(true)
    setSelectedBusStop(null)
    setActiveRouteRef(null)
  }

  const selectBusStop = useCallback((stop: BusStop) => {
    setSelectedBusStop(stop)
    setActiveRouteRef(null)
    setFavoriteError(null)
  }, [])

  const handleUserLocationFound = useCallback((location: [number, number]) => {
    setUserLocation(location)
    const closestStop = findNearbyBusStops(
      busStops,
      { lat: location[0], lon: location[1] },
      200,
    )[0]
    if (closestStop) selectBusStop(closestStop.stop)
  }, [busStops, selectBusStop])

  const showRouteStops = useCallback((ref: string) => {
    setSelectedBusStop(null)
    setActiveRouteRef(ref)
  }, [])

  const onClearRoute = useCallback(() => setActiveRouteRef(null), [])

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
        if (cached?.schedules.some(
          (schedule) => normalizeLineRef(schedule.lineId || '') === lineKey,
        )) {
          setBusStopSchedules(cached.schedules)
          setScheduleMessage({ lineKey, text: 'Exibindo horários salvos neste aparelho.' })
        } else {
          setScheduleMessage({ lineKey, text: 'Horários programados indisponíveis offline para esta linha.' })
        }
        return
      }

      const ceturbLine = lines.find(
        (candidate) =>
          normalizeLineRef(candidate.code) === lineKey ||
          normalizeLineRef(candidate.id) === lineKey,
      )
      const bundle = await fetchSchedules(ceturbLine?.id || lineRef, {
        lineName: line.name,
      })
      const upcoming = getUpcomingCeturbSchedules(bundle, lineRef)
      await cacheBusStopSchedules(
        selectedBusStop.id,
        localServiceDate(),
        upcoming,
        Date.now(),
        lineRef,
      )
      const refreshed = await getCachedBusStopSchedules(
        selectedBusStop.id,
        localServiceDate(),
      )
      if (refreshed) setBusStopSchedules(refreshed.schedules)
      if (upcoming.length === 0) {
        setScheduleMessage({ lineKey, text: 'Não há partidas restantes publicadas para esta linha hoje.' })
      } else {
        setScheduleMessage(null)
      }
    } catch {
      const cached = await getCachedBusStopSchedules(selectedBusStop.id, localServiceDate())
      if (cached?.schedules.some(
        (schedule) => normalizeLineRef(schedule.lineId || '') === lineKey,
      )) {
        setBusStopSchedules(cached.schedules)
        setScheduleMessage({ lineKey, text: 'Não foi possível atualizar; exibindo os horários salvos.' })
      } else {
        setScheduleMessage({ lineKey, text: 'Não foi possível carregar os horários programados desta linha.' })
      }
    } finally {
      setLoadingScheduleLineId(null)
    }
  }

  return (
    <div className="stack">
      {userLocation && (
        <div className="card stack">
          <div className="row between">
            <b>Parada perto de você</b>
            <span className="muted small">{nearbyGpsStops.length} em até 200 m</span>
          </div>
          {nearbyGpsStops.length > 0 ? (
            <>
              <select
                aria-label="Selecionar parada próxima"
                value={
                  selectedBusStop && nearbyGpsStops.some(({ stop }) => stop.id === selectedBusStop.id)
                    ? selectedBusStop.id
                    : ''
                }
                onChange={(event) => {
                  const nearby = nearbyGpsStops.find(({ stop }) => stop.id === event.target.value)
                  if (nearby) selectBusStop(nearby.stop)
                }}
                style={{ minHeight: 44 }}
              >
                <option value="" disabled>Escolha uma parada</option>
                {nearbyGpsStops.map(({ stop, distance }) => {
                  const title =
                    stop.name ||
                    (stop.ref ? `Ponto ${stop.ref}` : 'Ponto sem identificação')
                  const reference = stop.ref ? ` • ${stop.ref}` : ''
                  return (
                    <option key={stop.id} value={stop.id}>
                      {title}{reference} • {Math.round(distance)} m
                    </option>
                  )
                })}
              </select>
              {selectedBusStop && nearbyGpsStops.some(({ stop }) => stop.id === selectedBusStop.id) && (
                <div className="muted small">
                  {selectedBusStop.name || 'Parada selecionada'}
                  {selectedBusStop.ref ? ` · Ponto ${selectedBusStop.ref}` : ''}
                  {` • ${Math.round(
                    nearbyGpsStops.find(({ stop }) => stop.id === selectedBusStop.id)?.distance ?? 0,
                  )} m`}
                </div>
              )}
            </>
          ) : (
            <div className="muted small">Nenhuma parada encontrada em até 200 m da localização atual.</div>
          )}
        </div>
      )}
      <div className="card stack">
        <form className="row" onSubmit={search} style={{ gap: 8 }}>
          <input
            type="search"
            value={query}
            onChange={(event) => {
              const value = event.target.value
              setQuery(value)
              setHasSearched(Boolean(value.trim()))
              setSearchError(null)
            }}
            placeholder="Nome, número, apelido ou rua"
            aria-label="Buscar ponto por nome, número, apelido ou rua"
            style={{ minHeight: 44, flex: 1, minWidth: 0 }}
          />
          <button
            type="submit"
            aria-label="Buscar pontos neste aparelho"
            title="Buscar pontos neste aparelho"
            style={{ minHeight: 44, minWidth: 44 }}
          >
            <SearchIcon />
          </button>
        </form>
        {searchError && <div className="red small">{searchError}</div>}
        <div className="muted small">
          Busca offline por nome, código do ponto, apelido ou rua.
        </div>
      </div>

      <div className="card stack">
        <div className="row between">
          <b>Pontos favoritos</b>
          <span className="muted small">{favorites.length}</span>
        </div>
        {favoriteStops.length > 0 ? (
          <div className="chips">
            {favoriteStops.map(({ favorite, stop }) => {
              const title =
                favorite.nickname.trim() ||
                stop.name ||
                (stop.ref ? `Ponto #${stop.ref}` : 'Ponto sem identificação')
              return (
                <button
                  key={favorite.id}
                  type="button"
                  className={`small ${selectedBusStop?.id === stop.id ? 'on' : ''}`}
                  onClick={() => selectBusStop(stop)}
                  style={{ minHeight: 44 }}
                  aria-label={`Abrir favorito ${title}`}
                >
                  <StarIcon active />
                  {title}
                </button>
              )
            })}
          </div>
        ) : favorites.length === 0 ? (
          <div className="muted small">Marque um ponto como favorito para acesso rápido.</div>
        ) : (
          <div className="muted small">Alguns favoritos não estão neste conjunto de pontos offline.</div>
        )}
      </div>

      <BusStopsMap
        busStops={busStops}
        loadError={loadError}
        selectedBusStop={selectedBusStop}
        userLocation={userLocation}
        activeRouteRef={activeRouteRef}
        onSelectBusStop={selectBusStop}
        onUserLocationFound={handleUserLocationFound}
        onClearRoute={onClearRoute}
        favorites={favorites}
      />

      {selectedBusStop && (
        <BusStopPanel
          stop={selectedBusStop}
          isFavorite={Boolean(favoriteByStopId.get(selectedBusStop.id))}
          nickname={favoriteByStopId.get(selectedBusStop.id)?.nickname || ''}
          lines={busStopLines}
          schedules={busStopSchedules}
          address={busStopAddress || selectedBusStop.street || ''}
          reference={busStopReference}
          direction={busStopDirection || selectedBusStop.direction || ''}
          loadingLines={loadingBusStopLines}
          enrichmentWarning={busStopEnrichmentWarning}
          estimates={liveEstimates}
          estimatesUpdatedAt={liveUpdatedAt}
          liveStatus={liveStatus}
          loadingScheduleLineId={loadingScheduleLineId}
          scheduleMessage={scheduleMessage}
          favoriteError={favoriteError}
          savingFavorite={savingFavorite}
          onClose={() => setSelectedBusStop(null)}
          onToggleFavorite={() => void toggleFavorite()}
          onSaveNickname={(nickname) => void saveNickname(nickname)}
          onSelectRoute={showRouteStops}
          onLoadSchedules={(line) => void loadSchedulesForLine(line)}
        />
      )}

      {searchResults.length > 0 && (
        <div className="card stack">
          <b>Resultados ({searchResults.length})</b>
          {searchResults.map((stop) => {
            const favorite = favoriteByStopId.get(stop.id)
            const title =
              favorite?.nickname.trim() ||
              stop.name ||
              (stop.ref ? `Ponto #${stop.ref}` : 'Ponto sem identificação')
            return (
              <div key={stop.id} className="item" style={{ justifyContent: 'space-between', gap: 8 }}>
                <button
                  type="button"
                  className="grow"
                  onClick={() => selectBusStop(stop)}
                  aria-pressed={selectedBusStop?.id === stop.id}
                  style={{
                    minHeight: 44,
                    padding: '6px 8px',
                    textAlign: 'left',
                    background: 'transparent',
                    border: 0,
                    color: 'inherit',
                    cursor: 'pointer',
                  }}
                >
                  <span style={{ display: 'block', fontWeight: 600 }}>{title}</span>
                  <span className="muted small">
                    {[stop.ref ? `Ponto #${stop.ref}` : '', stop.street, stop.municipality]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </button>
                {favorite && <span className="chip"><StarIcon active /> Favorito</span>}
              </div>
            )
          })}
        </div>
      )}

      {hasSearched && !searchError && searchResults.length === 0 && (
        <div className="card muted small">
          Nenhum ponto encontrado. Tente outro código, apelido ou nome de rua.
        </div>
      )}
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
}: LinesSchedulesViewProps) {
  const [query, setQuery] = useState<string>('')
  const [activeView, setActiveView] = useState<'linhas' | 'ao-vivo'>('ao-vivo')

  const favoriteSet = useMemo(() => new Set(favoriteIds), [favoriteIds])

  const favoriteLines = useMemo(
    () => lines.filter((l) => favoriteSet.has(l.id)),
    [lines, favoriteSet],
  )

  const filteredLines = useMemo(() => filterLines(lines, query), [lines, query])

  // Limita a renderização da lista completa quando sem busca para manter 60fps no iPhone
  const visibleLines = useMemo(
    () => (query.trim() ? filteredLines.slice(0, 80) : filteredLines.slice(0, 45)),
    [filteredLines, query],
  )

  if (selectedLine) {
    return (
      <LineDetailView
        line={selectedLine}
        isFavorite={favoriteSet.has(selectedLine.id)}
        onToggleFavorite={onToggleFavorite}
        onBack={() => onSelectLine(null)}
      />
    )
  }

  if (activeView === 'ao-vivo') {
    return (
      <div className="stack">
        <div className="tabs" role="tablist" aria-label="Consulta de ônibus">
          <button
            type="button"
            role="tab"
            aria-selected={false}
            onClick={() => setActiveView('linhas')}
            style={{ minHeight: 44 }}
          >
            Linhas
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={true}
            className="on"
            style={{ minHeight: 44 }}
          >
            Ao Vivo / Pontos
          </button>
        </div>
        <LiveStopsView lines={lines} />
      </div>
    )
  }

  return (
    <div className="stack">
      <div className="tabs" role="tablist" aria-label="Consulta de ônibus">
        <button
          type="button"
          role="tab"
          aria-selected={true}
          className="on"
          style={{ minHeight: 44 }}
        >
          Linhas
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={false}
          onClick={() => setActiveView('ao-vivo')}
          style={{ minHeight: 44 }}
        >
          Ao Vivo / Pontos
        </button>
      </div>
      {/* Linhas Favoritas fixadas no topo para acesso em 1 toque */}
      <div className="card stack">
        <div className="row between">
          <b>Favoritas</b>
          <span className="muted small">{favoriteLines.length}</span>
        </div>
        {favoriteLines.length === 0 ? (
          <div className="muted small">Selecione linhas abaixo para fixar no topo.</div>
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
                {fav.code} · {fav.name.length > 26 ? `${fav.name.slice(0, 26)}…` : fav.name}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Campo de Busca Rápida por número ou nome/bairro/terminal */}
      <div className="card stack">
        <input
          type="search"
          placeholder="Buscar linha, terminal ou bairro (ex.: 500, Ifes)..."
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

      {/* Lista de Linhas */}
      <div className="card">
        <div className="row between" style={{ marginBottom: 8 }}>
          <b>
            {query.trim()
              ? `Resultados (${filteredLines.length})`
              : `Linhas Transcol & Aquaviário (${lines.length})`}
          </b>
          <button
            type="button"
            className="small ghost"
            onClick={onRefreshLines}
            disabled={loading}
          >
            {loading ? 'atualizando...' : 'sincronizar'}
          </button>
        </div>

        {visibleLines.length === 0 ? (
          <div className="muted small">
            Nenhuma linha encontrada para "{query}". Tente buscar pelo código (ex.: 500, 507) ou
            terminal (ex.: Carapina, Itaparica).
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
                    <span style={{ display: 'block', fontWeight: 600, fontSize: 13 }}>{line.name}</span>
                    <span className="muted small" style={{ display: 'block' }}>
                      {line.category === 'aquaviario'
                        ? 'Aquaviário GV'
                        : line.category === 'bikegv'
                          ? 'Bike GV'
                          : line.category === 'transcol'
                            ? 'Troncal Transcol'
                            : 'Alimentadora / Transcol'}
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
                  title={fav ? 'Remover dos favoritos' : 'Fixar nos favoritos'}
                >
                  {fav ? 'Fixada' : 'Fixar'}
                </button>
              </div>
            )
          })
        )}

        {filteredLines.length > visibleLines.length && (
          <div className="muted small" style={{ paddingTop: 10, textAlign: 'center' }}>
            Exibindo {visibleLines.length} de {filteredLines.length} linhas. Refine a busca acima
            para filtrar.
          </div>
        )}
      </div>
    </div>
  )
}
