import { beforeEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_PERSONAS,
  fetchHubIaContext,
  parsePersonaMarkdown,
  resetHubIaCachesForTest,
  resolvePersona,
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
})
