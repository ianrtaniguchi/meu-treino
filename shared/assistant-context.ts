export const CONTEXT_POLICY = {
  version: 1,
  pilotPersonas: ['mita', 'jarvis'] as readonly string[],
  maxToolRounds: 3,
  maxProviderCalls: 8,
  maxHistoryMessages: 24,
  maxToolCallsPerRound: 6,
  maxRememberedTurns: 12,
  budgets: {
    brief: { history: 540, recent: 4, memory: 240, result: 420 },
    continuity: { history: 2_400, recent: 10, memory: 880, result: 650 },
    data: { history: 1_100, recent: 6, memory: 420, result: 960 },
    complex: { history: 2_800, recent: 10, memory: 920, result: 1_400 },
  },
} as const

const DOMAINS = {
  treino: { read: ['get_weekly_summary', 'get_exercise_history', 'list_exercises_and_routines'], write: ['propose_routine'] },
  dieta: { read: ['get_diet_summary'], write: ['propose_meal'] },
  corpo: { read: ['get_body_evolution'], write: ['propose_body_weight'] },
  gastos: { read: ['get_expense_summary'], write: ['propose_expense'] },
  agenda: { read: ['listar_eventos'], write: ['criar_evento', 'editar_evento', 'apagar_evento'] },
  lembretes: { read: ['list_push_reminders'], write: ['create_push_reminder', 'cancel_push_reminder'] },
  faculdade: { read: ['list_faculty_deadlines'], write: ['create_faculty_deadline'] },
  pc: { read: ['check_pc_status', 'get_pc_task_status'], write: ['dispatch_pc_task', 'resume_pc_task', 'delegate_github_task'] },
  memoria: { read: ['search_hub_notes', 'read_hub_note'], write: ['save_hub_note', 'remember_hub_fact'] },
  personas: { read: [], write: ['tune_persona'] },
  dados_es: { read: ['search_dados_es', 'query_dados_es_resource'], write: [] },
} as const

type Domain = keyof typeof DOMAINS
export const RECOVERABLE_DOMAINS: readonly Domain[] = ['treino', 'dieta', 'corpo', 'dados_es']
const DOMAIN_WORDS: Record<Domain, RegExp> = {
  treino: /\b(treinos?|trein[eo]i|calistenia|rotina|exercicios?|series|repeticoes|volume|supino|agachamento|barra|pr|musculacao)\b/,
  dieta: /\b(dieta|alimentacao|refeic(?:ao|oes)|calorias?|macros?|proteina|almoco|jantar|cafe da manha|comi|lanch(?:e|ei))\b/,
  corpo: /\b(peso|pesei|pesando|medidas|cintura|quilos?|kg|evolucao corporal)\b/,
  gastos: /\b(gastos?|gastei|despesas?|orcamento|cartao|compra|financas|assinatura|paguei|reais)\b/,
  agenda: /\b(agenda|eventos?|compromissos?|calendario|reuniao|agende?|marque|convite)\b/,
  lembretes: /\b(lembretes?|notificacoes|push|me lembre|me lembra|me avise|me avisa)\b/,
  faculdade: /\b(faculdade|disciplinas?|prazos?|trabalhos? da faculdade|provas?|avaliacoes?|lista de atividades)\b/,
  pc: /\b(pc|windows|computador|github|copilot|fila|issue|log[s]?)\b|^(?:retomar|continuar)$/,
  memoria: /\b(notas?|anotacoes?|inbox|hub-ia|memorias?|projetos?|planos?|lembre de que|lembra que|lembra do)\b/,
  personas: /\b(persona[s]?|tom de voz|personalidade|jeito de falar|estilo de resposta|temperatura)\b/,
  dados_es: /\b(dados abertos|espirito santo|ceturb|governo estadual|dados publicos|portal da transparencia|transcol)\b/,
}
const LOOKUP = /\b(analisa\w*|analis[ei]|avali[ae]\w*|consult\w*|confir\w*|mostr\w*|list\w*|pesquis\w*|busc\w*|compar\w*|verifi\w*|vej[ao]|quanto[s]?|quais|melhorar|ultimo[s]?|semana|mes|historico|atual|resumo|evolucao|como (?:foi|esta|andam)|lembra)\b/
const PERSONAL = /\b(meu[s]?|minha[s]?|eu|registrei|fiz|comi|pesei|gastei|anotei)\b/
const WRITE = /\b(registr[ae]\w*|anot[ae]\w*|cri(?:e|ar|a)|salv[ae]\w*|adicion\w*|apag\w*|exclu\w*|edit\w*|cancel\w*|envi\w*|agend(?:e|ar)|marqu\w*|mont[ae]|proponha|atualiz\w*|execute|retome|deleg\w*|mude|ajuste|configure|calibre|me lembre|me lembra de|me avise|me avisa|continuar|retomar)\b/
const REFERS_BACK = /^(?:e\b|mas\b|na verdade\b|sim\b|aquele\b|aquela\b|isso\b|quanto\b)|\b(aquilo|anterior|que (?:eu|voce) (?:falei|falou|disse|mencionei|mencionou)|mesm[oa]|de novo|lembra do)\b/
const EMOTIONAL = /\b(sinto|sentindo|sentimento[s]?|saudade|medo|ansied\w*|triste\w*|sozinh\w*|machuc\w*|emoc\w*|desabaf\w*|angust\w*|dificil|chor\w*|preocup\w*|conversar|relacionamento|carinho|perd[ai])\b/
const EXPLICIT_PRIVATE: readonly Domain[] = ['gastos', 'agenda', 'lembretes', 'faculdade', 'pc', 'memoria', 'personas']
const STOP_WORDS = new Set('para como isto isso esse essa aquele aquela meus minha pelo pela voce sobre estou tenho quero foram hoje muito mais quando onde qual pode tambem entao mesmo parte'.split(' '))

