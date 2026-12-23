import { AlertTriangle, ClipboardList, Flame, HardHat, MapPin, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { diffDays, fmt, fmtAgo, today } from '../lib/dates'
import { DEFAULT_PERMS, MODULES, PROJECT_STATUS, ROLES } from '../lib/labels'
import { cfgOf } from '../lib/scope'
import { isOpenAlert, personName, useAlerts, useLevel, useMe, useProject } from '../lib/session'
import { insert, remove, update, useRow, useRows, useSync } from '../lib/store'
import type { ModuleKey, Project } from '../lib/types'
import { Ava, Badge, confirmAsk, DateIn, Empty, F, FormModal, forms, go, Modal, Num, plural, Sel, Tabs, toast, Txt, Area, useForm, type Tone } from '../ui/ui'
import { PermEditor } from './admin'
import { AlertItem } from './alerts'
import { isLate, IssueRow } from './issues'

const PTONE: Record<Project['status'], Tone> = { przygotowanie: 'org', w_realizacji: 'ok', zakonczony: '' }

// ---------- lista projektów ----------
export function ProjectsPage() {
  const me = useMe(), list = useRows('projects').sort((a, b) => Number(a.status === 'zakonczony') - Number(b.status === 'zakonczony') || a.name.localeCompare(b.name, 'pl')), sync = useSync()
  const [add, setAdd] = useState(false), [demo, setDemo] = useState('')
  const mine = useRows('issues', (i) => i.assignee_id === me.id && i.status !== 'zamknieta').sort((a, b) => (a.due_date ?? '9').localeCompare(b.due_date ?? '9'))
  const makeDemo = async () => { setDemo('Przygotowuję…'); try { const { createDemo } = await import('../lib/demo'); const id = await createDemo(me, setDemo); go(`p/${id}/pulpit`) } catch (e) { toast((e as Error).message, true) } finally { setDemo('') } }
  const demoBtn = me.is_admin && !list.some((p) => p.is_demo) && <button className="btn" disabled={!!demo} onClick={() => void makeDemo()}>{demo ? <><RefreshCw className="spin" />{demo}</> : 'Utwórz projekt przykładowy'}</button>
  return <>
    <div className="head"><h1>Projekty</h1>{list.length > 0 && demoBtn}{me.is_admin && <button className="btn pri" onClick={() => setAdd(true)}><Plus />Nowy projekt</button>}</div>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(min(100%,340px),1fr))', gap: 14 }}>{list.map((p) => <ProjectCard key={p.id} p={p} />)}</div>
    {!list.length && <div className="card">{sync.loaded ? <Empty title={me.is_admin ? 'Zacznij od pierwszego projektu' : 'Nie masz jeszcze dostępu do żadnego projektu'} action={<div className="row wrap" style={{ justifyContent: 'center' }}>{me.is_admin && <button className="btn pri" onClick={() => setAdd(true)}><Plus />Nowy projekt</button>}{demoBtn}</div>}>{me.is_admin ? 'Możesz też obejrzeć aplikację na projekcie przykładowym z fikcyjnymi danymi. Usuniesz go jednym przyciskiem.' : 'Poproś administratora o przydzielenie do projektu.'}</Empty> : <Empty title="Wczytuję dane…" />}</div>}
    {mine.length > 0 && <div className="card" style={{ marginTop: 18 }}><div className="ch"><h2>Moje sprawy we wszystkich projektach ({mine.length})</h2></div>{mine.slice(0, 8).map((i) => <IssueRow key={i.id} i={i} onClick={() => go(`p/${i.project_id}/sprawy/${i.id}`)} />)}</div>}
    {add && <ProjectForm onClose={() => setAdd(false)} />}
  </>
}
function ProjectCard({ p }: { p: Project }) {
  const alerts = useAlerts(p.id).filter(isOpenAlert), issues = useRows('issues', (i) => i.project_id === p.id && i.status !== 'zamknieta' && i.kind !== 'ryzyko', [p.id]), crit = alerts.filter((a) => a.severity === 4).length
  return <a className="card pad stack s" style={{ textDecoration: 'none', color: 'inherit' }} href={`#/p/${p.id}/pulpit`}><div className="row"><span className="small muted grow">{p.code}</span>{p.is_demo && <Badge tone="info">Dane fikcyjne</Badge>}<Badge tone={PTONE[p.status]}>{PROJECT_STATUS[p.status]}</Badge></div><b style={{ fontSize: 18 }}>{p.name}</b><span className="small muted">{[p.address, p.client_name].filter(Boolean).join(', ')}</span>
    <div className="row wrap" style={{ marginTop: 6 }}>{crit > 0 && <Badge tone="crit" icon={Flame}>{plural(crit, 'krytyczny', 'krytyczne', 'krytycznych')}</Badge>}{alerts.length > crit && <Badge tone="warn" icon={AlertTriangle}>{plural(alerts.length - crit, 'alert', 'alerty', 'alertów')}</Badge>}<Badge icon={ClipboardList}>{plural(issues.length, 'sprawa', 'sprawy', 'spraw')}</Badge>{p.finish_date && p.status === 'w_realizacji' && <span className="small muted num" style={{ marginLeft: 'auto' }}>do końca {Math.max(0, diffDays(p.finish_date, today()))} dni</span>}</div></a>
}
export function ProjectForm({ p, onClose }: { p?: Project; onClose: () => void }) {
  const [v, set] = useForm({ code: p?.code ?? '', name: p?.name ?? '', address: p?.address ?? null as string | null, client_name: p?.client_name ?? null as string | null, status: p?.status ?? 'w_realizacji' as Project['status'], start_date: p?.start_date ?? null as string | null, finish_date: p?.finish_date ?? null as string | null, description: p?.description ?? null as string | null })
  const save = () => { if (!v.name.trim() || !v.code.trim()) throw new Error('Wpisz nazwę i skrót projektu'); if (p) { update('projects', p.id, v); onClose() } else { const id = insert('projects', { ...v, is_demo: false, settings: cfgOf(undefined) }); onClose(); go(`p/${id}/pulpit`) } toast('Zapisano') }
  return <FormModal title={p ? 'Dane projektu' : 'Nowy projekt'} onClose={onClose} onSave={save}><div className="fg keep"><F l="Nazwa" w2><Txt autoFocus v={v.name} set={(name) => set({ name })} /></F><F l="Skrót" hint="np. HALA-A"><Txt v={v.code} set={(code) => set({ code })} maxLength={20} /></F><F l="Status"><Sel v={v.status} set={(status) => set({ status })} opts={PROJECT_STATUS} /></F><F l="Adres" w2><Txt v={v.address} set={(x) => set({ address: x || null })} /></F><F l="Inwestor" w2><Txt v={v.client_name} set={(x) => set({ client_name: x || null })} /></F><F l="Początek"><DateIn v={v.start_date} set={(x) => set({ start_date: x })} /></F><F l="Koniec"><DateIn v={v.finish_date} set={(x) => set({ finish_date: x })} /></F><F l="Opis" w2><Area v={v.description} set={(x) => set({ description: x || null })} /></F></div></FormModal>
}

