import { useState } from 'react'
import { calculateRoute, getActiveDayTabForDate } from '../../services/ceturbService'
import type {
  CeturbDayTab,
  CeturbLine,
  FarePaymentMethod,
  RouteCalculationResult,
} from '../../types/ceturb'

interface RouteCalculatorViewProps {
  lines: CeturbLine[]
  onOpenLine: (line: CeturbLine) => void
  initialDestination?: string
}

const QUICK_PLACES = [
  'Ifes Campus Vitória',
  'UFES Goiabeiras',
  'T. Laranjeiras',
  'T. Vila Velha',
  'T. Carapina',
  'T. Itaparica',
  'T. Campo Grande',
  'Praça do Papa',
]

function formatBRL(val: number): string {
  return val.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

export default function RouteCalculatorView({
  lines,
  onOpenLine,
  initialDestination = '',
}: RouteCalculatorViewProps) {
  const [origin, setOrigin] = useState<string>('')
  const [destination, setDestination] = useState<string>(initialDestination)
  const [dayType, setDayType] = useState<CeturbDayTab>(() => getActiveDayTabForDate(new Date()))
  const [paymentMethod, setPaymentMethod] = useState<FarePaymentMethod>('cartao-gv')
  const [result, setResult] = useState<RouteCalculationResult | null>(null)
  const [loading, setLoading] = useState<boolean>(false)
  const [error, setError] = useState<string | null>(null)

  const runCalculation = async (
    nextOrigin = origin,
    nextDest = destination,
    nextDay = dayType,
    nextPay = paymentMethod,
  ) => {
    if (!nextOrigin.trim() || !nextDest.trim()) return
    setError(null)
    setLoading(true)
    try {
      const res = await calculateRoute(nextOrigin, nextDest, {
        availableLines: lines,
        dayType: nextDay,
        paymentMethod: nextPay,
      })
      setResult(res)
    } catch (err) {
      setError((err as Error)?.message || 'Informe origem e destino.')
    } finally {
      setLoading(false)
    }
  }

  const handleCalculate = async (e?: React.FormEvent) => {
    if (e) e.preventDefault()
    if (!origin.trim() || !destination.trim()) {
      setError('Informe origem e destino para calcular rota e tarifa.')
      return
    }
    await runCalculation()
  }

  const handleSwap = () => {
    const nextOrigin = destination
    const nextDest = origin
    setOrigin(nextOrigin)
    setDestination(nextDest)
    if (nextOrigin.trim() && nextDest.trim()) {
      void runCalculation(nextOrigin, nextDest)
    } else {
      setResult(null)
    }
  }

  const applyQuickPlace = (place: string) => {
    if (!origin.trim()) {
      setOrigin(place)
    } else {
      setDestination(place)
    }
  }

  const routeOptions = result?.routeOptions ?? []

  return (
    <div className="stack">
      <div className="card bus-glass-card stack">
        <div className="row between">
          <div>
            <b>Calculadora de Rota e Tarifa</b>
            <div className="muted small">Compare trajetos com integração física e temporal Cartão GV</div>
          </div>
          <span className="tag-pr">Cartão GV</span>
        </div>

        <form className="stack" onSubmit={handleCalculate}>
          <label className="field">
            Origem
            <input
              type="text"
              placeholder="Ex.: T. Laranjeiras, Av. Vitória, Vila Velha..."
              value={origin}
              onChange={(e) => setOrigin(e.target.value)}
            />
          </label>

          <label className="field">
            Destino
            <input
              type="text"
              placeholder="Ex.: Ifes Vitória, UFES, T. Itaparica..."
              value={destination}
              onChange={(e) => setDestination(e.target.value)}
            />
          </label>

          <div className="chips">
            {QUICK_PLACES.map((place) => (
              <button
                key={place}
                type="button"
                className="small"
                onClick={() => applyQuickPlace(place)}
              >
                + {place}
              </button>
            ))}
          </div>

          <div className="row between" style={{ gap: 8 }}>
            <div className="chips" role="group" aria-label="Tipo de dia da viagem">
              <button
                type="button"
                className={`small ${dayType !== 'domingo' ? 'on' : ''}`}
                onClick={() => {
                  const nextDay: CeturbDayTab = 'uteis'
                  setDayType(nextDay)
                  if (result) void runCalculation(origin, destination, nextDay, paymentMethod)
                }}
              >
                Seg–Sáb
              </button>
              <button
                type="button"
                className={`small ${dayType === 'domingo' ? 'on' : ''}`}
                onClick={() => {
                  const nextDay: CeturbDayTab = 'domingo'
                  setDayType(nextDay)
                  if (result) void runCalculation(origin, destination, nextDay, paymentMethod)
                }}
              >
                Domingo
              </button>
            </div>
            <div className="chips" role="group" aria-label="Forma de pagamento">
              <button
                type="button"
                className={`small ${paymentMethod === 'cartao-gv' ? 'on' : ''}`}
                onClick={() => {
                  setPaymentMethod('cartao-gv')
                  if (result) void runCalculation(origin, destination, dayType, 'cartao-gv')
                }}
              >
                Cartão GV
              </button>
              <button
                type="button"
                className={`small ${paymentMethod === 'estudante' ? 'on' : ''}`}
                onClick={() => {
                  setPaymentMethod('estudante')
                  if (result) void runCalculation(origin, destination, dayType, 'estudante')
                }}
              >
                Estudante
              </button>
              <button
                type="button"
                className={`small ${paymentMethod === 'cartao-nfc-qr' ? 'on' : ''}`}
                onClick={() => {
                  setPaymentMethod('cartao-nfc-qr')
                  if (result) void runCalculation(origin, destination, dayType, 'cartao-nfc-qr')
                }}
              >
                NFC/QR
              </button>
            </div>
          </div>

          {error && <div className="red small">{error}</div>}

          <div className="row" style={{ gap: 8 }}>
            <button
              type="button"
              className="small"
              onClick={handleSwap}
              disabled={!origin && !destination}
              title="Inverter origem e destino"
            >
              ⇅ inverter
            </button>
            <button
              type="submit"
              className="primary grow"
              disabled={loading || !origin.trim() || !destination.trim()}
            >
              {loading ? 'Calculando trajetos...' : 'Comparar Trajetos e Tarifa'}
            </button>
          </div>
        </form>
      </div>

      {result && (
        <div className="stack">
          <div className="card stack">
            <div className="row between">
              <b>
                {result.origin} → {result.destination}
              </b>
              <span className="chip">janela Cartão GV: {result.estimatedIntegrationMinutes} min</span>
            </div>
            <div className="muted small">{result.engineMessage}</div>

            {routeOptions.length > 0 ? (
              routeOptions.map((opt) => (
                <div key={opt.id} className="bus-route-option">
                  <div className="row between" style={{ gap: 8 }}>
                    <div className="row" style={{ gap: 6 }}>
                      <span className="tag-pr">
                        {opt.type === 'direto'
                          ? 'Direto'
                          : opt.type === 'terminal'
                            ? `Via ${opt.transferHub ?? 'Terminal'}`
                            : opt.type === 'aquaviario'
                              ? 'Aquaviário + Transcol'
                              : 'Temporal 90m'}
                      </span>
                      <span className="muted small">~{opt.estimatedMinutes} min</span>
                    </div>
                    <b className="green" style={{ fontSize: 16 }}>
                      {formatBRL(opt.fareBreakdown.finalFare)}
                    </b>
                  </div>

                  <div style={{ fontWeight: 600, fontSize: 13.5, marginTop: 6 }}>{opt.title}</div>
                  <div className="muted small" style={{ marginTop: 2 }}>{opt.summary}</div>

                  <div className="bus-fare-breakdown" style={{ marginTop: 8 }}>
                    <div className="bus-fare-row">
                      <span className="muted small">Tarifa base</span>
                      <span>{formatBRL(opt.fareBreakdown.baseFare)}</span>
                    </div>
                    <div className="bus-fare-row">
                      <span className="muted small">Desconto integração</span>
                      <span className="green">
                        {opt.fareBreakdown.integrationDiscount > 0
                          ? `- ${formatBRL(opt.fareBreakdown.integrationDiscount)}`
                          : formatBRL(0)}
                      </span>
                    </div>
                    <div className="bus-fare-row total">
                      <b>Total exato</b>
                      <b className="green">{formatBRL(opt.fareBreakdown.finalFare)}</b>
                    </div>
                    <div className="muted small">{opt.fareBreakdown.explanation}</div>
                  </div>

                  <div className="chips" style={{ marginTop: 8 }}>
                    {opt.lines.map((line) => (
                      <button
                        key={line.id}
                        type="button"
                        className="small"
                        onClick={() => onOpenLine(line)}
                      >
                        <span className="bus-badge">{line.code}</span>
                        <span>ver horários →</span>
                      </button>
                    ))}
                  </div>
                </div>
              ))
            ) : result.suggestedDirectLines.length === 0 ? (
              <div className="muted small">
                Nenhuma linha direta localizada pelo nome informado. Consulte a aba Linhas ou explore os
                terminais no Mapa.
              </div>
            ) : (
              result.suggestedDirectLines.map((sug) => (
                <button
                  type="button"
                  key={sug.line.id}
                  className="item tap plain-action"
                  onClick={() => onOpenLine(sug.line)}
                >
                  <span className="bus-badge">{sug.line.code}</span>
                  <span className="grow">
                    <span style={{ display: 'block', fontWeight: 600, fontSize: 13 }}>{sug.line.name}</span>
                    <span className="muted small" style={{ display: 'block' }}>{sug.matchReason}</span>
                  </span>
                  <span className="green small">ver horários →</span>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  )
}
