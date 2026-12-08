const AUTH_KEY = 'meuTreinoFirebaseAuth'
const STORAGE_KEY = 'meuTreinoQAcademicoBundle'
const FIREBASE_API_KEY = 'AIzaSyBjEDSa778wMBEEpWeiEZLQPngJu_RFuDI'
const FIREBASE_PROJECT_ID = 'meu-treino-2007'

function toFirestoreValue(val) {
  if (val === null || val === undefined) return { nullValue: null }
  if (typeof val === 'boolean') return { booleanValue: val }
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { nullValue: null }
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val }
  }
  if (typeof val === 'string') return { stringValue: val }
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => toFirestoreValue(item)) } }
  }
  if (typeof val === 'object') {
    const fields = {}
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) fields[k] = toFirestoreValue(v)
    }
    return { mapValue: { fields } }
  }
  return { stringValue: String(val) }
}

function asNum(v, fallback = 0) {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback
}

function asStr(v, fallback = '') {
  return typeof v === 'string' ? v.trim() : fallback
}

function normalizeBundle(raw) {
  let student = null
  if (raw.student && typeof raw.student === 'object' && !Array.isArray(raw.student)) {
    const r = raw.student
    const matricula = asStr(r.matricula) || asStr(r.login)
    const nome = asStr(r.nomePessoa) || asStr(r.nome)
    if (matricula || nome) {
      student = { matricula, nome, curso: asStr(r.descCurso) || asStr(r.curso) }
    }
  }

  let period = null
  if (Array.isArray(raw.periodos) && raw.periodos.length > 0) {
    const first = raw.periodos[0]
    if (typeof first?.anoLetivo === 'number' && typeof first?.periodoLetivo === 'number') {
      period = { anoLetivo: first.anoLetivo, periodoLetivo: first.periodoLetivo }
    }
  }

  const disciplines = Array.isArray(raw.diarios)
    ? raw.diarios.flatMap((r) => {
        if (!r || typeof r !== 'object' || Array.isArray(r)) return []
        const id = asNum(r.id)
        const name = asStr(r.disciplina)
        if (!id || !name) return []
        const aulasRealizadas = asNum(r.aulasRealizadas)
        const faltas = asNum(r.faltas)
        const faltasAbonadas = asNum(r.faltasAbonadas)
        const faltasRestante = asNum(r.faltasRestante)
        const maxNFaltas = asNum(r.maxNFaltas)
        const presencas = Math.max(0, aulasRealizadas - faltas - faltasAbonadas)
        const percentualPresencaAtual =
          aulasRealizadas > 0
            ? Math.max(0, Math.min(100, Number((((aulasRealizadas - faltas) / aulasRealizadas) * 100).toFixed(1))))
            : 100
        const overAbsenceLimit = faltasRestante < 0 || (maxNFaltas > 0 && faltas > maxNFaltas)
        const nearAbsenceLimit = !overAbsenceLimit && maxNFaltas > 0 && faltasRestante <= 2
        return [{
          id,
          name,
          professors: asStr(r.professores),
          cargaHoraria: asNum(r.cargaHoraria),
          percentualPresencaExigida: asNum(r.percentualPresencaExigida, 75),
          aulasObrigatorias: asNum(r.aulasObrigatorias),
          aulasPlanejadas: asNum(r.aulasPlanejadas),
          aulasRealizadas,
          aulasPendentes: asNum(r.aulasPendentes),
          aulasFuturas: asNum(r.aulasFuturas),
          faltas,
          faltasAbonadas,
          maxNFaltas,
          faltasRestante,
          presencas,
          percentualPresencaAtual,
          nearAbsenceLimit,
          overAbsenceLimit,
        }]
      })
    : []

  const rawAulas = raw.horarios && typeof raw.horarios === 'object' ? raw.horarios.aulas : null
  const todayClasses = Array.isArray(rawAulas)
    ? rawAulas.flatMap((r) => {
        if (!r || typeof r !== 'object' || Array.isArray(r)) return []
        const disciplina = asStr(r.descDisciplina)
        if (!disciplina) return []
        return [{
          idAulaMinistrada: asNum(r.idAulaMinistrada),
          idPauta: asNum(r.idPauta),
          disciplina,
          turma: asStr(r.turma),
          professor: asStr(r.professor),
          horarioInicio: asStr(r.horarioInicio),
          horarioFim: asStr(r.horarioFim),
          sala: asStr(r.descSala),
          presencial: r.presencial !== false,
          aulaOnline: r.aulaOnline === true,
          linkAulaOnline: typeof r.linkAulaOnline === 'string' && r.linkAulaOnline ? r.linkAulaOnline : null,
          encerrada: r.encerrada === true,
          aberta: r.aberta === true,
          vaiAbrir: r.vaiAbrir === true,
        }]
      })
    : []

  const rawHorarios = raw.schedule && typeof raw.schedule === 'object' ? raw.schedule.horarios : null
  const schedule = Array.isArray(rawHorarios)
    ? rawHorarios.flatMap((r) => {
        if (!r || typeof r !== 'object' || Array.isArray(r)) return []
        const descDisciplina = asStr(r.descDisciplina)
        if (!descDisciplina) return []
        return [{
          diaSem: asNum(r.diaSem),
          descDiaSem: asStr(r.descDiaSem),
          horaInicio: asStr(r.horaInicio),
          horaFinal: asStr(r.horaFinal),
          siglaDisciplina: asStr(r.siglaDisciplina),
          descDisciplina,
          nomeProfessor: asStr(r.nomeProfessor),
          siglaSala: asStr(r.siglaSala),
          descSala: asStr(r.descSala),
          localizacaoSala: asStr(r.localizacaoSala),
          siglaTurma: asStr(r.siglaTurma),
        }]
      })
    : []

  const rawMensagens = raw.timeline && typeof raw.timeline === 'object' ? raw.timeline.mensagens : null
  const timeline = Array.isArray(rawMensagens)
    ? rawMensagens.flatMap((r) => {
        if (!r || typeof r !== 'object' || Array.isArray(r)) return []
        const id = asNum(r.id)
        const assunto = asStr(r.assunto)
        const conteudo = asStr(r.conteudo)
        if (!id || (!assunto && !conteudo)) return []
        return [{
          id,
          dataEnvio: asStr(r.dataEnvio),
          assunto,
          conteudo,
          nomeRemetente: asStr(r.nomeRemetente),
          mensagemInstitucional: r.mensagemInstitucional === true,
          lida: r.lida === true,
        }]
      })
    : []

  const boletim = Array.isArray(raw.boletim)
    ? raw.boletim.flatMap((r) => {
        if (!r || typeof r !== 'object' || Array.isArray(r)) return []
        const idDiario = asNum(r.idDiario)
        const descricao = asStr(r.descricao)
        if (!idDiario || !descricao) return []
        const rawEtapas = Array.isArray(r.etapas) ? r.etapas : []
        const etapas = rawEtapas.flatMap((e) => {
          if (!e || typeof e !== 'object' || Array.isArray(e)) return []
          return [{
            sigla: asStr(e.sigla),
            descricao: asStr(e.descricao),
            nota: typeof e.nota === 'number' && Number.isFinite(e.nota) ? e.nota : null,
            tipoMedia: asStr(e.tipoMedia),
          }]
        })
        return [{
          idDiario,
          sigla: asStr(r.sigla),
          descricao,
          professor: asStr(r.professor),
          percentualFrequencia: asStr(r.percentualFrequencia),
          situacaoDisciplina: asStr(r.situacaoDisciplina),
          etapas,
        }]
      })
    : []

  return {
    syncedAt: typeof raw.syncedAt === 'string' && raw.syncedAt ? raw.syncedAt : new Date().toISOString(),
    student,
    period,
    disciplines,
    todayClasses,
    schedule,
    timeline,
    boletim,
  }
}

