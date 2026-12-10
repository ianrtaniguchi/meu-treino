import type { BusStop } from './types'
import type { CeturbLine } from '../types/ceturb'

export interface GvTerminalHub {
  id: string
  name: string
  shortName: string
  municipality: string
  lat: number
  lon: number
  radiusMeters: number
  kind: 'terminal' | 'rodoviaria' | 'aquaviario'
  lineTokens: string[]
  searchAliases: string[]
}

const EARTH_RADIUS_METERS = 6_371_008.8

export function haversineDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const rLat1 = toRad(lat1)
  const rLat2 = toRad(lat2)
  const dLat = rLat2 - rLat1
  const dLon = toRad(lon2 - lon1)
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rLat1) * Math.cos(rLat2) * Math.sin(dLon / 2) ** 2
  return EARTH_RADIUS_METERS * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

/**
 * Normaliza nomes de logradouros e terminais da Grande Vitória para cruzamento
 * confiável entre OSM (`Avenida Vitória`), Ceturb (`AV. VITÓRIA`) e Geocontrol.
 */
export function normalizeViaName(raw: string | null | undefined): string {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\bAV\.?\b/g, 'AVENIDA')
    .replace(/\bR\.?\b/g, 'RUA')
    .replace(/\bROD\.?\b/g, 'RODOVIA')
    .replace(/\bEST\.?\b/g, 'ESTACAO')
    .replace(/\bPR\.?\b|\bPC\.?\b/g, 'PRACA')
    .replace(/\bCEL\.?\b/g, 'CORONEL')
    .replace(/\bDR\.?\b/g, 'DOUTOR')
    .replace(/\bPROF\.?\b|\bPROFA\.?\b/g, 'PROFESSOR')
    .replace(/\bGOV\.?\b/g, 'GOVERNADOR')
    .replace(/\bMAL\.?\b/g, 'MARECHAL')
    .replace(/\bPRES\.?\b/g, 'PRESIDENTE')
    .replace(/\bDES\.?\b/g, 'DESEMBARGADOR')
    .replace(/\bENG\.?\b/g, 'ENGENHEIRO')
    .replace(/\bSEN\.?\b/g, 'SENADOR')
    .replace(/\bN\.?\s*SRA\.?\b/g, 'NOSSA SENHORA')
    .replace(/\bSTA\.?\b/g, 'SANTA')
    .replace(/\bSTO\.?\b/g, 'SANTO')
    .replace(/\bT\.?\s*(?=[A-Z])/g, 'TERMINAL ')
    .replace(/[^A-Z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export const GV_TERMINAL_HUBS: GvTerminalHub[] = [
  {
    id: 't-laranjeiras',
    name: 'Terminal Laranjeiras',
    shortName: 'T. Laranjeiras',
    municipality: 'Serra',
    lat: -20.19345,
    lon: -40.25553,
    radiusMeters: 260,
    kind: 'terminal',
    lineTokens: ['TERMINAL LARANJEIRAS'],
    searchAliases: ['t laranjeiras', 'terminal laranjeiras', 'laranjeiras'],
  },
  {
    id: 't-carapina',
    name: 'Terminal Carapina',
    shortName: 'T. Carapina',
    municipality: 'Serra',
    lat: -20.23062,
    lon: -40.2703,
    radiusMeters: 250,
    kind: 'terminal',
    lineTokens: ['TERMINAL CARAPINA'],
    searchAliases: ['t carapina', 'terminal carapina', 'carapina'],
  },
  {
    id: 't-jacaraipe',
    name: 'Terminal Jacaraípe',
    shortName: 'T. Jacaraípe',
    municipality: 'Serra',
    lat: -20.15924,
    lon: -40.1959,
    radiusMeters: 230,
    kind: 'terminal',
    lineTokens: ['TERMINAL JACARAIPE'],
    searchAliases: ['t jacaraipe', 'terminal jacaraipe', 'jacaraipe'],
  },
  {
    id: 't-vila-velha',
    name: 'Terminal Vila Velha',
    shortName: 'T. Vila Velha',
    municipality: 'Vila Velha',
    lat: -20.34243,
    lon: -40.29448,
    radiusMeters: 240,
    kind: 'terminal',
    lineTokens: ['TERMINAL VILA VELHA'],
    searchAliases: ['t vila velha', 'terminal vila velha', 'vila velha'],
  },
  {
    id: 't-ibes',
    name: 'Terminal Ibes',
    shortName: 'T. Ibes',
    municipality: 'Vila Velha',
    lat: -20.34632,
    lon: -40.31548,
    radiusMeters: 240,
    kind: 'terminal',
    lineTokens: ['TERMINAL IBES'],
    searchAliases: ['t ibes', 'terminal ibes', 'ibes'],
  },
  {
    id: 't-itaparica',
    name: 'Terminal Itaparica',
    shortName: 'T. Itaparica',
    municipality: 'Vila Velha',
    lat: -20.3911,
    lon: -40.32106,
    radiusMeters: 260,
    kind: 'terminal',
    lineTokens: ['TERMINAL ITAPARICA'],
    searchAliases: ['t itaparica', 'terminal itaparica', 'itaparica'],
  },
  {
    id: 't-sao-torquato',
    name: 'Terminal São Torquato',
    shortName: 'T. São Torquato',
    municipality: 'Vila Velha',
    lat: -20.33384,
    lon: -40.35877,
    radiusMeters: 250,
    kind: 'terminal',
    lineTokens: ['TERMINAL SAO TORQUATO', 'TERMINAL S TORQUATO'],
    searchAliases: ['t sao torquato', 'terminal sao torquato', 'sao torquato'],
  },
  {
    id: 't-jardim-america',
    name: 'Terminal Jardim América',
    shortName: 'T. Jardim América',
    municipality: 'Cariacica',
    lat: -20.33427,
    lon: -40.37069,
    radiusMeters: 230,
    kind: 'terminal',
    lineTokens: ['TERMINAL JARDIM AMERICA', 'TERMINAL J AMERICA'],
    searchAliases: ['t jardim america', 'terminal jardim america', 'jardim america'],
  },
  {
    id: 't-itaciba',
    name: 'Terminal Itacibá',
    shortName: 'T. Itacibá',
    municipality: 'Cariacica',
    lat: -20.31867,
    lon: -40.39085,
    radiusMeters: 250,
    kind: 'terminal',
    lineTokens: ['TERMINAL ITACIBA'],
    searchAliases: ['t itaciba', 'terminal itaciba', 'itaciba'],
  },
  {
    id: 't-campo-grande',
    name: 'Terminal Campo Grande',
    shortName: 'T. Campo Grande',
    municipality: 'Cariacica',
    lat: -20.35225,
    lon: -40.3963,
    radiusMeters: 250,
    kind: 'terminal',
    lineTokens: ['TERMINAL CAMPO GRANDE'],
    searchAliases: ['t campo grande', 'terminal campo grande', 'campo grande'],
  },
  {
    id: 'rodoviaria-vitoria',
    name: 'Rodoviária de Vitória / Est. Aquaviário',
    shortName: 'Rodoviária',
    municipality: 'Vitória',
    lat: -20.32164,
    lon: -40.35175,
    radiusMeters: 240,
    kind: 'rodoviaria',
    lineTokens: ['RODOVIARIA'],
    searchAliases: [
      'rodoviaria',
      'rodoviaria de vitoria',
      'estacao rodoviaria',
      'aquaviario rodoviaria',
      'ilha do principe',
    ],
  },
  {
    id: 'aq-praca-do-papa',
    name: 'Estação Aquaviário Praça do Papa',
    shortName: 'Est. Praça do Papa',
    municipality: 'Vitória',
    lat: -20.31569,
    lon: -40.29647,
    radiusMeters: 200,
    kind: 'aquaviario',
    lineTokens: ['PRACA DO PAPA'],
    searchAliases: ['praca do papa', 'aquaviario praca do papa', 'enseada do sua'],
  },
  {
    id: 'aq-prainha',
    name: 'Estação Aquaviário Prainha',
    shortName: 'Est. Prainha',
    municipality: 'Vila Velha',
    lat: -20.33199,
    lon: -40.29171,
    radiusMeters: 200,
    kind: 'aquaviario',
    lineTokens: ['PRAINHA'],
    searchAliases: ['prainha', 'aquaviario prainha'],
  },
  {
    id: 'aq-porto-de-santana',
    name: 'Estação Aquaviário Porto de Santana',
    shortName: 'Est. Porto de Santana',
    municipality: 'Cariacica',
    lat: -20.31716,
    lon: -40.36886,
    radiusMeters: 220,
    kind: 'aquaviario',
    lineTokens: ['PORTO DE SANTANA'],
    searchAliases: ['porto de santana', 'aquaviario porto de santana'],
  },
]

export function findTerminalHubForCoordinates(
  lat: number,
  lon: number,
): GvTerminalHub | undefined {
  let best: GvTerminalHub | undefined
  let bestDist = Number.POSITIVE_INFINITY
  for (const hub of GV_TERMINAL_HUBS) {
    const dist = haversineDistanceMeters(lat, lon, hub.lat, hub.lon)
    if (dist <= hub.radiusMeters && dist < bestDist) {
      best = hub
      bestDist = dist
    }
  }
  return best
}

export function findTerminalHubForStop(stop: Pick<BusStop, 'lat' | 'lon' | 'name' | 'street'>): GvTerminalHub | undefined {
  const byCoords = findTerminalHubForCoordinates(stop.lat, stop.lon)
  if (byCoords) return byCoords
  const normName = normalizeViaName(`${stop.name ?? ''} ${stop.street ?? ''}`)
  if (!normName) return undefined
  return GV_TERMINAL_HUBS.find((hub) =>
    hub.lineTokens.some((token) => normName.includes(token)),
  )
}

export function getCeturbLinesForTerminalHub(
  hub: GvTerminalHub,
  lines: CeturbLine[],
): CeturbLine[] {
  return lines.filter((line) => {
    const norm = normalizeViaName(line.name)
    if (hub.kind === 'aquaviario') {
      if (line.category !== 'aquaviario') return false
    }
    return hub.lineTokens.some((token) => norm.includes(token))
  })
}

export function isPlatformRef(ref: string | null | undefined): boolean {
  const clean = (ref ?? '').trim()
  return /^\d{1,2}[A-Z]?$/i.test(clean)
}
