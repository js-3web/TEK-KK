// Rozliczenie: podwykonawca, jego umowy, faktury i ile jeszcze zostało.
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, Download, Plus } from 'lucide-react'
import { useMemo, useState } from 'react'
import { exportCsv } from '../lib/csv'
import { fmt, fmtRange, money, today } from '../lib/dates'
import { CONTRACT_KINDS, CONTRACT_STATUS, INVOICE_STATUS } from '../lib/labels'
import { useLevel, useProject } from '../lib/session'
import { pctText, settle, settleContract, type ContractSettle, type PartySettle } from '../lib/settle'
import { useRows } from '../lib/store'
import type { Contract, Invoice } from '../lib/types'
import { Badge, Chips, Empty, go, hits, plural, useStored, type Tone } from '../ui/ui'

const INV_TONE: Record<Invoice['status'], Tone> = { do_sprawdzenia: 'warn', zgodna: 'ok', rozbieznosc: 'crit' }
const nameOf = (c: Contract) => c.number || c.subject || 'Umowa bez numeru'

function Bar({ billed, over }: { billed: number | null; over: boolean }) {
  return <span className={'meter' + (over ? ' over' : '')} role="img" aria-label={`Zafakturowano ${pctText(billed)}`}><i style={{ width: `${Math.max(0, Math.min(100, billed ?? 0))}%` }} /></span>
}
const Sum = ({ l, v, s, tone }: { l: string; v: string; s?: string; tone?: string }) => <div className="sum"><span className="small muted">{l}</span><b className={'num ' + (tone ?? '')}>{v}</b>{s && <span className="small muted num">{s}</span>}</div>

/** Cała umowa: wartość z aneksami, faktury po kolei i reszta po każdej z nich. */
export function ContractSettlement({ s, projectId, onAdd, head = true }: { s: ContractSettle; projectId: string; onAdd?: (c: Contract) => void; head?: boolean }) {
  const c = s.contract, cur = c.currency, over = s.left < -1, priced = c.value_net !== null
  const later = s.annexes.filter((a) => a.status !== 'rozwiazana' && !['podpisana', 'zakonczona'].includes(a.status))
  return (
    <div className="stack">
      {head && <div className="row wrap"><b className="grow" style={{ minWidth: 180 }}>{nameOf(c)}<span className="small muted" style={{ display: 'block', fontWeight: 400 }}>{[CONTRACT_KINDS[c.kind], c.number ? c.subject : null, fmtRange(c.start_date, c.end_date)].filter(Boolean).join(', ')}</span></b>
        {!s.signed && <Badge tone="warn" icon={AlertTriangle}>{c.confirmed === false ? 'Do sprawdzenia, nie liczę do sumy' : `${CONTRACT_STATUS[c.status]}, nie liczę do sumy`}</Badge>}
        <button className="btn sm" onClick={() => go(`p/${projectId}/umowy/${c.id}`)}>Otwórz umowę</button>{onAdd && <button className="btn sm" onClick={() => onAdd(c)}><Plus />Faktura</button>}</div>}
      <div className="sums">
        <Sum l={s.annexNet ? 'Umowa z aneksami' : 'Wartość umowy'} v={priced ? money(s.total, cur) : 'nie wpisano'} s={s.annexNet ? `umowa ${money(s.base, cur)}, aneksy ${money(s.annexNet, cur)}` : undefined} />
        <Sum l="Zafakturowano" v={money(s.billed, cur)} s={pctText(s.billedPct)} />
        <Sum l={over ? 'Przekroczono o' : 'Zostało'} v={priced ? money(Math.abs(s.left), cur) : '–'} s={priced ? pctText(s.leftPct === null ? null : Math.abs(s.leftPct)) : undefined} tone={over ? 'danger' : ''} />
      </div>
      {priced && <Bar billed={s.billedPct} over={over} />}
      {later.length > 0 && <span className="small muted">Aneksy jeszcze niepodpisane: {later.map((a) => `${a.number || 'aneks'} (${money(a.value_net, cur)})`).join(', ')}.</span>}
      {s.steps.length > 0 && <div className="tw"><table className="cards"><thead><tr><th>Faktura</th><th>Data</th><th className="right">Netto</th><th className="right">Część umowy</th><th className="right">Zostało po niej</th><th>Status</th></tr></thead>
        <tbody>{s.steps.map(({ invoice: i, pct, left, leftPct }) => <tr key={i.id} className="click" onClick={() => go(`p/${projectId}/faktury/${i.id}`)}>
          <td><button className="btn link">{i.number}</button>{i.kind.startsWith('KOR') && <div className="sub">korekta</div>}</td><td className="num nowrap" data-l="Data">{fmt(i.issue_date)}</td>
          <td className="right num nowrap" data-l="Netto">{money(i.net, i.currency)}</td><td className="right num nowrap" data-l="Część umowy">{pctText(pct)}</td>
          <td className="right num nowrap" data-l="Zostało po niej">{left === null ? '–' : <span className={left < -1 ? 'danger strong' : ''}>{money(left, cur)}<span className="sub"> {pctText(leftPct)}</span></span>}</td>
          <td><Badge tone={INV_TONE[i.status]} icon={i.status === 'zgodna' ? CheckCircle2 : AlertTriangle}>{INVOICE_STATUS[i.status]}</Badge></td></tr>)}</tbody></table></div>}
      {!s.steps.length && <span className="small muted">Do tej umowy nie ma jeszcze faktur.</span>}
      {s.foreign.length > 0 && <div className="note warn">Faktury w innej walucie niż umowa, nie liczę ich: {s.foreign.map((i) => `${i.number} (${money(i.net, i.currency)})`).join(', ')}.</div>}
      {c.retention_pct ? <span className="small muted">Kaucja według umowy: {String(c.retention_pct).replace('.', ',')}%. Kwoty wyżej jej nie odejmują.</span> : null}
    </div>
  )
}
/** Ta sama karta w oknie umowy. */
export function ContractSettlementTab({ c }: { c: Contract }) {
  const all = useRows('contracts', (x) => x.project_id === c.project_id, [c.project_id]), invoices = useRows('invoices', (i) => i.project_id === c.project_id, [c.project_id])
  return <ContractSettlement s={settleContract(c, all, invoices)} projectId={c.project_id} head={false} />
}

