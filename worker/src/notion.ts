export const NOTION_API_BASE = 'https://api.notion.com/v1'
export const NOTION_VERSION = '2022-06-28'
const MAX_RICH_TEXT_CHARS = 1900

export interface NotionEnv {
  NOTION_TOKEN?: string
  NOTION_DATABASE_ID?: string
  NOTION_PARENT_PAGE_ID?: string
}

export interface SaveNotionNoteArgs {
  title?: unknown
  content?: unknown
  category?: unknown
}

function splitLongText(text: string, maxLen = MAX_RICH_TEXT_CHARS): string[] {
  const chunks: string[] = []
  let rest = text
  while (rest.length > maxLen) {
    chunks.push(rest.slice(0, maxLen))
    rest = rest.slice(maxLen)
  }
  if (rest.length > 0) chunks.push(rest)
  return chunks
}

export function markdownToNotionBlocks(markdown: string): Array<Record<string, unknown>> {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  const blocks: Array<Record<string, unknown>> = []

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line) continue

    if (line.startsWith('## ') || line.startsWith('# ')) {
      const text = line.replace(/^#{1,3}\s+/, '').slice(0, MAX_RICH_TEXT_CHARS)
      blocks.push({
        object: 'block',
        type: 'heading_2',
        heading_2: { rich_text: [{ type: 'text', text: { content: text } }] },
      })
      continue
    }

    if (line.startsWith('- ') || line.startsWith('* ')) {
      const text = line.slice(2).trim().slice(0, MAX_RICH_TEXT_CHARS)
      blocks.push({
        object: 'block',
        type: 'bulleted_list_item',
        bulleted_list_item: { rich_text: [{ type: 'text', text: { content: text } }] },
      })
      continue
    }

    if (/^\d+\.\s+/.test(line)) {
      const text = line.replace(/^\d+\.\s+/, '').trim().slice(0, MAX_RICH_TEXT_CHARS)
      blocks.push({
        object: 'block',
        type: 'numbered_list_item',
        numbered_list_item: { rich_text: [{ type: 'text', text: { content: text } }] },
      })
      continue
    }

    for (const chunk of splitLongText(line)) {
      blocks.push({
        object: 'block',
        type: 'paragraph',
        paragraph: { rich_text: [{ type: 'text', text: { content: chunk } }] },
      })
    }
  }

  return blocks.slice(0, 100)
}

async function resolveDatabaseTitleProperty(
  databaseId: string,
  token: string,
  fetcher: typeof fetch,
): Promise<string> {
  const res = await fetcher(`${NOTION_API_BASE}/databases/${databaseId}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      'Notion-Version': NOTION_VERSION,
    },
  })
  if (!res.ok) return 'Name'
  const data = (await res.json().catch(() => null)) as {
    properties?: Record<string, { type?: string }>
  } | null
  if (data?.properties) {
    for (const [propName, propVal] of Object.entries(data.properties)) {
      if (propVal?.type === 'title') return propName
    }
  }
  return 'Name'
}

export async function saveNotionNote(
  args: SaveNotionNoteArgs,
  env: NotionEnv,
  deps: { fetcher?: typeof fetch } = {},
): Promise<Record<string, unknown>> {
  const fetcher = deps.fetcher ?? fetch
  const token = env.NOTION_TOKEN?.trim()
  if (!token) {
    return {
      ok: false,
      error:
        'NOTION_TOKEN não configurado no Worker. Execute `npx wrangler secret put NOTION_TOKEN` na pasta worker/.',
    }
  }

  const databaseId = env.NOTION_DATABASE_ID?.trim()
  const parentPageId = env.NOTION_PARENT_PAGE_ID?.trim()
  if (!databaseId && !parentPageId) {
    return {
      ok: false,
      error:
        'Configure NOTION_DATABASE_ID ou NOTION_PARENT_PAGE_ID nos secrets do Worker para definir onde salvar as notas.',
    }
  }

  const title =
    typeof args.title === 'string' && args.title.trim()
      ? args.title.trim().slice(0, 200)
      : 'Nota do Assistente'
  const content = typeof args.content === 'string' ? args.content.trim() : ''
  const category = typeof args.category === 'string' ? args.category.trim() : ''

  const fullContent = category ? `**Categoria:** ${category}\n\n${content}` : content
  const children = markdownToNotionBlocks(fullContent)

  let parent: Record<string, string>
  let properties: Record<string, unknown>

  if (databaseId) {
    const titleProp = await resolveDatabaseTitleProperty(databaseId, token, fetcher)
    parent = { database_id: databaseId }
    properties = {
      [titleProp]: {
        title: [{ type: 'text', text: { content: title } }],
      },
    }
  } else {
    parent = { page_id: parentPageId! }
    properties = {
      title: {
        title: [{ type: 'text', text: { content: title } }],
      },
    }
  }

  const res = await fetcher(`${NOTION_API_BASE}/pages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Notion-Version': NOTION_VERSION,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      parent,
      properties,
      ...(children.length > 0 ? { children } : {}),
    }),
  })

  if (!res.ok) {
    const errText = (await res.text()).split(token).join('[REDACTED]').slice(0, 300)
    return {
      ok: false,
      error: `Falha ao salvar no Notion (HTTP ${res.status}): ${errText}`,
    }
  }

  const created = (await res.json()) as { id?: string; url?: string }
  return {
    ok: true,
    id: created.id ?? null,
    url: created.url ?? null,
    title,
  }
}
