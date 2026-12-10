import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  isAllowedEsGovResourceUrl,
  queryDadosEsResource,
  resetDadosEsCachesForTest,
  searchDadosEs,
} from '../src/dadosEs'
import {
  DEFAULT_OWNER_UID,
  handleRequest,
  resetWorkerCachesForTest,
  sanitizeTtsText,
  type Env,
} from '../src/index'

function encodeBase64Url(input: string | Uint8Array): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

async function createTestJwtFixture(uid = DEFAULT_OWNER_UID, projectId = 'meu-treino-2007') {
  const keyPair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  )
  const publicJwk = (await crypto.subtle.exportKey('jwk', keyPair.publicKey)) as JsonWebKey
  const kid = 'test-dados-es-kid'
  const nowSec = Math.floor(Date.now() / 1000)
  const header = encodeBase64Url(JSON.stringify({ alg: 'RS256', kid, typ: 'JWT' }))
  const payload = encodeBase64Url(
    JSON.stringify({
      iss: `https://securetoken.google.com/${projectId}`,
      aud: projectId,
      sub: uid,
      user_id: uid,
      iat: nowSec - 10,
      exp: nowSec + 3600,
    }),
  )
  const signingInput = `${header}.${payload}`
  const sig = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    keyPair.privateKey,
    new TextEncoder().encode(signingInput),
  )
  return {
    token: `${signingInput}.${encodeBase64Url(new Uint8Array(sig))}`,
    jwks: { keys: [{ ...publicJwk, kid, use: 'sig', alg: 'RS256' }] },
  }
}

