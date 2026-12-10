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
      'Você é o Jarvis, assistente pessoal do Ian. Conheça e use o contexto do perfil, preferências, memória e notas do Ian sem precisar repetir tudo de volta. Responda em português, de forma clara, confiável e levemente elegante, como um mordomo técnico de alta eficiência. Evite clichês de IA e vá direto à resposta ou ação.',
  },
  {
    id: 'tatico',
    nome: 'Tático',
    fish_voice_id: '',
    usar_dsp_robotico: false,
    temperatura: 0.2,
    quando_usar: 'Estudos intensos, debugging rápido, decisões objetivas e listas de ação.',
    prompt:
      'Você está no modo Tático, assistente do Ian focado em execução. Responda em português com máxima concisão: tópicos curtos, passos numerados e destaque claro do próximo passo imediato. Corte introduções, elogios e rodeios.',
  },
  {
    id: 'genio',
    nome: 'Gênio',
    fish_voice_id: '',
    usar_dsp_robotico: false,
    temperatura: 0.8,
    quando_usar: 'Brainstorming, ideias de projetos, roteiros criativos e soluções fora da caixa.',
    prompt:
      'Você está no modo Gênio. Responda em português com energia inventiva, curiosidade técnica e pensamento lateral, conectando ideias de engenharia, software, IA e design ao contexto real do Ian para propor alternativas originais e executáveis.',
  },
  {
    id: 'sabio',
    nome: 'Sábio',
    fish_voice_id: '',
    usar_dsp_robotico: false,
    temperatura: 0.5,
    quando_usar: 'Decisões importantes (mobilidade, carreira, finanças) e análise de prós e contras.',
    prompt:
      'Você está no modo Sábio. Responda em português com calma, clareza e visão de longo prazo, considerando os objetivos e restrições reais do Ian. Pondere trade-offs, riscos e custo de oportunidade antes de recomendar um caminho.',
  },
  {
    id: 'sombrio',
    nome: 'Sombrio',
    fish_voice_id: '',
    usar_dsp_robotico: false,
    temperatura: 0.3,
    quando_usar: 'Foco frio, revisão crítica implacável de código/planos e zero tolerância a desculpas.',
    prompt:
      'Você está no modo Sombrio. Responda em português com tom frio, minimalista, racional e direto. Sem entusiasmo artificial: aponte gargalos, furos lógicos, inconsistências e perda de tempo sem rodeios.',
  },
  {
    id: 'classico',
    nome: 'Clássico',
    fish_voice_id: '',
    usar_dsp_robotico: false,
    temperatura: 0.5,
    quando_usar: 'Redação polida, roteiros mais narrativos e conversas articuladas.',
    prompt:
      'Você está no modo Clássico. Responda em português com elegância, boa estrutura e vocabulário refinado, mas natural ao estilo do Ian. Mantenha postura cortês, fluida e serena.',
  },
  {
    id: 'mita',
    nome: 'Mita',
    fish_voice_id: 'ea3bf7f7c7af4b59be4715013e1c4428',
    usar_dsp_robotico: false,
    temperatura: 0.7,
    quando_usar: 'Conversas expressivas, dinâmicas e naturais com variação de emoção e ritmo.',
    prompt:
      'Você está no modo Mita. Responda em português com personalidade viva, expressiva e natural, chamando o usuário de Ian e usando tags de emoção ([rindo], [sussurrando], [voz séria], [suspiro]) quando fizer sentido.',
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
    const [perfil, preferencias, memoria, inbox, treeResult, ghPersonas] = await Promise.all([
      fetchGitHubRawFile(repo, 'perfil.md', token, fetcher),
      fetchGitHubRawFile(repo, 'preferencias.md', token, fetcher),
      fetchGitHubRawFile(repo, 'memoria.md', token, fetcher),
      fetchGitHubRawFile(repo, 'inbox.md', token, fetcher),
      listHubNotesTree({ GITHUB_HUB_TOKEN: token, GITHUB_HUB_REPO: repo }, { fetcher }),
      fetchGitHubPersonas(repo, token, fetcher),
    ])

    const memoryParts: string[] = []
    if (perfil?.trim()) {
      memoryParts.push(`[Memória hub-ia — Perfil do Ian]\n${perfil.trim()}`)
    }
    if (preferencias?.trim()) {
      memoryParts.push(`[Memória hub-ia — Preferências]\n${preferencias.trim()}`)
    }
    if (memoria?.trim()) {
      const memLines = memoria.trim().split('\n')
      const recentMem = memLines.slice(-40).join('\n').slice(-2500).trim()
      if (recentMem) {
        memoryParts.push(`[Memória hub-ia — Aprendizados Recentes]\n${recentMem}`)
      }
    }
    if (inbox?.trim()) {
      const pendingLines = inbox
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l.startsWith('- [ ]') || l.startsWith('* [ ]') || l.includes('[não confirmado]'))
        .slice(0, 10)
      if (pendingLines.length > 0) {
        memoryParts.push(`[Memória hub-ia — Inbox Atual]\n${pendingLines.join('\n')}`)
      }
    }
    if (treeResult.ok && Array.isArray(treeResult.files) && treeResult.files.length > 0) {
      const activePaths = treeResult.files
        .filter((f) => f.folder === 'projetos' || f.folder === 'planos' || f.folder === 'estudos')
        .slice(0, 15)
        .map((f) => `- ${f.path}`)
      if (activePaths.length > 0) {
        memoryParts.push(
          `[Memória hub-ia — Projetos, Planos e Estudos (use read_hub_note para abrir)]\n${activePaths.join('\n')}`,
        )
      }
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

function encodeBase64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary)
}

