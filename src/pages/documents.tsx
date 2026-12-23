import { Download, Eye, FileText, FileUp, MapPin, Plus, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { fmt, fmtTime, today } from '../lib/dates'
import { downloadFile, ext, extractText, fmtSize, loadFile, storeFile, storeText } from '../lib/files'
import { DOC_CATEGORIES, ROLE_KEYS, ROLES } from '../lib/labels'
import { personName, useLevel, useMe } from '../lib/session'
import { insert, remove, update, useRow, useRows, useSync } from '../lib/store'
import type { Doc, DocVersion, Role } from '../lib/types'
import { isImage } from '../ui/files'
import { Viewer } from '../ui/viewer'
import { Badge, BranchList, Chk, confirmAsk, DateIn, Drop, Empty, F, FormModal, go, hits, Modal, Tabs, toast, Txt, Area, useForm, useRoute } from '../ui/ui'
import { IssueDrawer, IssueRow, NewIssue } from './issues'
import { TextSearch } from './search'

export function DocumentsPage({ projectId }: { projectId: string }) {
  const { seg, q } = useRoute()
  if (seg[3]) return <DocumentView key={seg[3]} projectId={projectId} id={seg[3]} focus={q.get('sprawa')} verParam={q.get('wer')} pageParam={Number(q.get('str')) || undefined} />
  return <DocList projectId={projectId} />
}

const who = (v: Role[]) => (v.length === ROLE_KEYS.length ? 'Wszyscy w projekcie' : v.length ? v.map((r) => ROLES[r]).join(', ') : 'Tylko administrator')
function VisibilityPick({ v, set }: { v: Role[]; set: (r: Role[]) => void }) {
  return (
    <div className="stack s">
      <span className="small strong">Kto widzi dokument</span>
      <div className="row wrap"><button type="button" className="btn sm" onClick={() => set([...ROLE_KEYS])}>Wszyscy</button><button type="button" className="btn sm" onClick={() => set(['prezes'])}>Tylko ja i prezes</button><button type="button" className="btn sm" onClick={() => set([])}>Tylko ja</button></div>
      <div className="row wrap" style={{ gap: '0 18px' }}>{ROLE_KEYS.map((r) => <Chk key={r} v={v.includes(r)} set={(b) => set(b ? ROLE_KEYS.filter((x) => v.includes(x) || x === r) : v.filter((x) => x !== r))}>{ROLES[r]}</Chk>)}</div>
      <span className="tiny muted">Administrator widzi wszystko. Pozostali muszą też mieć w projekcie dostęp do modułu Dokumenty.</span>
    </div>
  )
}
/** Umowa domyślnie tylko dla administratora i prezesa, reszta dla wszystkich. */
const defaultVis = (cat: string): Role[] => (cat === 'Umowa' ? ['prezes'] : [...ROLE_KEYS])
const guessCat = (n: string) => { const t = n.toLowerCase(); return /umow|aneks|kontrakt/.test(t) ? 'Umowa' : /spec|stwior|\bst\b|wymagan/.test(t) ? 'Specyfikacja' : /opis/.test(t) ? 'Opis techniczny' : /decyzj|pozwol/.test(t) ? 'Decyzje i pozwolenia' : /geotech|badan|opini/.test(t) ? 'Badania i opinie' : /karta|deklar|dwu|aprobat/.test(t) ? 'Karty materiałowe' : /protok/.test(t) ? 'Protokoły' : 'Inne' }

function DocList({ projectId }: { projectId: string }) {
  const lvl = useLevel(projectId)
  const docs = useRows('documents', (d) => d.project_id === projectId, [projectId])
  const vers = useRows('document_versions', (v) => v.project_id === projectId, [projectId])
  const notes = useRows('issues', (i) => i.project_id === projectId && !!i.document_id && i.status !== 'zamknieta', [projectId])
  const [text, setText] = useState(''), [cat, setCat] = useState(''), [add, setAdd] = useState(false)
  const edit = lvl('dokumenty') === 2
  const list = useMemo(() => docs.filter((d) => (!cat || d.category === cat) && (!text || hits(text, d.title, d.category, d.note))).sort((a, b) => a.title.localeCompare(b.title, 'pl', { numeric: true })), [docs, cat, text])
  const cats = [...new Set([...DOC_CATEGORIES, ...docs.map((d) => d.category)])].filter((c) => list.some((d) => d.category === c))
  return (
    <>
      <div className="head"><h1>Dokumenty</h1>{edit && <button className="btn pri" onClick={() => setAdd(true)}><FileUp />Dodaj dokumenty</button>}</div>
      <div className="filters">
        <input type="search" placeholder="Szukaj tytułu" aria-label="Szukaj" value={text} onChange={(e) => setText(e.target.value)} />
        <select aria-label="Kategoria" value={cat} onChange={(e) => setCat(e.target.value)}><option value="">Wszystkie kategorie</option>{[...new Set(docs.map((d) => d.category))].sort().map((c) => <option key={c}>{c}</option>)}</select>
        <TextSearch projectId={projectId} />
      </div>
      {cats.map((c) => <div className="card" key={c} style={{ marginBottom: 14 }}><div className="ch"><h2>{c}</h2></div>
        {list.filter((d) => d.category === c).map((d) => {
          const v = vers.find((x) => x.id === d.current_version_id), n = notes.filter((i) => i.document_id === d.id).length
          return <a key={d.id} className="li" href={`#/p/${projectId}/dokumenty/${d.id}`}><FileText size={20} className="muted" style={{ flex: 'none' }} /><span className="grow"><span className="t">{d.title}</span><span className="s">{v ? `${ext(v.file_name).toUpperCase()}, ${fmtSize(v.size)}, ${fmt(v.version_date ?? v.created_at)}` : 'Brak pliku'}</span></span>
            {n > 0 && <Badge tone="info" icon={MapPin} title="Otwarte notatki i sprawy">{n}</Badge>}<span className="hide-s"><Badge icon={Eye}>{who(d.visibility)}</Badge></span>{v && <Badge>wer. {v.label}</Badge>}</a>
        })}</div>)}
      {!list.length && <div className="card">{docs.length ? <Empty title="Nic nie pasuje do filtrów" /> : <Empty title="Nie ma jeszcze dokumentów" action={edit && <button className="btn pri" onClick={() => setAdd(true)}><Plus />Dodaj dokumenty</button>}>Umowa, specyfikacja, opisy, decyzje. Dla każdego pliku ustalisz, kto go widzi.</Empty>}</div>}
      {add && <AddDocs projectId={projectId} onClose={() => setAdd(false)} />}
    </>
  )
}

interface Up { file: File; title: string; category: string; vis: Role[] }
export function AddDocs({ projectId, init, onClose }: { projectId: string; init?: File[]; onClose: () => void }) {
  const me = useMe()
  const make = (file: File): Up => { const category = guessCat(file.name); return { file, title: file.name.replace(/\.[^.]+$/, '').replace(/_(?!\d+\])/g, ' ').replace(/ {2,}/g, ' '), category, vis: defaultVis(category) } }
  const [rows, setRows] = useState<Up[]>(() => (init ?? []).map(make))
  const add = (fs: File[]) => setRows((r) => [...r, ...fs.map(make)])
  const set = (i: number, p: Partial<Up>) => setRows((r) => r.map((x, k) => (k === i ? { ...x, ...p } : x)))
  const save = async () => {
    if (rows.some((r) => !r.title.trim())) throw new Error('Każdy dokument musi mieć tytuł')
    for (const r of rows) await saveVersion(insert('documents', { project_id: projectId, title: r.title.trim(), category: r.category || 'Inne', visibility: r.vis, created_by: me.id }), projectId, r.file, { label: '1', version_date: today(), note: null })
    toast('Dodano, trwa wysyłanie'); onClose()
  }
  return (
    <FormModal title="Dodaj dokumenty" w={820} onClose={onClose} onSave={save} disabled={!rows.length} save={rows.length > 1 ? `Dodaj ${rows.length} plików` : 'Dodaj'}>
      <div className="stack">
        <Drop onFiles={add}><b>Przeciągnij pliki albo dotknij, żeby wybrać</b><div className="small">PDF, Word, zdjęcia i inne, do 50 MB. PDF otworzysz w aplikacji i dodasz do niego notatki.</div></Drop>
        {rows.map((r, i) => <div className="card pad stack" key={i}>
          <div className="row"><b className="clip grow">{r.file.name}</b><button type="button" className="btn ghost ico sm" aria-label="Pomiń plik" onClick={() => setRows((x) => x.filter((_, k) => k !== i))}><Trash2 /></button></div>
          <div className="fg"><F l="Tytuł"><Txt v={r.title} set={(title) => set(i, { title })} /></F><F l="Kategoria"><Txt v={r.category} list="kat" set={(category) => set(i, { category, vis: defaultVis(category) })} /></F></div>
          <VisibilityPick v={r.vis} set={(vis) => set(i, { vis })} />
        </div>)}
        <BranchList id="kat" items={DOC_CATEGORIES} />
      </div>
    </FormModal>
  )
}
async function saveVersion(docId: string, projectId: string, file: File, x: { label: string; version_date: string | null; note: string | null }) {
  const s = await storeFile(file, projectId, 'dokumenty')
  const vid = insert('document_versions', { document_id: docId, project_id: projectId, ...x, ...s })
  update('documents', docId, { current_version_id: vid })
  if (['pdf', 'docx', 'txt', 'eml'].includes(ext(file.name))) void storeText(s.file_path, projectId, file)
}

