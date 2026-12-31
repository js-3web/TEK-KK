import { AlertTriangle, CheckCircle2, Download, FileSignature, FileUp, Plus, Sparkles, Trash2, Upload } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { exportCsv } from '../lib/csv'
import { diffDays, fmt, fmtRange, money, today } from '../lib/dates'
import { downloadFile, ext, loadFile, saveBlob, storeFile } from '../lib/files'
import { BRANCHES, CONTRACT_KINDS, CONTRACT_STATUS, DIRECTIONS } from '../lib/labels'
import { digits, nipValid } from '../lib/ksef'
import { isSigned } from '../lib/scope'
import { isOpenAlert, useAlerts, useAnyLevel, useLevel, useMe, useProject } from '../lib/session'
import { getRows, insert, remove, removeMany, saveMany, update, useRow, useRows } from '../lib/store'
import type { Company, Contract, ContractStatus, ContractTemplate, PlanRow } from '../lib/types'
import { ContractSettlementTab } from './settlement'
import { AiJobForm } from '../ui/aijob'
import { addAttachments, Attachments } from '../ui/files'
import { FirmExport, FirmImport } from '../ui/firms'
import { Area, Badge, BranchList, confirmAsk, DateIn, Drop, Empty, F, FormModal, go, hits, Modal, Num, plural, Sel, Tabs, toast, Txt, useForm, useRoute, useStored, type Tone } from '../ui/ui'

export const CONTRACT_TONE: Record<ContractStatus, Tone> = { do_przygotowania: 'org', w_przygotowaniu: 'info', wyslana: 'warn', podpisana: 'ok', zakonczona: '', rozwiazana: '' }
export const contractName = (c: Contract | undefined) => (c ? c.number || c.subject || 'Umowa bez numeru' : '')

export function ContractsPage({ projectId }: { projectId: string }) {
  const { seg } = useRoute(), lvl = useLevel(projectId), me = useMe()
  const [tab, setTab] = useStored<'umowy' | 'kontrahenci' | 'wzory'>('umowy-widok', 'umowy'), [add, setAdd] = useState(false), [ai, setAi] = useState(false)
  return (
    <>
      <div className="head"><h1>Umowy i zlecenia</h1>{me.is_admin && tab !== 'wzory' && <button className="btn" title="Claude odczyta pliki i sam uzupełni bazę" onClick={() => setAi(true)}><Sparkles />Z plików przez Claude</button>}{tab === 'umowy' && lvl('umowy') === 2 && <button className="btn pri" onClick={() => setAdd(true)}><Plus />Umowa lub zlecenie</button>}</div>
      <Tabs v={tab} set={setTab} items={[['umowy', 'Ewidencja'], ['kontrahenci', 'Kontrahenci'], ['wzory', 'Wzory umów']]} />
      {tab === 'umowy' ? <Register projectId={projectId} /> : tab === 'kontrahenci' ? <Companies /> : <Templates />}
      {seg[3] && <ContractDrawer key={seg[3]} id={seg[3]} onClose={() => go(`p/${projectId}/umowy`)} />}
      {add && <NewContract projectId={projectId} onClose={() => setAdd(false)} />}
      {ai && <AiJobForm fixed kind={tab === 'kontrahenci' ? 'kontrahenci' : 'umowy_pliki'} projectId={projectId} onClose={() => setAi(false)} />}
    </>
  )
}

