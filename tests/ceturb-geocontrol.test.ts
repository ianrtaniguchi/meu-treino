import { describe, expect, it, vi } from 'vitest'
import { listarPontosDeParada, pesquisarPontosDeParada } from '../src/services/ceturbService'

describe('busca Geocontrol de pontos de parada', () => {
  it('cacheia resultados de pesquisa por texto e atualiza quando solicitado', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify([{ id: 721 }]), { status: 200 }))
    const options = { fetcher, workerBaseUrl: 'https://worker.example' }

    await pesquisarPontosDeParada('Rua-cache-geocontrol-2026', options)
    await pesquisarPontosDeParada('Rua-cache-geocontrol-2026', options)
    await pesquisarPontosDeParada('Rua-cache-geocontrol-2026', {
      ...options,
      forceRefresh: true,
    })

    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(fetcher).toHaveBeenCalledWith(
      'https://worker.example/geocontrol/pesquisarPontosDeParada',
      expect.objectContaining({
        body: JSON.stringify({ texto: 'Rua-cache-geocontrol-2026' }),
      }),
    )
  })

  it('carrega e agrega os detalhes de todos os IDs em lotes de até 50', async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const { listaIds } = JSON.parse(String(init?.body)) as { listaIds: number[] }
      return new Response(
        JSON.stringify({
          pontosDeParada: listaIds.map((id) => ({
            idPontoDeParada: id,
            latitude: -20.28,
            longitude: -40.29,
          })),
        }),
        { status: 200 },
      )
    })

    const result = await listarPontosDeParada(
      Array.from({ length: 51 }, (_, index) => 70_000 + index),
      { fetcher, workerBaseUrl: 'https://worker.example', forceRefresh: true },
    )

    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(Array.isArray(result)).toBe(true)
    expect((result as unknown[])).toHaveLength(2)
    expect(JSON.stringify(result)).toContain('"idPontoDeParada":70050')
  })
})
