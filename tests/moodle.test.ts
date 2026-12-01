import { describe, expect, it, vi } from 'vitest'
import {
  clearMoodleToken,
  handleMoodleApiResponse,
  MOODLE_TOKEN_STORAGE_KEY,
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
    expect(handleMoodleApiResponse({ errorcode: 'invalidlogin' }, storage)).toBe(false)
  })

  it('limpa apenas a chave do token ao desconectar', () => {
    const storage = makeStorage()
    storage.setItem(MOODLE_TOKEN_STORAGE_KEY, 'token-moodle')
    storage.setItem('other-local-value', 'keep')

    clearMoodleToken(storage)

    expect([...storage.values.entries()]).toEqual([['other-local-value', 'keep']])
  })
})
