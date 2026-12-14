import fs from 'node:fs'
import path from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildBackup, importBackup } from '../src/data/backup'
import { db, runApplyingRemote, SYNCABLE_SETTINGS } from '../src/data/db'
import { ensureSeed } from '../src/data/seed'
import { OWNER_UID } from '../src/assistantConfig'
import {
  applyConfirmedDraft,
  ASSISTANT_HISTORY_KEY,
  ASSISTANT_TOOLS,
  buildSystemPrompt,
  cancelPushReminderCard,
  clearAssistantHistory,
  confirmCalendarCard,
  executeAssistantTool,
  extractFinalAssistantContent,
  getAssistantToolsForUser,
  getToolStatusLabel,
  isCurrentUserOwner,
  loadAssistantHistory,
  saveAssistantHistory,
  sendAssistantTurn,
  SYSTEM_PROMPT,
  validateDraft,
  type AssistantDraft,
  type ChatTurnMessage,
} from '../src/lib/assistant'
import {
  describeMediaError,
  detectSupportedAudioMime,
  extensionForAudioMime,
  filenameForAudioMime,
  transcribeAudioClip,
} from '../src/lib/audioRecorder'
import {
  AssistantErrorBubble,
  AssistantMarkdown,
  AssistantTypingBubble,
  computeIsNearBottom,
  formatAssistantErrorMessage,
  mergeVisibleMessages,
  runTextTurnWithGuard,
  type AssistantFailedTurn,
} from '../src/tabs/Assistente'

async function resetDb() {
  await db.delete()
  await db.open()
  await ensureSeed()
  await db.outbox.clear()
}

function listFilesRecursive(dir: string): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true })
  const out: string[] = []
  for (const e of entries) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) out.push(...listFilesRecursive(full))
    else out.push(full)
  }
  return out
}

function mockLocalModelRequest(url: RequestInfo | URL) {
  if (String(url).endsWith('/chat/local-ready')) {
    return Response.json({ ready: true, models: [{ key: 'installed-model', name: 'Modelo de teste', loaded: false }] })
  }
  if (String(url).endsWith('/chat/local-load')) {
    return new Response('{"progress":0.5}\n{"loaded":true}\n')
  }
}

