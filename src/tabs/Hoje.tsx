import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useMemo, useState } from 'react'
import { OWNER_UID } from '../assistantConfig'
import { db, setSetting } from '../data/db'
import { DEFAULT_GOALS } from '../data/seed'
import { useSetting, useSyncStatus } from '../hooks'
import { getContextualGreeting, PromptTitle } from '../components/TerminalChrome'
import Icon, { type IconName } from '../components/Icons'
import { IconButton, Sheet } from '../components/ui'
import { countUnreadNoticias, type IfesNoticia } from '../lib/notifications'
import { getFavoriteLineIds } from '../services/ceturbService'
import { today, dayTotals, fmtNum } from '../data/stats'
import type { Goals } from '../data/types'
import {
  EMPTY_FACULTY_DATA,
  FACULDADE_SETTING_KEY,
  getLowestFacultyCourseMargin,
  getNextFacultyClass,
  getNextFacultyDeadline,
  type FacultyData,
} from '../lib/faculty'
import {
  EMPTY_QACADEMICO_CACHE,
  getQAcademicoAttendanceAlerts,
  normalizeQAcademicoCache,
  QACADEMICO_CACHE_SETTING_KEY,
  readQAcademicoCache,
} from '../lib/qacademico'
import { getNextRecurringDueDate, formatCents, monthKey, summarizeMonth } from '../lib/expenses'

export interface TodayModuleDef {
  id: string
  title: string
  icon: IconName
  targetTab: 'treino' | 'dieta' | 'corpo' | 'noticias' | 'onibus' | 'assistente' | 'faculdade' | 'gastos'
  defaultActive: boolean
  allowedUids?: string[]
}

const TODAY_MODULES_CONFIG_VERSION = 2

export const TODAY_MODULES: TodayModuleDef[] = [
  { id: 'treino', title: 'Treino do Dia', icon: 'treino', targetTab: 'treino', defaultActive: true },
  { id: 'dieta', title: 'Dieta e Macros', icon: 'dieta', targetTab: 'dieta', defaultActive: true },
  { id: 'faculdade', title: 'Faculdade', icon: 'faculdade', targetTab: 'faculdade', defaultActive: true, allowedUids: [OWNER_UID] },
  { id: 'onibus', title: 'Próximo Ônibus Favorito', icon: 'onibus', targetTab: 'onibus', defaultActive: true, allowedUids: [OWNER_UID] },
  { id: 'noticias', title: 'Notícias do IFES', icon: 'noticias', targetTab: 'noticias', defaultActive: true, allowedUids: [OWNER_UID] },
  { id: 'agenda', title: 'Agenda Google', icon: 'assistente', targetTab: 'assistente', defaultActive: true, allowedUids: [OWNER_UID] },
  { id: 'push', title: 'Lembretes Push', icon: 'assistente', targetTab: 'assistente', defaultActive: true, allowedUids: [OWNER_UID] },
  { id: 'gastos', title: 'Gastos', icon: 'gastos', targetTab: 'gastos', defaultActive: true, allowedUids: [OWNER_UID] },
]

export interface TodayModulesConfigRecord {
  enabledMap: Record<string, boolean>
  order: string[]
  version?: number
}

const DEFAULT_ENABLED_MAP = TODAY_MODULES.reduce<Record<string, boolean>>((enabledMap, module) => {
  enabledMap[module.id] = module.defaultActive
  return enabledMap
}, {})

const DEFAULT_ORDER = ['treino', 'dieta', 'faculdade', 'onibus', 'noticias', 'agenda', 'push', 'gastos']

export function getAllowedTodayModules(userUid?: string | null): TodayModuleDef[] {
  return TODAY_MODULES.filter((module) => !module.allowedUids || module.allowedUids.includes(userUid ?? ''))
}

