import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'

const SCRIPT_PATH = fileURLToPath(
  new URL('../scripts/measure-osm-bus-coverage.mjs', import.meta.url),
)
const GENERATOR_PATH = fileURLToPath(new URL('../scripts/generate-bus-stops.mjs', import.meta.url))

let inputDir = ''

function cityBoundary(name: string, id: number, centerLon: number) {
  const ring = [
    { lat: -20.4, lon: centerLon - 0.1 },
    { lat: -20.4, lon: centerLon + 0.1 },
    { lat: -20.2, lon: centerLon + 0.1 },
    { lat: -20.2, lon: centerLon - 0.1 },
    { lat: -20.4, lon: centerLon - 0.1 },
  ]

  return {
    type: 'relation',
    id,
    tags: { name, boundary: 'administrative', admin_level: '8' },
    members: ring.slice(0, -1).map((point, index) => ({
      type: 'way',
      ref: id * 10 + index,
      role: 'outer',
      geometry: [point, ring[index + 1]],
    })),
  }
}

const pointElements = [
  {
    type: 'node',
    id: 1000,
    lat: -20.3,
    lon: -40.3,
    tags: {
      highway: 'bus_stop',
      name: 'Ponto 1000',
      ref: '500',
      operator: 'PMV',
      'addr:street': 'Avenida Central',
    },
  },
  {
    type: 'way',
    id: 2000,
    center: { lat: -20.30005, lon: -40.30005 },
    tags: {
      public_transport: 'platform',
      bus: 'yes',
      name: 'Plataforma Central',
      ref: '500',
      operator: 'Ceturb-ES',
      shelter: 'yes',
      destination: 'Terminal Centro',
      'addr:street': 'Avenida Central',
    },
  },
  {
    type: 'node',
    id: 3000,
    lat: -20.31,
    lon: -40.31,
    tags: { highway: 'bus_stop', name: 'Ponto sem vínculo', operator: 'PMV' },
  },
  {
    type: 'node',
    id: 4000,
    lat: -21,
    lon: -41,
    tags: { highway: 'bus_stop', operator: 'GVBus' },
  },
]

const routeElements = [
  {
    type: 'relation',
    id: 9000,
    tags: { type: 'route', route: 'bus', ref: '500' },
    members: [
      { type: 'way', ref: 2000, role: 'platform' },
      { type: 'node', ref: 9999, role: 'stop' },
      { type: 'node', ref: 3000, role: 'forward' },
    ],
  },
  {
    type: 'relation',
    id: 9001,
    tags: { type: 'route', route: 'bus', ref: '500' },
    members: [{ type: 'node', ref: 2000, role: 'platform' }],
  },
]

const municipalityNames = [
  'Cariacica',
  'Fundão',
  'Guarapari',
  'Serra',
  'Viana',
  'Vila Velha',
  'Vitória',
]
const boundaryElements = municipalityNames.map((name, index) =>
  cityBoundary(name, 7000 + index, -40.3 + index * 0.3),
)

function writeInputFiles(points: unknown[] = pointElements, routes: unknown[] = routeElements) {
  inputDir = mkdtempSync(join(tmpdir(), 'osm-bus-coverage-'))
  writeFileSync(
    join(inputDir, 'pontos-grande-vitoria.json'),
    JSON.stringify({ elements: points }),
    'utf8',
  )
  writeFileSync(
    join(inputDir, 'linhas-grande-vitoria.json'),
    JSON.stringify({ elements: routes }),
    'utf8',
  )
  writeFileSync(
    join(inputDir, 'limites-municipios.json'),
    JSON.stringify({ elements: boundaryElements }),
    'utf8',
  )
}

afterEach(() => {
  if (inputDir) rmSync(inputDir, { recursive: true, force: true })
  inputDir = ''
})

describe('raw Overpass bus coverage measurement', () => {
  it('generates compact point records with attribution from raw Overpass files', () => {
    writeInputFiles()
    const outputFile = join(inputDir, 'generated', 'bus-stops.json')
    const versionFile = join(inputDir, 'generated', 'dataset-version.ts')
    execFileSync(process.execPath, [GENERATOR_PATH, inputDir, outputFile, versionFile], {
      encoding: 'utf8',
    })
    const asset = JSON.parse(readFileSync(outputFile, 'utf8'))

    expect(asset.stops).toHaveLength(3)
    expect(asset.stops[0]).toHaveLength(11)
    expect(asset.stops[0][10]).toBe('Avenida Central')
    expect(asset.stops[0][0]).toMatch(/^(node|way)\//)
    expect(asset.attribution).toBe('© OpenStreetMap contributors')
    expect(asset.license).toBe('ODbL-1.0')
  })

  it('deduplicates nearby stop/platform elements and counts typed route links and out-of-area points', () => {
    writeInputFiles()
    const output = execFileSync(process.execPath, [SCRIPT_PATH, inputDir], {
      encoding: 'utf8',
    })

    expect(output).toContain(
      '| Cariacica | 2 | 1 | 2 | 1 | 1 | 1 | 0 | 1 | 1 | 1 | 1 | 50% |',
    )
    expect(output).toContain('| Fora de área | 1 | 0 | 0 | 0 | 0 | 0 | 1 | 0 | 0 | 0 | 0 | 0% |')
    expect(output).toContain('| Total | 3 | 1 | 2 | 1 | 1 | 1 | 1 | 1 | 1 | 2 | 1 | 33.3% |')
    expect(output).toContain('3 / 5500 pontos = 0.1%')
    expect(output).toContain('pontos cujo ref coincide com ref de route=bus')
    expect(output).toContain('Payload estático compacto estimado:')
  })

  it('requires typed node/way/relation IDs for stop and platform members', () => {
    writeInputFiles(pointElements, [
      {
        type: 'relation',
        id: 9002,
        tags: { route: 'bus' },
        members: [{ ref: 2000, role: 'platform' }],
      },
    ])
    const result = spawnSync(process.execPath, [SCRIPT_PATH, inputDir], {
      encoding: 'utf8',
    })

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('untyped or invalid stop/platform member')
  })

  it('fails when an administrative boundary cannot be assembled from out-geom ways', () => {
    writeInputFiles(pointElements, routeElements)
    writeFileSync(
      join(inputDir, 'limites-municipios.json'),
      JSON.stringify({
        elements: [
          {
            ...boundaryElements[0],
            members: [
              {
                type: 'way',
                ref: 1,
                role: 'outer',
                geometry: [{ lat: -20.4, lon: -40.4 }, { lat: -20.4, lon: -40.2 }],
              },
            ],
          },
        ],
      }),
      'utf8',
    )
    const result = spawnSync(process.execPath, [SCRIPT_PATH, inputDir], {
      encoding: 'utf8',
    })

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('could not join out-geom boundary ways')
  })
})
