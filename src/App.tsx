import type { Session } from '@supabase/supabase-js'
import { AlertTriangle, Bot, Building2, CalendarRange, CheckCircle2, ClipboardList, CloudOff, EyeOff, FileSignature, FileText, FolderKanban, LayoutDashboard, LogOut, Map as MapIcon, Menu, MessageCircle, MessagesSquare, Plus, ReceiptText, RefreshCw, Settings, ShieldCheck, TriangleAlert, Users, X, KeyRound, Bell, type LucideIcon } from 'lucide-react'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { authorName, onScreen, roomName, snippet, sumUnread, useRooms } from './lib/chat'
import { fmtTime } from './lib/dates'
import { pushOff, pushOn, pushState, pushSync, pushTest, type PushState } from './lib/push'
import { deviceName, isOpenAlert, MeContext, useAlerts, useLevel, useMe, useProject } from './lib/session'
import { discardFailed, refreshAll, retryFailed, startStore, stopStore, useRow, useRows, useSync } from './lib/store'
import { supabase } from './lib/supabase'
import type { ModuleKey } from './lib/types'
import { unsaved, useNewer, VERSION, versionText } from './lib/version'
import { FirstPassword, LoginPage, PasswordForm } from './pages/login'
import { Dashboard, ProjectSettings, ProjectsPage } from './pages/projects'
import { AdminPage } from './pages/admin'
import { AlertsPage } from './pages/alerts'
import { IssuesPage, NewIssue } from './pages/issues'
import { AskHost, confirmAsk, Empty, go, Modal, plural, toast, Toasts, useRoute } from './ui/ui'

// Moduły doczytują się dopiero po wejściu, dzięki temu start jest szybki.
const DrawingsPage = lazy(() => import('./pages/drawings').then((m) => ({ default: m.DrawingsPage })))
const SchedulePage = lazy(() => import('./pages/schedule').then((m) => ({ default: m.SchedulePage })))
const ContractsPage = lazy(() => import('./pages/contracts').then((m) => ({ default: m.ContractsPage })))
const InvoicesPage = lazy(() => import('./pages/invoices').then((m) => ({ default: m.InvoicesPage })))
const DecisionsPage = lazy(() => import('./pages/decisions').then((m) => ({ default: m.DecisionsPage })))
const DocumentsPage = lazy(() => import('./pages/documents').then((m) => ({ default: m.DocumentsPage })))
const TeamPage = lazy(() => import('./pages/team').then((m) => ({ default: m.TeamPage })))
const AnonymizerPage = lazy(() => import('./pages/anonymizer').then((m) => ({ default: m.AnonymizerPage })))
const ChatPage = lazy(() => import('./pages/chat').then((m) => ({ default: m.ChatPage })))
const AiPage = lazy(() => import('./pages/ai').then((m) => ({ default: m.AiPage })))

const storedSession = (): Session | null => { try { const s = JSON.parse(localStorage.getItem('tekkk-sesja') ?? 'null') as Session | null; return s?.user?.id ? s : null } catch { return null } }

export function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  useEffect(() => {
    // Bez zasięgu nie da się odnowić sesji, ale zapamiętana wystarczy, żeby pracować na kopii z urządzenia.
    const { data } = supabase.auth.onAuthStateChange((e, s) => {
      if (e === 'SIGNED_OUT') { setSession(null); void stopStore(); void pushOff() } else setSession(s ?? storedSession())
    })
    return () => data.subscription.unsubscribe()
  }, [])
  const uid = session?.user.id
  useEffect(() => { if (uid) void startStore(uid) }, [uid])
  return <>{session === undefined ? null : !uid ? <LoginPage /> : <Signed uid={uid} />}<Toasts /><AskHost /></>
}

