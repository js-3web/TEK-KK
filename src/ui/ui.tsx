// Wspólne klocki, z których zbudowane są wszystkie ekrany.
import { AlertTriangle, Bell, Circle, Flame, Info, X, type LucideIcon } from 'lucide-react'
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { WEIGHTS } from '../lib/labels'

// ---------- adres w pasku przeglądarki (#/p/123/sprawy) ----------
const parseHash = () => location.hash.replace(/^#\/?/, '')
let hash = parseHash()
const hashSubs = new Set<() => void>()
window.addEventListener('hashchange', () => { hash = parseHash(); hashSubs.forEach((f) => f()) })
export function useRoute(): { seg: string[]; q: URLSearchParams } {
  const h = useSyncExternalStore((cb) => { hashSubs.add(cb); return () => hashSubs.delete(cb) }, () => hash)
  const [path, query] = h.split('?')
  return { seg: path.split('/').filter(Boolean), q: new URLSearchParams(query) }
}
export const go = (path: string, replace = false) => {
  if (replace) { history.replaceState(null, '', '#/' + path); hash = parseHash(); hashSubs.forEach((f) => f()) } else location.hash = '/' + path
}

// ---------- okna ----------
export function Modal({ title, onClose, children, foot, drawer, w, head }: { title: ReactNode; onClose: () => void; children: ReactNode; foot?: ReactNode; drawer?: boolean; w?: number; head?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { if (!ref.current?.open) ref.current?.showModal() }, [])
  return (
    <dialog ref={ref} className={drawer ? 'drawer' : 'modal'} style={w ? (drawer ? { width: `min(${w}px, 100vw)` } : ({ '--w': `${w}px` } as React.CSSProperties)) : undefined}
      onCancel={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); onClose() } }}
      onMouseDown={(e) => { if (drawer && e.target === ref.current) onClose() }}>
      <div className="dh"><h2>{title}</h2>{head}<button className="btn ghost ico" onClick={onClose} aria-label="Zamknij"><X /></button></div>
      <div className="db">{children}</div>
      {foot && <div className="df">{foot}</div>}
    </dialog>
  )
}
/** Okno z formularzem: Enter zapisuje, przycisk jest nieaktywny w trakcie zapisu. */
export function FormModal({ title, onClose, onSave, save = 'Zapisz', children, extra, w, disabled }: { title: string; onClose: () => void; onSave: () => void | Promise<void>; save?: string; children: ReactNode; extra?: ReactNode; w?: number; disabled?: boolean }) {
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    if (busy || disabled) return
    setBusy(true)
    try { await onSave() } catch (e) { toast((e as Error).message, true) } finally { setBusy(false) }
  }
  return (
    <Modal title={title} onClose={onClose} w={w} foot={<>{extra}<span className="grow" /><button className="btn" onClick={onClose}>Anuluj</button><button className="btn pri" disabled={busy || disabled} onClick={() => void submit()}>{busy ? 'Zapisuję…' : save}</button></>}>
      <form onSubmit={(e) => { e.preventDefault(); void submit() }}>{children}<button hidden /></form>
    </Modal>
  )
}

// ---------- komunikaty ----------
let toasts: { id: number; text: string; err: boolean }[] = []
const toastSubs = new Set<() => void>()
const emit = () => toastSubs.forEach((f) => f())
export function toast(text: string, err = false) {
  const id = Date.now() + Math.random()
  toasts = [...toasts, { id, text, err }]
  emit()
  setTimeout(() => { toasts = toasts.filter((t) => t.id !== id); emit() }, err ? 7000 : 3200)
}
export function Toasts() {
  const list = useSyncExternalStore((cb) => { toastSubs.add(cb); return () => toastSubs.delete(cb) }, () => toasts)
  const ref = useRef<HTMLDivElement>(null)
  // „popover” pokazuje komunikat nad otwartym oknem
  useEffect(() => { try { ref.current?.hidePopover?.(); if (list.length) ref.current?.showPopover?.() } catch { /* starsza przeglądarka */ } }, [list])
  return <div className="toasts" ref={ref} popover="manual" role="status">{list.map((t) => <div key={t.id} className={'toast' + (t.err ? ' err' : '')}>{t.text}</div>)}</div>
}
interface Ask { title: string; text?: string; yes: string; danger?: boolean; done: (v: boolean) => void }
let ask: Ask | null = null
const askSubs = new Set<() => void>()
export const confirmAsk = (title: string, text?: string, yes = 'Usuń', danger = true) =>
  new Promise<boolean>((r) => { ask = { title, text, yes, danger, done: (v) => { ask = null; askSubs.forEach((f) => f()); r(v) } }; askSubs.forEach((f) => f()) })
