import { useLayoutEffect, useMemo, useRef } from 'react'
import { addDays, today as todayStr, weekStart, parseDate } from '../data/stats'
import type { DayInfo } from '../lib/panel'

const WEEKS = 26 // ~6 meses
const CELL = 11
const STEP = 14
const TOP = 16
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']

export const heatRange = (today = todayStr()) => ({ from: addDays(weekStart(today), -(WEEKS - 1) * 7), to: today })

/** Heatmap em SVG próprio: colunas = semanas (seg→dom), linhas = dias. Rola para o dia de hoje. */
export default function Heatmap({ days, selected, onSelect }: { days: Map<string, DayInfo>; selected: string | null; onSelect: (d: string) => void }) {
  const today = todayStr()
  const { from } = heatRange(today)
  const viewport = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const element = viewport.current
    if (element) element.scrollLeft = element.scrollWidth - element.clientWidth
  }, [])

  const { cells, months } = useMemo(() => {
    const cells: { date: string; x: number; y: number; level: number; label: string }[] = []
    const months: { x: number; label: string }[] = []
    let lastMonth = -1
    for (let w = 0; w < WEEKS; w++) {
      const monday = addDays(from, w * 7)
      const m = parseDate(monday).getMonth()
      if (m !== lastMonth) { months.push({ x: w * STEP, label: MONTHS[m] }); lastMonth = m }
      for (let d = 0; d < 7; d++) {
        const date = addDays(monday, d)
        if (date > today) continue
        const info = days.get(date)
        cells.push({
          date, x: w * STEP, y: TOP + d * STEP, level: info?.level ?? 0,
          label: `${date}: ${info ? `pontuação ${info.score}` : 'sem registros'}`,
        })
      }
    }
    return { cells, months }
  }, [days, from, today])

  const width = WEEKS * STEP + 20
  const height = TOP + 7 * STEP
  return (
    <div>
      <div className="heatmap">
        <svg className="heat-days" viewBox={`0 0 24 ${height}`} preserveAspectRatio="none" aria-hidden="true">
          {['seg', 'qua', 'sex'].map((label, i) => (
            <text key={label} className="svg-lbl" x={0} y={TOP + i * 2 * STEP + 9}>{label}</text>
          ))}
        </svg>
        <div ref={viewport} className="heat-scroll" role="region" aria-label="Mapa de atividade por dia" tabIndex={0}>
          <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="group" aria-label="Atividade dos últimos seis meses. Use as setas para escolher o dia.">
            {months.map((m, i) => <text key={i} className="svg-lbl" x={m.x} y={10}>{m.label}</text>)}
            {cells.map((c) => (
              <rect key={c.date} className={`cell l${c.level} ${selected === c.date ? 'sel' : ''} ${c.date === today ? 'today' : ''}`} x={c.x} y={c.y} width={CELL} height={CELL} rx={3}
                role="button"
                tabIndex={c.date === (selected ?? today) ? 0 : -1}
                data-heat-date={c.date}
                aria-pressed={c.date === selected}
                aria-label={c.label}
                onClick={() => onSelect(c.date)}
                onKeyDown={(event) => {
                  let date: string
                  switch (event.key) {
                    case 'Enter': case ' ': date = c.date; break
                    case 'ArrowLeft': date = addDays(c.date, -7); break
                    case 'ArrowRight': date = addDays(c.date, 7); break
                    case 'ArrowUp': date = addDays(c.date, -1); break
                    case 'ArrowDown': date = addDays(c.date, 1); break
                    case 'Home': date = from; break
                    case 'End': date = today; break
                    default: return
                  }
                  event.preventDefault()
                  if (date < from || date > today) return
                  onSelect(date)
                  viewport.current?.querySelector<SVGRectElement>('[data-heat-date="' + date + '"]')?.focus()
                }}>
                <title>{c.label}</title>
              </rect>
            ))}
          </svg>
        </div>
      </div>
      <div className="legend" style={{ marginTop: 6 }}>
        menos <i className="l0" /><i className="l1" /><i className="l2" /><i className="l3" /><i className="l4" /> mais
      </div>
    </div>
  )
}
