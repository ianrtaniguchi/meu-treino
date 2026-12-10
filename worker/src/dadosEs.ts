/**
 * Integração com o Portal de Dados Abertos do Governo do Espírito Santo
 * (https://dados.es.gov.br/ — API CKAN v3).
 *
 * Permite aos agentes pesquisar catálogos/conjuntos de dados oficiais do ES
 * (`search_dados_es`) e extrair/filtrar registros tabulares (`query_dados_es_resource`)
 * via CKAN DataStore ou fallback seguro com leitura parcial (até 256 KB) de CSV/JSON
 * hospedados em domínios oficiais `*.es.gov.br`.
 */

export const DADOS_ES_BASE_URL = 'https://dados.es.gov.br'
export const DADOS_ES_CKAN_API_BASE = `${DADOS_ES_BASE_URL}/api/3/action`

const DADOS_ES_TIMEOUT_MS = 12_000
const DADOS_ES_CACHE_TTL_MS = 15 * 60_000
const MAX_CACHE_ENTRIES = 64
const MAX_FALLBACK_DOWNLOAD_BYTES = 256 * 1024 // 256 KB
const MAX_CELL_CHARS = 240
const DEFAULT_SEARCH_LIMIT = 8
const MAX_SEARCH_LIMIT = 15
const DEFAULT_RESOURCE_LIMIT = 15
const MAX_RESOURCE_LIMIT = 50

interface CacheEntry<T> {
  expiresAt: number
  value: T
}

const searchCache = new Map<string, CacheEntry<Record<string, unknown>>>()

export function resetDadosEsCachesForTest(): void {
  searchCache.clear()
}

function getCached(key: string, nowMs: number): Record<string, unknown> | null {
  const hit = searchCache.get(key)
  if (!hit) return null
  if (nowMs >= hit.expiresAt) {
    searchCache.delete(key)
    return null
  }
  return hit.value
}

function setCached(key: string, value: Record<string, unknown>, nowMs: number): void {
  if (searchCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = searchCache.keys().next().value
    if (oldestKey !== undefined) searchCache.delete(oldestKey)
  }
  searchCache.set(key, {
    value,
    expiresAt: nowMs + DADOS_ES_CACHE_TTL_MS,
  })
}

function truncateText(value: unknown, maxChars: number): string {
  if (value === null || value === undefined) return ''
  const clean = String(value).replace(/\s+/g, ' ').trim()
  if (clean.length <= maxChars) return clean
  return `${clean.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`
}

function normalizeForMatch(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
}

async function fetchWithTimeout(
  fetcher: typeof fetch,
  url: string,
  init: RequestInit = {},
  timeoutMs = DADOS_ES_TIMEOUT_MS,
): Promise<Response> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null
  try {
    return await fetcher(url, {
      ...init,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'meu-treino-assistant-worker/1.0 (+https://dados.es.gov.br)',
        ...(init.headers ?? {}),
      },
      ...(controller ? { signal: controller.signal } : {}),
    })
  } finally {
    if (timer !== null) clearTimeout(timer)
  }
}

export function isAllowedEsGovResourceUrl(rawUrl: string): URL | null {
  const trimmed = rawUrl.trim()
  if (!trimmed) return null
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }

  if (parsed.protocol === 'http:') {
    parsed.protocol = 'https:'
  }
  if (parsed.protocol !== 'https:') return null

  const host = parsed.hostname.toLowerCase()
  // Rejeita literais IP e exige domínio governamental oficial *.es.gov.br
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(':')) return null
  if (host !== 'es.gov.br' && !host.endsWith('.es.gov.br')) return null
  return parsed
}

function normalizeResourceSummary(raw: Record<string, any>, datasetUrl: string) {
  const resourceId = String(raw.id ?? '')
  return {
    resource_id: resourceId,
    name: truncateText(raw.name || raw.description || 'Recurso sem nome', 120),
    description: truncateText(raw.description ?? '', 160),
    format: String(raw.format ?? '').trim().toUpperCase() || 'DESCONHECIDO',
    datastore_active: Boolean(raw.datastore_active),
    last_modified: raw.last_modified || raw.created || null,
    url: typeof raw.url === 'string' ? raw.url.trim() : '',
    portal_url: resourceId ? `${datasetUrl}/resource/${encodeURIComponent(resourceId)}` : datasetUrl,
  }
}

