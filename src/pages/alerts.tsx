import { BellOff, CheckCircle2, Plus, RotateCcw } from 'lucide-react'
import { useState } from 'react'
import { addDays, fmt, today } from '../lib/dates'
import { ALERT_KINDS, ALERT_STATUS, ISSUE_STATUS, WEIGHTS } from '../lib/labels'
import { isOpenAlert, personName, useAlerts, useLevel } from '../lib/session'
import { getRows, insert, update, useRows } from '../lib/store'
import type { AlertRow, AlertState, AlertStatus, Issue } from '../lib/types'
import { Badge, Chips, DateIn, Empty, F, FormModal, go, Sev, Tabs, Txt, useForm, useRoute, useStored, type Tone } from '../ui/ui'
import { IssueDrawer, NewIssue, STATUS_TONE } from './issues'

const TONE: Record<AlertStatus, Tone> = { nowy: 'org', w_toku: 'info', odlozony: '', zamkniety: 'ok' }
export function setAlert(projectId: string, key: string, p: Partial<AlertState>) {
  const s = getRows('alert_states').find((x) => x.project_id === projectId && x.key === key)
  if (s) update('alert_states', s.id, p)
  else insert('alert_states', { project_id: projectId, key, status: 'nowy', snooze_until: null, note: null, ...p })
}
export function openAlert(projectId: string, a: AlertRow) {
  const plan = a.ref_table === 'payment_plan' ? getRows('payment_plan').find((p) => p.id === a.ref_id) : null
  if (a.ref_table === 'scope_items') go(`p/${projectId}/harmonogram${a.ref_id ? '/' + a.ref_id : ''}`)
  else if (a.ref_table === 'schedule_tasks') { localStorage.setItem('tekkk-harmonogram-widok', 'wykres'); go(`p/${projectId}/harmonogram`) }
  else if (a.ref_table === 'milestones') { localStorage.setItem('tekkk-harmonogram-widok', 'wykres'); go(`p/${projectId}/harmonogram`) }
  else if (a.ref_table === 'contracts') go(`p/${projectId}/umowy/${a.ref_id ?? ''}`)
  else if (plan) go(`p/${projectId}/umowy/${plan.contract_id}`)
  else if (a.ref_table === 'invoices') go(`p/${projectId}/faktury/${a.ref_id}`)
  else if (a.ref_table === 'issues') { const i = getRows('issues').find((x) => x.id === a.ref_id); go(i?.kind === 'ryzyko' ? `p/${projectId}/alerty/${a.ref_id}` : `p/${projectId}/sprawy/${a.ref_id}`) }
}
export const AlertItem = ({ projectId, a, children }: { projectId: string; a: AlertRow; children?: React.ReactNode }) => (
  <div className="li"><Sev n={a.severity} /><button className="grow" style={{ border: 0, background: 'none', padding: 0, textAlign: 'left' }} onClick={() => openAlert(projectId, a)}><span className="t">{a.title}</span><div className="s">{a.detail}{a.note ? `. Notatka: ${a.note}` : ''}</div></button>{children}</div>
)

