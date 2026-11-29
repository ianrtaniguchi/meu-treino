#!/usr/bin/env node

import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

export const INPUT_FILES = {
  points: 'pontos-grande-vitoria.json',
  routes: 'linhas-grande-vitoria.json',
  boundaries: 'limites-municipios.json',
}

export const MUNICIPALITIES = [
  { key: 'cariacica', name: 'Cariacica' },
  { key: 'fundao', name: 'Fundão' },
  { key: 'guarapari', name: 'Guarapari' },
  { key: 'serra', name: 'Serra' },
  { key: 'viana', name: 'Viana' },
  { key: 'vila-velha', name: 'Vila Velha' },
  { key: 'vitoria', name: 'Vitória' },
]

const OUTSIDE_AREA = 'Fora de área'
const TRANSCOL_REFERENCE_STOP_COUNT = 5500
const DEDUPLICATION_DISTANCE_METERS = 15
const DIRECTION_TAGS = [
  'direction',
  'direction:bus',
  'destination',
  'destination:ref',
  'destination:street',
  'destination:symbol',
  'to',
  'towards',
]
const STOP_ROLES = new Set(['stop', 'platform'])
const OSM_TYPES = new Set(['node', 'way', 'relation'])
const EARTH_RADIUS_METERS = 6_371_008.8
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const PROJECT_DIR = resolve(SCRIPT_DIR, '..')
export const DEFAULT_INPUT_DIR = resolve(PROJECT_DIR, 'data', 'osm-coverage')

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function elementsFrom(data, filename) {
  if (!isRecord(data) || !Array.isArray(data.elements)) {
    throw new Error(`${filename}: expected a raw Overpass JSON object with an elements array.`)
  }
  return data.elements
}

function elementTags(element) {
  return isRecord(element.tags) ? element.tags : {}
}

function tagText(tags, key) {
  const value = tags[key]
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

function firstTag(tags, keys) {
  for (const key of keys) {
    const value = tagText(tags, key)
    if (value) return value
  }
  return ''
}

function typedOsmKey(type, ref) {
  const normalizedType = String(type ?? '').toLowerCase()
  const normalizedRef = String(ref ?? '').trim()
  if (!OSM_TYPES.has(normalizedType) || !/^[1-9]\d*$/.test(normalizedRef)) return null
  return `${normalizedType}/${normalizedRef}`
}

function elementKey(element) {
  return typedOsmKey(element.type, element.id)
}

function coordinatesFor(element) {
  const position =
    element.type === 'node' && Number.isFinite(element.lat) && Number.isFinite(element.lon)
      ? element
      : element.center
  if (!isRecord(position)) return null
  const lat = Number(position.lat)
  const lon = Number(position.lon)
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return null
  }
  return { lat, lon }
}

function nonEmptyTagCount(tags) {
  return Object.values(tags).filter(
    (value) => (typeof value === 'string' || typeof value === 'number') && String(value).trim(),
  ).length
}

function candidateScore(candidate) {
  const hasName = Boolean(firstTag(candidate.tags, ['name', 'name:pt']))
  const hasRef = Boolean(tagText(candidate.tags, 'ref'))
  return [
    Number(hasName) + Number(hasRef),
    nonEmptyTagCount(candidate.tags),
    Number(hasName),
    Number(hasRef),
    candidate.kind === 'bus_stop' ? 1 : 0,
  ]
}

function richerCandidate(left, right) {
  const leftScore = candidateScore(left)
  const rightScore = candidateScore(right)
  for (let index = 0; index < leftScore.length; index++) {
    if (rightScore[index] !== leftScore[index]) return rightScore[index] > leftScore[index] ? right : left
  }
  return left.key.localeCompare(right.key) <= 0 ? left : right
}