export function normalizeTodayModulesConfig(
  saved: TodayModulesConfigRecord | null | undefined,
  userUid?: string | null,
): TodayModulesConfigRecord {
  if (!saved || typeof saved !== 'object') {
    return { enabledMap: DEFAULT_ENABLED_MAP, order: DEFAULT_ORDER, version: TODAY_MODULES_CONFIG_VERSION }
  }

  const enabledMap = { ...DEFAULT_ENABLED_MAP, ...(saved.enabledMap ?? {}) }
  const savedVersion = typeof saved.version === 'number' ? saved.version : 0
  const version = Math.max(TODAY_MODULES_CONFIG_VERSION, savedVersion)
  if (userUid === OWNER_UID && savedVersion < TODAY_MODULES_CONFIG_VERSION) {
    enabledMap.noticias = true
  }
  const savedOrder = Array.isArray(saved.order) && saved.order.length > 0 ? saved.order : DEFAULT_ORDER
  const order = [...savedOrder, ...TODAY_MODULES.map((module) => module.id).filter((id) => !savedOrder.includes(id))]
  return { enabledMap, order, version }
}

export function useTodayModulesConfig(): {
  config: TodayModulesConfigRecord
  setEnabled: (id: string, active: boolean) => void
  reorder: (nextOrder: string[]) => void
} {
  const saved = useSetting<TodayModulesConfigRecord | null>('todayModulesConfig', null)
  const syncStatus = useSyncStatus()
  const userUid = syncStatus.user?.uid
  const config = useMemo(() => normalizeTodayModulesConfig(saved, userUid), [saved, userUid])

  useEffect(() => {
    if (
      saved &&
      typeof saved === 'object' &&
      (typeof saved.version !== 'number' || saved.version < (config.version ?? TODAY_MODULES_CONFIG_VERSION))
    ) {
      void setSetting('todayModulesConfig', config)
    }
  }, [config, saved])

  const setEnabled = (id: string, active: boolean) => {
    const nextMap = { ...config.enabledMap, [id]: active }
    void setSetting('todayModulesConfig', { ...config, version: TODAY_MODULES_CONFIG_VERSION, enabledMap: nextMap })
  }

  const reorder = (nextOrder: string[]) => {
    void setSetting('todayModulesConfig', { ...config, version: TODAY_MODULES_CONFIG_VERSION, order: nextOrder })
  }

  return { config, setEnabled, reorder }
}
export default function Hoje({
  onNavigateTab,
  compactTitle = false,
  noticiasItems = [],
  gastosSummaryUnlocked = false,
}: {
  onNavigateTab?: (tab: 'treino' | 'dieta' | 'corpo' | 'noticias' | 'onibus' | 'assistente' | 'faculdade' | 'gastos' | 'config') => void
  noticiasItems?: IfesNoticia[]
  gastosSummaryUnlocked?: boolean
  compactTitle?: boolean
}) {
  const syncStatus = useSyncStatus()
  const profileName = useSetting<string>('profileName', '')
  const goals = useSetting<Goals>('goals', DEFAULT_GOALS) ?? DEFAULT_GOALS
  const { config, setEnabled } = useTodayModulesConfig()
  const [modulesConfigOpen, setModulesConfigOpen] = useState(false)
  const facultyData = useSetting<FacultyData>(FACULDADE_SETTING_KEY, EMPTY_FACULTY_DATA) ?? EMPTY_FACULTY_DATA
  const savedQaCache = useSetting<unknown>(QACADEMICO_CACHE_SETTING_KEY, EMPTY_QACADEMICO_CACHE)
  const qacademicoCache = useMemo(() => {
    const local = readQAcademicoCache(syncStatus.user?.uid)
    const cloud = normalizeQAcademicoCache(savedQaCache)
    const localMs = local.syncedAt ? Date.parse(local.syncedAt) : 0
    const cloudMs = cloud.syncedAt ? Date.parse(cloud.syncedAt) : 0
    return cloudMs > localMs ? cloud : local
  }, [savedQaCache, syncStatus.user?.uid])
  const qacademicoAlerts = useMemo(
    () => getQAcademicoAttendanceAlerts(qacademicoCache.disciplines),
    [qacademicoCache.disciplines],
  )

  const resolvedGreetingName = (() => {
    const custom = (profileName ?? '').trim()
    if (custom) return custom
    const display = (syncStatus.user?.displayName ?? '').trim()
    if (display) return display
    if (syncStatus.user?.uid === OWNER_UID) return 'Ian'
    const emailPrefix = (syncStatus.user?.email ?? '').split('@')[0]?.trim()
    if (emailPrefix) {
      return emailPrefix.charAt(0).toUpperCase() + emailPrefix.slice(1)
    }
    return syncStatus.user ? 'Atleta' : 'Ian'
  })()

  const greeting = useMemo(() => getContextualGreeting(new Date(), resolvedGreetingName), [resolvedGreetingName])

  const todayStr = useMemo(() => today(), [])
  const isOwner = syncStatus.user?.uid === OWNER_UID
  const currentMonth = monthKey(new Date(`${todayStr}T12:00:00`))
  const allowedModules = useMemo(() => getAllowedTodayModules(syncStatus.user?.uid), [syncStatus.user?.uid])

  const todaySession = useLiveQuery(
    async () => await db.sessions.where('date').equals(todayStr).toArray(),
    [todayStr],
    [],
  )
  const hasTrained = todaySession && todaySession.length > 0
  const sessionNames = todaySession?.map((s) => s.name).join(', ') || ''

  const todayMeals = useLiveQuery(
    async () => await db.meals.where('date').equals(todayStr).toArray(),
    [todayStr],
    [],
  )
  const totals = useMemo(() => dayTotals(todayMeals ?? []), [todayMeals])
  const expenseSummary = useLiveQuery(
    async () => {
      if (!isOwner) return null
      const [expenses, recurringExpenses] = await Promise.all([
        db.expenses.toArray(),
        db.recurringExpenses.toArray(),
      ])
      const summary = summarizeMonth(expenses, recurringExpenses, currentMonth)
      const nextDue = recurringExpenses
        .filter((item) => item.deleted !== true)
        .map((item) => ({ item, date: getNextRecurringDueDate(item.dayOfMonth, todayStr) }))
        .sort((a, b) => a.date.localeCompare(b.date))[0]
      return { summary, nextDue }
    },
    [isOwner, currentMonth, todayStr],
    null,
  )

  const ifesReadIdsRaw = useSetting<string[]>('ifesReadIds', [])
  const ifesReadIds = Array.isArray(ifesReadIdsRaw) ? ifesReadIdsRaw : []
  const unreadNewsCount = countUnreadNoticias(noticiasItems, ifesReadIds)
  const latestNews = noticiasItems[0] ?? null

  const [favoriteBusLine, setFavoriteBusLine] = useState<string | null>(null)
  useEffect(() => {
    const favs = getFavoriteLineIds()
    if (favs.length > 0) {
      setFavoriteBusLine(favs[0] ?? null)
    }
  }, [])

  const activeModules = useMemo(() => {
    return config.order
      .map((id) => allowedModules.find((m) => m.id === id))
      .filter((m): m is TodayModuleDef => {
        if (!m) return false
        return Boolean(config.enabledMap[m.id])
      })
  }, [allowedModules, config])
  const nextFacultyClass = getNextFacultyClass(facultyData.classes, facultyData.courses)
  const nextFacultyDeadline = getNextFacultyDeadline(facultyData.deadlines, facultyData.courses)
  const lowestFacultyMargin = getLowestFacultyCourseMargin(facultyData.courses, facultyData.assessments)

  return (
    <>
      <PromptTitle
        path="~/hoje"
        size={compactTitle ? 'compact' : 'large'}
        rightSlot={
          <IconButton
            icon="config"
            label="Personalizar cards de Hoje"
            onClick={() => setModulesConfigOpen(true)}
          />
        }
      />
      
      <section className="card today-greeting">
        <h2>{greeting.phrase}</h2>
        <p className="muted small">{greeting.meta}</p>
      </section>

      {activeModules.length === 0 ? (
        <div className="card stack empty-state">
          <div className="muted">Nenhum card ativo no momento.</div>
          <div className="small muted">Ative os cards que deseja ver no Hoje.</div>
          <div>
            <button className="small" onClick={() => setModulesConfigOpen(true)}>Personalizar cards</button>
          </div>
        </div>
      ) : (
        <div className="today-modules">
          {activeModules.map((mod) => {
            const canExpand = mod.id === 'faculdade'
              || (mod.id === 'noticias' && Boolean(latestNews))
              || (mod.id === 'gastos' && gastosSummaryUnlocked && Boolean(expenseSummary))
            const openModule = () => onNavigateTab?.(mod.targetTab)
            const heading = (
              <span className="today-card-heading">
                <span className="today-card-title">
                  <span className="module-icon">
                    <Icon name={mod.icon} />
                  </span>
                  <b>{mod.title}</b>
                </span>
                <span className="today-card-link" aria-hidden="true"><Icon name="chevronRight" /></span>
              </span>
            )
            const content = (
              <>
                {mod.id === 'treino' && (
                  <span className="module-content">
                    <span style={{ display: 'block' }}>
                      {hasTrained ? (
                        <span className="green">✓ Treinou hoje: {sessionNames}</span>
                      ) : (
                        <span className="muted">Nenhum treino registrado hoje.</span>
                      )}
                    </span>
                  </span>
                )}

                {mod.id === 'dieta' && (
                  <span className="module-content">
                    <span className="row between small today-nutrition">
                      <span>Calorias: <b>{fmtNum(totals.kcal)}</b> / {goals.kcal} kcal</span>
                      <span>Prot: <b>{fmtNum(totals.p)}g</b> / {goals.p}g</span>
                    </span>
                  </span>
                )}

                {mod.id === 'onibus' && (
                  <span className="module-content">
                    <span className="small muted" style={{ display: 'block' }}>
                      {favoriteBusLine ? (
                        <span>Linha favorita <b>{favoriteBusLine}</b></span>
                      ) : (
                        <span>Nenhuma linha favorita.</span>
                      )}
                    </span>
                  </span>
                )}

                {mod.id === 'noticias' && (
                  <span className="module-content">
                    {latestNews ? (
                      <span className="small">{latestNews.title}</span>
                    ) : (
                      <span className="muted small" style={{ display: 'block' }}>Nenhuma notícia recente do IFES Campus Vitória.</span>
                    )}
                  </span>
                )}

                {mod.id === 'agenda' && (
                  <span className="module-content">
                    <span className="muted small" style={{ display: 'block' }}>
                      {isOwner ? 'Google Calendar conectado.' : 'Recurso restrito ao proprietário.'}
                    </span>
                  </span>
                )}

                {mod.id === 'push' && (
                  <span className="module-content">
                    <span className="muted small">Lembretes e notificações agendadas.</span>
                  </span>
                )}

                {mod.id === 'faculdade' && (
                  <span className="module-content small">
                    {qacademicoCache.todayClasses.length === 0 && !nextFacultyClass && !nextFacultyDeadline && !lowestFacultyMargin ? (
                      <span className="muted">Nenhum horário, prazo ou nota disponível.</span>
                    ) : (
                      <>
                        <span className="muted">
                          {qacademicoCache.todayClasses.length > 0
                            ? `Aulas hoje (Q-Acadêmico): ${qacademicoCache.todayClasses
                                .map((c) => `${c.disciplina} (${c.horarioInicio} · ${c.sala || 's/ sala'})`)
                                .join(' | ')}`
                            : `Próxima aula: ${nextFacultyClass
                              ? `${nextFacultyClass.course.name} · ${nextFacultyClass.startsAt.toLocaleDateString('pt-BR', { weekday: 'short' })} ${nextFacultyClass.facultyClass.startTime} · ${nextFacultyClass.facultyClass.room}`
                              : 'nenhuma cadastrada'}`}
                        </span>
                        <span className="muted">
                          Próximo prazo:{' '}
                          {nextFacultyDeadline
                            ? `${nextFacultyDeadline.course.name} · ${nextFacultyDeadline.deadline.date} ${nextFacultyDeadline.deadline.time}`
                            : 'nenhum pendente'}
                        </span>
                        <span className="muted">
                          Menor margem:{' '}
                          {lowestFacultyMargin
                            ? `${lowestFacultyMargin.course.name} · ${lowestFacultyMargin.margin >= 0 ? '+' : ''}${lowestFacultyMargin.margin.toFixed(1)}`
                            : 'sem notas registradas'}
                        </span>
                      </>
                    )}
                    {qacademicoAlerts.length > 0 && (
                      <span className="red" style={{ display: 'block' }}>
                        Alerta de faltas: {qacademicoAlerts.map((d) => `${d.name} (${d.faltasRestante <= 0 ? 'limite' : `restam ${d.faltasRestante}`})`).join(' · ')}
                      </span>
                    )}
                    {qacademicoCache.timeline[0] && (
                      <span className="muted" style={{ display: 'block' }}>
                        Aviso recente: {qacademicoCache.timeline[0].assunto}
                      </span>
                    )}
                  </span>
                )}

                {mod.id === 'gastos' && (
                  <span className="module-content small">
                    {gastosSummaryUnlocked && expenseSummary ? (
                      <>
                        <span className="muted" style={{ display: 'block' }}>
                          Categoria mais pesada:{' '}
                          {expenseSummary.summary.byCategory[0]
                            ? `${expenseSummary.summary.byCategory[0].category} · ${formatCents(expenseSummary.summary.byCategory[0].totalCents)}`
                            : 'nenhuma no mês'}
                        </span>
                        <span className="muted" style={{ display: 'block' }}>
                          Próximo vencimento:{' '}
                          {expenseSummary.nextDue
                            ? `${expenseSummary.nextDue.item.name} · ${expenseSummary.nextDue.date}`
                            : 'nenhum cadastrado'}
                        </span>
                      </>
                    ) : (
                      <span className="muted" style={{ display: 'block' }}>Valores ocultos · toque para desbloquear Gastos.</span>
                    )}
                  </span>
                )}
              </>
            )
            if (canExpand) {
              return (
                <details key={mod.id} className="card today-module">
                  <summary>
                    {heading}
                    {mod.id === 'faculdade' && (
                      <span className="small muted">
                        {qacademicoAlerts.length > 0
                          ? <span className="red">Alerta de faltas</span>
                          : qacademicoCache.todayClasses.length > 0
                            ? `${qacademicoCache.todayClasses.length} ${qacademicoCache.todayClasses.length === 1 ? 'aula' : 'aulas'} hoje`
                            : nextFacultyClass?.course.name ?? 'Horários, prazos e notas'}
                      </span>
                    )}
                    {mod.id === 'noticias' && (
                      <span className="small muted">
                        {unreadNewsCount === 1 ? '1 notícia não lida' : unreadNewsCount > 1
                          ? `${unreadNewsCount} notícias não lidas`
                          : 'Todas as notícias lidas'}
                      </span>
                    )}
                    {mod.id === 'gastos' && expenseSummary && (
                      <span className="small muted">Total do mês <b>{formatCents(expenseSummary.summary.totalCents)}</b></span>
                    )}
                  </summary>
                  <div className="today-card-details">
                    {content}
                    <button type="button" className="small" onClick={openModule}>Abrir {mod.title}</button>
                  </div>
                </details>
              )
            }
            return (
              <button type="button" key={mod.id} className="card tap card-action today-module" onClick={openModule}>
                {heading}
                {content}
              </button>
            )
          })}
        </div>
      )}
      {modulesConfigOpen && (
        <Sheet title="Personalizar Hoje" onClose={() => setModulesConfigOpen(false)}>
          <div className="stack">
            {allowedModules.map((module) => (
              <label key={module.id} className="row between">
                <span>{module.title}</span>
                <input
                  type="checkbox"
                  style={{ width: 24, minHeight: 24 }}
                  checked={Boolean(config.enabledMap[module.id])}
                  onChange={(event) => setEnabled(module.id, event.target.checked)}
                />
              </label>
            ))}
          </div>
        </Sheet>
      )}
    </>
  )
}
