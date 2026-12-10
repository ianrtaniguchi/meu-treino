import { describe, expect, it } from 'vitest'
import { irisWakeCommand, irisRecordingDecision, runIrisConversation } from '../src/lib/irisConversation'

describe('Iris', () => {
  it('requires the name at the start of the phrase and preserves the command', () => {
    expect(irisWakeCommand('Oi, Íris, registre o treino')).toBe('registre o treino')
    expect(irisWakeCommand('Iris')).toBe('')
    expect(irisWakeCommand('falei com a Iris')).toBeNull()
    expect(irisWakeCommand('Irison')).toBeNull()
  })

  it('ends after a pause only if speech was sustained', () => {
    expect(irisRecordingDecision(9700, 9400, 210)).toBe('listen')
    expect(irisRecordingDecision(10500, 9400, 210)).toBe('send')
    expect(irisRecordingDecision(15000, 3000, 60)).toBe('discard')
    expect(irisRecordingDecision(30000, 29900, 1000)).toBe('send')
  })

  it('waits for playback and skips sending a result after cancellation', async () => {
    const controller = new AbortController()
    const calls: string[] = []
    let release!: () => void
    const playback = new Promise<void>((resolve) => { release = resolve })
    let startedPlayback!: () => void
    const playing = new Promise<void>((resolve) => { startedPlayback = resolve })
    const conversation = runIrisConversation(controller.signal, {
      listen: async () => {
        calls.push('escutar')
        return calls.length === 1 ? 'como foi o treino?' : null
      },
      reply: async (text) => { calls.push(text); return { id: 'a1', content: 'Muito bem.' } },
      speak: async (reply) => { calls.push(reply.content); startedPlayback(); await playback },
    })
    await playing
    expect(calls).toEqual(['escutar', 'como foi o treino?', 'Muito bem.'])
    release()
    await conversation
    expect(calls).toEqual(['escutar', 'como foi o treino?', 'Muito bem.', 'escutar'])

    const pending = new AbortController()
    await runIrisConversation(pending.signal, {
      listen: async () => { pending.abort(); return 'mensagem cancelada' },
      reply: async () => { throw new Error('Envio indevido') },
      speak: async () => { throw new Error('Reprodução indevida') },
    })
  })
})
