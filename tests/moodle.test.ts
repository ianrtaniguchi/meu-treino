import { describe, expect, it, vi } from 'vitest'
import {
  clearMoodleToken,
  handleMoodleApiResponse,
  MOODLE_TOKEN_STORAGE_KEY,
  core_enrol_get_users_courses,
  core_webservice_get_site_info,
  filterMoodleCoursesForCurrentSemester,
  mod_assign_get_assignments,
  readMoodleToken,
  requestMoodleToken,
} from '../src/lib/moodle'

function makeStorage() {
  const values = new Map<string, string>()
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  }
}

describe('conexão Moodle', () => {
  it('exibe somente disciplinas ativas e acessadas desde o início do semestre atual', () => {
    const semesterStart = new Date(2026, 6, 1).getTime() / 1000
    const courses = [
      { id: 1, fullname: 'Disciplina atual', lastaccess: semesterStart },
      { id: 2, fullname: 'Disciplina sem acesso recente', lastaccess: semesterStart - 1 },
      { id: 3, fullname: 'Disciplina concluída', completed: true, lastaccess: semesterStart },
      { id: 4, fullname: 'Disciplina oculta', hidden: true, lastaccess: semesterStart },
      { id: 5, fullname: 'Disciplina sem lastaccess' },
    ]

    expect(filterMoodleCoursesForCurrentSemester(courses, new Date(2026, 8, 15)).map(({ id }) => id))
      .toEqual([1, 5])
  })

  it('persiste somente o token local e não armazena nome ou senha', async () => {
    const storage = makeStorage()
    const password = 'senha-inventada-139'
    const fetcher = vi.fn(async () =>
      new Response(JSON.stringify({ token: 'token-moodle-local', privatetoken: 'privado-descartado' }), {
        status: 200,
      }),
    )

    await requestMoodleToken(
      { baseUrl: 'https://ava.ifes.edu.br', username: 'aluno-teste', password },
      {
        fetcher,
        getIdToken: async () => 'firebase-id-token',
        storage,
        workerUrl: 'https://worker.example',
      },
    )

    expect(fetcher).toHaveBeenCalledWith(
      'https://worker.example/moodle/token',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ Authorization: 'Bearer firebase-id-token' }),
        body: JSON.stringify({
          baseUrl: 'https://ava.ifes.edu.br',
          username: 'aluno-teste',
          password,
        }),
      }),
    )
    expect([...storage.values.entries()]).toEqual([[MOODLE_TOKEN_STORAGE_KEY, 'token-moodle-local']])
    expect(readMoodleToken(storage)).toBe('token-moodle-local')
    expect(JSON.stringify([...storage.values.entries()])).not.toContain(password)
    expect(JSON.stringify([...storage.values.entries()])).not.toContain('aluno-teste')
  })

  it('substitui erros do Worker que poderiam ecoar a senha por mensagem genérica', async () => {
    const password = 'senha-inventada-echo-224'
    await expect(
      requestMoodleToken(
        { baseUrl: 'https://ava.ifes.edu.br', username: 'aluno-teste', password },
        {
          fetcher: async () =>
            new Response(JSON.stringify({ error: `falha com ${password}` }), { status: 500 }),
          getIdToken: async () => 'firebase-id-token',
          storage: makeStorage(),
          workerUrl: 'https://worker.example',
        },
      ),
    ).rejects.toThrow('serviço não respondeu')
    await expect(
      requestMoodleToken(
        { baseUrl: 'https://ava.ifes.edu.br', username: 'aluno-teste', password },
        {
          fetcher: async () => {
            throw new Error(`rede ${password}`)
          },
          getIdToken: async () => 'firebase-id-token',
          storage: makeStorage(),
          workerUrl: 'https://worker.example',
        },
      ),
    ).rejects.not.toThrow(password)
  })

  it('remove o token local ao detectar token inválido do Moodle', () => {
    const storage = makeStorage()
    storage.setItem(MOODLE_TOKEN_STORAGE_KEY, 'token-expirado')

    expect(handleMoodleApiResponse({ errorcode: 'invalidtoken' }, storage)).toBe(true)
    expect(readMoodleToken(storage)).toBeNull()
    storage.setItem(MOODLE_TOKEN_STORAGE_KEY, 'token-expirado')
    expect(handleMoodleApiResponse({ errorcode: 'accessexception' }, storage)).toBe(true)
    expect(readMoodleToken(storage)).toBeNull()
    expect(handleMoodleApiResponse({ errorcode: 'invalidlogin' }, storage)).toBe(false)
    expect(handleMoodleApiResponse({ exception: 'moodle_exception' }, storage)).toBe(false)
  })

  it('consulta as tarefas de cada disciplina pelo endpoint REST e preserva o token ao receber 429', async () => {
    const storage = makeStorage()
    storage.setItem(MOODLE_TOKEN_STORAGE_KEY, 'token-moodle')
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ courses: [] }), { status: 200 }))

    await mod_assign_get_assignments([12, 34], 'https://ava.ifes.edu.br', {
      fetcher,
      getIdToken: async () => 'firebase-id-token',
      storage,
      workerUrl: 'https://worker.example',
    })

    expect(fetcher).toHaveBeenCalledWith(
      'https://worker.example/moodle/rest',
      expect.objectContaining({
        body: JSON.stringify({
          baseUrl: 'https://ava.ifes.edu.br',
          wstoken: 'token-moodle',
          wsfunction: 'mod_assign_get_assignments',
          params: { 'courseids[0]': '12', 'courseids[1]': '34' },
        }),
      }),
    )

    await expect(
      mod_assign_get_assignments([12], 'https://ava.ifes.edu.br', {
        fetcher: async () => new Response(JSON.stringify({ errorcode: 'accessexception' }), { status: 429 }),
        getIdToken: async () => 'firebase-id-token',
        storage,
        workerUrl: 'https://worker.example',
      }),
    ).rejects.toThrow('limite de tentativas por hora atingido')
    expect(readMoodleToken(storage)).toBe('token-moodle')
  })

  it('sincroniza site info e cursos pelo Worker com userid e a resposta real do Moodle', async () => {
    const storage = makeStorage()
    storage.setItem(MOODLE_TOKEN_STORAGE_KEY, 'token-moodle')
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body)) as {
        wsfunction: string
        params: Record<string, string>
      }
      return new Response(
        JSON.stringify(
          request.wsfunction === 'core_webservice_get_site_info'
            ? { userid: 42, username: 'aluno-teste' }
            : [{ id: 101, fullname: 'Disciplina em andamento', shortname: 'DISC-101' }],
        ),
        { status: 200 },
      )
    })
    const options = {
      fetcher,
      getIdToken: async () => 'firebase-id-token',
      storage,
      workerUrl: 'https://worker.example',
    }

    const { userid } = await core_webservice_get_site_info('https://ava3.cefor.ifes.edu.br', options)
    const courses = await core_enrol_get_users_courses(
      userid,
      'https://ava3.cefor.ifes.edu.br',
      options,
    )

    expect(userid).toBe(42)
    expect(courses).toEqual([
      { id: 101, fullname: 'Disciplina em andamento', shortname: 'DISC-101' },
    ])
    expect(fetcher).toHaveBeenNthCalledWith(
      2,
      'https://worker.example/moodle/rest',
      expect.objectContaining({
        body: JSON.stringify({
          baseUrl: 'https://ava3.cefor.ifes.edu.br',
          wstoken: 'token-moodle',
          wsfunction: 'core_enrol_get_users_courses',
          params: { userid: '42' },
        }),
      }),
    )
  })

  it.each([403, 502, 504])('não chama o host do Moodle quando o Worker retorna %i', async (status) => {
    const storage = makeStorage()
    storage.setItem(MOODLE_TOKEN_STORAGE_KEY, 'token-moodle')
    const fetcher = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      expect(String(input)).toBe('https://worker.example/moodle/rest')
      return new Response(JSON.stringify({ error: `Moodle indisponível (${status})` }), { status })
    })

    await expect(
      core_webservice_get_site_info('https://ava3.cefor.ifes.edu.br', {
        fetcher,
        getIdToken: async () => 'firebase-id-token',
        storage,
        workerUrl: 'https://worker.example',
      }),
    ).rejects.toThrow(`Moodle indisponível (${status})`)

    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('não tenta contornar por CORS quando a requisição ao Worker falha por rede', async () => {
    const storage = makeStorage()
    storage.setItem(MOODLE_TOKEN_STORAGE_KEY, 'token-moodle')
    const fetcher = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      expect(String(input)).toBe('https://worker.example/moodle/rest')
      throw new TypeError('Failed to fetch')
    })

    await expect(
      core_webservice_get_site_info('https://ava3.cefor.ifes.edu.br', {
        fetcher,
        getIdToken: async () => 'firebase-id-token',
        storage,
        workerUrl: 'https://worker.example',
      }),
    ).rejects.toThrow('serviço não respondeu')
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('exibe a mensagem detalhada de exceção retornada pelo Moodle através do Worker', async () => {
    const storage = makeStorage()
    storage.setItem(MOODLE_TOKEN_STORAGE_KEY, 'token-moodle')
    const fetcher = vi.fn(async () =>
      new Response(
        JSON.stringify({
          error: 'Parâmetro courseids inválido',
          exception: 'invalid_parameter_exception',
          errorcode: 'invalidparameter',
        }),
        { status: 502 },
      ),
    )

    await expect(
      core_webservice_get_site_info('https://ava3.cefor.ifes.edu.br', {
        fetcher,
        getIdToken: async () => 'firebase-id-token',
        storage,
        workerUrl: 'https://worker.example',
      }),
    ).rejects.toThrow('Parâmetro courseids inválido')
  })

  it('limpa apenas a chave do token ao desconectar', () => {
    const storage = makeStorage()
    storage.setItem(MOODLE_TOKEN_STORAGE_KEY, 'token-moodle')
    storage.setItem('other-local-value', 'keep')

    clearMoodleToken(storage)

    expect([...storage.values.entries()]).toEqual([['other-local-value', 'keep']])
  })
})