export interface ContextMessage {
  role: string
  content?: unknown
}

export const normalizeContextText = (text: string) =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()

export function estimateContextTokens(text: string): number {
  return Math.ceil(text.length / 3.5)
}

function terms(text: string): Set<string> {
  return new Set((normalizeContextText(text).match(/[a-z0-9]{4,}/g) ?? []).filter((word) => !STOP_WORDS.has(word)))
}

function overlap(left: Set<string>, right: Set<string>) {
  return [...left].reduce((count, word) => count + Number(right.has(word)), 0)
}

export function usesAdaptiveContext(owner: boolean, persona: string | undefined, local: boolean): boolean {
  return owner && !local && CONTEXT_POLICY.pilotPersonas.includes(persona ?? 'jarvis')
}

export function planContext(text: string, history: readonly ContextMessage[]) {
  const normalized = normalizeContextText(text)
  const dependsOnHistory = REFERS_BACK.test(normalized)
  const recent = history.slice(-8).map((message) => String(message.content ?? '')).join(' ')
  const priorUserText = history.filter((message) => message.role === 'user').slice(-2)
    .map((message) => String(message.content ?? '')).join(' ')
  const emotional = EMOTIONAL.test(normalized) || (dependsOnHistory && EMOTIONAL.test(normalizeContextText(recent)))
  const selected = new Set<string>()
  const domains: Domain[] = []
  const candidates = Object.keys(DOMAINS) as Domain[]
  const clauses = normalized.split(/[;.!?\n]+|\be (?=(?:analisa|analise|consulta|consulte|registra|registre|compara|compare|cria|crie|mostra|mostre|liste|salve)\b)/)
  const write = WRITE.test(normalized)
  const lookup = LOOKUP.test(normalized)
  const prior = normalizeContextText(priorUserText)
  for (const domain of candidates) {
    const explicit = DOMAIN_WORDS[domain].test(normalized)
    const inherited = !EXPLICIT_PRIVATE.includes(domain) && dependsOnHistory && !emotional &&
      DOMAIN_WORDS[domain].test(prior) && (LOOKUP.test(prior) || PERSONAL.test(prior))
    if (!explicit && !inherited) continue
    const targetedWrite = write && (clauses.some((clause) => WRITE.test(clause) && DOMAIN_WORDS[domain].test(clause)) ||
      domain === 'pc' && /^(?:continuar|retomar)$/.test(normalized))
    const explicitAction = explicit && (targetedWrite || lookup || domain === 'dados_es')
    if (EXPLICIT_PRIVATE.includes(domain) && !explicitAction) continue
    if (!explicitAction && !inherited && (emotional || !PERSONAL.test(normalized))) continue
    domains.push(domain)
    const definition = DOMAINS[domain]
    for (const tool of definition.read) selected.add(tool)
    if (targetedWrite && explicit) for (const tool of definition.write) selected.add(tool)
  }

  const profile = domains.length > 1 || normalized.length > 700 || (emotional && domains.length)
    ? 'complex' : emotional || dependsOnHistory ? 'continuity' : domains.length ? 'data' : 'brief'
  const focusTerms = terms(text)
  const relatedTerms = dependsOnHistory || emotional ? terms(recent) : new Set<string>()
  return { budget: CONTEXT_POLICY.budgets[profile], profile, selected, domains, focusTerms, relatedTerms }
}

export type ContextPlan = ReturnType<typeof planContext>

function relevance(plan: ContextPlan, text: string): number {
  const words = terms(text)
  return overlap(plan.focusTerms, words) * 4 + Math.min(3, overlap(plan.relatedTerms, words))
}

