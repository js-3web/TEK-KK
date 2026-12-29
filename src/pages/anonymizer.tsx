// Anonimizator: przygotowanie dokumentów, zanim trafią do aplikacji i do Claude.
// Całość działa na komputerze użytkownika. Kod obliczeń jest w src/lib/anon.
import { AlertTriangle, Bot, Check, ChevronLeft, ChevronRight, Download, EyeOff, FileText, FolderDown, FolderOpen, KeyRound, MoreHorizontal, Play, Plus, RotateCcw, ShieldCheck } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Chunk, DocView, EntryView } from '../lib/anon/batch'
import { anon, getLists, guess, saveLists, useAnon, type Pick } from '../lib/anon/client'
import { CATEGORIES, type Cat } from '../lib/anon/detect'
import { canFolder, fromDrop, fromInput, saveAs } from '../lib/anon/folder'
import type { Preset } from '../lib/anon/presets'
import { today } from '../lib/dates'
import { fmtSize } from '../lib/files'
import { useLevel, useMe } from '../lib/session'
import { AiJobForm } from '../ui/aijob'
import { Area, Badge, Chips, Chk, confirmAsk, Drop, Empty, F, FileBtn, FormModal, hits, plural, Sel, toast, Txt } from '../ui/ui'
import { DxfView } from './anon-dxf'
import { PdfView } from './anon-pdf'
import { AddDocs } from './documents'

const PRESETS: Record<Preset, string> = { analiza: 'Do analizy przez Claude: ukryj wszystko', ewidencja: 'Umowa lub faktura do ewidencji: zostaw firmy, NIP, numery, kwoty i daty' }
const MODES = [['max', 'Maksymalna'], ['balanced', 'Zrównoważona'], ['min', 'Tylko pewne']] as const
export const AI_NOTE = 'Uwaga: materiał jest zanonimizowany. Znaczniki w nawiasach, np. [OSOBA_1] albo [FIRMA_2], zastępują prawdziwe dane. Ten sam znacznik to zawsze ta sama osoba, firma albo liczba. Nie zgaduj, co jest pod spodem, i nie zakładaj kontrahentów ani osób o nazwach będących znacznikami.'
const run = (p: Promise<unknown>) => void p.catch((e: Error) => toast(e.message, true))
const mime = (n: string) => (n.endsWith('.pdf') ? 'application/pdf' : n.endsWith('.docx') ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : n.endsWith('.dxf') ? 'image/vnd.dxf' : 'text/plain')
const blob = (d: Uint8Array, type: string) => new Blob([d as BlobPart], { type })

export function AnonymizerPage({ projectId }: { projectId: string }) {
  const s = useAnon()
  return <>
    <div className="head"><h1>Anonimizator</h1>{s.state && !s.busy && <button className="btn" onClick={async () => { if (await confirmAsk('Zacząć nową paczkę?', s.keySaved ? 'Obecne pliki i decyzje znikną z pamięci przeglądarki.' : 'Nie pobrałeś jeszcze klucza. Bez niego nie sprawdzisz później, kto kryje się pod znacznikiem.', 'Zacznij od nowa')) anon.reset() }}><RotateCcw />Nowa paczka</button>}</div>
    {s.busy ? <Busy /> : s.pick ? <PickList list={s.pick} /> : !s.state ? <Start /> : s.result ? <Done projectId={projectId} /> : <Review />}
  </>
}

