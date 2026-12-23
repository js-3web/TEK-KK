import { AlertTriangle, CheckCircle2, Download, FileUp, Link2, Plus, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { fmt, fmtRange, money, MONTHS, today } from '../lib/dates'
import { downloadFile, storeFile } from '../lib/files'
import { toDate, toNumber, toText, type FieldDef } from '../lib/importers'
import { digits, matchInvoice, normNumber, parseKsef, type Match, type ParsedInvoice } from '../lib/ksef'
import { DIRECTIONS, INVOICE_STATUS } from '../lib/labels'
import { useLevel, useMe, useProject } from '../lib/session'
import { invoicesStatement, planStatement } from '../lib/statements'
import { getRows, insert, remove, removeMany, saveMany, update, useRow, useRows } from '../lib/store'
import type { AccountingRow, Contract, Invoice } from '../lib/types'
import { ExportButtons } from '../ui/exportbtns'
import { ImportWizard } from '../ui/importwizard'
import { Area, Badge, Chips, confirmAsk, DateIn, Drop, Empty, F, FormModal, go, hits, Num, plural, Sel, Tabs, toast, Txt, useForm, useRoute, useStored, type Tone } from '../ui/ui'
import { contractName } from './contracts'
import { SettlementView } from './settlement'

const TONE: Record<Invoice['status'], Tone> = { do_sprawdzenia: 'warn', zgodna: 'ok', rozbieznosc: 'crit' }
const party = (i: Pick<Invoice, 'direction' | 'seller_name' | 'buyer_name'>) => (i.direction === 'koszt' ? i.seller_name : i.buyer_name) ?? ''
const monthName = (p: string) => `${MONTHS[Number(p.slice(5, 7)) - 1]} ${p.slice(0, 4)}`

export function InvoicesPage({ projectId }: { projectId: string }) {
  const me = useMe(), { seg } = useRoute(), lvl = useLevel(projectId)
  const [stored, setTab] = useStored<'umowy' | 'faktury' | 'plan' | 'ksiegowosc'>('faktury-uklad', 'umowy'), sees = lvl('umowy') > 0, tab = stored === 'umowy' && !sees ? 'faktury' : stored
  const open = useRow('invoices', seg[3]), [xml, setXml] = useState(false), [add, setAdd] = useState<{ contract?: Contract } | null>(null)
  return <>
    <div className="head"><h1>Faktury</h1>{lvl('faktury') === 2 && (tab === 'faktury' || tab === 'umowy') && <><button className="btn" onClick={() => setAdd({})}><Plus />Wpisz ręcznie</button><button className="btn pri" onClick={() => setXml(true)}><FileUp />Wczytaj z KSeF</button></>}</div>
    <Tabs v={tab} set={setTab} items={[sees && ['umowy', 'Podwykonawcy'], ['faktury', 'Lista faktur'], ['plan', 'Plan transz'], me.is_admin && ['ksiegowosc', 'Porównanie z księgowością']]} />
    {tab === 'umowy' ? <SettlementView projectId={projectId} onAdd={(contract) => setAdd({ contract })} /> : tab === 'plan' ? <PlanView projectId={projectId} /> : tab === 'ksiegowosc' && me.is_admin ? <Compare /> : <InvoiceList projectId={projectId} />}
    {open && <InvoiceForm key={open.id} projectId={projectId} inv={open} readOnly={lvl('faktury') < 2} onClose={() => go(`p/${projectId}/faktury`)} />}
    {xml && <ImportXml projectId={projectId} onClose={() => setXml(false)} />}
    {add && <InvoiceForm projectId={projectId} contract={add.contract} onClose={() => setAdd(null)} />}
  </>
}

function InvoiceList({ projectId }: { projectId: string }) {
  const list = useRows('invoices', (i) => i.project_id === projectId, [projectId]), contracts = useRows('contracts')
  const [text, setText] = useState(''), [month, setMonth] = useState(''), [from, setFrom] = useState<string | null>(null), [to, setTo] = useState<string | null>(null), [dir, setDir] = useState<'' | 'koszt' | 'przychod'>(''), [st, setSt] = useState('')
  const rows = list.filter((i) => (month === 'zakres' ? (!from || (i.issue_date ?? '') >= from) && (!to || (!!i.issue_date && i.issue_date <= to)) : !month || i.issue_date?.startsWith(month)) && (!dir || i.direction === dir) && (!st || i.status === st) && (!text || hits(text, i.number, i.seller_name, i.buyer_name, i.note, i.net))).sort((a, b) => (b.issue_date ?? '').localeCompare(a.issue_date ?? ''))
  const sum = (d: string) => rows.filter((i) => i.direction === d).reduce((s, i) => s + Number(i.net ?? 0), 0)
  const project = useProject(projectId), me = useMe()
  const make = () => invoicesStatement(rows, contracts, { project, author: me.full_name, filter: [month === 'zakres' ? fmtRange(from, to) : month && monthName(month), dir && (dir === 'koszt' ? 'kosztowe' : 'sprzedażowe'), st && `status: ${INVOICE_STATUS[st as Invoice['status']].toLowerCase()}`, text && `szukane: ${text}`].filter(Boolean).join(', ') })
  return <>
    <div className="filters">
      <input type="search" placeholder="Numer, firma, kwota" aria-label="Szukaj" value={text} onChange={(e) => setText(e.target.value)} />
      <select aria-label="Miesiąc" value={month} onChange={(e) => setMonth(e.target.value)}><option value="">Wszystkie miesiące</option>{[...new Set(list.map((i) => i.issue_date?.slice(0, 7)).filter(Boolean) as string[])].sort().reverse().map((m) => <option key={m} value={m}>{monthName(m)}</option>)}<option value="zakres">Własny okres…</option></select>
      {month === 'zakres' && <span className="row"><DateIn aria-label="Od" v={from} set={setFrom} /><span className="muted">do</span><DateIn aria-label="Do" v={to} set={setTo} /></span>}
      <select aria-label="Status" value={st} onChange={(e) => setSt(e.target.value)}><option value="">Każdy status</option>{Object.entries(INVOICE_STATUS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      <Chips label="Kierunek" v={dir} set={setDir} items={[['', 'Wszystkie'], ['koszt', 'Kosztowe'], ['przychod', 'Sprzedażowe']]} />
      <span className="grow" /><ExportButtons make={make} disabled={!rows.length} />
    </div>
    <div className="card tw"><table className="cards"><thead><tr><th>Numer</th><th>Kontrahent</th><th>Umowa</th><th>Wystawiona</th><th>Płatność</th><th className="right">Netto</th><th className="right">Brutto</th><th>Status</th></tr></thead>
      <tbody>{rows.map((i) => { const c = contracts.find((x) => x.id === i.contract_id)
        return <tr key={i.id} className="click" onClick={() => go(`p/${projectId}/faktury/${i.id}`)}><td><button className="btn link">{i.number}</button><div className="sub">{i.direction === 'przychod' ? 'Sprzedażowa' : 'Kosztowa'}{i.kind.startsWith('KOR') ? ', korekta' : ''}</div></td><td>{party(i)}</td>
          <td>{c ? <Badge icon={Link2}>{contractName(c).slice(0, 34)}</Badge> : <Badge tone="warn" icon={AlertTriangle}>Bez umowy</Badge>}</td><td className="num nowrap" data-l="Wystawiona">{fmt(i.issue_date)}</td><td className="num nowrap" data-l="Płatność">{i.due_date ? fmt(i.due_date) : ''}</td><td className="right num nowrap" data-l="Netto">{money(i.net, i.currency)}</td><td className="right num nowrap" data-l="Brutto">{money(i.gross, i.currency)}</td><td><Badge tone={TONE[i.status]} icon={i.status === 'zgodna' ? CheckCircle2 : AlertTriangle}>{INVOICE_STATUS[i.status]}</Badge></td></tr> })}</tbody></table>
      {!rows.length && <Empty title={list.length ? 'Nic nie pasuje do filtrów' : 'Nie ma jeszcze faktur'}>{!list.length && 'Wczytaj pliki XML pobrane z KSeF. Aplikacja sama odczyta kwoty i dopasuje umowę po NIP.'}</Empty>}</div>
    {rows.length > 0 && <p className="small muted num" style={{ marginTop: 10 }}>Na liście: sprzedaż {money(sum('przychod'))}, koszty {money(sum('koszt'))} netto.</p>}
  </>
}

// ---------- import z KSeF ----------
interface Up { file: File; inv: ParsedInvoice; m: Match; contractId: string; projectId: string; dup: boolean }
function ImportXml({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const contracts = useRows('contracts'), companies = useRows('companies'), plan = useRows('payment_plan'), invoices = useRows('invoices'), [org] = useRows('org_settings'), projects = useRows('projects')
  const [rows, setRows] = useState<Up[]>([])
  const add = async (files: File[]) => {
    const next = [...rows], used = new Set(next.map((r) => r.m.plan?.id).filter(Boolean))
    for (const file of files) {
      try {
        const inv = parseKsef(await file.text(), file.name)
        const dup = [...invoices, ...next.map((r) => r.inv)].some((i) => normNumber(i.number) === normNumber(inv.number) && digits(i.seller_nip) === digits(inv.seller_nip))
        const m = matchInvoice(inv, org?.nip ?? '', contracts, companies, plan.filter((p) => !used.has(p.id)), invoices)
        if (m.plan && !dup) used.add(m.plan.id)
        next.push({ file, inv, m, contractId: m.contract?.id ?? '', projectId: m.contract?.project_id ?? projectId, dup })
      } catch (e) { toast(`${file.name}: ${(e as Error).message}`, true) }
    }
    setRows(next)
  }
  const fresh = rows.filter((r) => !r.dup)
  const save = async () => {
    for (const r of fresh) {
      const s = await storeFile(r.file, r.projectId, 'faktury')
      const sure = !!r.m.plan && r.m.plan.contract_id === r.contractId
      const id = insert('invoices', { ...r.inv, project_id: r.projectId, direction: r.m.direction, contract_id: r.contractId || null, status: sure ? 'zgodna' : 'do_sprawdzenia', file_path: s.file_path, note: sure ? `Zgodna z planem: ${r.m.plan!.name}` : null })
      if (sure) update('payment_plan', r.m.plan!.id, { invoice_id: id })
    }
    toast(`Wczytano ${plural(fresh.length, 'fakturę', 'faktury', 'faktur')}`); onClose()
  }
  return (
    <FormModal title="Wczytaj faktury z KSeF" w={940} onClose={onClose} disabled={!fresh.length} save={fresh.length ? `Zapisz ${fresh.length}` : 'Zapisz'} onSave={save}>
      <div className="stack">
        <Drop accept=".xml" onFiles={(f) => void add(f)}><b>Przeciągnij pliki XML pobrane z KSeF</b><div className="small">Możesz wskazać wiele naraz, na przykład cały miesiąc</div></Drop>
        {!org?.nip && <div className="note warn">Wpisz NIP firmy w Administracji, zakładka Firma. Bez niego każdą fakturę uznam za kosztową.</div>}
        {rows.map((r, i) => <div key={i} className="card pad stack s" style={r.dup ? { opacity: 0.6 } : undefined}>
          <div className="row wrap"><b className="grow">{r.inv.number}</b><Badge>{DIRECTIONS[r.m.direction]}</Badge><b className="num">{money(r.inv.net, r.inv.currency)} netto</b></div>
          <div className="small muted">{r.m.direction === 'koszt' ? r.inv.seller_name : r.inv.buyer_name}, {fmt(r.inv.issue_date)}{r.inv.kind.startsWith('KOR') ? ', korekta' : ''}</div>
          {r.dup ? <div className="note">Ta faktura już jest w ewidencji, pomijam ją.</div> : <div className="row wrap"><Badge tone={r.m.plan ? 'ok' : r.m.contract ? 'info' : 'warn'} icon={r.m.contract ? CheckCircle2 : AlertTriangle}>{r.m.plan ? `Pasuje: ${r.m.plan.name}` : r.m.reason}</Badge><span className="grow" style={{ minWidth: 220 }}><Sel aria-label="Umowa" v={r.contractId} set={(x) => setRows((q) => q.map((y, k) => (k === i ? { ...y, contractId: x, projectId: contracts.find((c) => c.id === x)?.project_id ?? projectId } : y)))} opts={contracts.filter((c) => c.direction === r.m.direction && c.kind !== 'aneks').map((c) => [c.id, `${contractName(c)}, ${companies.find((q) => q.id === c.company_id)?.name ?? ''}${projects.length > 1 ? ` (${projects.find((p) => p.id === c.project_id)?.code})` : ''}`] as const)} empty="Bez umowy" /></span></div>}
        </div>)}
      </div>
    </FormModal>
  )
}

function InvoiceForm({ projectId, inv, contract, readOnly, onClose }: { projectId: string; inv?: Invoice; contract?: Contract; readOnly?: boolean; onClose: () => void }) {
  const me = useMe(), contracts = useRows('contracts', (c) => c.project_id === projectId && c.kind !== 'aneks', [projectId]), companies = useRows('companies'), plan = useRows('payment_plan', (p) => p.project_id === projectId, [projectId]), projects = useRows('projects')
  const fromContract = (c?: Contract): Partial<Invoice> => { if (!c) return {}; const k = companies.find((x) => x.id === c.company_id), who = { name: k?.name ?? null, nip: k?.nip ?? null }; return { contract_id: c.id, direction: c.direction, currency: c.currency, ...(c.direction === 'koszt' ? { seller_name: who.name, seller_nip: who.nip } : { buyer_name: who.name, buyer_nip: who.nip }) } }
  const [v, set] = useForm<Partial<Invoice>>(inv ?? { direction: 'koszt', number: '', issue_date: today(), due_date: null, net: null, vat: null, gross: null, contract_id: null, status: 'do_sprawdzenia', kind: 'VAT', currency: 'PLN', source: 'reczna', seller_name: null, seller_nip: null, buyer_name: null, buyer_nip: null, note: null, project_id: projectId, ...fromContract(contract) })
  const linked = plan.find((p) => p.invoice_id === inv?.id), [planId, setPlanId] = useState(linked?.id ?? '')
  const net = (n: number | null) => set(n === null ? { net: n } : { net: n, vat: Math.round(n * 23) / 100, gross: Math.round(n * 123) / 100 })
  const pickContract = (id: string) => { setPlanId(''); set({ contract_id: id || null, ...(inv ? {} : fromContract(contracts.find((x) => x.id === id))) }) }
  const side = v.direction === 'koszt' ? 'seller' : 'buyer'
  const save = () => {
    if (!v.number?.trim()) throw new Error('Wpisz numer faktury')
    if (!inv && getRows('invoices').some((i) => normNumber(i.number) === normNumber(v.number!) && digits(i.seller_nip) === digits(v.seller_nip))) throw new Error('Faktura o tym numerze od tego sprzedawcy już jest')
    const id = inv?.id ?? insert('invoices', { ...v, number: v.number.trim() })
    if (inv) update('invoices', inv.id, v)
    if (linked && linked.id !== planId) update('payment_plan', linked.id, { invoice_id: null })
    if (planId && planId !== linked?.id) update('payment_plan', planId, { invoice_id: id })
    toast('Zapisano'); onClose()
  }
  const ro = !!readOnly || inv?.source === 'ksef'
  return (
    <FormModal title={inv ? `Faktura ${inv.number}` : 'Nowa faktura'} w={680} onClose={onClose} onSave={save} disabled={readOnly} extra={inv && <>{inv.file_path && <button className="btn" onClick={() => void downloadFile(inv.file_path!, `${inv.number.replace(/[\\/]/g, '-')}.xml`).catch((e: Error) => toast(e.message, true))}><Download />Plik XML</button>}{me.is_admin && <button className="btn ghost del" onClick={async () => { if (await confirmAsk('Usunąć fakturę z ewidencji?', inv.number)) { onClose(); remove('invoices', inv.id) } }}><Trash2 />Usuń</button>}</>}>
      <div className="fg keep">
        <F l="Umowa" w2><Sel disabled={readOnly} v={v.contract_id} set={pickContract} opts={contracts.map((c) => [c.id, `${contractName(c)}, ${companies.find((q) => q.id === c.company_id)?.name ?? ''}`] as const)} empty="Bez umowy" /></F>
        {v.contract_id && plan.some((p) => p.contract_id === v.contract_id) && <F l="Transza z planu" w2><Sel disabled={readOnly} v={planId} set={setPlanId} opts={plan.filter((p) => p.contract_id === v.contract_id && (!p.invoice_id || p.id === linked?.id)).map((p) => [p.id, `${p.name}, ${fmt(p.planned_date)}, ${money(p.amount_net)}`] as const)} empty="Niepowiązana" /></F>}
        <F l="Numer"><Txt disabled={ro} v={v.number} set={(number) => set({ number })} /></F><F l="Kierunek"><Sel disabled={ro} v={v.direction} set={(direction) => set({ direction })} opts={DIRECTIONS} /></F>
        <F l={v.direction === 'koszt' ? 'Sprzedawca' : 'Nabywca'}><Txt disabled={ro} v={v[`${side}_name`]} set={(x) => set({ [`${side}_name`]: x || null })} /></F><F l="NIP"><Txt disabled={ro} v={v[`${side}_nip`]} set={(x) => set({ [`${side}_nip`]: digits(x) || null })} /></F>
        <F l="Data wystawienia"><DateIn disabled={ro} v={v.issue_date} set={(issue_date) => set({ issue_date })} /></F><F l="Termin płatności"><DateIn disabled={readOnly} v={v.due_date} set={(due_date) => set({ due_date })} /></F>
        <F l="Netto" hint={inv ? undefined : 'VAT 23% wyliczę'}><Num disabled={ro} v={v.net} set={(n) => (inv ? set({ net: n }) : net(n))} /></F><F l="VAT"><Num disabled={ro} v={v.vat} set={(vat) => set({ vat })} /></F><F l="Brutto"><Num disabled={ro} v={v.gross} set={(gross) => set({ gross })} /></F>
        <F l="Status"><Sel disabled={readOnly} v={v.status} set={(status) => set({ status })} opts={INVOICE_STATUS} /></F>
        {me.is_admin && projects.length > 1 && <F l="Projekt"><Sel v={v.project_id} set={(x) => set({ project_id: x, contract_id: null })} opts={projects.map((p) => [p.id, p.name] as const)} /></F>}
        <F l="Uwagi" w2><Area disabled={readOnly} v={v.note} set={(x) => set({ note: x || null })} /></F>
      </div>
      {inv?.ksef_number && <p className="small muted" style={{ marginTop: 8 }}>Numer KSeF: {inv.ksef_number}</p>}
    </FormModal>
  )
}

// ---------- plan transz całego projektu ----------
function PlanView({ projectId }: { projectId: string }) {
  const plan = useRows('payment_plan', (p) => p.project_id === projectId && !p.skipped, [projectId]).sort((a, b) => a.planned_date.localeCompare(b.planned_date))
  const contracts = useRows('contracts'), companies = useRows('companies'), invoices = useRows('invoices')
  const [dir, setDir] = useState<'' | 'koszt' | 'przychod'>(''), project = useProject(projectId), me = useMe()
  const rows = plan.map((p) => ({ p, c: contracts.find((c) => c.id === p.contract_id), i: invoices.find((i) => i.id === p.invoice_id) })).filter((r) => r.c && (!dir || r.c.direction === dir))
  const months = [...new Set(rows.map((r) => r.p.planned_date.slice(0, 7)))]
  if (!plan.length) return <div className="card"><Empty title="Nie ma planu transz">Wpisz transze w karcie umowy, zakładka „Plan transz”. Wtedy zobaczysz tu, której faktury brakuje.</Empty></div>
  return <><div className="filters"><Chips label="Kierunek" v={dir} set={setDir} items={[['', 'Wszystkie'], ['koszt', 'Od podwykonawców'], ['przychod', 'Do inwestora']]} /><span className="grow" /><ExportButtons disabled={!rows.length} make={() => planStatement(rows.map((r) => ({ ...r, firm: companies.find((x) => x.id === r.c!.company_id)?.name ?? '' })), { project, author: me.full_name, filter: dir && (dir === 'koszt' ? 'od podwykonawców' : 'do inwestora') })} /></div>
    {months.map((m) => { const list = rows.filter((r) => r.p.planned_date.startsWith(m)), s = (d: string) => list.filter((r) => r.c!.direction === d).reduce((x, r) => x + Number(r.p.amount_net), 0)
      return <div className="card" key={m} style={{ marginBottom: 14 }}><div className="ch"><h2>{monthName(m)}</h2><span className="small muted num">{s('przychod') > 0 && `wystawiamy ${money(s('przychod'))}`}{s('przychod') > 0 && s('koszt') > 0 && ', '}{s('koszt') > 0 && `otrzymujemy ${money(s('koszt'))}`}</span></div>
        {list.map(({ p, c, i }) => <button key={p.id} className="li" onClick={() => go(i ? `p/${projectId}/faktury/${i.id}` : `p/${projectId}/umowy/${c!.id}`)}><span className="grow"><span className="t">{companies.find((x) => x.id === c!.company_id)?.name ?? contractName(c)}, {p.name.toLowerCase()}</span><span className="s">{contractName(c)}, {fmt(p.planned_date)}</span></span><span className="num nowrap">{money(p.amount_net)}</span>{i ? <Badge tone="ok" icon={CheckCircle2}>{i.number}</Badge> : p.planned_date < today() ? <Badge tone="crit" icon={AlertTriangle}>Brak faktury</Badge> : <Badge>Oczekuje</Badge>}</button>)}</div> })}</>
}

// ---------- porównanie z księgowością ----------
const ACC_FIELDS: FieldDef[] = [
  { key: 'number', label: 'Numer faktury', words: ['numer faktury', 'nr faktury', 'numer dokumentu', 'nr dokumentu', 'dokument', 'numer', 'nr dok', 'faktura'], required: true }, { key: 'gross', label: 'Kwota brutto', words: ['brutto', 'kwota brutto', 'wartosc brutto', 'razem', 'kwota'], required: true },
  { key: 'nip', label: 'NIP', words: ['nip'] }, { key: 'name', label: 'Kontrahent', words: ['kontrahent', 'nazwa', 'firma', 'sprzedawca', 'nabywca'] }, { key: 'date', label: 'Data wystawienia', words: ['data wystawienia', 'data dokumentu', 'data'] },
]
export interface CompareResult { ok: number; amount: { i: Invoice; a: AccountingRow }[]; onlyBooks: AccountingRow[]; onlyApp: Invoice[] }
export function compareBooks(inv: Invoice[], acc: AccountingRow[]): CompareResult {
  const left = [...inv], out: CompareResult = { ok: 0, amount: [], onlyBooks: [], onlyApp: [] }
  for (const a of acc) {
    const other = (i: Invoice) => digits(i.direction === 'koszt' ? i.seller_nip : i.buyer_nip)
    const k = left.findIndex((i) => normNumber(i.number) === normNumber(a.number) && (!digits(a.nip) || !other(i) || other(i) === digits(a.nip)))
    if (k < 0) { out.onlyBooks.push(a); continue }
    const [i] = left.splice(k, 1)
    if (a.gross !== null && i.gross !== null && Math.abs(Number(a.gross) - Number(i.gross)) > 0.01) out.amount.push({ i, a })
    else out.ok++
  }
  out.onlyApp = left
  return out
}
function Compare() {
  const invoices = useRows('invoices'), acc = useRows('accounting_rows')
  const [period, setPeriod] = useState(() => { const t = today().slice(0, 7); const [y, m] = t.split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}` })
  const [dir, setDir] = useStored<'koszt' | 'przychod'>('ksiegowosc-kierunek', 'koszt'), [imp, setImp] = useState(false)
  const rows = acc.filter((a) => a.period === period && a.direction === dir), mine = invoices.filter((i) => i.issue_date?.startsWith(period) && i.direction === dir)
  const r = useMemo(() => compareBooks(mine, rows), [mine, rows])
  const block = (title: string, hint: string, children: React.ReactNode[], tone: string) => children.length > 0 && <div className="card" style={{ marginBottom: 14 }}><div className="ch"><AlertTriangle size={18} className={tone} /><h2>{title} ({children.length})</h2></div><p className="small muted" style={{ padding: '10px 18px 0' }}>{hint}</p>{children}</div>
  return <>
    <div className="filters"><input type="month" aria-label="Miesiąc" value={period} onChange={(e) => e.target.value && setPeriod(e.target.value)} /><Chips label="Kierunek" v={dir} set={setDir} items={[['koszt', 'Kosztowe'], ['przychod', 'Sprzedażowe']]} /><span className="grow" /><button className="btn pri" onClick={() => setImp(true)}><FileUp />Wczytaj zestawienie z księgowości</button></div>
    {!rows.length ? <div className="card"><Empty title={`Brak zestawienia za ${monthName(period)}`}>Poproś księgowość o listę faktur za miesiąc w Excelu (numer, kwota brutto, najlepiej też NIP). Porównam ją z ewidencją: {mine.length} faktur w tym miesiącu.</Empty></div> : <>
      <div className="tiles"><div className="card tile"><b className="good">{r.ok}</b>zgodnych</div><div className="card tile"><b className={r.amount.length ? 'danger' : ''}>{r.amount.length}</b>różna kwota</div><div className="card tile"><b className={r.onlyBooks.length ? 'danger' : ''}>{r.onlyBooks.length}</b>tylko w księgowości</div><div className="card tile"><b className={r.onlyApp.length ? 'danger' : ''}>{r.onlyApp.length}</b>tylko w aplikacji</div></div>
      {block('Różna kwota brutto', 'Ten sam numer, inna kwota. Sprawdź, czy nie zaksięgowano korekty albo innej waluty.', r.amount.map(({ i, a }) => <div className="li" key={i.id}><span className="grow"><span className="t">{i.number}</span><span className="s">{party(i)}</span></span><span className="num small">u nas {money(i.gross)}<br />w księgowości {money(a.gross)}</span></div>), 'danger')}
      {block('Tylko w księgowości', 'Księgowość ma fakturę, której nie ma w aplikacji. Może dotyczyć innego kosztu firmy albo nie została wczytana.', r.onlyBooks.map((a) => <div className="li" key={a.id}><span className="grow"><span className="t">{a.number}</span><span className="s">{a.name} {a.nip}</span></span><span className="num">{money(a.gross)}</span></div>), 'danger')}
      {block('Tylko w aplikacji', 'Faktura jest u nas, a księgowość jej nie wykazała w tym miesiącu.', r.onlyApp.map((i) => <div className="li" key={i.id}><span className="grow"><span className="t">{i.number}</span><span className="s">{party(i)}, {fmt(i.issue_date)}</span></span><span className="num">{money(i.gross)}</span></div>), 'danger')}
      {!r.amount.length && !r.onlyBooks.length && !r.onlyApp.length && <div className="note">Wszystko się zgadza.</div>}
      <button className="btn ghost sm del" onClick={async () => { if (await confirmAsk('Usunąć wczytane zestawienie?', `${monthName(period)}, ${DIRECTIONS[dir].toLowerCase()}. Ewidencja faktur zostaje bez zmian.`)) removeMany('accounting_rows', rows.map((x) => x.id)) }}><Trash2 />Usuń zestawienie za ten miesiąc</button></>}
    {imp && <ImportWizard title={`Zestawienie: ${monthName(period)}, ${DIRECTIONS[dir].toLowerCase()}`} fields={ACC_FIELDS} hint="Excel (.xlsx) lub CSV z programu księgowego" onClose={() => setImp(false)} onRows={(list) => {
      removeMany('accounting_rows', rows.map((x) => x.id))
      const out = list.map((x) => ({ id: crypto.randomUUID(), period, direction: dir, number: toText(x.number), nip: digits(toText(x.nip)) || null, name: toText(x.name) || null, issue_date: toDate(x.date), gross: toNumber(x.gross) })).filter((x) => x.gross !== null)
      saveMany('accounting_rows', out); toast(`Wczytano ${plural(out.length, 'pozycję', 'pozycje', 'pozycji')}`)
    }} />}
  </>
}