function collectStopCandidates(elements) {
  const candidatesById = new Map()

  for (const element of elements) {
    if (element.type !== 'node' && element.type !== 'way') continue
    const tags = elementTags(element)
    const isBusStop = tagText(tags, 'highway') === 'bus_stop'
    const isBusPlatform =
      tagText(tags, 'public_transport') === 'platform' &&
      tagText(tags, 'bus').toLowerCase() === 'yes'
    if (!isBusStop && !isBusPlatform) continue

    const key = elementKey(element)
    if (!key) throw new Error(`Stop element has an invalid typed OSM ID: ${JSON.stringify(element.id)}.`)
    const coordinates = coordinatesFor(element)
    if (!coordinates) {
      throw new Error(`Stop ${key} has no usable lat/lon or center coordinates; export points with out center.`)
    }

    const candidate = {
      key,
      coordinates,
      tags,
      kind: isBusStop ? 'bus_stop' : 'platform',
      duplicatesRemoved: 0,
    }
    const previous = candidatesById.get(key)
    if (!previous) candidatesById.set(key, candidate)
    else {
      const winner = richerCandidate(previous, candidate)
      winner.duplicatesRemoved = previous.duplicatesRemoved + candidate.duplicatesRemoved + 1
      candidatesById.set(key, winner)
    }
  }

  return [...candidatesById.values()]
}

function distanceMeters(first, second) {
  const toRadians = (degrees) => (degrees * Math.PI) / 180
  const lat1 = toRadians(first.lat)
  const lat2 = toRadians(second.lat)
  const deltaLat = lat2 - lat1
  const deltaLon = toRadians(second.lon - first.lon)
  const a =
    Math.sin(deltaLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLon / 2) ** 2
  return 2 * EARTH_RADIUS_METERS * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

function gridCell(coordinates) {
  const latitudeMeters = coordinates.lat * 111_320
  const longitudeMeters =
    coordinates.lon * 111_320 * Math.cos((coordinates.lat * Math.PI) / 180)
  return {
    x: Math.floor(longitudeMeters / DEDUPLICATION_DISTANCE_METERS),
    y: Math.floor(latitudeMeters / DEDUPLICATION_DISTANCE_METERS),
  }
}

function cellKey(x, y) {
  return `${x}:${y}`
}

function deduplicateStops(candidates) {
  const busStopClusters = []
  const busStopGrid = new Map()
  const platforms = []

  for (const candidate of candidates) {
    if (candidate.kind === 'platform') {
      platforms.push(candidate)
      continue
    }

    const cluster = {
      anchor: candidate.coordinates,
      candidates: [candidate],
      hasPlatform: false,
    }
    busStopClusters.push(cluster)
    const cell = gridCell(cluster.anchor)
    const key = cellKey(cell.x, cell.y)
    const entries = busStopGrid.get(key) ?? []
    entries.push(cluster)
    busStopGrid.set(key, entries)
  }

  let proximityDuplicates = 0
  for (const platform of platforms) {
    const cell = gridCell(platform.coordinates)
    const nearby = []
    for (let x = cell.x - 1; x <= cell.x + 1; x++) {
      for (let y = cell.y - 1; y <= cell.y + 1; y++) {
        nearby.push(...(busStopGrid.get(cellKey(x, y)) ?? []))
      }
    }

    const match = nearby
      .filter(
        (cluster) =>
          !cluster.hasPlatform &&
          distanceMeters(cluster.anchor, platform.coordinates) <= DEDUPLICATION_DISTANCE_METERS,
      )
      .sort(
        (a, b) =>
          distanceMeters(a.anchor, platform.coordinates) -
          distanceMeters(b.anchor, platform.coordinates),
      )[0]

    if (match) {
      match.candidates.push(platform)
      match.hasPlatform = true
      proximityDuplicates++
    } else {
      busStopClusters.push({
        anchor: platform.coordinates,
        candidates: [platform],
        hasPlatform: true,
      })
    }
  }

  const stops = busStopClusters.map((cluster) => {
    const winner = cluster.candidates.reduce(richerCandidate)
    return {
      id: winner.key,
      sourceIds: new Set(cluster.candidates.map((candidate) => candidate.key)),
      coordinates: winner.coordinates,
      tags: winner.tags,
      duplicatesRemoved:
        cluster.candidates.reduce((sum, candidate) => sum + candidate.duplicatesRemoved, 0) +
        cluster.candidates.length -
        1,
      routeRefs: new Set(),
      routeIds: new Set(),
      municipality: OUTSIDE_AREA,
    }
  })

  return {
    stops,
    proximityDuplicates,
  }
}

function normalizeName(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
}

function geometryPoint(point, label) {
  if (!isRecord(point)) throw new Error(`${label}: invalid boundary geometry point.`)
  const lat = Number(point.lat)
  const lon = Number(point.lon)
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    throw new Error(`${label}: boundary geometry point is missing lat/lon.`)
  }
  return [lon, lat]
}

