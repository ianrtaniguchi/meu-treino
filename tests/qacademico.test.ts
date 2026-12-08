import { describe, expect, it } from 'vitest'
import {
  clearQAcademicoSessionToken,
  EMPTY_QACADEMICO_CACHE,
  extractDeadlinesFromTimeline,
  getQAcademicoAttendanceAlerts,
  getQAcademicoCacheKey,
  getQAcademicoSessionKey,
  loginQAcademico,
  parseQAcademicoHar,
  QAcademicoError,
  readQAcademicoCache,
  readQAcademicoSessionToken,
  saveQAcademicoCache,
  saveQAcademicoSessionToken,
  syncQAcademico,
} from '../src/lib/qacademico'

function createMemoryStorage() {
  const map = new Map<string, string>()
  return {
    getItem(key: string) {
      return map.get(key) ?? null
    },
    setItem(key: string, value: string) {
      map.set(key, value)
    },
    removeItem(key: string) {
      map.delete(key)
    },
  }
}

describe('Q-Acadêmico frontend client & helpers', () => {
  it('isola sessionToken e cache por uid no localStorage', () => {
    const storage = createMemoryStorage()
    saveQAcademicoSessionToken('tok-user-a', 'uid-a', storage)
    saveQAcademicoSessionToken('tok-user-b', 'uid-b', storage)

    expect(getQAcademicoSessionKey('uid-a')).not.toBe(getQAcademicoSessionKey('uid-b'))
    expect(getQAcademicoCacheKey('uid-a')).not.toBe(getQAcademicoCacheKey('uid-b'))
    expect(readQAcademicoSessionToken('uid-a', storage)).toBe('tok-user-a')
    expect(readQAcademicoSessionToken('uid-b', storage)).toBe('tok-user-b')

    clearQAcademicoSessionToken('uid-a', storage)
    expect(readQAcademicoSessionToken('uid-a', storage)).toBeNull()
    expect(readQAcademicoSessionToken('uid-b', storage)).toBe('tok-user-b')

    saveQAcademicoCache(
      {
        ...EMPTY_QACADEMICO_CACHE,
        syncedAt: '2026-12-02T12:16:36.533Z',
        student: { matricula: '20251GEM0000', nome: 'Estudante Teste', curso: 'Engenharia Mecânica' },
      },
      'uid-b',
      storage,
    )
    expect(readQAcademicoCache('uid-a', storage)).toEqual(EMPTY_QACADEMICO_CACHE)
    expect(readQAcademicoCache('uid-b', storage).student?.matricula).toBe('20251GEM0000')
  })

  it('extrai datas de provas e prazos de mensagens reais da Timeline', () => {
    const deadlines = extractDeadlinesFromTimeline([
      {
        id: 6028293,
        dataEnvio: '2026-11-30T08:49:00',
        assunto: 'Cronograma de avaliações da disciplina de MATECO I',
        conteudo:
          'Prezados Alunos,\n\nNesta segunda-feira, 30/11, durante a aula, será disponibilizado o questionário 3, referente a Prova 3 (P3), no AVA.\n\nNa próxima segunda- feira, dia 07/12, durante a aula, será disponibilizado o questionário 4, referente a Prova 4 (P4), também no AVA.\n\nA Prova de Recuperação Final está prevista para dia 14/12/2026, das 13h às 16h, em formato presencial na sala F5.',
        nomeRemetente: 'Docente Exemplo',
        mensagemInstitucional: false,
        lida: false,
      },
    ])

    expect(deadlines).toHaveLength(3)
    expect(deadlines[0]).toMatchObject({
      date: '2026-11-30',
      type: 'prova',
      time: '23:59',
    })
    expect(deadlines[1]).toMatchObject({
      date: '2026-12-07',
      type: 'prova',
      time: '23:59',
    })
    expect(deadlines[2]).toMatchObject({
      date: '2026-12-14',
      type: 'prova',
      time: '13:00',
    })
  })

  it('filtra disciplinas perto ou acima do limite de faltas', () => {
    const alerts = getQAcademicoAttendanceAlerts([
      {
        id: 600921,
        name: 'Cálculo II',
        professors: 'Docente A',
        cargaHoraria: 75,
        percentualPresencaExigida: 75,
        aulasObrigatorias: 75,
        aulasPlanejadas: 83,
        aulasRealizadas: 73,
        aulasPendentes: 0,
        aulasFuturas: 10,
        faltas: 21,
        faltasAbonadas: 0,
        maxNFaltas: 19,
        faltasRestante: -2,
        presencas: 52,
        percentualPresencaAtual: 71.2,
        nearAbsenceLimit: false,
        overAbsenceLimit: true,
      },
      {
        id: 601521,
        name: 'Materiais de Construção Mecânica I',
        professors: 'Docente B',
        cargaHoraria: 45,
        percentualPresencaExigida: 75,
        aulasObrigatorias: 45,
        aulasPlanejadas: 51,
        aulasRealizadas: 36,
        aulasPendentes: 9,
        aulasFuturas: 6,
        faltas: 9,
        faltasAbonadas: 0,
        maxNFaltas: 11,
        faltasRestante: 2,
        presencas: 27,
        percentualPresencaAtual: 75.0,
        nearAbsenceLimit: true,
        overAbsenceLimit: false,
      },
      {
        id: 602000,
        name: 'Disciplina Regular',
        professors: 'Docente C',
        cargaHoraria: 60,
        percentualPresencaExigida: 75,
        aulasObrigatorias: 60,
        aulasPlanejadas: 60,
        aulasRealizadas: 40,
        aulasPendentes: 0,
        aulasFuturas: 20,
        faltas: 2,
        faltasAbonadas: 0,
        maxNFaltas: 15,
        faltasRestante: 13,
        presencas: 38,
        percentualPresencaAtual: 95.0,
        nearAbsenceLimit: false,
        overAbsenceLimit: false,
      },
    ])

    expect(alerts.map((a) => a.name)).toEqual(['Cálculo II', 'Materiais de Construção Mecânica I'])
  })

  it('realiza login, sync e limpa sessão em caso de SESSION_EXPIRED (401)', async () => {
    const storage = createMemoryStorage()
    const fetcher = (async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/qacademico/login')) {
        return new Response(
          JSON.stringify({
            ok: true,
            sessionToken: 'session-1',
            student: { matricula: '20251GEM0000', nome: 'Estudante', curso: 'Engenharia Mecânica' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      if (url.endsWith('/qacademico/sync')) {
        return new Response(
          JSON.stringify({
            ok: false,
            code: 'SESSION_EXPIRED',
            message: 'Sessão expirada.',
          }),
          { status: 401, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return new Response('{}', { status: 404 })
    }) as typeof fetch

    const loginResult = await loginQAcademico(
      { cookie: 'ASPSESSIONIDTEST=123' },
      { uid: 'uid-1', storage, fetcher, getIdToken: async () => 'fb-token', workerUrl: 'https://worker.example' },
    )
    expect(loginResult.sessionToken).toBe('session-1')
    expect(readQAcademicoSessionToken('uid-1', storage)).toBe('session-1')

    await expect(
      syncQAcademico({ uid: 'uid-1', storage, fetcher, getIdToken: async () => 'fb-token', workerUrl: 'https://worker.example' }),
    ).rejects.toBeInstanceOf(QAcademicoError)
    expect(readQAcademicoSessionToken('uid-1', storage)).toBeNull()
  })

  it('extrai faltas, boletim, horário, aulas de hoje e timeline de um arquivo .har', () => {
    const har = JSON.stringify({
      log: {
        entries: [
          {
            request: { url: 'https://academico.ifes.edu.br/webapp/api/autenticacao/usuario-autenticado' },
            response: {
              status: 200,
              content: { text: JSON.stringify({ matricula: '20251GEM0112', nomePessoa: 'Ian Riki', descCurso: 'Engenharia Mecânica' }) },
            },
          },
          {
            request: { url: 'https://academico.ifes.edu.br/webapp/api/diarios/aluno/periodos' },
            response: { status: 200, content: { text: JSON.stringify([{ anoLetivo: 2026, periodoLetivo: 2 }]) } },
          },
          {
            request: { url: 'https://academico.ifes.edu.br/webapp/api/dashboard/aluno/diarios?opcao=1' },
            response: {
              status: 200,
              content: {
                text: JSON.stringify([
                  {
                    id: 600921,
                    disciplina: 'Cálculo II',
                    aulasRealizadas: 73,
                    faltas: 21,
                    faltasAbonadas: 2,
                    aulasPendentes: 0,
                    aulasFuturas: 10,
                    maxNFaltas: 19,
                    faltasRestante: -2,
                  },
                ]),
              },
            },
          },
          {
            request: { url: 'https://academico.ifes.edu.br/webapp/api/boletim/disciplinas?anoLetivo=2026&periodoLetivo=2' },
            response: {
              status: 200,
              content: {
                text: JSON.stringify([
                  {
                    idDiario: 600921,
                    sigla: 'ESA.507',
                    descricao: 'Cálculo II',
                    professor: 'Prof. Ygor',
                    percentualFrequencia: '71,23%',
                    situacaoDisciplina: 'CURSANDO',
                    etapas: [{ sigla: 'NS', descricao: 'Nota do Semestre', nota: 7.5, tipoMedia: '' }],
                  },
                ]),
              },
            },
          },
          {
            request: { url: 'https://academico.ifes.edu.br/webapp/api/horario-individual/obter-horario?anoLet=2026&periodoLet=2' },
            response: {
              status: 200,
              content: {
                text: JSON.stringify({
                  horarios: [
                    {
                      diaSem: 4,
                      descDiaSem: 'Quarta',
                      horaInicio: '15:00',
                      horaFinal: '15:59',
                      siglaDisciplina: 'ESA.507',
                      descDisciplina: 'Cálculo II',
                      nomeProfessor: 'Ygor',
                      siglaSala: 'D3',
                      descSala: 'Sala D3',
                      localizacaoSala: 'Sup',
                      siglaTurma: 'ESA.2',
                    },
                  ],
                }),
              },
            },
          },
        ],
      },
    })

    const parsed = parseQAcademicoHar(har)
    expect(parsed.student?.matricula).toBe('20251GEM0112')
    expect(parsed.period).toEqual({ anoLetivo: 2026, periodoLetivo: 2 })
    expect(parsed.disciplines[0]).toMatchObject({
      name: 'Cálculo II',
      presencas: 50,
      faltas: 21,
      faltasAbonadas: 2,
      overAbsenceLimit: true,
    })
    expect(parsed.boletim[0].etapas[0].nota).toBe(7.5)
    expect(parsed.schedule[0].descDisciplina).toBe('Cálculo II')

    expect(() => parseQAcademicoHar('{"log":{"entries":[]}}')).toThrow(QAcademicoError)
  })
})