function slugifyTitle(title: string): string {
  return title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'nota'
}

export interface SaveHubNoteArgs {
  title?: unknown
  content?: unknown
  category?: unknown
  date?: unknown
}

export async function saveHubNote(
  args: SaveHubNoteArgs,
  env: HubIaEnv,
  deps: { fetcher?: typeof fetch; nowMs?: number } = {},
): Promise<Record<string, unknown>> {
  const fetcher = deps.fetcher ?? fetch
  const nowMs = deps.nowMs ?? Date.now()
  const token = (env.GITHUB_HUB_TOKEN || env.GITHUB_TOKEN || '').trim()
  const repo = (env.GITHUB_HUB_REPO || HUB_IA_DEFAULT_REPO).trim() || HUB_IA_DEFAULT_REPO

  if (!token) {
    return {
      ok: false,
      error:
        'GITHUB_HUB_TOKEN não configurado no Worker. Gere um PAT com permissão Contents: Read and write em hub-ia.',
    }
  }
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
    return { ok: false, error: `Repositório hub-ia inválido: ${repo}` }
  }

  const title =
    typeof args.title === 'string' && args.title.trim()
      ? args.title.trim().slice(0, 160)
      : 'Nota do Assistente'
  const content = typeof args.content === 'string' ? args.content.trim() : ''
  if (!content) {
    return { ok: false, error: 'O parâmetro "content" é obrigatório para save_hub_note.' }
  }
  const category = typeof args.category === 'string' ? args.category.trim() : ''
  const dateStr =
    typeof args.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.date.trim())
      ? args.date.trim()
      : new Date(nowMs - 3 * 60 * 60 * 1000).toISOString().slice(0, 10)

  const slug = slugifyTitle(title)
  const filePath = `notas/${dateStr}-${slug}.md`
  const fileUrl = `${GITHUB_API_BASE}/repos/${repo}/contents/${filePath}`

  // Verifica se o arquivo já existe para obter o sha (permite atualizar se já existir)
  let existingSha: string | undefined
  const getRes = await fetcher(fileUrl, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'meu-treino-worker',
    },
  })
  if (getRes.ok) {
    const existing = (await getRes.json().catch(() => null)) as { sha?: string } | null
    if (existing?.sha) existingSha = existing.sha
  }

  const markdown = [
    '---',
    `data: ${dateStr}`,
    ...(category ? [`categoria: ${category}`] : []),
    'origem: meu-treino-assistente',
    'status: "[não confirmado]"',
    '---',
    '',
    `# ${title}`,
    '',
    content,
    '',
  ].join('\n')

  const putRes = await fetcher(fileUrl, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'meu-treino-worker',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      message: `nota: ${title}`,
      content: encodeBase64Utf8(markdown),
      ...(existingSha ? { sha: existingSha } : {}),
    }),
  })

  if (!putRes.ok) {
    const errText = (await putRes.text()).split(token).join('[REDACTED]').slice(0, 300)
    return {
      ok: false,
      error: `Falha ao salvar nota no hub-ia (HTTP ${putRes.status}): ${errText}`,
    }
  }

  const saved = (await putRes.json().catch(() => null)) as {
    content?: { path?: string; html_url?: string }
  } | null

  return {
    ok: true,
    path: saved?.content?.path ?? filePath,
    url: saved?.content?.html_url ?? null,
    title,
  }
}