function Party({ p, open, onToggle, projectId, onAdd }: { p: PartySettle; open: boolean; onToggle: () => void; projectId: string; onAdd?: (c: Contract) => void }) {
  const over = p.left < -1, n = p.contracts.reduce((s, c) => s + c.steps.length + c.foreign.length, 0) + p.loose.length
  return (
    <div className="card party">
      <button className="phead" aria-expanded={open} onClick={onToggle}>
        {open ? <ChevronDown size={18} className="muted" /> : <ChevronRight size={18} className="muted" />}
        <span className="grow"><b className="pname">{p.name}</b><span className="small muted">{[plural(p.contracts.length, 'umowa', 'umowy', 'umów'), plural(n, 'faktura', 'faktury', 'faktur')].join(', ')}</span></span>
        {p.total > 0 ? <><span className="pnum"><span className="small muted">Umowy</span><b className="num">{money(p.total)}</b></span><span className="pnum"><span className="small muted">Zafakturowano</span><b className="num">{money(p.billed)}</b></span><span className="pnum last"><span className="small muted">{over ? 'Przekroczono o' : 'Zostało'}</span><b className={'num ' + (over ? 'danger' : '')}>{money(Math.abs(p.left))}</b></span><b className={'ppct num ' + (over ? 'danger' : '')}>{pctText(p.leftPct === null ? null : Math.abs(p.leftPct))}</b></> : <Badge tone="warn" icon={AlertTriangle}>{!p.contracts.length ? 'Faktury bez umowy' : p.contracts.some((c) => c.contract.confirmed === false) ? 'Umowa do zatwierdzenia' : 'Brak podpisanej umowy'}</Badge>}
        {p.total > 0 && <Bar billed={p.billedPct} over={over} />}
      </button>
      {open && <div className="pbody">
        {p.contracts.map((c) => <section key={c.contract.id}><ContractSettlement s={c} projectId={projectId} onAdd={onAdd} /></section>)}
        {p.loose.length > 0 && <section className="stack s"><div className="row wrap"><b className="grow">Faktury bez wskazanej umowy</b><Badge tone="warn" icon={AlertTriangle}>{money(p.looseNet)} poza rozliczeniem</Badge></div><span className="small muted">Otwórz fakturę i wybierz umowę. Od razu wejdzie do rozliczenia.</span>
          {p.loose.map((i) => <button key={i.id} className="li flat" onClick={() => go(`p/${projectId}/faktury/${i.id}`)}><span className="grow"><span className="t">{i.number}</span><span className="s">{fmt(i.issue_date)}</span></span><span className="num nowrap">{money(i.net, i.currency)}</span></button>)}</section>}
      </div>}
    </div>
  )
}

