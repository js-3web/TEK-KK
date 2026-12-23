import { AlertTriangle, CalendarDays, Clock, Download, FileInput, Link2, Plus, Sparkles, Trash2, Wand2 } from 'lucide-react'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { exportCsv } from '../lib/csv'
import { addDays, diffDays, fmt, money, MONTHS, qtyText, today } from '../lib/dates'
import { ext } from '../lib/files'
import { parseMsProject, toDate, toNumber, toText, type Cell, type FieldDef, type ImportedTask } from '../lib/importers'
import { BRANCHES, SCOPE_STATUS } from '../lib/labels'
import { cfgOf, isSigned, nextStep, scopeDates, suggestTask, type NextStep, type ScopeDates } from '../lib/scope'
import { personName, useLevel, useMe, usePeople, useProject } from '../lib/session'
import { insert, remove, removeMany, saveMany, update, useRow, useRows } from '../lib/store'
import { parsePredecessors } from '../lib/progress'
import type { ScopeItem, ScopeStatus, Task } from '../lib/types'
import { ImportWizard } from '../ui/importwizard'
import { Area, Badge, BranchList, Chk, confirmAsk, DateIn, Empty, F, FormModal, go, hits, Modal, Num, plural, Sel, Tabs, toast, Txt, useForm, useRoute, useStored, WEIGHT_TONE } from '../ui/ui'
import { Predecessors, ProgressView, useProgress } from './progress'

type Row = { s: ScopeItem; task?: Task; d: ScopeDates | null; n: NextStep | null }
const daysText = (n: number) => (n < 0 ? `${-n} dni po terminie` : n === 0 ? 'dziś' : `za ${n} dni`)
export const StepBadge = ({ n }: { n: NextStep | null }) => (n ? <Badge tone={WEIGHT_TONE[n.severity]} icon={n.severity >= 3 ? AlertTriangle : Clock}>{n.label}: {daysText(n.daysLeft)}</Badge> : null)

export function SchedulePage({ projectId }: { projectId: string }) {
  const { seg } = useRoute(), project = useProject(projectId), lvl = useLevel(projectId)
  const [tab, setTab] = useStored<'zakres' | 'wykres' | 'postep'>('harmonogram-widok', 'zakres')
  const tasks = useRows('schedule_tasks', (t) => t.project_id === projectId, [projectId]).sort((a, b) => a.sort - b.sort)
  const items = useRows('scope_items', (s) => s.project_id === projectId, [projectId]).sort((a, b) => a.sort - b.sort || (a.lp ?? '').localeCompare(b.lp ?? '', 'pl', { numeric: true }))
  const cfg = cfgOf(project), edit = lvl('harmonogram') === 2
  const rows: Row[] = items.map((s) => { const task = tasks.find((t) => t.id === s.task_id), d = scopeDates(s, task, cfg); return { s, task, d, n: nextStep(s, d, cfg) } })
  const [dlg, setDlg] = useState<'' | 'harmonogram' | 'zakres' | 'zadanie' | 'powiaz'>('')
  const openItem = seg[3] && items.find((s) => s.id === seg[3])
  return (
    <>
      <div className="head"><h1>Harmonogram i zakres</h1>
        {edit && <><button className="btn" onClick={() => setDlg('harmonogram')}><CalendarDays />Wczytaj harmonogram</button><button className="btn" onClick={() => setDlg('zakres')}><FileInput />Wczytaj tabelę zakresu</button></>}
      </div>
      <Tabs v={tab} set={setTab} items={[['zakres', `Zakres i zapytania (${items.length})`], ['wykres', `Harmonogram (${tasks.length})`], ['postep', 'Zaawansowanie']]} />
      {tab === 'zakres' ? <ScopeTable projectId={projectId} rows={rows} tasks={tasks} edit={edit} onImport={() => setDlg('zakres')} onLink={() => setDlg('powiaz')} /> : tab === 'postep' ? <ProgressView projectId={projectId} edit={edit} onImport={() => setDlg('harmonogram')} onScope={() => setTab('zakres')} /> : <Gantt projectId={projectId} tasks={tasks} rows={rows} edit={edit} onImport={() => setDlg('harmonogram')} onAdd={() => setDlg('zadanie')} />}
      {dlg === 'harmonogram' && <ImportSchedule projectId={projectId} tasks={tasks} onClose={() => setDlg('')} />}
      {dlg === 'zakres' && <ImportScope projectId={projectId} items={items} tasks={tasks} onClose={() => setDlg('')} onDone={(n) => { setTab('zakres'); if (n) setDlg('powiaz') }} />}
      {dlg === 'zadanie' && <TaskForm projectId={projectId} tasks={tasks} sort={tasks.length ? tasks[tasks.length - 1].sort + 1 : 0} onClose={() => setDlg('')} />}
      {dlg === 'powiaz' && <LinkItems rows={rows} tasks={tasks} onClose={() => setDlg('')} />}
      {openItem && <ScopeDrawer key={openItem.id} projectId={projectId} item={openItem} tasks={tasks} edit={edit} onClose={() => go(`p/${projectId}/harmonogram`)} />}
    </>
  )
}