// ---------- pulpit ----------
const ACT_PATH: Record<ModuleKey, string> = { rysunki: 'rysunki', sprawy: 'sprawy', dokumenty: 'dokumenty', harmonogram: 'harmonogram', umowy: 'umowy', faktury: 'faktury', ustalenia: 'ustalenia', ryzyka: 'alerty', rozmowy: 'rozmowy' }
export function Dashboard({ projectId }: { projectId: string }) {
  const p = useProject(projectId)!, me = useMe(), lvl = useLevel(projectId), all = useAlerts(projectId), alerts = all.filter(isOpenAlert)
  const issues = useRows('issues', (i) => i.project_id === projectId && i.status !== 'zamknieta' && i.kind !== 'ryzyko', [projectId]), mine = issues.filter((i) => i.assignee_id === me.id)
  const tasks = useRows('schedule_tasks', (t) => t.project_id === projectId && !t.is_summary, [projectId]), revs = useRows('drawing_revisions', (r) => r.project_id === projectId, [projectId]), drawings = useRows('drawings', (d) => d.project_id === projectId, [projectId])
  const act = useRows('activity', (a) => a.project_id === projectId, [projectId]).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 12), t = today()
  const days = (x: { start_date: string | null; finish_date: string | null }) => (x.start_date && x.finish_date ? diffDays(x.finish_date, x.start_date) + 1 : 0)
  const total = tasks.reduce((s, x) => s + days(x), 0), done = total ? Math.round(tasks.reduce((s, x) => s + days(x) * x.progress, 0) / total) : 0
  const plan = total ? Math.round(tasks.reduce((s, x) => { const d = days(x); return s + (d ? Math.min(d, Math.max(0, diffDays(t, (x.baseline_start ?? x.start_date)!) + 1)) : 0) }, 0) / total * 100) : 0
  const now = tasks.filter((x) => x.progress < 100 && x.start_date && x.start_date <= t).sort((a, b) => (a.finish_date ?? '').localeCompare(b.finish_date ?? '')).slice(0, 6), next = tasks.filter((x) => x.start_date && x.start_date > t).sort((a, b) => a.start_date!.localeCompare(b.start_date!)).slice(0, 4)
  const fresh = revs.filter((r) => Date.now() - new Date(r.created_at).getTime() < 14 * 864e5).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 5)
  return <>
    <div className="head"><h1>{p.name}</h1>{p.is_demo && me.is_admin && <button className="btn del" onClick={async () => { if (await confirmAsk('Usunąć projekt przykładowy?', 'Znikną wszystkie fikcyjne dane. Twoje projekty zostaną bez zmian.')) { const { removeDemo } = await import('../lib/demo'); go(''); await removeDemo(projectId); toast('Usunięto projekt przykładowy') } }}><Trash2 />Usuń przykład</button>}</div>
    <div className="tiles">
      {lvl('ryzyka') > 0 && <a className="card tile" href={`#/p/${projectId}/alerty`}><b className={alerts.some((a) => a.severity === 4) ? 'danger' : ''}>{alerts.filter((a) => a.severity >= 3).length}</b>{forms(alerts.filter((a) => a.severity >= 3).length, 'pilny alert', 'pilne alerty', 'pilnych alertów')}</a>}
      {lvl('sprawy') > 0 && <a className="card tile" href={`#/p/${projectId}/sprawy?termin=po`}><b className={issues.some(isLate) ? 'danger' : ''}>{issues.filter(isLate).length}</b>{forms(issues.filter(isLate).length, 'sprawa po terminie', 'sprawy po terminie', 'spraw po terminie')}</a>}
      {lvl('sprawy') > 0 && <a className="card tile" href={`#/p/${projectId}/sprawy`}><b>{issues.length}</b>{forms(issues.length, 'otwarta sprawa', 'otwarte sprawy', 'otwartych spraw')}</a>}
      {lvl('harmonogram') > 0 && total > 0 && <a className="card tile" href={`#/p/${projectId}/harmonogram`}><b>{done}%</b>wykonania, plan {plan}%</a>}
      {p.finish_date && <div className="card tile"><b>{Math.max(0, diffDays(p.finish_date, t))}</b>dni do końca ({fmt(p.finish_date)})</div>}
    </div>
    <div className="grid2">
      <div className="stack l">
        {lvl('ryzyka') > 0 && <div className="card"><div className="ch"><h2>Najpilniejsze</h2><a className="small" href={`#/p/${projectId}/alerty`}>Wszystkie ({alerts.length})</a></div>{alerts.slice(0, 7).map((a) => <AlertItem key={a.key} projectId={projectId} a={a}>{a.due && <span className={'small num nowrap ' + (a.due < t ? 'danger strong' : 'muted')}>{fmt(a.due)}</span>}</AlertItem>)}{!alerts.length && <Empty title="Brak pilnych spraw">Alerty liczą się same z harmonogramu, umów, faktur i spraw.</Empty>}</div>}
        <div className="card"><div className="ch"><h2>Moje sprawy ({mine.length})</h2></div>{mine.sort((a, b) => (a.due_date ?? '9').localeCompare(b.due_date ?? '9')).slice(0, 6).map((i) => <IssueRow key={i.id} i={i} onClick={() => go(`p/${projectId}/sprawy/${i.id}`)} />)}{!mine.length && <Empty title="Nie masz przypisanych spraw" />}</div>
      </div>
      <div className="stack l">
        {lvl('harmonogram') > 0 && tasks.length > 0 && <div className="card"><div className="ch"><h2>Na budowie teraz i wkrótce</h2></div>{[...now, ...next].map((x) => <div className="li" key={x.id} style={{ minHeight: 48 }}><HardHat size={17} className="muted" style={{ flex: 'none' }} /><span className="grow"><span className="t">{x.name}</span><span className="s num">{fmt(x.start_date)} – {fmt(x.finish_date)}</span></span>{x.start_date! > t ? <Badge>za {diffDays(x.start_date!, t)} dni</Badge> : <Badge tone={x.finish_date! < t ? 'crit' : 'info'}>{x.progress}%</Badge>}</div>)}</div>}
        {lvl('rysunki') > 0 && fresh.length > 0 && <div className="card"><div className="ch"><h2>Nowe rysunki i rewizje</h2></div>{fresh.map((r) => { const d = drawings.find((x) => x.id === r.drawing_id); return d && <a className="li" key={r.id} style={{ minHeight: 48 }} href={`#/p/${projectId}/rysunki/${d.id}`}><MapPin size={17} className="muted" style={{ flex: 'none' }} /><span className="grow"><span className="t">{d.number} {d.title}</span><span className="s">{r.note ?? fmtAgo(r.created_at)}</span></span><Badge>rew. {r.rev}</Badge></a> })}</div>}
        <div className="card"><div className="ch"><h2>Ostatnie zmiany</h2></div>{act.map((a) => <a key={a.id} className="li" style={{ minHeight: 44, padding: '8px 18px' }} href={`#/p/${projectId}/${ACT_PATH[a.module]}${a.ref_id && a.action !== 'usunięto' && a.module !== 'rysunki' ? '/' + a.ref_id : ''}`}><Ava name={a.user_id ? personName(a.user_id) : 'AI'} /><span className="grow small"><b>{a.user_id ? personName(a.user_id) : 'Claude'}</b>, {MODULES[a.module].toLowerCase()}: {a.action} <span className="muted">{a.label}</span></span><span className="tiny muted nowrap">{fmtAgo(a.at)}</span></a>)}{!act.length && <Empty title="Jeszcze nic się nie działo" />}</div>
      </div>
    </div>
  </>
}