function sameCoordinate(first, second) {
  return Math.abs(first[0] - second[0]) < 1e-7 && Math.abs(first[1] - second[1]) < 1e-7
}

function stitchRings(segments, label) {
  const pending = segments.map((segment) => [...segment])
  const rings = []

  while (pending.length > 0) {
    const ring = pending.shift()
    if (ring.length < 2) throw new Error(`${label}: boundary way has fewer than two coordinates.`)

    let attempts = 0
    while (!sameCoordinate(ring[0], ring[ring.length - 1])) {
      const end = ring[ring.length - 1]
      const nextIndex = pending.findIndex(
        (segment) =>
          sameCoordinate(end, segment[0]) || sameCoordinate(end, segment[segment.length - 1]),
      )
      if (nextIndex < 0 || attempts++ > segments.length) {
        throw new Error(`${label}: could not join out-geom boundary ways into a closed ring.`)
      }

      let next = pending.splice(nextIndex, 1)[0]
      if (!sameCoordinate(end, next[0])) next = next.reverse()
      ring.push(...next.slice(1))
    }
    rings.push(ring)
  }
  return rings
}

function ringsForBoundary(relation, municipality) {
  const outerSegments = []
  const innerSegments = []
  const label = `Boundary ${municipality}`

  for (const member of relation.members ?? []) {
    if (member.role !== 'outer' && member.role !== 'inner') continue
    if (!Array.isArray(member.geometry)) {
      throw new Error(`${label}: member ${member.ref ?? ''} is missing out-geom geometry.`)
    }
    const segment = member.geometry.map((point) => geometryPoint(point, label))
    if (member.role === 'outer') outerSegments.push(segment)
    else innerSegments.push(segment)
  }

  if (outerSegments.length === 0) throw new Error(`${label}: no outer geometry was found.`)
  return {
    outer: stitchRings(outerSegments, label),
    inner: innerSegments.length ? stitchRings(innerSegments, label) : [],
  }
}

function loadMunicipalityBoundaries(elements) {
  const relationsByName = new Map()
  const requiredNames = new Set(MUNICIPALITIES.map(({ name }) => normalizeName(name)))

  for (const element of elements) {
    const tags = elementTags(element)
    if (
      element.type !== 'relation' ||
      tagText(tags, 'boundary') !== 'administrative' ||
      tagText(tags, 'admin_level') !== '8'
    ) {
      continue
    }
    const name = firstTag(tags, ['name', 'name:pt'])
    const key = normalizeName(name)
    if (!requiredNames.has(key)) continue
    const relationKey = elementKey(element)
    if (!relationKey) throw new Error(`Municipal boundary "${name}" has an invalid relation ID.`)
    const existing = relationsByName.get(key)
    if (existing && elementKey(existing) !== relationKey) {
      throw new Error(`Multiple admin_level=8 boundary relations match "${name}".`)
    }
    relationsByName.set(key, element)
  }

  const boundaries = new Map()
  for (const municipality of MUNICIPALITIES) {
    const key = normalizeName(municipality.name)
    const relation = relationsByName.get(key)
    if (!relation) throw new Error(`No admin_level=8 boundary relation found for ${municipality.name}.`)
    boundaries.set(municipality.name, ringsForBoundary(relation, municipality.name))
  }
  return boundaries
}

