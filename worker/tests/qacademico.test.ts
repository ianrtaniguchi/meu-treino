import { describe, expect, it } from 'vitest'
import {
  buildQAcademicoUrl,
  encodeQAcademicoSessionToken,
  handleQAcademicoLoginRequest,
  handleQAcademicoSyncRequest,
  normalizeQAcademicoBoletim,
  normalizeQAcademicoDisciplines,
  normalizeQAcademicoSchedule,
  normalizeQAcademicoTimeline,
  normalizeQAcademicoTodayClasses,
} from '../src/qacademico'

const CORS = { 'Access-Control-Allow-Origin': 'http://localhost:5173' }

describe('Q-Acadêmico Worker', () => {
  it('rejeita hosts diferentes de academico.ifes.edu.br contra SSRF', () => {
    expect(buildQAcademicoUrl('/webapp/api/dashboard/comum/horarios')?.hostname).toBe('academico.ifes.edu.br')
    expect(buildQAcademicoUrl('https://academico.ifes.edu.br/webapp/api/diarios/aluno/periodos')?.hostname).toBe(
      'academico.ifes.edu.br',
    )
    expect(buildQAcademicoUrl('https://evil.example/webapp/api/test')).toBeNull()
    expect(buildQAcademicoUrl('http://academico.ifes.edu.br/webapp/api/test')).toBeNull()
    expect(buildQAcademicoUrl('https://127.0.0.1/webapp/api/test')).toBeNull()
    expect(buildQAcademicoUrl('//evil.example/webapp/api/test')).toBeNull()
    expect(buildQAcademicoUrl('/etc/passwd')).toBeNull()
  })

  it('normaliza payloads reais de disciplinas, aulas de hoje, boletim, horário e timeline', () => {
    const disciplines = normalizeQAcademicoDisciplines([
      {
        id: 600921,
        disciplina: 'Cálculo II',
        cargaHoraria: 75,
        anoLetivo: 2026,
        periodoLetivo: 2,
        professores: 'Docente A',
        percentualPresencaExigida: 75,
        aulasFuturas: 10,
        aulasObrigatorias: 75,
        aulasPendentes: 0,
        aulasPlanejadas: 83,
        aulasRealizadas: 73,
        faltas: 21,
        faltasAbonadas: 0,
        maxNFaltas: 19,
        faltasRestante: -2,
      },
      {
        id: 601521,
        disciplina: 'Materiais de Construção Mecânica I',
        cargaHoraria: 45,
        anoLetivo: 2026,
        periodoLetivo: 2,
        professores: 'Docente B',
        percentualPresencaExigida: 75,
        aulasFuturas: 6,
        aulasObrigatorias: 45,
        aulasPendentes: 9,
        aulasPlanejadas: 51,
        aulasRealizadas: 36,
        faltas: 9,
        faltasAbonadas: 0,
        maxNFaltas: 11,
        faltasRestante: 2,
      },
    ])
    expect(disciplines).toHaveLength(2)
    expect(disciplines[0].overAbsenceLimit).toBe(true)
    expect(disciplines[0].presencas).toBe(52)
    expect(disciplines[0].percentualPresencaAtual).toBe(71.2)
    expect(disciplines[1].nearAbsenceLimit).toBe(true)

    const withAbono = normalizeQAcademicoDisciplines([
      {
        id: 601999,
        disciplina: 'Disciplina com Abono',
        aulasRealizadas: 40,
        faltas: 4,
        faltasAbonadas: 2,
        maxNFaltas: 10,
        faltasRestante: 6,
      },
    ])
    expect(withAbono[0].presencas).toBe(34)
    expect(withAbono[0].percentualPresencaAtual).toBe(90)

    const today = normalizeQAcademicoTodayClasses({
      aulas: [
        {
          idAulaMinistrada: 36952642,
          idPauta: 601454,
          descDisciplina: 'Cálculo Numérico',
          turma: '20262.ESA.4',
          professor: 'Docente C',
          horarioInicio: '13:00',
          horarioFim: '14:59',
          descSala: 'Laboratório de Informática 08',
          presencial: true,
          aulaOnline: false,
          linkAulaOnline: null,
          encerrada: false,
          aberta: false,
          vaiAbrir: true,
        },
      ],
    })
    expect(today).toHaveLength(1)
    expect(today[0].sala).toBe('Laboratório de Informática 08')

    const boletim = normalizeQAcademicoBoletim([
      {
        idDiario: 600921,
        sigla: 'ESA.507',
        descricao: 'Cálculo II',
        professor: 'Prof. Docente A',
        percentualFrequencia: '71,23%',
        situacaoDisciplina: 'CURSANDO',
        etapas: [{ sigla: 'NS', descricao: 'Nota do Semestre', nota: null, tipoMedia: '' }],
      },
    ])
    expect(boletim[0].sigla).toBe('ESA.507')

    const schedule = normalizeQAcademicoSchedule({
      horarios: [
        {
          diaSem: 4,
          descDiaSem: 'Quarta',
          horaInicio: '15:00',
          horaFinal: '15:59',
          siglaDisciplina: 'ESA.507',
          descDisciplina: 'Cálculo II',
          nomeProfessor: 'Docente A',
          siglaSala: 'D3',
          descSala: 'Sala de aula - D3',
          localizacaoSala: 'Pavimento Superior',
          siglaTurma: 'ESA.2',
        },
      ],
    })
    expect(schedule[0].siglaSala).toBe('D3')

    const timeline = normalizeQAcademicoTimeline({
      mensagens: [
        {
          id: 6028293,
          dataEnvio: '2026-11-30T08:49:00',
          assunto: 'Cronograma de avaliações',
          conteudo: 'Prova dia 14/12/2026',
          nomeRemetente: 'Docente B',
          mensagemInstitucional: false,
          lida: false,
        },
      ],
    })
    expect(timeline).toHaveLength(1)
  })

  it('retorna CAPTCHA_REQUIRED quando o portal responde com desafio Radware/hCaptcha', async () => {
    const fetcher = (async () =>
      new Response('<html><script src="https://hcaptcha.com/1/api.js"></script></html>', {
        status: 403,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      })) as typeof fetch

    const req = new Request('https://worker.example/qacademico/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: '20251GEM0000', password: 'secret' }),
    })

    const res = await handleQAcademicoLoginRequest(req, CORS, fetcher, 1_700_000_000_000)
    expect(res.status).toBe(403)
    const body = (await res.json()) as { ok: boolean; code: string }
    expect(body.ok).toBe(false)
    expect(body.code).toBe('CAPTCHA_REQUIRED')
  })

  it('sincroniza dados do aluno com sessionToken válido sem vazar senha', async () => {
    const fetcher = (async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/autenticacao/usuario-autenticado')) {
        return Response.json({ matricula: '20251GEM0000', nomePessoa: 'Estudante', descCurso: 'Engenharia Mecânica' })
      }
      if (url.includes('/dashboard/aluno/diarios')) {
        return Response.json([
          {
            id: 600921,
            disciplina: 'Cálculo II',
            cargaHoraria: 75,
            anoLetivo: 2026,
            periodoLetivo: 2,
            professores: 'Docente A',
            percentualPresencaExigida: 75,
            aulasFuturas: 10,
            aulasObrigatorias: 75,
            aulasPendentes: 0,
            aulasPlanejadas: 83,
            aulasRealizadas: 73,
            faltas: 10,
            faltasAbonadas: 0,
            maxNFaltas: 19,
            faltasRestante: 9,
          },
        ])
      }
      if (url.includes('/dashboard/comum/horarios')) {
        return Response.json({
          aulas: [
            {
              idAulaMinistrada: 1,
              idPauta: 600921,
              descDisciplina: 'Cálculo II',
              turma: 'ESA.2',
              professor: 'Docente A',
              horarioInicio: '15:00',
              horarioFim: '17:59',
              descSala: 'Sala de aula - D3',
              presencial: true,
              aulaOnline: false,
            },
          ],
        })
      }
      if (url.includes('/timeline/mensagens')) {
        return Response.json({ mensagens: [] })
      }
      if (url.includes('/diarios/aluno/periodos')) {
        return Response.json([{ anoLetivo: 2026, periodoLetivo: 2 }])
      }
      if (url.includes('/boletim/disciplinas')) {
        return Response.json([])
      }
      if (url.includes('/horario-individual/obter-horario')) {
        return Response.json({ horarios: [] })
      }
      return new Response('{}', { status: 404 })
    }) as typeof fetch

    const nowMs = 1_700_000_000_000
    const token = encodeQAcademicoSessionToken('ASPSESSIONIDTEST=abc', nowMs)
    const req = new Request('https://worker.example/qacademico/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionToken: token }),
    })

    const res = await handleQAcademicoSyncRequest(req, CORS, fetcher, nowMs + 1000)
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      ok: boolean
      student: { matricula: string }
      disciplines: unknown[]
      todayClasses: unknown[]
    }
    expect(body.ok).toBe(true)
    expect(body.student.matricula).toBe('20251GEM0000')
    expect(body.disciplines).toHaveLength(1)
    expect(body.todayClasses).toHaveLength(1)
  })
})
