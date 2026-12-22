import { AlertTriangle, Archive, Columns2, Download, FileUp, History, MapPin, Plus, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { fmt, fmtTime, today } from '../lib/dates'
import { downloadFile, ext, fmtSize, storeFile, storeText } from '../lib/files'
import { BRANCHES } from '../lib/labels'
import { guessBranch, guessDrawing, nextRev, sameNumber, sortRevs } from '../lib/naming'
import { personName, useLevel, useMe } from '../lib/session'
import { insert, remove, update, useRow, useRows, useSync } from '../lib/store'
import type { Drawing, DrawingRevision } from '../lib/types'
import { Viewer } from '../ui/viewer'
import { Badge, BranchList, Chk, confirmAsk, DateIn, Drop, Empty, F, FormModal, go, hits, Modal, Tabs, toast, Txt, useForm, useRoute } from '../ui/ui'
import { TextSearch } from './search'

export function DrawingsPage({ projectId }: { projectId: string }) {
  const { seg, q } = useRoute()
  if (seg[3]) return <DrawingView key={seg[3]} projectId={projectId} id={seg[3]} focus={q.get('sprawa')} revParam={q.get('rew')} pageParam={Number(q.get('str')) || undefined} />
  return <DrawingList projectId={projectId} />
}

function DrawingList({ projectId }: { projectId: string }) {
  const lvl = useLevel(projectId)
  const drawings = useRows('drawings', (d) => d.project_id === projectId, [projectId])
  const revs = useRows('drawing_revisions', (r) => r.project_id === projectId, [projectId])
  const issues = useRows('issues', (i) => i.project_id === projectId && !!i.drawing_id && i.status !== 'zamknieta', [projectId])
  const [text, setText] = useState(''), [branch, setBranch] = useState(''), [arch, setArch] = useState(false)
  const [files, setFiles] = useState<File[] | null>(null)
  const edit = lvl('rysunki') === 2
  const list = useMemo(() => drawings.filter((d) => d.archived === arch && (!branch || d.branch === branch) && (!text || hits(text, d.number, d.title, d.branch)))
    .sort((a, b) => a.branch.localeCompare(b.branch, 'pl') || a.number.localeCompare(b.number, 'pl', { numeric: true })), [drawings, arch, branch, text])
  const groups = [...new Set(list.map((d) => d.branch))]
  const row = (d: Drawing) => {
    const cur = revs.find((r) => r.id === d.current_revision_id), n = revs.filter((r) => r.drawing_id === d.id).length, open = issues.filter((i) => i.drawing_id === d.id)
    const fresh = cur && Date.now() - new Date(cur.created_at).getTime() < 7 * 864e5 && n > 1
    return (
      <a className="li" key={d.id} href={`#/p/${projectId}/rysunki/${d.id}`}>
        <span className="grow"><span className="t">{d.number} <span style={{ fontWeight: 500 }}>{d.title}</span></span><span className="s">{cur ? `${cur.file_type.toUpperCase()}, dodano ${fmt(cur.created_at)}` : 'Brak pliku'}</span></span>
        <span className="row wrap">
          {fresh && <Badge tone="org">Nowa rewizja</Badge>}
          {open.length > 0 && <Badge tone={open.some((i) => i.weight === 4) ? 'crit' : 'info'} icon={MapPin} title="Otwarte sprawy">{open.length}</Badge>}
          {cur && <Badge title={`Rewizji: ${n}`}>rew. {cur.rev}</Badge>}
        </span>
      </a>
    )
  }
  return (
    <>
      <div className="head"><h1>Rysunki</h1>{edit && <button className="btn pri" onClick={() => setFiles([])}><FileUp />Dodaj rysunki lub rewizje</button>}</div>
      <div className="filters">
        <input type="search" placeholder="Numer lub tytuł" aria-label="Szukaj" value={text} onChange={(e) => setText(e.target.value)} />
        <select aria-label="Branża" value={branch} onChange={(e) => setBranch(e.target.value)}><option value="">Wszystkie branże</option>{[...new Set(drawings.map((d) => d.branch))].sort().map((b) => <option key={b}>{b}</option>)}</select>
        {drawings.some((d) => d.archived) && <Chk v={arch} set={setArch}>Wycofane</Chk>}
        <TextSearch projectId={projectId} />
      </div>
      {groups.map((g) => <div className="card" key={g} style={{ marginBottom: 14 }}><div className="ch"><h2>{g}</h2><span className="muted small">{list.filter((d) => d.branch === g).length}</span></div>{list.filter((d) => d.branch === g).map(row)}</div>)}
      {!list.length && <div className="card">{drawings.length ? <Empty title="Nic nie pasuje do filtrów" /> : <Empty title="Nie ma jeszcze rysunków" action={edit && <button className="btn pri" onClick={() => setFiles([])}><Plus />Dodaj rysunki</button>}>Wgraj pliki PDF lub DXF. Numer i rewizję odczytam z nazwy pliku.</Empty>}</div>}
      {files && <UploadDrawings projectId={projectId} drawings={drawings} revs={revs} start={files} onClose={() => setFiles(null)} />}
    </>
  )
}

// ---------- dodawanie wielu plików naraz ----------
interface Up { file: File; drawingId: string | null; number: string; title: string; branch: string; rev: string; note: string }
function UploadDrawings({ projectId, drawings, revs, start, only, onClose }: { projectId: string; drawings: Drawing[]; revs: DrawingRevision[]; start: File[]; only?: Drawing; onClose: () => void }) {
  const me = useMe()
  const make = (file: File): Up => {
    const g = guessDrawing(file.name)
    const d = only ?? drawings.find((x) => !x.archived && sameNumber(x.number, g.number))
    const last = d && sortRevs(revs.filter((r) => r.drawing_id === d.id))[0]
    return { file, drawingId: d?.id ?? null, number: d?.number ?? g.number, title: d?.title ?? g.title, branch: d?.branch ?? guessBranch(g.number, g.title, drawings), rev: g.rev || nextRev(last?.rev), note: '' }
  }
  const [rows, setRows] = useState<Up[]>(() => start.map(make))
  const [date, setDate] = useState<string | null>(today())
  const add = (fs: File[]) => {
    const ok = fs.filter((f) => ['pdf', 'dxf'].includes(ext(f.name)))
    if (ok.length < fs.length) toast(fs.some((f) => ext(f.name) === 'dwg') ? 'Pliku DWG przeglądarka nie odczyta. Zapisz go w ZWCAD jako DXF albo PDF' : 'Wczytuję tylko pliki PDF i DXF', true)
    setRows((r) => (only ? ok.slice(0, 1).map(make) : [...r, ...ok.map(make)]))
  }
  const set = (i: number, p: Partial<Up>) => setRows((r) => r.map((x, k) => {
    if (k !== i) return x
    const n = { ...x, ...p }
    if ('number' in p) { const d = drawings.find((y) => !y.archived && sameNumber(y.number, n.number)); n.drawingId = d?.id ?? null; if (d) { n.title = d.title; n.branch = d.branch } }
    return n
  }))
  const dupRev = (r: Up) => !!r.drawingId && revs.some((x) => x.drawing_id === r.drawingId && x.rev.toUpperCase() === r.rev.toUpperCase())
  const save = async () => {
    if (!rows.length) throw new Error('Wybierz pliki')
    if (rows.some((r) => !r.number.trim() || !r.rev.trim())) throw new Error('Uzupełnij numer i rewizję w każdym wierszu')
    const made = new Map<string, string>()
    for (const r of rows) {
      let id = r.drawingId ?? made.get(r.number.toUpperCase())
      if (!id) { id = insert('drawings', { project_id: projectId, number: r.number.trim(), title: r.title.trim(), branch: r.branch || 'Inne' }); made.set(r.number.toUpperCase(), id) }
      const s = await storeFile(r.file, projectId, 'rysunki')
      const revId = insert('drawing_revisions', { drawing_id: id, project_id: projectId, rev: r.rev.trim(), rev_date: date, file_path: s.file_path, file_name: s.file_name, size: s.size, file_type: ext(r.file.name) as 'pdf' | 'dxf', note: r.note || null, created_by: me.id })
      update('drawings', id, { current_revision_id: revId })
      if (ext(r.file.name) === 'pdf') void storeText(s.file_path, projectId, r.file)
    }
    toast(rows.length > 1 ? `Dodano ${rows.length} plików, trwa wysyłanie` : 'Dodano rysunek, trwa wysyłanie')
    onClose()
  }
  return (
    <FormModal title={only ? `Nowa rewizja: ${only.number}` : 'Dodaj rysunki lub rewizje'} w={980} onClose={onClose} onSave={save} disabled={!rows.length} save={rows.length > 1 ? `Dodaj ${rows.length} plików` : 'Dodaj'}>
      <div className="stack">
        <Drop accept=".pdf,.dxf" multiple={!only} onFiles={add}><b>Przeciągnij pliki albo dotknij, żeby wybrać</b><div className="small">PDF lub DXF, do 50 MB. Jeśli numer już istnieje, plik zostanie dodany jako kolejna rewizja.</div></Drop>
        {rows.length > 0 && <>
          <div style={{ maxWidth: 220 }}><F l="Data rewizji"><DateIn v={date} set={setDate} /></F></div>
          {rows.map((r, i) => (
            <div className="card pad stack s" key={i}>
              <div className="row"><b className="clip grow">{r.file.name}</b><span className="muted small nowrap">{fmtSize(r.file.size)}</span>{r.drawingId ? <Badge tone="info">nowa rewizja</Badge> : <Badge tone="ok">nowy rysunek</Badge>}<button type="button" className="btn ghost ico sm" aria-label="Pomiń plik" onClick={() => setRows((x) => x.filter((_, k) => k !== i))}><Trash2 /></button></div>
              <div className="fg c3 keep">
                <F l="Numer"><Txt v={r.number} set={(number) => set(i, { number })} disabled={!!only} /></F>
                <F l="Rewizja"><Txt v={r.rev} set={(rev) => set(i, { rev })} /></F>
                <F l="Branża"><Txt v={r.branch} set={(b) => set(i, { branch: b })} list="branze" disabled={!!r.drawingId} /></F>
                <F l="Tytuł" w2><Txt v={r.title} set={(title) => set(i, { title })} disabled={!!r.drawingId} /></F>
                {r.drawingId && <F l="Co się zmieniło" hint="zobaczą to wszyscy" w2><Txt v={r.note} set={(note) => set(i, { note })} /></F>}
              </div>
              {dupRev(r) && <div className="note warn">Rewizja {r.rev} tego rysunku już jest. Sprawdź, czy to na pewno nowy plik.</div>}
            </div>
          ))}
          <BranchList items={BRANCHES} />
        </>}
      </div>
    </FormModal>
  )
}

// ---------- pojedynczy rysunek ----------
function DrawingView({ projectId, id, focus, revParam, pageParam }: { projectId: string; id: string; focus: string | null; revParam: string | null; pageParam?: number }) {
  const lvl = useLevel(projectId), d = useRow('drawings', id), sync = useSync()
  const allRevs = useRows('drawing_revisions', (r) => r.project_id === projectId, [projectId])
  const drawings = useRows('drawings', (x) => x.project_id === projectId, [projectId])
  const issues = useRows('issues', (i) => i.drawing_id === id, [id])
  const [hist, setHist] = useState(false), [add, setAdd] = useState(false), [cmp, setCmp] = useState<string | null>(null)
  const revs = useMemo(() => sortRevs(allRevs.filter((r) => r.drawing_id === id)), [allRevs, id])
  if (!d) return <Empty title={sync.phase === 'start' ? 'Wczytuję…' : 'Nie ma takiego rysunku'} action={<button className="btn" onClick={() => go(`p/${projectId}/rysunki`)}>Lista rysunków</button>} />
  const cur = revs.find((r) => r.id === d.current_revision_id) ?? revs[0]
  const rev = revs.find((r) => r.id === revParam) ?? cur
  const old = !!rev && !!cur && rev.id !== cur.id
  const canCompare = revs.filter((r) => r.file_type === rev?.file_type && r.id !== rev?.id)
  const other = canCompare.find((r) => r.id === cmp)
  const edit = lvl('rysunki') === 2
  if (!rev) return <Empty title="Ten rysunek nie ma pliku" action={<><button className="btn" onClick={() => go(`p/${projectId}/rysunki`)}>Lista rysunków</button> {edit && <button className="btn pri" onClick={() => setAdd(true)}>Dodaj plik</button>}{add && <UploadDrawings only={d} projectId={projectId} drawings={drawings} revs={allRevs} start={[]} onClose={() => setAdd(false)} />}</>} />
  const pickRev = (rid: string) => { setCmp(null); go(`p/${projectId}/rysunki/${id}${rid === cur?.id ? '' : `?rew=${rid}`}`, true) }
  return (
    <>
      <Viewer key={rev.file_type + (focus ?? '')} projectId={projectId} title={`${d.number} ${d.title}`} subtitle={<>rew. {rev.rev}, {fmt(rev.rev_date ?? rev.created_at)}{old ? '' : ', obowiązuje'}</>} path={rev.file_path} type={rev.file_type} issues={issues} startPage={pageParam}
        link={{ drawing_id: id, revision_id: rev.id }} defaultKind="uwaga" canAdd={lvl('sprawy') === 2} backTo={`p/${projectId}/rysunki`} focusId={focus}
        compare={other ? { path: other.file_path, label: `rew. ${other.rev}`, current: `rew. ${rev.rev}` } : null}
        header={<>
          {canCompare.length > 0 && (other ? <button className="btn on later" onClick={() => setCmp(null)}><Columns2 />Zakończ porównanie</button> : <select aria-label="Porównaj z rewizją" value="" onChange={(e) => setCmp(e.target.value)}><option value="">Porównaj z…</option>{canCompare.map((r) => <option key={r.id} value={r.id}>rew. {r.rev}</option>)}</select>)}
          <button className="btn" aria-label={`Rewizje: ${revs.length}`} title="Historia rewizji" onClick={() => setHist(true)}><History /><span className="hide-s">Rewizje</span> {revs.length}</button>
        </>}
        banner={old ? <div className="note crit row wrap" style={{ borderRadius: 0 }}><AlertTriangle size={18} /><b className="grow">To jest nieaktualna rewizja {rev.rev}. Obowiązuje rewizja {cur!.rev}.</b><button className="btn sm" onClick={() => pickRev(cur!.id)}>Pokaż obowiązującą</button></div> : undefined} />
      {hist && <Revisions d={d} revs={revs} edit={edit} onAdd={() => setAdd(true)} onPick={(r) => { setHist(false); pickRev(r) }} onClose={() => setHist(false)} />}
      {add && <UploadDrawings only={d} projectId={projectId} drawings={drawings} revs={allRevs} start={[]} onClose={() => { setAdd(false); setHist(false); go(`p/${projectId}/rysunki/${id}`, true) }} />}
    </>
  )
}

function Revisions({ d, revs, edit, onAdd, onPick, onClose }: { d: Drawing; revs: DrawingRevision[]; edit: boolean; onAdd: () => void; onPick: (id: string) => void; onClose: () => void }) {
  const me = useMe()
  const [tab, setTab] = useState<'rewizje' | 'dane'>('rewizje')
  const [f, set] = useForm({ number: d.number, title: d.title, branch: d.branch })
  const del = async (r: DrawingRevision) => {
    if (!(await confirmAsk(`Usunąć rewizję ${r.rev}?`, 'Pliku nie da się odzyskać. Uwagi na rysunku zostaną.'))) return
    if (r.id === d.current_revision_id) update('drawings', d.id, { current_revision_id: revs.find((x) => x.id !== r.id)?.id ?? null })
    remove('drawing_revisions', r.id)
  }
  return (
    <Modal drawer title={d.number} onClose={onClose} foot={edit && <button className="btn pri" onClick={onAdd}><FileUp />Dodaj rewizję</button>}>
      {edit && <Tabs v={tab} set={setTab} items={[['rewizje', 'Rewizje'], ['dane', 'Dane rysunku']]} />}
      {tab === 'rewizje' ? revs.map((r) => (
        <div key={r.id} className="card pad stack s" style={{ marginBottom: 10 }}>
          <div className="row wrap"><b className="grow">Rewizja {r.rev}{r.rev_date ? `, ${fmt(r.rev_date)}` : ''}</b>{r.id === d.current_revision_id ? <Badge tone="ok">Obowiązuje</Badge> : <Badge>Nieaktualna</Badge>}</div>
          {r.note && <div className="pre">{r.note}</div>}
          <span className="small muted">{r.file_name}, {fmtSize(r.size)}. Dodał(a) {personName(r.created_by)}, {fmtTime(r.created_at)}</span>
          <div className="row wrap">
            <button className="btn sm" onClick={() => onPick(r.id)}>Pokaż</button>
            <button className="btn sm" onClick={() => void downloadFile(r.file_path, r.file_name).catch((e: Error) => toast(e.message, true))}><Download />Pobierz</button>
            {edit && r.id !== d.current_revision_id && <button className="btn sm" onClick={async () => { if (await confirmAsk(`Rewizja ${r.rev} ma obowiązywać?`, 'Wszyscy zobaczą ją jako aktualną.', 'Ustaw', false)) update('drawings', d.id, { current_revision_id: r.id }) }}>Ustaw jako obowiązującą</button>}
            {me.is_admin && <button className="btn sm ghost del" onClick={() => void del(r)}><Trash2 />Usuń</button>}
          </div>
        </div>
      )) : <div className="stack">
        <F l="Numer"><Txt v={f.number} set={(number) => set({ number })} /></F><F l="Tytuł"><Txt v={f.title} set={(title) => set({ title })} /></F><F l="Branża"><Txt v={f.branch} set={(branch) => set({ branch })} list="branze2" /></F><BranchList id="branze2" items={BRANCHES} />
        <div className="row wrap"><button className="btn pri" disabled={!f.number.trim()} onClick={() => { update('drawings', d.id, { number: f.number.trim(), title: f.title.trim(), branch: f.branch.trim() || 'Inne' }); toast('Zapisano') }}>Zapisz</button>
          <button className="btn" onClick={() => { update('drawings', d.id, { archived: !d.archived }); toast(d.archived ? 'Przywrócono' : 'Rysunek wycofany') }}><Archive />{d.archived ? 'Przywróć' : 'Wycofaj rysunek'}</button></div>
      </div>}
    </Modal>
  )
}