// ---------- tabela zakresu ----------
function ScopeTable({ projectId, rows, tasks, edit, onImport, onLink }: { projectId: string; rows: Row[]; tasks: Task[]; edit: boolean; onImport: () => void; onLink: () => void }) {
  const lvl = useLevel(projectId), money2 = lvl('umowy') > 0, me = useMe()
  const costs = useRows('scope_costs', (c) => c.project_id === projectId, [projectId])
  const contracts = useRows('contracts', (c) => c.project_id === projectId, [projectId])
  const [text, setText] = useState(''), [branch, setBranch] = useState(''), [st, setSt] = useState(''), [only, setOnly] = useStored<'pilne' | 'wszystko'>('zakres-tryb', 'wszystko')
  const cost = new Map(costs.map((c) => [c.id, c.budget_net]))
  const list = rows.filter(({ s, n }) => (!branch || s.branch === branch) && (!st || s.status === st) && (only === 'wszystko' || (n && n.severity >= 2) || (!n && s.status !== 'umowa' && s.status !== 'wlasne')) && (!text || hits(text, s.name, s.lp, s.branch, s.description)))
    .sort((a, b) => (only === 'pilne' ? (a.n?.deadline ?? '9').localeCompare(b.n?.deadline ?? '9') : 0))
  const unlinked = rows.filter((r) => !r.d && r.s.status !== 'wlasne'), unconfirmed = rows.filter((r) => !r.s.confirmed)
  const urgent = rows.filter((r) => r.n && r.n.severity >= 3).length, soon = rows.filter((r) => r.n?.severity === 2).length
  const total = list.reduce((s, r) => s + Number(cost.get(r.s.id) ?? 0), 0)
  const setStatus = (r: Row, status: ScopeStatus) => { update('scope_items', r.s.id, { status }); if (status === 'umowa' && !r.s.contract_id && money2) toast('Pamiętaj o wpisaniu umowy do ewidencji i powiązaniu jej z tą pozycją') }
  const csv = () => exportCsv(`zakres_${today()}.csv`, ['Lp', 'Branża', 'Zakres', 'Jednostka', 'Ilość', 'Zadanie', 'Start robót', 'Policzyć do', 'Zapytanie do', 'Umowa do', 'Status', 'Osoba', ...(money2 ? ['Budżet netto', 'Umowa'] : [])],
    list.map(({ s, task, d }) => [s.lp, s.branch, s.name, s.unit, s.qty, task?.name, d?.start, d?.prepBy, d?.rfqBy, d?.contractBy, SCOPE_STATUS[s.status], s.owner_id ? personName(s.owner_id) : '', ...(money2 ? [cost.get(s.id) ?? null, contracts.find((c) => c.id === s.contract_id)?.number] : [])]))
  const addOne = () => go(`p/${projectId}/harmonogram/${insert('scope_items', { project_id: projectId, name: 'Nowa pozycja', branch: branch || 'Inne', sort: rows.length ? Math.max(...rows.map((r) => r.s.sort)) + 1 : 0 })}`)
  if (!rows.length) return <div className="card"><Empty title="Nie ma jeszcze tabeli zakresu" action={edit && <div className="row wrap" style={{ justifyContent: 'center' }}><button className="btn pri" onClick={onImport}><FileInput />Wczytaj z Excela</button><button className="btn" onClick={addOne}><Plus />Dodaj ręcznie</button>{me.is_admin && <button className="btn" onClick={() => go(`p/${projectId}/ai?nowe=zakres`)}><Sparkles />Zleć opracowanie Claude</button>}</div>}>Tutaj trafia pełna lista robót i dostaw. Dla każdej pozycji policzę wstecz, kiedy trzeba policzyć zakres, wysłać zapytanie i podpisać umowę.</Empty></div>
  return (
    <>
      <div className="stack" style={{ marginBottom: 12 }}>
        {(urgent > 0 || soon > 0) && <div className={'note ' + (urgent ? 'crit' : 'warn')}>{urgent > 0 && <b>{plural(urgent, 'pozycja', 'pozycje', 'pozycji')} po terminie działania. </b>}{soon > 0 && `${plural(soon, 'pozycja', 'pozycje', 'pozycji')} do zrobienia w najbliższych dniach.`}</div>}
        {edit && unlinked.length > 0 && <div className="note warn row wrap"><span className="grow">{plural(unlinked.length, 'pozycja nie ma', 'pozycje nie mają', 'pozycji nie ma')} terminu. Bez powiązania z harmonogramem nie przypomnę o zapytaniu.</span><button className="btn sm" onClick={onLink}><Wand2 />Podpowiedz powiązania</button></div>}
        {edit && unconfirmed.length > 0 && <div className="note row wrap"><span className="grow">{plural(unconfirmed.length, 'pozycję dodał', 'pozycje dodał', 'pozycji dodał')} Claude. Sprawdź je przed użyciem.</span><button className="btn sm" onClick={() => saveMany('scope_items', unconfirmed.map((r) => ({ ...r.s, confirmed: true })))}>Potwierdź wszystkie</button></div>}
      </div>
      <div className="filters">
        <input type="search" placeholder="Szukaj w zakresie" aria-label="Szukaj" value={text} onChange={(e) => setText(e.target.value)} />
        <select aria-label="Branża" value={branch} onChange={(e) => setBranch(e.target.value)}><option value="">Wszystkie branże</option>{[...new Set(rows.map((r) => r.s.branch).filter(Boolean))].sort().map((b) => <option key={b}>{b}</option>)}</select>
        <select aria-label="Status" value={st} onChange={(e) => setSt(e.target.value)}><option value="">Każdy status</option>{Object.entries(SCOPE_STATUS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <Chk v={only === 'pilne'} set={(b) => setOnly(b ? 'pilne' : 'wszystko')}>Tylko wymagające działania</Chk>
        <span className="grow" />
        <button className="btn ghost ico" aria-label="Pobierz do Excela" title="Pobierz do Excela" onClick={csv}><Download /></button>
        {edit && <button className="btn" onClick={addOne}><Plus />Pozycja</button>}
      </div>
      <div className="card tw"><table className="cards">
        <thead><tr><th>Lp</th><th>Zakres</th><th className="right">Ilość</th><th>Start robót</th><th>Zapytanie do</th><th>Umowa do</th><th>Następny krok</th><th>Status</th>{money2 && <th className="right">Budżet netto</th>}</tr></thead>
        <tbody>{list.map((r) => { const { s, d, task } = r, c = contracts.find((x) => x.id === s.contract_id)
          return <tr key={s.id} className="click" onClick={(e) => { if (!(e.target as HTMLElement).closest('select')) go(`p/${projectId}/harmonogram/${s.id}`) }}>
            <td className="num muted hide-s">{s.lp}</td>
            <td className="wide"><button className="btn link">{s.name}</button><div className="sub">{s.branch}{task ? `, ${task.name}` : ''}{!s.confirmed && ' '}{!s.confirmed && <Badge icon={Sparkles}>od Claude</Badge>}</div></td>
            <td className="right num nowrap" data-l="Ilość">{s.qty !== null ? `${qtyText(s.qty)} ${s.unit ?? ''}` : ''}</td>
            <td className="num nowrap" data-l="Start robót">{d ? fmt(d.start) : <span className="danger">brak</span>}</td>
            <td className="num nowrap" data-l="Zapytanie do">{d && fmt(d.rfqBy)}</td><td className="num nowrap" data-l="Umowa do">{d && fmt(d.contractBy)}</td>
            <td><StepBadge n={r.n} />{s.status === 'umowa' && (c ? <Badge tone={isSigned(c) ? 'ok' : 'warn'}>{isSigned(c) ? 'Umowa podpisana' : 'Umowa niepodpisana'}</Badge> : money2 && <Badge tone="warn" icon={AlertTriangle}>Brak w ewidencji umów</Badge>)}</td>
            <td>{edit ? <Sel aria-label={`Status: ${s.name}`} v={s.status} set={(x) => setStatus(r, x)} opts={SCOPE_STATUS} style={{ minWidth: 172 }} /> : SCOPE_STATUS[s.status]}</td>
            {money2 && <td className="right num nowrap" data-l="Budżet">{cost.get(s.id) ? money(cost.get(s.id)) : ''}</td>}
          </tr> })}</tbody>
        {money2 && total > 0 && <tfoot><tr><td colSpan={8} className="right muted">Razem na liście</td><td className="right num strong nowrap">{money(total)}</td></tr></tfoot>}
      </table>{!list.length && <Empty title="Nic nie pasuje do filtrów" />}</div>
      {!tasks.length && <p className="small muted" style={{ marginTop: 10 }}>Harmonogram nie jest jeszcze wczytany, więc terminy biorą się tylko z dat wpisanych ręcznie.</p>}
    </>
  )
}

function ScopeDrawer({ projectId, item: s, tasks, edit, onClose }: { projectId: string; item: ScopeItem; tasks: Task[]; edit: boolean; onClose: () => void }) {
  const lvl = useLevel(projectId), project = useProject(projectId), people = usePeople(projectId)
  const seeMoney = lvl('umowy') > 0, editMoney = lvl('umowy') === 2 && edit
  const cost = useRow('scope_costs', s.id)
  const contracts = useRows('contracts', (c) => c.project_id === projectId && c.direction === 'koszt', [projectId])
  const companies = useRows('companies')
  const [v, set] = useForm({ ...s }), [budget, setBudget] = useState(cost?.budget_net ?? null)
  const cfg = cfgOf(project), task = tasks.find((t) => t.id === v.task_id), d = scopeDates(v, task, cfg), n = nextStep(v, d, cfg)
  const save = () => {
    if (!v.name.trim()) return toast('Wpisz nazwę pozycji', true)
    const { id, created_at: _c, updated_at: _u, ...rest } = v as ScopeItem & { created_at?: string; updated_at?: string }
    void _c; void _u
    update('scope_items', id, { ...rest, confirmed: true })
    if (editMoney && budget !== (cost?.budget_net ?? null)) { if (cost) update('scope_costs', s.id, { budget_net: budget }); else insert('scope_costs', { id: s.id, project_id: projectId, budget_net: budget }) }
    toast('Zapisano'); onClose()
  }
  const del = async () => { if (await confirmAsk('Usunąć pozycję zakresu?', s.name)) { onClose(); remove('scope_items', s.id) } }
  const lead = (k: 'prep_days' | 'tender_days' | 'delivery_days', l: string) => <F l={l}><Num dec={0} disabled={!edit} v={v[k]} set={(x) => set({ [k]: x })} placeholder={`${cfg[k]} (domyślnie)`} /></F>
  return (
    <Modal drawer title={s.lp ? `Pozycja ${s.lp}` : 'Pozycja zakresu'} onClose={onClose} foot={edit && <><button className="btn ghost del" onClick={() => void del()}><Trash2 />Usuń</button><span className="grow" /><button className="btn pri" onClick={save}>Zapisz</button></>}>
      <div className="stack l">
        <div className="fg keep">
          <F l="Zakres" w2><Area disabled={!edit} v={v.name} set={(name) => set({ name })} style={{ minHeight: 52 }} /></F>
          <F l="Opis i wymagania" w2><Area disabled={!edit} v={v.description} set={(x) => set({ description: x || null })} /></F>
          <F l="Lp"><Txt disabled={!edit} v={v.lp} set={(x) => set({ lp: x || null })} /></F><F l="Branża"><Txt disabled={!edit} v={v.branch} set={(branch) => set({ branch })} list="branze3" /></F>
          <F l="Ilość"><Num dec={3} disabled={!edit} v={v.qty} set={(qty) => set({ qty })} /></F><F l="Jednostka"><Txt disabled={!edit} v={v.unit} set={(x) => set({ unit: x || null })} /></F>
          <F l="Status"><Sel disabled={!edit} v={v.status} set={(status) => set({ status })} opts={SCOPE_STATUS} /></F><F l="Kto prowadzi"><Sel disabled={!edit} v={v.owner_id} set={(x) => set({ owner_id: x || null })} opts={people.map((p) => [p.id, p.full_name] as const)} empty="Nieprzypisane" /></F>
          {seeMoney && <><F l="Budżet netto"><Num disabled={!editMoney} v={budget} set={setBudget} /></F><F l="Umowa z ewidencji"><Sel disabled={!edit} v={v.contract_id} set={(x) => set({ contract_id: x || null })} opts={contracts.map((c) => [c.id, `${c.number || 'bez numeru'}, ${companies.find((q) => q.id === c.company_id)?.name ?? c.subject}`] as const)} empty="Brak" /></F></>}
          <BranchList id="branze3" items={BRANCHES} />
        </div>
        <div className="stack">
          <h3>Terminy</h3>
          <div className="fg keep">
            <F l="Zadanie w harmonogramie" w2><Sel disabled={!edit} v={v.task_id} set={(x) => set({ task_id: x || null })} opts={tasks.map((t) => [t.id, `${'\u00a0\u00a0'.repeat(Math.max(0, t.outline_level - 1))}${t.name}, ${fmt(t.start_date)}`] as const)} empty="Niepowiązane" /></F>
            <F l="Własna data startu" hint="zamiast harmonogramu"><DateIn disabled={!edit} v={v.start_override} set={(x) => set({ start_override: x })} /></F>
            {lead('prep_days', 'Liczenie zakresu, dni')}{lead('tender_days', 'Oferty i negocjacje, dni')}{lead('delivery_days', 'Dostawa, mobilizacja, dni')}
          </div>
          {d ? <div className="card pad stack s num">
            <div className="row"><span className="grow">Zacznij liczyć zakres</span><b>{fmt(d.prepBy)}</b></div><div className="row"><span className="grow">Wyślij zapytanie ofertowe</span><b>{fmt(d.rfqBy)}</b></div><div className="row"><span className="grow">Podpisz umowę</span><b>{fmt(d.contractBy)}</b></div><div className="row"><span className="grow">Start robót</span><b>{fmt(d.start)}</b></div>
            {n && <div style={{ marginTop: 4 }}><StepBadge n={n} /></div>}
          </div> : <div className="note warn">Powiąż pozycję z zadaniem albo wpisz datę startu, żebym mógł policzyć terminy.</div>}
        </div>
        <F l="Uwagi"><Area disabled={!edit} v={v.note} set={(x) => set({ note: x || null })} /></F>
        {lvl('umowy') === 2 && !v.contract_id && <button className="btn" onClick={() => { const id = insert('contracts', { project_id: projectId, subject: s.name, branch: s.branch, value_net: null, start_date: d?.start ?? null, status: 'do_przygotowania' }); update('scope_items', s.id, { contract_id: id }); go(`p/${projectId}/umowy/${id}`) }}><Link2 />Utwórz umowę dla tej pozycji</button>}
      </div>
    </Modal>
  )
}

/** Podpowiada zadanie z harmonogramu po podobieństwie nazw. Człowiek zatwierdza. */
function LinkItems({ rows, tasks, onClose }: { rows: Row[]; tasks: Task[]; onClose: () => void }) {
  const [pick, setPick] = useState<Record<string, string>>(() => Object.fromEntries(rows.filter((r) => !r.d && r.s.status !== 'wlasne').map((r) => [r.s.id, suggestTask(r.s, tasks)?.task.id ?? ''])))
  const list = rows.filter((r) => r.s.id in pick), n = Object.values(pick).filter(Boolean).length
  return (
    <FormModal title="Powiąż zakres z harmonogramem" w={860} onClose={onClose} disabled={!n} save={`Powiąż ${n}`} onSave={() => { saveMany('scope_items', list.filter((r) => pick[r.s.id]).map((r) => ({ ...r.s, task_id: pick[r.s.id] }))); toast(`Powiązano ${n}`); onClose() }}>
      {!tasks.length ? <Empty title="Najpierw wczytaj harmonogram" /> : <div className="stack"><p>Zadania dobrałem po podobieństwie nazw. Popraw te, które się nie zgadzają.</p>
        {list.map((r) => <div key={r.s.id} className="fg" style={{ alignItems: 'center' }}><span><b>{r.s.name}</b><div className="small muted">{r.s.branch}</div></span><Sel aria-label={`Zadanie dla: ${r.s.name}`} v={pick[r.s.id]} set={(x) => setPick((p) => ({ ...p, [r.s.id]: x }))} opts={tasks.map((t) => [t.id, `${t.name}, ${fmt(t.start_date)}`] as const)} empty="Nie wiążę" /></div>)}
        {!list.length && <Empty title="Wszystko jest powiązane" />}</div>}
    </FormModal>
  )
}

// ---------- wykres ----------
function Gantt({ projectId, tasks, rows, edit, onImport, onAdd }: { projectId: string; tasks: Task[]; rows: Row[]; edit: boolean; onImport: () => void; onAdd: () => void }) {
  const [zoom, setZoom] = useStored<string>('gantt-skala', '6')
  const [task, setTask] = useState<Task | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const px = Number(zoom), t0 = today(), { crit } = useProgress(projectId)
  const miles = useRows('milestones', (m) => m.project_id === projectId, [projectId])
  const dates = tasks.flatMap((t) => [t.start_date, t.finish_date, t.baseline_start, t.baseline_finish]).filter(Boolean) as string[]
  const marks = rows.filter((r) => r.d && r.n)
  const all = [...dates, ...marks.map((r) => r.n!.deadline), ...miles.map((m) => m.due_date), t0].sort()
  const from = addDays(all[0], -10), to = addDays(all[all.length - 1], 20), width = diffDays(to, from) * px, x = (d: string) => diffDays(d, from) * px
  useLayoutEffect(() => { if (box.current) box.current.scrollLeft = Math.max(0, x(t0) - 160) }, [px, tasks.length]) // eslint-disable-line react-hooks/exhaustive-deps
  const months = useMemo(() => { const out: { d: string; w: number; l: string }[] = []; for (let d = from.slice(0, 8) + '01'; d < to;) { const [y, m] = d.split('-').map(Number), next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`, a = d < from ? from : d; out.push({ d: a, w: diffDays(next > to ? to : next, a) * px, l: px < 4 ? String(m).padStart(2, '0') : `${MONTHS[m - 1]} ${y}` }); d = next } return out }, [from, to, px])
  if (!tasks.length) return <div className="card"><Empty title="Nie ma jeszcze harmonogramu" action={edit && <><button className="btn pri" onClick={onImport}><CalendarDays />Wczytaj z MS Project lub Excela</button> <button className="btn" onClick={onAdd}><Plus />Dodaj zadanie</button></>}>W MS Project wybierz Plik, Zapisz jako, typ „Format XML”. Z Excela wystarczą kolumny: nazwa, początek, koniec.</Empty></div>
  return (
    <>
      <div className="filters">
        <select aria-label="Skala" value={zoom} onChange={(e) => setZoom(e.target.value)}><option value="14">Dni</option><option value="6">Tygodnie</option><option value="2.4">Miesiące</option></select>
        <span className="small muted row wrap" style={{ gap: '4px 14px' }}>
          <span className="row"><i style={{ width: 22, height: 10, background: '#b6c0c6', borderRadius: 3 }} />zadanie, ciemniejsze to wykonanie</span><span className="row"><i style={{ width: 22, height: 3, background: '#9aa5ab' }} />plan pierwotny</span><span className="row"><i style={{ width: 22, height: 10, background: '#e9a59f', borderRadius: 3 }} />po terminie</span><span className="row"><i className="lcrit" />ścieżka krytyczna{crit?.basis === 'daty' ? ' (szacunek z dat)' : ''}</span><span className="row"><i style={{ width: 14, height: 14, borderRadius: 9, background: '#54606a' }} />termin działania dla zakresu (liczba pozycji)</span>
        </span>
        <span className="grow" />{edit && <button className="btn" onClick={onAdd}><Plus />Zadanie</button>}
      </div>
      <div className="card gantt" ref={box}><div style={{ width: `calc(var(--gn) + ${width}px)`, position: 'relative' }}>
        <div className="gr gh"><div className="gn muted small">Zadanie</div><div className="gt" style={{ width }}>{months.map((m) => <span key={m.d} className="gm" style={{ left: x(m.d), width: m.w }}>{m.w > 24 && m.l}</span>)}</div></div>
        {miles.length > 0 && <div className="gr"><div className="gn small muted">Kamienie milowe</div><div className="gt" style={{ width }}>{months.map((m) => <span key={m.d} className="gm" style={{ left: x(m.d) }} />)}{miles.map((m) => <span key={m.id} className={'mile' + (m.done_on ? ' ok' : ' own')} style={{ left: x(m.due_date) }} title={`${m.name}\n${fmt(m.due_date)}${m.done_on ? `, osiągnięty ${fmt(m.done_on)}` : ''}`} />)}</div></div>}
        {tasks.map((t) => {
          const mine = marks.filter((r) => r.task?.id === t.id), late = !t.is_summary && t.progress < 100 && !!t.finish_date && t.finish_date < t0
          const slip = t.baseline_finish && t.finish_date ? diffDays(t.finish_date, t.baseline_finish) : 0
          const byDay = new Map<string, Row[]>(); mine.forEach((r) => byDay.set(r.n!.deadline, [...(byDay.get(r.n!.deadline) ?? []), r]))
          const tip = `${t.name}\n${fmt(t.start_date)} – ${fmt(t.finish_date)}, wykonanie ${t.progress}%${slip ? `\nWobec planu pierwotnego: ${slip > 0 ? '+' : ''}${slip} dni` : ''}${crit?.ids.has(t.id) ? '\nNa ścieżce krytycznej' : crit?.slack.get(t.id) && t.progress < 100 ? `\nZapas ${crit.slack.get(t.id)} dni roboczych` : ''}`
          return <div className="gr" key={t.id}>
            <button className="gn" title={tip} onClick={() => setTask(t)} style={{ paddingLeft: 10 + (t.outline_level - 1) * 12, fontWeight: t.is_summary ? 700 : 400 }}><span className="clip grow">{t.name}</span>{slip >= 3 && <span className="danger tiny strong nowrap">+{slip} dni</span>}</button>
            <div className="gt" style={{ width }}>{months.map((m) => <span key={m.d} className="gm" style={{ left: x(m.d) }} />)}
              {t.start_date && t.finish_date && (t.is_milestone ? <span className="mile" style={{ left: x(t.finish_date) }} title={tip} /> : <>
                <span className={'bar' + (t.is_summary ? ' sum' : late ? ' late' : '') + (crit?.ids.has(t.id) ? ' crit' : '')} style={{ left: x(t.start_date), width: Math.max(4, (diffDays(t.finish_date, t.start_date) + 1) * px) }} title={tip}>{!t.is_summary && <i style={{ width: `${t.progress}%` }} />}</span>
                {t.baseline_start && t.baseline_finish && !t.is_summary && <span className="bbase" style={{ left: x(t.baseline_start), width: Math.max(4, (diffDays(t.baseline_finish, t.baseline_start) + 1) * px) }} />}</>)}
              {[...byDay].map(([d, rs]) => <button key={d} className={'gmark s' + Math.max(...rs.map((r) => r.n!.severity))} style={{ left: x(d), border: 0, padding: 0 }} title={rs.map((r) => `${r.n!.label} do ${fmt(d)}: ${r.s.name}`).join('\n')} aria-label={`${rs[0].n!.label}: ${rs[0].s.name}`} onClick={() => (rs.length === 1 ? go(`p/${projectId}/harmonogram/${rs[0].s.id}`) : setTask(t))}>{rs.length}</button>)}
            </div></div>
        })}
        <div className="gtoday" style={{ left: `calc(var(--gn) + ${x(t0)}px)` }} title="Dziś" />
      </div></div>
      {task && <TaskForm projectId={projectId} task={task} tasks={tasks} sort={task.sort} rows={rows.filter((r) => r.task?.id === task.id)} readOnly={!edit} onClose={() => setTask(null)} />}
    </>
  )
}
function TaskForm({ projectId, task, tasks, sort, rows, readOnly, onClose }: { projectId: string; task?: Task; tasks: Task[]; sort: number; rows?: Row[]; readOnly?: boolean; onClose: () => void }) {
  const [v, set] = useForm({ name: task?.name ?? '', start_date: task?.start_date ?? today(), finish_date: task?.finish_date ?? addDays(today(), 14), baseline_start: task?.baseline_start ?? null, baseline_finish: task?.baseline_finish ?? null, progress: task?.progress ?? 0, is_milestone: task?.is_milestone ?? false, links: task?.links ?? [] })
  const save = () => {
    if (!v.name.trim()) throw new Error('Wpisz nazwę zadania')
    if (v.start_date && v.finish_date && v.finish_date < v.start_date) throw new Error('Koniec jest przed początkiem')
    const progress = Math.min(100, Math.max(0, Math.round(v.progress))), p = { ...v, name: v.name.trim(), progress, ...(progress !== (task?.progress ?? 0) ? { progress_on: today() } : {}) }
    if (task) update('schedule_tasks', task.id, p)
    else insert('schedule_tasks', { ...p, project_id: projectId, sort, baseline_start: v.start_date, baseline_finish: v.finish_date })
    onClose()
  }
  const body = <div className="stack">
    <F l="Nazwa"><Txt disabled={readOnly} v={v.name} set={(name) => set({ name })} autoFocus={!task} /></F>
    <div className="fg keep"><F l="Początek"><DateIn disabled={readOnly} v={v.start_date} set={(x) => set({ start_date: x ?? today() })} /></F><F l="Koniec"><DateIn disabled={readOnly} v={v.finish_date} set={(x) => set({ finish_date: x ?? today() })} /></F>
      {task && <><F l="Plan pierwotny, początek"><DateIn disabled={readOnly} v={v.baseline_start} set={(x) => set({ baseline_start: x })} /></F><F l="Plan pierwotny, koniec"><DateIn disabled={readOnly} v={v.baseline_finish} set={(x) => set({ baseline_finish: x })} /></F></>}
      {!task?.is_summary && <F l="Wykonanie (%)"><Num dec={0} disabled={readOnly} v={v.progress} set={(x) => set({ progress: x ?? 0 })} /></F>}</div>
    <Predecessors task={task} tasks={tasks} links={v.links} set={(links) => set({ links })} readOnly={readOnly} />
    {!readOnly && <Chk v={v.is_milestone} set={(b) => set({ is_milestone: b })}>Kamień milowy</Chk>}
    {rows && rows.length > 0 && <div className="card"><div className="ch"><h2>Zakres w tym zadaniu</h2></div>{rows.map((r) => <button type="button" key={r.s.id} className="li" onClick={() => { onClose(); go(`p/${projectId}/harmonogram/${r.s.id}`) }}><span className="grow t">{r.s.name}</span>{r.n ? <StepBadge n={r.n} /> : <Badge>{SCOPE_STATUS[r.s.status]}</Badge>}</button>)}</div>}
  </div>
  if (readOnly) return <Modal title="Zadanie" onClose={onClose}>{body}</Modal>
  return <FormModal title={task ? 'Zadanie' : 'Nowe zadanie'} onClose={onClose} onSave={save} extra={task && <button className="btn ghost del" onClick={async () => { if (await confirmAsk('Usunąć zadanie?', task.name)) { onClose(); remove('schedule_tasks', task.id) } }}><Trash2 />Usuń</button>}>{body}</FormModal>
}

// ---------- importy ----------
const TASK_FIELDS: FieldDef[] = [
  { key: 'name', label: 'Nazwa zadania', words: ['nazwa zadania', 'nazwa', 'zadanie', 'opis', 'zakres', 'task'], required: true }, { key: 'start', label: 'Początek', words: ['rozpoczecie', 'poczatek', 'start', 'data od', 'od'], required: true }, { key: 'finish', label: 'Koniec', words: ['zakonczenie', 'koniec', 'finish', 'data do', 'do'], required: true },
  { key: 'wbs', label: 'Numer', words: ['wbs', 'lp', 'l.p.', 'lp.', 'nr', 'numer', 'id'] }, { key: 'progress', label: 'Wykonanie %', words: ['% wykonania', 'wykonanie', 'zaawansowanie', 'postep', '%'] },
  { key: 'preds', label: 'Poprzedniki (numery)', words: ['poprzedniki', 'poprzednicy', 'poprzednik', 'predecessors'] },
]
/**
 * Porównuje nowy plik z tym, co już jest. Plan pierwotny (baza) zostaje z pierwszego wczytania, wagi też.
 * Wykonanie wpisane ręcznie w aplikacji ma pierwszeństwo przed plikiem, chyba że progressFromFile.
 */
export function mergeSchedule(old: Task[], fresh: ImportedTask[], projectId: string, progressFromFile = false): { save: Task[]; missing: Task[]; added: number; moved: number } {
  const left = new Map(old.map((t) => [t.id, t]))
  const take = (f: (t: Task) => boolean) => { for (const t of left.values()) if (f(t)) { left.delete(t.id); return t } }
  const byUid = fresh.some((n) => n.uid) && old.some((t) => t.uid)
  let added = 0, moved = 0
  const ids = new Map<string, string>(), pairs = fresh.map((n, i) => {
    const o = (byUid && n.uid ? take((t) => t.uid === n.uid && t.name === n.name) ?? take((t) => t.uid === n.uid) : undefined) ?? take((t) => t.name === n.name && (t.wbs ?? '') === (n.wbs ?? '')) ?? take((t) => t.name === n.name)
    if (!o) added++
    else if (o.start_date !== n.start_date || o.finish_date !== n.finish_date) moved++
    const id = o?.id ?? crypto.randomUUID(), ref = n.uid ?? n.wbs?.replace(/\.$/, '') ?? String(i + 1)
    ids.set(ref, id)
    return { o, n, id }
  })
  // plik bez żadnych powiązań (np. zwykły Excel) nie kasuje powiązań wpisanych w aplikacji
  const linked = fresh.some((n) => n.preds?.length)
  const save = pairs.map(({ o, n: { preds, ...n }, id }): Task => ({
    weight: null, progress_on: null, ...o, ...n, id, project_id: projectId, baseline_start: n.baseline_start ?? o?.baseline_start ?? n.start_date, baseline_finish: n.baseline_finish ?? o?.baseline_finish ?? n.finish_date,
    ...(o?.progress_on ? (progressFromFile ? { progress_on: null } : { progress: o.progress }) : {}),
    links: linked ? (preds ?? []).flatMap((p) => { const to = ids.get(p.ref); return to && to !== id ? [{ id: to, t: p.t, lag: p.lag }] : [] }) : o?.links ?? [],
  }))
  return { save, missing: [...left.values()], added, moved }
}
function ImportSchedule({ projectId, tasks, onClose }: { projectId: string; tasks: Task[]; onClose: () => void }) {
  const [file, setFile] = useState<ImportedTask[] | null>(null), [fileProgress, setFileProgress] = useState(false)
  const ready = useMemo(() => file && mergeSchedule(tasks, file, projectId, fileProgress), [file, fileProgress]) // eslint-disable-line react-hooks/exhaustive-deps
  const [drop, setDrop] = useState(true), typed = tasks.filter((t) => t.progress_on).length
  // gdy znika ponad połowa zadań, to pewnie inny albo niepełny plik, więc niczego nie usuwam bez zaznaczenia
  const prepare = (list: ImportedTask[]) => { setDrop(mergeSchedule(tasks, list, projectId).missing.length <= tasks.length / 2); setFile(list) }
  const rows = (r: Record<string, Cell>[]) => {
    const list: ImportedTask[] = r.map((x, i) => {
      const wbs = toText(x.wbs) || null, p = toNumber(x.progress) ?? 0
      return { uid: null, wbs, name: toText(x.name), start_date: toDate(x.start), finish_date: toDate(x.finish), baseline_start: null, baseline_finish: null, progress: Math.min(100, Math.max(0, Math.round(p > 0 && p <= 1 && typeof x.progress === 'number' ? p * 100 : p))), is_milestone: false, is_summary: false, outline_level: Math.min(6, wbs ? wbs.replace(/\.$/, '').split('.').length : 1), sort: i, preds: parsePredecessors(toText(x.preds)) }
    }).filter((x) => x.start_date || x.finish_date)
    list.forEach((x, i) => { x.start_date ??= x.finish_date; x.finish_date ??= x.start_date; const n = list[i + 1]; x.is_summary = !!n && !!x.wbs && !!n.wbs?.startsWith(x.wbs.replace(/\.$/, '') + '.') })
    if (list.length) prepare(list); else toast('Nie rozpoznałem dat w tym pliku', true)
    return true
  }
  if (ready) return (
    <FormModal title="Sprawdź zmiany w harmonogramie" onClose={onClose} save="Zapisz harmonogram" onSave={() => { saveMany('schedule_tasks', ready.save); if (drop && ready.missing.length) removeMany('schedule_tasks', ready.missing.map((t) => t.id)); toast('Harmonogram zapisany'); onClose() }}>
      <div className="stack"><p><b>{plural(ready.save.length, 'zadanie', 'zadania', 'zadań')}</b> w pliku: nowe {ready.added}, ze zmienionym terminem {ready.moved}.</p>
        {tasks.length > 0 && <p className="muted">Plan pierwotny z poprzedniego wczytania zostaje, więc zobaczysz poślizgi. Wagi i powiązania z zakresem też zostają.</p>}
        {ready.save.some((t) => t.links.length > 0) ? <p className="muted">Zależności między zadaniami są w pliku, więc policzę ścieżkę krytyczną.</p> : <div className="note">W pliku nie ma zależności między zadaniami (poprzedników). Ścieżkę krytyczną oszacuję z samych dat, a dokładną policzę, gdy ustawisz poprzedniki w zadaniach.</div>}
        {typed > 0 && <Chk v={fileProgress} set={setFileProgress}>Zastąp wykonanie wpisane w aplikacji ({plural(typed, 'zadanie', 'zadania', 'zadań')}) wartościami z pliku</Chk>}
        {ready.missing.length > tasks.length / 2 && <div className="note warn">W pliku brakuje większości dotychczasowych zadań. Upewnij się, że to właściwy harmonogram.</div>}
        {ready.missing.length > 0 && <><Chk v={drop} set={setDrop}>Usuń {plural(ready.missing.length, 'zadanie', 'zadania', 'zadań')}, których nie ma już w pliku</Chk><div className="small muted">{ready.missing.slice(0, 8).map((t) => t.name).join(', ')}{ready.missing.length > 8 ? '…' : ''}</div></>}</div>
    </FormModal>
  )
  return <ImportWizard title="Wczytaj harmonogram" fields={TASK_FIELDS} accept=".xml,.xlsx,.csv" hint="MS Project zapisany jako XML, albo Excel lub CSV" onClose={onClose}
    onFile={async (f) => { if (ext(f.name) === 'mpp') throw new Error('Pliku .mpp nie odczytam. W MS Project wybierz Zapisz jako, typ „Format XML”'); if (ext(f.name) !== 'xml') return false; prepare(parseMsProject(await f.text())); return true }}
    onRows={rows} />
}

const SCOPE_FIELDS: FieldDef[] = [
  { key: 'name', label: 'Zakres', words: ['zakres', 'nazwa', 'opis robot', 'przedmiot', 'wyszczegolnienie', 'pozycja', 'opis'], required: true }, { key: 'lp', label: 'Lp', words: ['lp', 'l.p.', 'lp.', 'nr', 'numer'] }, { key: 'branch', label: 'Branża', words: ['branza', 'dzial', 'kategoria', 'grupa'] },
  { key: 'description', label: 'Opis', words: ['opis', 'uwagi do zakresu', 'wymagania', 'szczegoly'] }, { key: 'unit', label: 'Jednostka', words: ['jm', 'j.m.', 'jedn', 'jednostka'] }, { key: 'qty', label: 'Ilość', words: ['ilosc', 'obmiar', 'liczba'] },
  { key: 'start', label: 'Start robót', words: ['start', 'rozpoczecie', 'poczatek', 'termin'] }, { key: 'budget', label: 'Budżet netto', words: ['budzet', 'wartosc', 'kwota', 'netto'] }, { key: 'note', label: 'Uwagi', words: ['uwagi', 'komentarz'] },
]
function ImportScope({ projectId, items, tasks, onClose, onDone }: { projectId: string; items: ScopeItem[]; tasks: Task[]; onClose: () => void; onDone: (unlinked: number) => void }) {
  const lvl = useLevel(projectId)
  const key = (lp: string | null, name: string) => `${lp ?? ''}|${name.toLowerCase().replace(/\s+/g, ' ').trim()}`
  const have = new Map(items.map((s) => [key(s.lp, s.name), s]))
  const same = (rows: Record<string, Cell>[]) => rows.filter((r) => have.has(key(toText(r.lp) || null, toText(r.name)))).length
  return <ImportWizard title="Wczytaj tabelę zakresu" fields={SCOPE_FIELDS} hint="Excel (.xlsx) lub CSV. Ta sama pozycja (Lp i nazwa) zostanie zaktualizowana, nie zdublowana." onClose={onClose}
    summary={(r) => (same(r) ? `${same(r)} z nich już jest i zostanie zaktualizowanych, statusy zostają.` : '')}
    onRows={(rows) => {
      let sort = items.length ? Math.max(...items.map((s) => s.sort)) + 1 : 0
      const budgets: { id: string; project_id: string; budget_net: number | null }[] = []
      const out = rows.map((r) => {
        const name = toText(r.name), lp = toText(r.lp) || null, o = have.get(key(lp, name)), id = o?.id ?? crypto.randomUUID(), b = toNumber(r.budget)
        if (b !== null) budgets.push({ id, project_id: projectId, budget_net: b })
        const base = o ?? { status: 'do_policzenia' as const, confirmed: true, source: 'import' as const, sort: sort++, task_id: null, contract_id: null, owner_id: null, prep_days: null, tender_days: null, delivery_days: null }
        return { ...base, id, project_id: projectId, name, lp, branch: toText(r.branch) || o?.branch || '', description: toText(r.description) || o?.description || null, unit: toText(r.unit) || o?.unit || null, qty: toNumber(r.qty) ?? o?.qty ?? null, start_override: toDate(r.start) ?? o?.start_override ?? null, note: toText(r.note) || o?.note || null } as ScopeItem
      })
      saveMany('scope_items', out)
      if (budgets.length && lvl('umowy') === 2) saveMany('scope_costs', budgets)
      toast(`Wczytano ${plural(out.length, 'pozycję', 'pozycje', 'pozycji')}`)
      const unlinked = out.filter((s) => !s.task_id && !s.start_override).length
      setTimeout(() => onDone(tasks.length ? unlinked : 0), 0)
    }} />
}