function Signed({ uid }: { uid: string }) {
  const me = useRow('profiles', uid), sync = useSync(), active = !!me?.active, [slow, setSlow] = useState(false)
  useEffect(() => { const t = setTimeout(() => setSlow(true), 12000); return () => clearTimeout(t) }, [])
  useEffect(() => {
    if (!active) return
    const event = sessionStorage.getItem('tekkk-logowanie') ? 'logowanie' : 'otwarcie'
    if (event === 'logowanie' || !sessionStorage.getItem('tekkk-otwarto')) void supabase.rpc('register_login', { p_event: event, p_device: deviceName() }).then(({ error }) => { if (!error) { sessionStorage.removeItem('tekkk-logowanie'); sessionStorage.setItem('tekkk-otwarto', '1') } })
    const t = setInterval(() => { if (!document.hidden && navigator.onLine) void supabase.rpc('touch_seen') }, 4 * 60000)
    return () => clearInterval(t)
  }, [active])
  if (!me) {
    const wait = sync.phase === 'start' || (!sync.loaded && !slow)
    return <div className="login" style={{ background: 'var(--bg)' }}><div className="card">{wait ? <Empty title="Wczytuję dane…" /> : <Empty title={sync.phase === 'offline' ? 'Brak połączenia z serwerem' : 'Konto nie ma dostępu'} action={<div className="row" style={{ justifyContent: 'center' }}><button className="btn" onClick={() => void refreshAll()}>Spróbuj ponownie</button><button className="btn ghost" onClick={() => void supabase.auth.signOut({ scope: 'local' })}>Wyloguj</button></div>}>{sync.phase === 'offline' ? 'Pierwsze uruchomienie na tym urządzeniu wymaga internetu.' : 'Skontaktuj się z administratorem.'}</Empty>}</div></div>
  }
  if (!me.active) return <div className="login"><div className="card"><Empty title="Konto jest zablokowane" action={<button className="btn" onClick={() => void supabase.auth.signOut({ scope: 'local' })}>Wyloguj</button>}>Skontaktuj się z administratorem.</Empty></div></div>
  if (me.must_change_password) return <FirstPassword onDone={() => void refreshAll()} />
  return <MeContext.Provider value={me}><Shell /></MeContext.Provider>
}

interface Item { path: string; label: string; icon: LucideIcon; mod?: ModuleKey; admin?: boolean; edit?: boolean } // edit: tylko dla osób z prawem zmian w module
const ITEMS: Item[] = [
  { path: 'pulpit', label: 'Pulpit', icon: LayoutDashboard }, { path: 'rysunki', label: 'Rysunki', icon: MapIcon, mod: 'rysunki' }, { path: 'sprawy', label: 'Sprawy', icon: ClipboardList, mod: 'sprawy' }, { path: 'rozmowy', label: 'Rozmowy', icon: MessageCircle, mod: 'rozmowy' }, { path: 'alerty', label: 'Alerty i ryzyka', icon: TriangleAlert, mod: 'ryzyka' },
  { path: 'harmonogram', label: 'Harmonogram i zakres', icon: CalendarRange, mod: 'harmonogram' }, { path: 'umowy', label: 'Umowy i zlecenia', icon: FileSignature, mod: 'umowy' }, { path: 'faktury', label: 'Faktury', icon: ReceiptText, mod: 'faktury' },
  { path: 'ustalenia', label: 'Ustalenia', icon: MessagesSquare, mod: 'ustalenia' }, { path: 'dokumenty', label: 'Dokumenty', icon: FileText, mod: 'dokumenty' }, { path: 'anonimizator', label: 'Anonimizator', icon: EyeOff, mod: 'dokumenty', edit: true }, { path: 'ai', label: 'Asystent AI', icon: Bot, admin: true }, { path: 'ustawienia', label: 'Ustawienia projektu', icon: Settings, admin: true },
]

