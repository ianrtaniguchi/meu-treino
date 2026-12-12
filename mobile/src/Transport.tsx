import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { View } from 'react-native'
import { AppleMaps } from 'expo-maps'
import * as Location from 'expo-location'
import { parseBusStopsAsset } from '../../src/data/busStops'
import { findTerminalHubForStop, GV_TERMINAL_HUBS, haversineDistanceMeters } from '../../src/data/gvTerminals'
import type { BusStop, BusStopFavorite, BusStopLine, BusStopSchedule } from '../../src/data/types'
import { searchBusStops } from '../../src/components/onibus/busStopSearch'
import { extractGeocontrolStops, getGeocontrolBusStopLinesForStops, getGeocontrolProgrammedSchedulesForStops,
  getOsmBusStopLines, mergeBusStopLines, selectBestGeocontrolStopMatch } from '../../src/components/onibus/busStopDetails'
import {
  calculateRoute, ensureCeturbCorridorsLoaded, fetchFares, fetchItinerary, fetchLines, fetchSchedules, fetchTemporalIntegration,
  filterLines, getActiveDayTabForDate, listarPontosDeParada, obterUltimaPosicaoDoVeiculo, parseGeocontrolVehiclePositions, pesquisarPontosDeParada,
} from '../../src/services/ceturbService'
import type {
  CeturbFareBundle, CeturbLine, CeturbLineItineraryBundle, CeturbLineScheduleBundle, CeturbScheduleDayKey,
  FarePaymentMethod, GeocontrolVehiclePosition, IntegracaoTemporalPITGrid, RouteCalculationResult,
} from '../../src/types/ceturb'
import { getFirebaseAuth, useAccount } from './firebase'
import { workerUrl } from './nativeWorker'
import { deviceValue, getRevision, getRows, getScope, putRow, setDeviceValue, subscribeStore } from './store'
import { Action, Card, Field, Label, Page } from './ui'

const initial = { latitude: -20.3155, longitude: -40.3128 }
function loadDataset() {
  const dataset = parseBusStopsAsset(require('../../public/data/bus-stops.json'))
  const stops: BusStop[] = dataset.stops.map(([id, lat, lon, municipality, name, ref, operator, shelter, direction, routeRefs, street]) =>
    ({ id, lat, lon, municipality, name, ref, operator, shelter, direction, routeRefs, street }))
  return { dataset, stops }
}

const signedFetch: typeof fetch = async (input, init) => {
  if (typeof input === 'string' && input.startsWith(workerUrl + '/')) {
    const token = await getFirebaseAuth().currentUser?.getIdToken()
    if (!token) return new Response(null, { status: 401 })
    const headers = new Headers(init?.headers)
    headers.set('Authorization', 'Bearer ' + token)
    return fetch(input, { ...init, headers })
  }
  return fetch(input, init)
}
const options = { workerBaseUrl: workerUrl, fetcher: signedFetch }
const stopName = (stop: BusStop) => findTerminalHubForStop(stop)?.shortName || stop.name || stop.street || (stop.ref ? 'Ponto ' + stop.ref : stop.municipality)
const reais = (value: number) => value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
type Mode = 'Mapa' | 'Linhas' | 'Rota' | 'Tarifas'

