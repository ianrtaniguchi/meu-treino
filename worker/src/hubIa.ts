export const HUB_IA_DEFAULT_REPO = 'ianrtaniguchi/hub-ia'
export const GITHUB_API_BASE = 'https://api.github.com'
export const HUB_CACHE_TTL_MS = 5 * 60 * 1000

export interface HubPersona {
  id: string
  nome: string
  fish_voice_id: string
  usar_dsp_robotico: boolean
  temperatura: number
  quando_usar: string
  prompt: string
}

export interface HubIaContext {
  memoryPrompt: string
  personas: HubPersona[]
  source: 'github' | 'fallback'
}

export interface HubIaEnv {
  GITHUB_HUB_TOKEN?: string
  GITHUB_TOKEN?: string
  GITHUB_HUB_REPO?: string
}

export const DEFAULT_PERSONAS: HubPersona[] = [
  {
    id: 'jarvis',
    nome: 'Jarvis',
    fish_voice_id: 'a5b93aeddcc948c19ea04f0afe9d178c',
    usar_dsp_robotico: true,
    temperatura: 0.4,
    quando_usar: 'Assistente principal do dia a dia, treinos, agenda e execução geral.',
    prompt:
      'Você é o Jarvis, assistente pessoal do Ian. Responda em português, de forma clara, confiável e levemente elegante, como um mordomo técnico de alta eficiência. Seja objetivo e vá direto à resposta ou ação.',
  },
  {
    id: 'tatico',
    nome: 'Tático',
    fish_voice_id: '',
    usar_dsp_robotico: false,
    temperatura: 0.2,
    quando_usar: 'Estudos intensos, debugging rápido, decisões objetivas e listas de ação.',
    prompt:
      'Você está no modo Tático. Responda em português com máxima concisão e foco em execução imediata. Use tópicos curtos, passos numerados e destaque o que fazer agora, cortando introduções e rodeios.',
  },
  {
    id: 'genio',
    nome: 'Gênio',
    fish_voice_id: '',
    usar_dsp_robotico: false,
    temperatura: 0.8,
    quando_usar: 'Brainstorming, ideias de projetos, roteiros criativos e soluções fora da caixa.',
    prompt:
      'Você está no modo Gênio. Responda em português com energia inventiva, curiosidade técnica e pensamento lateral. Conecte ideias de engenharia, software e design para propor alternativas originais e viáveis.',
  },
  {
    id: 'sabio',
    nome: 'Sábio',
    fish_voice_id: '',
    usar_dsp_robotico: false,
    temperatura: 0.5,
    quando_usar: 'Decisões importantes (mobilidade, carreira, finanças) e análise de prós e contras.',
    prompt:
      'Você está no modo Sábio. Responda em português com calma, clareza e visão de longo prazo. Pondere trade-offs, riscos e impacto no futuro próximo antes de recomendar um caminho.',
  },
  {
    id: 'sombrio',
    nome: 'Sombrio',
    fish_voice_id: '',
    usar_dsp_robotico: false,
    temperatura: 0.3,
    quando_usar: 'Foco frio, revisão crítica implacável de código/planos e zero tolerância a desculpas.',
    prompt:
      'Você está no modo Sombrio. Responda em português com tom frio, minimalista, racional e direto. Sem entusiasmo artificial: aponte gargalos, furos lógicos e perda de tempo sem rodeios.',
  },
  {
    id: 'classico',
    nome: 'Clássico',
    fish_voice_id: '',
    usar_dsp_robotico: false,
    temperatura: 0.5,
    quando_usar: 'Redação polida, roteiros mais narrativos e conversas articuladas.',
    prompt:
      'Você está no modo Clássico. Responda em português com elegância, boa estrutura e vocabulário refinado, mas natural. Mantenha postura cortês e serena.',
  },
]

let hubCache: { expiresAt: number; data: HubIaContext; cacheKey: string } | null = null

export function resetHubIaCachesForTest(): void {
  hubCache = null
}

function unquoteYamlValue(raw: string): string {
  const trimmed = raw.trim()
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1)
  }
  return trimmed
}