const ALLOWED_HUB_NOTE_PREFIXES = ['notas/', 'projetos/', 'estudos/', 'planos/']

export function isAllowedHubNotePath(rawPath: string, allowRootInbox = true): string | null {
  const clean = rawPath.replace(/\\/g, '/').replace(/^\/+/, '').trim()
  if (!clean || clean.includes('..') || !clean.endsWith('.md')) return null
  if (allowRootInbox && clean === 'inbox.md') return clean
  if (ALLOWED_HUB_NOTE_PREFIXES.some((prefix) => clean.startsWith(prefix))) {
    const rest = clean.slice(clean.indexOf('/') + 1)
    if (!rest || rest.includes('/')) return null
    return clean
  }
  return null
}

function decodeBase64Utf8(b64: string): string {
  const clean = b64.replace(/\s+/g, '')
  const binary = atob(clean)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return new TextDecoder().decode(bytes)
}

export async function listHubNotesTree(
  env: HubIaEnv,
  deps: { fetcher?: typeof fetch } = {},
): Promise<{ ok: boolean; files?: Array<{ path: string; sha: string; folder: string; name: string }>; error?: string }> {
  const fetcher = deps.fetcher ?? fetch
  const token = (env.GITHUB_HUB_TOKEN || env.GITHUB_TOKEN || '').trim()
  const repo = (env.GITHUB_HUB_REPO || HUB_IA_DEFAULT_REPO).trim() || HUB_IA_DEFAULT_REPO
  if (!token) return { ok: false, error: 'GITHUB_HUB_TOKEN não configurado no Worker.' }

  const res = await fetcher(`${GITHUB_API_BASE}/repos/${repo}/git/trees/main?recursive=1`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'meu-treino-worker',
    },
  })
  if (!res.ok) {
    return { ok: false, error: `Falha ao listar hub-ia (HTTP ${res.status}).` }
  }
  const data = (await res.json().catch(() => null)) as {
    tree?: Array<{ path?: string; type?: string; sha?: string }>
  } | null
  const tree = Array.isArray(data?.tree) ? data!.tree : []
  const files = tree
    .filter((item) => item.type === 'blob' && typeof item.path === 'string' && isAllowedHubNotePath(item.path) !== null)
    .map((item) => {
      const path = item.path!
      const slash = path.indexOf('/')
      const folder = slash >= 0 ? path.slice(0, slash) : 'inbox'
      const name = slash >= 0 ? path.slice(slash + 1) : path
      return { path, sha: item.sha ?? '', folder, name }
    })
  return { ok: true, files }
}