function pointOnSegment(point, first, second) {
  const cross =
    (point[1] - first[1]) * (second[0] - first[0]) -
    (point[0] - first[0]) * (second[1] - first[1])
  if (Math.abs(cross) > 1e-10) return false
  return (
    point[0] >= Math.min(first[0], second[0]) - 1e-9 &&
    point[0] <= Math.max(first[0], second[0]) + 1e-9 &&
    point[1] >= Math.min(first[1], second[1]) - 1e-9 &&
    point[1] <= Math.max(first[1], second[1]) + 1e-9
  )
}

function pointInRing(point, ring) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const first = ring[j]
    const second = ring[i]
    if (pointOnSegment(point, first, second)) return true

    const crossesLatitude = (first[1] > point[1]) !== (second[1] > point[1])
    if (
      crossesLatitude &&
      point[0] <
        ((second[0] - first[0]) * (point[1] - first[1])) /
          (second[1] - first[1]) +
          first[0]
    ) {
      inside = !inside
    }
  }
  return inside
}

function pointInBoundary(coordinates, boundary) {
  const point = [coordinates.lon, coordinates.lat]
  return (
    boundary.outer.some((ring) => pointInRing(point, ring)) &&
    !boundary.inner.some((ring) => pointInRing(point, ring))
  )
}

function municipalityForPoint(coordinates, boundaries) {
  for (const municipality of MUNICIPALITIES) {
    if (pointInBoundary(coordinates, boundaries.get(municipality.name))) {
      return municipality.name
    }
  }
  return OUTSIDE_AREA
}

function refTokens(value) {
  return String(value ?? '')
    .split(/[;,]/)
    .map((part) => part.trim())
    .filter(Boolean)
}

function loadBusRouteRelations(elements) {
  const relations = new Map()
  const routeRefValues = new Set()

  for (const element of elements) {
    const tags = elementTags(element)
    if (tagText(tags, 'route').toLowerCase() !== 'bus') continue
    if (element.type !== 'relation') {
      throw new Error(`route=bus element ${element.id ?? ''} is not typed as a relation.`)
    }
    const id = elementKey(element)
    if (!id) throw new Error(`route=bus relation has an invalid OSM ID: ${JSON.stringify(element.id)}.`)
    if (!Array.isArray(element.members)) {
      throw new Error(`route=bus relation ${id} is missing its members array.`)
    }

    const relation = relations.get(id) ?? { id, memberKeys: new Set(), refValues: new Set() }
    for (const ref of refTokens(tagText(tags, 'ref'))) {
      relation.refValues.add(ref)
      routeRefValues.add(ref)
    }

    for (const member of element.members) {
      if (!isRecord(member) || !STOP_ROLES.has(String(member.role ?? '').toLowerCase())) continue
      const memberKey = typedOsmKey(member.type, member.ref)
      if (!memberKey) {
        throw new Error(`route=bus relation ${id} has an untyped or invalid stop/platform member.`)
      }
      relation.memberKeys.add(memberKey)
    }
    relations.set(id, relation)
  }

  return { relations, routeRefValues }
}

function classifyOperator(value) {
  const normalized = normalizeName(value)
  if (!normalized) return null
  if (
    /(^|[^a-z0-9])pmv([^a-z0-9]|$)/i.test(String(value)) ||
    normalized.includes('prefeituramunicipaldevitoria') ||
    normalized.includes('prefeituradevitoria')
  ) {
    return 'pmv'
  }
  if (normalized.includes('ceturb')) return 'ceturb'
  return 'other'
}