function Shell() {
  const { seg } = useRoute(), me = useMe(), projects = useRows('projects').sort((a, b) => a.name.localeCompare(b.name, 'pl'))
  const inProject = seg[0] === 'p' ? seg[1] : undefined, last = localStorage.getItem('tekkk-projekt') ?? undefined
  const pid = inProject ?? (projects.some((p) => p.id === last) ? last : projects.length === 1 ? projects[0].id : undefined)
  const project = useProject(pid), lvl = useLevel(pid), sync = useSync(), mod = seg[2] ?? 'pulpit'
  const alerts = useAlerts(project && lvl('ryzyka') > 0 ? pid : undefined).filter((a) => isOpenAlert(a) && a.severity >= 3).length
  const myIssues = useRows('issues', (i) => i.project_id === pid && i.assignee_id === me.id && i.status !== 'zamknieta', [pid, me.id]).length
  const unread = sumUnread(useRooms(project ? pid : '-').filter((r) => lvl('rozmowy') > 0 && r.joined))
  const [menu, setMenu] = useState(false), [add, setAdd] = useState(false), [acc, setAcc] = useState(false)
  const key = seg.join('/')
  useEffect(() => { setMenu(false); document.querySelector('.main')?.scrollTo(0, 0) }, [seg[0], seg[1], seg[2]]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (inProject) localStorage.setItem('tekkk-projekt', inProject) }, [inProject])
  const can = (i: Item) => (i.admin ? me.is_admin : !i.mod || lvl(i.mod) > (i.edit ? 1 : 0))
  const items = project ? ITEMS.filter(can) : []
  const link = (i: Item) => <a key={i.path} className={'nav' + (inProject && mod === i.path ? ' on' : '')} aria-current={inProject && mod === i.path ? 'page' : undefined} href={`#/p/${pid}/${i.path}`}><i.icon />{i.label}{i.path === 'alerty' && alerts > 0 && <span className="cnt hot">{alerts}</span>}{i.path === 'sprawy' && myIssues > 0 && <span className="cnt" title="Przypisane do mnie">{myIssues}</span>}{i.path === 'rozmowy' && unread > 0 && <span className="cnt hot" title="Nieprzeczytane">{unread}</span>}</a>
  const top = (path: string, label: string, I: LucideIcon) => <a className={'nav' + (seg[0] === path || (!path && !seg.length) ? ' on' : '')} href={`#/${path}`}><I />{label}</a>
  const view = () => {
    if (seg[0] === 'zespol') return <TeamPage />
    if (seg[0] === 'admin') return me.is_admin ? <AdminPage /> : null
    if (!inProject) return <ProjectsPage />
    if (!project) return <Empty title={sync.phase === 'start' ? 'Wczytuję…' : 'Nie ma takiego projektu'} action={<a className="btn" href="#/">Lista projektów</a>} />
    const item = ITEMS.find((i) => i.path === mod)
    if (!item || !can(item)) return <Empty title="Nie masz dostępu do tego modułu" action={<a className="btn" href={`#/p/${pid}/pulpit`}>Pulpit projektu</a>}>Uprawnienia nadaje administrator.</Empty>
    const p = { projectId: inProject, key: inProject }
    switch (mod) {
      case 'rysunki': return <DrawingsPage {...p} />
      case 'sprawy': return <IssuesPage {...p} />
      case 'rozmowy': return <ChatPage {...p} />
      case 'alerty': return <AlertsPage {...p} />
      case 'harmonogram': return <SchedulePage {...p} />
      case 'umowy': return <ContractsPage {...p} />
      case 'faktury': return <InvoicesPage {...p} />
      case 'ustalenia': return <DecisionsPage {...p} />
      case 'dokumenty': return <DocumentsPage {...p} />
      case 'anonimizator': return <AnonymizerPage {...p} />
      case 'ai': return <AiPage {...p} />
      case 'ustawienia': return <ProjectSettings {...p} />
      default: return <Dashboard {...p} />
    }
  }
  const bottom = items.filter((i) => ['pulpit', 'rysunki', 'sprawy', 'rozmowy', 'alerty'].includes(i.path)), extra = items.find((i) => i.path === 'dokumenty')
  if (bottom.length < 5 && extra) bottom.push(extra)
  return (
    <div className="app">
      <nav className={'side' + (menu ? ' open' : '')} aria-label="Menu">
        <div className="row"><a className="logo grow" href="#/"><img src="./znak-bin.svg" alt="Bin" />TEK-KK</a>{menu && <button className="btn ghost ico" style={{ color: '#fff' }} aria-label="Zamknij menu" onClick={() => setMenu(false)}><X /></button>}</div>
        {projects.length > 0 && <select className="switch" aria-label="Projekt" value={project?.id ?? ''} onChange={(e) => go(`p/${e.target.value}/${inProject ? mod : 'pulpit'}`)}>{!project && <option value="">Wybierz projekt</option>}{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}
        <div style={{ marginTop: 8 }}>{items.map(link)}</div>
        <div className="cap">Firma</div>
        {top('', 'Wszystkie projekty', FolderKanban)}{top('zespol', 'Zespół i urlopy', Users)}{me.is_admin && top('admin', 'Administracja', ShieldCheck)}
        <div style={{ flex: 1, minHeight: 12 }} />
        <button className="nav" onClick={() => setAcc(true)}><Building2 /><span className="clip">{me.full_name}</span></button>
        <p className="ver">{versionText(VERSION)}</p>
      </nav>
      <main className="main">
        <div className="top">{project && inProject && <span className="small muted clip">{project.name}{project.is_demo ? ', dane fikcyjne' : ''}</span>}<SyncBadge /></div>
        <NewVersion />
        <div className="page"><Suspense fallback={<Empty title="Wczytuję…" />} key={key.split('/').slice(0, 3).join('/')}>{view()}</Suspense></div>
      </main>
      <nav className="bottom" aria-label="Skróty">{project ? bottom.map((i) => <a key={i.path} href={`#/p/${pid}/${i.path}`} className={inProject && mod === i.path ? 'on' : ''}><i.icon />{i.path === 'alerty' ? 'Alerty' : i.label}{i.path === 'alerty' && alerts > 0 && <span className="cnt">{alerts}</span>}{i.path === 'rozmowy' && unread > 0 && <span className="cnt">{unread > 99 ? '99+' : unread}</span>}</a>) : <a href="#/" className="on"><FolderKanban />Projekty</a>}<button onClick={() => setMenu(true)}><Menu />Więcej</button></nav>
      {project && inProject && lvl('sprawy') === 2 && ['pulpit', 'sprawy', 'rysunki', 'alerty'].includes(mod) && !seg[3] && <button className="fab" aria-label="Dodaj sprawę" onClick={() => setAdd(true)}><Plus size={28} /></button>}
      {add && project && <NewIssue projectId={project.id} onClose={() => setAdd(false)} />}
      <ChatNotifier />
      {acc && <Account onClose={() => setAcc(false)} />}
    </div>
  )
}