export function Transport() {
  useSyncExternalStore(subscribeStore, getRevision)
  const { user } = useAccount()
  const [{ dataset, stops }] = useState(loadDataset)
  const geoEnabled = getRows<{ key: string; value: boolean }>('settings').find(value => value.key === 'geocontrolLiveEnabled')?.value ?? true
  const [mode, setMode] = useState<Mode>('Mapa')
  const [center, setCenter] = useState(initial)
  const [search, setSearch] = useState('')
  const [lineQuery, setLineQuery] = useState('')
  const [stop, setStop] = useState<BusStop | null>(null)
  const [nickname, setNickname] = useState('')
  const [lines, setLines] = useState<CeturbLine[]>(() => deviceValue('busLinesCache', []))
  const [selected, setSelected] = useState<CeturbLine | null>(null)
  const [schedules, setSchedules] = useState<CeturbLineScheduleBundle | null>(null)
  const [itinerary, setItinerary] = useState<CeturbLineItineraryBundle | null>(null)
  const [day, setDay] = useState<CeturbScheduleDayKey>(getActiveDayTabForDate)
  const [stopLines, setStopLines] = useState<BusStopLine[]>([])
  const [predictions, setPredictions] = useState<BusStopSchedule[]>([])
  const [vehicles, setVehicles] = useState<GeocontrolVehiclePosition[]>([])
  const [route, setRoute] = useState<RouteCalculationResult | null>(null)
  const [origin, setOrigin] = useState('')
  const [destination, setDestination] = useState('')
  const [payment, setPayment] = useState<FarePaymentMethod>('cartao-gv')
  const [fares, setFares] = useState<CeturbFareBundle | null>(null)
  const [integrations, setIntegrations] = useState<IntegracaoTemporalPITGrid[]>([])
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState('')
  const scopedFavoritesKey = 'favoriteBusLines:' + getScope()
  const lineFavorites = deviceValue<string[]>(scopedFavoritesKey, [])
  const favorites = getRows<BusStopFavorite>('busStopFavorites')
  const nearby = useMemo(() => stops
    .map(row => ({ row, distance: haversineDistanceMeters(row.lat, row.lon, center.latitude, center.longitude) }))
    .sort((a,b) => a.distance - b.distance).slice(0, 30).map(item => item.row), [center, stops])
  const matches = search.trim() ? searchBusStops(stops, search, favorites, undefined, 24) : nearby

  useEffect(() => {
    let active = true
    void ensureCeturbCorridorsLoaded(async () => new Response(JSON.stringify(require('../../public/data/ceturb-corridors.json'))))
    void fetchLines(options).then(rows => {
      if (active && rows.length) { setLines(rows); setDeviceValue('busLinesCache', rows) }
    }).catch(() => undefined)
    return () => { active = false }
  }, [user?.uid])

  async function perform(task: () => Promise<void>) {
    setBusy(true); setFeedback('')
    try { await task() } catch (reason) { setFeedback(reason instanceof Error ? reason.message : String(reason)) }
    finally { setBusy(false) }
  }

  function chooseStop(row: BusStop) {
    setStop(row)
    setNickname(favorites.find(item => item.stopId === row.id)?.nickname ?? '')
    setCenter({ latitude: row.lat, longitude: row.lon })
    setStopLines(getOsmBusStopLines(row, lines))
    setPredictions([])
  }

  function showLine(line: CeturbLine) {
    setMode('Linhas')
    setSelected(line)
    setSchedules(deviceValue('busSchedules:' + line.id, null))
    setItinerary(deviceValue('busItinerary:' + line.id, null))
    void perform(async () => {
      const [time, via] = await Promise.allSettled([
        fetchSchedules(line.id, { ...options, lineName: line.name }),
        fetchItinerary(line.id, { ...options, lineName: line.name }),
      ])
      if (time.status === 'fulfilled') {
        const isAvailable = Object.values(time.value.days).some(value => value.terminals.some(item => item.departures.length))
        if (isAvailable) { setSchedules(time.value); setDeviceValue('busSchedules:' + line.id, time.value) }
      }
      if (via.status === 'fulfilled' && (via.value.ida.length || via.value.volta.length)) {
        setItinerary(via.value); setDeviceValue('busItinerary:' + line.id, via.value)
      }
    })
  }

  function openFares() {
    setMode('Tarifas')
    void perform(async () => {
      const [bundle, rows] = await Promise.all([fetchFares(options), fetchTemporalIntegration(options)])
      setFares(bundle); setIntegrations(rows)
    })
  }

  const localStop = stop && favorites.find(row => row.stopId === stop.id)
  const scheduleDay = schedules && (
    day === 'feriados' || day === 'atipicos' ? schedules.extraDays?.[day] : schedules.days[day]
  )
  return <Page title="Ônibus">
    <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
      {(['Mapa', 'Linhas', 'Rota', 'Tarifas'] as const).map(value =>
        <Action key={value} label={value} primary={value === mode} onPress={() => value === 'Tarifas' ? openFares() : setMode(value)} />)}
    </View>
    {busy && <Label muted>Consultando transporte…</Label>}
    {feedback && <Label>{feedback}</Label>}
    {mode === 'Mapa' && <>
      <Field placeholder="Rua, referência ou terminal" accessibilityLabel="Buscar ponto de ônibus" value={search} onChangeText={setSearch} />
      <Action label="Minha localização" disabled={busy} onPress={() => void perform(async () => {
        if (!(await Location.requestForegroundPermissionsAsync()).granted) throw new Error('Permita a localização nos Ajustes do iPhone.')
        const location = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced })
        setCenter({ latitude: location.coords.latitude, longitude: location.coords.longitude })
      })} />
      <View style={{ height: 320, borderRadius: 18, overflow: 'hidden' }}>
        <AppleMaps.View style={{ flex: 1 }} cameraPosition={{ coordinates: center, zoom: 15 }}
          markers={[
            ...matches.map(row => ({ id: row.id, title: stopName(row), coordinates: { latitude: row.lat, longitude: row.lon }, systemImage: 'bus' })),
            ...vehicles.filter(row => haversineDistanceMeters(row.lat, row.lon, center.latitude, center.longitude) < 2500).slice(0, 30)
              .map(row => ({ id: 'vehicle:' + row.vehicleId, title: row.lineCode ?? row.prefix ?? 'Veículo', coordinates: { latitude: row.lat, longitude: row.lon }, systemImage: 'location.fill' })),
          ]} onMarkerClick={marker => {
            const chosen = matches.find(row => row.id === marker.id)
            if (chosen) chooseStop(chosen)
          }} />
      </View>
      <Label muted size={13}>{dataset.attribution} · {dataset.license}</Label>
      {user && geoEnabled && <Action label="Atualizar veículos no mapa" disabled={busy} onPress={() => void perform(async () => {
        setVehicles(parseGeocontrolVehiclePositions(await obterUltimaPosicaoDoVeiculo([], options)))
      })} />}
      {stop && <Card>
        <Label size={20}>{stopName(stop)}</Label>
        <Label muted>{[stop.municipality, stop.ref, stop.direction].filter(Boolean).join(' · ')}</Label>
        <Field placeholder="Apelido do favorito" accessibilityLabel="Apelido do ponto favorito" maxLength={40} value={nickname} onChangeText={setNickname} />
        <Action label={localStop ? 'Atualizar favorito' : 'Favoritar ponto'} onPress={() => putRow('busStopFavorites', {
          id: encodeURIComponent(stop.id), stopId: stop.id, nickname: nickname.trim(),
        })} />
        {localStop && <Action label="Remover favorito" onPress={() => putRow('busStopFavorites', { ...localStop, deleted: true })} />}
        {user && geoEnabled && <Action label="Consultar ponto e horários" disabled={busy} onPress={() => void perform(async () => {
          const match = selectBestGeocontrolStopMatch(stop, extractGeocontrolStops(await pesquisarPontosDeParada(stop.ref || stopName(stop), options)))
          if (!match) throw new Error('Sem ponto correspondente na Geocontrol.')
          const response = await listarPontosDeParada([match.id], options)
          setStopLines(mergeBusStopLines(getOsmBusStopLines(stop, lines), getGeocontrolBusStopLinesForStops(response, [match.id])))
          setPredictions(getGeocontrolProgrammedSchedulesForStops(response, [match.id]))
        })} />}
        {stopLines.map(value => <Action key={value.id} label={value.name} onPress={() => {
          const line = lines.find(row => row.id === value.id || row.code === value.ref)
          if (line) showLine(line)
        }} />)}
        {predictions.slice(0, 15).map((value, index) => <Label muted key={index}>{value.time} · {value.lineId ?? ''} {value.direction ?? ''}</Label>)}
      </Card>}
      {favorites.length > 0 && <Card><Label>Favoritos</Label>{favorites.map(item => {
        const row = stops.find(candidate => candidate.id === item.stopId)
        return row && <Action key={item.id} label={item.nickname || stopName(row)} onPress={() => chooseStop(row)} />
      })}</Card>}
      {!search && <Card><Label>Terminais da Grande Vitória</Label>{GV_TERMINAL_HUBS.map(hub =>
        <Action key={hub.id} label={hub.name} onPress={() => { setSearch(hub.shortName); setCenter({ latitude: hub.lat, longitude: hub.lon }) }} />)}</Card>}
      {matches.slice(0, 12).map(row => <Action key={row.id} label={stopName(row) + (row.ref ? ' · ' + row.ref : '')} onPress={() => chooseStop(row)} />)}
    </>}
    {mode === 'Linhas' && <>
      <Field placeholder="Número ou nome da linha" accessibilityLabel="Buscar linha" value={lineQuery} onChangeText={setLineQuery} />
      <Action label="Atualizar linhas" disabled={busy} onPress={() => void perform(async () => {
        const data = await fetchLines({ ...options, forceRefresh: true }); setLines(data); setDeviceValue('busLinesCache', data)
      })} />
      {selected && <Card>
        <Label size={20}>{selected.code} · {selected.name}</Label>
        <Action label={lineFavorites.includes(selected.id) ? 'Remover linha favorita' : 'Favoritar linha'} onPress={() => {
          setDeviceValue(scopedFavoritesKey, lineFavorites.includes(selected.id) ?
            lineFavorites.filter(id => id !== selected.id) : [...lineFavorites, selected.id])
        }} />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {([['uteis','Úteis'], ['sabado','Sáb'], ['domingo','Dom'], ['feriados','Feriados'], ['atipicos','Atípicos']] as const).map(([key, label]) =>
            <Action key={key} label={label} primary={day === key} onPress={() => setDay(key)} />)}
        </View>
        {scheduleDay?.terminals.length ? scheduleDay.terminals.map(item => <View key={item.terminalSeq} style={{ gap: 4 }}>
          <Label>{item.terminalName}</Label>
          <Label muted>{item.departures.map(entry => entry.time + (entry.noteCode ?? '')).join(' · ')}</Label>
        </View>) : <Label muted>Sem horários disponíveis para o dia.</Label>}
        {schedules?.observations.map(item => <Label muted key={item.code}>{item.code} · {item.description}</Label>)}
        {itinerary && <>
          <Label>Itinerário de ida</Label><Label muted>{itinerary.ida.map(item => item.street).join(' → ')}</Label>
          <Label>Itinerário de volta</Label><Label muted>{itinerary.volta.map(item => item.street).join(' → ')}</Label>
        </>}
      </Card>}
      {filterLines([...lines].sort((a, b) => Number(lineFavorites.includes(b.id)) - Number(lineFavorites.includes(a.id))), lineQuery).slice(0, 60)
        .map(line => <Action key={line.id} label={line.code + ' · ' + line.name} disabled={busy} onPress={() => showLine(line)} />)}
    </>}
    {mode === 'Rota' && <Card>
      <Field placeholder="Origem" accessibilityLabel="Origem" value={origin} onChangeText={setOrigin} />
      <Field placeholder="Destino" accessibilityLabel="Destino" value={destination} onChangeText={setDestination} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {([['cartao-gv','Cartão GV'], ['estudante','Estudante'], ['cartao-nfc-qr','NFC / QR']] as const).map(([key,label]) =>
          <Action key={key} label={label} primary={payment === key} onPress={() => setPayment(key)} />)}
      </View>
      <Action label="Calcular rota" primary disabled={busy || !origin.trim() || !destination.trim()} onPress={() => void perform(async () => {
        setRoute(await calculateRoute(origin, destination, { availableLines: lines, paymentMethod: payment }))
      })} />
      {route && <>
        <Label muted>{route.engineMessage}</Label>
        {route.routeOptions?.map(item => <Card key={item.id}>
          <Label>{item.title} · {reais(item.fareBreakdown.finalFare)}</Label>
          <Label muted>{item.estimatedMinutes} min · {item.summary}</Label>
        </Card>)}
      </>}
    </Card>}
    {mode === 'Tarifas' && fares && <>
      {fares.modals.map(item => <Card key={item.id}><Label>{item.modal} · {reais(item.price)}</Label><Label muted>{item.notes}</Label></Card>)}
      {fares.rulesSummary.map(rule => <Label muted key={rule}>{rule}</Label>)}
      <Label size={20}>Integrações</Label>
      {integrations.slice(0, 30).map((item, i) => <Label muted key={i}>{item.linha_origem_completo ?? item.linha1} → {item.linha_destino_completo ?? item.linha2} · {item.local}</Label>)}
      <Label size={20}>SITRIP</Label>
      {fares.sitripSections?.slice(0, 30).map((item, index) => <Label muted key={index}>{item.origin} → {item.destination} · {reais(item.price)}</Label>)}
    </>}
  </Page>
}
