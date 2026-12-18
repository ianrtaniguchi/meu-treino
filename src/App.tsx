import { useLiveQuery } from 'dexie-react-hooks'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { OWNER_UID } from './assistantConfig'
import { observeAppKeyboard } from './lib/assistantViewport'
import { autoSnapshotIfDue } from './data/backup'
import { db, setSetting } from './data/db'
import { ensureSeed } from './data/seed'
import { getFirebaseAuth, initSyncManager, subscribeLoginSuccess } from './data/sync'
import { firebaseConfig } from './firebaseConfig'
import { useSetting, useSyncStatus } from './hooks'
import { DEFAULT_MAIN_NAV_TABS, getMainNavTabsSettingKey, getStartTab, getTabAccess, normalizeMainNavTabs } from './lib/navigation'
import {
  DEFAULT_LOCK_TIMEOUT_MINUTES,
  getLockConfig,
  getLockedState,
  getPersistedHiddenAt,
  recordHiddenTimestamp,
  setLockedState,
  shouldLockAfterBackground,
  shouldLockOnColdStart,
} from './lib/lock'
import {
  SPLASH_FADEOUT_MS,
  SPLASH_HOLD_MS,
  SPLASH_MIN_INTERVAL_MS,
  SPLASH_REDUCED_MOTION_MS,
  recordSplashShown,
  shouldShowSplash,
  splashIntervalFor,
  type SplashReason,
} from './lib/splash'
import Treino from './tabs/Treino'
import Dieta from './tabs/Dieta'
import Corpo from './tabs/Corpo'
import Assistente from './tabs/Assistente'
import Noticias from './tabs/Noticias'
import Onibus from './tabs/Onibus'
import Config from './tabs/Config'
import Hoje from './tabs/Hoje'
import Faculdade from './tabs/Faculdade'
import Gastos from './tabs/Gastos'
import Icon from './components/Icons'
import FirstLoginPrompt from './components/FirstLoginPrompt'
import PushBanner from './components/PushBanner'
import {
  BootOverlay,
  ChromeNavContext,
  LockScreen,
  PromptTitle,
  type FitnessSection,
} from './components/TerminalChrome'
import { useUi } from './components/ui'
import {
  normalizeQAcademicoApiPayload,
  QACADEMICO_CACHE_SETTING_KEY,
  readQAcademicoCache,
  saveQAcademicoCache,
  type QAcademicoRawApiBundle,
} from './lib/qacademico'
import {
  countUnreadNoticias,
  fetchIfesNoticiasOnce,
  initForegroundPushListener,
  normalizePushCategory,
  isIosDevice,
  isStandalonePwa,
  recordLastNotificationReceived,
  subscribeIfesNoticias,
  type ForegroundPush,
  type IfesNoticia,
} from './lib/notifications'

type Tab = 'hoje' | 'treino' | 'dieta' | 'corpo' | 'assistente' | 'noticias' | 'onibus' | 'faculdade' | 'gastos' | 'config'
const ALL_TABS: Tab[] = ['hoje', 'treino', 'dieta', 'corpo', 'assistente', 'noticias', 'onibus', 'faculdade', 'gastos', 'config']
const TAB_SHORT_LABELS: Partial<Record<Tab, string>> = {
  treino: 'Treino',
  config: 'Ajustes',
  onibus: 'Ônibus',
  noticias: 'Notícias',
}

const TAB_LABELS: Record<Tab, string> = {
  hoje: 'Hoje',
  treino: 'Treino, Dieta e Corpo',
  dieta: 'Dieta',
  corpo: 'Corpo',
  assistente: 'Assistente',
  noticias: 'Notícias do Ifes',
  onibus: 'Ônibus (Transcol / Ceturb-ES)',
  faculdade: 'Faculdade',
  gastos: 'Gastos',
  config: 'Configurações',
}
const FITNESS_SECTION_STORAGE_KEY = 'meu_treino_fitness_section'

function getSavedFitnessSection(): FitnessSection {
  try {
    if (typeof window !== 'undefined') {
      const param = new URLSearchParams(window.location.search).get('tab')
      if (param === 'dieta' || param === 'corpo' || param === 'treino') {
        return param
      }
    }
    if (typeof localStorage !== 'undefined') {
      const saved = localStorage.getItem(FITNESS_SECTION_STORAGE_KEY)
      if (saved === 'treino' || saved === 'dieta' || saved === 'corpo') {
        return saved
      }
    }
  } catch {
    // ignore
  }
  return 'treino'
}