async function uploadToFirestore(bundle) {
  const res = await chrome.storage.local.get(AUTH_KEY)
  const auth = res?.[AUTH_KEY]
  if (!auth?.uid || !auth?.refreshToken || !auth?.apiKey || !auth?.projectId) {
    return { uploaded: false, reason: 'NOT_LINKED' }
  }

  const tokenRes = await fetch(`https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(auth.apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(auth.refreshToken)}`,
  })
  if (!tokenRes.ok) {
    return { uploaded: false, reason: 'AUTH_REFRESH_FAILED' }
  }
  const tokenJson = await tokenRes.json()
  const idToken = tokenJson?.id_token
  if (!idToken) {
    return { uploaded: false, reason: 'NO_ID_TOKEN' }
  }

  if (tokenJson.refresh_token && tokenJson.refresh_token !== auth.refreshToken) {
    await chrome.storage.local.set({
      [AUTH_KEY]: { ...auth, refreshToken: tokenJson.refresh_token },
    })
  }

  const normalized = normalizeBundle(bundle)
  const now = Date.now()
  const cloudRecord = {
    id: 'settings:qacademicoCache',
    table: 'settings',
    pk: 'qacademicoCache',
    updatedAt: now,
    deleted: false,
    payload: {
      key: 'qacademicoCache',
      value: normalized,
      updatedAt: now,
      deleted: false,
    },
  }

  const docUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(auth.projectId)}/databases/(default)/documents/users/${encodeURIComponent(auth.uid)}/records/settings:qacademicoCache`
  const patchRes = await fetch(docUrl, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      fields: toFirestoreValue(cloudRecord).mapValue.fields,
    }),
  })

  if (!patchRes.ok) {
    return { uploaded: false, reason: `FIRESTORE_HTTP_${patchRes.status}` }
  }
  return { uploaded: true }
}

async function signInWithEmail(email, password) {
  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(FIREBASE_API_KEY)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: String(email || '').trim(),
        password: String(password || ''),
        returnSecureToken: true,
      }),
    },
  )
  const data = await res.json().catch(() => ({}))
  if (!res.ok || !data?.localId || !data?.refreshToken) {
    const code = data?.error?.message || `HTTP_${res.status}`
    throw new Error(
      code.includes('INVALID_LOGIN_CREDENTIALS') || code.includes('INVALID_PASSWORD') || code.includes('EMAIL_NOT_FOUND')
        ? 'E-mail ou senha inválidos.'
        : `Falha no login (${code}).`,
    )
  }

  const auth = {
    uid: data.localId,
    email: data.email || String(email || '').trim(),
    refreshToken: data.refreshToken,
    apiKey: FIREBASE_API_KEY,
    projectId: FIREBASE_PROJECT_ID,
  }
  await chrome.storage.local.set({ [AUTH_KEY]: auth })

  // Se já houver dados coletados do Q-Acadêmico, envia imediatamente para a nuvem
  const existing = await chrome.storage.local.get(STORAGE_KEY)
  let uploaded = false
  if (existing?.[STORAGE_KEY]) {
    const up = await uploadToFirestore(existing[STORAGE_KEY])
    uploaded = Boolean(up?.uploaded)
  }

  return { ok: true, email: auth.email, uid: auth.uid, uploaded }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg && msg.type === 'QACADEMICO_UPLOAD_CLOUD' && msg.payload) {
    uploadToFirestore(msg.payload)
      .then(sendResponse)
      .catch((err) => sendResponse({ uploaded: false, reason: String(err && err.message ? err.message : err) }))
    return true
  }
  if (msg && msg.type === 'QACADEMICO_FIREBASE_SIGNIN') {
    signInWithEmail(msg.email, msg.password)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }))
    return true
  }
  return false
})