function normalizeDatasetSummary(raw: Record<string, any>, maxResources: number) {
  const slug = String(raw.name ?? '').trim()
  const datasetId = slug || String(raw.id ?? '').trim()
  const portalUrl = datasetId ? `${DADOS_ES_BASE_URL}/dataset/${encodeURIComponent(datasetId)}` : DADOS_ES_BASE_URL
  const resources = Array.isArray(raw.resources)
    ? raw.resources
        .filter((r): r is Record<string, any> => Boolean(r && typeof r === 'object'))
        .slice(0, maxResources)
        .map((resource: Record<string, any>) => normalizeResourceSummary(resource, portalUrl))
    : []
  const totalResources = Array.isArray(raw.resources) ? raw.resources.length : 0

  return {
    id: String(raw.id ?? ''),
    slug,
    title: truncateText(raw.title || slug, 160),
    notes: truncateText(raw.notes ?? '', 260),
    organization: truncateText(raw.organization?.title || raw.organization?.name || '', 120),
    organization_slug: String(raw.organization?.name ?? ''),
    groups: Array.isArray(raw.groups)
      ? raw.groups
          .map((g: any) => String(g?.title || g?.display_name || g?.name || '').trim())
          .filter(Boolean)
          .slice(0, 8)
      : [],
    tags: Array.isArray(raw.tags)
      ? raw.tags
          .map((t: any) => String(t?.display_name || t?.name || '').trim())
          .filter(Boolean)
          .slice(0, 10)
      : [],
    metadata_modified: raw.metadata_modified || null,
    portal_url: portalUrl,
    total_resources: totalResources,
    resources,
  }
}

export interface SearchDadosEsArgs {
  query?: string
  group?: string
  organization?: string
  dataset_id?: string
  limit?: number
}