export function AlertsPage({ projectId }: { projectId: string }) {
  const { seg } = useRoute(), lvl = useLevel(projectId), edit = lvl('ryzyka') === 2
  const all = useAlerts(projectId)
  const [tab, setTab] = useStored<'alerty' | 'ryzyka'>('alerty-widok', 'alerty')
  const risks = useRows('issues', (i) => i.project_id === projectId && i.kind === 'ryzyko', [projectId])
  const [sev, setSev] = useState<string>(''), [kind, setKind] = useState(''), [st, setSt] = useState('otwarte'), [due, setDue] = useState(''), [snooze, setSnooze] = useState<AlertRow | null>(null), [add, setAdd] = useState(false)
  const t = today()
  const rows = all.filter((a) => (!sev || a.severity === Number(sev)) && (!kind || a.kind === kind) && (st === 'wszystkie' || (st === 'otwarte' ? isOpenAlert(a) : a.status === st)) && (!due || (due === 'po' ? !!a.due && a.due < t : due === '7' ? !!a.due && a.due <= addDays(t, 7) : !a.due)))
  const n = (s: number) => all.filter((a) => a.severity === s && isOpenAlert(a)).length
  return <>
    <div className="head"><h1>Alerty i ryzyka</h1>{edit && tab === 'ryzyka' && <button className="btn pri" onClick={() => setAdd(true)}><Plus />Nowe ryzyko</button>}</div>
    <Tabs v={tab} set={setTab} items={[['alerty', `Alerty (${all.filter(isOpenAlert).length})`], ['ryzyka', `Rejestr ryzyk (${risks.filter((r) => r.status !== 'zamknieta').length})`]]} />
    {tab === 'alerty' ? <>
      <div className="filters">
        <Chips label="Waga" v={sev} set={setSev} items={[['', 'Wszystkie'], ['4', `Krytyczne ${n(4)}`], ['3', `Wysokie ${n(3)}`], ['2', `Normalne ${n(2)}`]]} />
        <select aria-label="Rodzaj" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">Każdy rodzaj</option>{Object.entries(ALERT_KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <select aria-label="Termin" value={due} onChange={(e) => setDue(e.target.value)}><option value="">Każdy termin</option><option value="po">Po terminie</option><option value="7">Do 7 dni</option><option value="brak">Bez terminu</option></select>
        <select aria-label="Status" value={st} onChange={(e) => setSt(e.target.value)}><option value="otwarte">Otwarte</option><option value="wszystkie">Wszystkie</option>{Object.entries(ALERT_STATUS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      </div>
      <div className="card">{rows.map((a) => <AlertItem key={a.key} projectId={projectId} a={a}>
        <span className="row wrap" style={{ justifyContent: 'flex-end', gap: 6 }}>
          {a.due && <span className={'small num nowrap ' + (a.due < t ? 'danger strong' : 'muted')}>{fmt(a.due).slice(0, 5)}<span className="hide-s">{fmt(a.due).slice(5)}</span></span>}
          {a.status !== 'nowy' && <Badge tone={TONE[a.status]}>{ALERT_STATUS[a.status]}{a.status === 'odlozony' && a.snooze_until ? ` do ${fmt(a.snooze_until).slice(0, 5)}` : ''}</Badge>}
          {edit && (isOpenAlert(a) ? <>{a.status === 'nowy' && <button className="btn sm" onClick={() => setAlert(projectId, a.key, { status: 'w_toku' })}>Zajmuję się</button>}<button className="btn sm" onClick={() => setSnooze(a)}><BellOff className="hide-s" />Odłóż</button><button className="btn sm ico" aria-label="Zamknij alert" title="Zamknij alert" onClick={() => setAlert(projectId, a.key, { status: 'zamkniety' })}><CheckCircle2 /></button></> : <button className="btn sm" onClick={() => setAlert(projectId, a.key, { status: 'nowy', snooze_until: null })}><RotateCcw />Przywróć</button>)}
        </span></AlertItem>)}
        {!rows.length && <Empty title={all.length ? 'Nic nie pasuje do filtrów' : 'Nie ma żadnych alertów'}>{!all.length && 'Alerty liczą się same z harmonogramu, zakresu, umów, faktur i spraw.'}</Empty>}</div>
      <p className="small muted" style={{ marginTop: 10 }}>Alert znika sam, gdy przyczyna zostanie usunięta. Zamknięty nie wróci, dopóki sytuacja się nie zmieni.</p>
    </> : <Risks risks={risks} projectId={projectId} />}
    {snooze && <Snooze a={snooze} projectId={projectId} onClose={() => setSnooze(null)} />}
    {add && <NewIssue projectId={projectId} init={{ kind: 'ryzyko', weight: 3 }} onClose={() => setAdd(false)} />}
    {seg[3] && <IssueDrawer key={seg[3]} id={seg[3]} onClose={() => go(`p/${projectId}/alerty`)} />}
  </>
}
function Snooze({ a, projectId, onClose }: { a: AlertRow; projectId: string; onClose: () => void }) {
  const [v, set] = useForm({ until: addDays(today(), 7) as string | null, note: a.note ?? '' })
  return <FormModal title="Odłóż alert" onClose={onClose} save="Odłóż" onSave={() => { if (!v.until || v.until <= today()) throw new Error('Wybierz datę w przyszłości'); setAlert(projectId, a.key, { status: 'odlozony', snooze_until: v.until, note: v.note || null }); onClose() }}>
    <div className="stack"><b>{a.title}</b><Chips v="" set={(d) => set({ until: addDays(today(), Number(d)) })} items={[['3', '3 dni'], ['7', 'Tydzień'], ['14', '2 tygodnie'], ['30', 'Miesiąc']]} /><F l="Wróci"><DateIn v={v.until} set={(until) => set({ until })} /></F><F l="Dlaczego odkładam" hint="opcjonalnie"><Txt v={v.note} set={(note) => set({ note })} /></F></div></FormModal>
}

export const riskScore = (r: Issue) => (r.probability ?? 0) * (r.impact ?? 0)
const riskTone = (n: number): Tone => (n >= 15 ? 'crit' : n >= 8 ? 'warn' : n ? 'info' : '')
function Risks({ risks, projectId }: { risks: Issue[]; projectId: string }) {
  const [closed, setClosed] = useState(false)
  const rows = risks.filter((r) => closed || r.status !== 'zamknieta').sort((a, b) => riskScore(b) - riskScore(a) || b.weight - a.weight)
  return <>
    <div className="filters"><Chips v={closed ? 'w' : 'o'} set={(x) => setClosed(x === 'w')} items={[['o', 'Otwarte'], ['w', 'Także zamknięte']]} /></div>
    <div className="card tw"><table className="cards"><thead><tr><th>Ocena</th><th>Ryzyko</th><th>Jak zapobiegamy</th><th>Odpowiada</th><th>Termin</th><th>Status</th></tr></thead><tbody>{rows.map((r) => { const s = riskScore(r)
      return <tr key={r.id} className="click" onClick={() => go(`p/${projectId}/alerty/${r.id}`)}><td><Badge tone={riskTone(s)}>{s ? `${s} (${r.probability}×${r.impact})` : 'Nieocenione'}</Badge></td><td><button className="btn link">{r.title}</button><div className="sub">{r.description?.slice(0, 120)}</div></td><td className="small">{r.mitigation}</td><td>{r.assignee_id ? personName(r.assignee_id) : ''}</td><td className={'num nowrap' + (r.due_date && r.due_date < today() && r.status !== 'zamknieta' ? ' danger' : '')}>{r.due_date && fmt(r.due_date)}</td><td><Badge tone={STATUS_TONE[r.status]}>{ISSUE_STATUS[r.status]}</Badge></td></tr> })}</tbody></table>
      {!rows.length && <Empty title="Rejestr ryzyk jest pusty">Wpisz, co może pójść źle, jak bardzo zaboli i co z tym robimy.</Empty>}</div>
    <p className="small muted" style={{ marginTop: 10 }}>Ocena to prawdopodobieństwo razy skutek, każde w skali 1–5. Waga „{WEIGHTS[4]}” dodatkowo wymaga osoby odpowiedzialnej.</p></>
}
