import { useEffect, useMemo, useState } from 'react'
import {
  calculateIntegratedFare,
  FALLBACK_FARES,
  FALLBACK_TEMPORAL_INTEGRATIONS,
  fetchFares,
  fetchTemporalIntegration,
  getActiveDayTabForDate,
} from '../../services/ceturbService'
import type {
  CeturbDayTab,
  CeturbFareBundle,
  CeturbModalCategory,
  FarePaymentMethod,
  IntegracaoTemporalPITGrid,
} from '../../types/ceturb'

function formatBRL(val: number): string {
  return val.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

export default function IntegrationsFaresView() {
  const [integrations, setIntegrations] = useState<IntegracaoTemporalPITGrid[]>(
    FALLBACK_TEMPORAL_INTEGRATIONS,
  )
  const [fares, setFares] = useState<CeturbFareBundle>(FALLBACK_FARES)
  const [search, setSearch] = useState<string>('')
  const [sitripSearch, setSitripSearch] = useState<string>('')
  const [loading, setLoading] = useState<boolean>(false)

  // Simulador rápido de integração (Terminal vs Temporal vs Aquaviário)
  const [simDay, setSimDay] = useState<CeturbDayTab>(() => getActiveDayTabForDate(new Date()))
  const [simPay, setSimPay] = useState<FarePaymentMethod>('cartao-gv')
  const [simMode, setSimMode] = useState<'terminal' | 'temporal' | 'aquaviario' | 'municipal-transcol'>('terminal')
  const [simLegsCount, setSimLegsCount] = useState<2 | 3>(2)

  useEffect(() => {
    let active = true
    setLoading(true)
    Promise.all([fetchTemporalIntegration(), fetchFares()])
      .then(([intData, fareData]) => {
        if (!active) return
        setIntegrations(intData)
        setFares(fareData)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  const simBreakdown = useMemo(() => {
    const legTemplate = (idx: number): { category: CeturbModalCategory; viaTerminal?: boolean; minutesSinceFirstBoarding?: number } => {
      if (simMode === 'terminal') {
        return { category: idx === 0 ? 'alimentadora' : 'transcol', viaTerminal: idx > 0 }
      }
      if (simMode === 'aquaviario') {
        return { category: idx === 1 ? 'aquaviario' : 'transcol', viaTerminal: false, minutesSinceFirstBoarding: idx * 30 }
      }
      if (simMode === 'municipal-transcol') {
        return { category: idx === 0 ? 'municipal' : 'transcol', viaTerminal: false, minutesSinceFirstBoarding: idx * 25 }
      }
      return { category: 'transcol', viaTerminal: false, minutesSinceFirstBoarding: idx * 35 }
    }
    const legs = Array.from({ length: simLegsCount }, (_, idx) => legTemplate(idx))
    return calculateIntegratedFare(legs, { dayType: simDay, paymentMethod: simPay })
  }, [simDay, simPay, simMode, simLegsCount])

  const filteredIntegrations = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return integrations
    return integrations.filter((item) => {
      const hay = [
        item.linha_origem,
        item.linha_origem_completo,
        item.linha_destino,
        item.linha_destino_completo,
        item.local,
        item.tp_origem,
        item.tp_destino,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      return hay.includes(q)
    })
  }, [integrations, search])

  const filteredSitripSections = useMemo(() => {
    const sections = fares.sitripSections ?? []
    const q = sitripSearch.trim().toLowerCase()
    if (!q) return sections.slice(0, 40)
    return sections
      .filter((s) =>
        [s.lineCode, s.origin, s.destination, s.serviceType, s.company]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(q),
      )
      .slice(0, 60)
  }, [fares.sitripSections, sitripSearch])

  const visibleIntegrations = useMemo(
    () => (search.trim() ? filteredIntegrations.slice(0, 120) : filteredIntegrations.slice(0, 50)),
    [filteredIntegrations, search],
  )

  return (
    <div className="stack">
      {/* Quadro Tarifário Atualizado 2026 */}
      <div className="card bus-glass-card stack">
        <div className="row between">
          <div>
            <b>Quadro Tarifário · Ceturb-ES / Cartão GV</b>
            <div className="muted small">Valores vigentes (jan/2026) · Serviço Seletivo extinto</div>
          </div>
          <span className="chip">{fares.updatedAt}</span>
        </div>

        <div className="grid2 bus-fare-grid">
          {fares.modals.map((m) => (
            <div
              key={m.id}
              className="bus-fare-tile"
            >
              <div className="row between" style={{ marginBottom: 4 }}>
                <span className="chip">{m.category}</span>
                {m.integrationWindowMinutes > 0 && (
                  <span className="tag-pr">{m.integrationWindowMinutes} min</span>
                )}
              </div>
              <div className="bus-fare-title">{m.modal}</div>
              <div className="big green bus-fare-price">
                {m.price === 0 ? 'Grátis' : formatBRL(m.price)}
              </div>
              <div className="muted small" style={{ marginTop: 4 }}>
                {m.studentPrice !== null ? (
                  <>Estudante: <b>{formatBRL(m.studentPrice)}</b></>
                ) : (
                  <span>{m.studentNote || 'Cartão Escolar indisponível aos domingos'}</span>
                )}
              </div>
              <div className="muted small" style={{ marginTop: 6, lineHeight: 1.4 }}>
                {m.notes}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Simulador de Integração sem cobrança dupla */}
      <div className="card bus-glass-card stack">
        <div className="row between">
          <b>Simulador de Integração (Sem Cobrança Dupla)</b>
          <span className="tag-pr">
            {simBreakdown.integrationApplied
              ? `Economia ${formatBRL(simBreakdown.integrationDiscount)}`
              : 'Tarifa direta'}
          </span>
        </div>

        <div className="bus-seg-row" role="group" aria-label="Cenário de integração">
          {(
            [
              ['terminal', 'Via Terminal'],
              ['temporal', 'Temporal 90m'],
              ['aquaviario', 'Aquaviário'],
              ['municipal-transcol', 'Municipal + Transcol'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`small ${simMode === key ? 'on' : ''}`}
              onClick={() => setSimMode(key)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="row between" style={{ gap: 8 }}>
          <div className="chips">
            <button
              type="button"
              className={`small ${simDay === 'uteis' ? 'on' : ''}`}
              onClick={() => setSimDay('uteis')}
            >
              Seg–Sáb
            </button>
            <button
              type="button"
              className={`small ${simDay === 'domingo' ? 'on' : ''}`}
              onClick={() => setSimDay('domingo')}
            >
              Domingo
            </button>
          </div>
          <div className="chips">
            <button
              type="button"
              className={`small ${simPay === 'cartao-gv' ? 'on' : ''}`}
              onClick={() => setSimPay('cartao-gv')}
            >
              Cartão GV
            </button>
            <button
              type="button"
              className={`small ${simPay === 'estudante' ? 'on' : ''}`}
              onClick={() => setSimPay('estudante')}
            >
              Estudante
            </button>
            <button
              type="button"
              className={`small ${simPay === 'cartao-nfc-qr' ? 'on' : ''}`}
              onClick={() => setSimPay('cartao-nfc-qr')}
            >
              NFC/QR
            </button>
          </div>
        </div>

        <div className="row" style={{ gap: 8 }}>
          <span className="muted small">Embarques na viagem:</span>
          <button
            type="button"
            className={`small ${simLegsCount === 2 ? 'on' : ''}`}
            onClick={() => setSimLegsCount(2)}
          >
            2 trechos (1 integração)
          </button>
          <button
            type="button"
            className={`small ${simLegsCount === 3 ? 'on' : ''}`}
            onClick={() => setSimLegsCount(3)}
          >
            3 trechos (2 integrações)
          </button>
        </div>

        <div className="bus-fare-breakdown">
          <div className="bus-fare-row">
            <span className="muted small">Tarifa base ({simLegsCount} embarques sem integração)</span>
            <span>{formatBRL(simBreakdown.baseFare)}</span>
          </div>
          <div className="bus-fare-row">
            <span className="muted small">Desconto / isenção de integração</span>
            <span className="green">
              {simBreakdown.integrationDiscount > 0
                ? `- ${formatBRL(simBreakdown.integrationDiscount)}`
                : formatBRL(0)}
            </span>
          </div>
          <div className="bus-fare-row total">
            <b>Total final</b>
            <b className="big green" style={{ fontSize: 22 }}>{formatBRL(simBreakdown.finalFare)}</b>
          </div>
          <div className="muted small" style={{ marginTop: 4 }}>
            {simBreakdown.explanation}
          </div>
        </div>
      </div>

      {/* Regras do Cartão GV & Integração */}
      <div className="card stack">
        <b>Regras Oficiais Ceturb-ES & Cartão GV</b>
        {fares.rulesSummary.map((rule, idx) => (
          <div key={idx} className="small muted" style={{ lineHeight: 1.48 }}>
            • {rule}
          </div>
        ))}
      </div>

      {/* Seções Tarifárias Intermunicipais SITRIP (quando disponíveis via api.partidas) */}
      {fares.sitripSections && fares.sitripSections.length > 0 && (
        <div className="card stack">
          <div className="row between">
            <b>Seções Tarifárias SITRIP ({fares.sitripSections.length})</b>
            <span className="chip">Intermunicipal ES</span>
          </div>
          <input
            type="search"
            placeholder="Buscar cidade de origem ou destino no SITRIP (ex.: Vitória, Guarapari)..."
            value={sitripSearch}
            onChange={(e) => setSitripSearch(e.target.value)}
            aria-label="Filtrar seções tarifárias do SITRIP"
          />
          {filteredSitripSections.length === 0 ? (
            <div className="muted small">
              Nenhuma seção SITRIP encontrada para "{sitripSearch}".
            </div>
          ) : (
            filteredSitripSections.map((sec, idx) => (
              <div
                key={`${sec.lineCode}-${sec.origin}-${sec.destination}-${idx}`}
                className="item"
              >
                <span className="bus-badge">{sec.lineCode}</span>
                <span className="grow">
                  <span style={{ display: 'block', fontWeight: 600, fontSize: 13 }}>
                    {sec.origin} → {sec.destination}
                  </span>
                  <span className="muted small" style={{ display: 'block' }}>
                    {sec.serviceType}
                    {sec.company ? ` · ${sec.company}` : ''}
                  </span>
                </span>
                <b className="green">{formatBRL(sec.price)}</b>
              </div>
            ))
          )}
        </div>
      )}

      {/* Matriz e Pontos de Conexão da Integração Temporal */}
      <div className="card stack">
        <div className="row between">
          <b>Conexões & Corredores PIT ({filteredIntegrations.length})</b>
          {loading && <span className="muted small">sincronizando...</span>}
        </div>

        <input
          type="search"
          placeholder="Filtrar por linha (ex.: 500, 503, 010B, 401) ou ponto (ex.: Ifes, UFES, Reta da Penha)..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="Filtrar conexões de integração temporal"
        />

        {visibleIntegrations.length === 0 ? (
          <div className="muted small">
            Nenhuma conexão encontrada para "{search}". Nos 10 terminais urbanos a integração física
            também é gratuita entre todas as linhas.
          </div>
        ) : (
          <>
            {visibleIntegrations.map((item) => (
              <div key={item.codigo} className="item" style={{ alignItems: 'flex-start' }}>
                <div className="stack grow" style={{ gap: 4 }}>
                  <div className="row between">
                    <div className="row" style={{ gap: 6 }}>
                      <span className="bus-badge">{item.linha_origem}</span>
                      <span className="muted small">⇄</span>
                      <span className="bus-badge">{item.linha_destino}</span>
                    </div>
                    <span className="tag-pr">
                      janela: {item.tempo || `${item.tempo_para_integracao ?? '01:30'}h`}
                    </span>
                  </div>
                  <div className="small" style={{ fontWeight: 600 }}>
                    {item.linha_origem_completo}
                  </div>
                  <div className="small muted">↳ conecta com: {item.linha_destino_completo}</div>
                  {item.local && (
                    <div className="small">
                      <span className="green">Ponto de conexão:</span> {item.local}
                    </div>
                  )}
                </div>
              </div>
            ))}
            {filteredIntegrations.length > visibleIntegrations.length && (
              <div className="muted small">
                Exibindo {visibleIntegrations.length} de {filteredIntegrations.length} conexões
                oficiais Ceturb-ES / Dados Abertos ES. Use a busca acima para filtrar sua linha ou
                avenida.
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