export async function searchDadosEs(
  args: SearchDadosEsArgs = {},
  deps: { fetcher?: typeof fetch; nowMs?: number } = {},
): Promise<Record<string, unknown>> {
  const fetcher = deps.fetcher ?? fetch
  const nowMs = deps.nowMs ?? Date.now()

  const datasetInput = typeof args.dataset_id === 'string' ? args.dataset_id.trim() : ''
  const datasetId =
    datasetInput.match(/^https?:\/\/dados\.es\.gov\.br\/dataset\/([\w-]+)(?=[/?#]|$)/i)?.[1] ?? datasetInput
  if (datasetId) {
    const cacheKey = `show:${datasetId.toLowerCase()}`
    const cached = getCached(cacheKey, nowMs)
    if (cached) return cached

    const url = `${DADOS_ES_CKAN_API_BASE}/package_show?id=${encodeURIComponent(datasetId)}`
    const res = await fetchWithTimeout(fetcher, url)
    const body = (await res.json().catch(() => null)) as Record<string, any> | null

    if (!res.ok || !body?.success || !body?.result) {
      return {
        ok: false,
        portal: DADOS_ES_BASE_URL,
        dataset_id: datasetId,
        error:
          body?.error?.message ||
          `Conjunto de dados "${datasetId}" não encontrado em dados.es.gov.br (HTTP ${res.status}).`,
      }
    }

    const result: Record<string, unknown> = {
      ok: true,
      portal: DADOS_ES_BASE_URL,
      dataset: normalizeDatasetSummary(body.result, 25),
      next_step_hint:
        'Use query_dados_es_resource passando o resource_id desejado para consultar linhas, filtrar colunas ou buscar termos dentro do arquivo/tabela.',
    }
    setCached(cacheKey, result, nowMs)
    return result
  }

  const query = typeof args.query === 'string' ? args.query.trim() : ''
  const group = typeof args.group === 'string' ? args.group.trim().toLowerCase() : ''
  const organization = typeof args.organization === 'string' ? args.organization.trim().toLowerCase() : ''
  const limit = Math.min(
    MAX_SEARCH_LIMIT,
    Math.max(1, Math.floor(Number(args.limit) || DEFAULT_SEARCH_LIMIT)),
  )

  const fqParts: string[] = []
  if (group) fqParts.push(`groups:${group.replace(/[^\w-]/g, '')}`)
  if (organization) fqParts.push(`organization:${organization.replace(/[^\w-]/g, '')}`)

  const params = new URLSearchParams()
  if (query) params.set('q', query)
  if (fqParts.length > 0) params.set('fq', fqParts.join(' AND '))
  params.set('rows', String(limit))

  const cacheKey = `search:${params.toString()}`
  const cached = getCached(cacheKey, nowMs)
  if (cached) return cached

  const url = `${DADOS_ES_CKAN_API_BASE}/package_search?${params.toString()}`
  const res = await fetchWithTimeout(fetcher, url)
  const body = (await res.json().catch(() => null)) as Record<string, any> | null

  if (!res.ok || !body?.success || !body?.result) {
    return {
      ok: false,
      portal: DADOS_ES_BASE_URL,
      error:
        body?.error?.message ||
        `Falha ao pesquisar no Portal de Dados Abertos do ES (HTTP ${res.status}).`,
    }
  }

  const rawResults = Array.isArray(body.result.results) ? body.result.results : []
  const datasets = rawResults
    .filter((d: unknown): d is Record<string, any> => Boolean(d && typeof d === 'object'))
    .map((d: Record<string, any>) => normalizeDatasetSummary(d, 10))

  const result: Record<string, unknown> = {
    ok: true,
    portal: DADOS_ES_BASE_URL,
    query: query || null,
    filters: {
      ...(group ? { group } : {}),
      ...(organization ? { organization } : {}),
    },
    total_matches: Number(body.result.count) || datasets.length,
    returned: datasets.length,
    datasets,
    next_step_hint:
      datasets.length > 0
        ? 'Escolha um resource_id (priorize datastore_active: true ou formatos CSV/JSON) e chame query_dados_es_resource para ler e filtrar os dados reais.'
        : 'Tente termos mais amplos em português (ex.: "transcol", "escolas", "despesas", "saude", "licitacoes", "municipios").',
  }
  setCached(cacheKey, result, nowMs)
  return result
}

function sanitizeRecordCells(
  record: Record<string, unknown>,
  selectedFields?: string[],
): Record<string, unknown> {
  const allowSet =
    selectedFields && selectedFields.length > 0
      ? new Set(selectedFields.map((f) => f.trim()).filter(Boolean))
      : null
  const out: Record<string, unknown> = {}
  for (const [key, val] of Object.entries(record)) {
    if (key === '_full_count') continue
    if (allowSet && !allowSet.has(key)) continue
    if (typeof val === 'string') {
      out[key] = val.length > MAX_CELL_CHARS ? `${val.slice(0, MAX_CELL_CHARS - 1)}…` : val
    } else {
      out[key] = val
    }
  }
  return out
}

async function readBoundedBytes(
  res: Response,
  maxBytes = MAX_FALLBACK_DOWNLOAD_BYTES,
): Promise<{ bytes: Uint8Array; truncated: boolean }> {
  if (!res.body || typeof res.body.getReader !== 'function') {
    const buf = new Uint8Array(await res.arrayBuffer())
    if (buf.byteLength <= maxBytes) return { bytes: buf, truncated: false }
    return { bytes: buf.subarray(0, maxBytes), truncated: true }
  }

  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  let truncated = false

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value || value.byteLength === 0) continue

      const remaining = maxBytes - total
      if (value.byteLength > remaining) {
        if (remaining > 0) {
          chunks.push(value.subarray(0, remaining))
          total += remaining
        }
        truncated = true
        await reader.cancel().catch(() => {})
        break
      }
      chunks.push(value)
      total += value.byteLength
    }
  } finally {
    try {
      reader.releaseLock()
    } catch {
      // ignora
    }
  }

  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }
  return { bytes: merged, truncated }
}

function decodeSmartText(bytes: Uint8Array): string {
  // Remove UTF-8 BOM se presente
  const slice =
    bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
      ? bytes.subarray(3)
      : bytes
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(slice)
  } catch {
    return new TextDecoder('latin1').decode(slice)
  }
}

function detectCsvDelimiter(headerLine: string): string {
  const candidates = [';', ',', '\t']
  let best = ';'
  let bestCount = -1
  for (const delim of candidates) {
    let inQuotes = false
    let count = 0
    for (let i = 0; i < headerLine.length; i++) {
      const ch = headerLine[i]
      if (ch === '"') {
        inQuotes = !inQuotes
      } else if (!inQuotes && ch === delim) {
        count++
      }
    }
    if (count > bestCount) {
      bestCount = count
      best = delim
    }
  }
  return best
}