/** Pasek „jest nowsza wersja”. Odświeża dopiero na kliknięcie, bo odświeżenie kasuje to, co jest tylko w pamięci karty. */
function NewVersion() {
  const v = useNewer(), [later, setLater] = useState('')
  if (!v || later === v.nr) return null
  const go = async () => { if (!unsaved.text || await confirmAsk('Odświeżyć teraz?', unsaved.text, 'Odśwież')) location.reload() }
  return <div className="newver" role="status"><RefreshCw size={17} /><span className="grow">Jest nowsza wersja aplikacji ({v.nr}). Ty masz {VERSION.nr}. Odśwież, gdy skończysz to, co robisz.</span><button className="btn sm" onClick={() => void go()}>Odśwież</button><button className="btn sm ghost" onClick={() => setLater(v.nr)}>Później</button></div>
}
/** Stały znacznik: czy wszystko jest zapisane na serwerze i czy zmiany innych przychodzą na żywo. */
function SyncBadge() {
  const s = useSync(), [open, setOpen] = useState(false)
  const [cls, I, text] = s.failed.length ? ['bad', AlertTriangle, `Nie zapisano: ${s.failed.length}`] as const : s.phase === 'offline' ? ['off', CloudOff, s.pending ? `Brak połączenia, czeka: ${s.pending}` : 'Brak połączenia'] as const : s.phase === 'saving' ? ['', RefreshCw, `Zapisuję${s.pending > 1 ? ` (${s.pending})` : ''}…`] as const : s.phase === 'start' ? ['', RefreshCw, 'Wczytuję…'] as const : ['ok', CheckCircle2, 'Zapisane'] as const
  return <><button className={'sync ' + cls} onClick={() => setOpen(true)} title="Stan synchronizacji"><I className={I === RefreshCw ? 'spin' : ''} />{text}</button>
    {open && <Modal title="Synchronizacja" w={520} onClose={() => setOpen(false)} foot={<button className="btn" onClick={() => void refreshAll()}><RefreshCw />Odśwież teraz</button>}><div className="stack">
      <p>{s.phase === 'offline' ? 'Nie ma połączenia z serwerem. Możesz pracować dalej: zmiany zapisuję na tym urządzeniu i wyślę je same, gdy wróci zasięg.' : s.live ? 'Połączenie na żywo działa. Zmiany innych osób pojawiają się same, bez odświeżania.' : 'Łączę się na żywo z serwerem…'}</p>
      <p className="small muted">Ostatnia wymiana danych: {fmtTime(s.lastSync)}. Czeka na wysłanie: {s.pending}.</p>
      {s.pending > 0 && <div className="note warn">Nie wylogowuj się i nie czyść danych przeglądarki, dopóki zmiany czekają.</div>}
      {s.failed.length > 0 && <div className="note crit stack s"><b>{plural(s.failed.length, 'zmiana nie została przyjęta', 'zmiany nie zostały przyjęte', 'zmian nie zostało przyjętych')} przez serwer</b>{[...new Set(s.failed.map((f) => f.error))].slice(0, 4).map((e) => <span key={e} className="small">{e}</span>)}<div className="row wrap"><button className="btn sm" onClick={() => void retryFailed()}>Spróbuj ponownie</button><button className="btn sm" onClick={async () => { if (await confirmAsk('Odrzucić te zmiany?', 'Wróci stan z serwera.', 'Odrzuć')) void discardFailed() }}>Odrzuć zmiany</button></div></div>}
    </div></Modal>}</>
}
/** Nowe wiadomości, gdy aplikacja jest otwarta: komunikat, liczba w tytule karty i na ikonie aplikacji. */
function ChatNotifier() {
  const me = useMe(), rooms = useRooms(), msgs = useRows('chat_messages'), projects = useRows('projects'), sync = useSync(), seen = useRef<Set<string> | null>(null), total = sumUnread(rooms)
  useEffect(() => { void pushSync() }, [])
  useEffect(() => { document.title = `${total ? `(${total}) ` : ''}TEK-KK Zarządzanie kontraktem`; const n = navigator as Navigator & { setAppBadge?: (n: number) => Promise<void>; clearAppBadge?: () => Promise<void> }; void (total ? n.setAppBadge?.(total) : n.clearAppBadge?.())?.catch(() => {}) }, [total])
  useEffect(() => { // sw.js: po dotknięciu powiadomienia przysyła adres rozmowy, a przed pokazaniem pyta, czy jest na ekranie
    const f = (e: MessageEvent) => { if (typeof e.data?.go === 'string') go(e.data.go); if (e.data?.room) e.ports[0]?.postMessage(!document.hidden && onScreen.room === e.data.room) }
    navigator.serviceWorker?.addEventListener('message', f)
    return () => navigator.serviceWorker?.removeEventListener('message', f)
  }, [])
  useEffect(() => {
    if (!sync.loaded || !sync.lastSync) return
    if (!seen.current) { seen.current = new Set(msgs.map((m) => m.id)); return }
    const fresh = msgs.filter((m) => !seen.current!.has(m.id))
    for (const m of fresh) seen.current.add(m.id)
    const news = fresh.filter((m) => { const r = rooms.find((x) => x.room.id === m.room_id); return r?.joined && !r.muted && m.kind === 'wiadomosc' && !m.deleted_at && (m.is_ai || m.created_by !== me.id) && Date.parse(m.created_at) > r.readTo && onScreen.room !== m.room_id })
    if (news.length > 1) toast(`Nowe wiadomości: ${news.length}`)
    else if (news.length) { const m = news[0], room = rooms.find((x) => x.room.id === m.room_id)!.room, p = projects.length > 1 ? projects.find((x) => x.id === m.project_id)?.code : null; toast(`${authorName(m)}${room.is_general && !p ? '' : ` (${[room.is_general ? null : room.name && roomName(room, me.id), p].filter(Boolean).join(', ') || 'do Ciebie'})`}: ${snippet(m).slice(0, 120)}`) }
  }, [msgs, sync.loaded, sync.lastSync]) // eslint-disable-line react-hooks/exhaustive-deps
  return null
}
const PUSH_TEXT: Record<PushState, string> = {
  brak: 'Ta przeglądarka nie obsługuje powiadomień.', iphone: 'Na iPhonie najpierw dodaj aplikację do ekranu początkowego: Udostępnij, „Do ekranu początkowego” (iOS 16.4 lub nowszy). Potem otwórz ją z ikony i wróć tutaj.',
  blokada: 'Powiadomienia są zablokowane w ustawieniach przeglądarki dla tej strony. Odblokuj je tam i odśwież stronę.', wylaczone: 'Wyłączone. Po włączeniu zobaczysz nowe wiadomości także przy zamkniętej aplikacji.', wlaczone: 'Włączone na tym urządzeniu.',
}
function PushSettings() {
  const [st, setSt] = useState<PushState | null>(null), [busy, setBusy] = useState(false)
  useEffect(() => { void pushState().then(setSt) }, [])
  const run = (f: () => Promise<unknown>) => async () => { setBusy(true); try { const r = await f(); if (typeof r === 'string') toast(r) } catch (e) { toast((e as Error).message, true) } finally { setBusy(false); setSt(await pushState()) } }
  if (!st) return null
  return <div className="card pad stack s"><h3 className="row"><Bell size={17} />Powiadomienia o wiadomościach</h3><p className="small">{PUSH_TEXT[st]}</p>
    {(st === 'wylaczone' || st === 'wlaczone') && <div className="row wrap">{st === 'wylaczone' ? <button className="btn sm" disabled={busy} onClick={() => void run(pushOn)()}>Włącz na tym urządzeniu</button> : <><button className="btn sm" disabled={busy} onClick={() => void run(pushTest)()}>Wyślij próbne</button><button className="btn sm ghost" disabled={busy} onClick={() => void run(pushOff)()}>Wyłącz</button></>}</div>}</div>
}
function Account({ onClose }: { onClose: () => void }) {
  const me = useMe(), s = useSync(), [pw, setPw] = useState(false)
  const out = async () => { if (s.pending && !(await confirmAsk('Wylogować mimo niewysłanych zmian?', `Czeka ${s.pending}. Po wylogowaniu przepadną.`, 'Wyloguj'))) return; await pushOff(); await supabase.auth.signOut({ scope: 'local' }); go('') }
  return <Modal title={me.full_name} w={440} onClose={onClose} foot={<button className="btn" onClick={() => void out()}><LogOut />Wyloguj</button>}><div className="stack"><span className="muted">{me.email}{me.is_admin ? ', administrator' : ''}</span><PushSettings />{pw ? <PasswordForm onDone={() => { setPw(false); onClose() }} /> : <button className="btn" onClick={() => setPw(true)}><KeyRound />Zmień hasło</button>}<p className="small muted">Wylogowanie usuwa kopię danych z tego urządzenia. Na telefonie dodasz aplikację do ekranu głównego z menu przeglądarki.</p></div></Modal>
}
