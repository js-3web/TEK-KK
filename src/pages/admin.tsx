import { Copy, Download, KeyRound, Plus, RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { APP_VERSION } from '../lib/config'
import { fmtAgo, fmtTime, today } from '../lib/dates'
import { saveBlob } from '../lib/files'
import { digits, nipValid } from '../lib/ksef'
import { DEFAULT_PERMS, LEVELS, MODULES, ROLES } from '../lib/labels'
import { useMe } from '../lib/session'
import { insert, refreshAll, remove, update, useRow, useRows, useTick } from '../lib/store'
import { callAccounts, supabase } from '../lib/supabase'
import { TABLES, type LoginLog, type Member, type ModuleKey, type Profile, type Role } from '../lib/types'
import { Ava, Badge, Chk, confirmAsk, F, FormModal, go, Modal, Sel, Tabs, toast, Txt, useForm, useRoute } from '../ui/ui'

type Tab = 'uzytkownicy' | 'logowania' | 'firma' | 'kopia'
export function AdminPage() {
  const { seg } = useRoute(), tab = (seg[1] as Tab) || 'uzytkownicy'
  return <><div className="head"><h1>Administracja</h1></div>
    <Tabs v={tab} set={(t) => go(`admin/${t}`)} items={[['uzytkownicy', 'Użytkownicy'], ['logowania', 'Logowania'], ['firma', 'Firma'], ['kopia', 'Kopia danych']]} />
    {tab === 'logowania' ? <Logins /> : tab === 'firma' ? <Org /> : tab === 'kopia' ? <Backup /> : <Users />}</>
}

/** Hasło startowe: bez znaków, które łatwo pomylić (0/O, 1/l). */
const newPassword = () => { const a = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789', r = crypto.getRandomValues(new Uint32Array(14)); return [...r].map((x, i) => (i === 5 || i === 10 ? '-' : a[x % a.length])).join('') }
const online = (p?: { last_seen_at: string | null }) => !!p?.last_seen_at && Date.now() - new Date(p.last_seen_at).getTime() < 6 * 60000

function Users() {
  const list = useRows('profiles').sort((a, b) => Number(b.active) - Number(a.active) || a.full_name.localeCompare(b.full_name, 'pl')), pres = useRows('presence'), members = useRows('project_members'), projects = useRows('projects')
  const [add, setAdd] = useState(false), [open, setOpen] = useState<string | null>(null)
  return <><div className="filters"><span className="grow" /><button className="btn pri" onClick={() => setAdd(true)}><Plus />Nowy użytkownik</button></div>
    <div className="card">{list.map((u) => { const p = pres.find((x) => x.id === u.id), mine = members.filter((m) => m.user_id === u.id)
      return <button key={u.id} className="li" style={u.active ? undefined : { opacity: 0.55 }} onClick={() => setOpen(u.id)}><Ava name={u.full_name} /><span className="grow"><span className="t">{u.full_name}</span><span className="s">{[u.position, u.is_admin ? 'administrator' : mine.map((m) => `${projects.find((x) => x.id === m.project_id)?.code ?? '?'}: ${ROLES[m.role].toLowerCase()}`).join(', ') || 'bez dostępu do projektów'].filter(Boolean).join(', ')}</span></span>
        {!u.active ? <Badge>Zablokowany</Badge> : online(p) ? <Badge tone="ok">Teraz w aplikacji</Badge> : <span className="small muted right">Ostatnio<br />{p?.last_seen_at ? fmtAgo(p.last_seen_at) : 'jeszcze się nie logował(a)'}</span>}</button> })}</div>
    {add && <NewUser onClose={() => setAdd(false)} onDone={(id) => { setAdd(false); setOpen(id) }} />}
    {open && <UserDrawer key={open} id={open} onClose={() => setOpen(null)} />}</>
}
function PasswordCard({ email, password, onClose }: { email: string; password: string; onClose: () => void }) {
  const text = `TEK-KK: ${location.origin}${location.pathname}\nLogin: ${email}\nHasło startowe: ${password}`
  return <Modal title="Dane do logowania" w={460} onClose={onClose} foot={<button className="btn pri" onClick={() => void navigator.clipboard.writeText(text).then(() => toast('Skopiowano'), () => toast('Zaznacz i skopiuj ręcznie', true))}><Copy />Kopiuj</button>}><div className="stack"><p>Przekaż je tej osobie bezpiecznie, na przykład przez telefon. Hasło widzisz tylko teraz. Przy pierwszym logowaniu ustawi własne.</p><pre className="card pad" style={{ margin: 0, whiteSpace: 'pre-wrap', userSelect: 'all' }}>{text}</pre></div></Modal>
}
function NewUser({ onClose, onDone }: { onClose: () => void; onDone: (id: string) => void }) {
  const projects = useRows('projects'), [v, set] = useForm({ full_name: '', email: '', position: '', project: projects.length === 1 ? projects[0].id : '', role: 'inzynier' as Role }), [done, setDone] = useState<{ id: string; password: string } | null>(null)
  if (done) return <PasswordCard email={v.email.trim().toLowerCase()} password={done.password} onClose={() => onDone(done.id)} />
  const save = async () => {
    if (!v.full_name.trim() || !/^\S+@\S+\.\S+$/.test(v.email.trim())) throw new Error('Wpisz imię i nazwisko oraz poprawny e-mail')
    const password = newPassword()
    const r = await callAccounts<{ id: string }>({ action: 'utworz', email: v.email.trim().toLowerCase(), password, full_name: v.full_name.trim(), position: v.position.trim() || null, team_access: 0 })
    await refreshAll()
    if (v.project) insert('project_members', { project_id: v.project, user_id: r.id, role: v.role, perms: DEFAULT_PERMS[v.role] })
    setDone({ id: r.id, password })
  }
  return <FormModal title="Nowy użytkownik" onClose={onClose} onSave={save} save="Utwórz konto"><div className="stack"><div className="fg keep"><F l="Imię i nazwisko" w2><Txt autoFocus v={v.full_name} set={(full_name) => set({ full_name })} /></F><F l="E-mail" hint="to będzie login" w2><Txt type="email" v={v.email} set={(email) => set({ email })} /></F><F l="Stanowisko" w2><Txt v={v.position} set={(position) => set({ position })} /></F>
    {projects.length > 0 && <><F l="Projekt"><Sel v={v.project} set={(project) => set({ project })} opts={projects.map((p) => [p.id, p.name] as const)} empty="Bez projektu" /></F><F l="Rola"><Sel v={v.role} set={(role) => set({ role })} opts={ROLES} /></F></>}</div><p className="small muted">Rola ustawia typowe uprawnienia. W następnym kroku możesz zmienić każde z nich.</p></div></FormModal>
}
export function PermEditor({ m, onRemove }: { m: Member; onRemove?: () => void }) {
  const set = (k: ModuleKey, n: number) => update('project_members', m.id, { perms: { ...m.perms, [k]: n as 0 | 1 | 2 } })
  return <div className="stack s"><div className="row wrap"><span className="grow" style={{ maxWidth: 240 }}><Sel aria-label="Rola" v={m.role} set={async (role) => { if (await confirmAsk('Zmienić rolę?', `Uprawnienia zostaną ustawione jak dla roli: ${ROLES[role]}. Potem możesz je poprawić.`, 'Zmień', false)) update('project_members', m.id, { role, perms: DEFAULT_PERMS[role] }) }} opts={ROLES} /></span>{onRemove && <button className="btn ghost sm del" onClick={onRemove}>Zabierz dostęp</button>}</div>
    <table><tbody>{(Object.keys(MODULES) as ModuleKey[]).map((k) => <tr key={k}><td style={{ padding: '5px 0' }}>{MODULES[k]}</td><td style={{ padding: '5px 0', width: 150 }}><select className="in" style={{ minHeight: 36, padding: '4px 8px' }} aria-label={MODULES[k]} value={m.perms[k] ?? 0} onChange={(e) => set(k, Number(e.target.value))}>{LEVELS.map((l, i) => <option key={l} value={i}>{l}</option>)}</select></td></tr>)}</tbody></table></div>
}
function UserDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const u = useRow('profiles', id), me = useMe(), members = useRows('project_members', (m) => m.user_id === id, [id]), projects = useRows('projects'), log = useLog(id, 15)
  const [pw, setPw] = useState<string | null>(null), [busy, setBusy] = useState(false)
  if (!u) return null
  const reset = async () => { if (!(await confirmAsk('Ustawić nowe hasło?', 'Dotychczasowe przestanie działać.', 'Ustaw nowe', false))) return; setBusy(true); try { const password = newPassword(); await callAccounts({ action: 'haslo', user_id: id, password }); setPw(password) } catch (e) { toast((e as Error).message, true) } finally { setBusy(false) } }
  const active = async () => { if (u.active && !(await confirmAsk('Zablokować konto?', 'Osoba natychmiast straci dostęp. Jej wpisy zostaną, a konto możesz odblokować.', 'Zablokuj'))) return; setBusy(true); try { await callAccounts({ action: 'aktywnosc', user_id: id, active: !u.active }); await refreshAll() } catch (e) { toast((e as Error).message, true) } finally { setBusy(false) } }
  const rest = projects.filter((p) => !members.some((m) => m.project_id === p.id))
  return <Modal drawer title={u.full_name} onClose={onClose}><div className="stack l">
    <ProfileFields u={u} />
    {u.is_admin ? <div className="note">Administrator ma pełny dostęp do wszystkich projektów, umów i kont.</div> : <>
      <F l="Moduł Zespół (urlopy i zaliczki wszystkich)"><Sel v={String(u.team_access)} set={(x) => update('profiles', id, { team_access: Number(x) })} opts={[['0', 'tylko własne'], ['1', 'podgląd wszystkich'], ['2', 'edycja i zatwierdzanie']] as const} /></F>
      <div className="stack"><h3>Dostęp do projektów</h3>{members.map((m) => <div className="card pad stack s" key={m.id}><b>{projects.find((p) => p.id === m.project_id)?.name}</b><PermEditor m={m} onRemove={async () => { if (await confirmAsk('Zabrać dostęp do projektu?', undefined, 'Zabierz')) remove('project_members', m.id) }} /></div>)}
        {rest.length > 0 && <Sel aria-label="Dodaj do projektu" v="" set={(p) => p && insert('project_members', { project_id: p, user_id: id, role: 'inzynier', perms: DEFAULT_PERMS.inzynier })} opts={rest.map((p) => [p.id, p.name] as const)} empty="Dodaj do projektu…" />}</div></>}
    <div className="stack s"><h3>Ostatnie wejścia</h3>{log?.map((l) => <div key={l.id} className="row small"><span className="num">{fmtTime(l.at)}</span><span className="muted grow">{l.device}</span><span className="muted">{l.event}</span></div>)}{log && !log.length && <span className="small muted">Jeszcze się nie logował(a).</span>}</div>
    {id !== me.id && <div className="row wrap"><button className="btn" disabled={busy} onClick={() => void reset()}><KeyRound />Nowe hasło</button><button className={'btn' + (u.active ? ' del' : '')} disabled={busy} onClick={() => void active()}>{u.active ? 'Zablokuj konto' : 'Odblokuj konto'}</button><Chk v={u.is_admin} set={async (b) => { if (await confirmAsk(b ? 'Nadać prawa administratora?' : 'Odebrać prawa administratora?', b ? 'Ta osoba zobaczy umowy, faktury i będzie zarządzać kontami.' : undefined, b ? 'Nadaj' : 'Odbierz', b)) update('profiles', id, { is_admin: b }) }}>Administrator</Chk></div>}
  </div>{pw && <PasswordCard email={u.email} password={pw} onClose={() => setPw(null)} />}</Modal>
}
function ProfileFields({ u }: { u: Profile }) {
  const [v, set] = useForm({ full_name: u.full_name, position: u.position, phone: u.phone }), dirty = v.full_name !== u.full_name || v.position !== u.position || v.phone !== u.phone
  return <div className="stack s"><div className="fg keep"><F l="Imię i nazwisko"><Txt v={v.full_name} set={(full_name) => set({ full_name })} /></F><F l="Stanowisko"><Txt v={v.position} set={(x) => set({ position: x || null })} /></F><F l="Telefon"><Txt v={v.phone} set={(x) => set({ phone: x || null })} /></F><F l="Login"><Txt disabled v={u.email} set={() => {}} /></F></div>{dirty && <button className="btn pri" style={{ alignSelf: 'flex-start' }} disabled={!v.full_name.trim()} onClick={() => { update('profiles', u.id, v); toast('Zapisano') }}>Zapisz</button>}</div>
}

// ---------- logowania ----------
function useLog(userId: string | null, limit: number): LoginLog[] | null {
  const [rows, setRows] = useState<LoginLog[] | null>(null), tick = useTick(['presence'], 1500)
  useEffect(() => { let live = true; let q = supabase.from('login_log').select('*').order('at', { ascending: false }).limit(limit); if (userId) q = q.eq('user_id', userId); void q.then(({ data }) => { if (live && data) setRows(data as LoginLog[]) }); return () => { live = false } }, [userId, limit, tick])
  return rows
}
function Logins() {
  const people = useRows('profiles'), pres = useRows('presence'), log = useLog(null, 200)
  return <div className="stack l"><div className="card tw"><div className="ch"><h2>Kto kiedy był w aplikacji</h2></div><table><thead><tr><th>Osoba</th><th>Ostatnie logowanie</th><th>Ostatnia aktywność</th></tr></thead><tbody>{people.map((u) => ({ u, p: pres.find((x) => x.id === u.id) })).sort((a, b) => (b.p?.last_seen_at ?? '').localeCompare(a.p?.last_seen_at ?? '')).map(({ u, p }) => <tr key={u.id}><td className="strong">{u.full_name}</td><td className="num nowrap">{fmtTime(p?.last_login_at)}</td><td className="num nowrap">{online(p) ? <Badge tone="ok">Teraz w aplikacji</Badge> : fmtTime(p?.last_seen_at)}</td></tr>)}</tbody></table></div>
    <div className="card tw"><div className="ch"><h2>Historia wejść</h2></div><table><thead><tr><th>Data i godzina</th><th>Osoba</th><th>Urządzenie</th><th>Zdarzenie</th></tr></thead><tbody>{log?.map((l) => <tr key={l.id}><td className="num nowrap">{fmtTime(l.at)}</td><td>{people.find((p) => p.id === l.user_id)?.full_name}</td><td className="muted">{l.device}</td><td className="muted">{l.event}</td></tr>)}</tbody></table>{!log && <p className="muted" style={{ padding: 18 }}>Wczytuję, potrzebne jest połączenie…</p>}</div>
    <p className="small muted">„Logowanie” to wpisanie hasła. „Otwarcie” to wejście na urządzeniu, które pamięta zalogowanie. Historię widzi tylko administrator.</p></div>
}

function Org() {
  const [o] = useRows('org_settings')
  return o ? <OrgForm key={o.id} o={o} /> : null
}
function OrgForm({ o }: { o: { id: string; name: string; nip: string | null; address: string | null } }) {
  const [v, set] = useForm({ name: o.name, nip: o.nip, address: o.address }), bad = !!digits(v.nip) && !nipValid(v.nip!)
  return <div className="card pad stack" style={{ maxWidth: 620 }}><p className="small muted">Te dane trafiają do umów ze wzoru. Po NIP aplikacja rozpoznaje, czy faktura z KSeF jest sprzedażowa, czy kosztowa.</p><F l="Nazwa firmy"><Txt v={v.name} set={(name) => set({ name })} /></F><F l="NIP"><Txt v={v.nip} set={(x) => set({ nip: x || null })} /></F>{bad && <div className="note warn">Zła cyfra kontrolna NIP, sprawdź numer.</div>}<F l="Adres"><Txt v={v.address} set={(x) => set({ address: x || null })} /></F><button className="btn pri" style={{ alignSelf: 'flex-start' }} onClick={() => { update('org_settings', o.id, { ...v, nip: digits(v.nip) || null }); toast('Zapisano') }}>Zapisz</button></div>
}

function Backup() {
  const [busy, setBusy] = useState('')
  const run = async () => {
    try {
      const out: Record<string, unknown> = { aplikacja: 'TEK-KK', wersja: APP_VERSION, data: new Date().toISOString() }
      for (const t of [...TABLES, 'login_log', 'file_texts']) {
        setBusy(t); const rows: unknown[] = []
        for (let i = 0; ; i += 500) { const { data, error } = await supabase.from(t).select('*').order('id').range(i, i + 499); if (error) throw error; rows.push(...data); if (data.length < 500) break }
        out[t] = rows
      }
      saveBlob(new Blob([JSON.stringify(out)], { type: 'application/json' }), `tek-kk_kopia_${today()}.json`); toast('Kopia zapisana')
    } catch (e) { toast(`Kopia nie powiodła się: ${(e as Error).message}`, true) } finally { setBusy('') }
  }
  return <div className="card pad stack" style={{ maxWidth: 720 }}><h2>Kopia danych do pliku</h2><p>Darmowy plan serwera nie robi kopii zapasowych. Raz w tygodniu pobierz kopię i zapisz ją na dysku firmowym. Plik zawiera wszystkie wpisy z aplikacji, bez samych rysunków i skanów, więc te trzymaj też w folderze projektu.</p><button className="btn pri" style={{ alignSelf: 'flex-start' }} disabled={!!busy} onClick={() => void run()}>{busy ? <><RefreshCw className="spin" />Pobieram: {busy}</> : <><Download />Pobierz kopię</>}</button><p className="small muted">Wersja aplikacji {APP_VERSION}. W kopii są dane osobowe i kwoty umów, nie wysyłaj jej mailem.</p></div>
}
