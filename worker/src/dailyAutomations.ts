import {
  decodeFirestoreDoc,
  encodeFirestoreFields,
  firestoreBaseUrl,
  getServiceAccountAccessToken,
  listFcmTokens,
  parseServiceAccountSecret,
  sendFcmNotificationToToken,
} from './ifes'
import { GITHUB_API_BASE, HUB_IA_DEFAULT_REPO } from './hubIa'

export interface DailyAutomationsEnv {
  FIREBASE_PROJECT_ID?: string
  OWNER_UID?: string
  FCM_SERVICE_ACCOUNT?: string
  GROQ_API_KEY?: string
  GROQ_MODEL?: string
  GITHUB_HUB_TOKEN?: string
  GITHUB_TOKEN?: string
  GITHUB_HUB_REPO?: string
}

export interface SaoPauloTimeParts {
  dateStr: string
  weekday: number // 0 = domingo, 6 = sábado
  hour: number
  minute: number
}

const WEEKDAY_MAP: Record<string, number> = {
  sun: 0,
  mon: 1,
  tue: 2,
  wed: 3,
  thu: 4,
  fri: 5,
  sat: 6,
}

export function getSaoPauloTimeParts(nowMs: number): SaoPauloTimeParts {
  const date = new Date(nowMs)
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date)

  const map: Record<string, string> = {}
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value
  }

  const rawHour = Number.parseInt(map.hour ?? '0', 10)
  const hour = rawHour === 24 ? 0 : rawHour
  const minute = Number.parseInt(map.minute ?? '0', 10)
  const weekday = WEEKDAY_MAP[(map.weekday ?? 'sun').toLowerCase().slice(0, 3)] ?? 0

  return {
    dateStr: `${map.year}-${map.month}-${map.day}`,
    weekday,
    hour,
    minute,
  }
}

async function getMetaLastDate(
  projectId: string,
  accessToken: string,
  ownerUid: string,
  docName: string,
  fetcher: typeof fetch,
): Promise<string | null> {
  const url = `${firestoreBaseUrl(projectId)}/users/${ownerUid}/meta/${docName}`
  const res = await fetcher(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (!res.ok) return null
  const doc = (await res.json().catch(() => null)) as any
  if (!doc) return null
  const decoded = decodeFirestoreDoc(doc)
  return typeof decoded.lastDate === 'string' ? decoded.lastDate : null
}

async function setMetaLastDate(
  projectId: string,
  accessToken: string,
  ownerUid: string,
  docName: string,
  dateStr: string,
  nowMs: number,
  fetcher: typeof fetch,
): Promise<void> {
  const url = `${firestoreBaseUrl(projectId)}/users/${ownerUid}/meta/${docName}`
  await fetcher(url, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      fields: encodeFirestoreFields({
        lastDate: dateStr,
        updatedAtMs: nowMs,
      }),
    }),
  })
}