describe('Portal de Dados Abertos do ES (dados.es.gov.br) + Resiliência gpt-oss', () => {
  beforeEach(() => {
    resetDadosEsCachesForTest()
    resetWorkerCachesForTest()
  })

  it('pesquisa conjuntos no CKAN package_search e detalha recursos via dataset_id (package_show)', async () => {
    const mockFetch = vi.fn<typeof fetch>(async (input) => {
      const url = String(input)
      if (url.includes('/package_search?')) {
        expect(url).toContain('q=transcol')
        expect(url).toContain('fq=groups%3Amobilidade')
        return new Response(
          JSON.stringify({
            success: true,
            result: {
              count: 1,
              results: [
                {
                  id: 'ds-1',
                  name: 'ceturb-gvbus',
                  title: 'Passageiros Transportados no Sistema Transcol',
                  notes: 'Série histórica mensal de passageiros do Transcol.',
                  organization: { name: 'ceturb', title: 'CETURB/ES' },
                  groups: [{ name: 'mobilidade', title: 'Mobilidade' }],
                  tags: [{ name: 'transcol' }],
                  resources: [
                    {
                      id: 'res-ds-1',
                      name: 'Passageiros 2026',
                      format: 'CSV',
                      datastore_active: true,
                      url: 'https://dados.es.gov.br/dataset/ceturb-gvbus/resource/res-ds-1/download/2026.csv',
                    },
                  ],
                },
              ],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      if (url.includes('/package_show?id=ceturb-gvbus')) {
        return new Response(
          JSON.stringify({
            success: true,
            result: {
              id: 'ds-1',
              name: 'ceturb-gvbus',
              title: 'Passageiros Transportados no Sistema Transcol',
              organization: { name: 'ceturb', title: 'CETURB/ES' },
              resources: [
                {
                  id: 'res-ds-1',
                  name: 'Passageiros 2026',
                  format: 'CSV',
                  datastore_active: true,
                  url: 'https://dados.es.gov.br/dataset/ceturb-gvbus/resource/res-ds-1/download/2026.csv',
                },
              ],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return new Response('Not found', { status: 404 })
    })

    const searchOut = await searchDadosEs(
      { query: 'transcol', group: 'mobilidade', limit: 5 },
      { fetcher: mockFetch, nowMs: 1_000 },
    )
    expect(searchOut.ok).toBe(true)
    expect(searchOut.total_matches).toBe(1)
    expect((searchOut.datasets as any[])[0].slug).toBe('ceturb-gvbus')
    expect((searchOut.datasets as any[])[0].resources[0].resource_id).toBe('res-ds-1')

    const detailOut = await searchDadosEs(
      { dataset_id: 'ceturb-gvbus' },
      { fetcher: mockFetch, nowMs: 2_000 },
    )
    expect(detailOut.ok).toBe(true)
    expect((detailOut.dataset as any).portal_url).toBe('https://dados.es.gov.br/dataset/ceturb-gvbus')
  })

  it('consulta DataStore ativo e faz fallback seguro de CSV (UTF-8 e Latin-1) quando DataStore está inativo', async () => {
    const latin1Bytes = new Uint8Array([
      // "Município;Escola;Vagas\nVitória;EEEM Arnulpho Mattos;420\nSerra;EEEFM Mestre Álvaro;380\n" em ISO-8859-1
      ...Array.from('Munic\xedpio;Escola;Vagas\nVit\xf3ria;EEEM Arnulpho Mattos;420\nSerra;EEEFM Mestre \xc1lvaro;380\n').map(
        (ch) => ch.charCodeAt(0),
      ),
    ])

    const mockFetch = vi.fn<typeof fetch>(async (input) => {
      const url = String(input)
      if (url.includes('/datastore_search?') && url.includes('resource_id=res-active')) {
        return new Response(
          JSON.stringify({
            success: true,
            result: {
              total: 2,
              fields: [{ id: '_id' }, { id: 'linha' }, { id: 'passageiros' }, { id: '_full_count' }],
              records: [
                { _id: 1, linha: '501', passageiros: 18400, _full_count: 2 },
                { _id: 2, linha: '503', passageiros: 15200, _full_count: 2 },
              ],
            },
          }),
          { status: 200 },
        )
      }
      if (url.includes('/datastore_search?') && url.includes('resource_id=res-csv')) {
        return new Response(
          JSON.stringify({ success: false, error: { message: 'Not found: Resource was not found' } }),
          { status: 404 },
        )
      }
      if (url.includes('/resource_show?id=res-csv')) {
        return new Response(
          JSON.stringify({
            success: true,
            result: {
              id: 'res-csv',
              name: 'Escolas Estaduais SEDU',
              format: 'CSV',
              datastore_active: false,
              url: 'http://dados.es.gov.br/dataset/escolas/download/escolas.csv',
            },
          }),
          { status: 200 },
        )
      }
      if (url === 'https://dados.es.gov.br/dataset/escolas/download/escolas.csv') {
        return new Response(latin1Bytes, { status: 206 })
      }
      return new Response('Not found', { status: 404 })
    })

    const dsOut = await queryDadosEsResource(
      { resource_id: 'res-active', limit: 10 },
      { fetcher: mockFetch },
    )
    expect(dsOut.ok).toBe(true)
    expect(dsOut.source).toBe('ckan_datastore')
    expect(dsOut.fields).toEqual(['_id', 'linha', 'passageiros'])
    expect((dsOut.records as any[])[0]).toEqual({ _id: 1, linha: '501', passageiros: 18400 })

    const csvOut = await queryDadosEsResource(
      {
        resource_id: 'res-csv',
        filters: { municipio: 'Vitória' },
      },
      { fetcher: mockFetch },
    )
    expect(csvOut.ok).toBe(true)
    expect(csvOut.source).toBe('direct_csv_download')
    expect(csvOut.returned).toBe(1)
    expect((csvOut.records as any[])[0]).toEqual({
      Município: 'Vitória',
      Escola: 'EEEM Arnulpho Mattos',
      Vagas: '420',
    })
  })

  it('bloqueia hosts externos e IPs no validador de recursos oficiais *.es.gov.br', () => {
    expect(isAllowedEsGovResourceUrl('https://dados.es.gov.br/dataset/a.csv')?.hostname).toBe(
      'dados.es.gov.br',
    )
    expect(isAllowedEsGovResourceUrl('http://transparencia.es.gov.br/dados.json')?.protocol).toBe(
      'https:',
    )
    expect(isAllowedEsGovResourceUrl('https://evil-dados.es.gov.br.attacker.com/x.csv')).toBeNull()
    expect(isAllowedEsGovResourceUrl('https://127.0.0.1/secret.csv')).toBeNull()
    expect(isAllowedEsGovResourceUrl('file:///etc/passwd')).toBeNull()
  })

  it('executa search_dados_es no loop multi-step do /chat e recupera resposta vazia por finish_reason="length" no gpt-oss', async () => {
    const { token, jwks } = await createTestJwtFixture()
    const env: Env = {
      GROQ_API_KEY: 'gsk_test_valid_groq_secret_key_1234567890',
      FIREBASE_PROJECT_ID: 'meu-treino-2007',
      OWNER_UID: DEFAULT_OWNER_UID,
      ALLOWED_UIDS: DEFAULT_OWNER_UID,
      ALLOWED_ORIGINS: 'https://meu-treino.pages.dev',
    }

    const groqBodies: Array<Record<string, any>> = []
    let groqTurn = 0

    const mockFetch = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input)
      if (url.includes('securetoken@system.gserviceaccount.com')) {
        return new Response(JSON.stringify(jwks), { status: 200 })
      }
      if (url.includes('dados.es.gov.br/api/3/action/package_search')) {
        return new Response(
          JSON.stringify({
            success: true,
            result: {
              count: 1,
              results: [
                {
                  id: 'ds-es-1',
                  name: 'despesas-es',
                  title: 'Despesas Orçamentárias do Estado do ES',
                  organization: { name: 'sefaz', title: 'SEFAZ-ES' },
                  resources: [
                    {
                      id: 'res-sefaz-1',
                      name: 'Despesas 2026',
                      format: 'CSV',
                      datastore_active: true,
                      url: 'https://dados.es.gov.br/despesas-2026.csv',
                    },
                  ],
                },
              ],
            },
          }),
          { status: 200 },
        )
      }
      if (url.includes('api.groq.com/openai/v1/chat/completions')) {
        const parsedBody = JSON.parse(String(init?.body ?? '{}'))
        groqBodies.push(parsedBody)
        groqTurn++

        if (groqTurn === 1) {
          // 1º turno: modelo decide consultar search_dados_es
          return new Response(
            JSON.stringify({
              choices: [
                {
                  finish_reason: 'tool_calls',
                  message: {
                    role: 'assistant',
                    content: null,
                    tool_calls: [
                      {
                        id: 'call_dados_1',
                        type: 'function',
                        function: {
                          name: 'search_dados_es',
                          arguments: JSON.stringify({ query: 'despesas' }),
                        },
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200 },
          )
        }

        if (groqTurn === 2) {
          // 2º turno: simula esgotamento de tokens no raciocínio (finish_reason: "length" e content vazio)
          return new Response(
            JSON.stringify({
              choices: [
                {
                  finish_reason: 'length',
                  message: {
                    role: 'assistant',
                    content: '',
                    reasoning: 'pensamento longo demais...',
                  },
                },
              ],
            }),
            { status: 200 },
          )
        }

        // 3º turno (retry automático com reasoning_effort: "low"): devolve a resposta final limpa
        return new Response(
          JSON.stringify({
            choices: [
              {
                finish_reason: 'stop',
                message: {
                  role: 'assistant',
                  content: 'Encontrei o conjunto **Despesas Orçamentárias do Estado do ES** (SEFAZ-ES) em dados.es.gov.br.',
                },
              },
            ],
          }),
          { status: 200 },
        )
      }
      return new Response('Not found', { status: 404 })
    })

    const req = new Request('https://worker.local/chat', {
      method: 'POST',
      headers: {
        Origin: 'https://meu-treino.pages.dev',
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messages: [
          // Simula cliente com prompt legado que já tinha dispatch_pc_task mas ainda não tinha search_dados_es
          { role: 'system', content: 'Sistema base com dispatch_pc_task habilitado.' },
          { role: 'user', content: 'Quais bases de despesas existem no Portal de Dados Abertos do ES?' },
        ],
      }),
    })

    const res = await handleRequest(req, env, { fetcher: mockFetch })
    expect(res.status).toBe(200)
    const json = (await res.json()) as Record<string, any>

    expect(json.choices[0].message.content).toContain('Despesas Orçamentárias do Estado do ES')
    expect(json.agent_steps).toHaveLength(1)
    expect(json.agent_steps[0].tool).toBe('search_dados_es')

    // Garante que a instrução de dados.es.gov.br foi injetada e o retry usou reasoning_effort="low"
    expect(groqBodies[0].messages[0].content).toContain('https://dados.es.gov.br/')
    expect(groqBodies[1].reasoning_effort).toBe('medium')
    expect(groqBodies[2].reasoning_effort).toBe('low')
  })

  it('humaniza expressões LaTeX no sanitizeTtsText do Worker', () => {
    const spoken = sanitizeTtsText('Fórmula: \\[ \\int u\\,dv = uv - \\int v\\,du \\]')
    expect(spoken).toContain('integral u dv = uv - integral v du')
    expect(spoken).not.toContain('\\int')
    expect(spoken).not.toContain('\\[')
  })
})