describe('Assistente de IA no App (ferramentas, rascunhos, privacidade e isolamento)', () => {
  beforeEach(async () => {
    await resetDb()
  })

  it.each([
    ['groq_rate_limit', 'limite (TPM) da Groq atingido.'],
    ['worker_minute_limit', 'limite de requisições por minuto do Meu Treino atingido.'],
    ['worker_daily_limit', 'limite diário de mensagens do Meu Treino atingido.'],
  ])('mostra a origem de %s e aguarda a janela indicada sem reenviar', async (code, message) => {
    const started = Date.now()
    const fetcher = vi.fn(async () => Response.json({ code, error: `error: ${message}` }, {
      status: 429, headers: { 'Retry-After': '31' },
    }))
    const error = await sendAssistantTurn('Oi', [], { getToken: async () => 'test-token', fetcher })
      .catch((failure: unknown) => failure)
    expect(error).toMatchObject({ message: expect.stringContaining(message) })
    const retryAt = (error as { retryAt: number }).retryAt
    expect(retryAt).toBeGreaterThanOrEqual(started + 31_000)
    expect(retryAt).toBeLessThanOrEqual(Date.now() + 31_000)
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('reaproveita uma escrita executada quando a pessoa tenta novamente o mesmo turno', async () => {
    let writes = 0
    let conversations = 0
    const toolName = 'create_push_reminder'
    const options = {
      userUid: OWNER_UID, personaId: 'jarvis', turnId: 'manual-retry-fixture',
      getToken: async () => 'owner-token',
      fetcher: async (_url: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body))
        if (body.reminder_action) {
          writes++
          return Response.json({ reminder: { id: 'fixture', title: 'Aula' } })
        }
        conversations++
        if (conversations === 2) return Response.json({ error: 'Falha fictícia' }, { status: 502 })
        if (body.adaptive_context.round === 0) {
          return Response.json({
            context_calls: 1, context_offered_tools: [toolName],
            choices: [{ message: { tool_calls: [{
              id: 'tool-1', type: 'function', function: { name: toolName, arguments: '{"title":"Aula"}' },
            }] } }],
          })
        }
        expect(body.adaptive_context.outcomes).toEqual([])
        return Response.json({ choices: [{ message: { content: 'Lembrete pronto.' } }] })
      },
    }
    await expect(sendAssistantTurn('Crie um lembrete de aula.', [], options)).rejects.toThrow(/Falha fictícia/i)
    const reply = await sendAssistantTurn('Crie um lembrete de aula.', [], options)
    expect(reply.reminderCards).toHaveLength(1)
    expect(writes).toBe(1)
  })

  it.each([undefined, false, true])('envia modo explícito e protege contexto local: %s', async (unrestricted) => {
    const requests: any[] = []
    const reply = await sendAssistantTurn('Pergunta atual', [
      { id: 'cloud', role: 'user', content: 'Histórico normal', createdAt: 1 },
      { id: 'local', role: 'user', content: 'Histórico local privado', createdAt: 2, unrestricted: true },
    ], {
      unrestricted,
      getToken: async () => 'test-token',
      fetcher: async (url, init) => {
        const local = mockLocalModelRequest(url)
        if (local) return local
        requests.push(JSON.parse(String(init?.body)))
        return Response.json({ choices: [{ message: { content: 'Resposta' } }] })
      },
    })
    expect(requests).toHaveLength(1)
    expect(requests[0].unrestricted).toBe(unrestricted === true)
    expect(requests[0].messages.some((m: any) => m.content === 'Histórico local privado')).toBe(unrestricted === true)
    expect(reply.unrestricted).toBe(unrestricted === true)
  })

  it('mantém o modo local após ferramentas e na síntese final', async () => {
    const requests: any[] = []
    await sendAssistantTurn('Consulte os dados', [], {
      unrestricted: true,
      getToken: async () => 'test-token',
      fetcher: async (url, init) => {
        const local = mockLocalModelRequest(url)
        if (local) return local
        const body = JSON.parse(String(init?.body))
        requests.push(body)
        return Response.json({ choices: [{ message: body.tool_choice === 'none'
          ? { content: 'Concluído' }
          : { content: null, tool_calls: [{ id: 'call', type: 'function', function: { name: 'unknown_test_tool', arguments: '{}' } }] },
        }] })
      },
    })
    expect(requests).toHaveLength(7)
    expect(requests.every((r) => r.unrestricted === true && r.local_model === 'installed-model')).toBe(true)
    expect(requests[6].tool_choice).toBe('none')
  })

  it('exibe erro 503 local e libera o envio para tentar novamente', async () => {
    const inFlightRef = { current: false }
    let finished = false
    let failure: AssistantFailedTurn | undefined
    const ok = await runTextTurnWithGuard({
      text: 'Teste local', userMsg: { id: 'local', role: 'user', content: 'Teste local', createdAt: 1 },
      priorHistory: [], activeUid: null, unrestricted: true, inFlightRef,
      onStart: () => {}, onStatus: () => {}, onSuccess: () => { throw new Error('Unexpected success') },
      onError: (error) => { failure = error }, onFinally: () => { finished = true },
      saveHistory: async () => {},
      sendTurn: (text, history, options) => sendAssistantTurn(text, history, {
        ...options, getToken: async () => 'test-token',
        fetcher: async (url) => mockLocalModelRequest(url) ?? Response.json({ error: 'O modo Unrestricted está offline ou indisponível no momento.' }, { status: 503 }),
      }),
    })
    expect(ok).toBe(false)
    expect(failure?.message).toContain('Unrestricted está offline')
    expect(failure?.retryPayload.userMsg.unrestricted).toBe(true)
    expect(inFlightRef.current).toBe(false)
    expect(finished).toBe(true)
  })

  it('cancela um turno por voz antes da chamada se o modo conversa for encerrado ao salvar', async () => {
    const controller = new AbortController()
    let requests = 0
    let errors = 0
    const ok = await runTextTurnWithGuard({
      text: 'Como foi o treino?',
      userMsg: { id: 'turno-voz', role: 'user', content: 'Como foi o treino?', createdAt: 1 },
      priorHistory: [],
      activeUid: null,
      signal: controller.signal,
      inFlightRef: { current: false },
      onStart: () => {},
      onStatus: () => {},
      onSuccess: () => {},
      onError: () => { errors++ },
      onFinally: () => {},
      saveHistory: async () => { controller.abort() },
      sendTurn: async () => {
        requests++
        return { id: 'resposta', role: 'assistant', content: 'Resposta', createdAt: 2 }
      },
    })
    expect({ ok, requests, errors }).toEqual({ ok: false, requests: 0, errors: 0 })
  })

  it('monta e executa as ferramentas somente de leitura retornando apenas o resumo necessário', async () => {
    const toolNames = ASSISTANT_TOOLS.map((t) => t.function.name)
    expect(toolNames).toEqual([
      'get_weekly_summary',
      'get_exercise_history',
      'get_diet_summary',
      'get_body_evolution',
      'list_exercises_and_routines',
      'propose_meal',
      'propose_expense',
      'get_expense_summary',
      'propose_routine',
      'propose_body_weight',
      'criar_evento',
      'editar_evento',
      'listar_eventos',
      'apagar_evento',
      'create_push_reminder',
      'list_push_reminders',
      'cancel_push_reminder',
      'create_faculty_deadline',
      'list_faculty_deadlines',
      'check_pc_status',
      'dispatch_pc_task',
      'resume_pc_task',
      'get_pc_task_status',
      'delegate_github_task',
      'save_hub_note',
      'remember_hub_fact',
      'search_hub_notes',
      'read_hub_note',
      'tune_persona',
      'search_dados_es',
      'query_dados_es_resource',
    ])

    const ex = (await db.exercises.toArray())[0]
    await db.sessions.put({
      id: 'sess-1',
      date: '2026-11-14',
      name: 'Treino Empurrar',
      notes: '',
      entries: [
        {
          exerciseId: ex.id,
          sets: [
            { id: 's1', value: 12, load: 0 },
            { id: 's2', value: 10, load: 5 },
          ],
        },
      ],
      createdAt: 1000,
    })
    await db.meals.put({
      id: 'meal-1',
      date: '2026-11-14',
      type: 'almoco',
      items: [{ name: 'Frango grelhado', qty: '200 g', kcal: 330, p: 62, c: 0, g: 7 }],
      createdAt: 1000,
    })
    await db.body.put({
      id: 'body-2026-11-14',
      date: '2026-11-14',
      weight: 74.2,
      measures: { cintura: 78 },
    })

    const refNow = new Date(2026, 10, 15, 12, 0)
    const weekly = await executeAssistantTool('get_weekly_summary', { referenceDate: '2026-11-15' }, refNow)
    expect(weekly.dataLabel).toContain('resumo da semana')
    expect(weekly.result.workoutsCount).toBe(1)
    expect(weekly.result.totalSets).toBe(2)

    const exHist = await executeAssistantTool('get_exercise_history', { query: ex.name, limit: 5 }, refNow)
    expect(exHist.result.found).toBe(true)
    expect(exHist.result.totalSessions).toBe(1)

    const diet = await executeAssistantTool('get_diet_summary', { date: '2026-11-14' }, refNow)
    expect(diet.result.daysLogged).toBe(1)

    const body = await executeAssistantTool('get_body_evolution', { days: 30 }, refNow)
    expect((body.result.entries as any[]).length).toBeGreaterThanOrEqual(1)

    const list = await executeAssistantTool('list_exercises_and_routines', {})
    expect((list.result.exercises as any[]).length).toBeGreaterThan(0)
  })

  it('cria e lista prazos de Faculdade com os lembretes push vinculados', async () => {
    const secondaryTools = getAssistantToolsForUser('secondary-account').map((tool) => tool.function.name)
    expect(secondaryTools).toContain('create_faculty_deadline')
    expect(secondaryTools).toContain('list_faculty_deadlines')
    expect(secondaryTools).not.toContain('criar_evento')

    let reminderNumber = 0
    const fetcher: typeof fetch = async () => {
      reminderNumber += 1
      return new Response(JSON.stringify({ reminder: { id: `push-${reminderNumber}` } }), { status: 200 })
    }
    const now = new Date(2026, 10, 15, 12, 0)
    const created = await executeAssistantTool(
      'create_faculty_deadline',
      { courseName: 'Cálculo II', type: 'prova', date: '2026-11-20', time: '10:00' },
      now,
      { fetcher, getToken: async () => 'firebase-token', workerUrl: 'https://worker.example' },
    )
    expect(created.result.remindersScheduled).toBe(2)

    const listed = await executeAssistantTool(
      'list_faculty_deadlines',
      { courseName: 'calculo ii', status: 'pendente' },
      now,
    )
    expect(listed.result.count).toBe(1)
    expect((listed.result.deadlines as any[])[0]).toMatchObject({
      courseName: 'Cálculo II',
      type: 'prova',
      date: '2026-11-20',
      reminderIds: ['push-1', 'push-2'],
    })
  })

  it('valida rascunhos antes de gravar e NUNCA grava automaticamente quando o modelo propõe escrita', async () => {
    const mealsBefore = await db.meals.count()
    const routinesBefore = await db.routines.count()
    const bodyBefore = await db.body.count()
    const expensesBefore = await db.expenses.count()

    // 1. Modelo propõe refeição, rotina e peso: banco continua intacto
    const mealProposal = await executeAssistantTool('propose_meal', {
      date: '2026-11-15',
      type: 'jantar',
      items: [{ name: 'Ovos mexidos', qty: '3 unid', kcal: 240, p: 18, c: 2, g: 16 }],
    })
    const ex = (await db.exercises.toArray())[0]
    const routineProposal = await executeAssistantTool('propose_routine', {
      name: 'Fullbody Calistenia',
      exercises: [ex.name],
    })
    const bodyProposal = await executeAssistantTool('propose_body_weight', {
      date: '2026-11-15',
      weight: 73.8,
      measures: { cintura: 77.5 },
    })
    const expenseProposal = await executeAssistantTool(
      'propose_expense',
      { amount: 30, category: 'Alimentação', merchantNote: 'Mercado', date: '2026-11-15' },
      new Date('2026-11-15T10:00:00-03:00'),
      { userUid: OWNER_UID },
    )

    expect(await db.meals.count()).toBe(mealsBefore)
    expect(await db.routines.count()).toBe(routinesBefore)
    expect(await db.body.count()).toBe(bodyBefore)
    expect(await db.expenses.count()).toBe(expensesBefore)
    expect(expenseProposal.result).toEqual({
      status: 'draft_created',
      confirmationRequired: true,
      note: 'Rascunho disponível no app; aguarde a confirmação explícita antes de salvar.',
    })
    expect(expenseProposal.draft).toMatchObject({
      kind: 'expense',
      amountCents: 3000,
      category: 'Alimentação',
      merchantNote: 'Mercado',
    })

    // 2. Validação rejeita rascunhos inválidos antes de gravar
    expect(() =>
      validateDraft({
        id: 'bad-1',
        kind: 'meal',
        status: 'pending',
        date: 'data-invalida',
        mealType: 'jantar',
        items: [],
      }),
    ).toThrow()

    expect(() =>
      validateDraft({
        id: 'bad-2',
        kind: 'body',
        status: 'pending',
        date: '2026-11-15',
        weight: 999, // fora da faixa
        measures: {},
      }),
    ).toThrow()

    expect(() =>
      validateDraft({
        id: 'bad-expense',
        kind: 'expense',
        status: 'pending',
        date: '2026-11-15',
        amountCents: 3000,
        category: 'Conta 123456',
      }),
    ).toThrow(/categoria válida/i)

    // 3. Somente após confirmação explícita (applyConfirmedDraft) os dados são gravados no Dexie
    await applyConfirmedDraft(mealProposal.draft as AssistantDraft)
    await applyConfirmedDraft(routineProposal.draft as AssistantDraft)
    await applyConfirmedDraft(bodyProposal.draft as AssistantDraft)
    const expenseAlerts = await applyConfirmedDraft(expenseProposal.draft as AssistantDraft)

    expect(await db.meals.count()).toBe(mealsBefore + 1)
    expect(await db.routines.count()).toBe(routinesBefore + 1)
    expect(await db.body.count()).toBe(bodyBefore + 1)
    expect(await db.expenses.count()).toBe(expensesBefore + 1)
    expect(await db.expenses.get((expenseProposal.draft as any).id)).toMatchObject({
      amountCents: 3000,
      origin: 'assistant',
    })
    expect(expenseAlerts).toEqual([])
  })

  it.each([false, true])('preserva a proposta de gasto e seus dados locais (geração interrompida: %s)', async (interrupted) => {
    const sent: Array<Record<string, any>> = []
    let call = 0
    const fetcher: typeof fetch = async (_input, init) => {
      sent.push(JSON.parse(String(init?.body ?? '{}')))
      call++
      if (call === 2 && interrupted) {
        return Response.json({ code: 'chat_output_limit', error: 'limite de geração' }, { status: 502 })
      }
      const message = call === 1
        ? {
            role: 'assistant',
            content: null,
            tool_calls: [{
              id: 'tc-expense',
              type: 'function',
              function: {
                name: 'propose_expense',
                arguments: JSON.stringify({
                  amount: 30,
                  category: 'Alimentação',
                  merchantNote: 'Mercado',
                  date: '2026-11-28',
                }),
              },
            }],
          }
        : { role: 'assistant', content: 'Confira e confirme o rascunho.' }
      return new Response(JSON.stringify({ choices: [{ message }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    const reply = await sendAssistantTurn(
      'Gastei 30 no mercado',
      [{ id: 'prior', role: 'user', content: 'texto anterior não necessário', createdAt: 1 }],
      { fetcher, getToken: async () => 'token', userUid: OWNER_UID },
    )
    const toolMessage = sent[1].messages.find((message: any) => message.role === 'tool')
    const assistantToolCall = sent[1].messages.find((message: any) => message.role === 'assistant')

    expect(reply.drafts?.[0]).toMatchObject({ amountCents: 3000, category: 'Alimentação' })
    expect(reply.content).toMatch(/confir[am]/i)
    expect(sent[0].messages.map((message: any) => message.role)).toEqual(['system', 'user'])
    expect(sent[0].messages[1].content).toBe('Gastei 30 no mercado')
    expect(sent[0].messages.some((message: any) => message.content?.includes('texto anterior não necessário'))).toBe(false)
    expect(JSON.parse(assistantToolCall.tool_calls[0].function.arguments)).toEqual({
      amount: 30,
      category: 'Alimentação',
      merchantNote: 'Mercado',
      date: '2026-11-28',
    })
    expect(toolMessage.content).not.toContain('3000')
    expect(toolMessage.content).not.toContain('Mercado')
    expect(JSON.parse(toolMessage.content)).toMatchObject({ status: 'draft_created', confirmationRequired: true })
  })

  it('consulta gastos para o assistente somente como total agregado do mês por categoria', async () => {
    await db.expenses.put({
      id: 'e-private',
      date: '2026-11-02',
      amountCents: 3000,
      category: 'Alimentação',
      merchantNote: 'Mercado do bairro',
      origin: 'manual',
    })
    await db.recurringExpenses.put({
      id: 'r-private',
      name: 'Internet residencial',
      amountCents: 9000,
      dayOfMonth: 10,
      category: 'Moradia',
    })
    const output = await executeAssistantTool(
      'get_expense_summary',
      { month: '2026-11' },
      new Date('2026-11-28T10:00:00-03:00'),
      { userUid: OWNER_UID },
    )

    expect(output.result).toEqual({
      month: '2026-11',
      totalCents: 12000,
      expensesCents: 3000,
      recurringCents: 9000,
      categories: [
        { category: 'Moradia', expensesCents: 0, recurringCents: 9000, totalCents: 9000 },
        { category: 'Alimentação', expensesCents: 3000, recurringCents: 0, totalCents: 3000 },
      ],
    })
    expect(JSON.stringify(output.result)).not.toContain('Mercado do bairro')
    expect(JSON.stringify(output.result)).not.toContain('Internet residencial')
  })

  it('envia ao Groq apenas o agregado da consulta de gastos, sem histórico ou lançamentos', async () => {
    await db.expenses.put({
      id: 'query-private-expense',
      date: '2026-11-02',
      amountCents: 3000,
      category: 'Alimentação',
      merchantNote: 'Mercado confidencial',
      origin: 'manual',
    })
    await db.recurringExpenses.put({
      id: 'query-private-recurring',
      name: 'Assinatura confidencial',
      amountCents: 9000,
      dayOfMonth: 10,
      category: 'Moradia',
    })
    const sent: Array<Record<string, any>> = []
    let call = 0
    const fetcher: typeof fetch = async (_input, init) => {
      sent.push(JSON.parse(String(init?.body ?? '{}')))
      call++
      const message = call === 1
        ? {
            role: 'assistant',
            content: null,
            tool_calls: [{
              id: 'tc-summary',
              type: 'function',
              function: {
                name: 'get_expense_summary',
                arguments: JSON.stringify({ month: '2026-11' }),
              },
            }],
          }
        : { role: 'assistant', content: 'Resumo agregado consultado.' }
      return new Response(JSON.stringify({ choices: [{ message }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    await sendAssistantTurn(
      'Quanto gastei no mês?',
      [{ id: 'prior', role: 'assistant', content: 'Mercado confidencial', createdAt: 1 }],
      { fetcher, getToken: async () => 'token', userUid: OWNER_UID },
    )
    const toolMessage = sent[1].messages.find((message: any) => message.role === 'tool')

    expect(sent[0].messages.map((message: any) => message.role)).toEqual(['system', 'user'])
    expect(sent[0].messages.some((message: any) => message.content?.includes('Mercado confidencial'))).toBe(false)
    expect(JSON.parse(toolMessage.content)).toEqual({
      month: '2026-11',
      totalCents: 12000,
      expensesCents: 3000,
      recurringCents: 9000,
      categories: [
        { category: 'Moradia', expensesCents: 0, recurringCents: 9000, totalCents: 9000 },
        { category: 'Alimentação', expensesCents: 3000, recurringCents: 0, totalCents: 3000 },
      ],
    })
    expect(toolMessage.content).not.toContain('Mercado confidencial')
    expect(toolMessage.content).not.toContain('Assinatura confidencial')
  })

  it('executa ciclo de tool calling com mock (sem rede) e lista quais dados foram enviados na resposta', async () => {
    let callCount = 0
    let firstRequestBody = ''
    const mockFetcher: typeof fetch = async (_input, init) => {
      if (callCount === 0) firstRequestBody = String(init?.body ?? '')
      callCount++
      if (callCount === 1) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  role: 'assistant',
                  content: null,
                  tool_calls: [
                    {
                      id: 'tc_1',
                      type: 'function',
                      function: {
                        name: 'get_weekly_summary',
                        arguments: JSON.stringify({ referenceDate: '2026-11-15' }),
                      },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                role: 'assistant',
                content: 'Você ainda não registrou treinos nesta semana. Bora começar hoje!',
                reasoning: 'Pensamento interno do gpt-oss que nunca deve aparecer na UI',
                reasoning_content: 'Outro campo de raciocinio',
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }

    const reply = await sendAssistantTurn(
      'Como foi minha semana?',
      [{ id: 'sensitive', role: 'user', content: 'Minha conta é 123456789', createdAt: 1 }],
      {
        fetcher: mockFetcher,
        getToken: async () => 'fake-firebase-id-token',
        workerUrl: 'https://meu-worker.workers.dev',
      },
    )

    expect(callCount).toBe(2)
    expect(firstRequestBody).not.toContain('123456789')
    expect(reply.role).toBe('assistant')
    expect(reply.content).toContain('não registrou treinos')
    expect(reply.content).not.toContain('Pensamento interno')
    expect((reply as any).reasoning).toBeUndefined()
    expect(extractFinalAssistantContent({ content: 'Final ok', reasoning: 'Ignorado' })).toBe('Final ok')
    expect(reply.dataSent).toContain('mensagem da conversa')
    expect(reply.dataSent?.some((d) => d.includes('resumo da semana'))).toBe(true)
  })

  it('garante que nenhum código do app lê groqApiKey nem o documento raiz users/{uid} e que não há chave em src/ ou wrangler.toml', () => {
    const srcDir = path.resolve(process.cwd(), 'src')
    const files = listFilesRecursive(srcDir)
    expect(files.length).toBeGreaterThan(0)

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf-8')
      expect(content).not.toMatch(/gsk_[A-Za-z0-9]{20,}/)
      expect(content).not.toContain('GROQ_API_KEY')
      expect(content).not.toContain('groqApiKey')
    }

    // Verifica que o motor de sync acessa apenas a subcoleção users/{uid}/records e nunca o documento raiz users/{uid}
    const syncContent = fs.readFileSync(path.resolve(process.cwd(), 'src', 'data', 'sync.ts'), 'utf-8')
    expect(syncContent).toContain("collection(fs, 'users', uid, 'records')")
    expect(syncContent).toContain("doc(fs, 'users', uid, 'records', r.id)")
    expect(syncContent).not.toMatch(/doc\(\s*fs\s*,\s*['"]users['"]\s*,\s*uid\s*\)/)

    const wranglerPath = path.resolve(process.cwd(), 'worker', 'wrangler.toml')
    const wranglerContent = fs.readFileSync(wranglerPath, 'utf-8')
    expect(wranglerContent).not.toMatch(/gsk_[A-Za-z0-9]{20,}/)
  })

  it('garante que o histórico do chat não entra no backup, não é apagado no import e não entra na fila de sync (outbox)', async () => {
    expect(SYNCABLE_SETTINGS.has(ASSISTANT_HISTORY_KEY)).toBe(false)
    await db.outbox.clear()

    const sampleHistory: ChatTurnMessage[] = [
      { id: 'm1', role: 'user', content: 'Meu histórico privado', createdAt: 1000 },
      { id: 'm2', role: 'assistant', content: 'Resposta local', createdAt: 2000, dataSent: ['mensagem da conversa'] },
    ]
    await saveAssistantHistory(sampleHistory)

    // 1. Não deve entrar na outbox do Firestore
    expect(await db.outbox.count()).toBe(0)

    // 2. Não deve entrar no backup exportado
    const exported = await buildBackup()
    const exportedKeys = exported.tables.settings.map((s) => s.key)
    expect(exportedKeys).not.toContain(ASSISTANT_HISTORY_KEY)

    // 3. Mesmo ao importar backup em modo replace (ou se um arquivo externo trouxer assistantHistory), o histórico local é preservado
    const externalBackup = structuredClone(exported)
    externalBackup.tables.settings.push({
      key: ASSISTANT_HISTORY_KEY,
      value: [{ id: 'hack', role: 'user', content: 'Injetado', createdAt: 1 }],
    })
    await importBackup(externalBackup, 'replace')

    const loaded = await loadAssistantHistory()
    expect(loaded).toHaveLength(2)
    expect(loaded[0].content).toBe('Meu histórico privado')

    // 4. Limpar histórico funciona sem adicionar nada à outbox
    await db.outbox.clear()
    await clearAssistantHistory()
    expect(await loadAssistantHistory()).toEqual([])
    expect(await db.outbox.count()).toBe(0)
  })

  it('não envia nem persiste identificadores financeiros no prompt ou no histórico', async () => {
    const safeMessage: ChatTurnMessage = {
      id: 'safe',
      role: 'user',
      content: 'Gastei 30 no mercado',
      createdAt: 1,
    }
    const sensitiveMessage: ChatTurnMessage = {
      id: 'sensitive',
      role: 'user',
      content: 'Meu cartão é 1234 5678 9012',
      createdAt: 2,
    }

    await saveAssistantHistory([safeMessage, sensitiveMessage])
    expect(await loadAssistantHistory()).toEqual([safeMessage])

    await db.settings.put({
      key: ASSISTANT_HISTORY_KEY,
      value: [safeMessage, sensitiveMessage],
      updatedAt: 3,
      deleted: false,
    })
    expect(await loadAssistantHistory()).toEqual([safeMessage])
    expect((await db.settings.get(ASSISTANT_HISTORY_KEY))?.value).toEqual([safeMessage])

    let fetched = false
    await expect(
      sendAssistantTurn(sensitiveMessage.content, [], {
        fetcher: async () => {
          fetched = true
          return new Response()
        },
      }),
    ).rejects.toThrow('Não envie números de cartão, banco ou conta ao assistente.')
    expect(fetched).toBe(false)
  })

  it('simula 22:49 em UTC-3 (quando em UTC já é o dia seguinte 01:49Z) e garante datas locais, peso de hoje e filtro de deleted = true', async () => {
    // 2026-11-15 às 22:49 no fuso UTC-3 corresponde a 2026-11-16T01:49:00.000Z em UTC
    const instant2249UtcMinus3 = new Date('2026-11-15T22:49:00-03:00')
    expect(instant2249UtcMinus3.toISOString()).toBe('2026-11-16T01:49:00.000Z')

    // Garante comportamento determinístico em UTC-3 mesmo se o runner de CI estiver com TZ=UTC
    const simulatedDate = new Proxy(instant2249UtcMinus3, {
      get(target, prop) {
        if (prop === 'getFullYear') return () => 2026
        if (prop === 'getMonth') return () => 10 // novembro (0-indexed)
        if (prop === 'getDate') return () => 15
        if (prop === 'getHours') return () => 22
        if (prop === 'getMinutes') return () => 49
        if (prop === 'getTimezoneOffset') return () => 180 // UTC-3 = +180 min
        const val = Reflect.get(target, prop)
        return typeof val === 'function' ? val.bind(target) : val
      },
    })

    // 1. Prompt de sistema deve conter a data local (2026-11-15), horário (22:49) e fuso (UTC-03:00)
    const sysPrompt = buildSystemPrompt(simulatedDate)
    expect(sysPrompt).toContain('2026-11-15')
    expect(sysPrompt).toContain('22:49')
    expect(sysPrompt).toContain('UTC-03:00')
    expect(sysPrompt).toContain('2026-11-09 a 2026-11-15')

    // 2. Popula peso de hoje (2026-11-15) na tabela db.body e um registro mais novo porém com deleted = true
    const ex = (await db.exercises.toArray())[0]
    await db.sessions.put({
      id: 'sess-local-today',
      date: '2026-11-15',
      name: 'Treino Noite',
      notes: '',
      entries: [{ exerciseId: ex.id, sets: [{ id: 'st-1', value: 15, load: 0 }] }],
      createdAt: 1000,
    })
    await db.meals.put({
      id: 'meal-local-today',
      date: '2026-11-15',
      type: 'jantar',
      items: [{ name: 'Arroz e frango', qty: '300g', kcal: 520, p: 45, c: 55, g: 10 }],
      createdAt: 1000,
    })
    await db.body.put({
      id: 'body-2026-11-15',
      date: '2026-11-15',
      weight: 75.4,
      measures: { cintura: 79 },
    })
    // Registro soft-deleted (deleted: true) que DEVE ser ignorado por get_weekly_summary e get_body_evolution
    await runApplyingRemote(async () => {
      await db.body.put({
        id: 'body-2026-11-15-deleted',
        date: '2026-11-15',
        weight: 99.9,
        measures: {},
        updatedAt: 999999,
        deleted: true,
      })
    })

    // 3. Mesmo se o modelo tentar passar a data UTC do dia seguinte ("2026-11-16"), o intervalo termina no dia local ("2026-11-15")
    const weekly = await executeAssistantTool(
      'get_weekly_summary',
      { referenceDate: '2026-11-16' },
      simulatedDate,
    )
    expect(weekly.result.todayDate).toBe('2026-11-15')
    expect(weekly.result.period).toEqual({ from: '2026-11-09', to: '2026-11-15' })
    expect(weekly.result.todayWeightKg).toBe(75.4)
    expect(weekly.result.latestWeight).toEqual({ date: '2026-11-15', weightKg: 75.4 })
    expect(weekly.result.weightsInWeek).toEqual([{ date: '2026-11-15', weightKg: 75.4 }])

    // 4. get_diet_summary também termina em 2026-11-15 (últimos 7 dias locais: 2026-11-09 a 2026-11-15)
    const diet = await executeAssistantTool(
      'get_diet_summary',
      { endDate: '2026-11-16' },
      simulatedDate,
    )
    expect(diet.result.todayDate).toBe('2026-11-15')
    expect((diet.result.period as any).from).toBe('2026-11-09')
    expect((diet.result.period as any).to).toBe('2026-11-15')
    expect(diet.result.daysLogged).toBe(1)

    // 5. get_body_evolution lê de db.body, ignora deleted = true e termina em 2026-11-15
    const bodyEvo = await executeAssistantTool(
      'get_body_evolution',
      { days: 7 },
      simulatedDate,
    )
    expect(bodyEvo.result.todayDate).toBe('2026-11-15')
    expect(bodyEvo.result.period).toEqual({ from: '2026-11-09', to: '2026-11-15' })
    expect(bodyEvo.result.todayWeightKg).toBe(75.4)
    expect(bodyEvo.result.latestWeight).toEqual({ date: '2026-11-15', weightKg: 75.4 })
    expect((bodyEvo.result.entries as any[]).map((e) => e.weightKg)).toEqual([75.4])

    // 6. get_exercise_history também respeita a data local de hoje (2026-11-15)
    const exHist = await executeAssistantTool(
      'get_exercise_history',
      { query: ex.name },
      simulatedDate,
    )
    expect(exHist.result.todayDate).toBe('2026-11-15')
    expect(exHist.result.period).toEqual({ from: '2026-11-09', to: '2026-11-15' })
    expect(exHist.result.totalSessions).toBe(1)
  })

  it('integra ferramentas de agenda (Google Calendar), escopo calendar.events e fluxo de confirmação de editar/apagar', async () => {
    expect(fs.readFileSync(path.resolve('scripts/google-oauth.mjs'), 'utf8'))
      .toContain("export const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.events'")
    expect(SYSTEM_PROMPT).toContain('America/Sao_Paulo')
    expect(SYSTEM_PROMPT).toContain('1h')
    expect(SYSTEM_PROMPT).toContain('Confirmar')

    const sentPayloads: any[] = []
    const mockCalendarWorkerFetch: typeof fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? '{}'))
      sentPayloads.push(body)
      const ca = body.calendar_action
      if (ca?.tool === 'apagar_evento' && !ca.args?.confirmado) {
        return new Response(
          JSON.stringify({
            status: 'confirmation_required',
            requiresConfirmation: true,
            action: 'apagar_evento',
            event: {
              id: 'evt-99',
              titulo: 'Treino no Parque',
              inicio: '2026-11-17T10:00:00-03:00',
              fim: '2026-11-17T11:00:00-03:00',
              local: 'Parque Ibirapuera',
              htmlLink: 'https://calendar.google.com/calendar/event?eid=evt99',
            },
            pendingAction: { tool: 'apagar_evento', id: 'evt-99' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      if (ca?.tool === 'apagar_evento' && ca.args?.confirmado === 'confirmado') {
        return new Response(
          JSON.stringify({ status: 'deleted', id: 'evt-99' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      throw new Error('Chamada inesperada')
    }

    const out = await executeAssistantTool(
      'apagar_evento',
      { id: 'evt-99' },
      new Date('2026-11-17T09:00:00-03:00'),
      {
        fetcher: mockCalendarWorkerFetch,
        getToken: async () => 'token-firebase-mock',
        workerUrl: 'https://meu-worker.workers.dev',
      },
    )

    expect(out.calendarCards).toHaveLength(1)
    const card = out.calendarCards![0]
    expect(card.status).toBe('pending_confirmation')
    expect(card.event.titulo).toBe('Treino no Parque')
    expect(card.event.htmlLink).toContain('calendar.google.com')

    await confirmCalendarCard(card, {
      fetcher: mockCalendarWorkerFetch,
      getToken: async () => 'token-firebase-mock',
      workerUrl: 'https://meu-worker.workers.dev',
    })

    expect(sentPayloads).toHaveLength(2)
    expect(sentPayloads[1].calendar_action.args.confirmado).toBe('confirmado')
  })

  it('integra ferramentas de lembretes push (create_push_reminder, list_push_reminders, cancel_push_reminder) e botão rápido de cancelar no card', async () => {
    expect(SYSTEM_PROMPT).toContain('create_push_reminder')
    expect(SYSTEM_PROMPT).toContain('list_push_reminders')
    expect(SYSTEM_PROMPT).toContain('cancel_push_reminder')

    const sentReminderPayloads: any[] = []
    const mockReminderWorkerFetch: typeof fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? '{}'))
      sentReminderPayloads.push(body)
      const ra = body.reminder_action
      if (ra?.tool === 'create_push_reminder') {
        return new Response(
          JSON.stringify({
            status: 'created',
            reminder: {
              id: 'rem_creatina123',
              uid: 'tH4A7sYnH1WDUdBVDd1mfltMPdj2',
              title: ra.args.title,
              body: ra.args.body ?? '',
              triggerAt: '2026-11-26T21:00:00.000Z',
              timezone: 'America/Sao_Paulo',
              recurrence: ra.args.recurrence ?? 'none',
              status: 'pending',
              url: 'https://treino.taniguchi.dev/',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      if (ra?.tool === 'cancel_push_reminder') {
        return new Response(
          JSON.stringify({
            status: 'cancelled',
            reminder: {
              id: ra.args.id ?? 'rem_creatina123',
              title: 'Tomar creatina',
              triggerAt: '2026-11-26T21:00:00.000Z',
              recurrence: 'daily',
              status: 'cancelled',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      throw new Error('Chamada inesperada no mock de lembretes')
    }

    const out = await executeAssistantTool(
      'create_push_reminder',
      {
        title: 'Tomar creatina',
        body: '5g com água',
        dateTime: '2026-11-26T18:00:00-03:00',
        recurrence: 'daily',
      },
      new Date('2026-11-26T10:00:00-03:00'),
      {
        fetcher: mockReminderWorkerFetch,
        getToken: async () => 'token-firebase-mock',
        workerUrl: 'https://meu-worker.workers.dev',
      },
    )

    expect(out.reminderCards).toHaveLength(1)
    const rCard = out.reminderCards![0]
    expect(rCard.reminder.id).toBe('rem_creatina123')
    expect(rCard.reminder.title).toBe('Tomar creatina')
    expect(rCard.reminder.status).toBe('pending')
    expect(rCard.reminder.recurrence).toBe('daily')

    const cancelled = await cancelPushReminderCard(rCard, {
      fetcher: mockReminderWorkerFetch,
      getToken: async () => 'token-firebase-mock',
      workerUrl: 'https://meu-worker.workers.dev',
    })
    expect(cancelled?.status).toBe('cancelled')
    expect(sentReminderPayloads).toHaveLength(2)
    expect(sentReminderPayloads[1].reminder_action).toEqual({
      tool: 'cancel_push_reminder',
      args: { id: 'rem_creatina123' },
    })
  })

  it('gravador e transcrição de áudio cross-platform (PC WebM/Opus e iOS Safari MP4/AAC -> /transcribe)', async () => {
    // 1. No PC (Chromium/Edge/Brave): prioriza audio/webm;codecs=opus -> gravacao.webm
    const pcMime = detectSupportedAudioMime((m) => m === 'audio/webm;codecs=opus' || m === 'audio/webm')
    expect(pcMime).toEqual({
      mimeType: 'audio/webm;codecs=opus',
      extension: 'webm',
      filename: 'gravacao.webm',
    })

    // 2. No iPhone (iOS Safari/WebKit PWA): quando só audio/mp4 é suportado -> gravacao.m4a
    const iosMime = detectSupportedAudioMime((m) => m === 'audio/mp4')
    expect(iosMime).toEqual({
      mimeType: 'audio/mp4',
      extension: 'm4a',
      filename: 'gravacao.m4a',
    })

    expect(extensionForAudioMime('audio/mp4;codecs=mp4a.40.2')).toBe('m4a')
    expect(filenameForAudioMime('audio/aac')).toBe('gravacao.m4a')
    expect(filenameForAudioMime('audio/webm')).toBe('gravacao.webm')
    expect(describeMediaError({ name: 'NotAllowedError' })).toContain('permissão de microfone negada')
    expect(describeMediaError({ name: 'NotFoundError' })).toContain('nenhum microfone encontrado')

    // 3. Rejeita clipe com menos de 0,6s (600ms) antes mesmo de chamar a rede
    const shortClip = {
      blob: new Blob([new Uint8Array(1024)], { type: 'audio/mp4' }),
      mimeType: 'audio/mp4',
      filename: 'gravacao.m4a',
      durationMs: 350,
    }
    await expect(
      transcribeAudioClip(shortClip, {
        getToken: async () => 'fake-token',
        workerUrl: 'https://meu-worker.workers.dev',
      }),
    ).rejects.toThrow(/muito curta/)

    // 4. Envia FormData com arquivo e extensão correta para POST /transcribe
    let sentUrl = ''
    let sentFile: any = null
    const mockTranscribeFetch: typeof fetch = async (input, init) => {
      sentUrl = String(input)
      const fd = init?.body as FormData
      sentFile = fd.get('file') as File
      return new Response(JSON.stringify({ text: 'Como foi minha semana de treino?' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    const validClip = {
      blob: new Blob([new Uint8Array(2048)], { type: 'audio/mp4' }),
      mimeType: 'audio/mp4',
      filename: 'gravacao.m4a',
      durationMs: 2400,
    }
    const text = await transcribeAudioClip(validClip, {
      fetcher: mockTranscribeFetch,
      getToken: async () => 'fake-token',
      workerUrl: 'https://meu-worker.workers.dev',
    })
    expect(text).toBe('Como foi minha semana de treino?')
    expect(sentUrl).toBe('https://meu-worker.workers.dev/transcribe')
    expect(sentFile?.name).toBe('gravacao.m4a')
  })

  it('oculta ferramentas e instruções do Google Calendar e Agente Autônomo para contas secundárias (uid !== OWNER_UID)', () => {
    expect(isCurrentUserOwner(OWNER_UID)).toBe(true)
    expect(isCurrentUserOwner('uid-namorada-002')).toBe(false)

    const ownerTools = getAssistantToolsForUser(OWNER_UID).map((t) => t.function.name)
    expect(ownerTools).toContain('criar_evento')
    expect(ownerTools).toContain('listar_eventos')
    expect(ownerTools).toContain('check_pc_status')
    expect(ownerTools).toContain('dispatch_pc_task')
    expect(ownerTools).toContain('resume_pc_task')
    expect(ownerTools).toContain('get_pc_task_status')
    expect(ownerTools).toContain('delegate_github_task')

    const secondaryTools = getAssistantToolsForUser('uid-namorada-002').map((t) => t.function.name)
    expect(secondaryTools).not.toContain('criar_evento')
    expect(secondaryTools).not.toContain('listar_eventos')
    expect(secondaryTools).not.toContain('editar_evento')
    expect(secondaryTools).not.toContain('apagar_evento')
    expect(secondaryTools).not.toContain('propose_expense')
    expect(secondaryTools).not.toContain('get_expense_summary')
    expect(secondaryTools).not.toContain('check_pc_status')
    expect(secondaryTools).not.toContain('dispatch_pc_task')
    expect(secondaryTools).not.toContain('resume_pc_task')
    expect(secondaryTools).not.toContain('get_pc_task_status')
    expect(secondaryTools).not.toContain('delegate_github_task')
    expect(secondaryTools).toContain('propose_meal')
    expect(secondaryTools).toContain('create_push_reminder')

    const secondaryPrompt = buildSystemPrompt(new Date(2026, 10, 16, 9, 0, 0), 'uid-namorada-002')
    expect(secondaryPrompt).not.toContain('Google Calendar')
    expect(secondaryPrompt).not.toContain('dispatch_pc_task')
  })

  it('encaminha ferramentas do agente autônomo via agent_action somente para OWNER_UID', async () => {
    await expect(
      executeAssistantTool('check_pc_status', {}, new Date('2026-12-08T18:00:00-03:00'), {
        userUid: 'uid-namorada-002',
      }),
    ).rejects.toThrow(/proprietário/i)

    const sent: any[] = []
    const out = await executeAssistantTool(
      'dispatch_pc_task',
      { prompt: 'Rodar build', mode: 'shell', source: 'mobile' },
      new Date('2026-12-08T18:00:00-03:00'),
      {
        userUid: OWNER_UID,
        getToken: async () => 'owner-token',
        workerUrl: 'https://meu-worker.workers.dev',
        fetcher: async (_input, init) => {
          sent.push(JSON.parse(String(init?.body ?? '{}')))
          return new Response(
            JSON.stringify({ taskId: 'task_123', status: 'waiting_pc_power' }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        },
      },
    )
    expect(sent).toEqual([
      {
        agent_action: {
          tool: 'dispatch_pc_task',
          args: { prompt: 'Rodar build', mode: 'shell', source: 'mobile' },
        },
      },
    ])
    expect(out.result).toEqual({ taskId: 'task_123', status: 'waiting_pc_power' })
  })

  it('emite status contextual de loading, renderiza bolha de digitação (...) e trata timeout, falha de rede e resposta vazia de tool calling', async () => {
    // 1. Status contextual durante tool calling (incluindo PC)
    const statuses: string[] = []
    let step = 0
    const reply = await sendAssistantTurn('Verifica meu PC', [], {
      userUid: OWNER_UID,
      getToken: async () => 'owner-token',
      onStatus: (status) => statuses.push(status),
      fetcher: async () => {
        step += 1
        if (step === 1) {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    role: 'assistant',
                    content: null,
                    tool_calls: [
                      {
                        id: 'tc_pc',
                        type: 'function',
                        function: { name: 'check_pc_status', arguments: '{}' },
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        }
        if (step === 2) {
          return new Response(JSON.stringify({ online: true, lastSeenSec: 5 }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        }
        return new Response(
          JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'PC online.' } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      },
    })
    expect(reply.content).toBe('PC online.')
    expect(statuses).toEqual(['Pensando...', 'Executando ação no PC...', 'Elaborando resposta...'])
    expect(getToolStatusLabel('dispatch_pc_task')).toBe('Executando ação no PC...')
    expect(getToolStatusLabel('get_weekly_summary')).toBe('Consultando seus dados...')

    // 2. Renderização da bolha temporária de loading (...) com texto contextual
    const typingHtml = renderToStaticMarkup(createElement(AssistantTypingBubble, { label: 'Executando ação no PC...' }))
    expect(typingHtml).toContain('assistant-typing-dots')
    expect(typingHtml).toContain('<span></span><span></span><span></span>')
    expect(typingHtml).toContain('Executando ação no PC...')

    // 3. Timeout do Worker aborta e retorna erro claro
    await expect(
      sendAssistantTurn('Oi', [], {
        userUid: OWNER_UID,
        getToken: async () => 'owner-token',
        timeoutMs: 25,
        fetcher: (_input, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              const err = new Error('Aborted')
              err.name = 'AbortError'
              reject(err)
            })
          }),
      }),
    ).rejects.toThrow(/tempo limite esgotado/i)

    // 4. Erro de rede
    await expect(
      sendAssistantTurn('Oi', [], {
        userUid: OWNER_UID,
        getToken: async () => 'owner-token',
        fetcher: async () => {
          throw new TypeError('Failed to fetch')
        },
      }),
    ).rejects.toThrow(/falha de rede/i)

    // 5. Resposta vazia após tool calling (sem texto e sem rascunhos/cards) deve rejeitar em vez de silenciar
    let emptyToolStep = 0
    await expect(
      sendAssistantTurn('Como foi minha semana?', [], {
        userUid: OWNER_UID,
        getToken: async () => 'owner-token',
        fetcher: async () => {
          emptyToolStep += 1
          if (emptyToolStep === 1) {
            return new Response(
              JSON.stringify({
                choices: [
                  {
                    message: {
                      role: 'assistant',
                      content: null,
                      tool_calls: [
                        {
                          id: 'tc_empty',
                          type: 'function',
                          function: { name: 'get_weekly_summary', arguments: '{}' },
                        },
                      ],
                    },
                  },
                ],
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            )
          }
          return new Response(
            JSON.stringify({ choices: [{ message: { role: 'assistant', content: '   ' } }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        },
      }),
    ).rejects.toThrow(/resposta vazia/i)
  })

  it('bloqueia envio duplicado, garante limpeza do loading no finally e permite retry sem perder nem duplicar mensagem do usuário', async () => {
    const userMsg: ChatTurnMessage = {
      id: 'u-retry-1',
      role: 'user',
      content: 'Qual meu treino de hoje?',
      createdAt: 1000,
    }
    const inFlightRef = { current: false }
    const visibleAtStart = mergeVisibleMessages([], userMsg)
    expect(visibleAtStart).toHaveLength(1)
    expect(visibleAtStart[0].content).toBe('Qual meu treino de hoje?')

    let started = 0
    let finallyCount = 0
    let failed: AssistantFailedTurn | null = null
    let resolveSlowCall: ((msg: ChatTurnMessage) => void) | null = null
    let markSendStarted: (() => void) | null = null
    const sendStarted = new Promise<void>((resolve) => {
      markSendStarted = resolve
    })

    // 1. Primeira requisição em andamento bloqueia envio duplicado
    const firstTurnPromise = runTextTurnWithGuard({
      text: userMsg.content,
      userMsg,
      priorHistory: [],
      activeUid: OWNER_UID,
      inFlightRef,
      onStart: () => {
        started += 1
      },
      onStatus: () => {},
      onSuccess: () => {},
      onError: (err) => {
        failed = err
      },
      onFinally: () => {
        finallyCount += 1
      },
      sendTurn: () =>
        new Promise<ChatTurnMessage>((resolve) => {
          resolveSlowCall = resolve
          markSendStarted?.()
        }),
    })

    const duplicateAccepted = await runTextTurnWithGuard({
      text: 'Duplicado',
      userMsg: { id: 'u-dup', role: 'user', content: 'Duplicado', createdAt: 1001 },
      priorHistory: [],
      activeUid: OWNER_UID,
      inFlightRef,
      onStart: () => {
        started += 1
      },
      onStatus: () => {},
      onSuccess: () => {},
      onError: () => {},
      onFinally: () => {
        finallyCount += 1
      },
    })
    expect(duplicateAccepted).toBe(false)
    expect(started).toBe(1)

    await sendStarted
    resolveSlowCall!({
      id: 'a-1',
      role: 'assistant',
      content: 'Treino A pronto.',
      createdAt: 1002,
    })
    expect(await firstTurnPromise).toBe(true)
    expect(inFlightRef.current).toBe(false)
    expect(finallyCount).toBe(1)

    // 2. Quando falha, mantém mensagem do usuário salva, destrava loading e exibe botão "Tentar novamente"
    await clearAssistantHistory(OWNER_UID)
    const retryUserMsg: ChatTurnMessage = {
      id: 'u-retry-2',
      role: 'user',
      content: 'Registrar meu jantar',
      createdAt: 2000,
    }
    const failOk = await runTextTurnWithGuard({
      text: retryUserMsg.content,
      userMsg: retryUserMsg,
      priorHistory: [],
      activeUid: OWNER_UID,
      inFlightRef,
      onStart: () => {},
      onStatus: () => {},
      onSuccess: () => {},
      onError: (err) => {
        failed = err
      },
      onFinally: () => {
        finallyCount += 1
      },
      sendTurn: async () => {
        throw new Error('error: tempo limite esgotado ao aguardar o assistente (timeout).')
      },
    })
    expect(failOk).toBe(false)
    expect(inFlightRef.current).toBe(false)
    expect(finallyCount).toBe(2)
    expect(failed).not.toBeNull()
    expect(failed!.message).toBe(
      formatAssistantErrorMessage('error: tempo limite esgotado ao aguardar o assistente (timeout).'),
    )

    const savedAfterFail = await loadAssistantHistory(OWNER_UID)
    expect(savedAfterFail).toHaveLength(1)
    expect(savedAfterFail[0].id).toBe(retryUserMsg.id)
    // Não duplica caso pendingUserMsg ainda esteja presente no ciclo de render
    expect(mergeVisibleMessages(savedAfterFail, retryUserMsg)).toHaveLength(1)

    const errorHtml = renderToStaticMarkup(
      createElement(AssistantErrorBubble, {
        message: failed!.message,
        onRetry: () => {},
      }),
    )
    expect(errorHtml).toContain('assistant-bubble-error')
    expect(errorHtml).toContain('Tentar novamente')
    expect(errorHtml).toContain('Tempo limite esgotado')

    // 3. Retry conclui sem duplicar a mensagem do usuário e grava a resposta do assistente
    const retryOk = await runTextTurnWithGuard({
      text: retryUserMsg.content,
      userMsg: retryUserMsg,
      priorHistory: [],
      activeUid: OWNER_UID,
      isRetry: true,
      inFlightRef,
      onStart: () => {},
      onStatus: () => {},
      onSuccess: () => {
        failed = null
      },
      onError: (err) => {
        failed = err
      },
      onFinally: () => {
        finallyCount += 1
      },
      sendTurn: async () => ({
        id: 'a-retry-2',
        role: 'assistant',
        content: 'Jantar preparado.',
        createdAt: 2005,
      }),
    })
    expect(retryOk).toBe(true)
    expect(inFlightRef.current).toBe(false)
    expect(failed).toBeNull()

    const savedAfterRetry = await loadAssistantHistory(OWNER_UID)
    expect(savedAfterRetry.map((m) => m.id)).toEqual(['u-retry-2', 'a-retry-2'])

    // 4. Helpers de scroll e markdown
    expect(computeIsNearBottom({ scrollHeight: 1000, scrollTop: 580, clientHeight: 400 })).toBe(true)
    expect(computeIsNearBottom({ scrollHeight: 1000, scrollTop: 300, clientHeight: 400 })).toBe(false)

    const mdHtml = renderToStaticMarkup(
      createElement(AssistantMarkdown, {
        content: '### Plano\n- **Barra fixa**: `4x8`\n\nMantenha o foco.',
      }),
    )
    expect(mdHtml).toContain('assistant-md-heading')
    expect(mdHtml).toContain('<strong>Barra fixa</strong>')
    expect(mdHtml).toContain('assistant-md-inline-code')
    expect(mdHtml).toContain('assistant-md-p')

    // 5. Renderização de LaTeX (display/inline/dentro de negrito), tabelas, links e proteção de moedas R$
    const mathAndTableContent = [
      '### Integração por partes – resumo rápido',
      '1. **Fórmula básica**',
      '\\[',
      '\\int u\\,dv = uv - \\int v\\,du',
      '\\]',
      '2. **Escolha de \\(u\\) e \\(dv\\)**',
      '- **\\(u\\)**: função que simplifica ao derivar (ex.: \\(\\arctan x\\)).',
      '- Casos recorrentes: \\(\\int e^{ax}\\sin bx\\,dx\\).',
      '- Tarifas em moeda não viram equação: R$ 5,10 e R$ 4,50 ou US$ 10 e $100 e $200.',
      '',
      '| Órgão | Portal |',
      '| --- | --- |',
      '| CETURB | [Dados ES](https://dados.es.gov.br) |',
    ].join('\n')
    const richHtml = renderToStaticMarkup(
      createElement(AssistantMarkdown, { content: mathAndTableContent }),
    )
    expect(richHtml).toContain('assistant-math-block')
    expect(richHtml).toContain('assistant-math-inline')
    expect(richHtml).toContain('<math')
    expect(richHtml).not.toContain('\\[')
    expect(richHtml).not.toContain('\\(u\\)')
    expect(richHtml).toContain('R$ 5,10 e R$ 4,50')
    expect(richHtml).toContain('assistant-md-table')
    expect(richHtml).toContain('href="https://dados.es.gov.br"')
  })

  it('preserva respostas do histórico com datas, horários e caminhos de notas, mas bloqueia cartão/conta', async () => {
    await saveAssistantHistory(
      [
        {
          id: 'u-1',
          role: 'user',
          content: 'olá, me diga oq tenho pra amanha',
          createdAt: 1,
        },
        {
          id: 'a-1',
          role: 'assistant',
          content: 'Amanhã (10/12/2026) das 14:00 às 15:30 você tem Cálculo II. Nota salva em notas/2026-12-09-teste.md.',
          createdAt: 2,
        },
        {
          id: 'u-2',
          role: 'user',
          content: 'meu cartão é 4111 2222 3333 4444',
          createdAt: 3,
        },
      ],
      OWNER_UID,
    )
    const loaded = await loadAssistantHistory(OWNER_UID)
    expect(loaded.map((m) => m.id)).toEqual(['u-1', 'a-1'])
  })
})
