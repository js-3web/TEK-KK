import { AlertTriangle, CheckCircle2, Clock, Download, FileOutput, Lock, MapPin, Plus, Printer, Square, SquareCheckBig, Trash2, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { exportCsv } from '../lib/csv'
import { addDays, fmt, fmtTime, today } from '../lib/dates'
import { ISSUE_KINDS, ISSUE_STATUS, WEIGHTS } from '../lib/labels'
import { personName, useLevel, useMe, usePeople, useProject } from '../lib/session'
import { insert, remove, update, useRow, useRows } from '../lib/store'
import type { Issue, IssueKind, IssueStatus } from '../lib/types'
import { addAttachments, Attachments } from '../ui/files'
import { IssueReport } from '../ui/issuereport'
import { Area, Badge, BranchList, Chips, Chk, confirmAsk, DateIn, Empty, F, FileBtn, FormModal, go, hits, Modal, plural, Sel, Sev, toast, Txt, useForm, useRoute, useStored, type Tone } from '../ui/ui'

export const STATUS_TONE: Record<IssueStatus, Tone> = { nowa: 'org', w_toku: 'info', do_sprawdzenia: 'warn', zamknieta: 'ok' }
export const isLate = (i: Issue) => i.status !== 'zamknieta' && !!i.due_date && i.due_date < today()
/** Firmy do podpowiadania: z bazy kontrahentów (jeśli ją widać) i wpisane wcześniej w sprawach. */
export function useFirms(projectId: string | undefined): string[] {
  const known = useRows('companies'), used = useRows('issues', (i) => i.project_id === projectId && !!i.company_name, [projectId])
  return [...new Set([...known.map((c) => c.name), ...used.map((i) => i.company_name!)])].sort((a, b) => a.localeCompare(b, 'pl'))
}
const peopleOpts = (list: { id: string; full_name: string }[]) => list.map((p) => [p.id, p.full_name] as const)

/** Skąd pochodzi sprawa: rysunek albo dokument, z przejściem do miejsca. */
export function PlaceLink({ i, short }: { i: Issue; short?: boolean }) {
  const d = useRow('drawings', i.drawing_id), doc = useRow('documents', i.document_id)
  const name = d ? `${d.number}${short ? '' : ` ${d.title}`}` : doc?.title
  if (!name) return null
  const page = i.page > 1 || doc ? `, str. ${i.page}` : ''
  return <span className="row" style={{ gap: 4, display: 'inline-flex' }}><MapPin size={14} style={{ flex: 'none' }} /><span>{name}{page}</span></span>
}
export const placePath = (i: Issue) => (i.drawing_id ? `p/${i.project_id}/rysunki/${i.drawing_id}?sprawa=${i.id}` : i.document_id ? `p/${i.project_id}/dokumenty/${i.document_id}?sprawa=${i.id}` : null)

// ---------- nowa sprawa ----------
export function NewIssue({ projectId, init, onClose, onSaved }: { projectId: string; init?: Partial<Issue>; onClose: () => void; onSaved?: (id: string) => void }) {
  const me = useMe(), people = usePeople(projectId), lvl = useLevel(projectId), firms = useFirms(projectId)
  const [v, set] = useForm<Partial<Issue>>({ kind: 'uwaga', title: '', weight: 2, due_date: null, assignee_id: null, location: null, description: null, company_name: null, is_private: false, ...init })
  const [files, setFiles] = useState<File[]>([])
  const kinds = Object.entries(ISSUE_KINDS).filter(([k]) => k !== 'ryzyko' || lvl('ryzyka') === 2) as [IssueKind, string][]
  const save = async () => {
    if (!v.title?.trim()) throw new Error('Wpisz krótko, czego dotyczy sprawa')
    const id = insert('issues', { ...v, title: v.title.trim(), project_id: projectId, created_by: me.id })
    onSaved?.(id)
    onClose()
    toast('Zapisano')
    if (files.length) await addAttachments(files, 'sprawa', id, projectId, projectId, 'sprawy')
  }
  return (
    <FormModal title={v.kind === 'notatka' ? 'Nowa notatka' : v.kind === 'ryzyko' ? 'Nowe ryzyko' : 'Nowa sprawa'} onClose={onClose} onSave={save}>
      <div className="stack">
        <Chips label="Rodzaj" v={v.kind as IssueKind} set={(kind) => set({ kind })} items={kinds} />
        <F l={v.kind === 'zakres' ? 'Co trzeba zrobić, a łatwo zapomnieć' : 'Treść w skrócie'}><Txt v={v.title} set={(title) => set({ title })} autoFocus maxLength={200} /></F>
        <F l="Opis" hint="opcjonalnie"><Area v={v.description} set={(d) => set({ description: d || null })} /></F>
        <div className="fg keep">
          <F l="Odpowiada"><Sel v={v.assignee_id} set={(a) => set({ assignee_id: a || null })} opts={peopleOpts(people)} empty="Nieprzypisane" /></F>
          <F l="Termin"><DateIn v={v.due_date} set={(due_date) => set({ due_date })} /></F>
          <F l="Waga"><Sel v={String(v.weight)} set={(w) => set({ weight: Number(w) })} opts={WEIGHTS} /></F>
          <F l="Miejsce" hint="np. oś B/4"><Txt v={v.location} set={(s) => set({ location: s || null })} /></F>
          <F l="Firma" hint="podwykonawca, opcjonalnie" w2><Txt v={v.company_name} set={(s) => set({ company_name: s || null })} list="firmy-n" /></F><BranchList id="firmy-n" items={firms} />
          {v.kind === 'ryzyko' && <RiskFields v={v} set={set} />}
        </div>
        <div className="row wrap">
          <FileBtn className="btn sm" accept="image/*" capture onFiles={(f) => setFiles((x) => [...x, ...f])}>Zrób zdjęcie</FileBtn>
          <FileBtn className="btn sm" multiple onFiles={(f) => setFiles((x) => [...x, ...f])}>Dodaj pliki</FileBtn>
          {files.length > 0 && <span className="small muted">{plural(files.length, 'plik', 'pliki', 'plików')} do wysłania</span>}
        </div>
        <Chk v={!!v.is_private} set={(b) => set({ is_private: b })}>Prywatna, widzę ją tylko ja i osoba przypisana</Chk>
      </div>
    </FormModal>
  )
}
function RiskFields({ v, set, disabled }: { v: Partial<Issue>; set: (p: Partial<Issue>) => void; disabled?: boolean }) {
  const p = { 1: '1, bardzo małe', 2: '2, małe', 3: '3, średnie', 4: '4, duże', 5: '5, prawie pewne' }
  const s = { 1: '1, pomijalny', 2: '2, mały', 3: '3, odczuwalny', 4: '4, poważny', 5: '5, krytyczny' }
  return <>
    <F l="Prawdopodobieństwo"><Sel disabled={disabled} v={v.probability ? String(v.probability) as '1' : ''} set={(x) => set({ probability: Number(x) || null })} opts={p} empty="Nieocenione" /></F>
    <F l="Skutek"><Sel disabled={disabled} v={v.impact ? String(v.impact) as '1' : ''} set={(x) => set({ impact: Number(x) || null })} opts={s} empty="Nieoceniony" /></F>
    <F l="Jak temu zapobiegamy" w2><Area disabled={disabled} v={v.mitigation} set={(m) => set({ mitigation: m || null })} /></F>
  </>
}

// ---------- szczegóły sprawy ----------
export function IssueDrawer({ id, onClose, onPlace }: { id: string; onClose: () => void; onPlace?: (i: Issue) => void }) {
  const i = useRow('issues', id), me = useMe(), people = usePeople(i?.project_id), lvl = useLevel(i?.project_id), firms = useFirms(i?.project_id)
  const rev = useRow('drawing_revisions', i?.revision_id), dr = useRow('drawings', i?.drawing_id)
  const comments = useRows('issue_comments', (c) => c.issue_id === id, [id]).sort((a, b) => a.created_at.localeCompare(b.created_at))
  const [text, setText] = useState('')
  const [draft, setDraft] = useState<Partial<Issue>>({})
  if (!i) return null
  const edit = lvl('sprawy') === 2, mine = i.assignee_id === me.id
  const v = { ...i, ...draft }
  const set = (p: Partial<Issue>) => update('issues', id, p)
  const type = (p: Partial<Issue>) => setDraft((d) => ({ ...d, ...p }))
  const commit = () => { if (draft.title !== undefined && !draft.title.trim()) delete draft.title; if (Object.keys(draft).length) set(draft); setDraft({}) }
  const send = () => { if (text.trim()) { insert('issue_comments', { issue_id: id, project_id: i.project_id, body: text.trim(), created_by: me.id }); setText('') } }
  const del = async () => { if (await confirmAsk('Usunąć tę sprawę?', 'Znikną też komentarze i zdjęcia. Zwykle wystarczy ją zamknąć.')) { onClose(); remove('issues', id) } }
  const path = placePath(i)
  return (
    <Modal drawer title={<>{i.num ? `${i.num}. ` : ''}{ISSUE_KINDS[i.kind]}</>} onClose={() => { commit(); onClose() }} head={edit && (i.created_by === me.id || me.is_admin) && <button className="btn ghost ico del" aria-label="Usuń sprawę" onClick={() => void del()}><Trash2 /></button>}>
      <div className="stack l">
        <div className="stack">
          <Chips label="Status" v={i.status} set={(status) => (edit || mine) && set({ status })} items={Object.entries(ISSUE_STATUS) as [IssueStatus, string][]} />
          <textarea className="in strong" style={{ fontSize: 17, minHeight: 48 }} aria-label="Treść" disabled={!edit} value={v.title} onChange={(e) => type({ title: e.target.value })} onBlur={commit} />
          <Area aria-label="Opis" placeholder={edit ? 'Opis' : ''} disabled={!edit} v={v.description} set={(d) => type({ description: d || null })} onBlur={commit} />
        </div>
        {(path || i.location || edit) && <div className="card pad stack s">
          <div className="row wrap"><span className="grow">{path ? <PlaceLink i={i} /> : <span className="muted">Bez miejsca na rysunku</span>}</span>
            {path && i.x !== null && <button className="btn sm" onClick={() => { onClose(); go(path) }}>Pokaż na rysunku</button>}
            {path && i.x === null && <button className="btn sm" onClick={() => { onClose(); go(path) }}>Otwórz</button>}
            {onPlace && edit && <button className="btn sm" onClick={() => onPlace(i)}><MapPin />Przenieś pinezkę</button>}
          </div>
          {rev && dr && dr.current_revision_id !== rev.id && <span className="small muted">Dodano na rewizji {rev.rev}, obowiązuje nowsza. Sprawdź, czy sprawa jest nadal aktualna.</span>}
        </div>}
        <div className="fg keep">
          <F l="Odpowiada"><Sel disabled={!edit} v={i.assignee_id} set={(a) => set({ assignee_id: a || null })} opts={peopleOpts(people)} empty="Nieprzypisane" /></F>
          <F l="Termin"><DateIn disabled={!edit} v={i.due_date} set={(due_date) => set({ due_date })} /></F>
          <F l="Waga"><Sel disabled={!edit} v={String(i.weight)} set={(w) => set({ weight: Number(w) })} opts={WEIGHTS} /></F>
          <F l="Rodzaj"><Sel disabled={!edit} v={i.kind} set={(kind) => set({ kind })} opts={Object.fromEntries(Object.entries(ISSUE_KINDS).filter(([k]) => k !== 'ryzyko' || lvl('ryzyka') > 0))} /></F>
          <F l="Miejsce"><Txt disabled={!edit} v={v.location} set={(s) => type({ location: s || null })} onBlur={commit} /></F>
          <F l="Firma"><Txt disabled={!edit} v={v.company_name} set={(s) => type({ company_name: s || null })} onBlur={commit} list="firmy-k" /></F><BranchList id="firmy-k" items={firms} />
          {i.kind === 'ryzyko' && <RiskFields disabled={!edit} v={v} set={(p) => ('mitigation' in p ? type(p) : set(p))} />}
        </div>
        {(i.created_by === me.id || me.is_admin) && <Chk v={i.is_private} set={(b) => set({ is_private: b })}>Prywatna, widzę ją tylko ja i osoba przypisana</Chk>}
        <div className="stack s"><h3>Zdjęcia i pliki</h3><Attachments type="sprawa" parentId={id} projectId={i.project_id} scope={i.project_id} module="sprawy" edit={edit || mine} camera /></div>
        <div className="stack s">
          <h3>Przebieg</h3>
          <span className="small muted">Dodano {fmtTime(i.created_at)}, {personName(i.created_by)}</span>
          {comments.map((c) => <div key={c.id} className="small"><span className="muted">{fmtTime(c.created_at)}, {personName(c.created_by)}</span><div className={'pre' + (c.kind === 'zmiana' ? ' muted' : '')} style={{ fontSize: c.kind === 'zmiana' ? undefined : 15 }}>{c.body}</div></div>)}
          {(edit || mine) && <form className="row" onSubmit={(e) => { e.preventDefault(); send() }}><input className="in" placeholder="Dopisz komentarz" aria-label="Komentarz" value={text} onChange={(e) => setText(e.target.value)} /><button className="btn" disabled={!text.trim()}>Dodaj</button></form>}
        </div>
      </div>
    </Modal>
  )
}

export function IssueRow({ i, onClick, active, picked }: { i: Issue; onClick: () => void; active?: boolean; /** tryb zaznaczania do raportu */ picked?: boolean }) {
  return (
    <button className="li" onClick={onClick} aria-pressed={picked} style={active || picked ? { background: 'var(--orange-tint)' } : undefined}>
      {picked !== undefined && (picked ? <SquareCheckBig size={21} style={{ flex: 'none', color: 'var(--orange-deep)' }} /> : <Square size={21} className="muted" style={{ flex: 'none' }} />)}
      <Sev n={i.weight} />
      <span className="grow">
        <span className="t">{i.is_private && <Lock size={13} aria-label="Prywatna" />} {i.title}</span>
        <span className="s row wrap" style={{ gap: '2px 12px' }}><span>{i.num ? `nr ${i.num}, ` : ''}{ISSUE_KINDS[i.kind].toLowerCase()}</span><PlaceLink i={i} short />{i.location && <span>{i.location}</span>}{i.assignee_id && <span>{personName(i.assignee_id)}</span>}{i.company_name && <span>{i.company_name}</span>}</span>
      </span>
      <span className="row wrap" style={{ justifyContent: 'flex-end', gap: 5 }}>
        {i.due_date && <Badge tone={isLate(i) ? 'crit' : ''} icon={isLate(i) ? AlertTriangle : Clock}>{fmt(i.due_date).slice(0, 5)}</Badge>}
        <Badge tone={STATUS_TONE[i.status]} icon={i.status === 'zamknieta' ? CheckCircle2 : undefined}>{ISSUE_STATUS[i.status]}</Badge>
      </span>
    </button>
  )
}

// ---------- lista spraw ----------
export function IssuesPage({ projectId }: { projectId: string }) {
  const { seg, q: query } = useRoute()
  const me = useMe(), people = usePeople(projectId), lvl = useLevel(projectId), project = useProject(projectId)
  const all = useRows('issues', (i) => i.project_id === projectId && i.kind !== 'ryzyko', [projectId])
  const [kind, setKind] = useStored<IssueKind | 'all'>('sprawy-rodzaj', 'all')
  const [state, setState] = useStored<string>('sprawy-stan', 'otwarte')
  const [sort, setSort] = useStored<string>('sprawy-kolejnosc', 'waga')
  const [who, setWho] = useState(query.get('osoba') === 'ja' ? me.id : ''), [firm, setFirm] = useState('')
  const [sel, setSel] = useState<Set<string> | null>(null), [report, setReport] = useState(false)
  const [weight, setWeight] = useState('')
  const [due, setDue] = useState(query.get('termin') ?? '')
  const [text, setText] = useState('')
  const [add, setAdd] = useState(false)
  const firms = useMemo(() => [...new Set(all.map((i) => i.company_name).filter((x): x is string => !!x))].sort((a, b) => a.localeCompare(b, 'pl')), [all])
  const order = useMemo(() => (a: Issue, b: Issue) => sort === 'waga' ? b.weight - a.weight || (a.due_date ?? '9').localeCompare(b.due_date ?? '9') : sort === 'termin' ? (a.due_date ?? '9').localeCompare(b.due_date ?? '9') || b.weight - a.weight : b.created_at.localeCompare(a.created_at), [sort])
  const rows = useMemo(() => {
    const t = today(), week = addDays(t, 7)
    return all.filter((i) => (kind === 'all' || i.kind === kind)
      && (state === 'wszystkie' || (state === 'otwarte' ? i.status !== 'zamknieta' : i.status === state))
      && (!who || (who === '-' ? !i.assignee_id : i.assignee_id === who)) && (!firm || (firm === '-' ? !i.company_name : i.company_name === firm)) && (!weight || i.weight === Number(weight))
      && (!due || (due === 'po' ? isLate(i) : due === '7' ? !!i.due_date && i.due_date <= week : !i.due_date))
      && (!text || hits(text, i.title, i.description, i.location, i.company_name, i.num)))
      .sort(order)
  }, [all, kind, state, who, firm, weight, due, text, order])
  const chosen = sel ? all.filter((i) => sel.has(i.id)).sort(order) : [], hidden = chosen.filter((i) => !rows.includes(i)).length, allIn = !!sel && rows.length > 0 && rows.every((i) => sel.has(i.id))
  const toggle = (ids: string[], on: boolean) => setSel((s) => { const n = new Set(s); for (const id of ids) if (on) n.add(id); else n.delete(id); return n })
  const count = (k: string) => all.filter((i) => i.status !== 'zamknieta' && (k === 'all' || i.kind === k)).length
  const edit = lvl('sprawy') === 2
  const csv = () => exportCsv(`sprawy_${project?.code ?? ''}_${today()}.csv`, ['Nr', 'Rodzaj', 'Treść', 'Opis', 'Waga', 'Status', 'Termin', 'Odpowiada', 'Firma', 'Miejsce', 'Dodano'], rows.map((i) => [i.num, ISSUE_KINDS[i.kind], i.title, i.description, WEIGHTS[i.weight], ISSUE_STATUS[i.status], i.due_date, i.assignee_id ? personName(i.assignee_id) : '', i.company_name, i.location, i.created_at.slice(0, 10)]))
  return (
    <>
      <div className="head"><h1>Sprawy</h1>
        {rows.length > 0 && !sel && <button className="btn" onClick={() => setSel(new Set(rows.map((i) => i.id)))}><FileOutput />Raport</button>}
        <button className="btn ghost ico hide-s" title="Drukuj listę" aria-label="Drukuj listę" onClick={() => print()}><Printer /></button>
        <button className="btn ghost ico" title="Pobierz do Excela" aria-label="Pobierz do Excela" onClick={csv}><Download /></button>
        {edit && <button className="btn pri" onClick={() => setAdd(true)}><Plus />Nowa sprawa</button>}
      </div>
      <div className="only-print small">{project?.name}, stan na {fmt(today())}</div>
      <div style={{ marginBottom: 12 }}><Chips label="Rodzaj" v={kind} set={setKind} items={[['all', `Wszystkie ${count('all')}`], ...(Object.entries(ISSUE_KINDS).filter(([k]) => k !== 'ryzyko') as [IssueKind, string][]).map(([k, l]) => [k, `${l} ${count(k)}`] as const)]} /></div>
      <div className="filters">
        <input type="search" placeholder="Szukaj" aria-label="Szukaj" value={text} onChange={(e) => setText(e.target.value)} />
        <select aria-label="Status" value={state} onChange={(e) => setState(e.target.value)}><option value="otwarte">Otwarte</option><option value="wszystkie">Otwarte i zamknięte</option>{Object.entries(ISSUE_STATUS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <select aria-label="Osoba" value={who} onChange={(e) => setWho(e.target.value)}><option value="">Wszystkie osoby</option><option value={me.id}>Moje</option><option value="-">Nieprzypisane</option>{people.filter((p) => p.id !== me.id).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select>
        {firms.length > 0 && <select aria-label="Firma" value={firm} onChange={(e) => setFirm(e.target.value)}><option value="">Wszystkie firmy</option><option value="-">Bez firmy</option>{firms.map((f) => <option key={f} value={f}>{f}</option>)}</select>}
        <select aria-label="Waga" value={weight} onChange={(e) => setWeight(e.target.value)}><option value="">Każda waga</option>{Object.entries(WEIGHTS).reverse().map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <select aria-label="Termin" value={due} onChange={(e) => setDue(e.target.value)}><option value="">Każdy termin</option><option value="po">Po terminie</option><option value="7">Do 7 dni</option><option value="brak">Bez terminu</option></select>
        <select aria-label="Kolejność" value={sort} onChange={(e) => setSort(e.target.value)}><option value="waga">Od najważniejszych</option><option value="termin">Według terminu</option><option value="data">Od najnowszych</option></select>
      </div>
      {sel && <div className="card pickbar"><Chk v={allIn} set={(on) => toggle(rows.map((i) => i.id), on)}>Cała lista ({rows.length})</Chk><span className="grow small"><b>Zaznaczono {chosen.length}</b>{hidden > 0 && `, w tym ${hidden} poza filtrem`}</span><button className="btn sm pri" disabled={!chosen.length} onClick={() => setReport(true)}><FileOutput />Utwórz raport</button><button className="btn ghost ico sm" aria-label="Zakończ zaznaczanie" onClick={() => setSel(null)}><X /></button></div>}
      <div className="card">
        {rows.map((i) => <IssueRow key={i.id} i={i} picked={sel ? sel.has(i.id) : undefined} onClick={() => (sel ? toggle([i.id], !sel.has(i.id)) : go(`p/${projectId}/sprawy/${i.id}`))} />)}
        {!rows.length && <Empty title={all.length ? 'Nic nie pasuje do filtrów' : 'Nie ma jeszcze żadnych spraw'} action={!all.length && edit && <button className="btn pri" onClick={() => setAdd(true)}><Plus />Dodaj pierwszą</button>}>{!all.length && 'Najszybciej dodasz je wprost na rysunku: otwórz rzut i dotknij miejsca.'}</Empty>}
      </div>
      {add && <NewIssue projectId={projectId} init={kind === 'all' ? undefined : { kind }} onClose={() => setAdd(false)} />}
      {report && <IssueReport projectId={projectId} issues={chosen} recipient={firm && firm !== '-' ? firm : who && who !== '-' && who !== me.id ? personName(who) : ''} onClose={() => setReport(false)} />}
      {seg[3] && <IssueDrawer key={seg[3]} id={seg[3]} onClose={() => go(`p/${projectId}/sprawy`)} />}
    </>
  )
}
