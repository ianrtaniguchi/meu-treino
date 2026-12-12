import { useState, useSyncExternalStore } from 'react'
import { Alert, Linking, View } from 'react-native'
import * as SecureStore from 'expo-secure-store'
import * as Notifications from 'expo-notifications'
import { EMPTY_FACULTY_DATA, FACULDADE_SETTING_KEY, calculateFacultyGradeProgress, type FacultyData, type FacultyEventType } from '../../src/lib/faculty'
import {
  core_calendar_get_action_events_by_timesort, core_enrol_get_users_courses, core_webservice_get_site_info,
  filterMoodleCoursesForCurrentSemester, mod_assign_get_assignments, MOODLE_BASE_URL,
  MOODLE_CACHE_SYNC_SETTING_KEY, requestMoodleToken, type MoodleAssignmentsCourse, type MoodleCalendarEvent, type MoodleCourse,
} from '../../src/lib/moodle'
import { normalizeQAcademicoCache, getQAcademicoAttendanceAlerts } from '../../src/lib/qacademico'
import { fmtLong, today } from '../../src/data/stats'
import { launchImageLibraryAsync } from 'expo-image-picker'
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator'
import { File } from 'expo-file-system'
import { validateFacultyScheduleAnalysis, type FacultyScheduleDraft } from '../../src/lib/facultyPhoto'
import { workerRequest, workerUrl } from './nativeWorker'
import { getRevision, getRows, setSetting, subscribeStore, uid, getScope } from './store'
import { replaceFacultyDeadlineReminders } from './facultyReminders'
import { Action, Card, Field, Label, Page } from './ui'

