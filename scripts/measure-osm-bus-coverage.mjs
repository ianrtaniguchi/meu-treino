#!/usr/bin/env node

import { existsSync, readFileSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const MUNICIPALITIES = [
  { file: 'cariacica.geojson', name: 'Cariacica' },
  { file: 'fundao.geojson', name: 'Fundão' },
  { file: 'guarapari.geojson', name: 'Guarapari' },
  { file: 'serra.geojson', name: 'Serra' },
  { file: 'viana.geojson', name: 'Viana' },
  { file: 'vila-velha.geojson', name: 'Vila Velha' },
  { file: 'vitoria.geojson', name: 'Vitória' },
]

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

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const PROJECT_DIR = resolve(SCRIPT_DIR, '..')
export const DEFAULT_INPUT_DIR = resolve(PROJECT_DIR, 'data', 'osm-coverage')

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function featureProperties(feature, index, filename) {
  if (!isRecord(feature) || feature.type !== 'Feature' || !isRecord(feature.properties)) {
    throw new Error(`${filename}: feature ${index + 1} is not a GeoJSON Feature with properties.`)
  }
  return feature.properties
}

function featureTags(properties) {
  return isRecord(properties.tags) ? { ...properties, ...properties.tags } : properties
}

function parseOsmReference(value, assumedType) {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {
    return { type: assumedType, id: String(value) }
  }
  if (typeof value !== 'string') return null

  const text = value.trim()
  const typed = text.match(/^(node|way|relation)\/(\d+)$/i)
  if (typed && Number(typed[2]) > 0) {
    return { type: typed[1].toLowerCase(), id: typed[2] }
  }
  if (/^[1-9]\d*$/.test(text)) return { type: assumedType, id: text }
  return null
}

function featureReference(feature, properties, assumedType) {
  const candidates = [properties['@id'], properties.osm_id, properties.osmId, properties.id, feature.id]
  for (const candidate of candidates) {
    const ref = parseOsmReference(candidate, assumedType)
    if (ref) return ref
  }
  return null
}

function nodeReferencesFromMembers(members, relationId, filename) {
  if (!Array.isArray(members)) {
    throw new Error(
      `${filename}: route=bus relation ${relationId} has no members array; export relation member node IDs to measure stop-line links.`,
    )
  }

  const nodeIds = new Set()
  for (const member of members) {
    if (typeof member === 'string') {
      const ref = parseOsmReference(member, '')
      if (ref?.type === 'node') nodeIds.add(ref.id)
      else if (!ref || !['way', 'relation'].includes(ref.type)) {
        throw new Error(`${filename}: relation ${relationId} contains an untyped member ID.`)
      }
      continue
    }
    if (!isRecord(member)) {
      throw new Error(`${filename}: relation ${relationId} contains an invalid member.`)
    }

    const memberRef = member['@id'] ?? member.ref ?? member.id
    const parsedRef = parseOsmReference(memberRef, String(member.type ?? '').toLowerCase())
    if (!parsedRef || !['node', 'way', 'relation'].includes(parsedRef.type)) {
      throw new Error(`${filename}: relation ${relationId} contains an unrecognized member ID.`)
    }
    if (parsedRef?.type === 'node') {
      nodeIds.add(parsedRef.id)
    }
  }
  return nodeIds
}

function hasTagValue(tags, key) {
  const value = tags[key]
  return (typeof value === 'string' || typeof value === 'number') && String(value).trim() !== ''
}

export function analyzeMunicipalityGeoJson(geoJson, municipality, filename = `${municipality}.geojson`) {
  if (!isRecord(geoJson) || geoJson.type !== 'FeatureCollection' || !Array.isArray(geoJson.features)) {
    throw new Error(`${filename}: expected a GeoJSON FeatureCollection.`)
  }

  const stops = new Map()
  const routeRelations = new Map()

  geoJson.features.forEach((feature, index) => {
    const properties = featureProperties(feature, index, filename)
    const tags = featureTags(properties)

    if (feature.geometry?.type === 'Point' && tags.highway === 'bus_stop') {
      const ref = featureReference(feature, properties, 'node')
      if (!ref || ref.type !== 'node') {
        throw new Error(`${filename}: bus_stop feature ${index + 1} is missing a node ID.`)
      }

      const previous = stops.get(ref.id) ?? { named: false, directed: false }
      stops.set(ref.id, {
        named: previous.named || hasTagValue(tags, 'name') || hasTagValue(tags, 'name:pt'),
        directed: previous.directed || DIRECTION_TAGS.some((key) => hasTagValue(tags, key)),
      })
    }

    if (tags.route === 'bus') {
      const members = feature.members ?? properties.members
      const ref = featureReference(feature, properties, 'relation')
      const hasRelationIdentity =
        properties['@type'] === 'relation' ||
        properties.osm_type === 'relation' ||
        properties.osmType === 'relation' ||
        ref?.type === 'relation' ||
        Array.isArray(members)
      if (!hasRelationIdentity || !ref || ref.type !== 'relation') {
        throw new Error(`${filename}: route=bus feature ${index + 1} must identify an OSM relation.`)
      }
      const relationNodeIds = nodeReferencesFromMembers(members, ref.id, filename)
      const previous = routeRelations.get(ref.id) ?? new Set()
      for (const nodeId of relationNodeIds) previous.add(nodeId)
      routeRelations.set(ref.id, previous)
    }
  })

  const linkedStopIds = new Set()
  let routeRelationsServingStops = 0
  for (const nodeIds of routeRelations.values()) {
    let servesMunicipalityStop = false
    for (const nodeId of nodeIds) {
      if (stops.has(nodeId)) {
        linkedStopIds.add(nodeId)
        servesMunicipalityStop = true
      }
    }
    if (servesMunicipalityStop) routeRelationsServingStops++
  }

  const stopCount = stops.size
  return {
    municipality,
    filename: basename(filename),
    busStops: stopCount,
    namedStops: [...stops.values()].filter((stop) => stop.named).length,
    directedStops: [...stops.values()].filter((stop) => stop.directed).length,
    busRouteRelations: routeRelations.size,
    routeRelationsServingStops,
    stopsInBusRouteRelations: linkedStopIds.size,
    linkedStopPercentage:
      stopCount === 0 ? null : Math.round((linkedStopIds.size / stopCount) * 1000) / 10,
  }
}

export function formatCoverageReport(rows) {
  const lines = [
    '| Município | Pontos `highway=bus_stop` | Com nome | Com direção/destino | Relações `route=bus` | Relações com ponto local | Pontos em ≥1 relação | Cobertura de relação |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  ]
  for (const row of rows) {
    const percentage = row.linkedStopPercentage === null ? '—' : `${row.linkedStopPercentage}%`
    lines.push(
      `| ${row.municipality} | ${row.busStops} | ${row.namedStops} | ${row.directedStops} | ${row.busRouteRelations} | ${row.routeRelationsServingStops} | ${row.stopsInBusRouteRelations} | ${percentage} |`,
    )
  }
  return lines.join('\n')
}

export function measureCoverage(inputDir = DEFAULT_INPUT_DIR) {
  return MUNICIPALITIES.map(({ file, name }) => {
    const filepath = resolve(inputDir, file)
    if (!existsSync(filepath)) {
      throw new Error(
        `Missing ${filepath}. Add one GeoJSON FeatureCollection per municipality under ${inputDir}.`,
      )
    }
    let geoJson
    try {
      geoJson = JSON.parse(readFileSync(filepath, 'utf8'))
    } catch (error) {
      throw new Error(`${filepath}: invalid JSON (${error instanceof Error ? error.message : String(error)}).`)
    }
    return analyzeMunicipalityGeoJson(geoJson, name, filepath)
  })
}

function printUsage() {
  console.log(
    'Usage: node scripts/measure-osm-bus-coverage.mjs [input-directory]\n' +
      `Default input directory: ${DEFAULT_INPUT_DIR}\n` +
      'Expected files: ' +
      MUNICIPALITIES.map(({ file }) => file).join(', ') +
      '\nEach file must be a GeoJSON FeatureCollection. Stop features need Point geometry, an OSM node ID, and highway=bus_stop. Route features need an OSM relation ID, route=bus, and members with typed node IDs (for example { type: "node", ref: 123 }). Tags may be flattened or nested under properties.tags.',
  )
}

function runCli() {
  const args = process.argv.slice(2)
  if (args.includes('--help') || args.includes('-h')) {
    printUsage()
    return
  }
  const inputDir = resolve(args[0] ?? DEFAULT_INPUT_DIR)
  console.log(formatCoverageReport(measureCoverage(inputDir)))
  console.log(
    '\nDirection/destination tags counted: ' +
      DIRECTION_TAGS.join(', ') +
      '. A linked stop is a distinct bus_stop node ID listed in at least one route=bus relation.',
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
