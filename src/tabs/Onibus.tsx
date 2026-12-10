import { useEffect, useState } from 'react'
import { PromptTitle } from '../components/TerminalChrome'
import IntegrationsFaresView from '../components/onibus/IntegrationsFaresView'
import LinesSchedulesView from '../components/onibus/LinesSchedulesView'
import RouteCalculatorView from '../components/onibus/RouteCalculatorView'
import {
  FALLBACK_CETURB_LINES_RAW,
  fetchLines,
  getFavoriteLineIds,
  getRecentLineIds,
  mapRawLineToCeturbLine,
  syncBulkSchedules,
  toggleFavoriteLineId,
} from '../services/ceturbService'
import type { CeturbLine } from '../types/ceturb'

type OnibusSubTab = 'mapa' | 'linhas' | 'rota' | 'tarifas'

export default function Onibus() {
  const [subTab, setSubTab] = useState<OnibusSubTab>('mapa')
  const [lines, setLines] = useState<CeturbLine[]>(() =>
    FALLBACK_CETURB_LINES_RAW.map(mapRawLineToCeturbLine),
  )
  const [loading, setLoading] = useState<boolean>(true)
  const [error, setError] = useState<string | null>(null)
  const [favoriteIds, setFavoriteIds] = useState<string[]>(() => getFavoriteLineIds())
  const [selectedLine, setSelectedLine] = useState<CeturbLine | null>(null)
  const [lineSearchPrefill, setLineSearchPrefill] = useState<string>('')
  const [routeDestPrefill, setRouteDestPrefill] = useState<string>('')

  const loadLines = async (forceRefresh = false) => {
    setLoading(true)
    setError(null)
    try {
      const list = await fetchLines({ forceRefresh })
      setLines(list)
    } catch (e) {
      setError((e as Error)?.message || 'Modo offline: exibindo linhas salvas no dispositivo.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadLines(false)
    if (typeof navigator === 'undefined' || navigator.onLine) {
      const priorityLines = [
        ...getFavoriteLineIds(),
        ...getRecentLineIds(),
        '0401',
        '0402',
        '0403',
      ].slice(0, 10)
      void syncBulkSchedules(priorityLines).catch(() => null)
    }
  }, [])

  const handleToggleFavorite = (lineId: string) => {
    const updated = toggleFavoriteLineId(lineId)
    setFavoriteIds(updated)
  }

  const handleOpenLine = (line: CeturbLine) => {
    setSelectedLine(line)
    setSubTab('linhas')
  }

  return (
    <div className="bus-page-root">
      <PromptTitle
        path="~/onibus"
        rightSlot={
          <span className="sync-pill">
            {lines.length} linhas · {favoriteIds.length} fav
          </span>
        }
      />

      {/* Seletor segmentado único em Liquid Glass */}
      <div className="bus-nav-seg" role="tablist" aria-label="Seções de Transporte Público">
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'mapa'}
          className={subTab === 'mapa' ? 'on' : ''}
          onClick={() => {
            setSelectedLine(null)
            setSubTab('mapa')
          }}
        >
          Mapa
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'linhas'}
          className={subTab === 'linhas' ? 'on' : ''}
          onClick={() => setSubTab('linhas')}
        >
          Linhas
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'rota'}
          className={subTab === 'rota' ? 'on' : ''}
          onClick={() => setSubTab('rota')}
        >
          Rotas
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'tarifas'}
          className={subTab === 'tarifas' ? 'on' : ''}
          onClick={() => setSubTab('tarifas')}
        >
          Tarifas
        </button>
      </div>

      {(subTab === 'mapa' || subTab === 'linhas') && (
        <LinesSchedulesView
          lines={lines}
          loading={loading}
          error={error}
          favoriteIds={favoriteIds}
          onToggleFavorite={handleToggleFavorite}
          onRefreshLines={() => void loadLines(true)}
          selectedLine={selectedLine}
          onSelectLine={(line) => {
            setSelectedLine(line)
            if (line) setSubTab('linhas')
          }}
          mode={subTab}
          initialLineQuery={lineSearchPrefill}
          onOpenRoutePlanner={(dest) => {
            setRouteDestPrefill(dest ?? '')
            setSubTab('rota')
          }}
          onSwitchMode={(nextMode, prefill) => {
            if (prefill !== undefined) setLineSearchPrefill(prefill)
            setSelectedLine(null)
            setSubTab(nextMode)
          }}
        />
      )}

      {subTab === 'rota' && (
        <RouteCalculatorView
          lines={lines}
          onOpenLine={handleOpenLine}
          initialDestination={routeDestPrefill}
        />
      )}

      {subTab === 'tarifas' && <IntegrationsFaresView />}
    </div>
  )
}
