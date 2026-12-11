import { useState } from 'react'
import { authSignOut, getSyncStatus, resolveFirstLoginChoice, type FirstLoginPreview, type SyncSideCounts } from '../data/sync'
import { Field, Sheet, useUi } from './ui'

const countLabels = [
  ['sessions', 'treinos'],
  ['meals', 'refeições'],
  ['body', 'pesos'],
  ['routines', 'rotinas'],
  ['busStopFavorites', 'pontos favoritos'],
] as const

function AccountCounts({ title, counts }: { title: string; counts: SyncSideCounts }) {
  return (
    <section className="login-counts">
      <h3>{title}</h3>
      <dl>
        {countLabels.map(([key, label]) => (
          <div key={key}>
            <dt>{label}</dt>
            <dd>{counts[key]}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

export default function FirstLoginPrompt({
  preview,
  syncing,
}: {
  preview: FirstLoginPreview
  syncing: boolean
}) {
  const { toast } = useUi()
  const { local, cloud, needsProfileName, existingProfileName } = preview
  const currentUser = getSyncStatus().user

  const defaultName =
    existingProfileName ||
    currentUser?.displayName?.trim().split(/\s+/)[0] ||
    ''
  const [profileName, setProfileName] = useState<string>(defaultName)
  const [nameErr, setNameErr] = useState<string>('')
  const [syncError, setSyncError] = useState('')

  const hasLocalConflict = local.totalUserItems > 0
  const askName = needsProfileName !== false

  const handle = async (sendLocal: boolean) => {
    const clean = profileName.trim()
    if (askName && !clean) {
      setNameErr('Informe como prefere ser chamado(a) na saudação.')
      return
    }
    setNameErr('')
    setSyncError('')
    await resolveFirstLoginChoice(sendLocal, clean || undefined)
    const status = getSyncStatus()
    if (status.firstLoginPreview && status.error) {
      setSyncError(status.error)
      return
    }
    toast(
      hasLocalConflict
        ? sendLocal
          ? 'Dados sincronizados e mesclados'
          : 'Dados da nuvem carregados neste aparelho'
        : `Bem-vindo(a), ${clean || 'Atleta'}`,
    )
  }

  return (
    <Sheet
      title={hasLocalConflict ? 'Primeiro login neste aparelho' : 'Boas-vindas'}
    >
      <div className="stack">
        {askName && (
          <div className="stack">
            <Field
              label="Como quer ser chamado(a) na saudação?"
              type="text"
              mode="text"
              value={profileName}
              onChange={(v) => {
                setProfileName(v)
                if (nameErr) setNameErr('')
              }}
              placeholder="Ex.: Ian, Ana, Carlos…"
            />
            {nameErr && <div className="small red" role="alert">{nameErr}</div>}
          </div>
        )}

        {hasLocalConflict ? (
          <>
            <p className="muted small" style={{ marginTop: 0 }}>
              Este aparelho possui dados locais. Escolha como sincronizar com sua conta (um
              snapshot de segurança local será criado antes).
            </p>

            <div className="grid2 login-comparison">
              <AccountCounts title="Neste aparelho" counts={local} />
              <AccountCounts title="Na nuvem" counts={cloud} />
            </div>

            <button className="primary block" disabled={syncing} onClick={() => void handle(true)}>
              Mesclar dados locais com a nuvem
            </button>
            <button className="block" disabled={syncing} onClick={() => void handle(false)}>
              Usar apenas dados da nuvem
            </button>
          </>
        ) : (
          <button className="primary block" disabled={syncing} onClick={() => void handle(true)}>
            {syncing ? 'Sincronizando…' : 'Salvar e continuar'}
          </button>
        )}

        {syncError && <p className="small red" role="alert">{syncError}</p>}
        <button className="ghost small block" disabled={syncing} onClick={() => void authSignOut()}>
          Sair da conta
        </button>
      </div>
    </Sheet>
  )
}