export function SettlementView({ projectId, onAdd }: { projectId: string; onAdd?: (c: Contract) => void }) {
  const project = useProject(projectId), lvl = useLevel(projectId)
  const contracts = useRows('contracts', (c) => c.project_id === projectId, [projectId]), invoices = useRows('invoices', (i) => i.project_id === projectId, [projectId]), companies = useRows('companies')
  const [dir, setDir] = useStored<'koszt' | 'przychod'>('rozliczenie-kierunek', 'koszt'), [text, setText] = useState(''), [show, setShow] = useState(''), [open, setOpen] = useState<Set<string>>(new Set())
  const all = useMemo(() => settle(dir, contracts, invoices, companies), [dir, contracts, invoices, companies])
  const rows = all.filter((p) => (!text || hits(text, p.name, p.nip, ...p.contracts.flatMap((c) => [c.contract.number, c.contract.subject, c.contract.branch])))
    && (!show || (show === 'zostalo' ? p.left > 1 : show === 'ponad' ? p.contracts.some((c) => c.contract.value_net !== null && c.left < -1) : p.loose.length > 0 || p.unsignedBilled > 0)))
  const total = rows.reduce((s, p) => s + p.total, 0), billed = rows.reduce((s, p) => s + p.billed, 0), outside = rows.reduce((s, p) => s + p.looseNet + p.unsignedBilled, 0)
  const share = (n: number) => (total > 0 ? pctText((n / total) * 100) : '–')
  const toggle = (k: string) => setOpen((o) => { const n = new Set(o); if (!n.delete(k)) n.add(k); return n })
  const csv = () => exportCsv(`rozliczenie_${project?.code ?? ''}_${today()}.csv`, ['Firma', 'NIP', 'Umowa', 'Przedmiot', 'Status umowy', 'Wartość z aneksami netto', 'Faktura', 'Data faktury', 'Netto', 'Zostało po fakturze', 'Zostało %'],
    rows.flatMap((p) => [...p.contracts.flatMap((c) => { const base = [p.name, p.nip, c.contract.number, c.contract.subject, CONTRACT_STATUS[c.contract.status], c.total]; const pc = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10)
      return c.steps.length ? c.steps.map((x) => [...base, x.invoice.number, x.invoice.issue_date, x.invoice.net, x.left, pc(x.leftPct)]) : [[...base, null, null, null, c.left, pc(c.leftPct)]] }),
    ...p.loose.map((i) => [p.name, p.nip, 'bez umowy', null, null, null, i.number, i.issue_date, i.net, null, null])]))
  return <>
    <div className="filters">
      <Chips label="Kogo dotyczy" v={dir} set={(d) => { setDir(d); setOpen(new Set()) }} items={[['koszt', 'Podwykonawcy'], ['przychod', 'Inwestor']]} />
      <input type="search" placeholder="Firma, numer umowy, branża" aria-label="Szukaj" value={text} onChange={(e) => setText(e.target.value)} />
      <select aria-label="Pokaż" value={show} onChange={(e) => setShow(e.target.value)}><option value="">Wszyscy</option><option value="zostalo">Zostało do zafakturowania</option><option value="ponad">Przekroczona umowa</option><option value="bez">Faktury poza umową</option></select>
      <span className="grow" />{rows.length > 1 && <button className="btn ghost sm" onClick={() => setOpen(open.size ? new Set() : new Set(rows.map((p) => p.key)))}>{open.size ? 'Zwiń wszystkie' : 'Rozwiń wszystkie'}</button>}<button className="btn ghost ico" aria-label="Pobierz do Excela" title="Pobierz do Excela" onClick={csv}><Download /></button>
    </div>
    {rows.length > 0 && <div className="tiles"><div className="card tile"><b className="num amt">{money(total)}</b>podpisane umowy z aneksami</div><div className="card tile"><b className="num amt">{money(billed)}</b>zafakturowano, {share(billed)}</div><div className="card tile"><b className={'num amt ' + (total - billed < -1 ? 'danger' : '')}>{money(total - billed)}</b>zostało, {share(total - billed)}</div>{outside > 0 && <div className="card tile"><b className="num amt danger">{money(outside)}</b>faktury bez podpisanej umowy</div>}</div>}
    <div className="stack">{rows.map((p) => <Party key={p.key} p={p} projectId={projectId} open={open.has(p.key) || rows.length === 1} onToggle={() => toggle(p.key)} onAdd={lvl('faktury') === 2 ? onAdd : undefined} />)}</div>
    {!rows.length && <div className="card"><Empty title={all.length ? 'Nic nie pasuje do filtrów' : dir === 'koszt' ? 'Nie ma jeszcze umów z podwykonawcami' : 'Nie ma jeszcze umowy z inwestorem'} action={!all.length && <button className="btn" onClick={() => go(`p/${projectId}/umowy`)}>Otwórz umowy</button>}>{!all.length && 'Dodaj umowę w ewidencji, a faktury dopasują się do niej po NIP.'}</Empty></div>}
    {rows.length > 0 && <p className="small muted" style={{ marginTop: 10 }}>Kwoty netto. „Zostało” oznacza kwotę jeszcze niezafakturowaną, a nie niezapłaconą.</p>}
  </>
}