function Register({ projectId }: { projectId: string }) {
  const lvl = useLevel(projectId), project = useProject(projectId)
  const list = useRows('contracts', (c) => c.project_id === projectId, [projectId])
  const companies = useRows('companies'), invoices = useRows('invoices', (i) => i.project_id === projectId, [projectId])
  const alerts = useAlerts(projectId).filter((a) => a.kind === 'umowa' && a.key !== 'ai_umowy' && isOpenAlert(a)), fresh = list.filter((c) => c.confirmed === false)
  const [text, setText] = useState(''), [st, setSt] = useState(''), [dir, setDir] = useState('')
  const edit = lvl('umowy') === 2, seeInv = lvl('faktury') > 0
  const co = (c: Contract) => companies.find((x) => x.id === c.company_id)?.name
  const rows = list.filter((c) => (!st || c.status === st) && (!dir || c.direction === dir) && (!text || hits(text, c.number, c.subject, co(c), c.branch)))
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
  const billed = (c: Contract) => invoices.filter((i) => i.contract_id === c.id).reduce((s, i) => s + Number(i.net ?? 0), 0)
  const total = (c: Contract) => Number(c.value_net ?? 0) + list.filter((a) => a.parent_id === c.id && isSigned(a)).reduce((s, a) => s + Number(a.value_net ?? 0), 0)
  const sums = (['przychod', 'koszt'] as const).map((d) => [d, list.filter((c) => c.direction === d && isSigned(c)).reduce((s, c) => s + Number(c.value_net ?? 0), 0)] as const)
  const csv = () => exportCsv(`umowy_${project?.code ?? ''}_${today()}.csv`, ['Numer', 'Rodzaj', 'Kierunek', 'Kontrahent', 'Przedmiot', 'Branża', 'Wartość netto', 'Zafakturowano netto', 'Status', 'Wysłana', 'Podpisana', 'Początek', 'Koniec', 'Kaucja %', 'Termin płatności'], rows.map((c) => [c.number, CONTRACT_KINDS[c.kind], DIRECTIONS[c.direction], co(c), c.subject, c.branch, c.value_net, billed(c), CONTRACT_STATUS[c.status], c.sent_date, c.signed_date, c.start_date, c.end_date, c.retention_pct, c.payment_days]))
  return (
    <>
      {fresh.length > 0 && <div className="card" style={{ marginBottom: 14 }}><div className="ch"><Sparkles size={18} style={{ color: 'var(--orange-deep)' }} /><h2>Claude wpisał z plików ({fresh.length}), sprawdź i zatwierdź</h2></div>
        {fresh.map((c) => <button key={c.id} className="li" onClick={() => go(`p/${projectId}/umowy/${c.id}`)}><span className="grow"><span className="t">{contractName(c)}</span><span className="s">{[co(c), c.number ? c.subject : null].filter(Boolean).join(', ')}</span></span><span className="num nowrap">{money(c.value_net, c.currency)}</span><Badge tone="warn">Do sprawdzenia</Badge></button>)}</div>}
      {alerts.length > 0 && <div className="card" style={{ marginBottom: 14 }}><div className="ch"><AlertTriangle size={18} className="danger" /><h2>Wymaga działania ({alerts.length})</h2></div>
        {alerts.slice(0, 6).map((a) => <button key={a.key} className="li" onClick={() => go(a.ref_table === 'contracts' ? `p/${projectId}/umowy/${a.ref_id}` : `p/${projectId}/harmonogram/${a.ref_id}`)}><span className="grow"><span className="t">{a.title}</span><span className="s">{a.detail}</span></span>{edit && a.ref_table === 'scope_items' && <Badge tone="org">Otwórz zakres</Badge>}</button>)}
        {alerts.length > 6 && <button className="li" onClick={() => go(`p/${projectId}/alerty`)}><span className="grow muted">Pokaż wszystkie alerty</span></button>}</div>}
      <div className="filters">
        <input type="search" placeholder="Numer, firma, przedmiot" aria-label="Szukaj" value={text} onChange={(e) => setText(e.target.value)} />
        <select aria-label="Status" value={st} onChange={(e) => setSt(e.target.value)}><option value="">Każdy status</option>{Object.entries(CONTRACT_STATUS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <select aria-label="Kierunek" value={dir} onChange={(e) => setDir(e.target.value)}><option value="">Kosztowe i sprzedażowe</option><option value="koszt">Kosztowe (podwykonawcy)</option><option value="przychod">Sprzedażowe (inwestor)</option></select>
        <span className="grow" /><button className="btn ghost ico" aria-label="Pobierz do Excela" title="Pobierz do Excela" onClick={csv}><Download /></button>
      </div>
      <div className="card tw"><table className="cards"><thead><tr><th>Numer</th><th>Kontrahent i przedmiot</th><th>Status</th><th>Termin</th><th className="right">Wartość netto</th>{seeInv && <th className="right">Zafakturowano</th>}</tr></thead>
        <tbody>{rows.map((c) => { const v = total(c), b = billed(c)
          return <tr key={c.id} className="click" onClick={() => go(`p/${projectId}/umowy/${c.id}`)}>
            <td className="strong nowrap">{c.number || <span className="muted">bez numeru</span>}<div className="sub">{CONTRACT_KINDS[c.kind]}{c.direction === 'przychod' ? ', sprzedażowa' : ''}</div></td>
            <td><button className="btn link">{co(c) ?? 'Kontrahent niewybrany'}</button><div className="sub">{c.subject}</div></td>
            <td>{c.confirmed === false && <><Badge tone="warn" icon={Sparkles}>Do sprawdzenia</Badge>{' '}</>}<Badge tone={CONTRACT_TONE[c.status]} icon={isSigned(c) ? CheckCircle2 : undefined}>{CONTRACT_STATUS[c.status]}</Badge>{c.status === 'wyslana' && c.sent_date && <div className="sub">wysłana {diffDays(today(), c.sent_date)} dni temu</div>}</td>
            <td className="num nowrap">{fmtRange(c.start_date, c.end_date)}</td>
            <td className="right num nowrap" data-l="Wartość netto">{money(c.value_net, c.currency)}{v !== Number(c.value_net ?? 0) && <div className="sub">z aneksami {money(v)}</div>}</td>
            {seeInv && <td className="right num nowrap" data-l="Zafakturowano">{b ? <span className={v && b > v + 1 ? 'danger strong' : ''}>{money(b)}{v ? <span className="sub"> {Math.round((b / v) * 100)}%</span> : ''}</span> : ''}</td>}
          </tr> })}</tbody></table>
        {!rows.length && <Empty title={list.length ? 'Nic nie pasuje do filtrów' : 'Ewidencja jest pusta'}>{!list.length && 'Wpisuj tu każdą umowę i zlecenie, także te dopiero planowane. Przypomnę, gdy roboty ruszą bez podpisu.'}</Empty>}</div>
      {list.some(isSigned) && <p className="small muted num" style={{ marginTop: 10 }}>Podpisane razem z aneksami: sprzedaż {money(sums[0][1])}, koszty {money(sums[1][1])} netto.</p>}
    </>
  )
}

function CompanyPick({ v, set, disabled }: { v: string | null; set: (id: string | null) => void; disabled?: boolean }) {
  const list = useRows('companies').sort((a, b) => a.name.localeCompare(b.name, 'pl'))
  const [add, setAdd] = useState(false), can = useAnyLevel('umowy') === 2
  return <><div className="row"><Sel aria-label="Kontrahent" disabled={disabled} v={v} set={(x) => set(x || null)} opts={list.map((c) => [c.id, `${c.name}${c.nip ? `, NIP ${c.nip}` : ''}`] as const)} empty="Wybierz" />{can && !disabled && <button type="button" className="btn ico" aria-label="Nowy kontrahent" title="Nowy kontrahent" onClick={() => setAdd(true)}><Plus /></button>}</div>{add && <CompanyForm onClose={() => setAdd(false)} onSaved={set} />}</>
}
function NewContract({ projectId, parent, onClose }: { projectId: string; parent?: Contract; onClose: () => void }) {
  const [v, set] = useForm<Partial<Contract>>(parent ? { kind: 'aneks', direction: parent.direction, parent_id: parent.id, company_id: parent.company_id, subject: '', branch: parent.branch, status: 'do_przygotowania', vat_rate: parent.vat_rate, currency: parent.currency, value_net: null } : { kind: 'umowa', direction: 'koszt', subject: '', company_id: null, value_net: null, branch: null, status: 'do_przygotowania', start_date: null })
  return (
    <FormModal title={parent ? 'Nowy aneks' : 'Nowa umowa lub zlecenie'} onClose={onClose} onSave={() => {
      if (!v.subject?.trim()) throw new Error('Wpisz przedmiot')
      const id = insert('contracts', { ...v, number: v.number || null, project_id: projectId, subject: v.subject.trim() })
      onClose(); go(`p/${projectId}/umowy/${id}`)
    }}>
      <div className="fg keep">
        {!parent && <><F l="Rodzaj"><Sel v={v.kind} set={(kind) => set({ kind })} opts={{ umowa: 'Umowa', zlecenie: 'Zlecenie' }} /></F><F l="Kierunek"><Sel v={v.direction} set={(direction) => set({ direction })} opts={{ koszt: 'Kosztowa (podwykonawca)', przychod: 'Sprzedażowa (inwestor)' }} /></F></>}
        <F l={parent ? 'Czego dotyczy aneks' : 'Przedmiot'} w2><Txt autoFocus v={v.subject} set={(subject) => set({ subject })} /></F>
        {!parent && <F l="Kontrahent" w2><CompanyPick v={v.company_id ?? null} set={(company_id) => set({ company_id })} /></F>}
        <F l="Numer" hint="może być później"><Txt v={v.number} set={(number) => set({ number })} /></F><F l={parent ? 'Zmiana wartości netto' : 'Wartość netto'}><Num v={v.value_net} set={(value_net) => set({ value_net })} /></F>
        {!parent && <><F l="Branża"><Txt v={v.branch} set={(branch) => set({ branch })} list="br-u" /></F><F l="Początek robót"><DateIn v={v.start_date} set={(start_date) => set({ start_date })} /></F><BranchList id="br-u" items={BRANCHES} /></>}
      </div>
    </FormModal>
  )
}

// ---------- karta umowy ----------
function ContractDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const c = useRow('contracts', id)
  return c ? <ContractCard key={id} c={c} onClose={onClose} /> : null
}
function ContractCard({ c, onClose }: { c: Contract; onClose: () => void }) {
  const lvl = useLevel(c.project_id), me = useMe(), edit = lvl('umowy') === 2
  const [tab, setTab] = useState<'dane' | 'rozliczenie' | 'transze' | 'pliki'>('dane')
  const [draft, setDraft] = useState<Partial<Contract>>({}), [annex, setAnnex] = useState(false), [gen, setGen] = useState(false)
  const annexes = useRows('contracts', (x) => x.parent_id === c.id, [c.id]), parent = useRow('contracts', c.parent_id), firm = useRow('companies', c.company_id), newFirm = firm?.confirmed === false ? firm : null
  const scope = useRows('scope_items', (s) => s.contract_id === c.id, [c.id]), free = useRows('scope_items', (s) => s.project_id === c.project_id && !s.contract_id, [c.project_id])
  const v = { ...c, ...draft }, set = (p: Partial<Contract>) => setDraft((d) => ({ ...d, ...p }))
  const dirty = Object.keys(draft).length > 0
  const setStatus = (status: ContractStatus) => {
    const p: Partial<Contract> = { status }
    if (status === 'wyslana' && !v.sent_date) p.sent_date = today()
    if (status === 'podpisana' && !v.signed_date) p.signed_date = today()
    set(p)
  }
  const save = () => {
    update('contracts', c.id, draft)
    // podpisana umowa zamyka też pozycje zakresu, które obejmuje
    if (draft.status && isSigned({ ...c, ...draft })) for (const s of scope) if (s.status !== 'umowa') update('scope_items', s.id, { status: 'umowa' })
    setDraft({}); toast('Zapisano')
  }
  const approve = () => {
    update('contracts', c.id, { confirmed: true })
    if (newFirm) update('companies', newFirm.id, { confirmed: true })
    if (isSigned({ ...c, confirmed: true })) for (const s of scope) if (s.status !== 'umowa') update('scope_items', s.id, { status: 'umowa' })
    toast('Zatwierdzono')
  }
  const close = async () => { if (!dirty || (await confirmAsk('Porzucić niezapisane zmiany?', undefined, 'Porzuć'))) onClose() }
  const del = async () => { if (await confirmAsk('Usunąć umowę z ewidencji?', 'Znikną też plan transz i załączniki. Faktury zostaną bez umowy.')) { onClose(); remove('contracts', c.id) } }
  return (
    <Modal drawer w={680} title={<>{CONTRACT_KINDS[c.kind]} {c.number}</>} onClose={() => void close()} foot={edit && (dirty || tab === 'dane') && <>{me.is_admin && <button className="btn ghost del" onClick={() => void del()}><Trash2 />Usuń</button>}<span className="grow" /><button className="btn pri" disabled={!dirty} onClick={save}>{dirty ? 'Zapisz zmiany' : 'Zapisane'}</button></>}>
      {c.confirmed === false && <div className="note warn stack s" style={{ marginBottom: 14 }}><span><b>Wpisane przez Claude z pliku.</b> Porównaj kwoty i daty z dokumentem w zakładce „Dokument i pliki”. Do zatwierdzenia umowa nie liczy się do sum.</span>{newFirm && <span><b>Nowa firma w bazie:</b> {[newFirm.name, newFirm.nip ? `NIP ${newFirm.nip}` : 'bez NIP', newFirm.address, newFirm.representative && `podpisuje ${newFirm.representative}`].filter(Boolean).join(', ')}. Zatwierdzisz ją razem z umową.</span>}{edit && <div className="row wrap"><button className="btn sm pri" disabled={dirty} onClick={approve}><CheckCircle2 />Zgadza się, zatwierdź</button><button className="btn sm del" onClick={() => void del()}><Trash2 />Odrzuć</button>{dirty && <span className="small">Najpierw zapisz zmiany.</span>}</div>}</div>}
      <Tabs v={tab} set={setTab} items={[['dane', 'Dane'], c.kind !== 'aneks' && lvl('faktury') > 0 && ['rozliczenie', 'Rozliczenie'], c.kind !== 'aneks' && ['transze', 'Plan transz'], ['pliki', 'Dokument i pliki']]} />
      {tab === 'dane' && <div className="stack l">
        {parent && <button className="btn sm" style={{ alignSelf: 'flex-start' }} onClick={() => go(`p/${c.project_id}/umowy/${parent.id}`)}>Aneks do: {contractName(parent)}</button>}
        <div className="fg keep">
          <F l="Status"><Sel disabled={!edit} v={v.status} set={setStatus} opts={CONTRACT_STATUS} /></F><F l="Numer"><Txt disabled={!edit} v={v.number} set={(x) => set({ number: x || null })} /></F>
          <F l="Kontrahent" w2><CompanyPick disabled={!edit} v={v.company_id} set={(company_id) => set({ company_id })} /></F>
          <F l="Przedmiot" w2><Area disabled={!edit} v={v.subject} set={(subject) => set({ subject })} style={{ minHeight: 56 }} /></F>
          <F l="Wartość netto"><Num disabled={!edit} v={v.value_net} set={(value_net) => set({ value_net })} /></F><F l="Stawka VAT (%)"><Num dec={0} disabled={!edit} v={v.vat_rate} set={(x) => set({ vat_rate: x ?? 0 })} /></F>
          <F l="Początek"><DateIn disabled={!edit} v={v.start_date} set={(start_date) => set({ start_date })} /></F><F l="Koniec"><DateIn disabled={!edit} v={v.end_date} set={(end_date) => set({ end_date })} /></F>
          <F l="Wysłana do podpisu"><DateIn disabled={!edit} v={v.sent_date} set={(sent_date) => set({ sent_date })} /></F><F l="Podpisana"><DateIn disabled={!edit} v={v.signed_date} set={(signed_date) => set({ signed_date })} /></F>
          <F l="Kaucja (%)"><Num disabled={!edit} v={v.retention_pct} set={(retention_pct) => set({ retention_pct })} /></F><F l="Termin płatności (dni)"><Num dec={0} disabled={!edit} v={v.payment_days} set={(payment_days) => set({ payment_days })} /></F>
          <F l="Branża"><Txt disabled={!edit} v={v.branch} set={(x) => set({ branch: x || null })} list="br-c" /></F><F l="Kierunek"><Sel disabled={!edit} v={v.direction} set={(direction) => set({ direction })} opts={DIRECTIONS} /></F>
          <F l="Uwagi" w2><Area disabled={!edit} v={v.note} set={(x) => set({ note: x || null })} /></F><BranchList id="br-c" items={BRANCHES} />
        </div>
        {c.kind !== 'aneks' && <div className="card"><div className="ch"><h2>Zakres z tabeli</h2></div>
          {scope.map((s) => <div className="li" key={s.id}><button className="btn ghost sm grow" style={{ justifyContent: 'flex-start', whiteSpace: 'normal', textAlign: 'left' }} onClick={() => go(`p/${c.project_id}/harmonogram/${s.id}`)}>{s.lp ? `${s.lp}. ` : ''}{s.name}</button>{edit && lvl('harmonogram') === 2 && <button className="btn ghost sm" onClick={() => update('scope_items', s.id, { contract_id: null })}>Odłącz</button>}</div>)}
          {!scope.length && <p className="small muted" style={{ padding: '10px 18px' }}>Powiąż pozycje, które obejmuje ta umowa. Dzięki temu wiem, że nie brakuje na nie umowy, i porównam wartość z budżetem.</p>}
          {edit && lvl('harmonogram') === 2 && free.length > 0 && <div style={{ padding: '8px 18px 14px' }}><Sel aria-label="Dodaj pozycję zakresu" v="" set={(x) => x && update('scope_items', x, { contract_id: c.id, ...(isSigned(c) ? { status: 'umowa' as const } : {}) })} opts={free.map((s) => [s.id, `${s.lp ? s.lp + '. ' : ''}${s.name}`] as const)} empty="Dodaj pozycję zakresu…" /></div>}</div>}
        {c.kind !== 'aneks' && <div className="card"><div className="ch"><h2>Aneksy</h2>{edit && <button className="btn sm" onClick={() => setAnnex(true)}><Plus />Aneks</button>}</div>
          {annexes.map((a) => <button key={a.id} className="li" onClick={() => go(`p/${c.project_id}/umowy/${a.id}`)}><span className="grow"><span className="t">{a.number || 'Aneks'}</span><span className="s">{a.subject}</span></span><span className="num">{a.value_net !== null && money(a.value_net)}</span><Badge tone={CONTRACT_TONE[a.status]}>{CONTRACT_STATUS[a.status]}</Badge></button>)}
          {!annexes.length && <p className="small muted" style={{ padding: '10px 18px' }}>Brak aneksów.</p>}</div>}
      </div>}
      {tab === 'rozliczenie' && <ContractSettlementTab c={c} />}
      {tab === 'transze' && <PlanEditor c={v} edit={edit} />}
      {tab === 'pliki' && <div className="stack l">
        {edit && <div className="card pad stack s"><b>Przygotuj dokument ze wzoru</b><span className="small muted">Aplikacja wstawi dane umowy, kontrahenta i inwestycji do wzoru Word. Brakujące pola uzupełnisz w następnym kroku.</span><button className="btn pri" style={{ alignSelf: 'flex-start' }} disabled={dirty} onClick={() => setGen(true)}><FileSignature />Wygeneruj umowę</button>{dirty && <span className="small danger">Najpierw zapisz zmiany w zakładce Dane.</span>}</div>}
        <div className="stack s"><h3>Pliki umowy</h3><span className="small muted">Projekt umowy, podpisany skan, załączniki, oferta. Widzą je tylko osoby z dostępem do umów.</span><Attachments type="umowa" parentId={c.id} projectId={c.project_id} scope={c.project_id} module="umowy" edit={edit} camera /></div>
      </div>}
      {annex && <NewContract projectId={c.project_id} parent={c} onClose={() => setAnnex(false)} />}
      {gen && <Generator c={c} onClose={() => setGen(false)} />}
    </Modal>
  )
}

function PlanEditor({ c, edit }: { c: Contract; edit: boolean }) {
  const rows = useRows('payment_plan', (p) => p.contract_id === c.id, [c.id]).sort((a, b) => a.planned_date.localeCompare(b.planned_date))
  const invoices = useRows('invoices')
  const sum = rows.reduce((s, r) => s + Number(r.amount_net), 0), diff = Number(c.value_net ?? 0) - sum
  const auto = async () => {
    const { monthlyPlan } = await import('../lib/docx')
    if (!c.value_net || !c.start_date || !c.end_date) return toast('Uzupełnij wartość netto oraz początek i koniec umowy', true)
    if (rows.some((r) => !r.invoice_id) && !(await confirmAsk('Zastąpić obecny plan?', 'Transze połączone z fakturami zostaną.', 'Zastąp'))) return
    const keep = rows.filter((r) => r.invoice_id), left = c.value_net - keep.reduce((s, r) => s + Number(r.amount_net), 0)
    removeMany('payment_plan', rows.filter((r) => !r.invoice_id).map((r) => r.id))
    saveMany('payment_plan', monthlyPlan(left, c.start_date, c.end_date).map((p) => ({ id: crypto.randomUUID(), contract_id: c.id, project_id: c.project_id, ...p })))
  }
  const set = (r: PlanRow, p: Partial<PlanRow>) => update('payment_plan', r.id, p)
  return (
    <div className="stack">
      <p className="small muted">Plan transz pozwala wyłapać fakturę, która nie wpłynęła albo nie została wystawiona.</p>
      {rows.map((r) => { const inv = invoices.find((i) => i.id === r.invoice_id)
        return <div className="card pad" key={r.id}><div className="fg c3 keep">
          <F l="Nazwa"><Txt disabled={!edit} v={r.name} set={(name) => set(r, { name })} /></F><F l="Termin"><DateIn disabled={!edit} v={r.planned_date} set={(d) => d && set(r, { planned_date: d })} /></F><F l="Kwota netto"><Num disabled={!edit} v={Number(r.amount_net)} set={(n) => set(r, { amount_net: n ?? 0 })} /></F></div>
          <div className="row" style={{ marginTop: 8 }}>{inv ? <Badge tone="ok" icon={CheckCircle2}>Faktura {inv.number}</Badge> : r.skipped ? <Badge>Pominięta</Badge> : r.planned_date < today() ? <Badge tone="warn" icon={AlertTriangle}>Brak faktury</Badge> : <Badge>Oczekuje</Badge>}<span className="grow" />
            {edit && !inv && <button className="btn ghost sm" onClick={() => set(r, { skipped: !r.skipped })}>{r.skipped ? 'Przywróć' : 'Pomiń'}</button>}{edit && inv && <button className="btn ghost sm" onClick={() => set(r, { invoice_id: null })}>Odłącz fakturę</button>}{edit && !inv && <button className="btn ghost ico sm" aria-label={`Usuń ${r.name}`} onClick={() => remove('payment_plan', r.id)}><Trash2 /></button>}</div></div> })}
      {rows.length > 0 && <div className="row num"><span className="grow">Suma transz: <b>{money(sum)}</b></span>{Math.abs(diff) > 0.01 ? <Badge tone="warn" icon={AlertTriangle}>{diff > 0 ? 'Brakuje' : 'Za dużo o'} {money(Math.abs(diff))}</Badge> : <Badge tone="ok" icon={CheckCircle2}>Zgodna z umową</Badge>}</div>}
      {edit && <div className="row wrap"><button className="btn" onClick={() => insert('payment_plan', { contract_id: c.id, project_id: c.project_id, name: `Transza ${rows.length + 1}`, planned_date: rows.at(-1)?.planned_date ?? c.end_date ?? today(), amount_net: Math.max(0, Math.round(diff * 100) / 100) })}><Plus />Transza</button><button className="btn" onClick={() => void auto()}>Podziel równo na miesiące</button></div>}
    </div>
  )
}

// ---------- generator ----------
const pretty = (f: string) => (f[0].toUpperCase() + f.slice(1)).replace(/_/g, ' ')
function Generator({ c, onClose }: { c: Contract; onClose: () => void }) {
  const templates = useRows('contract_templates').sort((a, b) => Number(b.branch === c.branch) - Number(a.branch === c.branch) || a.name.localeCompare(b.name, 'pl'))
  const company = useRow('companies', c.company_id), project = useProject(c.project_id), [org] = useRows('org_settings')
  const [tid, setTid] = useState(templates[0]?.id ?? ''), [known, setKnown] = useState<Record<string, string>>({}), [labels, setLabels] = useState<Record<string, string>>({})
  const [extra, setExtra] = useState<Record<string, string>>(c.fields ?? {}), [keep, setKeep] = useState(true)
  const t = templates.find((x) => x.id === tid)
  useEffect(() => { void import('../lib/docx').then((m) => { setKnown(m.knownValues(c, company, project, org)); setLabels(m.KNOWN_FIELDS) }) }, [c, company, project, org])
  const val = (f: string) => extra[f] ?? known[f] ?? ''
  const empty = t?.fields.filter((f) => !val(f)) ?? []
  const run = async () => {
    if (!t) throw new Error('Wybierz wzór')
    const { fillTemplate } = await import('../lib/docx')
    const blob = fillTemplate(await (await loadFile(t.file_path)).arrayBuffer(), Object.fromEntries(t.fields.map((f) => [f, val(f)])))
    const name = `${CONTRACT_KINDS[c.kind]}_${(c.number || c.subject).replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 60)}.docx`
    saveBlob(blob, name)
    const own = Object.fromEntries(Object.entries(extra).filter(([f, x]) => x && x !== known[f]))
    update('contracts', c.id, { fields: { ...c.fields, ...own }, ...(c.status === 'do_przygotowania' ? { status: 'w_przygotowaniu' as const } : {}) })
    if (keep) await addAttachments([new File([blob], name, { type: blob.type })], 'umowa', c.id, c.project_id, c.project_id, 'umowy')
    toast('Dokument gotowy, sprawdź go przed wysłaniem'); onClose()
  }
  return (
    <FormModal title="Umowa ze wzoru" w={760} onClose={onClose} onSave={run} save="Pobierz dokument Word" disabled={!t}>
      {!templates.length ? <Empty title="Nie ma jeszcze wzorów">Dodaj wzór w zakładce „Wzory umów”.</Empty> : <div className="stack">
        <F l="Wzór"><Sel v={tid} set={setTid} opts={templates.map((x) => [x.id, x.name + (x.branch ? `, ${x.branch}` : '')] as const)} /></F>
        {empty.length > 0 && <div className="note warn">Puste pola: {empty.map((f) => labels[f] ?? pretty(f)).join(', ')}. W dokumencie zostaną wielokropki.</div>}
        <div className="fg">{t?.fields.map((f) => <F key={f} l={labels[f] ?? pretty(f)}><Txt v={val(f)} set={(x) => setExtra((e) => ({ ...e, [f]: x }))} style={val(f) ? undefined : { borderColor: '#e0a100' }} /></F>)}</div>
        <label className="chk"><input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /><span>Zachowaj kopię w plikach umowy</span></label>
      </div>}
    </FormModal>
  )
}

// ---------- kontrahenci ----------
function CompanyForm({ company, onClose, onSaved }: { company?: Company; onClose: () => void; onSaved?: (id: string) => void }) {
  const me = useMe()
  const [v, set] = useForm<Partial<Company>>(company ?? { name: '', nip: null, address: null, representative: null, contact_person: null, email: null, phone: null, branch: null, note: null })
  const bad = !!digits(v.nip) && !nipValid(v.nip!)
  const dup = digits(v.nip) && getRows('companies').find((x) => x.id !== company?.id && digits(x.nip) === digits(v.nip))
  const save = () => {
    if (!v.name?.trim()) throw new Error('Wpisz nazwę firmy')
    if (dup) throw new Error(`Firma z tym NIP już jest: ${dup.name}`)
    const p = { name: v.name.trim(), nip: digits(v.nip) || null, address: v.address, representative: v.representative, contact_person: v.contact_person, email: v.email, phone: v.phone, branch: v.branch, note: v.note }
    const id = company?.id ?? insert('companies', p)
    if (company) update('companies', company.id, { ...p, confirmed: true })
    onSaved?.(id); onClose()
  }
  const t = (k: keyof Company, l: string, w2?: boolean, hint?: string) => <F l={l} w2={w2} hint={hint}><Txt v={v[k] as string} set={(x) => set({ [k]: x || null })} /></F>
  return (
    <FormModal title={company ? 'Kontrahent' : 'Nowy kontrahent'} save={company?.confirmed === false ? 'Zatwierdź' : 'Zapisz'} onClose={onClose} onSave={save} extra={company && me.is_admin && <button className="btn ghost del" onClick={async () => { if (await confirmAsk('Usunąć kontrahenta?', 'Umowy zostaną bez wskazanej firmy.')) { onClose(); remove('companies', company.id) } }}><Trash2 />Usuń</button>}>
      {company?.confirmed === false && <div className="note warn" style={{ marginBottom: 12 }}>Wpisane przez Claude. Sprawdź dane, szczególnie NIP, i zatwierdź.</div>}
      <div className="fg keep"><F l="Nazwa" w2><Txt autoFocus v={v.name} set={(name) => set({ name })} /></F>{t('nip', 'NIP', false, 'łączy faktury z umową')}{t('branch', 'Branża')}{t('address', 'Adres', true)}{t('representative', 'Kto podpisuje umowę', true, 'imię, nazwisko, funkcja')}{t('contact_person', 'Osoba kontaktowa')}{t('phone', 'Telefon')}{t('email', 'E-mail', true)}<F l="Uwagi" w2><Area v={v.note} set={(x) => set({ note: x || null })} /></F></div>
      {bad && <div className="note warn" style={{ marginTop: 10 }}>Ten NIP ma złą cyfrę kontrolną. Sprawdź, czy nie ma literówki.</div>}
    </FormModal>
  )
}
function Companies() {
  const list = useRows('companies'), contracts = useRows('contracts'), edit = useAnyLevel('umowy') === 2, me = useMe()
  const [text, setText] = useState(''), [open, setOpen] = useState<Company | 'new' | null>(null), [file, setFile] = useState<'eksport' | 'import' | null>(null)
  const rows = useMemo(() => list.filter((c) => !text || hits(text, c.name, c.nip, c.branch, c.contact_person)).sort((a, b) => Number(a.confirmed !== false) - Number(b.confirmed !== false) || a.name.localeCompare(b.name, 'pl')), [list, text]), fresh = list.filter((c) => c.confirmed === false)
  return <>
    <div className="filters"><input type="search" placeholder="Nazwa, NIP, branża" aria-label="Szukaj" value={text} onChange={(e) => setText(e.target.value)} /><span className="grow" />{me.is_admin && <button className="btn" title="Wczytaj listę firm z pliku, z podglądem zmian" onClick={() => setFile('import')}><Upload />Import</button>}{edit && <button className="btn" title="Zapisz listę firm do pliku CSV" disabled={!list.length} onClick={() => setFile('eksport')}><Download />Eksport</button>}{edit && <button className="btn pri" onClick={() => setOpen('new')}><Plus />Kontrahent</button>}</div>
    {fresh.length > 0 && edit && <div className="note warn row wrap" style={{ marginBottom: 12 }}><span className="grow">Claude dodał {plural(fresh.length, 'firmę', 'firmy', 'firm')} z plików. Sprawdź dane na początku listy.</span><button className="btn sm" onClick={async () => { if (await confirmAsk(`Zatwierdzić ${plural(fresh.length, 'firmę', 'firmy', 'firm')}?`, fresh.map((c) => c.name).join(', '), 'Zatwierdź')) fresh.forEach((c) => update('companies', c.id, { confirmed: true })) }}><CheckCircle2 />Zatwierdź wszystkie</button></div>}
    <div className="card">{rows.map((c) => <button key={c.id} className="li" onClick={() => edit && setOpen(c)}><span className="grow"><span className="t">{c.name}</span><span className="s">{[c.branch, c.nip && `NIP ${c.nip}`, c.contact_person, c.phone].filter(Boolean).join(', ')}</span></span>{c.confirmed === false && <Badge tone="warn" icon={Sparkles}>Do sprawdzenia</Badge>}{!c.nip && <Badge tone="warn" icon={AlertTriangle}>Brak NIP</Badge>}<span className="small muted nowrap">{plural(contracts.filter((k) => k.company_id === c.id).length, 'umowa', 'umowy', 'umów')}</span></button>)}{!rows.length && <Empty title="Brak kontrahentów" />}</div>
    {open && <CompanyForm company={open === 'new' ? undefined : open} onClose={() => setOpen(null)} />}
    {file === 'eksport' && <FirmExport onClose={() => setFile(null)} />}{file === 'import' && <FirmImport onClose={() => setFile(null)} />}
  </>
}

// ---------- wzory ----------
function Templates() {
  const list = useRows('contract_templates').sort((a, b) => a.name.localeCompare(b.name, 'pl')), edit = useAnyLevel('umowy') === 2, me = useMe()
  const [up, setUp] = useState<{ file: File; fields: string[]; name: string; branch: string } | null>(null), [help, setHelp] = useState(false), [known, setKnown] = useState<Record<string, string>>({})
  const pick = async (f: File) => {
    try {
      if (ext(f.name) !== 'docx') throw new Error('Wzór musi być plikiem Word .docx')
      const { templateFields } = await import('../lib/docx')
      setUp({ file: f, fields: templateFields(await f.arrayBuffer()), name: f.name.replace(/\.docx$/i, '').replace(/_/g, ' '), branch: '' })
    } catch (e) { toast((e as Error).message, true) }
  }
  const sample = async () => { try { const r = await fetch('./demo/wzor-umowy.docx'); if (!r.ok) throw new Error('Nie udało się pobrać przykładu'); saveBlob(await r.blob(), 'wzor-umowy-przyklad.docx') } catch (e) { toast((e as Error).message, true) } }
  return <div className="stack">
    <div className="note">Wzór to Twój plik Word. W miejscach do uzupełnienia wpisz nazwę pola w podwójnych klamrach, na przykład <b>{'{{wykonawca_nazwa}}'}</b>. Możesz dodawać własne pola, aplikacja o nie zapyta. <button className="btn sm" style={{ marginTop: 6 }} onClick={() => { setHelp(true); void import('../lib/docx').then((m) => setKnown(m.KNOWN_FIELDS)) }}>Lista pól</button> <button className="btn sm" style={{ marginTop: 6 }} onClick={() => void sample()}><Download />Przykładowy plik</button></div>
    {edit && <Drop accept=".docx" multiple={false} onFiles={(f) => void pick(f[0])}><FileUp size={20} /><div><b>Dodaj wzór umowy (.docx)</b></div></Drop>}
    <div className="card">{list.map((t) => <div className="li" key={t.id}><span className="grow"><span className="t">{t.name}</span><span className="s">{[t.branch, plural(t.fields.length, 'pole', 'pola', 'pól'), `dodano ${fmt(t.created_at)}`].filter(Boolean).join(', ')}</span></span><button className="btn sm" onClick={() => void downloadFile(t.file_path, t.file_name).catch((e: Error) => toast(e.message, true))}><Download />Pobierz</button>{me.is_admin && <button className="btn ghost ico sm" aria-label={`Usuń wzór ${t.name}`} onClick={async () => { if (await confirmAsk('Usunąć wzór?', t.name)) remove('contract_templates', t.id) }}><Trash2 /></button>}</div>)}{!list.length && <Empty title="Nie ma jeszcze wzorów">Dodasz je, gdy będą gotowe. Do tego czasu ewidencja umów działa bez nich.</Empty>}</div>
    {up && <FormModal title="Nowy wzór" onClose={() => setUp(null)} onSave={async () => { const s = await storeFile(up.file, 'global', 'umowy'); insert('contract_templates', { name: up.name.trim() || up.file.name, branch: up.branch || null, kind: 'umowa', file_path: s.file_path, file_name: s.file_name, fields: up.fields } as Partial<ContractTemplate>); setUp(null); toast('Wzór dodany') }}>
      <div className="stack"><F l="Nazwa"><Txt v={up.name} set={(name) => setUp({ ...up, name })} /></F><F l="Branża" hint="opcjonalnie"><Txt v={up.branch} set={(branch) => setUp({ ...up, branch })} list="br-w" /></F><BranchList id="br-w" items={BRANCHES} />
        {up.fields.length ? <p className="small">Znalezione pola ({up.fields.length}): {up.fields.join(', ')}</p> : <div className="note warn">Nie znalazłem żadnych pól w podwójnych klamrach. Dokument będzie za każdym razem taki sam.</div>}</div></FormModal>}
    {help && <Modal title="Pola wypełniane automatycznie" onClose={() => setHelp(false)}><table><tbody>{Object.entries(known).map(([k, l]) => <tr key={k}><td><code>{`{{${k}}}`}</code></td><td>{l}</td></tr>)}</tbody></table></Modal>}
  </div>
}
