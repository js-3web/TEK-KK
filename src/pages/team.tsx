import { AlertTriangle, Check, ChevronLeft, ChevronRight, Plus, Trash2, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { addDays, diffDays, fmt, holidays, isWorkday, money, MONTHS, parse, today, workdays } from '../lib/dates'
import { LEAVE_KINDS, LEAVE_STATUS } from '../lib/labels'
import { personName, useMe, useTeamLevel } from '../lib/session'
import { insert, remove, update, useRow, useRows } from '../lib/store'
import type { Advance, Employee, Leave, LeaveKind } from '../lib/types'
import { Attachments } from '../ui/files'
import { Ava, Badge, Chk, confirmAsk, DateIn, Empty, F, FormModal, go, Modal, Num, Sel, Tabs, toast, Txt, useForm, useRoute, type Tone } from '../ui/ui'

const LTONE: Record<Leave['status'], Tone> = { wniosek: 'warn', zatwierdzony: 'ok', odrzucony: '' }
type Tab = 'planer' | 'urlopy' | 'zaliczki' | 'pracownicy'
export function TeamPage() {
  const { seg } = useRoute(), lvl = useTeamLevel(), tab = (seg[1] as Tab) || 'planer'
  return <><div className="head"><h1>Zespół</h1></div>
    <Tabs v={tab} set={(t) => go(`zespol/${t}`)} items={[['planer', 'Planer urlopów'], ['urlopy', 'Urlopy'], ['zaliczki', 'Zaliczki'], lvl >= 1 && ['pracownicy', 'Pracownicy']]} />
    {tab === 'urlopy' ? <Leaves /> : tab === 'zaliczki' ? <Advances /> : tab === 'pracownicy' && lvl >= 1 ? <Employees /> : <Planner />}</>
}
const useStaff = () => useRows('employees', (e) => e.active).sort((a, b) => a.full_name.localeCompare(b.full_name, 'pl'))
const isVac = (l: Leave) => l.kind === 'wypoczynkowy' || l.kind === 'na_zadanie'
/** Wymiar, zużycie i pozostałe dni urlopu w roku. */
export function balance(e: Employee, leaves: Leave[], year: number) {
  const lim = e.limits[String(year)], total = lim?.days === undefined ? null : Number(lim.days) + Number(lim.carried ?? 0)
  const part = (l: Leave) => (l.date_from.startsWith(String(year)) && l.date_to.startsWith(String(year)) ? Number(l.days) : workdays(l.date_from < `${year}-01-01` ? `${year}-01-01` : l.date_from, l.date_to > `${year}-12-31` ? `${year}-12-31` : l.date_to))
  const mine = leaves.filter((l) => l.employee_id === e.id && isVac(l) && l.status !== 'odrzucony' && l.date_from <= `${year}-12-31` && l.date_to >= `${year}-01-01`)
  const used = mine.filter((l) => l.status === 'zatwierdzony').reduce((s, l) => s + part(l), 0), asked = mine.filter((l) => l.status === 'wniosek').reduce((s, l) => s + part(l), 0)
  return { total, used, asked, left: total === null ? null : total - used - asked }
}

// ---------- planer ----------
function Planner() {
  const staff = useStaff(), leaves = useRows('leaves', (l) => l.status !== 'odrzucony'), periods = useRows('calendar_periods').sort((a, b) => a.date_from.localeCompare(b.date_from)), lvl = useTeamLevel()
  const [range, setRange] = useState<{ from: string; to: string }>(() => { const t = today().slice(0, 8) + '01'; return { from: t, to: endOf(addMonths(t, 1)) } })
  const [form, setForm] = useState<Partial<Leave> | null>(null), [per, setPer] = useState(false)
  const days = useMemo(() => { const out: string[] = []; for (let d = range.from; d <= range.to; d = addDays(d, 1)) out.push(d); return out }, [range])
  const months = [...new Set(days.map((d) => d.slice(0, 7)))]
  const shift = (n: number) => { const f = addMonths(range.from.slice(0, 8) + '01', n); setRange({ from: f, to: endOf(addMonths(f, 1)) }) }
  const on = (e: string, d: string) => leaves.find((l) => l.employee_id === e && l.date_from <= d && l.date_to >= d)
  const away = new Map(days.map((d) => [d, isWorkday(d) ? staff.filter((e) => on(e.id, d)).length : 0]))
  const band = (d: string) => periods.find((p) => p.date_from <= d && p.date_to >= d)
  const free = (d: string) => !isWorkday(d)
  const quick = periods.filter((p) => p.kind === 'wakacje' || p.kind === 'ferie').filter((p) => p.date_to >= today())
  const ferie = quick.filter((p) => p.kind === 'ferie'), wak = quick.find((p) => p.kind === 'wakacje')
  return <>
    <div className="filters">
      <button className="btn ico" aria-label="Wcześniej" onClick={() => shift(-1)}><ChevronLeft /></button><button className="btn" onClick={() => { const t = today().slice(0, 8) + '01'; setRange({ from: t, to: endOf(addMonths(t, 1)) }) }}>Teraz</button><button className="btn ico" aria-label="Później" onClick={() => shift(1)}><ChevronRight /></button>
      {ferie.length > 0 && <button className="btn" onClick={() => setRange({ from: addDays(ferie[0].date_from, -3), to: addDays(ferie.at(-1)!.date_to, 3) })}>Ferie {ferie[0].date_from.slice(0, 4)}</button>}
      {wak && <button className="btn" onClick={() => setRange({ from: addDays(wak.date_from, -3), to: addDays(wak.date_to, 3) })}>Wakacje {wak.date_from.slice(0, 4)}</button>}
      <span className="grow" />{lvl === 2 && <button className="btn" onClick={() => setPer(true)}>Ferie i przerwy</button>}{staff.length > 0 && <button className="btn pri" onClick={() => setForm({})}><Plus />Urlop</button>}
    </div>
    {!staff.length ? <div className="card"><Empty title="Lista pracowników jest pusta" action={lvl === 2 && <button className="btn pri" onClick={() => go('zespol/pracownicy')}>Dodaj pracowników</button>}>{lvl < 2 && 'Poproś administratora o dodanie Cię do listy pracowników.'}</Empty></div> : <>
      <div className="card plan"><table><thead>
        <tr><th className="pn" />{months.map((m) => <th key={m} colSpan={days.filter((d) => d.startsWith(m)).length} style={{ textAlign: 'left', paddingLeft: 8 }}>{MONTHS[Number(m.slice(5)) - 1]} {m.slice(0, 4)}</th>)}</tr>
        <tr><th className="pn">Pracownik</th>{days.map((d) => { const p = band(d), h = holidays(Number(d.slice(0, 4))).get(d); return <th key={d} className={free(d) ? 'free' : p ? 'band' : ''} title={[h, p?.name].filter(Boolean).join(', ') || undefined} style={d === today() ? { color: 'var(--orange-deep)', textDecoration: 'underline' } : undefined}>{Number(d.slice(8))}<br /><span style={{ fontWeight: 400 }}>{'NPWŚCPS'[parse(d).getDay()]}</span></th> })}</tr></thead>
        <tbody>{staff.map((e) => <tr key={e.id}><td className="pn"><span className="clip" style={{ display: 'block', maxWidth: 190 }}>{e.full_name}</span></td>{days.map((d) => { const l = on(e.id, d), f = free(d)
          return <td key={d} className={(l && !f ? `lv ${l.status === 'wniosek' ? 'wn' : ''} ${(away.get(d) ?? 0) > 1 ? 'clash' : ''}` : f ? 'free' : band(d) ? 'band' : '')} title={l ? `${e.full_name}: ${LEAVE_KINDS[l.kind].toLowerCase()} ${fmt(l.date_from)}–${fmt(l.date_to)}, ${LEAVE_STATUS[l.status].toLowerCase()}` : undefined} onClick={() => (l ? go(`zespol/urlopy/${l.id}`) : lvl === 2 && setForm({ employee_id: e.id, date_from: d, date_to: d }))} style={{ cursor: l || lvl === 2 ? 'pointer' : undefined }}>{l && !f && (l.date_from === d || d === days[0]) ? (l.status === 'wniosek' ? '?' : 'U') : ''}</td> })}</tr>)}
          <tr><td className="pn strong">Nieobecnych</td>{days.map((d) => <td key={d} className={free(d) ? 'free' : ''} style={{ fontSize: 12, fontWeight: (away.get(d) ?? 0) > 1 ? 700 : 400, color: (away.get(d) ?? 0) > 1 ? 'var(--crit)' : undefined }}>{away.get(d) || ''}</td>)}</tr></tbody></table></div>
      <div className="row wrap small muted" style={{ marginTop: 10, gap: '6px 18px' }}><span className="row"><i style={{ width: 18, height: 12, background: '#54606a' }} />zatwierdzony</span><span className="row"><i style={{ width: 18, height: 12, background: 'repeating-linear-gradient(135deg,#9fb0ba 0 4px,#c9d4da 4px 8px)' }} />wniosek</span><span className="row"><i style={{ width: 18, height: 12, background: 'var(--orange-tint)', border: '1px solid #f0c9b8' }} />ferie i wakacje</span><span className="row"><i style={{ width: 18, height: 12, background: '#eef1f3', border: '1px solid var(--line2)' }} />dzień wolny</span><span className="row"><i style={{ width: 18, height: 3, background: 'var(--crit)' }} />więcej niż jedna osoba naraz</span></div>
      {periods.filter((p) => p.date_from <= range.to && p.date_to >= range.from).map((p) => <div key={p.id} className="small muted" style={{ marginTop: 4 }}>{fmt(p.date_from).slice(0, 5)}–{fmt(p.date_to).slice(0, 5)}: {p.name}</div>)}</>}
    {form && <LeaveForm init={form} onClose={() => setForm(null)} />}
    {per && <Periods onClose={() => setPer(false)} />}
  </>
}
const addMonths = (d: string, n: number) => { const x = parse(d); x.setMonth(x.getMonth() + n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-01` }
const endOf = (first: string) => addDays(addMonths(first, 1), -1)
function Periods({ onClose }: { onClose: () => void }) {
  const list = useRows('calendar_periods').sort((a, b) => a.date_from.localeCompare(b.date_from))
  const [v, set] = useForm({ name: '', kind: 'ferie' as 'ferie' | 'wakacje' | 'przerwa' | 'firma', date_from: null as string | null, date_to: null as string | null })
  const add = () => { if (!v.name || !v.date_from || !v.date_to || v.date_to < v.date_from) return toast('Uzupełnij nazwę i poprawne daty', true); insert('calendar_periods', { name: v.name, kind: v.kind, date_from: v.date_from, date_to: v.date_to }); set({ name: '', date_from: null, date_to: null }) }
  return <Modal title="Ferie, wakacje, przerwy" w={680} onClose={onClose}><div className="stack"><p className="small muted">Terminy roku szkolnego 2026/2027 są już wpisane (źródło: Kuratorium Oświaty w Warszawie). Kolejne lata dopisz po ogłoszeniu kalendarza przez ministerstwo.</p>
    <div className="card">{list.map((p) => <div key={p.id} className="li"><span className="grow"><span className="t">{p.name}</span><span className="s num">{fmt(p.date_from)} – {fmt(p.date_to)}</span></span><button className="btn ghost ico sm" aria-label={`Usuń ${p.name}`} onClick={() => remove('calendar_periods', p.id)}><Trash2 /></button></div>)}</div>
    <div className="card pad fg keep"><F l="Nazwa" w2><Txt v={v.name} set={(name) => set({ name })} /></F><F l="Rodzaj"><Sel v={v.kind} set={(kind) => set({ kind })} opts={{ ferie: 'Ferie', wakacje: 'Wakacje', przerwa: 'Przerwa', firma: 'Wolne w firmie' }} /></F><span /><F l="Od"><DateIn v={v.date_from} set={(x) => set({ date_from: x })} /></F><F l="Do"><DateIn v={v.date_to} set={(x) => set({ date_to: x })} /></F><button className="btn" onClick={add}><Plus />Dodaj</button></div></div></Modal>
}

// ---------- urlopy ----------
function LeaveForm({ init, onClose }: { init: Partial<Leave>; onClose: () => void }) {
  const me = useMe(), staff = useStaff(), lvl = useTeamLevel(), all = useRows('leaves', (l) => l.status !== 'odrzucony'), exist = init.id ? (init as Leave) : null
  const own = staff.find((e) => e.user_id === me.id)
  const [v, set] = useForm({ employee_id: init.employee_id ?? own?.id ?? '', kind: (init.kind ?? 'wypoczynkowy') as LeaveKind, date_from: init.date_from ?? today(), date_to: init.date_to ?? init.date_from ?? today(), days: init.days ?? null as number | null, note: init.note ?? null as string | null, status: init.status ?? (lvl === 2 ? 'zatwierdzony' : 'wniosek') })
  const days = v.days ?? workdays(v.date_from, v.date_to), e = staff.find((x) => x.id === v.employee_id), year = Number(v.date_from.slice(0, 4))
  const clash = all.filter((l) => l.id !== exist?.id && l.employee_id !== v.employee_id && l.date_from <= v.date_to && l.date_to >= v.date_from), self = all.find((l) => l.id !== exist?.id && l.employee_id === v.employee_id && l.date_from <= v.date_to && l.date_to >= v.date_from)
  const b = e && balance(e, all.filter((l) => l.id !== exist?.id), year), over = b && b.left !== null && isVac(v as Leave) && days > b.left
  const save = () => {
    if (!v.employee_id) throw new Error('Wybierz pracownika')
    if (v.date_to < v.date_from) throw new Error('Data końca jest przed początkiem')
    if (self) throw new Error(`Ta osoba ma już nieobecność ${fmt(self.date_from)}–${fmt(self.date_to)}`)
    const p = { ...v, days }
    if (exist) update('leaves', exist.id, p); else insert('leaves', p)
    toast(lvl === 2 ? 'Zapisano' : 'Wniosek wysłany'); onClose()
  }
  return (
    <FormModal title={exist ? 'Urlop' : lvl === 2 ? 'Nowy urlop' : 'Wniosek o urlop'} onClose={onClose} onSave={save} save={lvl === 2 ? 'Zapisz' : 'Wyślij wniosek'}>
      <div className="stack"><div className="fg keep">
        <F l="Pracownik" w2><Sel disabled={lvl < 2} v={v.employee_id} set={(employee_id) => set({ employee_id })} opts={staff.map((x) => [x.id, x.full_name] as const)} empty="Wybierz" /></F>
        <F l="Od"><DateIn v={v.date_from} set={(d) => d && set({ date_from: d, date_to: v.date_to < d ? d : v.date_to, days: null })} /></F><F l="Do"><DateIn v={v.date_to} set={(d) => d && set({ date_to: d, days: null })} /></F>
        <F l="Rodzaj"><Sel v={v.kind} set={(kind) => set({ kind })} opts={LEAVE_KINDS} /></F><F l="Dni roboczych"><Num dec={1} v={days} set={(x) => set({ days: x })} /></F>
        {lvl === 2 && <F l="Status"><Sel v={v.status} set={(status) => set({ status })} opts={LEAVE_STATUS} /></F>}<F l="Uwagi" w2={lvl < 2}><Txt v={v.note} set={(x) => set({ note: x || null })} /></F></div>
        {b && isVac(v as Leave) && <span className="small muted">{b.left === null ? `Brak wymiaru urlopu na ${year}. Wpisz go w karcie pracownika.` : `Po tym urlopie zostanie ${b.left - days} dni w ${year} r.`}</span>}
        {over && <div className="note warn">To więcej dni, niż zostało w {year} roku.</div>}
        {clash.length > 0 && lvl >= 1 && <div className="note warn row top"><AlertTriangle size={18} style={{ flex: 'none' }} /><span>W tym czasie nieobecni są też: {[...new Set(clash.map((l) => staff.find((x) => x.id === l.employee_id)?.full_name).filter(Boolean))].join(', ')}.</span></div>}
        {v.kind === 'inna_nieobecnosc' && <span className="small muted">Nie wpisuj tu przyczyn zdrowotnych, to dane wrażliwe.</span>}</div>
    </FormModal>
  )
}
function Leaves() {
  const { seg } = useRoute(), staff = useRows('employees'), leaves = useRows('leaves').sort((a, b) => b.date_from.localeCompare(a.date_from)), lvl = useTeamLevel()
  const [year, setYear] = useState(Number(today().slice(0, 4))), [who, setWho] = useState(''), [form, setForm] = useState<Partial<Leave> | null>(null)
  const open = useRow('leaves', seg[2]), active = staff.filter((e) => e.active).sort((a, b) => a.full_name.localeCompare(b.full_name, 'pl'))
  const waiting = leaves.filter((l) => l.status === 'wniosek'), rows = leaves.filter((l) => l.date_from <= `${year}-12-31` && l.date_to >= `${year}-01-01` && (!who || l.employee_id === who))
  const name = (l: Leave) => staff.find((e) => e.id === l.employee_id)?.full_name ?? ''
  return <>
    <div className="filters"><button className="btn ico" aria-label="Poprzedni rok" onClick={() => setYear(year - 1)}><ChevronLeft /></button><b className="num">{year}</b><button className="btn ico" aria-label="Następny rok" onClick={() => setYear(year + 1)}><ChevronRight /></button>{lvl >= 1 && <select aria-label="Pracownik" value={who} onChange={(e) => setWho(e.target.value)}><option value="">Wszyscy</option>{active.map((e) => <option key={e.id} value={e.id}>{e.full_name}</option>)}</select>}<span className="grow" />{active.length > 0 && <button className="btn pri" onClick={() => setForm({})}><Plus />{lvl === 2 ? 'Urlop' : 'Złóż wniosek'}</button>}</div>
    {lvl === 2 && waiting.length > 0 && <div className="card" style={{ marginBottom: 14 }}><div className="ch"><h2>Do decyzji ({waiting.length})</h2></div>{waiting.map((l) => <div className="li" key={l.id}><button className="grow" style={{ border: 0, background: 'none', padding: 0, textAlign: 'left' }} onClick={() => go(`zespol/urlopy/${l.id}`)}><span className="t">{name(l)}</span><div className="s num">{fmt(l.date_from)} – {fmt(l.date_to)}, {Number(l.days)} dni, {LEAVE_KINDS[l.kind].toLowerCase()}</div></button><button className="btn sm" onClick={() => update('leaves', l.id, { status: 'zatwierdzony' })}><Check />Zatwierdź</button><button className="btn sm" onClick={() => update('leaves', l.id, { status: 'odrzucony' })}><X />Odrzuć</button></div>)}</div>}
    <div className="grid2"><div className="card"><div className="ch"><h2>Urlopy w {year}</h2></div>{rows.map((l) => <button className="li" key={l.id} onClick={() => go(`zespol/urlopy/${l.id}`)}><span className="grow"><span className="t">{name(l)}</span><span className="s num">{fmt(l.date_from)} – {fmt(l.date_to)}, {Number(l.days)} dni, {LEAVE_KINDS[l.kind].toLowerCase()}</span></span><Badge tone={LTONE[l.status]}>{LEAVE_STATUS[l.status]}</Badge></button>)}{!rows.length && <Empty title="Brak wpisów" />}</div>
      <div className="card tw"><div className="ch"><h2>Wymiar i pozostałe dni</h2></div><table className="cards"><thead><tr><th>Pracownik</th><th className="right">Wymiar</th><th className="right">Wykorzystane</th><th className="right">Wnioski</th><th className="right">Zostało</th></tr></thead><tbody>{active.map((e) => { const b = balance(e, leaves, year); return <tr key={e.id}><td className="strong">{e.full_name}</td><td className="right num" data-l="Wymiar">{b.total ?? '–'}</td><td className="right num" data-l="Wykorzystane">{b.used}</td><td className="right num" data-l="Wnioski">{b.asked || ''}</td><td data-l="Zostało" className={'right num strong' + (b.left !== null && b.left < 0 ? ' danger' : '')}>{b.left ?? '–'}</td></tr> })}</tbody></table></div></div>
    {form && <LeaveForm init={form} onClose={() => setForm(null)} />}
    {open && (lvl === 2 || open.status === 'wniosek' ? <LeaveView l={open} edit={lvl === 2} /> : null)}
  </>
}
function LeaveView({ l, edit }: { l: Leave; edit: boolean }) {
  const e = useRow('employees', l.employee_id), [form, setForm] = useState(false), close = () => go('zespol/urlopy')
  if (form) return <LeaveForm init={l} onClose={close} />
  return <Modal title={e?.full_name ?? 'Urlop'} w={460} onClose={close} foot={<><button className="btn ghost del" onClick={async () => { if (await confirmAsk('Usunąć wpis?', `${fmt(l.date_from)} – ${fmt(l.date_to)}`)) { close(); remove('leaves', l.id) } }}><Trash2 />Usuń</button><span className="grow" />{edit && <button className="btn" onClick={() => setForm(true)}>Zmień</button>}{edit && l.status !== 'zatwierdzony' && <button className="btn pri" onClick={() => { update('leaves', l.id, { status: 'zatwierdzony' }); close() }}><Check />Zatwierdź</button>}</>}>
    <div className="stack s"><b className="num">{fmt(l.date_from)} – {fmt(l.date_to)}</b><span>{LEAVE_KINDS[l.kind]}, {Number(l.days)} dni roboczych</span>{l.note && <span className="muted">{l.note}</span>}<span><Badge tone={LTONE[l.status]}>{LEAVE_STATUS[l.status]}</Badge> {l.approved_by && <span className="small muted">{personName(l.approved_by)}</span>}</span></div></Modal>
}

// ---------- zaliczki ----------
export const advanceLeft = (a: Advance, items: { advance_id: string; amount: number }[]) => Number(a.amount) - Number(a.returned) - items.filter((i) => i.advance_id === a.id).reduce((s, i) => s + Number(i.amount), 0)
function Advances() {
  const { seg } = useRoute(), me = useMe(), lvl = useTeamLevel(), staff = useRows('employees'), list = useRows('advances').sort((a, b) => b.given_on.localeCompare(a.given_on)), items = useRows('advance_items'), projects = useRows('projects')
  const [add, setAdd] = useState(false), [st, setSt] = useState('otwarta'), open = useRow('advances', seg[2])
  const rows = list.filter((a) => !st || a.status === st), left = list.filter((a) => a.status === 'otwarta').reduce((s, a) => s + advanceLeft(a, items), 0)
  const name = (a: Advance) => staff.find((e) => e.id === a.employee_id)?.full_name ?? ''
  return <>
    <div className="filters"><select aria-label="Status" value={st} onChange={(e) => setSt(e.target.value)}><option value="otwarta">Nierozliczone</option><option value="rozliczona">Rozliczone</option><option value="">Wszystkie</option></select><span className="muted num">Do rozliczenia razem: <b>{money(left)}</b></span><span className="grow" />{lvl === 2 && <button className="btn pri" onClick={() => setAdd(true)}><Plus />Zaliczka</button>}</div>
    <div className="card">{rows.map((a) => { const r = advanceLeft(a, items), days = diffDays(today(), a.given_on); return <button key={a.id} className="li" onClick={() => go(`zespol/zaliczki/${a.id}`)}><Ava name={name(a)} /><span className="grow"><span className="t">{name(a)}</span><span className="s">{[a.purpose, projects.find((p) => p.id === a.project_id)?.name, `wydana ${fmt(a.given_on)}`].filter(Boolean).join(', ')}</span></span><span className="right num"><b>{money(a.amount)}</b><br /><span className={'small ' + (r < 0 ? 'danger' : 'muted')}>{a.status === 'rozliczona' ? '' : r < 0 ? `do zwrotu pracownikowi ${money(-r)}` : `zostało ${money(r)}`}</span></span>{a.status === 'rozliczona' ? <Badge tone="ok">Rozliczona</Badge> : days > 30 ? <Badge tone="warn" icon={AlertTriangle}>{days} dni</Badge> : <Badge tone="info">Otwarta</Badge>}</button> })}{!rows.length && <Empty title="Brak zaliczek" />}</div>
    {add && <AdvanceForm onClose={() => setAdd(false)} />}
    {open && <AdvanceDrawer key={open.id} a={open} mine={staff.find((e) => e.id === open.employee_id)?.user_id === me.id} edit={lvl === 2} name={name(open)} onClose={() => go('zespol/zaliczki')} />}
  </>
}
function AdvanceForm({ onClose }: { onClose: () => void }) {
  const staff = useStaff(), projects = useRows('projects', (p) => p.status !== 'zakonczony')
  const [v, set] = useForm({ employee_id: '', project_id: projects.length === 1 ? projects[0].id : '', given_on: today(), amount: null as number | null, purpose: '' })
  return <FormModal title="Nowa zaliczka" onClose={onClose} onSave={() => { if (!v.employee_id || !v.amount) throw new Error('Wybierz osobę i wpisz kwotę'); insert('advances', { employee_id: v.employee_id, project_id: v.project_id || null, given_on: v.given_on, amount: v.amount, purpose: v.purpose || null }); toast('Zapisano'); onClose() }}>
    <div className="fg keep"><F l="Pracownik" w2><Sel v={v.employee_id} set={(employee_id) => set({ employee_id })} opts={staff.map((x) => [x.id, x.full_name] as const)} empty="Wybierz" /></F><F l="Kwota"><Num v={v.amount} set={(amount) => set({ amount })} /></F><F l="Data wydania"><DateIn v={v.given_on} set={(x) => x && set({ given_on: x })} /></F><F l="Na co" w2><Txt v={v.purpose} set={(purpose) => set({ purpose })} /></F><F l="Projekt" w2><Sel v={v.project_id} set={(project_id) => set({ project_id })} opts={projects.map((p) => [p.id, p.name] as const)} empty="Bez projektu" /></F></div></FormModal>
}
function AdvanceDrawer({ a, name, mine, edit, onClose }: { a: Advance; name: string; mine: boolean; edit: boolean; onClose: () => void }) {
  const items = useRows('advance_items', (i) => i.advance_id === a.id, [a.id]).sort((x, y) => x.spent_on.localeCompare(y.spent_on)), can = (edit || mine) && a.status === 'otwarta'
  const [n, set] = useForm({ description: '', amount: null as number | null, spent_on: today() }), left = advanceLeft(a, items)
  const add = () => { if (!n.description.trim() || !n.amount) return toast('Wpisz, co kupiono i za ile', true); insert('advance_items', { advance_id: a.id, description: n.description.trim(), amount: n.amount, spent_on: n.spent_on }); set({ description: '', amount: null }) }
  return <Modal drawer title={`Zaliczka: ${name}`} onClose={onClose} foot={edit && <><button className="btn ghost del" onClick={async () => { if (await confirmAsk('Usunąć zaliczkę?', 'Znikną też wydatki i paragony.')) { onClose(); remove('advances', a.id) } }}><Trash2 />Usuń</button><span className="grow" />{a.status === 'otwarta' ? <button className="btn pri" onClick={async () => { if (Math.abs(left) > 0.01 && !(await confirmAsk('Rozliczyć mimo różnicy?', left > 0 ? `Nierozliczone zostaje ${money(left)}. Jeśli pracownik oddał resztę, wpisz ją w polu „Zwrócono”.` : `Pracownik wydał o ${money(-left)} więcej.`, 'Rozlicz', false))) return; update('advances', a.id, { status: 'rozliczona', settled_on: today() }); toast('Zaliczka rozliczona') }}><Check />Rozlicz</button> : <button className="btn" onClick={() => update('advances', a.id, { status: 'otwarta', settled_on: null })}>Otwórz ponownie</button>}</>}>
    <div className="stack l"><div className="tiles" style={{ margin: 0 }}><div className="card tile"><b className="num" style={{ fontSize: 20 }}>{money(a.amount)}</b>wydano {fmt(a.given_on)}</div><div className="card tile"><b className={'num' + (left < 0 ? ' danger' : '')} style={{ fontSize: 20 }}>{money(left)}</b>zostało</div></div>
      {a.purpose && <p>{a.purpose}</p>}
      <div className="card"><div className="ch"><h2>Wydatki</h2></div>{items.map((i) => <div className="li" key={i.id}><span className="grow"><span className="t">{i.description}</span><span className="s">{fmt(i.spent_on)}</span></span><span className="num">{money(i.amount)}</span>{can && <button className="btn ghost ico sm" aria-label={`Usuń ${i.description}`} onClick={() => remove('advance_items', i.id)}><Trash2 /></button>}</div>)}{!items.length && <p className="small muted" style={{ padding: '10px 18px' }}>Brak wydatków.</p>}
        {can && <div className="pad fg keep" style={{ padding: '12px 18px', borderTop: '1px solid var(--line)' }}><F l="Co kupiono" w2><Txt v={n.description} set={(description) => set({ description })} /></F><F l="Kwota brutto"><Num v={n.amount} set={(amount) => set({ amount })} /></F><F l="Data"><DateIn v={n.spent_on} set={(x) => x && set({ spent_on: x })} /></F><button className="btn" onClick={add}><Plus />Dodaj wydatek</button></div>}</div>
      <div className="stack s"><h3>Paragony i faktury</h3><Attachments type="zaliczka" parentId={a.id} projectId={null} scope="global" module="zespol" edit={can} camera /></div>
      {edit && <div style={{ maxWidth: 220 }}><F l="Zwrócono gotówki"><Num v={Number(a.returned)} set={(x) => update('advances', a.id, { returned: x ?? 0 })} /></F></div>}</div></Modal>
}

// ---------- pracownicy ----------
function Employees() {
  const list = useRows('employees').sort((a, b) => Number(b.active) - Number(a.active) || a.full_name.localeCompare(b.full_name, 'pl')), leaves = useRows('leaves'), lvl = useTeamLevel(), year = Number(today().slice(0, 4))
  const [open, setOpen] = useState<Employee | 'new' | null>(null)
  return <><div className="filters"><span className="grow" />{lvl === 2 && <button className="btn pri" onClick={() => setOpen('new')}><Plus />Pracownik</button>}</div>
    <div className="card">{list.map((e) => { const b = balance(e, leaves, year); return <button key={e.id} className="li" style={e.active ? undefined : { opacity: 0.55 }} onClick={() => lvl === 2 && setOpen(e)}><Ava name={e.full_name} /><span className="grow"><span className="t">{e.full_name}</span><span className="s">{[e.position, e.user_id && 'ma konto w aplikacji', !e.active && 'nieaktywny'].filter(Boolean).join(', ')}</span></span>{b.left !== null ? <span className="small muted num">zostało {b.left} z {b.total} dni</span> : <Badge tone="warn">Brak wymiaru urlopu</Badge>}</button> })}{!list.length && <Empty title="Dodaj pierwszą osobę">Lista służy do urlopów i zaliczek. Osoba nie musi mieć konta w aplikacji.</Empty>}</div>
    {open && <EmployeeForm e={open === 'new' ? undefined : open} onClose={() => setOpen(null)} />}</>
}
function EmployeeForm({ e, onClose }: { e?: Employee; onClose: () => void }) {
  const profiles = useRows('profiles'), taken = useRows('employees').filter((x) => x.id !== e?.id).map((x) => x.user_id), year = Number(today().slice(0, 4))
  const [v, set] = useForm({ full_name: e?.full_name ?? '', position: e?.position ?? null as string | null, user_id: e?.user_id ?? '', active: e?.active ?? true, limits: e?.limits ?? {} })
  const lim = (y: number, k: 'days' | 'carried', n: number | null) => set({ limits: { ...v.limits, [y]: { ...v.limits[y], [k]: n ?? undefined } } })
  return <FormModal title={e ? 'Pracownik' : 'Nowy pracownik'} onClose={onClose} onSave={() => { if (!v.full_name.trim()) throw new Error('Wpisz imię i nazwisko'); const p = { ...v, full_name: v.full_name.trim(), user_id: v.user_id || null }; if (e) update('employees', e.id, p); else insert('employees', p); onClose() }}>
    <div className="stack"><div className="fg keep"><F l="Imię i nazwisko" w2><Txt autoFocus v={v.full_name} set={(full_name) => set({ full_name })} /></F><F l="Stanowisko"><Txt v={v.position} set={(x) => set({ position: x || null })} /></F><F l="Konto w aplikacji"><Sel v={v.user_id} set={(user_id) => set({ user_id })} opts={profiles.filter((p) => !taken.includes(p.id)).map((p) => [p.id, p.full_name] as const)} empty="Bez konta" /></F>
      {[year, year + 1].map((y) => [<F key={`${y}d`} l={`Urlop ${y}, wymiar w dniach`}><Num dec={1} v={v.limits[y]?.days ?? null} set={(n) => lim(y, 'days', n)} /></F>, <F key={`${y}c`} l={`Zaległy na ${y}`}><Num dec={1} v={v.limits[y]?.carried ?? null} set={(n) => lim(y, 'carried', n)} /></F>])}</div>
      <span className="small muted">Wymiar wpisz według danych z kadr, aplikacja go nie wylicza.</span><Chk v={v.active} set={(active) => set({ active })}>Aktywny, widoczny w planerze</Chk><span className="small muted">Osoba z połączonym kontem sama złoży wniosek i dopisze wydatki do swojej zaliczki.</span></div></FormModal>
}