function hasShelter(tags) {
  const value = tagText(tags, 'shelter').toLowerCase()
  return Boolean(value) && !['no', 'none', 'false', '0'].includes(value)
}

function hasDirection(tags) {
  return DIRECTION_TAGS.some((key) => Boolean(tagText(tags, key)))
}

function buildRegionStats(name) {
  return {
    name,
    stops: [],
    duplicatesRemoved: 0,
    routeRelationIds: new Set(),
  }
}

function metricsForRegion(region) {
  const operatorCounts = { pmv: 0, ceturb: 0, other: 0 }
  let namedStops = 0
  let refStops = 0
  let shelterStops = 0
  let directedStops = 0
  let linkedStops = 0

  for (const stop of region.stops) {
    const tags = stop.tags
    if (firstTag(tags, ['name', 'name:pt'])) namedStops++
    if (tagText(tags, 'ref')) refStops++
    if (hasShelter(tags)) shelterStops++
    if (hasDirection(tags)) directedStops++
    if (stop.routeIds.size > 0) linkedStops++
    const operator = classifyOperator(tagText(tags, 'operator'))
    if (operator) operatorCounts[operator]++
  }

  const count = region.stops.length
  return {
    municipality: region.name,
    stops: count,
    duplicatesRemoved: region.duplicatesRemoved,
    namedStops,
    refStops,
    operatorPMV: operatorCounts.pmv,
    operatorCeturb: operatorCounts.ceturb,
    operatorOther: operatorCounts.other,
    shelterStops,
    directedStops,
    routeRelations: region.routeRelationIds.size,
    linkedStops,
    linkedPercentage: count === 0 ? null : Math.round((linkedStops / count) * 1000) / 10,
  }
}

function analyzeRefs(stops, routeRefValues) {
  const frequencies = new Map()
  const stopRefs = new Map()
  let pointsWithRef = 0
  let pointsMatchingRouteRef = 0

  for (const stop of stops) {
    const refs = [...new Set(refTokens(tagText(stop.tags, 'ref')))]
    if (refs.length === 0) continue
    pointsWithRef++
    stopRefs.set(stop.id, refs)
    for (const ref of refs) frequencies.set(ref, (frequencies.get(ref) ?? 0) + 1)
    if (refs.some((ref) => routeRefValues.has(ref))) pointsMatchingRouteRef++
  }

  const repeated = [...frequencies.entries()]
    .filter(([, count]) => count > 1)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  const repeatedPointCount = repeated.reduce((sum, [, count]) => sum + count, 0)
  let interpretation = 'Não há pontos com tag ref para classificar.'
  if (pointsWithRef > 0) {
    if (pointsMatchingRouteRef > 0 && repeated.length > 0) {
      interpretation =
        'Há indício de que pelo menos parte dos refs identifica linhas: valores repetidos também aparecem em relações route=bus. Isso não prova o significado de todos os refs.'
    } else if (repeated.length > 0) {
      interpretation =
        'Há refs repetidos em vários pontos, o que pode indicar linhas; sem correspondência com ref de relações route=bus, o significado permanece inconclusivo.'
    } else if (pointsMatchingRouteRef > 0) {
      interpretation =
        'Alguns refs de pontos coincidem com refs de route=bus, mas os valores não se repetem em vários pontos; a classificação permanece inconclusiva.'
    } else {
      interpretation =
        'Os refs são predominantemente únicos e não coincidem com ref de route=bus; parecem mais compatíveis com identificadores de ponto, sem prova conclusiva.'
    }
  }

  return {
    pointsWithRef,
    distinctValues: frequencies.size,
    repeatedValues: repeated.length,
    repeatedPointCount,
    pointsMatchingRouteRef,
    topRepeated: repeated.slice(0, 10).map(([ref, count]) => ({ ref, count })),
    interpretation,
  }
}