/** Czas w przybliżeniu: dokładniejszy zapis udawałby wiedzę, której program nie ma. */
const about = (s: number) => (s < 50 ? 'poniżej minuty' : `około ${Math.round(s / 60) || 1} min`)
const mmss = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`
function Busy() {
  const s = useAnon(), [now, setNow] = useState(Date.now), [asked, setAsked] = useState('')
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [])
  useEffect(() => setAsked(''), [s.moved])
  const [title, ...files] = s.busy.split('\n'), one = files.length ? files[0] : title, name = one.includes(': ') ? one.slice(0, one.lastIndexOf(': ')).split('/').at(-1)! : ''
  const still = now - s.moved, stop = (all: boolean) => { anon.interrupt(all); setAsked(all ? 'Kończę. Pokażę wszystko, co jest już gotowe.' : 'Przechodzę dalej, bez czekania na ' + name + '.') }
  return <div className="card pad stack an-busy"><b role="status">{title}</b><progress max={s.total || undefined} value={s.total ? s.done : undefined} />
    {files.length > 0 && <ul className="small an-now">{files.slice(0, 4).map((f) => <li key={f}>{f}</li>)}{files.length > 4 && <li>i jeszcze {files.length - 4}</li>}</ul>}
    <p className="small muted">Trwa {mmss(Math.max(0, now - s.since))}{s.eta > 15 && `, przewidywany czas: ${about(s.eta)}`}. Pliki są przetwarzane na tym urządzeniu. Możesz przejść do innego modułu, ale nie zamykaj tej karty.</p>
    {still > 25_000 && /skan/.test(s.busy) && <div className="note">Trudna strona, czytam ją od {mmss(still)}. Program sam odpuści po kilku minutach: zasłoni ją w całości, pokaże na liście uwag i pójdzie dalej.</div>}
    {asked ? <p className="small">{asked}</p> : <div className="row wrap"><button className="btn" onClick={() => stop(false)}>Nie czekaj na {name || 'ten plik'}</button><button className="btn" onClick={() => stop(true)}>Zakończ i pokaż, co gotowe</button></div>}
  </div>
}

function Start() {
  const s = useAnon(), [dict, setDict] = useState(false)
  return <div className="stack">
    <div className="card pad stack">
      <F l="Do czego przygotowujesz pliki"><Sel v={s.preset} set={(p) => run(anon.preset(p))} opts={PRESETS} /></F>
      <Drop onFiles={(f) => anon.choose(fromInput(f))} onDropped={(d) => run(fromDrop(d).then(anon.choose))}><b>Przeciągnij pliki lub cały folder albo kliknij, żeby wybrać</b><div className="small">PDF (także skany), Word .docx, rysunki .dxf, maile .eml i pliki .txt. Zanim program ruszy, pokaże listę, na której odznaczysz zbędne pliki.</div></Drop>
      <div className="row wrap"><FolderBtn /><button className="btn" onClick={() => setDict(true)}>Moje słowniki</button></div>
    </div>
    <div className="card pad stack s small">
      <h3 className="row"><ShieldCheck size={17} />Co się dzieje z plikami</h3>
      <p>Oryginały nie opuszczają tego urządzenia. Program działa w przeglądarce, a do aplikacji trafią tylko kopie, które sam zatwierdzisz.</p>
      <p>Nazwiska, firmy, adresy, numery i kwoty zamieniają się w znaczniki, np. [OSOBA_1]. Ta sama osoba ma wszędzie ten sam znacznik, więc Claude rozumie, kto jest kim.</p>
      <p>Logo, podpisy i pieczątki w PDF program zasłania sam, a jednym kliknięciem zdejmiesz zasłonę, która jest niepotrzebna. Nie znajdzie jednak wszystkiego, więc przed zapisem przejrzyj strony.</p>
      <p>W świetle RODO to pseudonimizacja (art. 4 pkt 5), a nie pełna anonimizacja: kto ma klucz, odtworzy dane. Klucza nie wysyłaj nikomu i nie wgrywaj do aplikacji.</p>
    </div>
    {dict && <Dictionaries onClose={() => setDict(false)} />}
  </div>
}
const FolderBtn = ({ sm }: { sm?: boolean }) => {
  const ref = useRef<HTMLInputElement>(null)
  if (!('webkitdirectory' in HTMLInputElement.prototype) || matchMedia('(pointer: coarse)').matches) return null
  return <><button className={'btn' + (sm ? ' sm' : '')} onClick={() => ref.current?.click()}><FolderOpen />{sm ? 'Dodaj folder' : 'Wybierz cały folder'}</button><input ref={ref} type="file" hidden multiple {...{ webkitdirectory: '' }} onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; if (f.length) anon.choose(fromInput(f)) }} /></>
}
// ---------- lista przed startem ----------
const sum = (l: Pick[]) => l.reduce((n, x) => n + (x.file?.size ?? 0), 0)
/** Pole wyboru dla całej grupy. Kreska oznacza, że zaznaczona jest tylko część. */
function ChkAll({ list, children }: { list: Pick[]; children: ReactNode }) {
  const can = list.filter((x) => !x.why), on = can.filter((x) => x.on).length, ref = useRef<HTMLInputElement>(null)
  useEffect(() => { if (ref.current) ref.current.indeterminate = on > 0 && on < can.length }, [on, can.length])
  return <label className="chk"><input ref={ref} type="checkbox" disabled={!can.length} checked={on > 0 && on === can.length} onChange={(e) => anon.tick(can.map((x) => x.rel), e.target.checked)} /><span>{children}</span></label>
}
function PickList({ list }: { list: Pick[] }) {
  const s = useAnon(), on = list.filter((x) => x.on), no = list.filter((x) => x.why).length
  const pdf = on.filter((x) => /\.pdf$/i.test(x.rel)), left = pdf.filter((x) => !x.peek).length, sumOf = (k: 'pages' | 'scans' | 'big') => pdf.reduce((n, x) => n + (x.peek?.[k] ?? 0), 0), scans = sumOf('scans') + sumOf('big'), t = guess(on)
  const by = new Map<string, Pick[]>()
  for (const x of list) { const d = x.rel.slice(0, Math.max(0, x.rel.lastIndexOf('/'))); by.set(d, [...(by.get(d) ?? []), x]) }
  const dirs = [...by]
  return <div className="stack">
    <div className="card">
      <div className="cardb stack s"><h2>Co anonimizować</h2>
        <p className="small muted">Odznacz pliki, które tego nie wymagają. Nie trafią do gotowych kopii, a na końcu zobaczysz ich spis.{no > 0 && ` ${plural(no, 'pliku', 'plików', 'plików')} program nie obsługuje, powód jest przy nazwie.`}</p>
        <div className="row wrap"><ChkAll list={list}><b>Zaznaczone: {on.length} z {list.length - no}</b>{on.length > 0 && <span className="muted">, {fmtSize(sum(on)) || '0 KB'}</span>}</ChkAll><span className="grow" /><FileBtn multiple className="btn sm" onFiles={(f) => anon.choose(fromInput(f))}><Plus />Dodaj pliki</FileBtn><FolderBtn sm /></div></div>
      <div className="an-list an-files">{dirs.map(([dir, l]) => <section key={dir}>
        {(dirs.length > 1 || dir) && <div className="an-cat"><ChkAll list={l}><b>{dir ? dir.replaceAll('/', ' › ') : 'Osobne pliki'}</b></ChkAll><span className="tiny muted nowrap">{fmtSize(sum(l))}</span></div>}
        {l.map((x) => <div className="an-row" key={x.rel}><Chk v={x.on} disabled={!!x.why} set={(v) => anon.tick([x.rel], v)}><span className={x.on ? '' : 'muted'}>{x.rel.split('/').at(-1)}</span>{(x.why || x.again) && <span className="tiny muted"> · {x.why || 'już jest w tej paczce'}</span>}</Chk><span className="tiny muted nowrap an-size">{x.peek && x.peek.pages > 0 && `${plural(x.peek.pages, 'strona', 'strony', 'stron')}${x.peek.scans + x.peek.big ? `, skany: ${x.peek.scans + x.peek.big}` : ''} · `}{fmtSize(x.file?.size) || '0 KB'}</span></div>)}
      </section>)}{!list.length && <Empty title="Lista jest pusta">W tym folderze nie ma plików.</Empty>}</div>
    </div>
    <div className="card pad stack"><SaveTo />
      {pdf.length > 0 && <p className="small" role="status">{left > 0 ? `Sprawdzam liczbę stron, zostało plików: ${left}. Możesz zacząć bez czekania.` : <>{plural(sumOf('pages'), 'strona', 'strony', 'stron')} PDF, w tym skany: {scans}. Analiza potrwa <b>{about(t.read)}</b>, a zapis z kontrolą {about(t.save)}. To szacunek, po pierwszej paczce będzie dokładniejszy.{scans > 60 && ' Skany czyta się najdłużej, więc przy tak dużej paczce zacznij od kilku plików.'}</>}</p>}
      <div className="row wrap"><button className="btn pri" disabled={!on.length} onClick={() => run(anon.add())}><Play />Rozpocznij: {plural(on.length, 'plik', 'pliki', 'plików')}</button><button className="btn" onClick={() => anon.unpick()}>{s.state ? 'Wróć bez dodawania' : 'Anuluj'}</button></div></div>
  </div>
}
/** Dokąd trafią gotowe kopie. */
function SaveTo() {
  const { folder } = useAnon()
  if (!canFolder()) return <p className="small muted">Gotowe kopie pobierzesz na końcu jako paczkę ZIP. Trafi do folderu pobierania przeglądarki. Własny folder da się wskazać w Chrome i Edge na komputerze.</p>
  return <div className="an-to"><FolderDown size={20} /><div className="grow"><b className="an-name">{folder ? `Kopie trafią do folderu „${folder.name}”` : 'Dokąd zapisać kopie?'}</b>
    <p className="small muted">{folder ? 'Program założy w nim nowy podfolder „anonimizacja_” z datą. Oryginałów nie zmienia.' : 'Wskaż folder, a program sam zapisze w nim gotowe kopie. Bez tego na końcu pobierzesz paczkę ZIP.'}</p></div>
    <div className="row wrap"><button type="button" className="btn sm" onClick={() => run(anon.pickFolder())}>{folder ? 'Zmień' : 'Wskaż folder'}</button>{folder && <button type="button" className="btn sm ghost" onClick={anon.noFolder}>Tylko ZIP</button>}</div></div>
}
function Dictionaries({ onClose }: { onClose: () => void }) {
  const [l] = useState(getLists), [never, setNever] = useState(l.never.join('\n')), [always, setAlways] = useState(l.always.join('\n'))
  const arr = (t: string) => [...new Set(t.split('\n').map((x) => x.trim()).filter(Boolean))]
  return <FormModal title="Moje słowniki" onClose={onClose} onSave={() => { saveLists({ never: arr(never), always: arr(always) }); toast('Zapisano na tym urządzeniu'); onClose() }}>
    <div className="stack"><F l="Nigdy nie ukrywaj" hint="jedna nazwa w wierszu"><Area v={never} set={setNever} placeholder="np. nazwa własnej firmy" style={{ minHeight: 110 }} /></F><F l="Zawsze ukrywaj" hint="jedna nazwa w wierszu"><Area v={always} set={setAlways} placeholder="np. kryptonim inwestycji" style={{ minHeight: 110 }} /></F>
      <p className="small muted">Słowniki zostają na tym urządzeniu. Działają od następnej paczki.</p></div></FormModal>
}

// ---------- przegląd ----------
type Filter = 'wszystkie' | 'ukryte' | 'widoczne' | 'niepewne'
function Review() {
  const s = useAnon(), st = s.state!, [sel, setSel] = useState(s.open?.doc ?? st.docs[0]?.id), [save, setSave] = useState(false), [side, setSide] = useState<'podglad' | 'lista'>('podglad')
  const doc = st.docs.find((d) => d.id === sel) ?? st.docs[0], own = st.skipped.filter((x) => x.own), lost = st.skipped.filter((x) => !x.own), used = st.entries.filter((e) => e.count > 0)
  const on = used.filter((e) => e.on).length, unsure = used.filter((e) => e.conf < 2 && e.user === null).length
  return <>
    <div className="card pad stack s">
      <div className="an-top"><F l="Do czego przygotowujesz pliki"><Sel v={s.preset} set={(p) => run(anon.preset(p))} opts={PRESETS} /></F><div className="f"><span>Ochrona</span><Chips label="Ochrona" v={st.mode} set={(m) => run(anon.setMode(m))} items={[...MODES]} /></div></div>
      <div className="row wrap"><Badge tone="org" icon={EyeOff}>Do ukrycia: {on}</Badge><Badge>Zostaje widoczne: {used.length - on}</Badge>{unsure > 0 && <Badge tone="warn" icon={AlertTriangle}>Niepewne: {unsure}</Badge>}<span className="grow" />
        <FileBtn multiple onFiles={(f) => anon.choose(fromInput(f))}><Plus />Dodaj pliki</FileBtn><button className="btn pri" disabled={!st.docs.some((d) => !d.error)} onClick={() => setSave(true)}><ShieldCheck />Zapisz i sprawdź</button></div>
      {lost.length > 0 && <details className="note warn"><summary>{plural(lost.length, 'pliku', 'plików', 'plików')} nie będzie w gotowych kopiach</summary><ul>{lost.map((x) => <li key={x.rel}><b>{x.rel}</b>: {x.why}</li>)}</ul></details>}
      {own.length > 0 && <p className="small muted">Odznaczone przed startem: {own.length}. Ich spis zobaczysz przy gotowych kopiach.</p>}
    </div>
    <div className="an-switch"><Chips label="Widok" v={side} set={setSide} items={[['podglad', 'Dokument'], ['lista', `Znalezione (${used.length})`]]} /></div>
    {doc ? <div className={'an-grid ' + side}><Preview key={doc.id} doc={doc} docs={st.docs} pick={setSel} entries={st.entries} /><Found entries={used} catOn={st.catOn} docs={st.docs} marksOn={st.marksOn} /></div> : <div className="card"><Empty title="Nie ma czego przeglądać">Żaden z wybranych plików nie jest obsługiwany.</Empty></div>}
    {save && <SaveForm onClose={() => setSave(false)} images={st.docs.some((d) => d.images > 0 || /obraz/.test(d.warnings.join()))} unsure={unsure} />}
  </>
}
function SaveForm({ onClose, images, unsure }: { onClose: () => void; images: boolean; unsure: number }) {
  const [noImages, setNo] = useState(false), [txt, setTxt] = useState(true)
  return <FormModal title="Zapisać kopie?" w={520} onClose={onClose} save="Zapisz i sprawdź" onSave={() => { onClose(); run(anon.export({ noImages, txt })) }}><div className="stack">
    {unsure > 0 && <div className="note warn">{plural(unsure, 'znalezisko jest niepewne', 'znaleziska są niepewne', 'znalezisk jest niepewnych')}. Przejrzyj je filtrem „Niepewne”, zanim zapiszesz.</div>}
    <Chk v={noImages} set={setNo}>Usuń też wszystkie pozostałe obrazy i zdjęcia{images ? '' : ' (w tych plikach ich nie widać)'}</Chk>
    <Chk v={txt} set={setTxt}>Dołącz także sam tekst (.txt), najwygodniejszy do wklejenia w rozmowę</Chk>
    <SaveTo />
    <p className="small muted">Po zapisie program otworzy każdą kopię jeszcze raz i sprawdzi, czy nic nie zostało. Jeśli coś znajdzie, sam to zasłoni i wskaże stronę do obejrzenia.</p></div></FormModal>
}

function Found({ entries, catOn, docs, marksOn }: { entries: EntryView[]; catOn: Record<Cat, boolean>; docs: DocView[]; marksOn: boolean }) {
  const [q, setQ] = useState(''), [f, setF] = useState<Filter>('wszystkie'), [open, setOpen] = useState<EntryView | null>(null), [add, setAdd] = useState(false)
  const list = entries.filter((e) => (f === 'wszystkie' || (f === 'ukryte' && e.on) || (f === 'widoczne' && !e.on) || (f === 'niepewne' && e.conf < 2 && e.user === null)) && (!q || hits(q, e.value, e.token)))
  const [hid, off] = docs.reduce(([a, b], d) => [a + d.marks[0], b + d.marks[1]], [0, 0])
  const cats = (Object.keys(CATEGORIES) as Cat[]).filter((c) => list.some((e) => e.cat === c))
  return <div className="card an-found">
    <div className="cardb stack s"><div className="row"><Txt v={q} set={setQ} type="search" placeholder="Szukaj" aria-label="Szukaj w znalezionych" /><button className="btn nowrap" onClick={() => setAdd(true)}><Plus />Dopisz</button></div>
      <Chips label="Filtr" v={f} set={setF} items={[['wszystkie', 'Wszystkie'], ['ukryte', 'Ukryte'], ['widoczne', 'Widoczne'], ['niepewne', 'Niepewne']]} />
      {f === 'niepewne' && list.length > 0 && <div className="row wrap"><button className="btn sm" onClick={() => run(anon.setUser(list.map((e) => e.key), true))}>Ukryj wszystkie niepewne</button><button className="btn sm" onClick={() => run(anon.setUser(list.map((e) => e.key), false))}>Zostaw wszystkie</button></div>}</div>
    <div className="an-list">{hid + off > 0 && f === 'wszystkie' && !q && <section><div className="an-cat"><Chk v={marksOn} set={(v) => run(anon.setMarks(v))}><b>Logo, podpisy, pieczątki</b></Chk><span className="tiny muted">{hid}</span></div>
      <p className="small muted an-pics">Zasłonięte miejsca: {hid}. W PDF kliknij zasłonę na stronie, żeby ją zdjąć. W Wordzie znikają małe obrazy oraz te z nagłówka i stopki.{off > 0 && ` Widoczne propozycje: ${off}, mają przerywaną ramkę. Kliknij, żeby zasłonić.`}</p></section>}{cats.map((c) => <section key={c}>
      <div className="an-cat"><Chk v={catOn[c]} set={(v) => run(anon.setCat(c, v))}><b>{CATEGORIES[c]}</b></Chk><span className="tiny muted">{list.filter((e) => e.cat === c).length}</span></div>
      {list.filter((e) => e.cat === c).sort((a, b) => a.token.localeCompare(b.token, 'pl', { numeric: true })).map((e) => <div className="an-row" key={e.key}>
        <Chk v={e.on} set={(v) => run(anon.setUser([e.key], v))}><span className={e.on ? 'strong' : 'muted'}>{e.value}</span> <span className="tiny muted">{e.token} · {e.count}×{e.conf < 2 && e.user === null ? ' · niepewne' : ''}</span></Chk>
        <button className="btn ghost ico sm" aria-label={`Więcej: ${e.value}`} onClick={() => setOpen(e)}><MoreHorizontal /></button></div>)}
    </section>)}{!cats.length && <Empty title={entries.length ? 'Nic nie pasuje' : 'Nic nie znaleziono'} />}</div>
    {open && <EntryForm e={open} onClose={() => setOpen(null)} />}
    {add && <ManualForm value="" onClose={() => setAdd(false)} />}
  </div>
}
function EntryForm({ e, onClose }: { e: EntryView; onClose: () => void }) {
  const [cat, setCat] = useState<Cat>(e.cat)
  const never = async () => { const l = getLists(); saveLists({ ...l, never: [...new Set([...l.never, e.value])] }); await anon.setUser([e.key], false); toast('Zapamiętano na tym urządzeniu'); onClose() }
  return <FormModal title={e.value} w={460} onClose={onClose} onSave={async () => { if (cat !== e.cat) await anon.setCategory(e.key, cat); onClose() }}><div className="stack"><F l="Kategoria"><Sel v={cat} set={setCat} opts={CATEGORIES} /></F>
    <p className="small muted">Występuje {e.count}× w {plural(e.docs, 'dokumencie', 'dokumentach', 'dokumentach')}. Znacznik: {e.token}. Każda decyzja działa we wszystkich plikach paczki.</p>
    <button type="button" className="btn" onClick={() => run(never())}>Nigdy nie ukrywaj tej nazwy</button></div></FormModal>
}
function ManualForm({ value, onClose }: { value: string; onClose: () => void }) {
  const [v, setV] = useState(value), [cat, setCat] = useState<Cat>('OSOBA')
  return <FormModal title="Ukryj we wszystkich plikach" w={460} save="Ukryj" onClose={onClose} onSave={async () => { await anon.addManual(v, cat); onClose() }}><div className="stack"><F l="Tekst do ukrycia"><Txt v={v} set={setV} autoFocus /></F><F l="Co to jest"><Sel v={cat} set={setCat} opts={CATEGORIES} /></F></div></FormModal>
}

// ---------- podgląd dokumentu ----------
function Preview({ doc, docs, pick, entries }: { doc: DocView; docs: DocView[]; pick: (id: string) => void; entries: EntryView[] }) {
  const s = useAnon(), pdf = doc.pages > 0, cad = doc.spaces ?? [], [space, setSpace] = useState(0), [page, setPage] = useState(s.open?.doc === doc.id ? s.open.page : 0), [jump, setJump] = useState(0), [look, setLook] = useState<'zaznaczenia' | 'wynik'>('zaznaczenia'), [mode, setMode] = useState<'strona' | 'tekst'>('strona'), [picked, setPicked] = useState(''), [form, setForm] = useState<string | null>(null), box = useRef<HTMLDivElement>(null)
  const go = (p: number) => { setPage(Math.min(doc.pages - 1, Math.max(0, p))); setJump((j) => j + 1) }
  const byKey = useMemo(() => new Map(entries.map((e) => [e.key, e])), [entries])
  useEffect(() => { // zaznaczony myszą tekst można od razu ukryć
    const f = () => { const x = getSelection(), t = x?.toString().replace(/\s+/g, ' ').trim() ?? ''; setPicked(t.length > 1 && t.length < 200 && box.current?.contains(x!.anchorNode) ? t : '') }
    document.addEventListener('selectionchange', f)
    return () => document.removeEventListener('selectionchange', f)
  }, [])
  const toggle = (key: string) => { const e = byKey.get(key); if (e && !getSelection()?.toString()) run(anon.setUser([key], !e.on)) }
  return <div className="card an-doc">
    <div className="cardb stack s">
      <Sel aria-label="Dokument" v={doc.id} set={pick} opts={docs.map((d) => [d.id, `${d.rel}${d.error ? ' (błąd)' : ` (${d.found})`}`] as const)} />
      {doc.error ? <div className="note crit">{doc.error}. Tego pliku nie będzie w wyniku.</div> : <div className="row wrap">
        {pdf && <div className="row an-nav"><button className="btn ico sm" aria-label="Poprzednia strona" disabled={!page} onClick={() => go(page - 1)}><ChevronLeft /></button><Sel aria-label="Strona" v={String(page)} set={(v) => go(+v)} opts={doc.sizes.map((_, i) => [String(i), `Strona ${i + 1} z ${doc.pages}${doc.segments[i]?.ocr ? ' (skan)' : ''}`] as const)} /><button className="btn ico sm" aria-label="Następna strona" disabled={page >= doc.pages - 1} onClick={() => go(page + 1)}><ChevronRight /></button></div>}
        {cad.length > 1 && mode === 'strona' && <Sel aria-label="Arkusz" className="in an-space" v={String(space)} set={(v) => setSpace(+v)} opts={cad.map((x, i) => [String(i), x] as const)} />}
        {(pdf || cad.length > 0) && <Chips label="Rodzaj podglądu" v={mode} set={setMode} items={[['strona', pdf ? 'Strona' : 'Rysunek'], ['tekst', 'Tekst']]} />}
        <Chips label="Co pokazać" v={look} set={setLook} items={[['zaznaczenia', 'Znalezione'], ['wynik', 'Na gotowo']]} /></div>}
      {doc.todo.length > 0 && <div className="note warn row wrap an-todo"><b>Do sprawdzenia:</b>{doc.todo.slice(0, 30).map((t) => <button key={t.page} className="btn sm" title={t.why} onClick={() => go(t.page)}>str. {t.page + 1}</button>)}{doc.todo.length > 30 && <span>i jeszcze {doc.todo.length - 30}</span>}</div>}
      {doc.warnings.length > 0 && !doc.error && <details className="note warn"><summary>{plural(doc.warnings.length, 'uwaga', 'uwagi', 'uwag')} do tego pliku</summary><ul>{doc.warnings.map((w) => <li key={w}>{w}</li>)}</ul></details>}
    </div>
    <div ref={box}>{doc.error ? null : cad.length > 0 && mode === 'strona' ? <DxfView key={space} doc={doc} space={space} look={look} toggle={toggle} /> : pdf && mode === 'strona' ? <PdfView doc={doc} look={look} toggle={toggle} page={page} onPage={setPage} jump={jump} /> : <div className="an-text" onClick={(e) => { const k = (e.target as HTMLElement).dataset?.k; if (k) toggle(k) }}>{(pdf ? [page, ...doc.segments.flatMap((x, i) => (x.page === undefined ? [i] : []))] : doc.segments.map((_, i) => i)).map((i) => <TextSeg key={i} doc={doc} seg={i} look={look} byKey={byKey} />)}</div>}</div>
    {picked && <div className="an-pick"><span className="clip grow">„{picked}”</span><button className="btn pri sm" onMouseDown={(e) => e.preventDefault()} onClick={() => setForm(picked)}><EyeOff />Ukryj</button></div>}
    {form !== null && <ManualForm value={form} onClose={() => { setForm(null); getSelection()?.removeAllRanges() }} />}
  </div>
}
function TextSeg({ doc, seg, look, byKey }: { doc: DocView; seg: number; look: string; byKey: Map<string, EntryView> }) {
  const { version } = useAnon(), [c, setC] = useState<Chunk[] | null>(null)
  useEffect(() => { let live = true; anon.view(doc.id, seg).then((x) => live && setC(x), (e: Error) => toast(e.message, true)); return () => { live = false } }, [doc.id, seg, version])
  return <section><h3>{doc.segments[seg]?.label}</h3><div className="pre">{c === null ? 'Wczytuję…' : c.map((x, i): ReactNode => !x.key ? x.t : look === 'wynik' ? (x.on ? <mark key={i} data-k={x.key} className="an out" title={x.t}>{byKey.get(x.key)?.token}</mark> : x.t) : <mark key={i} data-k={x.key} className={'an ' + (x.on ? 'on' : 'off')} title={`${byKey.get(x.key)?.token ?? ''}: kliknij, żeby ${x.on ? 'zostawić' : 'ukryć'}`}>{x.t}</mark>)}</div></section>
}
// ---------- wynik ----------
function Done({ projectId }: { projectId: string }) {
  const s = useAnon(), st = s.state!, res = s.result!, me = useMe(), lvl = useLevel(projectId), [give, setGive] = useState<'dok' | 'ai' | null>(null)
  const top = st.docs.filter((d) => !d.parent), good = st.docs.filter((d) => d.out?.name), bad = st.docs.filter((d) => !d.out?.name), stamp = today()
  const files = useMemo(() => good.map((d) => { const f = res.files.find((x) => x.name === d.out!.name)!; return new File([f.data as BlobPart], f.name.split('/').at(-1)!, { type: mime(f.name) }) }), [res]) // eslint-disable-line react-hooks/exhaustive-deps
  const own = st.skipped.filter((x) => x.own), lost = st.skipped.filter((x) => !x.own), total = top.length + lost.filter((x) => !x.rel.includes(' › ')).length, ok = top.filter((d) => d.out?.name).length
  const missed = [...new Map(st.docs.flatMap((d) => d.out?.missed ?? []).map((m) => [m.value, m])).values()]
  const told = (r: Awaited<ReturnType<typeof saveAs>>, what: string) => { if (r) toast(r === 'wskazane' ? `${what} we wskazanym miejscu` : `${what} w folderze pobierania przeglądarki`); return !!r }
  const zip = async () => told(await saveAs(`anonimizacja_${stamp}.zip`, async () => blob(await anon.zip(stamp), 'application/zip'), 'tekkk-zip'), 'Paczka ZIP jest')
  const key = async () => { if (told(await saveAs(`KLUCZ_NIE_WYSYLAC_${stamp}.csv`, () => new Blob([res.key], { type: 'text/csv' }), 'tekkk-klucz'), 'Klucz jest')) anon.keySaved() }
  const other = async () => { if (await anon.pickFolder()) await anon.toFolder() }
  const disk = s.disk, saved = !!disk?.done && !disk.err
  return <div className="stack">
    <div className="card pad stack">
      <h2>{good.length ? `Gotowe: ${plural(good.length, 'plik', 'pliki', 'plików')}` : 'Nie ma żadnej kopii'}</h2>
      <p>Wybrane pliki: {total}, zanonimizowane: {ok}{total > ok ? `, bez kopii: ${total - ok}. Powody są na liście niżej.` : '. Liczba się zgadza.'}{own.length > 0 && ` Odznaczone przed startem: ${own.length}, nie ma ich w kopiach.`}</p>
      {disk && (disk.err ? <div className="note crit">{disk.err} Wskaż inny folder albo pobierz paczkę ZIP.</div> : disk.done ? <div className="note ok row"><Check size={18} /><span className="an-name">Kopie są na dysku, w folderze <b>{disk.done.root.name} › {disk.done.name}</b>. Zapisane pliki: {disk.done.files.length}, w tym raport.</span></div> : <div className="note" role="status">Zapisuję w folderze: {disk.n} z {disk.total}</div>)}
      {good.length > 0 && <p className="small">Kontrola po zapisie obejmuje tekst. Logo, podpisy i pieczątki program rozpoznaje po kształcie i może się pomylić, więc przejrzyj strony: „Wróć do przeglądu” i widok „Na gotowo” pokazują strony tak, jak wyglądają w kopii.</p>}
      {missed.length > 0 && <div className="note warn stack s"><b>To wygląda na dane, a zostało widoczne</b>{missed.slice(0, 20).map((m) => <div className="row" key={m.value}><span className="grow clip">{CATEGORIES[m.cat]}: {m.value}</span><button className="btn sm" onClick={() => run(anon.addManual(m.value, m.cat))}>Ukryj i wróć</button></div>)}</div>}
      <div className="row wrap">
        {canFolder() && <button className={'btn' + (saved ? '' : ' pri')} disabled={!good.length || (!!disk && !disk.done && !disk.err)} onClick={() => run(other())}><FolderDown />{saved ? 'Zapisz w innym folderze' : 'Zapisz w folderze'}</button>}
        <button className={'btn' + (canFolder() ? '' : ' pri')} disabled={!good.length} onClick={() => run(zip())}><Download />Pobierz paczkę ZIP</button>
        <button className="btn" onClick={() => run(key())}><KeyRound />Pobierz klucz</button>
        {lvl('dokumenty') === 2 && <button className="btn" disabled={!good.length} onClick={() => setGive('dok')}><FileText />Dodaj do Dokumentów</button>}
        {me.is_admin && <button className="btn" disabled={!good.length} onClick={() => setGive('ai')}><Bot />Przekaż Claude</button>}
        <button className="btn ghost" onClick={() => anon.back()}>Wróć do przeglądu</button></div>
      <div className="note warn"><b>Klucz zostaje u Ciebie.</b> To lista znaczników i prawdziwych danych. Program nie dokłada go do kopii ani nie wgrywa do aplikacji. Trzymaj go tam, gdzie oryginały.</div>
    </div>
    <div className="card">{[...bad, ...good].map((d) => <div className="cardb an-res" key={d.id}><div className="row wrap"><Badge tone={d.out?.status === 'OK' ? 'ok' : d.out?.status === 'SPRAWDŹ' ? 'warn' : 'crit'}>{d.out?.status === 'OK' ? 'Tekst sprawdzony' : d.out?.status === 'SPRAWDŹ' ? 'Przejrzyj' : 'Bez kopii'}</Badge><b className="grow an-name">{d.out?.name || d.rel}</b>{d.out?.name && <span className="tiny muted">podmian: {d.out.n}</span>}</div>
      {d.out?.issues.map((w) => <p className="small muted" key={w}>{w}</p>)}
      {d.out?.name && d.todo.length > 0 && <div className="small stack s an-fix"><b>Obejrzyj te strony. Możesz je poprawić ręcznie, bez ponownej analizy:</b>{d.todo.slice(0, 12).map((t) => <div className="row" key={t.page}><button className="btn sm nowrap" onClick={() => anon.back(d.id, t.page)}>Pokaż str. {t.page + 1}</button><span className="muted">{t.why}</span></div>)}{d.todo.length > 12 && <span className="muted">oraz {plural(d.todo.length - 12, 'strona', 'strony', 'stron')}, pełna lista jest w przeglądzie</span>}</div>}</div>)}
      {lost.map((x) => <div className="cardb an-res" key={x.rel}><div className="row wrap"><Badge tone="crit">Bez kopii</Badge><b className="grow an-name">{x.rel}</b></div><p className="small muted">{x.why}</p></div>)}
      {own.length > 0 && <div className="cardb an-res"><div className="row wrap"><Badge>Odznaczone</Badge><b className="grow">{plural(own.length, 'plik', 'pliki', 'plików')} bez anonimizacji</b></div><p className="small muted">Nie ma ich w gotowych kopiach. Oryginały zawierają prawdziwe dane, więc zanim je komuś przekażesz, upewnij się, że naprawdę możesz.</p><ul className="small an-own">{own.map((x) => <li key={x.rel}>{x.rel.replaceAll('/', ' › ')}</li>)}</ul></div>}</div>
    {give === 'dok' && <AddDocs projectId={projectId} init={files} onClose={() => setGive(null)} />}
    {give === 'ai' && <AiJobForm kind={s.preset === 'ewidencja' ? 'umowy_pliki' : 'ustalenia'} projectId={projectId} init={{ files, note: AI_NOTE }} onClose={() => setGive(null)} />}
  </div>
}