function parseCsvRows(text: string, includeLastRow: boolean, maxRowsToParse = 2_500) {
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const firstNewline = normalized.indexOf('\n')
  const headerSample = firstNewline >= 0 ? normalized.slice(0, firstNewline) : normalized
  if (!headerSample.trim()) return { fields: [], records: [], rowLimitReached: false }

  const delimiter = detectCsvDelimiter(headerSample)
  const rows: string[][] = []
  let currentRow: string[] = []
  let currentCell = ''
  let inQuotes = false

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i]
    if (inQuotes) {
      if (ch === '"') {
        if (normalized[i + 1] === '"') {
          currentCell += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        currentCell += ch
      }
      continue
    }

    if (ch === '"') {
      inQuotes = true
    } else if (ch === delimiter) {
      currentRow.push(currentCell.trim())
      currentCell = ''
    } else if (ch === '\n') {
      currentRow.push(currentCell.trim())
      currentCell = ''
      if (currentRow.some((cell) => cell.length > 0)) {
        rows.push(currentRow)
      }
      currentRow = []
      if (rows.length > maxRowsToParse + 1) break
    } else {
      currentCell += ch
    }
  }

  if (includeLastRow && !inQuotes && (currentCell.trim().length > 0 || currentRow.length > 0)) {
    currentRow.push(currentCell.trim())
    if (currentRow.some((cell) => cell.length > 0)) {
      rows.push(currentRow)
    }
  }

  if (rows.length === 0) return { fields: [], records: [], rowLimitReached: false }
  const rawHeaders = rows[0]
  const fields = rawHeaders.map((h, idx) => h || `col_${idx + 1}`)
  const records: Record<string, string>[] = []

  for (let r = 1; r < rows.length && r <= maxRowsToParse; r++) {
    const row = rows[r]
    const obj: Record<string, string> = {}
    for (let c = 0; c < fields.length; c++) {
      obj[fields[c]] = row[c] ?? ''
    }
    records.push(obj)
  }

  return { fields, records, rowLimitReached: rows.length > maxRowsToParse + 1 }
}

function filterTabularRecords(
  records: Record<string, unknown>[],
  q: string,
  filters: Record<string, unknown> | undefined,
): Record<string, unknown>[] {
  const normQ = q ? normalizeForMatch(q) : ''
  const filterEntries =
    filters && typeof filters === 'object' && !Array.isArray(filters)
      ? Object.entries(filters)
          .map(([k, v]) => [normalizeForMatch(k), normalizeForMatch(String(v ?? ''))] as const)
          .filter(([k, v]) => Boolean(k && v))
      : []

  if (!normQ && filterEntries.length === 0) return records

  return records.filter((rec) => {
    if (filterEntries.length > 0) {
      const normalizedKeyMap = new Map<string, string>()
      for (const [rk, rv] of Object.entries(rec)) {
        normalizedKeyMap.set(normalizeForMatch(rk), normalizeForMatch(String(rv ?? '')))
      }
      for (const [fk, fv] of filterEntries) {
        const candidate = normalizedKeyMap.get(fk)
        if (candidate === undefined || !candidate.includes(fv)) {
          return false
        }
      }
    }

    if (normQ) {
      const joined = normalizeForMatch(
        Object.values(rec)
          .map((v) => String(v ?? ''))
          .join(' '),
      )
      if (!joined.includes(normQ)) return false
    }

    return true
  })
}

export interface QueryDadosEsResourceArgs {
  resource_id?: string
  q?: string
  filters?: Record<string, string | number | boolean>
  fields?: string[]
  sort?: string
  limit?: number
  offset?: number
}

