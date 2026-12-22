import { beforeEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_PERSONAS,
  DEFAULT_SOUL_PROMPT,
  buildSoulInstruction,
  fetchHubIaContext,
  isAllowedHubNotePath,
  isAllowedHubPath,
  parsePersonaMarkdown,
  readHubNoteForAssistant,
  rememberHubFact,
  resetHubIaCachesForTest,
  resolvePersona,
  saveHubNote,
  searchHubNotes,
  tuneHubPersona,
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
    expect(ctx.soulPrompt).toBe(DEFAULT_SOUL_PROMPT)
    expect(ctx.personas.length).toBe(DEFAULT_PERSONAS.length)
    expect(resolvePersona(ctx.personas, 'jarvis').id).toBe('jarvis')
  })

  it('mantém as outras fontes e usa fallback quando SOUL.md falha ou é excessivo', async () => {
    for (const soulResponse of ['throw', 'absent', 'empty', 'oversized']) {
      resetHubIaCachesForTest()
      const mockFetch: typeof fetch = async (input) => {
        const url = String(input)
        if (url.endsWith('/contents/SOUL.md')) {
          if (soulResponse === 'throw') throw new Error('offline')
          if (soulResponse === 'oversized') return new Response('x'.repeat(12_001))
          return soulResponse === 'empty' ? new Response(' ') : new Response(null, { status: 404 })
        }
        if (url.endsWith('/contents/perfil.md')) return new Response('Perfil de teste')
        return new Response(null, { status: 404 })
      }
      const ctx = await fetchHubIaContext({ GITHUB_HUB_TOKEN: 'fake-token' }, { fetcher: mockFetch })
      expect(ctx.source).toBe('github')
      expect(ctx.soulPrompt).toBe(DEFAULT_SOUL_PROMPT)
      expect(ctx.memoryPrompt).toContain('Perfil de teste')
    }
  })

  it('permite ao painel Hub editar qualquer Markdown, sem liberar caminhos fora do repositório', () => {
    expect(isAllowedHubPath('personas/mita.md', 'all')).toBe('personas/mita.md')
    expect(isAllowedHubPath('.github/instructions.md', 'all')).toBe('.github/instructions.md')
    expect(isAllowedHubPath('../segredo.md', 'all')).toBeNull()
    expect(isAllowedHubPath('arquivo.txt', 'all')).toBeNull()
    expect(isAllowedHubNotePath('personas/mita.md')).toBeNull()
  })

  it('lê perfil.md, preferencias.md e personas/*.md da API do GitHub com cache', async () => {
    let calls = 0
    const mockFetch: typeof fetch = async (input) => {
      calls++
      const url = String(input)
      if (url.endsWith('/contents/SOUL.md')) {
        return new Response('# SOUL fictício\n- Crítica respeitosa.', { status: 200 })
      }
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
    expect(ctx1.soulPrompt).toContain('Crítica respeitosa.')
    expect(ctx1.memoryPrompt).not.toContain('Crítica respeitosa.')
    expect(buildSoulInstruction(ctx1)).toContain('Crítica respeitosa.')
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
    expect(ctx2.soulPrompt).toBe(ctx1.soulPrompt)
    const ctx3 = await fetchHubIaContext(
      { GITHUB_HUB_TOKEN: 'ghp_test123', GITHUB_HUB_REPO: 'ianrtaniguchi/hub-ia' },
      { fetcher: mockFetch, nowMs: 310_001 },
    )
    expect(ctx3.soulPrompt).toBe(ctx1.soulPrompt)
    expect(calls).toBeGreaterThan(callsAfterFirst)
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

  it('injeta memoria.md, itens pendentes da inbox e projetos ativos no contexto do hub-ia', async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input)
      if (url.endsWith('/contents/perfil.md')) {
        return new Response('# Perfil\n- Nome: Ian', { status: 200 })
      }
      if (url.endsWith('/contents/memoria.md')) {
        return new Response('# Memória Viva\n- [2026-12-09] [rotina] [aprendido] Treina calistenia à noite.', {
          status: 200,
        })
      }
      if (url.endsWith('/contents/inbox.md')) {
        return new Response('- [ ] Revisar projeto hub-ia\n- [x] Tarefa concluída', { status: 200 })
      }
      if (url.includes('/git/trees/main')) {
        return new Response(
          JSON.stringify({
            tree: [
              { path: 'projetos/meu-treino.md', type: 'blob', sha: 's1' },
              { path: 'privado/segredo.md', type: 'blob', sha: 's2' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return new Response('Not found', { status: 404 })
    }

    const ctx = await fetchHubIaContext(
      { GITHUB_HUB_TOKEN: 'ghp_test', GITHUB_HUB_REPO: 'ianrtaniguchi/hub-ia' },
      { fetcher: mockFetch, nowMs: 50_000 },
    )
    expect(ctx.memoryPrompt).toContain('Treina calistenia à noite.')
    expect(ctx.memoryPrompt).toContain('- [ ] Revisar projeto hub-ia')
    expect(ctx.memoryPrompt).not.toContain('Tarefa concluída')
    expect(ctx.memoryPrompt).toContain('projetos/meu-treino.md')
    expect(ctx.memoryPrompt).not.toContain('privado/segredo.md')
  })

  it('registra novo fato em memoria.md via rememberHubFact e evita duplicatas', async () => {
    let putBody: any = null
    const existingMd = '# Memória Viva do Ian\n\n- [2026-12-09] [rotina] [aprendido] Prefere café sem açúcar.\n'
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input)
      if (url.endsWith('/contents/memoria.md') && (!init?.method || init.method === 'GET')) {
        return new Response(
          JSON.stringify({
            sha: 'sha-mem-1',
            content: btoa(unescape(encodeURIComponent(existingMd))),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      if (url.endsWith('/contents/memoria.md') && init?.method === 'PUT') {
        putBody = JSON.parse(String(init.body))
        return new Response(JSON.stringify({ content: { path: 'memoria.md' } }), { status: 200 })
      }
      return new Response('Not found', { status: 404 })
    }

    const dupRes = await rememberHubFact(
      { fact: 'Prefere café sem açúcar.', category: 'preferencia' },
      { GITHUB_HUB_TOKEN: 'ghp_test', GITHUB_HUB_REPO: 'ianrtaniguchi/hub-ia' },
      { fetcher: mockFetch, nowMs: Date.UTC(2026, 11, 10, 15, 0, 0) },
    )
    expect(dupRes.ok).toBe(true)
    expect(dupRes.status).toBe('already_known')
    expect(putBody).toBeNull()

    const addRes = await rememberHubFact(
      { fact: 'Estuda Engenharia no IFES.', category: 'estudo' },
      { GITHUB_HUB_TOKEN: 'ghp_test', GITHUB_HUB_REPO: 'ianrtaniguchi/hub-ia' },
      { fetcher: mockFetch, nowMs: Date.UTC(2026, 11, 10, 15, 0, 0) },
    )
    expect(addRes.ok).toBe(true)
    expect(addRes.status).toBe('remembered')
    expect(putBody.sha).toBe('sha-mem-1')
    const decoded = decodeURIComponent(escape(atob(putBody.content)))
    expect(decoded).toContain('- [2026-12-10] [estudo] [aprendido] Estuda Engenharia no IFES.')
  })

  it('busca notas por nome/conteúdo e lê nota respeitando restrição de caminhos', async () => {
    const noteText = '# Plano de Calistenia\nMeta: front lever em 2027.'
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input)
      if (url.includes('/git/trees/main')) {
        return new Response(
          JSON.stringify({
            tree: [
              { path: 'planos/calistenia.md', type: 'blob', sha: 'p1' },
              { path: 'notas/2026-12-09-ideia.md', type: 'blob', sha: 'n1' },
              { path: 'privado/chaves.md', type: 'blob', sha: 'x1' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      if (url.endsWith('/contents/planos/calistenia.md')) {
        return new Response(
          JSON.stringify({ sha: 'p1', content: btoa(unescape(encodeURIComponent(noteText))) }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      if (url.endsWith('/contents/notas/2026-12-09-ideia.md')) {
        return new Response(
          JSON.stringify({ sha: 'n1', content: btoa(unescape(encodeURIComponent('Ideia de vídeo.'))) }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return new Response('Not found', { status: 404 })
    }

    const searchRes = await searchHubNotes(
      { query: 'front lever' },
      { GITHUB_HUB_TOKEN: 'ghp_test', GITHUB_HUB_REPO: 'ianrtaniguchi/hub-ia' },
      { fetcher: mockFetch },
    )
    expect(searchRes.ok).toBe(true)
    expect((searchRes.results as any[])[0].path).toBe('planos/calistenia.md')
    expect((searchRes.results as any[])[0].excerpt).toContain('front lever')

    const readOk = await readHubNoteForAssistant(
      { path: 'planos/calistenia.md' },
      { GITHUB_HUB_TOKEN: 'ghp_test', GITHUB_HUB_REPO: 'ianrtaniguchi/hub-ia' },
      { fetcher: mockFetch },
    )
    expect(readOk.ok).toBe(true)
    expect(readOk.content).toContain('front lever')

    const readBlocked = await readHubNoteForAssistant(
      { path: 'privado/chaves.md' },
      { GITHUB_HUB_TOKEN: 'ghp_test', GITHUB_HUB_REPO: 'ianrtaniguchi/hub-ia' },
      { fetcher: mockFetch },
    )
    expect(readBlocked.ok).toBe(false)
  })

  it('calibra uma persona existente ou cria nova via tuneHubPersona salvando em personas/<id>.md', async () => {
    let putBody: any = null
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input)
      if (url.endsWith('/contents/personas/jarvis.md') && (!init?.method || init.method === 'GET')) {
        return new Response('Not found', { status: 404 })
      }
      if (url.endsWith('/contents/personas/jarvis.md') && init?.method === 'PUT') {
        putBody = JSON.parse(String(init.body))
        return new Response(JSON.stringify({ content: { path: 'personas/jarvis.md' } }), { status: 201 })
      }
      return new Response('Not found', { status: 404 })
    }

    const res = await tuneHubPersona(
      {
        persona_id: 'jarvis',
        instruction: 'Seja mais irônico e direto ao ponto.',
        reasoning_effort: 'high',
      },
      { GITHUB_HUB_TOKEN: 'ghp_test', GITHUB_HUB_REPO: 'ianrtaniguchi/hub-ia' },
      { fetcher: mockFetch, nowMs: Date.UTC(2026, 11, 10, 15, 0, 0) },
    )

    expect(res.ok).toBe(true)
    expect(res.persona_id).toBe('jarvis')
    expect(res.reasoning_effort).toBe('high')
    const decoded = decodeURIComponent(escape(atob(putBody.content)))
    expect(decoded).toContain('reasoning_effort: high')
    expect(decoded).toContain('## Ajustes do Ian')
    expect(decoded).toContain('- [2026-12-10] Seja mais irônico e direto ao ponto.')
  })
})
