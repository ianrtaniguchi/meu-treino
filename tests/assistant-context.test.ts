import { describe, expect, it } from 'vitest'
import { compactToolResult, planContext, recoveryTools, selectContextMemory, selectHistory, usesAdaptiveContext } from '../shared/assistant-context'

describe('política de contexto adaptativo', () => {
  it.each([
    'Queria conversar um pouquinho sobre como andam as coisas.',
    'No treino me senti sozinho e só queria desabafar.',
    'Paguei a compra e fiquei triste. Posso desabafar?',
  ])('reconhece conversa com nuances sem abrir ferramentas: %s', (text) => {
    expect(planContext(text, []).selected.size).toBe(0)
  })

  it('seleciona domínios combinados e restringe a escrita ao pedido explícito', () => {
    const plan = planContext('Registra meu almoço e analisa meu treino atual.', [])
    expect(plan.domains).toEqual(['treino', 'dieta'])
    expect([...plan.selected]).toContain('propose_meal')
    expect([...plan.selected]).toContain('get_weekly_summary')
    expect([...plan.selected]).not.toContain('propose_routine')
    expect([...plan.selected]).not.toContain('get_expense_summary')
  })

  it('usa a pergunta anterior para uma leitura elíptica e limita a recuperação', () => {
    const plan = planContext('E no último?', [{ role: 'user', content: 'Compare meus treinos.' }])
    expect(plan.selected.has('get_weekly_summary')).toBe(true)
    const recovered = recoveryTools('[[HUB_NEED_READ:dieta,gastos,agenda,pc]]', plan)
    expect(recovered?.has('get_diet_summary')).toBe(true)
    expect(recovered?.has('get_expense_summary')).toBe(false)
    expect(recovered?.has('criar_evento')).toBe(false)
    expect(recoveryTools('texto [[HUB_NEED_READ:treino]]', plan)).toBeNull()
  })

  it('seleciona trocas e memórias relevantes para conversas emocionais longas', () => {
    const history = [
      { role: 'user', content: 'Quando ouço jazz lembro da minha avó.' },
      { role: 'assistant', content: 'Vocês ouviam música juntas?' },
      ...Array.from({ length: 16 }, (_, i) => [
        { role: 'user', content: 'Outro assunto sobre programação e planos ' + i },
        { role: 'assistant', content: 'Podemos falar depois.' },
      ]).flat(),
    ]
    const plan = planContext('A saudade da minha avó voltou quando ouvi jazz.', history)
    expect(plan.profile).toBe('continuity')
    expect(plan.budget.history).toBeGreaterThan(planContext('Oi', []).budget.history)
    expect(selectHistory(history, plan)).toEqual(expect.arrayContaining(history.slice(0, 2)))
    expect(selectContextMemory([
      { source: 'memoria', text: 'Jazz fazia lembrar a avó.' },
      { source: 'inbox', text: 'Comprar pilhas.' },
    ], plan)).toHaveLength(1)
  })

  it('preserva agregados e sinaliza cortes em resultados grandes', () => {
    const result = JSON.parse(compactToolResult(JSON.stringify({
      total: 12, unidade: 'kg', items: Array.from({ length: 100 }, (_, id) => ({ id, series: 3 })),
    }), 120))
    expect(result).toMatchObject({ partial: true, data: { total: 12, unidade: 'kg', items: { totalItems: 100 } } })
  })

  it('restringe a ativação às personas aprovadas, ao proprietário e à nuvem', () => {
    expect(usesAdaptiveContext(true, 'mita', false)).toBe(true)
    expect(usesAdaptiveContext(true, 'jarvis', false)).toBe(true)
    expect(usesAdaptiveContext(true, 'tatico', false)).toBe(false)
    expect(usesAdaptiveContext(false, 'mita', false)).toBe(false)
    expect(usesAdaptiveContext(true, 'mita', true)).toBe(false)
  })
})