function compactPayload(stops) {
  return stops.map((stop) => {
    const tags = stop.tags
    return [
      stop.id,
      Math.round(stop.coordinates.lat * 100_000) / 100_000,
      Math.round(stop.coordinates.lon * 100_000) / 100_000,
      stop.municipality,
      firstTag(tags, ['name', 'name:pt']) || null,
      tagText(tags, 'ref') || null,
      classifyOperator(tagText(tags, 'operator')),
      hasShelter(tags),
      firstTag(tags, DIRECTION_TAGS) || null,
      [...stop.routeRefs].sort(),
      firstTag(tags, ['addr:street', 'addr:place', 'addr:suburb']) || null,
    ]
  })
}

function totalMetrics(regions, routeRelationCount) {
  const rows = regions.map(metricsForRegion)
  const numericFields = [
    'stops',
    'duplicatesRemoved',
    'namedStops',
    'refStops',
    'operatorPMV',
    'operatorCeturb',
    'operatorOther',
    'shelterStops',
    'directedStops',
    'linkedStops',
  ]
  const total = { municipality: 'Total', routeRelations: routeRelationCount }
  for (const field of numericFields) {
    total[field] = rows.reduce((sum, row) => sum + row[field], 0)
  }
  total.linkedPercentage =
    total.stops === 0 ? null : Math.round((total.linkedStops / total.stops) * 1000) / 10
  return [...rows, total]
}

export function processOverpassData({ pointElements, routeElements, boundaryElements }) {
  const boundaries = loadMunicipalityBoundaries(boundaryElements)
  const candidates = collectStopCandidates(pointElements)
  const { stops, proximityDuplicates } = deduplicateStops(candidates)
  const { relations, routeRefValues } = loadBusRouteRelations(routeElements)

  const regionMap = new Map(
    [...MUNICIPALITIES.map(({ name }) => name), OUTSIDE_AREA].map((name) => [
      name,
      buildRegionStats(name),
    ]),
  )

  for (const stop of stops) {
    stop.municipality = municipalityForPoint(stop.coordinates, boundaries)
    const region = regionMap.get(stop.municipality)
    region.stops.push(stop)
    region.duplicatesRemoved += stop.duplicatesRemoved
  }

  const relationIdsByMember = new Map()
  for (const relation of relations.values()) {
    for (const memberKey of relation.memberKeys) {
      const relationIds = relationIdsByMember.get(memberKey) ?? []
      relationIds.push(relation.id)
      relationIdsByMember.set(memberKey, relationIds)
    }
  }

  for (const stop of stops) {
    for (const sourceId of stop.sourceIds) {
      for (const relationId of relationIdsByMember.get(sourceId) ?? []) {
        const relation = relations.get(relationId)
        stop.routeIds.add(relationId)
        for (const ref of relation.refValues) stop.routeRefs.add(ref)
        regionMap.get(stop.municipality).routeRelationIds.add(relationId)
      }
    }
  }

  const regions = [...regionMap.values()]
  const rows = totalMetrics(regions, relations.size)
  const refs = analyzeRefs(stops, routeRefValues)
  const payload = compactPayload(stops)
  const payloadBytes = Buffer.byteLength(JSON.stringify(payload), 'utf8')
  const gzipBytes = gzipSync(Buffer.from(JSON.stringify(payload), 'utf8')).byteLength

  return {
    rows,
    refs,
    totalStops: stops.length,
    totalRouteRelations: relations.size,
    stopsAgainstTranscolPercent:
      Math.round((stops.length / TRANSCOL_REFERENCE_STOP_COUNT) * 1000) / 10,
    proximityDuplicates,
    compactPayloadBytes: payloadBytes,
    compactPayloadGzipBytes: gzipBytes,
    compactPayload: payload,
  }
}

function readOverpassFile(inputDir, filename) {
  const filepath = resolve(inputDir, filename)
  if (!existsSync(filepath)) throw new Error(`Missing input file: ${filepath}`)
  try {
    return elementsFrom(JSON.parse(readFileSync(filepath, 'utf8')), filepath)
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new Error(`${filepath}: invalid JSON (${error.message}).`)
    }
    throw error
  }
}