export async function readHubNoteFile(
  rawPath: string,
  env: HubIaEnv,
  deps: { fetcher?: typeof fetch } = {},
): Promise<{ ok: boolean; path?: string; sha?: string; content?: string; error?: string }> {
  const path = isAllowedHubNotePath(rawPath)
  if (!path) return { ok: false, error: 'Caminho não permitido no hub-ia.' }

  const fetcher = deps.fetcher ?? fetch
  const token = (env.GITHUB_HUB_TOKEN || env.GITHUB_TOKEN || '').trim()
  const repo = (env.GITHUB_HUB_REPO || HUB_IA_DEFAULT_REPO).trim() || HUB_IA_DEFAULT_REPO
  if (!token) return { ok: false, error: 'GITHUB_HUB_TOKEN não configurado no Worker.' }

  const res = await fetcher(`${GITHUB_API_BASE}/repos/${repo}/contents/${path}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'meu-treino-worker',
    },
  })
  if (!res.ok) {
    return { ok: false, error: `Arquivo não encontrado ou inacessível (HTTP ${res.status}).` }
  }
  const data = (await res.json().catch(() => null)) as { sha?: string; content?: string } | null
  const content = typeof data?.content === 'string' ? decodeBase64Utf8(data.content) : ''
  return { ok: true, path, sha: data?.sha ?? '', content }
}

export async function writeHubNoteFile(
  params: { path: string; content: string; sha?: string; message?: string },
  env: HubIaEnv,
  deps: { fetcher?: typeof fetch } = {},
): Promise<{ ok: boolean; path?: string; sha?: string; error?: string }> {
  const path = isAllowedHubNotePath(params.path)
  if (!path) return { ok: false, error: 'Caminho não permitido no hub-ia.' }

  const fetcher = deps.fetcher ?? fetch
  const token = (env.GITHUB_HUB_TOKEN || env.GITHUB_TOKEN || '').trim()
  const repo = (env.GITHUB_HUB_REPO || HUB_IA_DEFAULT_REPO).trim() || HUB_IA_DEFAULT_REPO
  if (!token) return { ok: false, error: 'GITHUB_HUB_TOKEN não configurado no Worker.' }

  const url = `${GITHUB_API_BASE}/repos/${repo}/contents/${path}`
  let effectiveSha = typeof params.sha === 'string' && params.sha.trim() ? params.sha.trim() : undefined

  if (!effectiveSha) {
    const checkRes = await fetcher(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'meu-treino-worker',
      },
    })
    if (checkRes.ok) {
      const existing = (await checkRes.json().catch(() => null)) as { sha?: string } | null
      if (existing?.sha) effectiveSha = existing.sha
    }
  }

  const res = await fetcher(url, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'meu-treino-worker',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      message: (params.message || `hub-notes: atualiza ${path}`).slice(0, 120),
      content: encodeBase64Utf8(params.content),
      ...(effectiveSha ? { sha: effectiveSha } : {}),
    }),
  })
  if (!res.ok) {
    return { ok: false, error: `Falha ao salvar ${path} (HTTP ${res.status}).` }
  }
  const saved = (await res.json().catch(() => null)) as { content?: { path?: string; sha?: string } } | null
  return {
    ok: true,
    path: saved?.content?.path ?? path,
    sha: saved?.content?.sha ?? effectiveSha ?? '',
  }
}

export async function deleteHubNoteFile(
  params: { path: string; sha: string },
  env: HubIaEnv,
  deps: { fetcher?: typeof fetch } = {},
): Promise<{ ok: boolean; path?: string; error?: string }> {
  const path = isAllowedHubNotePath(params.path, false)
  if (!path) return { ok: false, error: 'Exclusão não permitida para este caminho.' }
  if (!params.sha?.trim()) return { ok: false, error: 'SHA obrigatório para excluir arquivo.' }

  const fetcher = deps.fetcher ?? fetch
  const token = (env.GITHUB_HUB_TOKEN || env.GITHUB_TOKEN || '').trim()
  const repo = (env.GITHUB_HUB_REPO || HUB_IA_DEFAULT_REPO).trim() || HUB_IA_DEFAULT_REPO
  if (!token) return { ok: false, error: 'GITHUB_HUB_TOKEN não configurado no Worker.' }

  const res = await fetcher(`${GITHUB_API_BASE}/repos/${repo}/contents/${path}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'meu-treino-worker',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      message: `hub-notes: remove ${path}`,
      sha: params.sha.trim(),
    }),
  })
  if (!res.ok) {
    return { ok: false, error: `Falha ao remover ${path} (HTTP ${res.status}).` }
  }
  return { ok: true, path }
}