export function isKnownContextTool(name: string): boolean {
  return Object.values(DOMAINS).some(({ read, write }) => ([...read, ...write] as readonly string[]).includes(name))
}

export function includePreviousReadDomains(plan: ContextPlan, previousTools: readonly string[]) {
  for (const domain of RECOVERABLE_DOMAINS) {
    const reads: readonly string[] = DOMAINS[domain].read
    if (reads.some((name) => previousTools.includes(name))) {
      for (const name of reads) plan.selected.add(name)
    }
  }
}

export function isReadTool(name: string): boolean {
  return Object.values(DOMAINS).some(({ read }) => (read as readonly string[]).includes(name))
}

export function selectHistory<T extends ContextMessage>(history: readonly T[], plan: ContextPlan): T[] {
  const ranked = history.map((message, index) => ({
    message, index, score: relevance(plan, String(message.content ?? '')),
  })).filter(({ message }) => message.role === 'user' || message.role === 'assistant')
  const recent = ranked.slice(-plan.budget.recent)
  const older = ranked.slice(0, -plan.budget.recent).filter(({ score }) => score > 0)
    .sort((left, right) => right.score - left.score || right.index - left.index)
  const picked = new Set<number>()
  let remaining = plan.budget.history
  function include(index: number) {
    if (picked.has(index)) return
    const item = ranked[index]
    const mateIndex = item.message.role === 'assistant' ? index - 1 : index + 1
    const mate = ranked[mateIndex]
    const pair = mate && mate.message.role !== item.message.role && !picked.has(mateIndex) ? [index, mateIndex] : [index]
    const cost = pair.reduce((sum, i) => sum + estimateContextTokens(String(ranked[i].message.content ?? '')) + 5, 0)
    // Keep the latest exchange intact even when it exceeds the soft budget.
    if (picked.size && (cost > remaining || picked.size + pair.length > CONTEXT_POLICY.maxHistoryMessages)) return
    remaining -= cost
    for (const i of pair) picked.add(i)
  }
  for (const entry of recent.reverse()) include(ranked.indexOf(entry))
  for (const entry of older) include(ranked.indexOf(entry))
  return ranked.filter((_, index) => picked.has(index)).map(({ message }) => message)
}

export function recoveryTools(marker: unknown, plan: ContextPlan): Set<string> | null {
  if (typeof marker !== 'string') return null
  const match = marker.trim().match(/^\[\[HUB_NEED_READ:([a-z_,]+)\]\]$/)
  if (!match) return null
  const tools = new Set(plan.selected)
  for (const domain of match[1].split(',')) {
    const allowed = RECOVERABLE_DOMAINS.find((item) => item === domain)
    if (allowed) for (const tool of DOMAINS[allowed].read) tools.add(tool)
  }
  return tools
}

export interface ContextMemory { source: string; text: string }

export function selectContextMemory(memory: readonly ContextMemory[], plan: ContextPlan): ContextMemory[] {
  let remaining = plan.budget.memory
  return memory.map((entry, index) => ({
    entry, index, score: relevance(plan, entry.text),
    stable: entry.source === 'perfil' || entry.source === 'preferencias',
  })).filter(({ stable, score }) => stable || score > 0)
    .sort((a, b) => Number(b.stable) - Number(a.stable) || b.score - a.score || b.index - a.index)
    .flatMap(({ entry }) => {
      const cost = estimateContextTokens(entry.text) + 8
      if (cost > remaining) return []
      remaining -= cost
      return [entry]
    })
}

export function toolArgumentsKey(name: string, args: Record<string, unknown>): string {
  return name + ':' + JSON.stringify(args, (_, value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right)))
      : value)
}

export function compactToolResult(content: string, budget: number): string {
  if (estimateContextTokens(content) <= budget) return content
  const maxChars = budget * 3
  try {
    const data = JSON.parse(content)
    const fields = data && typeof data === 'object' && !Array.isArray(data) ? data : { items: data }
    const result: Record<string, unknown> = {}
    const omitted: string[] = []
    for (const [key, value] of Object.entries(fields)) {
      if (!Array.isArray(value) && JSON.stringify({ ...result, [key]: value }).length <= maxChars) result[key] = value
      else omitted.push(key)
    }
    for (const key of omitted) {
      const value = fields[key]
      if (!Array.isArray(value)) continue
      const items: unknown[] = []
      const sample = { items, totalItems: value.length, partial: true }
      for (const item of value) {
        if (items.length >= 20 || JSON.stringify({ ...result, [key]: { ...sample, items: [...items, item] } }).length > maxChars) break
        items.push(item)
      }
      if (items.length) result[key] = sample
    }
    return JSON.stringify({ partial: true, omittedOrSampled: omitted, data: result })
  } catch {
    return JSON.stringify({ partial: true, excerpt: content.slice(0, maxChars) })
  }
}