export function AskHost() {
  const a = useSyncExternalStore((cb) => { askSubs.add(cb); return () => askSubs.delete(cb) }, () => ask)
  if (!a) return null
  return <Modal title={a.title} w={440} onClose={() => a.done(false)} foot={<><button className="btn" onClick={() => a.done(false)}>Anuluj</button><button className={a.danger ? 'btn del' : 'btn pri'} onClick={() => a.done(true)}>{a.yes}</button></>}><p>{a.text}</p></Modal>
}

// ---------- pola formularza ----------
export const F = ({ l, hint, w2, children }: { l: string; hint?: string; w2?: boolean; children: ReactNode }) => <label className={'f' + (w2 ? ' w2' : '')}><span>{l}{hint && <span className="hint"> ({hint})</span>}</span>{children}</label>
type InProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>
export const Txt = ({ v, set, ...p }: { v: string | null | undefined; set: (s: string) => void } & InProps) => <input className="in" value={v ?? ''} onChange={(e) => set(e.target.value)} {...p} />
export const Area = ({ v, set, ...p }: { v: string | null | undefined; set: (s: string) => void } & Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'>) => <textarea className="in" value={v ?? ''} onChange={(e) => set(e.target.value)} {...p} />
export const DateIn = ({ v, set, ...p }: { v: string | null | undefined; set: (s: string | null) => void } & InProps) => <input type="date" className="in" value={v?.slice(0, 10) ?? ''} onChange={(e) => set(e.target.value || null)} {...p} />
/** Liczba z polskim przecinkiem i spacjami, np. „1 250 000,50”. */
export function Num({ v, set, dec = 2, ...p }: { v: number | null | undefined; set: (n: number | null) => void; dec?: number } & InProps) {
  const show = (n: number | null | undefined) => (n === null || n === undefined ? '' : Number(n).toLocaleString('pl-PL', { maximumFractionDigits: dec, useGrouping: 'always' as unknown as boolean }))
  const [t, setT] = useState(show(v))
  const [focus, setFocus] = useState(false)
  return <input className="in num" inputMode="decimal" value={focus ? t : show(v)} onFocus={() => { setT(show(v)); setFocus(true) }} onBlur={() => setFocus(false)}
    onChange={(e) => { setT(e.target.value); const s = e.target.value.replace(/[\s\u00a0\u202f]/g, '').replace(',', '.'); if (s === '') set(null); else if (!Number.isNaN(Number(s))) set(Number(s)) }} {...p} />
}
export const Sel = <T extends string>({ v, set, opts, empty, ...p }: { v: T | null | undefined | ''; set: (s: T) => void; opts: Record<string, string> | (readonly [string, string])[]; empty?: string } & Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'value' | 'onChange'>) => (
  <select className="in" value={v ?? ''} onChange={(e) => set(e.target.value as T)} {...p}>{empty !== undefined && <option value="">{empty}</option>}{(Array.isArray(opts) ? opts : Object.entries(opts)).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
)
export const Chk = ({ v, set, children, disabled }: { v: boolean; set: (b: boolean) => void; children: ReactNode; disabled?: boolean }) => <label className="chk"><input type="checkbox" checked={v} disabled={disabled} onChange={(e) => set(e.target.checked)} /><span>{children}</span></label>
export const BranchList = ({ id = 'branze', items }: { id?: string; items: readonly string[] }) => <datalist id={id}>{items.map((b) => <option key={b} value={b} />)}</datalist>
/** Formularz: [wartości, zmień jedno pole]. */
export function useForm<T extends object>(init: T): [T, (p: Partial<T>) => void] {
  const [v, setV] = useState(init)
  return [v, (p) => setV((x) => ({ ...x, ...p }))]
}

// ---------- drobne elementy ----------
export type Tone = '' | 'crit' | 'warn' | 'info' | 'ok' | 'org'
export const Badge = ({ tone = '', icon: I, children, title }: { tone?: Tone; icon?: LucideIcon; children: ReactNode; title?: string }) => <span className={'badge ' + tone} title={title}>{I && <I />}{children}</span>
const SEV: Record<number, LucideIcon> = { 1: Circle, 2: Info, 3: AlertTriangle, 4: Flame }
export const Sev = ({ n }: { n: number }) => { const I = SEV[n] ?? Bell; return <span className={'sev s' + n} title={'Waga: ' + (WEIGHTS[n] ?? '')} aria-label={'Waga: ' + (WEIGHTS[n] ?? '')} role="img"><I /></span> }
export const WEIGHT_TONE: Record<number, Tone> = { 1: '', 2: 'info', 3: 'warn', 4: 'crit' }
export const Weight = ({ n }: { n: number }) => <Badge tone={WEIGHT_TONE[n]} icon={SEV[n]}>{WEIGHTS[n]}</Badge>
export const Ava = ({ name }: { name: string }) => <span className="ava" title={name} aria-hidden>{name.split(/\s+/).slice(0, 2).map((x) => x[0]).join('').toUpperCase()}</span>
export const Empty = ({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) => <div className="empty"><b>{title}</b>{children}<div>{action}</div></div>
export const Tabs = <T extends string>({ v, set, items }: { v: T; set: (t: T) => void; items: (readonly [T, string] | false)[] }) => <div className="tabs" role="tablist">{items.map((i) => i && <button key={i[0]} role="tab" aria-selected={v === i[0]} className={v === i[0] ? 'on' : ''} onClick={() => set(i[0])}>{i[1]}</button>)}</div>
export const Chips = <T extends string>({ v, set, items, label }: { v: T; set: (t: T) => void; items: (readonly [T, string])[]; label?: string }) => <div className="chips" role="group" aria-label={label}>{items.map(([k, l]) => <button type="button" key={k} aria-pressed={v === k} className={'chip' + (v === k ? ' on' : '')} onClick={() => set(k)}>{l}</button>)}</div>

export function FileBtn({ onFiles, accept, multiple, capture, children, className = 'btn', disabled }: { onFiles: (f: File[]) => void; accept?: string; multiple?: boolean; capture?: boolean; children: ReactNode; className?: string; disabled?: boolean }) {
  const ref = useRef<HTMLInputElement>(null)
  return <><button type="button" className={className} disabled={disabled} onClick={() => ref.current?.click()}>{children}</button><input ref={ref} type="file" hidden accept={accept} multiple={multiple} {...(capture ? { capture: 'environment' as const } : {})} onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; if (f.length) onFiles(f) }} /></>
}
/** onDropped: własna obsługa upuszczenia, np. całych folderów. */
export function Drop({ onFiles, onDropped, accept, multiple = true, children }: { onFiles: (f: File[]) => void; onDropped?: (d: DataTransfer) => void; accept?: string; multiple?: boolean; children: ReactNode }) {
  const [over, setOver] = useState(false)
  const ref = useRef<HTMLInputElement>(null)
  return (
    <button type="button" className={'drop' + (over ? ' over' : '')} onClick={() => ref.current?.click()} onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); if (onDropped) { onDropped(e.dataTransfer); return } const f = [...e.dataTransfer.files]; if (f.length) onFiles(multiple ? f : f.slice(0, 1)) }}>
      {children}<input ref={ref} type="file" hidden accept={accept} multiple={multiple} onClick={(e) => e.stopPropagation()} onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; if (f.length) onFiles(f) }} />
    </button>
  )
}
/** Lista rozwijana pamiętana na tym urządzeniu (np. ostatni filtr). */
export function useStored<T extends string>(key: string, init: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => { try { return (localStorage.getItem('tekkk-' + key) as T) || init } catch { return init } })
  return [v, (x) => { setV(x); try { localStorage.setItem('tekkk-' + key, x) } catch { /* tryb prywatny */ } }]
}
/** Polska odmiana po liczbie: 1 sprawa, 2 sprawy, 5 spraw. */
export const forms = (n: number, one: string, few: string, many: string) => (n === 1 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many)
export const plural = (n: number, one: string, few: string, many: string) => `${n} ${forms(n, one, few, many)}`
export const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l')
/** Czy wszystkie słowa z pola szukania są w tekście (bez względu na polskie znaki). */
export const hits = (q: string, ...parts: (string | number | null | undefined)[]) => { const t = norm(parts.filter((x) => x !== null && x !== undefined).join(' ')); return norm(q).split(/\s+/).every((w) => t.includes(w)) }