export async function queryDadosEsResource(
  args: QueryDadosEsResourceArgs = {},
  deps: { fetcher?: typeof fetch; nowMs?: number } = {},
): Promise<Record<string, unknown>> {
  const fetcher = deps.fetcher ?? fetch
  const resourceId = typeof args.resource_id === 'string' ? args.resource_id.trim() : ''
  if (!resourceId) {
    return {
      ok: false,
      error: 'O parâmetro "resource_id" é obrigatório. Pesquise antes com search_dados_es.',
    }
  }

  const q = typeof args.q === 'string' ? args.q.trim() : ''
  const filters =
    args.filters && typeof args.filters === 'object' && !Array.isArray(args.filters)
      ? args.filters
      : undefined
  const selectedFields = Array.isArray(args.fields)
    ? args.fields.map((f) => String(f).trim()).filter(Boolean)
    : undefined
  const sort = typeof args.sort === 'string' ? args.sort.trim() : ''
  const limit = Math.min(
    MAX_RESOURCE_LIMIT,
    Math.max(1, Math.floor(Number(args.limit) || DEFAULT_RESOURCE_LIMIT)),
  )
  const offset = Math.max(0, Math.floor(Number(args.offset) || 0))

  // 1. Tenta primeiro a API tabular oficial CKAN DataStore (`datastore_search`)
  const dsParams = new URLSearchParams({
    resource_id: resourceId,
    limit: String(limit),
    offset: String(offset),
  })
  if (q) dsParams.set('q', q)
  if (filters && Object.keys(filters).length > 0) {
    dsParams.set('filters', JSON.stringify(filters))
  }
  if (selectedFields && selectedFields.length > 0) {
    dsParams.set('fields', selectedFields.join(','))
  }
  if (sort) dsParams.set('sort', sort)

  const dsRes = await fetchWithTimeout(
    fetcher,
    `${DADOS_ES_CKAN_API_BASE}/datastore_search?${dsParams.toString()}`,
  )
  const dsBody = (await dsRes.json().catch(() => null)) as Record<string, any> | null

  if (dsRes.ok && dsBody?.success && dsBody?.result) {
    const rawRecords = Array.isArray(dsBody.result.records) ? dsBody.result.records : []
    const fields = Array.isArray(dsBody.result.fields)
      ? dsBody.result.fields
          .map((f: any) => String(f?.id ?? '').trim())
          .filter((f: string) => Boolean(f && f !== '_full_count'))
      : []
    const records = rawRecords
      .filter((r: unknown): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
      .map((r: Record<string, unknown>) => sanitizeRecordCells(r, selectedFields))

    return {
      ok: true,
      portal: DADOS_ES_BASE_URL,
      source: 'ckan_datastore',
      resource_id: resourceId,
      total: dsBody.result.total ?? null,
      total_is_estimated: dsBody.result.total_was_estimated === true,
      offset,
      limit,
      returned: records.length,
      fields:
        selectedFields && selectedFields.length > 0
          ? fields.filter((f: string) => selectedFields.includes(f))
          : fields,
      records,
    }
  }

  // 2. Fallback para recursos estáticos sem DataStore ativo (`resource_show` -> CSV/JSON parcial de até 256 KB)
  const metaRes = await fetchWithTimeout(
    fetcher,
    `${DADOS_ES_CKAN_API_BASE}/resource_show?id=${encodeURIComponent(resourceId)}`,
  )
  const metaBody = (await metaRes.json().catch(() => null)) as Record<string, any> | null

  if (!metaRes.ok || !metaBody?.success || !metaBody?.result) {
    return {
      ok: false,
      portal: DADOS_ES_BASE_URL,
      resource_id: resourceId,
      error:
        metaBody?.error?.message ||
        dsBody?.error?.message ||
        `Recurso "${resourceId}" não encontrado no Portal de Dados Abertos do ES.`,
    }
  }

  const meta = metaBody.result as Record<string, any>
  const format = String(meta.format ?? '').trim().toUpperCase()
  const rawUrl = typeof meta.url === 'string' ? meta.url.trim() : ''
  const safeUrl = isAllowedEsGovResourceUrl(rawUrl)

  const isCsvLike =
    format === 'CSV' || format === 'TXT' || /\.csv(?:$|\?)/i.test(rawUrl)
  const isJsonLike =
    format === 'JSON' || format === 'GEOJSON' || /\.(?:geo)?json(?:$|\?)/i.test(rawUrl)

  if (!safeUrl) {
    return {
      ok: false,
      portal: DADOS_ES_BASE_URL,
      resource_id: resourceId,
      datastore_active: false,
      name: truncateText(meta.name ?? '', 120),
      format: format || 'DESCONHECIDO',
      external_url: rawUrl || null,
      error:
        'Este recurso não possui DataStore ativo e aponta para fora de *.es.gov.br; use outro recurso do conjunto ou informe o link oficial ao usuário.',
    }
  }

  if (!isCsvLike && !isJsonLike) {
    return {
      ok: false,
      portal: DADOS_ES_BASE_URL,
      resource_id: resourceId,
      datastore_active: false,
      name: truncateText(meta.name ?? '', 120),
      description: truncateText(meta.description ?? '', 200),
      format: format || 'BINARIO',
      download_url: safeUrl.toString(),
      message: `O recurso está em formato ${format || 'não tabular'} sem DataStore online. Procure um recurso CSV/JSON no mesmo dataset ou forneça o link direto ao usuário.`,
    }
  }

  const fileRes = await fetchWithTimeout(fetcher, safeUrl.toString(), {
    headers: {
      Accept: isJsonLike ? 'application/json, text/plain, */*' : 'text/csv, text/plain, */*',
      Range: `bytes=0-${MAX_FALLBACK_DOWNLOAD_BYTES - 1}`,
    },
  })

  if (!fileRes.ok && fileRes.status !== 206) {
    return {
      ok: false,
      portal: DADOS_ES_BASE_URL,
      resource_id: resourceId,
      download_url: safeUrl.toString(),
      error: `Falha ao baixar arquivo oficial do recurso (HTTP ${fileRes.status}).`,
    }
  }

  const { bytes, truncated } = await readBoundedBytes(fileRes, MAX_FALLBACK_DOWNLOAD_BYTES)
  const range = fileRes.headers.get('Content-Range')?.match(/^bytes 0-(\d+)\/(\d+)$/i)
  const partialDownload =
    truncated || (fileRes.status === 206 && (!range || Number(range[1]) + 1 < Number(range[2])))
  const decoded = decodeSmartText(bytes)

  if (isJsonLike) {
    if (partialDownload) {
      return {
        ok: false,
        portal: DADOS_ES_BASE_URL,
        resource_id: resourceId,
        datastore_active: false,
        format: format || 'JSON',
        download_url: safeUrl.toString(),
        message: 'O download trouxe apenas parte do JSON. Verifique se há uma versão CSV ou DataStore no conjunto.',
      }
    }
    try {
      const parsed = JSON.parse(decoded) as unknown
      const rawItems: Record<string, unknown>[] = Array.isArray(parsed)
        ? parsed.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
        : parsed && typeof parsed === 'object'
          ? Array.isArray((parsed as any).features)
            ? (parsed as any).features.map((f: any) =>
                f?.properties && typeof f.properties === 'object' ? f.properties : f,
              )
            : Array.isArray((parsed as any).records)
              ? (parsed as any).records
              : Array.isArray((parsed as any).data)
                ? (parsed as any).data
                : [parsed as Record<string, unknown>]
          : []
      const filtered = filterTabularRecords(rawItems, q, filters)
      const sliced = filtered
        .slice(offset, offset + limit)
        .map((r) => sanitizeRecordCells(r, selectedFields))
      const fields = rawItems[0] ? Object.keys(rawItems[0]) : []
      return {
        ok: true,
        portal: DADOS_ES_BASE_URL,
        source: 'direct_json_download',
        resource_id: resourceId,
        name: truncateText(meta.name ?? '', 120),
        download_url: safeUrl.toString(),
        total_in_sample: filtered.length,
        offset,
        limit,
        returned: sliced.length,
        fields:
          selectedFields && selectedFields.length > 0
            ? fields.filter((f) => selectedFields.includes(f))
            : fields,
        records: sliced,
      }
    } catch {
      return {
        ok: false,
        portal: DADOS_ES_BASE_URL,
        resource_id: resourceId,
        download_url: safeUrl.toString(),
        error: 'Não foi possível interpretar o JSON retornado pelo recurso.',
      }
    }
  }

  const parsedCsv = parseCsvRows(decoded, !partialDownload)
  const filtered = filterTabularRecords(parsedCsv.records, q, filters)
  const sliced = filtered
    .slice(offset, offset + limit)
    .map((r) => sanitizeRecordCells(r, selectedFields))

  return {
    ok: true,
    portal: DADOS_ES_BASE_URL,
    source: 'direct_csv_download',
    partial_sample_256kb: partialDownload,
    partial_sample: partialDownload || parsedCsv.rowLimitReached,
    resource_id: resourceId,
    name: truncateText(meta.name ?? '', 120),
    download_url: safeUrl.toString(),
    rows_parsed_in_sample: parsedCsv.records.length,
    matches_in_sample: filtered.length,
    offset,
    limit,
    returned: sliced.length,
    fields:
      selectedFields && selectedFields.length > 0
        ? parsedCsv.fields.filter((f) => selectedFields.includes(f))
        : parsedCsv.fields,
    records: sliced,
  }
}