export function measureCoverage(inputDir = DEFAULT_INPUT_DIR) {
  return processOverpassData({
    pointElements: readOverpassFile(inputDir, INPUT_FILES.points),
    routeElements: readOverpassFile(inputDir, INPUT_FILES.routes),
    boundaryElements: readOverpassFile(inputDir, INPUT_FILES.boundaries),
  })
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`
  return `${(bytes / 1024).toFixed(1)} KB`
}

export function formatCoverageReport(result) {
  const lines = [
    '| Município | Pontos | Duplicatas removidas | Com nome | Com ref | Operator PMV | Operator Ceturb | Operator outros | Com shelter | Com direção/destino | Relações route=bus | Pontos vinculados | Vínculo |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  ]

  for (const row of result.rows) {
    const percentage = row.linkedPercentage === null ? '—' : `${row.linkedPercentage}%`
    lines.push(
      `| ${row.municipality} | ${row.stops} | ${row.duplicatesRemoved} | ${row.namedStops} | ${row.refStops} | ${row.operatorPMV} | ${row.operatorCeturb} | ${row.operatorOther} | ${row.shelterStops} | ${row.directedStops} | ${row.routeRelations} | ${row.linkedStops} | ${percentage} |`,
    )
  }

  const comparison = `${result.totalStops} / ${TRANSCOL_REFERENCE_STOP_COUNT} pontos = ${result.stopsAgainstTranscolPercent}% do valor de referência do Transcol.`
  const refSummary =
    `Refs: ${result.refs.pointsWithRef} pontos com ref, ${result.refs.distinctValues} valores distintos, ` +
    `${result.refs.repeatedValues} valores repetidos, ${result.refs.pointsMatchingRouteRef} pontos cujo ref coincide com ref de route=bus.`
  const repeatedValues =
    result.refs.topRepeated.length === 0
      ? 'Nenhum ref repetido.'
      : `Refs repetidos mais comuns: ${result.refs.topRepeated.map(({ ref, count }) => `${ref} (${count})`).join(', ')}.`
  const dataSize =
    `Payload estático compacto estimado: ${formatBytes(result.compactPayloadBytes)} JSON; ` +
    `${formatBytes(result.compactPayloadGzipBytes)} gzip.`
  const notes =
    'Relações por município contam route=bus com ao menos um membro stop/platform ligado a um ponto local; uma linha intermunicipal pode aparecer em mais de um município. Total de relações conta IDs únicos no arquivo de linhas.'

  return [
    ...lines,
    '',
    comparison,
    refSummary,
    repeatedValues,
    result.refs.interpretation,
    dataSize,
    notes,
  ].join('\n')
}

function printUsage() {
  console.log(
    'Usage: node scripts/measure-osm-bus-coverage.mjs [input-directory]\n' +
      `Default input directory: ${DEFAULT_INPUT_DIR}\n` +
      `Expected raw Overpass files: ${Object.values(INPUT_FILES).join(', ')}\n` +
      'points: elements with node lat/lon or way center and OSM tags. ' +
      'lines: route=bus relations with typed members { type, ref, role }. ' +
      'boundaries: admin_level=8 relations with outer/inner member geometry from out geom.',
  )
}

function runCli() {
  const args = process.argv.slice(2)
  if (args.includes('--help') || args.includes('-h')) {
    printUsage()
    return
  }
  const inputDir = resolve(args[0] ?? DEFAULT_INPUT_DIR)
  const result = measureCoverage(inputDir)
  console.log(formatCoverageReport(result))
  console.log(
    `\nDuplicatas por proximidade bus_stop/platform (≤${DEDUPLICATION_DISTANCE_METERS} m): ${result.proximityDuplicates}.`,
  )
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    runCli()
  } catch (error) {
    console.error(`Coverage measurement failed: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  }
}
