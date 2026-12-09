import { describe, expect, it } from 'vitest'
import { markdownToNotionBlocks, saveNotionNote } from '../src/notion'

describe('Notion integration — saveNotionNote', () => {
  it('retorna erro claro quando NOTION_TOKEN não está configurado', async () => {
    const res = await saveNotionNote({ title: 'Roteiro', content: 'Texto' }, {})
    expect(res.ok).toBe(false)
    expect(String(res.error)).toContain('NOTION_TOKEN')
  })

  it('converte títulos, listas e parágrafos em blocos do Notion', () => {
    const blocks = markdownToNotionBlocks('# Gancho\n- Ponto 1\n1. Passo 1\nTexto normal')
    expect(blocks.map((b) => b.type)).toEqual([
      'heading_2',
      'bulleted_list_item',
      'numbered_list_item',
      'paragraph',
    ])
  })

  it('cria página em database detectando o nome da propriedade title', async () => {
    let postedBody: any = null
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input)
      if (url.endsWith('/databases/db-123')) {
        return new Response(
          JSON.stringify({
            properties: {
              Título: { type: 'title' },
              Status: { type: 'select' },
            },
          }),
          { status: 200 },
        )
      }
      if (url.endsWith('/pages')) {
        postedBody = JSON.parse(String(init?.body))
        return new Response(
          JSON.stringify({ id: 'page-abc', url: 'https://notion.so/page-abc' }),
          { status: 200 },
        )
      }
      return new Response('Not found', { status: 404 })
    }

    const res = await saveNotionNote(
      { title: 'Roteiro Vídeo 1', content: '# Intro\nFala galera', category: 'Roteiro' },
      { NOTION_TOKEN: 'secret_notion', NOTION_DATABASE_ID: 'db-123' },
      { fetcher: mockFetch },
    )

    expect(res).toEqual({
      ok: true,
      id: 'page-abc',
      url: 'https://notion.so/page-abc',
      title: 'Roteiro Vídeo 1',
    })
    expect(postedBody.parent).toEqual({ database_id: 'db-123' })
    expect(postedBody.properties['Título'].title[0].text.content).toBe('Roteiro Vídeo 1')
    expect(postedBody.children.length).toBeGreaterThanOrEqual(2)
  })
})
