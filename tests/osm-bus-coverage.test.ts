import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'

const SCRIPT_PATH = fileURLToPath(
  new URL('../scripts/measure-osm-bus-coverage.mjs', import.meta.url),
)
const MUNICIPALITY_FILES = [
  'cariacica.geojson',
  'fundao.geojson',
  'guarapari.geojson',
  'serra.geojson',
  'viana.geojson',
  'vila-velha.geojson',
  'vitoria.geojson',
]

let inputDir = ''

function writeMunicipalityFiles(vitoriaGeoJson: unknown) {
  inputDir = mkdtempSync(join(tmpdir(), 'osm-bus-coverage-'))
  for (const file of MUNICIPALITY_FILES) {
    const data =
      file === 'vitoria.geojson'
        ? vitoriaGeoJson
        : { type: 'FeatureCollection', features: [] }
    writeFileSync(join(inputDir, file), JSON.stringify(data), 'utf8')
  }
}

afterEach(() => {
  if (inputDir) rmSync(inputDir, { recursive: true, force: true })
  inputDir = ''
})

const sampleMunicipality = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      id: 'node/101',
      geometry: { type: 'Point', coordinates: [-40.3, -20.3] },
      properties: {
        '@id': 'node/101',
        highway: 'bus_stop',
        name: 'Praça Central',
        destination: 'Terminal Norte',
      },
    },
    {
      type: 'Feature',
      id: 'node/102',
      geometry: { type: 'Point', coordinates: [-40.31, -20.31] },
      properties: {
        '@id': 'node/102',
        tags: { highway: 'bus_stop', 'name:pt': 'Hospital' },
      },
    },
    {
      type: 'Feature',
      id: 'node/103',
      geometry: { type: 'Point', coordinates: [-40.32, -20.32] },
      properties: { '@id': 'node/103', highway: 'bus_stop' },
    },
    {
      type: 'Feature',
      id: 'relation/501',
      geometry: { type: 'LineString', coordinates: [] },
      properties: {
        '@id': 'relation/501',
        route: 'bus',
        members: [
          { type: 'node', ref: 101, role: 'platform' },
          { type: 'node', ref: 102, role: 'stop' },
          { type: 'way', ref: 900, role: '' },
        ],
      },
    },
    {
      type: 'Feature',
      id: 'relation/502',
      geometry: { type: 'LineString', coordinates: [] },
      properties: {
        '@id': 'relation/502',
        route: 'bus',
        members: [{ type: 'node', ref: 101, role: 'platform' }],
      },
    },
  ],
}

describe('OSM bus coverage measurement', () => {
  it('counts unique stops, names, direction tags, route relations, and linked stops', () => {
    writeMunicipalityFiles(sampleMunicipality)
    const output = execFileSync(process.execPath, [SCRIPT_PATH, inputDir], {
      encoding: 'utf8',
    })

    expect(output).toContain('| Vitória | 3 | 2 | 1 | 2 | 2 | 2 | 66.7% |')
  })

  it('fails explicitly when a bus route relation has no member list', () => {
    writeMunicipalityFiles({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          id: 'relation/700',
          geometry: { type: 'LineString', coordinates: [] },
          properties: { '@id': 'relation/700', route: 'bus' },
        },
      ],
    })
    const result = spawnSync(process.execPath, [SCRIPT_PATH, inputDir], {
      encoding: 'utf8',
    })

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('has no members array')
  })

  it('refuses ambiguous relation member IDs instead of undercounting linked stops', () => {
    writeMunicipalityFiles({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          id: 'relation/701',
          geometry: { type: 'LineString', coordinates: [] },
          properties: {
            '@id': 'relation/701',
            route: 'bus',
            members: [{ ref: 101 }],
          },
        },
      ],
    })
    const result = spawnSync(process.execPath, [SCRIPT_PATH, inputDir], {
      encoding: 'utf8',
    })

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('unrecognized member ID')
  })
})