async function fetchHubFileText(
  repo: string,
  path: string,
  token: string,
  fetcher: typeof fetch,
): Promise<string | null> {
  if (!token) return null
  const res = await fetcher(`${GITHUB_API_BASE}/repos/${repo}/contents/${path}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github.raw+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'meu-treino-worker',
    },
  })
  if (!res.ok) return null
  return await res.text()
}

async function countHubNotes(
  repo: string,
  token: string,
  fetcher: typeof fetch,
): Promise<number> {
  if (!token) return 0
  const res = await fetcher(`${GITHUB_API_BASE}/repos/${repo}/contents/notas`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'meu-treino-worker',
    },
  })
  if (!res.ok) return 0
  const items = (await res.json().catch(() => [])) as Array<{ type?: string; name?: string }>
  if (!Array.isArray(items)) return 0
  return items.filter((i) => i.type === 'file' && i.name?.endsWith('.md')).length
}

async function sendOwnerPush(
  projectId: string,
  accessToken: string,
  ownerUid: string,
  title: string,
  body: string,
  newsId: string,
  fetcher: typeof fetch,
): Promise<number> {
  const allTokens = await listFcmTokens(projectId, accessToken, fetcher)
  const ownerTokens = allTokens.filter((t) => t.uid === ownerUid)
  let sent = 0
  for (const tokenDoc of ownerTokens) {
    const res = await sendFcmNotificationToToken(
      projectId,
      accessToken,
      tokenDoc,
      {
        title,
        body,
        url: 'https://ianrtaniguchi.github.io/meu-treino/',
        route: 'assistente',
        newsId,
      },
      fetcher,
    )
    if (res.ok) sent++
  }
  return sent
}

export async function runDailyAutomationsCron(
  env: DailyAutomationsEnv,
  deps: {
    fetcher?: typeof fetch
    nowMs?: number
    listTodayEvents?: (dateStr: string) => Promise<Array<{ summary?: string; start?: string }>>
  } = {},
): Promise<{ morningRan: boolean; weeklyReviewRan: boolean }> {
  const fetcher = deps.fetcher ?? fetch
  const nowMs = deps.nowMs ?? Date.now()
  const ownerUid = (env.OWNER_UID ?? '').trim()
  if (!ownerUid || !env.FCM_SERVICE_ACCOUNT?.trim()) {
    return { morningRan: false, weeklyReviewRan: false }
  }

  const sp = getSaoPauloTimeParts(nowMs)
  const isMorningWindow = sp.hour === 7 && sp.minute < 20
  const isWeeklyWindow = sp.weekday === 0 && sp.hour === 19 && sp.minute < 20
  if (!isMorningWindow && !isWeeklyWindow) {
    return { morningRan: false, weeklyReviewRan: false }
  }

  const projectId = (env.FIREBASE_PROJECT_ID ?? 'meu-treino-2007').trim() || 'meu-treino-2007'
  const sa = parseServiceAccountSecret(env.FCM_SERVICE_ACCOUNT, projectId)
  const accessToken = await getServiceAccountAccessToken(sa, fetcher, nowMs)
  const hubToken = (env.GITHUB_HUB_TOKEN || env.GITHUB_TOKEN || '').trim()
  const hubRepo = (env.GITHUB_HUB_REPO || HUB_IA_DEFAULT_REPO).trim() || HUB_IA_DEFAULT_REPO

  let morningRan = false
  let weeklyReviewRan = false

  if (isMorningWindow) {
    const lastDate = await getMetaLastDate(projectId, accessToken, ownerUid, 'dailyBriefing', fetcher)
    if (lastDate !== sp.dateStr) {
      const events = deps.listTodayEvents
        ? await deps.listTodayEvents(sp.dateStr).catch(() => [])
        : []
      const inboxRaw = await fetchHubFileText(hubRepo, 'inbox.md', hubToken, fetcher)
      const pendingInbox = inboxRaw
        ? inboxRaw
            .split('\n')
            .filter((l) => l.includes('[não confirmado]'))
            .map((l) => l.replace(/^-\s*/, '').trim())
        : []

      let bodyText =
        events.length > 0
          ? `Bom dia, senhor. Hoje você tem ${events.length} compromisso(s): ${events
              .slice(0, 3)
              .map((e) => e.summary || 'Evento')
              .join(', ')}.`
          : 'Bom dia, senhor. Agenda livre hoje.'
      if (pendingInbox.length > 0) {
        bodyText += ` Há ${pendingInbox.length} item(ns) na inbox do hub-ia.`
      }

      if (env.GROQ_API_KEY?.trim()) {
        try {
          const groqRes = await fetcher('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${env.GROQ_API_KEY.trim()}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              model: (env.GROQ_MODEL ?? 'llama-3.3-70b-versatile').trim(),
              max_tokens: 180,
              temperature: 0.4,
              messages: [
                {
                  role: 'system',
                  content:
                    'Você é Jarvis. Escreva um briefing matinal curto (máximo 220 caracteres) em português para notificação push no celular, chamando Ian de "senhor".',
                },
                {
                  role: 'user',
                  content: `Data: ${sp.dateStr}\nEventos de hoje: ${JSON.stringify(events)}\nItens na inbox: ${JSON.stringify(pendingInbox)}`,
                },
              ],
            }),
          })
          if (groqRes.ok) {
            const groqData = (await groqRes.json()) as any
            const generated = groqData?.choices?.[0]?.message?.content?.trim()
            if (generated) bodyText = generated.slice(0, 260)
          }
        } catch {
          // usa fallback determinístico
        }
      }

      await sendOwnerPush(
        projectId,
        accessToken,
        ownerUid,
        'Jarvis — Briefing Matinal',
        bodyText,
        `briefing-${sp.dateStr}`,
        fetcher,
      )
      await setMetaLastDate(projectId, accessToken, ownerUid, 'dailyBriefing', sp.dateStr, nowMs, fetcher)
      morningRan = true
    }
  }

  if (isWeeklyWindow && hubToken) {
    const lastDate = await getMetaLastDate(projectId, accessToken, ownerUid, 'weeklyHubReview', fetcher)
    if (lastDate !== sp.dateStr) {
      const [inboxRaw, notesCount] = await Promise.all([
        fetchHubFileText(hubRepo, 'inbox.md', hubToken, fetcher),
        countHubNotes(hubRepo, hubToken, fetcher),
      ])
      const unconfirmedCount = inboxRaw
        ? inboxRaw.split('\n').filter((l) => l.includes('[não confirmado]')).length
        : 0

      if (unconfirmedCount > 0 || notesCount > 0) {
        await sendOwnerPush(
          projectId,
          accessToken,
          ownerUid,
          'Revisão semanal — hub-ia',
          `Senhor, há ${unconfirmedCount} item(ns) na inbox e ${notesCount} nota(s) em notas/ aguardando organização no Obsidian.`,
          `hub-review-${sp.dateStr}`,
          fetcher,
        )
      }
      await setMetaLastDate(projectId, accessToken, ownerUid, 'weeklyHubReview', sp.dateStr, nowMs, fetcher)
      weeklyReviewRan = true
    }
  }

  return { morningRan, weeklyReviewRan }
}
