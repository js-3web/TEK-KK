import { CheckCircle2, Download, FileUp, Image, Mail, Mic, Paperclip, Phone, Plus, ScrollText, Sparkles, Trash2, Users, FileText, type LucideIcon } from 'lucide-react'
import { useState } from 'react'
import { exportCsv } from '../lib/csv'
import { fmt, MONTHS, today } from '../lib/dates'
import { ext, extractText } from '../lib/files'
import { DECISION_SOURCES, DECISION_STATUS } from '../lib/labels'
import { personName, useLevel, useMe } from '../lib/session'
import { insert, remove, update, useRow, useRows } from '../lib/store'
import type { Decision, DecisionSource } from '../lib/types'
import { AiJobForm } from '../ui/aijob'
import { addAttachments, Attachments, isImage } from '../ui/files'
import { Area, Badge, confirmAsk, DateIn, Drop, Empty, F, FormModal, go, hits, Modal, plural, Sel, toast, Txt, useForm, useRoute, useStored, type Tone } from '../ui/ui'

const ICON: Record<DecisionSource, LucideIcon> = { mail: Mail, spotkanie: Users, telefon: Phone, pismo: ScrollText, zdjecie: Image, audio: Mic, dokument: FileText, inne: FileText }
const TONE: Record<Decision['status'], Tone> = { obowiazuje: 'ok', do_potwierdzenia: 'warn', nieaktualne: '' }