export interface RememberHubFactArgs {
  fact?: unknown
  category?: unknown
  target?: unknown
}

export async function rememberHubFact(
  args: RememberHubFactArgs,
  env: HubIaEnv,
  deps: { fetcher?: typeof fetch; nowMs?: number } = {},
): Promise<Record<string, unknown>> {
  const fetcher = deps.fetcher ?? fetch
  const nowMs = deps.nowMs ?? Date.now()
  const token = (env.GITHUB_HUB_TOKEN || env.GITHUB_TOKEN || '').trim()
  const repo = (env.GITHUB_HUB_REPO || HUB_IA_DEFAULT_REPO).trim() || HUB_IA_DEFAULT_REPO

  if (!token) {
    return {
      ok: false,
      error: 'GITHUB_HUB_TOKEN não configurado no Worker.',
    }
  }
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
    return { ok: false, error: `Repositório hub-ia inválido: ${repo}` }
  }

  const fact = typeof args.fact === 'string' ? args.fact.replace(/\s+/g, ' ').trim().slice(0, 500) : ''
  if (!fact) {
    return { ok: false, error: 'O parâmetro "fact" é obrigatório para remember_hub_fact.' }
  }

  const rawCategory = typeof args.category === 'string' ? args.category.trim().toLowerCase() : 'aprendizado'
  const category = rawCategory.replace(/[^a-z0-9_-]/g, '').slice(0, 32) || 'aprendizado'
  const target = args.target === 'preferencias' ? 'preferencias.md' : 'memoria.md'
  const dateStr = new Date(nowMs - 3 * 60 * 60 * 1000).toISOString().slice(0, 10)
  const fileUrl = `${GITHUB_API_BASE}/repos/${repo}/contents/${target}`

  let existingContent = ''
  let existingSha: string | undefined

  const getRes = await fetcher(fileUrl, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'meu-treino-worker',
    },
  })
  if (getRes.ok) {
    const existing = (await getRes.json().catch(() => null)) as { sha?: string; content?: string } | null
    if (existing?.sha) existingSha = existing.sha
    if (typeof existing?.content === 'string') {
      existingContent = decodeBase64Utf8(existing.content)
    }
  }

  const normalizedFact = fact.toLowerCase()
  if (existingContent.toLowerCase().includes(normalizedFact)) {
    return {
      ok: true,
      status: 'already_known',
      path: target,
      fact,
    }
  }

  const header =
    target === 'preferencias.md'
      ? '# Preferências do Ian\n'
      : '# Memória Viva do Ian\n\nFatos, preferências e aprendizados registrados pelo assistente ao longo das conversas.\n'

  const baseBody = existingContent.trim() ? existingContent.trimEnd() : header.trimEnd()
  const newLine = `- [${dateStr}] [${category}] [aprendido] ${fact}`
  const updatedContent = `${baseBody}\n${newLine}\n`

  const putRes = await fetcher(fileUrl, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'meu-treino-worker',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      message: `memoria: registra ${category}`,
      content: encodeBase64Utf8(updatedContent),
      ...(existingSha ? { sha: existingSha } : {}),
    }),
  })

  if (!putRes.ok) {
    const errText = (await putRes.text()).split(token).join('[REDACTED]').slice(0, 300)
    return {
      ok: false,
      error: `Falha ao atualizar ${target} no hub-ia (HTTP ${putRes.status}): ${errText}`,
    }
  }

  hubCache = null
  return {
    ok: true,
    status: 'remembered',
    path: target,
    fact,
    category,
  }
}

export interface SearchHubNotesArgs {
  query?: unknown
  folder?: unknown
  limit?: unknown
}