function persistFitnessSection(section: FitnessSection): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(FITNESS_SECTION_STORAGE_KEY, section)
    }
  } catch {
    // ignore
  }
}
const WEEK = 7 * 24 * 3600 * 1000

export default function App() {
  const { toast } = useUi()
  const [ready, setReady] = useState(false)
  const [foregroundPush, setForegroundPush] = useState<ForegroundPush | null>(null)
  const dismissPush = useCallback(() => setForegroundPush(null), [])
  const [error, setError] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>(() => {
    if (typeof window !== 'undefined') {
      const param = new URLSearchParams(window.location.search).get('tab')
      if (param === 'dieta' || param === 'corpo') {
        return 'treino'
      }
      if (param && (ALL_TABS as string[]).includes(param)) {
        return param as Tab
      }
    }
    return getStartTab()
  })
  const [fitnessSection, setFitnessSection] = useState<FitnessSection>(() =>
    getSavedFitnessSection(),
  )
  const [lastNonConfigTab, setLastNonConfigTab] = useState<Tab>('hoje')
  const [configFromGastos, setConfigFromGastos] = useState(false)
  // Saudação: com a trava ativa ela NÃO abre na carga (aparece após o desbloqueio); sem trava, segue o intervalo mínimo.
  const initialSplashRef = useRef<boolean>(
    !getLockedState() && shouldShowSplash(Date.now(), SPLASH_MIN_INTERVAL_MS),
  )
  const [bootVisible, setBootVisible] = useState<boolean>(initialSplashRef.current)
  const [bootFading, setBootFading] = useState<boolean>(false)
  const [bootKey, setBootKey] = useState<number>(0)
  const splashTimersRef = useRef<{ fade?: number; hide?: number }>({})
  const [bootLines, setBootLines] = useState<string[]>(['> loading db...'])
  const [locked, setLocked] = useState<boolean>(true)
  const lockedRef = useRef<boolean>(true)
  lockedRef.current = locked
  const [hasUnlockedThisSession, setHasUnlockedThisSession] = useState<boolean>(false)
  const [tabPressing, setTabPressing] = useState<boolean>(false)
  const [gastosSummaryUnlocked, setGastosSummaryUnlocked] = useState(false)
  const [firstLoginVisible, setFirstLoginVisible] = useState(false)
  const navRef = useRef<HTMLElement | null>(null)
  const mainRef = useRef<HTMLElement | null>(null)
  const [homeTitleCompact, setHomeTitleCompact] = useState(false)
  const pointerDownRef = useRef<boolean>(false)

  const [noticiasItems, setNoticiasItems] = useState<IfesNoticia[]>([])
  const [noticiasLoading, setNoticiasLoading] = useState<boolean>(false)
  const [noticiasError, setNoticiasError] = useState<string | null>(null)

  const onboarded = useSetting<boolean>('onboardingDone', false)
  const lastBackup = useSetting<number | null>('lastBackupAt', null)
  const firstUse = useSetting<number | null>('firstUseAt', null)
  const profileNameSetting = useSetting<string>('profileName', '')
  const ifesReadIdsRaw = useSetting<string[]>('ifesReadIds', [])
  const ifesReadIds = Array.isArray(ifesReadIdsRaw) ? ifesReadIdsRaw : []
  const unreadNoticiasCount = countUnreadNoticias(noticiasItems, ifesReadIds)
  const syncStatus = useSyncStatus()
  const tabAccess = getTabAccess(tab, syncStatus.authReady, syncStatus.user?.uid)
  useEffect(() => {
    if (!syncStatus.firstLoginPreview) setFirstLoginVisible(false)
    else if (!bootVisible && !locked) setFirstLoginVisible(true)
  }, [bootVisible, locked, syncStatus.firstLoginPreview])
  const mainNavTabsSetting = useSetting<unknown>(
    getMainNavTabsSettingKey(syncStatus.user?.uid),
    DEFAULT_MAIN_NAV_TABS,
  )
  const mainNavTabs = normalizeMainNavTabs(mainNavTabsSetting, syncStatus.user?.uid)
  const navTabs: Tab[] = [...mainNavTabs.slice(0, 2), 'assistente', ...mainNavTabs.slice(2)]
  const navSlots = navTabs.map((navTab, index) => ({
    tab: navTab,
    left: index / navTabs.length,
    width: 1 / navTabs.length,
  }))

  const resolvedGreetingName = (() => {
    const custom = (profileNameSetting ?? '').trim()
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
  const lockConfig = useLiveQuery(() => getLockConfig(), [], {
    enabled: false,
    credentialId: null,
    pinHash: null,
    pinSalt: null,
    timeoutMinutes: DEFAULT_LOCK_TIMEOUT_MINUTES,
    lastUnlockedAt: null,
    hiddenAt: null,
  })

  const selectFitnessSection = useCallback((section: FitnessSection) => {
    setFitnessSection(section)
    persistFitnessSection(section)
    setLastNonConfigTab('treino')
    setTab('treino')
  }, [])

  useLayoutEffect(() => {
    if (mainRef.current) mainRef.current.scrollTop = 0
    setHomeTitleCompact(false)
  }, [tab, fitnessSection])

  useEffect(() => observeAppKeyboard(), [])

  const selectTab = useCallback((next: Tab) => {
    if (getTabAccess(next, syncStatus.authReady, syncStatus.user?.uid) !== 'allowed') return
    setConfigFromGastos(false)
    if (next === 'dieta' || next === 'corpo') {
      selectFitnessSection(next)
      return
    }
    if (next !== 'config') {
      setLastNonConfigTab(next)
    }
    setTab(next)
  }, [selectFitnessSection, syncStatus.authReady, syncStatus.user?.uid])

  useEffect(() => {
    if (ready && tabAccess === 'denied') setTab('hoje')
  }, [ready, tabAccess])

  useEffect(() => {
    if (locked || syncStatus.user?.uid !== OWNER_UID || tab !== 'gastos') setGastosSummaryUnlocked(false)
  }, [locked, syncStatus.user?.uid, tab])

  const toggleConfigTab = () => {
    setConfigFromGastos(false)
    if (tab === 'config') {
      setTab(lastNonConfigTab)
    } else {
      setLastNonConfigTab(tab)
      setTab('config')
    }
  }

  const hideSplash = useCallback(() => {
    window.clearTimeout(splashTimersRef.current.fade)
    window.clearTimeout(splashTimersRef.current.hide)
    setBootFading(false)
    setBootVisible(false)
  }, [])

  const startSplash = useCallback(() => {
    window.clearTimeout(splashTimersRef.current.fade)
    window.clearTimeout(splashTimersRef.current.hide)
    const reducedMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    setBootFading(false)
    setBootKey((k) => k + 1)
    setBootVisible(true)
    if (reducedMotion) {
      // sem fade: corte seco
      splashTimersRef.current.hide = window.setTimeout(hideSplash, SPLASH_REDUCED_MOTION_MS)
      return
    }
    splashTimersRef.current.fade = window.setTimeout(() => setBootFading(true), SPLASH_HOLD_MS)
    splashTimersRef.current.hide = window.setTimeout(
      hideSplash,
      SPLASH_HOLD_MS + SPLASH_FADEOUT_MS,
    )
  }, [hideSplash])

  /** Mostra a saudação se o intervalo mínimo daquele motivo já passou. */
  const showSplash = useCallback(
    (reason: SplashReason): boolean => {
      const now = Date.now()
      if (!shouldShowSplash(now, splashIntervalFor(reason))) return false
      recordSplashShown(now)
      startSplash()
      return true
    },
    [startSplash],
  )
  const showSplashRef = useRef(showSplash)
  showSplashRef.current = showSplash

  // Login novo (e-mail, Google popup ou retorno de redirect) => saudação
  useEffect(() => subscribeLoginSuccess(() => showSplashRef.current('login')), [])

  useEffect(() => {
    if (initialSplashRef.current) {
      startSplash()
    }
    ;(async () => {
      try {
        await db.open()
        const cfg = await getLockConfig()
        const coldLocked = shouldLockOnColdStart(cfg.enabled)
        setLocked(coldLocked)
        setLockedState(coldLocked)
        if (coldLocked) {
          // trava ativa: a saudação aparece só depois do desbloqueio (handleUnlocked)
          hideSplash()
        } else {
          setHasUnlockedThisSession(true)
          if (initialSplashRef.current) {
            recordSplashShown(Date.now())
          } else {
            showSplashRef.current('cold-start')
          }
        }
        await ensureSeed()
        setBootLines(['> loading db... ok', '> storage.persist...'])
        const persisted = navigator.storage?.persist ? await navigator.storage.persist() : false
        await autoSnapshotIfDue()
        initSyncManager()
        const online = typeof navigator !== 'undefined' ? navigator.onLine !== false : true
        setBootLines([
          '> loading db... ok',
          `> storage.persist... ${persisted ? 'ok' : 'local'}`,
          `> sync... ${online ? 'ok' : 'offline'}`,
        ])
        setReady(true)
      } catch (e) {
        hideSplash()
        setError(String((e as Error)?.message ?? e))
      }
    })()
    return () => {
      window.clearTimeout(splashTimersRef.current.fade)
      window.clearTimeout(splashTimersRef.current.hide)
    }
  }, [hideSplash, startSplash])

  useEffect(() => {
    const onHidden = () => {
      setGastosSummaryUnlocked(false)
      void recordHiddenTimestamp(Date.now())
    }

    const onVisible = async () => {
      const cfg = await getLockConfig()
      if (cfg.enabled) {
        const hiddenAt = (await getPersistedHiddenAt()) ?? cfg.hiddenAt
        if (shouldLockAfterBackground(hiddenAt, Date.now(), cfg.timeoutMinutes)) {
          setLocked(true)
          setLockedState(true)
          return // a saudação vem logo após o desbloqueio
        }
      }
      // No iOS o PWA retoma do segundo plano sem recarregar: aplica o intervalo mínimo também aqui
      if (!lockedRef.current) showSplashRef.current('resume')
    }

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        onHidden()
      } else if (document.visibilityState === 'visible') {
        void onVisible()
      }
    }

    const onPageShow = () => {
      void onVisible()
    }

    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('pagehide', onHidden)
    window.addEventListener('pageshow', onPageShow)
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('pagehide', onHidden)
      window.removeEventListener('pageshow', onPageShow)
    }
  }, [])

  useEffect(() => {
    if (!ready || !syncStatus.user) {
      setNoticiasItems([])
      setNoticiasLoading(false)
      setNoticiasError(null)
      return
    }
    setNoticiasLoading(true)
    setNoticiasError(null)
    const unsub = subscribeIfesNoticias(
      (list) => {
        setNoticiasItems(list)
        setNoticiasLoading(false)
        setNoticiasError(null)
      },
      (err) => {
        setNoticiasLoading(false)
        setNoticiasError(err.message || 'Falha ao carregar notícias.')
      },
      50,
    )
    return () => unsub()
  }, [ready, syncStatus.user?.uid])

  const canShowPush = Boolean(onboarded && syncStatus.user && !(locked && lockConfig.enabled))
  const selectPushTab = useCallback((route: unknown) => {
    selectTab(typeof route === 'string' && (ALL_TABS as string[]).includes(route) ? route as Tab : 'noticias')
  }, [selectTab])

  useEffect(() => {
    if (!canShowPush) dismissPush()
  }, [canShowPush, dismissPush])

  useEffect(() => {
    if (!ready || typeof window === 'undefined') return

    const receivePush = (push: ForegroundPush) => {
      void recordLastNotificationReceived(push.receivedAt)
      if (!canShowPush || document.visibilityState !== 'visible') return
      const title = push.title.trim() || 'Meu Treino'
      const body = push.body.trim()
      setForegroundPush({ ...push, title, body: body === title ? '' : body })
    }

    const onSwMessage = (event: MessageEvent) => {
      const data = event.data
      if (!data || typeof data !== 'object') return
      if (data.type === 'IFES_OPEN_TAB') {
        selectPushTab(data.tab)
      } else if (data.type === 'IFES_PUSH_RECEIVED') {
        receivePush({
          title: typeof data.title === 'string' ? data.title : 'Meu Treino',
          body: typeof data.body === 'string' ? data.body : '',
          route: typeof data.route === 'string' ? data.route : 'noticias',
          category: normalizePushCategory(data.category),
          exercise: typeof data.exercise === 'string' ? data.exercise : undefined,
          muscleGroup: typeof data.muscleGroup === 'string' ? data.muscleGroup : undefined,
          progress: typeof data.progress === 'string' ? data.progress : undefined,
          calories: typeof data.calories === 'string' ? data.calories : undefined,
          motivationalLine: typeof data.motivationalLine === 'string' ? data.motivationalLine : undefined,
          receivedAt: typeof data.receivedAt === 'number' && Number.isFinite(new Date(data.receivedAt).getTime())
            ? data.receivedAt
            : Date.now(),
        })
      }
    }

    navigator.serviceWorker?.addEventListener?.('message', onSwMessage)
    const unsubFg = initForegroundPushListener(receivePush)

    return () => {
      navigator.serviceWorker?.removeEventListener?.('message', onSwMessage)
      unsubFg()
    }
  }, [ready, canShowPush, selectPushTab])

  useEffect(() => {
    if (!ready || typeof window === 'undefined') return

    const sendAuthToExtension = () => {
      const user = getFirebaseAuth().currentUser
      if (!user || !user.refreshToken) return
      window.postMessage(
        {
          source: 'meu-treino-app',
          type: 'QACADEMICO_FIREBASE_AUTH',
          auth: {
            uid: user.uid,
            refreshToken: user.refreshToken,
            apiKey: firebaseConfig.apiKey,
            projectId: firebaseConfig.projectId,
          },
        },
        window.location.origin,
      )
    }

    sendAuthToExtension()

    const onWindowMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return
      const msg = event.data as { source?: unknown; type?: unknown; payload?: unknown } | null
      if (!msg || typeof msg !== 'object') return
      if (msg.source !== 'meu-treino-qacademico-ext') return
      if (msg.type === 'QACADEMICO_EXT_PING') {
        sendAuthToExtension()
        return
      }
      if (msg.type !== 'QACADEMICO_SYNC_PAYLOAD') return
      if (!msg.payload || typeof msg.payload !== 'object') return

      const nextCache = normalizeQAcademicoApiPayload(msg.payload as QAcademicoRawApiBundle)
      if (
        nextCache.disciplines.length === 0 &&
        nextCache.boletim.length === 0 &&
        nextCache.schedule.length === 0 &&
        nextCache.todayClasses.length === 0
      ) {
        return
      }

      const uid = syncStatus.user?.uid
      const current = readQAcademicoCache(uid)
      const currentMs = current.syncedAt ? Date.parse(current.syncedAt) : 0
      const nextMs = nextCache.syncedAt ? Date.parse(nextCache.syncedAt) : Date.now()
      if (Number.isFinite(currentMs) && Number.isFinite(nextMs) && nextMs <= currentMs) {
        window.postMessage({ source: 'meu-treino-app', type: 'QACADEMICO_SYNC_ACK', syncedAt: current.syncedAt }, window.location.origin)
        return
      }

      saveQAcademicoCache(nextCache, uid)
      void setSetting(QACADEMICO_CACHE_SETTING_KEY, nextCache)
      toast(`Q-Acadêmico atualizado (${nextCache.disciplines.length} disciplinas).`)
      window.postMessage({ source: 'meu-treino-app', type: 'QACADEMICO_SYNC_ACK', syncedAt: nextCache.syncedAt }, window.location.origin)
    }

    window.addEventListener('message', onWindowMessage)
    return () => window.removeEventListener('message', onWindowMessage)
  }, [ready, syncStatus.user?.uid, toast])

  const refreshNoticiasManual = async () => {
    const fresh = await fetchIfesNoticiasOnce(50)
    setNoticiasItems(fresh)
    setNoticiasError(null)
  }

  const handleUnlocked = () => {
    setLocked(false)
    setLockedState(false)
    setHasUnlockedThisSession(true)
    // Saudação logo após o desbloqueio bem-sucedido (Face ID ou PIN)
    showSplash('unlock')
  }

  if (error)
    return (
      <div className="scroll onboarding">
        <PromptTitle path="~/erro" />
        <p className="red">error: {error}</p>
        <p className="muted">Abra pelo ícone instalado na Tela de Início.</p>
      </div>
    )

  if (!ready || onboarded === undefined) {
    if (locked && lockConfig.enabled) {
      return <LockScreen config={lockConfig} onUnlocked={handleUnlocked} />
    }
    return bootVisible ? (
      <BootOverlay
        key={bootKey}
        lines={bootLines}
        userName={resolvedGreetingName}
        fadingOut={bootFading}
        onSkip={hideSplash}
      />
    ) : null
  }

  if (locked && lockConfig.enabled && !hasUnlockedThisSession) {
    return (
      <div className="app">
        <LockScreen config={lockConfig} onUnlocked={handleUnlocked} />
      </div>
    )
  }

  if (!onboarded)
    return (
      <div className="scroll">
        <PromptTitle path="~/inicio" />
        <div className="card stack onboarding-card">
          <h2>Meu Treino</h2>
          <p className="muted">{isStandalonePwa()
            ? 'Seu app está pronto para começar.'
            : isIosDevice()
              ? 'Para instalar no iPhone ou iPad, abra no Safari e use Compartilhar → Adicionar à Tela de Início.'
              : 'Você pode começar agora ou instalar o app pelo menu do navegador, quando a opção estiver disponível.'}</p>
        </div>
        <button className="primary block" onClick={() => setSetting('onboardingDone', true)}>começar</button>
      </div>
    )

  const ref = lastBackup ?? firstUse ?? Date.now()
  const stale = Date.now() - ref > WEEK
  const days = Math.floor((Date.now() - ref) / 86400000)
  const isCurrentlyLocked = Boolean(locked && lockConfig.enabled)
  const displayedTab = tab === 'treino' ? fitnessSection : tab
  const selectedNavTab = navTabs.includes(displayedTab) ? displayedTab : tab
  const navIdx = navTabs.indexOf(selectedNavTab)
  const activeTabIndex = navIdx >= 0 ? navIdx : Math.max(0, navTabs.indexOf(lastNonConfigTab))
  const activeSlot = navSlots[activeTabIndex] ?? navSlots[0]

  const pickTabFromClientX = (clientX: number) => {
    const navEl = navRef.current
    if (!navEl) return
    const rect = navEl.getBoundingClientRect()
    const innerLeft = rect.left + 5
    const innerWidth = Math.max(1, rect.width - 10)
    const rel = Math.min(0.9999, Math.max(0, (clientX - innerLeft) / innerWidth))
    const hit =
      navSlots.find((s) => rel >= s.left && rel < s.left + s.width) ??
      navSlots[navSlots.length - 1]
    if (hit && hit.tab !== selectedNavTab) {
      selectTab(hit.tab)
    }
  }

  return (
    <ChromeNavContext.Provider
      value={{
        isConfigActive: tab === 'config',
        hasConfigAlert: stale,
        onToggleConfig: toggleConfigTab,
        fitnessSection,
        onSelectFitnessSection: selectFitnessSection,
        onNavigateTab: selectTab,
      }}
    >
      <div className="app">
        {bootVisible && !isCurrentlyLocked && (
          <BootOverlay
            key={bootKey}
            lines={bootLines}
            userName={resolvedGreetingName}
            fadingOut={bootFading}
            onSkip={hideSplash}
          />
        )}
        {isCurrentlyLocked && (
          <LockScreen config={lockConfig} onUnlocked={handleUnlocked} />
        )}
        <div aria-live="polite" aria-atomic="true">
          {canShowPush && !bootVisible && foregroundPush && (
            <PushBanner
              push={foregroundPush}
              onOpen={() => {
                selectPushTab(foregroundPush.route)
                dismissPush()
              }}
              onDismiss={dismissPush}
            />
          )}
        </div>
        <main
          ref={mainRef}
          className={`scroll${tab === 'assistente' ? ' scroll-assistant' : ''}`}
          onScroll={tab === 'hoje' ? (event) => {
            const { scrollTop } = event.currentTarget
            setHomeTitleCompact((compact) => scrollTop > (compact ? 16 : 64))
          } : undefined}
          style={isCurrentlyLocked ? { visibility: 'hidden', pointerEvents: 'none' } : undefined}
          aria-hidden={isCurrentlyLocked}
          data-tab={displayedTab}
        >
          {stale && tab !== 'config' && (
            <button type="button" className="banner" onClick={() => selectTab('config')}>
              {lastBackup ? `Backup há ${days}d` : 'Sem backup exportado'} · exportar agora
            </button>
          )}
          <div
            key={tab === 'treino' ? `treino-${fitnessSection}` : tab}
            className={`tab-view-enter${tab === 'assistente' ? ' tab-view-assistant' : ''}`}
          >
            {tab === 'hoje' && (
              <Hoje
                onNavigateTab={selectTab}
                compactTitle={homeTitleCompact}
                noticiasItems={noticiasItems}
                gastosSummaryUnlocked={gastosSummaryUnlocked}
              />
            )}
            {tab === 'treino' && fitnessSection === 'treino' && <Treino />}
            {tab === 'treino' && fitnessSection === 'dieta' && <Dieta />}
            {tab === 'treino' && fitnessSection === 'corpo' && <Corpo />}
            {tab === 'dieta' && <Dieta />}
            {tab === 'corpo' && <Corpo />}
            {tab === 'assistente' && <Assistente />}
            {tabAccess === 'pending' && <div className="card muted" role="status">Restaurando sessão…</div>}
            {tab === 'noticias' && tabAccess === 'allowed' && !isCurrentlyLocked && (
              <Noticias
                items={noticiasItems}
                loading={noticiasLoading}
                error={noticiasError}
                onManualRefresh={refreshNoticiasManual}
              />
            )}
            {tab === 'onibus' && <Onibus />}
            {tab === 'faculdade' && tabAccess === 'allowed' && !isCurrentlyLocked && <Faculdade />}
            {tab === 'gastos' && tabAccess === 'allowed' && !isCurrentlyLocked && (
              <Gastos
                lockConfig={lockConfig}
                showLock={!bootVisible}
                onUnlocked={() => setGastosSummaryUnlocked(true)}
                onOpenConfig={() => {
                  setLastNonConfigTab('gastos')
                  setConfigFromGastos(true)
                  setTab('config')
                }}
              />
            )}
            {tab === 'config' && (
              <Config onBackToGastos={
                configFromGastos && syncStatus.user?.uid === OWNER_UID ? () => selectTab('gastos') : undefined
              } />
            )}
          </div>
        </main>
        <nav
          ref={navRef}
          className={`tabbar${tabPressing ? ' pressing' : ''}${tab === 'assistente' ? ' ai-active' : ''}`}
          style={
            {
              '--active-idx': activeTabIndex,
              '--tab-count': navTabs.length,
              '--lens-left': activeSlot.left,
              '--lens-width': activeSlot.width,
              ...(isCurrentlyLocked ? { visibility: 'hidden', pointerEvents: 'none' } : {}),
            } as CSSProperties
          }
          aria-label="Navegação principal"
          aria-hidden={isCurrentlyLocked}
          onPointerDown={() => {
            pointerDownRef.current = true
            setTabPressing(true)
          }}
          onPointerMove={(e) => {
            if (!pointerDownRef.current) return
            pickTabFromClientX(e.clientX)
          }}
          onPointerUp={() => {
            pointerDownRef.current = false
            setTabPressing(false)
          }}
          onPointerCancel={() => {
            pointerDownRef.current = false
            setTabPressing(false)
          }}
          onPointerLeave={() => {
            pointerDownRef.current = false
            setTabPressing(false)
          }}
        >
          <span
            className={`tabbar-lens${navIdx < 0 ? ' hidden' : ''}`}
            aria-hidden="true"
          />
          {navSlots.map(({ tab: k, width }) => {
            const isActive = selectedNavTab === k
            const isAi = k === 'assistente'
            const label = TAB_LABELS[k]
            return (
              <button
                key={k}
                type="button"
                className={`${isActive ? 'on' : ''}${isAi ? ' ai-center' : ''}`.trim()}
                style={{ flex: `0 0 ${width * 100}%` }}
                onClick={() => selectTab(k)}
                aria-label={k === 'config' ? TAB_SHORT_LABELS.config : label}
                aria-current={isActive ? 'page' : undefined}
                title={label}
              >
                <span className={`tabbar-icon-wrap${isAi ? ' ai-halo' : ''}`}>
                  <Icon name={k} />
                  {k === 'noticias' && unreadNoticiasCount > 0 && (
                    <span className="tab-badge" aria-label={`${unreadNoticiasCount} não lidas`}>
                      {unreadNoticiasCount > 99 ? '99+' : unreadNoticiasCount}
                    </span>
                  )}
                </span>
                {!isAi && <span className="tabbar-label" aria-hidden="true">{TAB_SHORT_LABELS[k] ?? label}</span>}
              </button>
            )
          })}
        </nav>
        {syncStatus.firstLoginPreview && !isCurrentlyLocked && firstLoginVisible && (
          <FirstLoginPrompt preview={syncStatus.firstLoginPreview} syncing={syncStatus.syncing} />
        )}
      </div>
    </ChromeNavContext.Provider>
  )
}
