import { createContext, useCallback, useContext, useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type KeyboardEvent, type InputHTMLAttributes, type ReactNode } from 'react'
import Icon, { type IconName } from './Icons'

// ---------- Toast (com "Desfazer") e confirmação ----------
interface ToastState { msg: string; action?: { label: string; run: () => void } }
interface ConfirmState { msg: string; okLabel: string; danger: boolean; resolve: (v: boolean) => void }
interface Ui {
  toast: (msg: string, action?: ToastState['action'], ms?: number) => void
  confirm: (msg: string, okLabel?: string, danger?: boolean) => Promise<boolean>
}
const Ctx = createContext<Ui>(null as unknown as Ui)
export const useUi = () => useContext(Ctx)

export function UiProvider({ children }: { children: ReactNode }) {
  const [toastS, setToast] = useState<ToastState | null>(null)
  const [conf, setConf] = useState<ConfirmState | null>(null)
  const timer = useRef<number>()

  const toast = useCallback<Ui['toast']>((msg, action, ms = 6000) => {
    setToast({ msg, action })
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setToast(null), ms)
  }, [])
  const confirm = useCallback<Ui['confirm']>(
    (msg, okLabel = 'Excluir', danger = true) => new Promise((resolve) => setConf({ msg, okLabel, danger, resolve })),
    [],
  )
  const close = (v: boolean) => {
    conf?.resolve(v)
    setConf(null)
  }

  return (
    <Ctx.Provider value={{ toast, confirm }}>
      {children}
      {toastS && (
        <div className="toast" role="status">
          <span className="grow">{toastS.msg}</span>
          {toastS.action && (
            <button
              className="primary small"
              onClick={() => {
                toastS.action!.run()
                setToast(null)
              }}
            >
              {toastS.action.label}
            </button>
          )}
        </div>
      )}
      {conf && (
        <ModalLayer label="Confirmação" onClose={() => close(false)} variant="confirmation">
          <div className="sheet center stack">
            <p className="dialog-message">{conf.msg}</p>
            <div className="grid2">
              <button onClick={() => close(false)}>cancelar</button>
              <button className={conf.danger ? 'danger' : 'primary'} onClick={() => close(true)}>
                {conf.okLabel}
              </button>
            </div>
          </div>
        </ModalLayer>
      )}
    </Ctx.Provider>
  )
}

// ---------- Componentes básicos ----------
const FOCUSABLE = 'a[href], button, input:not([type="hidden"]), select, textarea, [tabindex]'

export function ModalLayer({ label, labelledBy, onClose, variant = 'sheet', children }: {
  label?: string
  labelledBy?: string
  onClose?: () => void
  variant?: 'sheet' | 'confirmation' | 'lock'
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)

  useLayoutEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    const opener = document.activeElement
    dialog.showModal()
    const initial = dialog.querySelector<HTMLElement>('[data-dialog-focus]')
    initial?.focus({ preventScroll: true })
    return () => {
      dialog.close()
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true })
    }
  }, [])

  const containTab = (event: KeyboardEvent<HTMLDialogElement>) => {
    if (event.defaultPrevented || event.key !== 'Tab' || (event.target as HTMLElement).closest('dialog') !== event.currentTarget) return
    const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE))
      .filter((element) => element.tabIndex >= 0 && !element.matches(':disabled') &&
        element.getClientRects().length > 0 && getComputedStyle(element).visibility === 'visible')
    const first = controls[0]
    const last = controls.at(-1)
    const active = document.activeElement as HTMLElement
    if (!first) {
      event.preventDefault()
      return
    }
    if (event.shiftKey && (active === first || !controls.includes(active))) {
      event.preventDefault()
      last?.focus()
    } else if (!event.shiftKey && active === last) {
      event.preventDefault()
      first.focus()
    }
  }

  return (
    <dialog
      ref={ref}
      className={variant === 'lock' ? 'lock-screen modal-layer' : `overlay modal-layer modal-${variant}`}
      role={variant === 'confirmation' ? 'alertdialog' : undefined}
      aria-label={label}
      aria-labelledby={labelledBy}
      onCancel={(event) => { event.preventDefault(); event.stopPropagation(); onClose?.() }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose?.() }}
      onKeyDown={containTab}
    >
      {children}
    </dialog>
  )
}

export function Sheet({ title, onClose, children }: { title: string; onClose?: () => void; children: ReactNode }) {
  const id = useId()
  return (
    <ModalLayer labelledBy={id} onClose={onClose}>
      <div className="sheet">
        <div className="sheet-head">
          <h2 id={id} tabIndex={-1} data-dialog-focus>{title}</h2>
          {onClose && <button type="button" className="ghost" onClick={onClose}>fechar</button>}
        </div>
        {children}
      </div>
    </ModalLayer>
  )
}

export function IconButton({ icon, label, className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: IconName
  label: string
}) {
  return (
    <button {...props} type="button" className={('ghost icon-button ' + className).trim()} aria-label={label} title={label}>
      <Icon name={icon} />
    </button>
  )
}

export function Progress({ value, max }: { value: number; max: number }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0
  return (
    <div className={`bar ${value > max * 1.05 ? 'over' : ''}`}>
      <i style={{ transform: `scaleX(${pct / 100})` }} />
    </div>
  )
}

export function Seg<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="tabs">
      {options.map(([k, label]) => (
        <button key={k} type="button" aria-pressed={value === k} className={value === k ? 'on' : ''} onClick={() => onChange(k)}>
          {label}
        </button>
      ))}
    </div>
  )
}

export function Field({ label, value, onChange, mode = 'decimal', placeholder, type, name, autoComplete, inputMode }: {
  label: string
  value: string
  onChange: (v: string) => void
  mode?: 'decimal' | 'numeric' | 'text'
  placeholder?: string
  type?: string
  name?: string
  autoComplete?: string
  inputMode?: InputHTMLAttributes<HTMLInputElement>['inputMode']
}) {
  return (
    <label className="f">
      {label}
      <input
        value={value}
        type={type}
        name={name}
        autoComplete={autoComplete}
        inputMode={inputMode ?? mode}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  )
}
