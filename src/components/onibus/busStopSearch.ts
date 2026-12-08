import { findTerminalHubForStop } from '../../data/gvTerminals'
import type { BusStop, BusStopFavorite } from '../../data/types'

export function normalizeBusStopSearchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
}

export function searchBusStops(
  stops: BusStop[],
  query: string,
  favorites: BusStopFavorite[] = [],
  cachedAddresses: ReadonlyMap<string, string> = new Map(),
  limit = 50,
): BusStop[] {
  const needle = normalizeBusStopSearchText(query)
  if (!needle) return []
  const favoriteByStopId = new Map(favorites.map((favorite) => [favorite.stopId, favorite]))

  return stops
    .map((stop, index) => {
      const favorite = favoriteByStopId.get(stop.id)
      const hub = findTerminalHubForStop(stop)
      const fields = [
        stop.name || '',
        stop.ref || '',
        stop.ref ? `Ponto #${stop.ref}` : '',
        stop.street || '',
        stop.municipality,
        favorite?.nickname || '',
        cachedAddresses.get(stop.id) || '',
        hub?.name || '',
        hub?.shortName || '',
      ].map(normalizeBusStopSearchText)
      const matchingField = fields.find((field) => field.includes(needle))
      if (!matchingField) return null

      const exactReference =
        normalizeBusStopSearchText(stop.ref || '') === needle ||
        normalizeBusStopSearchText(favorite?.nickname || '') === needle ||
        normalizeBusStopSearchText(hub?.shortName || '') === needle
      const rank = exactReference ? 0 : matchingField.startsWith(needle) ? 1 : 2
      return { stop, rank, index, favorite: Boolean(favorite) }
    })
    .filter((result): result is NonNullable<typeof result> => result !== null)
    .sort((first, second) =>
      first.rank - second.rank ||
      Number(second.favorite) - Number(first.favorite) ||
      first.index - second.index,
    )
    .slice(0, Math.max(0, limit))
    .map(({ stop }) => stop)
}