type Mode = 'AVA' | 'Horário' | 'Notas e prazos'
type MoodleCache = { courses: MoodleCourse[]; events: MoodleCalendarEvent[]; assignments: MoodleAssignmentsCourse[]; lastSyncedAt?: number }
type Editor = {
  kind: 'curso' | 'aula' | 'nota' | 'prazo'; id: string; courseId: string; name: string; value: string
  day: string; start: string; end: string; room: string; professor: string; date: string; type: FacultyEventType; grade: string
}
const days = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']
const defaultMoodle: MoodleCache = { courses: [], events: [], assignments: [] }
const isTime = (value: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
const dateLabel = (value: number) => new Date(value * 1000).toLocaleString('pt-BR')

export function Faculty() {
  useSyncExternalStore(subscribeStore, getRevision)
  const settings = getRows<{ key: string; value: unknown }>('settings')
  const data = settings.find(item => item.key === FACULDADE_SETTING_KEY)?.value as FacultyData | undefined ?? EMPTY_FACULTY_DATA
  const cache = settings.find(item => item.key === MOODLE_CACHE_SYNC_SETTING_KEY)?.value as MoodleCache | undefined ?? defaultMoodle
  const q = normalizeQAcademicoCache(settings.find(item => item.key === 'qacademicoCache')?.value)
  const [mode, setMode] = useState<Mode>('AVA')
  const [day, setDay] = useState<number | null>(null)
  const [editor, setEditor] = useState<Editor | null>(null)
  const [review, setReview] = useState<FacultyScheduleDraft[] | null>(null)
  const [login, setLogin] = useState(false)
  const [older, setOlder] = useState(false)
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState('')
  const className = (id: string) => data.courses.find(item => item.id === id)?.name ?? 'Disciplina'
  const put = (value: FacultyData) => setSetting(FACULDADE_SETTING_KEY, value)

  function edit(kind: Editor['kind'], values: Partial<Editor> = {}) {
    setFeedback('')
    setEditor({
      kind, id: uid(), courseId: data.courses[0]?.id ?? '', name: '', value: kind === 'curso' ? '60' : '',
      day: '1', start: '', end: '', room: '', professor: '', date: today(), type: 'prova', grade: '', ...values,
    })
  }

  async function refresh(connect: boolean) {
    if (busy) return
    const scope = getScope()
    const key = 'moodle-' + scope
    let token = await SecureStore.getItemAsync(key)
    const storage = {
      getItem: () => token, setItem: (_key: string, value: string) => { token = value }, removeItem: () => { token = null },
    }
    const options = { storage, workerUrl }
    setBusy(true); setFeedback('')
    try {
      if (connect) {
        await requestMoodleToken({ baseUrl: MOODLE_BASE_URL, username: name.trim(), password }, options)
        if (token) await SecureStore.setItemAsync(key, token)
        setPassword(''); setLogin(false)
      }
      if (!token) { setLogin(true); return }
      const info = await core_webservice_get_site_info(MOODLE_BASE_URL, options)
      if (getScope() !== scope) return
      const [courses, calendar] = await Promise.all([
        core_enrol_get_users_courses(info.userid, MOODLE_BASE_URL, options),
        core_calendar_get_action_events_by_timesort(info.userid, MOODLE_BASE_URL, options),
      ])
      const all = await mod_assign_get_assignments(courses.map(course => course.id), MOODLE_BASE_URL, options)
      if (getScope() === scope) await setSetting(MOODLE_CACHE_SYNC_SETTING_KEY, {
        courses, events: calendar.events, assignments: all.courses, lastSyncedAt: Date.now(),
      })
    } catch (failure) {
      if (!token) await SecureStore.deleteItemAsync(key)
      setFeedback(failure instanceof Error ? failure.message : String(failure))
    } finally { setBusy(false) }
  }

  async function analyzeSchedule() {
    if (busy) return
    setBusy(true)
    try {
      const result = await launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7 })
      if (result.canceled) return
      const asset = result.assets[0]
      const image = ImageManipulator.manipulate(asset.uri)
      if (Math.max(asset.width, asset.height) > 1400) image.resize(asset.width > asset.height ? { width: 1400 } : { height: 1400 })
      const item = await (await image.renderAsync()).saveAsync({ base64: true, format: SaveFormat.JPEG, compress: 0.8 })
      try {
        setReview(validateFacultyScheduleAnalysis(await workerRequest('/analyze-faculty-schedule', { image: 'data:image/jpeg;base64,' + item.base64 }), uid))
      } finally { new File(item.uri).delete() }
    } catch (failure) { setFeedback(failure instanceof Error ? failure.message : String(failure)) }
    finally { setBusy(false) }
  }

  async function save() {
    if (!editor) return
    const fieldError = (message: string) => setFeedback(message)
    const { kind, id, courseId, day, start, end, room, professor, type, date, value, grade } = editor
    const title = editor.name.trim()
    if (kind === 'curso') {
      if (!title || !(Number(value) >= 0 && Number(value) <= 100)) return fieldError('Informe disciplina e média de 0 a 100.')
      await put({ ...data, courses: [...data.courses.filter(item => item.id !== id), { id, name: title, passingAverage: Number(value) }] })
    } else if (!courseId) return fieldError('Selecione uma disciplina.')
    else if (kind === 'aula') {
      if (!isTime(start) || !isTime(end) || start >= end) return fieldError('Preencha início e fim no formato HH:MM.')
      await put({ ...data, classes: [...data.classes.filter(item => item.id !== id), { id, courseId, dayOfWeek: Number(day), startTime: start, endTime: end, room, professor }] })
    } else if (kind === 'nota') {
      const weight = Number(value.replace(',', '.'))
      const points = grade ? Number(grade.replace(',', '.')) : undefined
      if (!title || !(weight > 0 && weight <= 100) || (points !== undefined && !(points >= 0 && points <= 100))) return fieldError('Confira a avaliação, o peso e a nota.')
      await put({ ...data, assessments: [...data.assessments.filter(item => item.id !== id), { id, courseId, name: title, weight, grade: points }] })
    } else {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !isTime(start)) return fieldError('Preencha data e horário válidos.')
      const current = data.deadlines.find(item => item.id === id)
      const deadline = { id, courseId, type, date, time: start, status: current?.status ?? 'pendente' as const }
      const permissions = await Notifications.getPermissionsAsync()
      if (permissions.canAskAgain && !permissions.granted) await Notifications.requestPermissionsAsync()
      const reminderIds = await replaceFacultyDeadlineReminders(deadline, className(courseId), current?.reminderIds)
      await put({ ...data, deadlines: [...data.deadlines.filter(item => item.id !== id), { ...deadline, reminderIds }] })
    }
    setEditor(null); setFeedback('')
  }

  if (editor) return <Page title={editor.kind === 'curso' ? 'Disciplina' : editor.kind === 'nota' ? 'Avaliação' : editor.kind === 'aula' ? 'Aula' : 'Prazo'}>
    {(editor.kind === 'curso' || editor.kind === 'nota') && <Field accessibilityLabel="Nome" placeholder="Nome" value={editor.name} onChangeText={name => setEditor({ ...editor, name })} />}
    {editor.kind !== 'curso' && <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {data.courses.map(item => <Action key={item.id} label={item.name} primary={editor.courseId === item.id} onPress={() => setEditor({ ...editor, courseId: item.id })} />)}
    </View>}
    {(editor.kind === 'curso' || editor.kind === 'nota') && <Field accessibilityLabel="Média ou peso" placeholder={editor.kind === 'curso' ? 'Média para aprovação' : 'Peso (%)'}
      keyboardType="decimal-pad" value={editor.value} onChangeText={value => setEditor({ ...editor, value })} />}
    {editor.kind === 'nota' && <Field accessibilityLabel="Nota" keyboardType="decimal-pad" placeholder="Nota de 0 a 100" value={editor.grade} onChangeText={grade => setEditor({ ...editor, grade })} />}
    {editor.kind === 'aula' && <>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>{days.map((label, i) =>
        <Action key={label} label={label} primary={Number(editor.day) === i} onPress={() => setEditor({ ...editor, day: String(i) })} />)}</View>
      <Field accessibilityLabel="Fim" placeholder="Fim HH:MM" value={editor.end} onChangeText={end => setEditor({ ...editor, end })} />
      <Field accessibilityLabel="Sala" placeholder="Sala" value={editor.room} onChangeText={room => setEditor({ ...editor, room })} />
      <Field accessibilityLabel="Professor" placeholder="Professor" value={editor.professor} onChangeText={professor => setEditor({ ...editor, professor })} />
    </>}
    {editor.kind === 'prazo' && <>
      <Field accessibilityLabel="Data" placeholder="Data AAAA-MM-DD" value={editor.date} onChangeText={date => setEditor({ ...editor, date })} />
      {(['prova', 'lista', 'trabalho'] as const).map(type => <Action key={type} label={type} primary={type === editor.type} onPress={() => setEditor({ ...editor, type })} />)}
    </>}
    {(editor.kind === 'aula' || editor.kind === 'prazo') &&
      <Field accessibilityLabel="Horário" placeholder="Horário HH:MM" value={editor.start} onChangeText={start => setEditor({ ...editor, start })} />}
    {feedback && <Label>{feedback}</Label>}
    <Action primary label="Salvar" onPress={() => void save().catch(reason => setFeedback(String(reason)))} />
    <Action label="Cancelar" onPress={() => setEditor(null)} />
  </Page>

  return <Page title="Faculdade">
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{(['AVA', 'Horário', 'Notas e prazos'] as const).map(value =>
      <Action key={value} label={value} primary={mode === value} onPress={() => setMode(value)} />)}</View>
    <Action label="Nova disciplina" onPress={() => edit('curso')} />
    {feedback && <Label>{feedback}</Label>}
    {mode === 'AVA' && <>
      <Card>
        <Label size={20}>Moodle · Cefor</Label>
        <Action label={busy ? 'Sincronizando…' : 'Atualizar AVA'} disabled={busy} onPress={() => void refresh(false)} />
        <Action label="Conectar conta AVA" onPress={() => setLogin(!login)} />
        {login && <>
          <Field accessibilityLabel="Usuário do AVA" placeholder="Usuário" autoCapitalize="none" value={name} onChangeText={setName} />
          <Field accessibilityLabel="Senha do AVA" placeholder="Senha" secureTextEntry value={password} onChangeText={setPassword} />
          <Action primary label="Entrar no AVA" disabled={busy || !name || !password} onPress={() => void refresh(true)} />
        </>}
        <Action label={older ? 'Ver semestre atual' : 'Mostrar cursos anteriores'} onPress={() => setOlder(!older)} />
        {(older ? cache.courses : filterMoodleCoursesForCurrentSemester(cache.courses)).map(item =>
          <Action key={item.id} label={item.fullname} onPress={() => {
            if (item.url?.startsWith('https://')) void Linking.openURL(item.url)
            else void Linking.openURL(MOODLE_BASE_URL + '/course/view.php?id=' + item.id)
          }} />)}
        {cache.events.map(item => <Label key={item.id}>{item.name}{item.timestart ? ' · ' + dateLabel(item.timestart) : ''}</Label>)}
        {cache.assignments.flatMap(item => item.assignments.map(assignment =>
          <Label key={assignment.id}>{assignment.name}{assignment.duedate ? ' · ' + dateLabel(assignment.duedate) : ''}</Label>))}
      </Card>
      <Card>
        <Label size={20}>Q-Acadêmico</Label>
        <Label muted>{q.syncedAt ? 'Sincronizado ' + new Date(q.syncedAt).toLocaleString('pt-BR') : 'Aguardando cache sincronizado.'}</Label>
        {q.todayClasses.map((item, index) => <Label key={index}>{item.disciplina} · {item.horarioInicio}</Label>)}
        {getQAcademicoAttendanceAlerts(q.disciplines).map((item, index) => <Label key={index}>{item.name} · {item.faltasRestante} faltas restantes</Label>)}
        {q.timeline.map((item, index) => <Label key={index}>{item.assunto}</Label>)}
      </Card>
    </>}
    {mode === 'Horário' && <>
      <Action label="Adicionar aula" onPress={() => edit('aula')} />
      <Action label={busy ? 'Lendo horário…' : 'Ler horário de uma foto'} disabled={busy} onPress={() => void analyzeSchedule()} />
      {review && <Card>
        <Label size={20}>Revisar horário lido</Label>
        {review.map((item, index) => <View key={item.id} style={{ gap: 6 }}>
          <Field accessibilityLabel="Disciplina lida" value={item.courseName} onChangeText={courseName => setReview(review.map((row, i) => i === index ? { ...row, courseName } : row))} />
          <Label muted>{item.dayOfWeek === null ? 'Dia indefinido' : days[item.dayOfWeek]} · {item.startTime}–{item.endTime}</Label>
          <Action label="Remover aula da revisão" onPress={() => setReview(review.filter((_, i) => i !== index))} />
        </View>)}
        <Action primary label="Salvar aulas válidas" onPress={() => {
          const courses = [...data.courses]
          const classes = [...data.classes]
          for (const item of review) {
            if (!item.courseName.trim() || item.dayOfWeek === null || !isTime(item.startTime) || !isTime(item.endTime) || item.endTime <= item.startTime) continue
            let course = courses.find(row => row.name.toLowerCase() === item.courseName.trim().toLowerCase())
            if (!course) { course = { id: uid(), name: item.courseName.trim(), passingAverage: 60 }; courses.push(course) }
            if (classes.some(row => row.courseId === course.id && row.dayOfWeek === item.dayOfWeek && row.startTime === item.startTime && row.endTime === item.endTime)) continue
            classes.push({ id: item.id, courseId: course.id, dayOfWeek: item.dayOfWeek, startTime: item.startTime, endTime: item.endTime, room: item.room, professor: item.professor })
          }
          void put({ ...data, courses, classes }); setReview(null)
        }} />
        <Action label="Cancelar importação" onPress={() => setReview(null)} />
      </Card>}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Action label="Semana" primary={day === null} onPress={() => setDay(null)} />
        {days.map((text, index) => <Action key={text} label={text} primary={day === index} onPress={() => setDay(index)} />)}
      </View>
      {data.classes.filter(item => day === null || item.dayOfWeek === day)
        .sort((a,b) => a.dayOfWeek - b.dayOfWeek || a.startTime.localeCompare(b.startTime)).map(item => <Card key={item.id}>
          <Label>{days[item.dayOfWeek]} · {item.startTime}–{item.endTime} · {className(item.courseId)}</Label>
          <Label muted>{[item.room,item.professor].filter(Boolean).join(' · ')}</Label>
          <Action label="Editar aula" onPress={() => edit('aula', { ...item, day: String(item.dayOfWeek), start: item.startTime, end: item.endTime })} />
          <Action label="Excluir aula" onPress={() => remove('Excluir aula?', () => void put({ ...data, classes: data.classes.filter(row => row.id !== item.id) }))} />
        </Card>)}
    </>}
    {mode === 'Notas e prazos' && <>
      <Action label="Novo prazo" onPress={() => edit('prazo')} />
      <Action label="Nova avaliação" onPress={() => edit('nota')} />
      {data.deadlines.sort((a,b) => a.date.localeCompare(b.date)).map(item => <Card key={item.id}>
        <Label>{className(item.courseId)} · {item.type}</Label><Label muted>{fmtLong(item.date)} · {item.time} · {item.status}</Label>
        <Action label="Editar prazo" onPress={() => edit('prazo', { ...item, start: item.time })} />
        <Action label={item.status === 'feito' ? 'Reabrir prazo' : 'Marcar feito'} onPress={() => void (async () => {
          const next = { ...item, status: item.status === 'feito' ? 'pendente' as const : 'feito' as const }
          const reminderIds = await replaceFacultyDeadlineReminders(next, className(item.courseId), item.reminderIds)
          await put({ ...data, deadlines: data.deadlines.map(row => row.id === item.id ? { ...next, reminderIds } : row) })
        })().catch(reason => setFeedback(String(reason)))} />
        <Action label="Excluir prazo" onPress={() => remove('Excluir prazo?', () => void (async () => {
          await replaceFacultyDeadlineReminders({ ...item, status: 'feito' }, className(item.courseId), item.reminderIds)
          await put({ ...data, deadlines: data.deadlines.filter(row => row.id !== item.id) })
        })().catch(reason => setFeedback(String(reason))))} />
      </Card>)}
      {data.courses.map(course => {
        const assessments = data.assessments.filter(item => item.courseId === course.id)
        const progress = calculateFacultyGradeProgress(assessments, course.passingAverage)
        return <Card key={course.id}>
          <Label size={20}>{course.name}</Label>
          <Label muted>Média atual {progress.currentAverage ?? '—'} · Média para aprovação {course.passingAverage}</Label>
          <Action label="Editar disciplina" onPress={() => edit('curso', { ...course, value: String(course.passingAverage) })} />
          {assessments.map(item => <View key={item.id} style={{ gap: 6 }}>
            <Action label={item.name + ' · ' + (item.grade ?? 'Sem nota') + ' · Peso ' + item.weight}
              onPress={() => edit('nota', { ...item, value: String(item.weight), grade: item.grade?.toString() ?? '' })} />
            <Action label="Excluir avaliação" onPress={() => remove('Excluir avaliação?', () => void put({ ...data, assessments: data.assessments.filter(row => row.id !== item.id) }))} />
          </View>)}
        </Card>
      })}
    </>}
  </Page>
}

function remove(title: string, action: () => void) {
  Alert.alert(title, undefined, [{ text: 'Cancelar', style: 'cancel' }, { text: 'Excluir', style: 'destructive', onPress: action }])
}