export function DecisionsPage({ projectId }: { projectId: string }) {
  const me = useMe(), { seg } = useRoute(), lvl = useLevel(projectId), edit = lvl('ustalenia') === 2
  const all = useRows('decisions', (d) => d.project_id === projectId, [projectId]), files = useRows('attachments', (a) => a.parent_type === 'ustalenie')
  const [text, setText] = useState(''), [src, setSrc] = useState(''), [st, setSt] = useState(''), [order, setOrder] = useStored<string>('ustalenia-kolejnosc', 'nowe'), [add, setAdd] = useState(false), [ai, setAi] = useState(false)
  const rows = all.filter((d) => (!src || d.source === src) && (!st || d.status === st) && (!text || hits(text, d.title, d.content, d.participants, d.num))).sort((a, b) => { const k = (d: Decision) => `${d.happened_on}${d.happened_at ?? '99'}${d.created_at}`; return order === 'nowe' ? k(b).localeCompare(k(a)) : k(a).localeCompare(k(b)) })
  const months = [...new Set(rows.map((d) => d.happened_on.slice(0, 7)))], waiting = all.filter((d) => d.status === 'do_potwierdzenia')
  const csv = () => exportCsv(`ustalenia_${today()}.csv`, ['Nr', 'Data', 'Godzina', 'Ustalenie', 'Treść', 'Źródło', 'Uczestnicy', 'Status'], [...rows].reverse().map((d) => [d.num, d.happened_on, d.happened_at?.slice(0, 5), d.title, d.content, DECISION_SOURCES[d.source], d.participants, DECISION_STATUS[d.status]]))
  return <>
    <div className="head"><h1>Ustalenia</h1><button className="btn ghost ico" aria-label="Pobierz do Excela" title="Pobierz do Excela" onClick={csv}><Download /></button>{me.is_admin && <button className="btn" title="Claude rozpisze materiał na osobne ustalenia" onClick={() => setAi(true)}><Sparkles />Z plików przez Claude</button>}{edit && <button className="btn pri" onClick={() => setAdd(true)}><Plus />Dodaj ustalenie</button>}</div>
    {waiting.length > 0 && <div className="note warn row wrap" style={{ marginBottom: 12 }}><span className="grow">{plural(waiting.length, 'ustalenie czeka', 'ustalenia czekają', 'ustaleń czeka')} na potwierdzenie.</span>{st !== 'do_potwierdzenia' ? <button className="btn sm" onClick={() => setSt('do_potwierdzenia')}>Pokaż</button> : <><button className="btn sm" onClick={() => setSt('')}>Pokaż wszystkie</button>{edit && rows.length > 0 && <button className="btn sm" onClick={async () => { if (await confirmAsk(`Potwierdzić ${plural(rows.length, 'ustalenie', 'ustalenia', 'ustaleń')} z listy?`, 'Dostaną status „Obowiązuje”.', 'Potwierdź')) rows.forEach((d) => update('decisions', d.id, { status: 'obowiazuje' })) }}><CheckCircle2 />Potwierdź całą listę</button>}</>}</div>}
    <div className="filters"><input type="search" placeholder="Szukaj w ustaleniach" aria-label="Szukaj" value={text} onChange={(e) => setText(e.target.value)} />
      <select aria-label="Źródło" value={src} onChange={(e) => setSrc(e.target.value)}><option value="">Każde źródło</option>{Object.entries(DECISION_SOURCES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      <select aria-label="Status" value={st} onChange={(e) => setSt(e.target.value)}><option value="">Każdy status</option>{Object.entries(DECISION_STATUS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      <select aria-label="Kolejność" value={order} onChange={(e) => setOrder(e.target.value)}><option value="nowe">Od najnowszych</option><option value="stare">Od najstarszych</option></select></div>
    {months.map((m) => <section key={m} style={{ marginBottom: 18 }}><h2 style={{ fontSize: 15, marginBottom: 6 }} className="muted">{MONTHS[Number(m.slice(5)) - 1]} {m.slice(0, 4)}</h2><div className="tl"><div className="card">{rows.filter((d) => d.happened_on.startsWith(m)).map((d) => { const I = ICON[d.source], n = files.filter((f) => f.parent_id === d.id).length
      return <button key={d.id} className="li dot" style={{ alignItems: 'flex-start' }} onClick={() => go(`p/${projectId}/ustalenia/${d.id}`)}><span className="num strong nowrap" style={{ width: 44 }}>{fmt(d.happened_on).slice(0, 5)}</span><I size={18} className="muted" style={{ flex: 'none', marginTop: 2 }} aria-label={DECISION_SOURCES[d.source]} /><span className="grow"><span className="t" style={d.status === 'nieaktualne' ? { textDecoration: 'line-through' } : undefined}>{d.title}</span>{d.content && <span className="s" style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{d.content}</span>}{d.participants && <span className="s">Uczestnicy: {d.participants}</span>}</span>
        <span className="row wrap" style={{ justifyContent: 'flex-end', gap: 5 }}>{n > 0 && <Badge icon={Paperclip}>{n}</Badge>}{d.ai_state === 'oczekuje' && <Badge icon={Sparkles}>Czeka na Claude</Badge>}<Badge tone={TONE[d.status]}>{DECISION_STATUS[d.status]}</Badge></span></button> })}</div></div></section>)}
    {!rows.length && <div className="card"><Empty title={all.length ? 'Nic nie pasuje do filtrów' : 'Rejestr ustaleń jest pusty'} action={!all.length && edit && <button className="btn pri" onClick={() => setAdd(true)}><FileUp />Dodaj mail, skan lub notatkę</button>}>{!all.length && 'Przeciągnij tu mail zapisany z Thunderbirda (.eml). Datę, uczestników i treść odczytam z niego sam.'}</Empty></div>}
    {add && <DecisionForm projectId={projectId} onClose={() => setAdd(false)} />}
    {ai && <AiJobForm fixed kind="ustalenia" projectId={projectId} onClose={() => setAi(false)} />}
    {seg[3] && <DecisionDrawer key={seg[3]} id={seg[3]} edit={edit} onClose={() => go(`p/${projectId}/ustalenia`)} />}
  </>
}

const sourceOf = (f: File): DecisionSource => (ext(f.name) === 'eml' ? 'mail' : isImage(f.name) || f.type.startsWith('image/') ? 'zdjecie' : f.type.startsWith('audio/') || ['m4a', 'mp3', 'wav', 'ogg'].includes(ext(f.name)) ? 'audio' : 'dokument')
function DecisionForm({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const me = useMe()
  const [v, set] = useForm<Partial<Decision>>({ happened_on: today(), happened_at: null, title: '', content: null, source: 'spotkanie', participants: null, status: 'do_potwierdzenia' })
  const [files, setFiles] = useState<File[]>([]), [ai, setAi] = useState(false), [busy, setBusy] = useState(false)
  const add = async (fs: File[]) => {
    setBusy(true); setFiles((x) => [...x, ...fs])
    const f = fs[0], p: Partial<Decision> = { source: sourceOf(f) }
    if (ext(f.name) === 'eml') {
      const r = await extractText(f)
      if (r.date) { const d = new Date(r.date); if (!Number.isNaN(d.getTime())) { p.happened_on = d.toLocaleDateString('sv-SE'); p.happened_at = d.toTimeString().slice(0, 5) } }
      if (!v.title) p.title = r.title?.replace(/^((re|odp|fwd?|pd):\s*)+/i, '')
      if (!v.content) p.content = r.text.split(/\n(?:On .+ wrote:|W dniu .+ (?:pisze|napisał).*:|-{3,} ?(?:Original|Wiadomość))/)[0].trim().slice(0, 6000)
      p.participants = r.people ?? null
      if (r.files?.length) setFiles((x) => [...x, ...r.files!])
    } else if (['docx', 'txt', 'pdf'].includes(ext(f.name)) && !v.title) p.title = f.name.replace(/\.[^.]+$/, '').replace(/_/g, ' ')
    set(p); setBusy(false)
  }
  const save = async () => {
    if (!v.title?.trim()) throw new Error('Wpisz, co ustalono')
    const id = insert('decisions', { ...v, title: v.title.trim(), project_id: projectId, created_by: me.id, ai_state: ai ? 'oczekuje' : 'brak' })
    if (ai) insert('ai_jobs', { project_id: projectId, kind: 'ustalenia', title: `Opracuj ustalenia: ${v.title.trim()}`, ref_type: 'decisions', ref_id: id })
    onClose(); toast('Zapisano')
    if (files.length) await addAttachments(files, 'ustalenie', id, projectId, projectId, 'ustalenia')
  }
  return (
    <FormModal title="Nowe ustalenie" w={680} onClose={onClose} onSave={save} disabled={busy}>
      <div className="stack">
        <Drop onFiles={(f) => void add(f)}><b>{busy ? 'Odczytuję…' : 'Mail (.eml), pismo, zdjęcie, nagranie'}</b><div className="small">{files.length ? files.map((f) => f.name).join(', ') : 'Możesz też wpisać ustalenie bez pliku'}</div></Drop>
        <F l="Co ustalono"><Txt autoFocus v={v.title} set={(title) => set({ title })} /></F>
        <F l="Treść"><Area v={v.content} set={(x) => set({ content: x || null })} style={{ minHeight: 130 }} /></F>
        <div className="fg keep"><F l="Data"><DateIn v={v.happened_on} set={(d) => set({ happened_on: d ?? today() })} /></F><F l="Godzina" hint="opcjonalnie"><input type="time" className="in" value={v.happened_at?.slice(0, 5) ?? ''} onChange={(e) => set({ happened_at: e.target.value || null })} /></F>
          <F l="Źródło"><Sel v={v.source} set={(source) => set({ source })} opts={DECISION_SOURCES} /></F><F l="Status"><Sel v={v.status} set={(status) => set({ status })} opts={DECISION_STATUS} /></F><F l="Uczestnicy" w2><Txt v={v.participants} set={(x) => set({ participants: x || null })} /></F></div>
        {me.is_admin && <label className="chk"><input type="checkbox" checked={ai} onChange={(e) => setAi(e.target.checked)} /><span>Zleć Claude wyciągnięcie z tego ustaleń, terminów i osób</span></label>}
      </div>
    </FormModal>
  )
}
function DecisionDrawer({ id, edit, onClose }: { id: string; edit: boolean; onClose: () => void }) {
  const d = useRow('decisions', id), me = useMe()
  const [draft, setDraft] = useState<Partial<Decision>>({})
  if (!d) return null
  const v = { ...d, ...draft }, type = (p: Partial<Decision>) => setDraft((x) => ({ ...x, ...p })), commit = () => { if (draft.title === '') delete draft.title; if (Object.keys(draft).length) update('decisions', id, draft); setDraft({}) }, set = (p: Partial<Decision>) => update('decisions', id, p)
  const issue = () => { const i = insert('issues', { project_id: d.project_id, kind: 'zadanie', title: d.title, description: `Z ustalenia nr ${d.num ?? ''} z ${fmt(d.happened_on)}`, created_by: me.id }); go(`p/${d.project_id}/sprawy/${i}`) }
  return (
    <Modal drawer title={`Ustalenie ${d.num ?? ''}`} onClose={() => { commit(); onClose() }} head={edit && <button className="btn ghost ico del" aria-label="Usuń ustalenie" onClick={async () => { if (await confirmAsk('Usunąć ustalenie?', 'Zwykle lepiej oznaczyć je jako nieaktualne, wtedy zostaje ślad.')) { onClose(); remove('decisions', id) } }}><Trash2 /></button>}>
      <div className="stack l">
        <div className="stack"><textarea className="in strong" style={{ fontSize: 17, minHeight: 48 }} aria-label="Co ustalono" disabled={!edit} value={v.title} onChange={(e) => type({ title: e.target.value })} onBlur={commit} /><Area aria-label="Treść" disabled={!edit} style={{ minHeight: 200 }} v={v.content} set={(x) => type({ content: x || null })} onBlur={commit} /></div>
        <div className="fg keep"><F l="Data"><DateIn disabled={!edit} v={d.happened_on} set={(x) => x && set({ happened_on: x })} /></F><F l="Godzina"><input type="time" className="in" disabled={!edit} value={d.happened_at?.slice(0, 5) ?? ''} onChange={(e) => set({ happened_at: e.target.value || null })} /></F><F l="Źródło"><Sel disabled={!edit} v={d.source} set={(source) => set({ source })} opts={DECISION_SOURCES} /></F><F l="Status"><Sel disabled={!edit} v={d.status} set={(status) => set({ status })} opts={DECISION_STATUS} /></F><F l="Uczestnicy" w2><Txt disabled={!edit} v={v.participants} set={(x) => type({ participants: x || null })} onBlur={commit} /></F></div>
        <div className="stack s"><h3>Pliki</h3><Attachments type="ustalenie" parentId={id} projectId={d.project_id} scope={d.project_id} module="ustalenia" edit={edit} camera /></div>
        <div className="row wrap">{edit && <button className="btn" onClick={issue}><Plus />Utwórz z tego zadanie</button>}{me.is_admin && (d.ai_state === 'oczekuje' ? <Badge icon={Sparkles}>Czeka na opracowanie przez Claude</Badge> : <button className="btn" onClick={() => { set({ ai_state: 'oczekuje' }); insert('ai_jobs', { project_id: d.project_id, kind: 'ustalenia', title: `Opracuj ustalenia: ${d.title}`, ref_type: 'decisions', ref_id: id }); toast('Dodano do kolejki zadań dla Claude') }}><Sparkles />Zleć opracowanie Claude</button>)}</div>
        <span className="small muted">Dodał(a) {personName(d.created_by)}, {fmt(d.created_at)}</span>
      </div>
    </Modal>
  )
}