// ---------- ustawienia projektu ----------
export function ProjectSettings({ projectId }: { projectId: string }) {
  const p = useProject(projectId)!, people = useRows('profiles'), members = useRows('project_members', (m) => m.project_id === projectId, [projectId]), [tab, setTab] = useState<'dane' | 'ludzie'>('ludzie'), [form, setForm] = useState(false), [open, setOpen] = useState<string | null>(null)
  const c = cfgOf(p), [v, set] = useForm(c), member = useRow('project_members', open)
  const rest = people.filter((u) => u.active && !u.is_admin && !members.some((m) => m.user_id === u.id))
  useEffect(() => { set(cfgOf(p)) }, [p.settings]) // eslint-disable-line react-hooks/exhaustive-deps
  const n = (k: keyof typeof v, l: string, h: string) => <F l={l} hint={h}><Num dec={0} v={v[k]} set={(x) => set({ [k]: Math.max(0, x ?? 0) })} /></F>
  return <><div className="head"><h1>Ustawienia projektu</h1></div><Tabs v={tab} set={setTab} items={[['ludzie', 'Ludzie i uprawnienia'], ['dane', 'Dane i terminy']]} />
    {tab === 'ludzie' ? <div className="stack">
      <div className="card">{members.map((m) => { const u = people.find((x) => x.id === m.user_id); return u && <button key={m.id} className="li" onClick={() => setOpen(m.id)}><Ava name={u.full_name} /><span className="grow"><span className="t">{u.full_name}</span><span className="s">{ROLES[m.role]}</span></span><span className="small muted">{Object.values(m.perms).filter((x) => x === 2).length} z edycją, {Object.values(m.perms).filter((x) => x === 1).length} podgląd</span></button> })}{!members.length && <Empty title="Na razie widzisz ten projekt tylko Ty" />}</div>
      <div className="row wrap">{rest.length > 0 && <span style={{ minWidth: 260 }}><Sel aria-label="Dodaj osobę" v="" set={(u) => u && setOpen(insert('project_members', { project_id: projectId, user_id: u, role: 'inzynier', perms: DEFAULT_PERMS.inzynier }))} opts={rest.map((u) => [u.id, u.full_name] as const)} empty="Dodaj osobę do projektu…" /></span>}<button className="btn" onClick={() => go('admin/uzytkownicy')}><Plus />Załóż nowe konto</button></div>
    </div> : <div className="stack l" style={{ maxWidth: 720 }}>
      <div className="card pad stack"><div className="row"><h2 className="grow">{p.name}</h2><button className="btn" onClick={() => setForm(true)}>Zmień dane</button></div><span className="muted">{[p.code, p.address, p.client_name, PROJECT_STATUS[p.status]].filter(Boolean).join(', ')}</span></div>
      <div className="card pad stack"><h2>Ile czasu potrzeba przed startem robót</h2><p className="small muted">Od tych liczb zależy, kiedy aplikacja przypomni o zapytaniu ofertowym. To wartości przykładowe na start, dopasuj je do swojego rynku. Dla pojedynczej pozycji, na przykład suwnicy, możesz wpisać własne.</p><div className="fg">{n('prep_days', 'Liczenie zakresu', 'dni')}{n('tender_days', 'Oferty i negocjacje', 'dni')}{n('delivery_days', 'Dostawa i mobilizacja', 'dni')}{n('remind_days', 'Przypomnij wcześniej o', 'dni')}</div><button className="btn pri" style={{ alignSelf: 'flex-start' }} onClick={() => { update('projects', projectId, { settings: v }); toast('Zapisano, terminy przeliczone') }}>Zapisz</button></div></div>}
    {form && <ProjectForm p={p} onClose={() => setForm(false)} />}
    {member && <Modal drawer title={people.find((u) => u.id === member.user_id)?.full_name} onClose={() => setOpen(null)}><PermEditor m={member} onRemove={async () => { if (await confirmAsk('Zabrać dostęp do projektu?', undefined, 'Zabierz')) { remove('project_members', member.id); setOpen(null) } }} /><p className="small muted" style={{ marginTop: 12 }}>Zmiany działają od razu. Brak oznacza, że serwer w ogóle nie wyśle tej osobie danych z modułu. Dostęp do pojedynczych dokumentów ustawiasz przy dokumencie.</p></Modal>}
  </>
}
