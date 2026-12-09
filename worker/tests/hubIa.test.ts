import { beforeEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_PERSONAS,
  fetchHubIaContext,
  isAllowedHubNotePath,
  parsePersonaMarkdown,
  resetHubIaCachesForTest,
  resolvePersona,
  saveHubNote,
} from '../src/hubIa'

describe('hub-ia — parser de personas e leitura via GitHub API', () => {
  beforeEach(() => {
    resetHubIaCachesForTest()
  })

  it('faz parse de frontmatter YAML e corpo Markdown corretamente', () => {
    const raw = `---
id: tatico
nome: Tático
fish_voice_id: "voice-123"
usar_dsp_robotico: false
temperatura: 0.2
quando_usar: Estudos e foco rápido.
---

# Persona: Tático
Responda com máxima concisão.`

    const parsed = parsePersonaMarkdown('tatico.md', raw)
    expect(parsed).toEqual({
      id: 'tatico',
      nome: 'Tático',
      fish_voice_id: 'voice-123',
      usar_dsp_robotico: false,
      temperatura: 0.2,
      quando_usar: 'Estudos e foco rápido.',
      prompt: '# Persona: Tático\nResponda com máxima concisão.',
    })
  })

  it('retorna fallback quando GITHUB_HUB_TOKEN não está configurado', async () => {
    const ctx = await fetchHubIaContext({})
    expect(ctx.source).toBe('fallback')
    expect(ctx.memoryPrompt).toBe('')
    expect(ctx.personas.length).toBe(DEFAULT_PERSONAS.length)
    expect(resolvePersona(ctx.personas, 'jarvis').id).toBe('jarvis')
  })

  it('lê perfil.md, preferencias.md e personas/*.md da API do GitHub com cache', async () => {
    let calls = 0
    const mockFetch: typeof fetch = async (input) => {
      calls++
      const url = String(input)
      if (url.endsWith('/contents/perfil.md')) {
        return new Response('# Perfil\n- [confirmado] Nome: Ian', { status: 200 })
      }
      if (url.endsWith('/contents/preferencias.md')) {
        return new Response('# Preferências\n- Direto ao ponto', { status: 200 })
      }
      if (url.endsWith('/contents/personas')) {
        return new Response(
          JSON.stringify([
            { name: 'README.md', type: 'file', path: 'personas/README.md' },
            { name: 'sombrio.md', type: 'file', path: 'personas/sombrio.md' },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      if (url.endsWith('/contents/personas/sombrio.md')) {
        return new Response(
          '---\nid: sombrio\nnome: Sombrio\nfish_voice_id: "v-dark"\nusar_dsp_robotico: false\ntemperatura: 0.3\n---\nModo frio.',
          { status: 200 },
        )
      }
      return new Response('Not found', { status: 404 })
    }

    const ctx1 = await fetchHubIaContext(
      { GITHUB_HUB_TOKEN: 'ghp_test123', GITHUB_HUB_REPO: 'ianrtaniguchi/hub-ia' },
      { fetcher: mockFetch, nowMs: 10_000 },
    )
    expect(ctx1.source).toBe('github')
    expect(ctx1.memoryPrompt).toContain('Nome: Ian')
    expect(ctx1.memoryPrompt).toContain('Direto ao ponto')
    expect(ctx1.personas).toHaveLength(1)
    expect(ctx1.personas[0].id).toBe('sombrio')
    expect(ctx1.personas[0].fish_voice_id).toBe('v-dark')

    const callsAfterFirst = calls
    const ctx2 = await fetchHubIaContext(
      { GITHUB_HUB_TOKEN: 'ghp_test123', GITHUB_HUB_REPO: 'ianrtaniguchi/hub-ia' },
      { fetcher: mockFetch, nowMs: 20_000 },
    )
    expect(ctx2.source).toBe('github')
    expect(calls).toBe(callsAfterFirst)
  })

  it('salva nota em Markdown na pasta notas/ do hub-ia via GitHub API', async () => {
    let putBody: any = null
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input)
      if (url.includes('/contents/notas/2026-12-09-roteiro-calistenia.md') && init?.method === 'GET') {
        return new Response('Not found', { status: 404 })
      }
      if (url.includes('/contents/notas/2026-12-09-roteiro-calistenia.md') && init?.method === 'PUT') {
        putBody = JSON.parse(String(init.body))
        return new Response(
          JSON.stringify({
            content: {
              path: 'notas/2026-12-09-roteiro-calistenia.md',
              html_url: 'https://github.com/ianrtaniguchi/hub-ia/blob/main/notas/2026-12-09-roteiro-calistenia.md',
            },
          }),
          { status: 201 },
        )
      }
      return new Response('Not found', { status: 404 })
    }

    const res = await saveHubNote(
      {
        title: 'Roteiro Calistenia',
        content: '## Gancho\n- Comece pelo básico',
        category: 'Roteiro',
        date: '2026-12-09',
      },
      { GITHUB_HUB_TOKEN: 'ghp_test', GITHUB_HUB_REPO: 'ianrtaniguchi/hub-ia' },
      { fetcher: mockFetch },
    )

    expect(res.ok).toBe(true)
    expect(res.path).toBe('notas/2026-12-09-roteiro-calistenia.md')
    expect(putBody.message).toBe('nota: Roteiro Calistenia')
    expect(typeof putBody.content).toBe('string')
  })

  it('valida caminhos permitidos no hub-ia bloqueando privado/ e .obsidian/', () => {
    expect(isAllowedHubNotePath('notas/2026-12-09-ideia.md')).toBe('notas/2026-12-09-ideia.md')
    expect(isAllowedHubNotePath('inbox.md')).toBe('inbox.md')
    expect(isAllowedHubNotePath('inbox.md', false)).toBeNull()
    expect(isAllowedHubNotePath('privado/segredo.md')).toBeNull()
    expect(isAllowedHubNotePath('.obsidian/app.json')).toBeNull()
    expect(isAllowedHubNotePath('../perfil.md')).toBeNull()
  })
})