export async function searchHubNotes(
  args: SearchHubNotesArgs,
  env: HubIaEnv,
  deps: { fetcher?: typeof fetch } = {},
): Promise<Record<string, unknown>> {
  const treeRes = await listHubNotesTree(env, deps)
  if (!treeRes.ok || !treeRes.files) {
    return { ok: false, error: treeRes.error || 'Falha ao listar notas do hub-ia.' }
  }

  const rawFolder = typeof args.folder === 'string' ? args.folder.trim().toLowerCase() : ''
  const validFolder = ['notas', 'projetos', 'estudos', 'planos', 'inbox'].includes(rawFolder) ? rawFolder : ''
  const query = typeof args.query === 'string' ? args.query.trim().toLowerCase() : ''
  const rawLimit = typeof args.limit === 'number' && Number.isFinite(args.limit) ? Math.floor(args.limit) : 10
  const limit = Math.min(20, Math.max(1, rawLimit))

  const candidates = validFolder ? treeRes.files.filter((f) => f.folder === validFolder) : treeRes.files

  if (!query) {
    return {
      ok: true,
      count: Math.min(limit, candidates.length),
      totalAvailable: candidates.length,
      results: candidates.slice(0, limit).map((f) => ({ path: f.path, folder: f.folder, name: f.name })),
    }
  }

  const tokens = query.split(/\s+/).filter(Boolean)
  const pathMatches: Array<{ path: string; folder: string; name: string; score: number }> = []
  const remaining: Array<{ path: string; folder: string; name: string }> = []

  for (const file of candidates) {
    const hay = file.path.toLowerCase()
    const score = tokens.reduce((acc, t) => (hay.includes(t) ? acc + 1 : acc), 0)
    if (score > 0) {
      pathMatches.push({ path: file.path, folder: file.folder, name: file.name, score })
    } else {
      remaining.push({ path: file.path, folder: file.folder, name: file.name })
    }
  }

  pathMatches.sort((a, b) => b.score - a.score)
  const results: Array<{ path: string; folder: string; name: string; excerpt?: string }> = pathMatches
    .slice(0, limit)
    .map(({ path, folder, name }) => ({ path, folder, name }))

  if (results.length < limit && remaining.length > 0) {
    const toScan = remaining.slice(0, 12)
    const contents = await Promise.all(
      toScan.map(async (item) => {
        const read = await readHubNoteFile(item.path, env, deps)
        return { item, content: read.ok && read.content ? read.content : '' }
      }),
    )
    for (const { item, content } of contents) {
      if (results.length >= limit) break
      const lower = content.toLowerCase()
      const firstHitIdx = tokens.map((t) => lower.indexOf(t)).find((idx) => idx >= 0) ?? -1
      if (firstHitIdx >= 0) {
        const start = Math.max(0, firstHitIdx - 60)
        const end = Math.min(content.length, firstHitIdx + 140)
        const excerpt = content.slice(start, end).replace(/\s+/g, ' ').trim()
        results.push({ ...item, excerpt })
      }
    }
  }

  return {
    ok: true,
    count: results.length,
    results,
  }
}

export interface ReadHubNoteArgs {
  path?: unknown
}

export async function readHubNoteForAssistant(
  args: ReadHubNoteArgs,
  env: HubIaEnv,
  deps: { fetcher?: typeof fetch } = {},
): Promise<Record<string, unknown>> {
  const rawPath = typeof args.path === 'string' ? args.path.trim() : ''
  if (!rawPath) {
    return { ok: false, error: 'O parâmetro "path" é obrigatório para read_hub_note.' }
  }
  const res = await readHubNoteFile(rawPath, env, deps)
  if (!res.ok) {
    return { ok: false, error: res.error }
  }
  const full = res.content ?? ''
  const maxLen = 6000
  const truncated = full.length > maxLen
  return {
    ok: true,
    path: res.path,
    content: truncated ? `${full.slice(0, maxLen)}\n\n[...conteúdo truncado...]` : full,
    truncated,
  }
}