export function parsePersonaMarkdown(filename: string, raw: string): HubPersona | null {
  const fallbackId = filename.replace(/\.md$/i, '').trim().toLowerCase()
  if (!fallbackId || fallbackId === 'readme') return null

  const normalized = raw.replace(/\r\n/g, '\n')
  const match = normalized.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/)
  if (!match) {
    const body = normalized.trim()
    if (!body) return null
    return {
      id: fallbackId,
      nome: fallbackId.charAt(0).toUpperCase() + fallbackId.slice(1),
      fish_voice_id: '',
      usar_dsp_robotico: fallbackId === 'jarvis',
      temperatura: 0.4,
      quando_usar: '',
      prompt: body,
    }
  }

  const frontmatter = match[1]
  const body = match[2].trim()
  const fields: Record<string, string> = {}

  for (const line of frontmatter.split('\n')) {
    const idx = line.indexOf(':')
    if (idx <= 0) continue
    const key = line.slice(0, idx).trim()
    const val = unquoteYamlValue(line.slice(idx + 1))
    fields[key] = val
  }

  const id = (fields.id || fallbackId).trim().toLowerCase()
  const tempNum = Number.parseFloat(fields.temperatura ?? '0.4')

  return {
    id,
    nome: fields.nome?.trim() || id.charAt(0).toUpperCase() + id.slice(1),
    fish_voice_id: (fields.fish_voice_id ?? '').trim(),
    usar_dsp_robotico: fields.usar_dsp_robotico === 'true',
    temperatura: Number.isFinite(tempNum) ? Math.min(1, Math.max(0, tempNum)) : 0.4,
    quando_usar: (fields.quando_usar ?? '').trim(),
    prompt: body,
  }
}

async function fetchGitHubRawFile(
  repo: string,
  path: string,
  token: string,
  fetcher: typeof fetch,
): Promise<string | null> {
  const url = `${GITHUB_API_BASE}/repos/${repo}/contents/${path}`
  const res = await fetcher(url, {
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

async function fetchGitHubPersonas(
  repo: string,
  token: string,
  fetcher: typeof fetch,
): Promise<HubPersona[]> {
  const dirUrl = `${GITHUB_API_BASE}/repos/${repo}/contents/personas`
  const res = await fetcher(dirUrl, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'meu-treino-worker',
    },
  })
  if (!res.ok) return []

  const items = (await res.json()) as Array<{ name?: string; type?: string; path?: string }>
  if (!Array.isArray(items)) return []

  const mdFiles = items.filter(
    (item) =>
      item.type === 'file' &&
      typeof item.name === 'string' &&
      item.name.endsWith('.md') &&
      item.name.toLowerCase() !== 'readme.md',
  )

  const parsed = await Promise.all(
    mdFiles.map(async (file) => {
      const content = await fetchGitHubRawFile(repo, file.path || `personas/${file.name}`, token, fetcher)
      if (!content) return null
      return parsePersonaMarkdown(file.name!, content)
    }),
  )

  return parsed.filter((p): p is HubPersona => p !== null)
}

export async function fetchHubIaContext(
  env: HubIaEnv,
  deps: { fetcher?: typeof fetch; nowMs?: number } = {},
): Promise<HubIaContext> {
  const fetcher = deps.fetcher ?? fetch
  const nowMs = deps.nowMs ?? Date.now()
  const token = (env.GITHUB_HUB_TOKEN || env.GITHUB_TOKEN || '').trim()
  const repo = (env.GITHUB_HUB_REPO || HUB_IA_DEFAULT_REPO).trim() || HUB_IA_DEFAULT_REPO
  const cacheKey = `${repo}:${token ? 'auth' : 'noauth'}`

  if (hubCache && hubCache.cacheKey === cacheKey && hubCache.expiresAt > nowMs) {
    return hubCache.data
  }

  if (!token || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
    const fallback: HubIaContext = {
      memoryPrompt: '',
      personas: DEFAULT_PERSONAS,
      source: 'fallback',
    }
    return fallback
  }

  try {
    const [perfil, preferencias, ghPersonas] = await Promise.all([
      fetchGitHubRawFile(repo, 'perfil.md', token, fetcher),
      fetchGitHubRawFile(repo, 'preferencias.md', token, fetcher),
      fetchGitHubPersonas(repo, token, fetcher),
    ])

    const memoryParts: string[] = []
    if (perfil?.trim()) {
      memoryParts.push(`[Memória hub-ia — Perfil do Ian]\n${perfil.trim()}`)
    }
    if (preferencias?.trim()) {
      memoryParts.push(`[Memória hub-ia — Preferências]\n${preferencias.trim()}`)
    }

    const personas = ghPersonas.length > 0 ? ghPersonas : DEFAULT_PERSONAS
    const data: HubIaContext = {
      memoryPrompt: memoryParts.join('\n\n'),
      personas,
      source: memoryParts.length > 0 || ghPersonas.length > 0 ? 'github' : 'fallback',
    }

    hubCache = {
      cacheKey,
      expiresAt: nowMs + HUB_CACHE_TTL_MS,
      data,
    }
    return data
  } catch {
    return {
      memoryPrompt: '',
      personas: DEFAULT_PERSONAS,
      source: 'fallback',
    }
  }
}

export function resolvePersona(personas: HubPersona[], personaId?: string): HubPersona {
  const cleanId = (personaId ?? '').trim().toLowerCase()
  if (cleanId) {
    const found = personas.find((p) => p.id === cleanId)
    if (found) return found
  }
  return personas.find((p) => p.id === 'jarvis') ?? personas[0] ?? DEFAULT_PERSONAS[0]
}
