import { useLiveQuery } from 'dexie-react-hooks'
import { useMemo, useState } from 'react'
import Chart from '../components/Chart'
import { PromptTitle } from '../components/TerminalChrome'
import { Field, IconButton, useUi } from '../components/ui'
import { db } from '../data/db'
import { fmtNum, fmtShort, movingAverage, num, today } from '../data/stats'
import type { BodyEntry } from '../data/types'

const MEASURES: [string, string][] = [
  ['peito', 'Peito'], ['cintura', 'Cintura'], ['quadril', 'Quadril'], ['braco', 'Braço'],
  ['antebraco', 'Antebraço'], ['coxa', 'Coxa'], ['panturrilha', 'Panturrilha'], ['ombros', 'Ombros'],
]

export default function Corpo() {
  const { confirm, toast } = useUi()
  const entries = useLiveQuery(() => db.body.orderBy('date').toArray(), [], [] as BodyEntry[])
  const [date, setDate] = useState(today())
  const [weight, setWeight] = useState('')
  const [m, setM] = useState<Record<string, string>>({})
  const [metric, setMetric] = useState('peso')

  const existing = entries.find((e) => e.date === date)

  const save = async () => {
    const measures: Record<string, number> = { ...(existing?.measures ?? {}) }
    for (const [k] of MEASURES) if (m[k]?.trim()) measures[k] = num(m[k])
    const w = weight.trim() ? num(weight) : existing?.weight
    if (w === undefined && Object.keys(measures).length === 0) return toast('Informe o peso ou alguma medida')
    await db.body.put({ id: `body-${date}`, date, weight: w, measures })
    setWeight(''); setM({})
    toast('Registro salvo')
  }
  const remove = async (e: BodyEntry) => {
    if (!(await confirm(`Excluir o registro de ${fmtShort(e.date)}?`))) return
    await db.body.delete(e.id)
    toast('Registro excluído', { label: 'desfazer', run: () => void db.body.put(e) })
  }

  const series = useMemo(() => {
    const pts = entries
      .map((e) => ({ date: e.date, value: metric === 'peso' ? e.weight : e.measures[metric] }))
      .filter((p): p is { date: string; value: number } => typeof p.value === 'number')
    const ma = metric === 'peso' ? movingAverage(pts, 7) : []
    return pts.map((p, i) => ({ x: fmtShort(p.date), y: p.value, y2: ma[i]?.value }))
  }, [entries, metric])

  const weights = entries.filter((e) => e.weight !== undefined)
  const last = weights[weights.length - 1]
  const prev = weights[weights.length - 2]

  return (
    <>
      <PromptTitle path="~/corpo" />
      <div className="card stack">
        <Field label="Data" type="date" value={date} mode="text" onChange={setDate} />
        <Field label={`Peso (kg)${existing?.weight ? ` — atual: ${fmtNum(existing.weight)}` : ''}`} value={weight} onChange={setWeight} />
        <details>
          <summary>Medidas (cm)</summary>
          <div className="grid2">
            {MEASURES.map(([k, label]) => (
              <Field key={k} label={label} value={m[k] ?? ''} placeholder={existing?.measures[k] ? String(existing.measures[k]) : ''}
                onChange={(v) => setM({ ...m, [k]: v })} />
            ))}
          </div>
        </details>
        <button className="primary block" onClick={save}>{existing ? 'Atualizar' : 'Salvar'}</button>
      </div>

      {last && (
        <div className="grid2">
          <div className="stat"><span className="muted small">Último peso</span><b>{fmtNum(last.weight!)} kg</b></div>
          <div className="stat"><span className="muted small">Variação</span><b>{prev ? `${last.weight! - prev.weight! > 0 ? '+' : ''}${fmtNum(last.weight! - prev.weight!)} kg` : '—'}</b></div>
        </div>
      )}

      <section className="card stack body-evolution">
        <h2 className="section-title">evolução</h2>
        <label className="f">Indicador
            <select value={metric} onChange={(e) => setMetric(e.target.value)}>
              <option value="peso">Peso (média 7d)</option>
              {MEASURES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
        </label>
        <Chart data={series} name={metric === 'peso' ? 'Peso' : 'Medida'} name2="Média 7d" unit={metric === 'peso' ? ' kg' : ' cm'} />
      </section>

      <h2>registros</h2>
      {entries.length === 0 && <p className="card empty-state muted">Nenhum registro ainda.</p>}
      {[...entries].reverse().map((e) => (
        <div key={e.id} className="card row">
          <button type="button" className="grow plain-action" onClick={(event) => {
            setDate(e.date)
            event.currentTarget.closest('main')?.scrollTo({ top: 0 })
          }}>
            <b>{fmtShort(e.date)}</b> {e.weight !== undefined && <span>· {fmtNum(e.weight)} kg</span>}
            <span className="muted small" style={{ display: 'block' }}>
              {Object.entries(e.measures).map(([k, v]) => `${MEASURES.find((x) => x[0] === k)?.[1] ?? k}: ${fmtNum(v)}`).join(' · ')}
            </span>
          </button>
          <IconButton icon="trash" label="Excluir registro" className="danger" onClick={() => remove(e)} />
        </div>
      ))}
    </>
  )
}