// ---------- pojedynczy dokument ----------
function DocumentView({ projectId, id, focus, verParam, pageParam }: { projectId: string; id: string; focus: string | null; verParam: string | null; pageParam?: number }) {
  const lvl = useLevel(projectId), d = useRow('documents', id), sync = useSync()
  const vers = useRows('document_versions', (v) => v.document_id === id, [id]).sort((a, b) => b.created_at.localeCompare(a.created_at))
  const notes = useRows('issues', (i) => i.document_id === id, [id])
  const [info, setInfo] = useState(false)
  if (!d) return <Empty title={sync.phase === 'start' ? 'Wczytuję…' : 'Nie ma takiego dokumentu albo nie masz do niego dostępu'} action={<button className="btn" onClick={() => go(`p/${projectId}/dokumenty`)}>Lista dokumentów</button>} />
  const cur = vers.find((v) => v.id === d.current_version_id) ?? vers[0], v = vers.find((x) => x.id === verParam) ?? cur
  const infoBtn = <button className="btn" aria-label="Wersje i dostęp" onClick={() => setInfo(true)}><Eye /><span className="hide-s">Wersje i dostęp</span></button>
  const panel = info && <DocInfo d={d} vers={vers} edit={lvl('dokumenty') === 2} onClose={() => setInfo(false)} />
  if (!v) return <><Empty title="Brak pliku" action={infoBtn} />{panel}</>
  const e = ext(v.file_name), kind = e === 'pdf' ? 'pdf' : isImage(v.file_name) ? 'img' : e === 'dxf' ? 'dxf' : null
  const banner = v.id !== cur?.id ? <div className="note crit row wrap" style={{ borderRadius: 0 }}><b className="grow">To jest starsza wersja {v.label}. Obowiązuje wersja {cur?.label}.</b><button className="btn sm" onClick={() => go(`p/${projectId}/dokumenty/${id}`, true)}>Pokaż obowiązującą</button></div> : undefined
  if (kind) return <><Viewer projectId={projectId} title={d.title} subtitle={`${d.category}, wersja ${v.label}`} path={v.file_path} type={kind} issues={notes} link={{ document_id: id }} defaultKind="notatka" canAdd={lvl('sprawy') === 2} backTo={`p/${projectId}/dokumenty`} focusId={focus} startPage={pageParam} header={infoBtn} banner={banner} />{panel}</>
  return <><TextDoc d={d} v={v} projectId={projectId} notes={notes} canAdd={lvl('sprawy') === 2} focus={focus} header={infoBtn} />{banner}{panel}</>
}
/** Word i pliki tekstowe: pokazujemy samą treść, a notatki obok. */
function TextDoc({ d, v, projectId, notes, canAdd, focus, header }: { d: Doc; v: DocVersion; projectId: string; notes: import('../lib/types').Issue[]; canAdd: boolean; focus: string | null; header: React.ReactNode }) {
  const [text, setText] = useState<string | null>(null), [add, setAdd] = useState<string | null>(null), [open, setOpen] = useState(focus)
  useEffect(() => { let live = true; loadFile(v.file_path).then((b) => extractText(new File([b], v.file_name))).then((r) => live && setText(r.text), (e: Error) => live && setText(e.message)); return () => { live = false } }, [v.file_path, v.file_name])
  return (
    <>
      <div className="head"><h1>{d.title}</h1>{header}<button className="btn" onClick={() => void downloadFile(v.file_path, v.file_name)}><Download />Pobierz</button>{canAdd && <button className="btn pri" onClick={() => setAdd(getSelection()?.toString().trim().slice(0, 500) ?? '')}><Plus />Notatka</button>}</div>
      <div className="grid2 doc2">
        <div className="card pad"><p className="small muted" style={{ marginBottom: 10 }}>Podgląd samej treści, bez formatowania. Zaznacz fragment i wybierz „Notatka”, żeby go zacytować.</p><div className="pre">{text === null ? 'Wczytuję…' : text || 'Tego typu pliku nie pokażę w aplikacji. Pobierz go.'}</div></div>
        <div className="card"><div className="ch"><h2>Notatki</h2></div>{notes.map((i) => <IssueRow key={i.id} i={i} onClick={() => setOpen(i.id)} />)}{!notes.length && <Empty title="Brak notatek" />}</div>
      </div>
      {add !== null && <NewIssue projectId={projectId} init={{ kind: 'notatka', document_id: d.id, description: add ? `„${add}”\n\n` : null }} onClose={() => setAdd(null)} />}
      {open && notes.some((n) => n.id === open) && <IssueDrawer id={open} onClose={() => setOpen(null)} />}
    </>
  )
}
function DocInfo({ d, vers, edit, onClose }: { d: Doc; vers: DocVersion[]; edit: boolean; onClose: () => void }) {
  const me = useMe()
  const [tab, setTab] = useState<'wersje' | 'dane'>('wersje')
  const [f, set] = useForm({ title: d.title, category: d.category, note: d.note, visibility: d.visibility })
  const [up, setUp] = useState<File | null>(null)
  const [nv, setNv] = useForm({ label: '', version_date: today() as string | null, note: '' })
  const del = async () => { if (await confirmAsk('Usunąć dokument?', 'Znikną wszystkie wersje i notatki. Tego nie da się cofnąć.')) { onClose(); go(`p/${d.project_id}/dokumenty`); remove('documents', d.id) } }
  return (
    <Modal drawer title={d.title} onClose={onClose}>
      {edit && <Tabs v={tab} set={setTab} items={[['wersje', 'Wersje'], ['dane', 'Dane i dostęp']]} />}
      {tab === 'wersje' ? <div className="stack">
        {vers.map((v) => <div key={v.id} className="card pad stack s"><div className="row"><b className="grow">Wersja {v.label}{v.version_date ? `, ${fmt(v.version_date)}` : ''}</b>{v.id === d.current_version_id && <Badge tone="ok">Obowiązuje</Badge>}</div>{v.note && <div>{v.note}</div>}<span className="small muted">{v.file_name}, {fmtSize(v.size)}. {personName(v.created_by)}, {fmtTime(v.created_at)}</span>
          <div className="row"><button className="btn sm" onClick={() => { onClose(); go(`p/${d.project_id}/dokumenty/${d.id}?wer=${v.id}`, true) }}>Pokaż</button><button className="btn sm" onClick={() => void downloadFile(v.file_path, v.file_name).catch((e: Error) => toast(e.message, true))}><Download />Pobierz</button></div></div>)}
        {edit && <div className="card pad stack"><b>Nowa wersja</b><Drop multiple={false} onFiles={(fs) => { setUp(fs[0]); setNv({ label: String(vers.length + 1) }) }}>{up ? up.name : 'Wybierz plik'}</Drop>
          {up && <><div className="fg keep"><F l="Oznaczenie"><Txt v={nv.label} set={(label) => setNv({ label })} /></F><F l="Data"><DateIn v={nv.version_date} set={(x) => setNv({ version_date: x })} /></F><F l="Co się zmieniło" w2><Txt v={nv.note} set={(note) => setNv({ note })} /></F></div>
            <button className="btn pri" onClick={async () => { try { await saveVersion(d.id, d.project_id, up, { ...nv, note: nv.note || null }); setUp(null); toast('Dodano wersję') } catch (e) { toast((e as Error).message, true) } }}>Zapisz wersję</button></>}</div>}
      </div> : <div className="stack">
        <F l="Tytuł"><Txt v={f.title} set={(title) => set({ title })} /></F><F l="Kategoria"><Txt v={f.category} set={(category) => set({ category })} list="kat2" /></F><BranchList id="kat2" items={DOC_CATEGORIES} />
        <F l="Uwagi"><Area v={f.note} set={(note) => set({ note: note || null })} /></F>
        <VisibilityPick v={f.visibility} set={(visibility) => set({ visibility })} />
        <div className="row"><button className="btn pri" disabled={!f.title.trim()} onClick={() => { update('documents', d.id, f); toast('Zapisano') }}>Zapisz</button><span className="grow" />{me.is_admin && <button className="btn ghost del" onClick={() => void del()}><Trash2 />Usuń dokument</button>}</div>
      </div>}
    </Modal>
  )
}
