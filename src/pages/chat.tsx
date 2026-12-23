import { AlertCircle, ArrowDown, ArrowLeft, Bell, BellOff, Bot, Camera, Check, Clock, Copy, Download, EllipsisVertical, FileText, Link2, LogIn, MessageCircle, MessagesSquare, NotebookPen, Paperclip, Plus, Reply, SendHorizontal, Settings2, Sparkles, Trash2, Users, X, ClipboardList } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { authorName, dayLabel, hour, LINK_KEYS, LINKS, onScreen, resolveLink, roomName, setRead, snippet, storeChatFile, useRooms, useTalkers, type RoomInfo } from '../lib/chat'
import { BUCKET } from '../lib/config'
import { fmtTime, iso } from '../lib/dates'
import { downloadFile, fmtSize } from '../lib/files'
import { clearNotifications, pushOn, pushState, type PushState } from '../lib/push'
import { personName, useLevel, useMe } from '../lib/session'
import { getRows, insert, refreshAll, remove, sendState, update, useRow, useRows, useSync } from '../lib/store'
import { supabase } from '../lib/supabase'
import type { ChatFile, ChatLink, ChatMessage, ChatRoom, LinkTable } from '../lib/types'
import { isImage, openFile, useFileUrl } from '../ui/files'
import { Area, Ava, Badge, Chips, Chk, confirmAsk, Empty, F, FormModal, go, hits, Modal, plural, toast, Txt, useRoute } from '../ui/ui'
import { NewIssue } from './issues'

const wideQuery = matchMedia('(min-width: 901px)')
const useWide = () => { const [w, setW] = useState(wideQuery.matches); useEffect(() => { const f = () => setW(wideQuery.matches); wideQuery.addEventListener('change', f); return () => wideQuery.removeEventListener('change', f) }, []); return w }

const shortDay = (s: string) => { const d = dayLabel(s); return d === 'Dziś' ? hour(s) : d === 'Wczoraj' ? d : d.slice(0, 5) }

export function ChatPage({ projectId }: { projectId: string }) {
  const { seg } = useRoute(), me = useMe(), lvl = useLevel(projectId), wide = useWide(), rooms = useRooms(projectId)
  useRows('chat_room_members'); useRows('profiles') // nazwy rozmów zależą od uczestników
  const [add, setAdd] = useState(false)
  const active = rooms.find((r) => r.room.id === seg[3]) ?? (wide && !seg[3] ? rooms[0] : undefined)
  const others = rooms.filter((r) => !r.joined)
  const item = (r: RoomInfo) => <a key={r.room.id} href={`#/p/${projectId}/rozmowy/${r.room.id}`} className={'li room' + (active?.room.id === r.room.id && wide ? ' on' : '')}>
    <span className="ava">{r.room.is_general ? <Users size={15} /> : <MessageCircle size={15} />}</span>
    <span className="grow"><span className="t clip">{roomName(r.room, me.id)}</span><span className="s clip">{r.last ? `${r.last.kind === 'zmiana' ? '' : `${r.last.created_by === me.id && !r.last.is_ai ? 'Ja' : authorName(r.last)}: `}${snippet(r.last)}` : r.room.is_general ? 'Cały projekt' : 'Brak wiadomości'}</span></span>
    <span className="meta">{r.last && <span className="tiny muted nowrap">{shortDay(r.last.created_at)}</span>}<span className="row" style={{ gap: 4 }}>{r.muted && <BellOff size={14} className="muted" aria-label="Wyciszona" />}{r.unread > 0 && <span className={'unread' + (r.muted ? ' off' : '')}>{r.unread > 99 ? '99+' : r.unread}</span>}</span></span>
  </a>
  return <>
    <div className="head"><h1>Rozmowy</h1>{lvl('rozmowy') === 2 && <button className="btn pri" onClick={() => setAdd(true)}><Plus />Nowa rozmowa</button>}</div>
    <PushBanner />
    <div className="card chat">
      <div className="rooms">
        {rooms.filter((r) => r.joined).map(item)}
        {others.length > 0 && <><div className="cap">Nie uczestniczę, widzę jako administrator</div>{others.map(item)}</>}
        {!rooms.length && <Empty title="Wczytuję rozmowy…" />}
        <p className="tiny muted info">Rozmowy są służbowe. Administrator widzi wszystkie, a Claude czyta je, gdy administrator mu to zleci.</p>
      </div>
      {active ? <Conversation key={active.room.id} info={active} wide={wide} /> : wide && <Empty title={seg[3] ? 'Nie masz dostępu do tej rozmowy' : 'Wybierz rozmowę'} />}
    </div>
    {!wide && seg[3] && !active && rooms.length > 0 && <div className="note" style={{ marginTop: 12 }}>Nie masz dostępu do tej rozmowy albo została usunięta.</div>}
    {add && <RoomForm projectId={projectId} onClose={() => setAdd(false)} />}
  </>
}

// ---------- włączanie powiadomień ----------
function PushBanner() {
  const [st, setSt] = useState<PushState | null>(null), [busy, setBusy] = useState(false), [hide, setHide] = useState(() => !!localStorage.getItem('tekkk-powiadomienia-pozniej'))
  useEffect(() => { void pushState().then(setSt) }, [])
  if (hide || (st !== 'wylaczone' && st !== 'iphone')) return null
  const on = async () => { setBusy(true); try { await pushOn(); toast('Powiadomienia włączone') } catch (e) { toast((e as Error).message, true) } finally { setBusy(false); setSt(await pushState()) } }
  return <div className="note row" style={{ marginBottom: 12 }}><Bell size={18} style={{ flex: 'none' }} /><span className="grow">{st === 'iphone' ? 'Na iPhonie powiadomienia działają po dodaniu aplikacji do ekranu początkowego: Udostępnij, potem „Do ekranu początkowego”. Potrzebny jest iOS 16.4 lub nowszy.' : 'Włącz powiadomienia, żeby wiedzieć o nowych wiadomościach także przy zamkniętej aplikacji.'}</span>
    {st === 'wylaczone' && <button className="btn sm" disabled={busy} onClick={() => void on()}>{busy ? 'Włączam…' : 'Włącz'}</button>}<button className="btn ghost ico sm" aria-label="Ukryj" onClick={() => { localStorage.setItem('tekkk-powiadomienia-pozniej', '1'); setHide(true) }}><X /></button></div>
}

// ---------- rozmowa ----------
const PAGE = 60
function Conversation({ info, wide }: { info: RoomInfo; wide: boolean }) {
  const { room, joined } = info, me = useMe(), lvl = useLevel(room.project_id), write = joined && lvl('rozmowy') === 2
  const live = useRows('chat_messages', (m) => m.room_id === room.id, [room.id]), members = useRows('chat_room_members', (m) => m.room_id === room.id, [room.id]), talkers = useTalkers(room.project_id)
  // starsze wiadomości doczytujemy z serwera i trzymamy tylko, dopóki rozmowa jest otwarta
  const [older, setOlder] = useState<ChatMessage[]>([]), [more, setMore] = useState<'?' | 'tak' | 'nie' | 'czytam'>('?'), [show, setShow] = useState(PAGE)
  const seen = useRef(new Map<string, ChatMessage>())
  const all = useMemo(() => { const map = seen.current; for (const m of older) if (!map.has(m.id)) map.set(m.id, m); for (const m of live) map.set(m.id, m); return [...map.values()].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at)) }, [older, live])
  const list = all.slice(-show)
  const [reply, setReply] = useState<ChatMessage | null>(null), [menu, setMenu] = useState<ChatMessage | null>(null), [photo, setPhoto] = useState<ChatFile | null>(null), [form, setForm] = useState(false)
  const [firstNew] = useState(() => (info.unread ? info.readTo : 0)) // kreska „Nowe” stoi tam, gdzie skończyłem czytać
  const box = useRef<HTMLDivElement>(null), wrap = useRef<HTMLDivElement>(null), bottom = useRef(true), [away, setAway] = useState(false)

  const load = useCallback(async () => {
    setMore('czytam')
    let q = supabase.from('chat_messages').select('*').eq('room_id', room.id).order('created_at', { ascending: false }).limit(PAGE)
    const first = [...seen.current.values()].reduce<string | null>((a, m) => (!a || Date.parse(m.created_at) < Date.parse(a) ? m.created_at : a), null)
    if (first) q = q.lt('created_at', first)
    const { data, error } = await q
    if (error) { setMore('?'); return }
    setOlder((o) => [...o, ...(data as ChatMessage[])]); setMore(data.length < PAGE ? 'nie' : 'tak')
  }, [room.id])
  useEffect(() => { if (live.length < 20) void load() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const earlier = async () => { const el = box.current!, h = el.scrollHeight; if (all.length <= show) await load(); setShow((s) => s + PAGE); requestAnimationFrame(() => { el.scrollTop += el.scrollHeight - h }) }

  // przewijanie: na dole trzymamy się nowych wiadomości, wyżej nie przeszkadzamy w czytaniu
  const newest = list.at(-1)?.id
  const down = useCallback(() => { const el = box.current; if (el) { el.scrollTop = el.scrollHeight; bottom.current = true; setAway(false) } }, [])
  useLayoutEffect(() => { if (bottom.current) down(); else setAway(true) }, [newest, down])
  useEffect(() => { // zdjęcia i klawiatura zmieniają wysokość już po narysowaniu
    const el = box.current!, ro = new ResizeObserver(() => { if (bottom.current) el.scrollTop = el.scrollHeight })
    ro.observe(el); ro.observe(el.firstElementChild!)
    return () => ro.disconnect()
  }, [])
  // na telefonie rozmowa zajmuje cały ekran nad klawiaturą
  useEffect(() => {
    const vv = window.visualViewport, el = wrap.current!
    if (wide || !vv) { el.style.height = ''; el.style.top = ''; return }
    const f = () => { el.style.height = `${vv.height}px`; el.style.top = `${vv.offsetTop}px` }
    f(); vv.addEventListener('resize', f); vv.addEventListener('scroll', f)
    return () => { vv.removeEventListener('resize', f); vv.removeEventListener('scroll', f) }
  }, [wide])

  useEffect(() => { onScreen.room = room.id; return () => { onScreen.room = '' } }, [room.id])
  // odczytane: gdy rozmowa jest na ekranie, a nie w tle
  const lastOther = all.filter((m) => m.is_ai || m.created_by !== me.id).at(-1)?.created_at
  useEffect(() => {
    if (!joined || !lastOther) return
    const mark = () => { if (!document.hidden && (Date.parse(lastOther) > info.readTo)) void setRead(room.id, { at: lastOther }).catch(() => {}); if (!document.hidden) void clearNotifications(room.id) }
    const t = setTimeout(mark, 500)
    document.addEventListener('visibilitychange', mark); window.addEventListener('focus', mark)
    return () => { clearTimeout(t); document.removeEventListener('visibilitychange', mark); window.removeEventListener('focus', mark) }
  }, [lastOther, info.readTo, joined, room.id])

  const names = room.is_general ? `Cały projekt, ${plural(talkers.length, 'osoba', 'osoby', 'osób')}` : members.map((m) => (m.user_id === me.id ? 'ja' : personName(m.user_id))).join(', ')
  const mute = async () => { try { await setRead(room.id, { muted: !info.muted }); toast(info.muted ? 'Powiadomienia z tej rozmowy włączone' : 'Rozmowa wyciszona') } catch (e) { toast((e as Error).message, true) } }
  const join = async () => { const { error } = await supabase.rpc('chat_save_room', { p_room: room.id, p_project: room.project_id, p_name: room.name, p_users: [...members.map((m) => m.user_id), me.id] }); if (error) toast(error.message, true); else void refreshAll() }
  let day = '', prev: ChatMessage | null = null, marked = false
  return (
    <div className="conv" ref={wrap}>
      <div className="convh">
        {!wide && <a className="btn ghost ico" href={`#/p/${room.project_id}/rozmowy`} aria-label="Lista rozmów"><ArrowLeft /></a>}
        <span className="grow"><b className="clip">{roomName(room, me.id)}</b><span className="tiny muted clip">{names}</span></span>
        {joined && <button className="btn ghost ico" title={info.muted ? 'Włącz powiadomienia z tej rozmowy' : 'Wycisz tę rozmowę'} aria-label={info.muted ? 'Włącz powiadomienia z tej rozmowy' : 'Wycisz tę rozmowę'} onClick={() => void mute()}>{info.muted ? <BellOff /> : <Bell />}</button>}
        {!room.is_general && (me.is_admin || (room.created_by === me.id && write)) && <button className="btn ghost ico" title="Nazwa i uczestnicy" aria-label="Nazwa i uczestnicy" onClick={() => setForm(true)}><Settings2 /></button>}
      </div>
      <div className="msgs" ref={box} onScroll={(e) => { const el = e.currentTarget; bottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60; if (bottom.current) setAway(false) }}>
        <div>
          {(all.length > show || (more !== 'nie' && all.length >= 20)) && <div className="mid"><button className="btn sm" disabled={more === 'czytam'} onClick={() => void earlier()}>{more === 'czytam' ? 'Wczytuję…' : 'Wcześniejsze wiadomości'}</button></div>}
          {!list.length && more !== 'czytam' && <Empty title="Jeszcze nikt nic nie napisał">{write ? 'Napisz wiadomość, dodaj zdjęcie albo odnośnik do rysunku.' : ''}</Empty>}
          {list.map((m) => {
            const d = iso(new Date(m.created_at)), newDay = d !== day, own = m.created_by === me.id && !m.is_ai
            const cont = !newDay && prev?.kind === 'wiadomosc' && prev.created_by === m.created_by && prev.is_ai === m.is_ai && Date.parse(m.created_at) - Date.parse(prev.created_at) < 5 * 60000
            const mark = !marked && firstNew > 0 && !own && m.kind === 'wiadomosc' && Date.parse(m.created_at) > firstNew
            if (mark) marked = true
            day = d; prev = m
            return <div key={m.id}>
              {newDay && <div className="mid"><span className="day">{dayLabel(m.created_at)}</span></div>}
              {mark && <div className="newline"><span>Nowe</span></div>}
              {m.kind === 'zmiana' ? <div className="mid small muted">{m.body}</div> : <Bubble m={m} own={own} cont={cont && !mark} room={room} quoted={m.reply_to ? seen.current.get(m.reply_to) : undefined} onMenu={() => setMenu(m)} onPhoto={setPhoto} />}
            </div>
          })}
        </div>
      </div>
      {away && <button className="btn down" onClick={down}><ArrowDown />Nowa wiadomość</button>}
      {write ? <Composer room={room} reply={reply} setReply={setReply} onSent={() => { bottom.current = true }} wide={wide} />
        : <div className="convf row small muted">{!joined && me.is_admin ? <><span className="grow">Czytasz jako administrator. Żeby pisać, dołącz: uczestnicy zobaczą o tym wpis.</span><button className="btn sm" onClick={() => void join()}><LogIn />Dołącz</button></> : 'Możesz tylko czytać tę rozmowę.'}</div>}
      {menu && <MessageMenu m={menu} room={room} write={write} onReply={() => setReply(menu)} onClose={() => setMenu(null)} />}
      {photo && <PhotoView f={photo} onClose={() => setPhoto(null)} />}
      {form && <RoomForm projectId={room.project_id} room={room} onClose={() => setForm(false)} />}
    </div>
  )
}

const URL_RE = /(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)])/g
/** Adresy stron zamieniamy na klikalne. Reszta to zwykły tekst, więc nikt nie wstrzyknie kodu. */
const withUrls = (t: string): ReactNode[] => t.split(URL_RE).map((x, i) => (i % 2 ? <a key={i} href={x} target="_blank" rel="noreferrer noopener">{x}</a> : x))

function Bubble({ m, own, cont, room, quoted, onMenu, onPhoto }: { m: ChatMessage; own: boolean; cont: boolean; room: ChatRoom; quoted?: ChatMessage; onMenu: () => void; onPhoto: (f: ChatFile) => void }) {
  useSync() // znacznik wysłania zmienia się razem ze stanem synchronizacji
  const st = own ? sendState(m.id) : 'wyslane', pics = m.files.filter((f) => isImage(f.file_name)), docs = m.files.filter((f) => !isImage(f.file_name))
  return (
    <div className={'msg' + (own ? ' own' : '') + (cont ? ' cont' : '')}>
      {!own && <span className="who">{!cont && (m.is_ai ? <span className="ava ai"><Bot size={16} /></span> : <Ava name={authorName(m)} />)}</span>}
      <div className={'bub' + (m.is_ai ? ' ai' : '')}>
        {!own && !cont && <b className="small">{authorName(m)}</b>}
        {m.deleted_at ? <div className="muted"><i>Wiadomość usunięta</i></div> : <>
          {m.reply_to && <div className="quote"><b>{quoted ? authorName(quoted) : 'Wcześniejsza wiadomość'}</b>{quoted && <span className="clip">{snippet(quoted)}</span>}</div>}
          {pics.length > 0 && <div className={'pics n' + Math.min(pics.length, 4)}>{pics.map((f) => <Pic key={f.file_path} f={f} onOpen={() => onPhoto(f)} />)}</div>}
          {docs.map((f) => <button key={f.file_path} className="att" onClick={() => void openFile(f.file_path, f.file_name)}><FileText size={18} /><span className="grow"><span className="clip">{f.file_name}</span><span className="tiny muted">{fmtSize(f.size)}</span></span></button>)}
          {m.links.map((l) => <LinkCard key={l.t + l.id} l={l} projectId={room.project_id} />)}
          {m.body && <div className="pre">{withUrls(m.body)}</div>}
        </>}
        <span className="tm num">{hour(m.created_at)}{own && !m.deleted_at && (st === 'czeka' ? <Clock size={12} aria-label="Czeka na wysłanie" /> : st === 'blad' ? <AlertCircle size={13} className="danger" aria-label="Nie wysłano" /> : <Check size={13} aria-label="Wysłano" />)}</span>
      </div>
      {!m.deleted_at && <button className="more" aria-label="Czynności" onClick={onMenu}><EllipsisVertical size={17} /></button>}
    </div>
  )
}
function Pic({ f, onOpen }: { f: ChatFile; onOpen: () => void }) {
  const { url, error } = useFileUrl(f.file_path, 'image/jpeg')
  return <button className="pic" onClick={onOpen} aria-label={'Otwórz zdjęcie ' + f.file_name}>{url ? <img src={url} alt={f.file_name} /> : <span className="tiny muted">{error ? 'Zdjęcie niedostępne' : 'Wczytuję…'}</span>}</button>
}
function PhotoView({ f, onClose }: { f: ChatFile; onClose: () => void }) {
  const { url, error } = useFileUrl(f.file_path, 'image/jpeg')
  return <Modal title={f.file_name} w={1100} onClose={onClose} foot={<button className="btn" onClick={() => void downloadFile(f.file_path, f.file_name)}><Download />Pobierz</button>}>{error ? <p className="muted">{error}</p> : url && <img src={url} alt={f.file_name} style={{ width: '100%', display: 'block', borderRadius: 8 }} />}</Modal>
}
function LinkCard({ l, projectId, onRemove }: { l: ChatLink; projectId: string; onRemove?: () => void }) {
  useRow(l.t, l.id)
  const k = LINKS[l.t], r = resolveLink(l, projectId)
  if (!k) return null
  const inside = <><k.icon size={18} /><span className="grow"><span className="tiny muted">{k.label}</span><span className="t2">{r ? r.title : 'Usunięto albo nie masz dostępu'}</span></span></>
  return onRemove ? <div className="att">{inside}<button className="btn ghost ico sm" aria-label="Usuń odnośnik" onClick={onRemove}><X /></button></div> : r ? <a className="att" href={'#/' + r.path}>{inside}</a> : <div className="att off">{inside}</div>
}

// ---------- pisanie ----------
const drafts = new Map<string, string>()
function Composer({ room, reply, setReply, onSent, wide }: { room: ChatRoom; reply: ChatMessage | null; setReply: (m: ChatMessage | null) => void; onSent: () => void; wide: boolean }) {
  const me = useMe(), lvl = useLevel(room.project_id)
  const [text, setText] = useState(drafts.get(room.id) ?? ''), [files, setFiles] = useState<File[]>([]), [links, setLinks] = useState<ChatLink[]>([]), [busy, setBusy] = useState(false)
  const [menu, setMenu] = useState(false), [pick, setPick] = useState(false), [note, setNote] = useState(false)
  const ta = useRef<HTMLTextAreaElement>(null), cam = useRef<HTMLInputElement>(null), file = useRef<HTMLInputElement>(null)
  useEffect(() => { drafts.set(room.id, text); const el = ta.current; if (el) { el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight + 2, 150)}px` } }, [text, room.id])
  useEffect(() => { if (reply) ta.current?.focus() }, [reply])
  const add = (f: File[]) => { if (files.length + f.length > 10) toast('Najwyżej 10 plików w jednej wiadomości', true); setFiles((x) => [...x, ...f].slice(0, 10)) }
  const empty = !text.trim() && !files.length && !links.length
  const send = async () => {
    if (empty || busy) return
    setBusy(true)
    try {
      const stored: ChatFile[] = []
      for (const f of files) { const { file_path, file_name, mime, size } = await storeChatFile(f, room); stored.push({ file_path, file_name, mime, size }) }
      onSent()
      insert('chat_messages', { room_id: room.id, project_id: room.project_id, body: text.trim(), links, files: stored, reply_to: reply?.id ?? null, created_by: me.id })
      setText(''); setFiles([]); setLinks([]); setReply(null)
    } catch (e) { toast((e as Error).message, true) } finally { setBusy(false); if (wide) ta.current?.focus() }
  }
  const act = (fn: () => void) => () => { setMenu(false); fn() }
  const picked = (e: React.ChangeEvent<HTMLInputElement>) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; if (f.length) add(f) }
  return (
    <div className="convf" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); add([...e.dataTransfer.files]) }}>
      {reply && <div className="quote row"><span className="grow"><b>{authorName(reply)}</b><span className="clip">{snippet(reply)}</span></span><button className="btn ghost ico sm" aria-label="Nie odpowiadaj na tę wiadomość" onClick={() => setReply(null)}><X /></button></div>}
      {(files.length > 0 || links.length > 0) && <div className="pend">{files.map((f, i) => <Pending key={i} f={f} onRemove={() => setFiles((x) => x.filter((_, j) => j !== i))} />)}{links.map((l) => <LinkCard key={l.t + l.id} l={l} projectId={room.project_id} onRemove={() => setLinks((x) => x.filter((y) => y !== l))} />)}</div>}
      <form className="row" style={{ alignItems: 'flex-end' }} onSubmit={(e) => { e.preventDefault(); void send() }}>
        <span className="plus">
          <button type="button" className="btn ico" aria-label="Dodaj zdjęcie, plik, notatkę lub odnośnik" aria-expanded={menu} onClick={() => setMenu(!menu)}>{menu ? <X /> : <Plus />}</button>
          {menu && <div className="card popm">
            {!wide && <button type="button" onClick={act(() => cam.current?.click())}><Camera />Zrób zdjęcie</button>}
            <button type="button" onClick={act(() => file.current?.click())}><Paperclip />Zdjęcia i pliki</button>
            <button type="button" onClick={act(() => setPick(true))}><Link2 />Odnośnik do elementu projektu</button>
            {lvl('sprawy') === 2 && <button type="button" onClick={act(() => setNote(true))}><NotebookPen />Nowa notatka</button>}
          </div>}
        </span>
        <textarea ref={ta} className="in" rows={1} maxLength={4000} placeholder="Napisz wiadomość" aria-label="Wiadomość" value={text} onChange={(e) => setText(e.target.value)} onFocus={() => setMenu(false)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && wide) { e.preventDefault(); void send() } }}
          onPaste={(e) => { const f = [...e.clipboardData.files]; if (f.length) { e.preventDefault(); add(f) } }} />
        <button className="btn pri ico" aria-label="Wyślij" disabled={empty || busy} onPointerDown={(e) => e.preventDefault()}><SendHorizontal /></button>
        <input ref={cam} type="file" hidden accept="image/*" capture="environment" onChange={picked} /><input ref={file} type="file" hidden multiple onChange={picked} />
      </form>
      {pick && <LinkPicker projectId={room.project_id} onClose={() => setPick(false)} onPick={(l) => { setPick(false); setLinks((x) => (x.some((y) => y.id === l.id) ? x : [...x, l].slice(0, 10))) }} />}
      {note && <NewIssue projectId={room.project_id} init={{ kind: 'notatka', description: text.trim() || null }} onClose={() => setNote(false)} onSaved={(id) => setLinks((x) => [...x, { t: 'issues' as const, id }].slice(0, 10))} />}
    </div>
  )
}
function Pending({ f, onRemove }: { f: File; onRemove: () => void }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => { if (!f.type.startsWith('image/')) return; const u = URL.createObjectURL(f); setUrl(u); return () => URL.revokeObjectURL(u) }, [f])
  return <div className="att">{url ? <img src={url} alt="" /> : <FileText size={18} />}<span className="grow clip">{f.name}</span><button type="button" className="btn ghost ico sm" aria-label={'Usuń ' + f.name} onClick={onRemove}><X /></button></div>
}
function LinkPicker({ projectId, onPick, onClose }: { projectId: string; onPick: (l: ChatLink) => void; onClose: () => void }) {
  const lvl = useLevel(projectId), kinds = LINK_KEYS.filter((k) => lvl(LINKS[k].mod) > 0), [t, setT] = useState<LinkTable>(kinds[0]), [q, setQ] = useState('')
  const rows = useRows(t ?? 'drawings', (r) => (r as { project_id: string | null }).project_id === projectId, [projectId, t]) as unknown as { id: string; created_at?: string }[]
  if (!t) return <Modal title="Odnośnik" onClose={onClose}><p className="muted">Nie masz dostępu do modułów, do których można odesłać.</p></Modal>
  const k = LINKS[t], found = rows.map((r) => ({ id: r.id, title: k.title(r) })).filter((r) => hits(q, r.title)).sort((a, b) => a.title.localeCompare(b.title, 'pl', { numeric: true }))
  return (
    <Modal title="Odnośnik do elementu projektu" w={620} onClose={onClose}>
      <div className="stack">
        <Chips label="Rodzaj" v={t} set={setT} items={kinds.map((x) => [x, LINKS[x].label] as const)} />
        <input className="in" type="search" autoFocus placeholder="Szukaj" aria-label="Szukaj" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="card" style={{ maxHeight: '45dvh', overflowY: 'auto' }}>{found.slice(0, 60).map((r) => <button key={r.id} className="li" style={{ minHeight: 44 }} onClick={() => onPick({ t, id: r.id })}><k.icon size={17} className="muted" style={{ flex: 'none' }} /><span className="grow">{r.title}</span></button>)}{!found.length && <Empty title="Nic nie znaleziono" />}{found.length > 60 && <p className="small muted" style={{ padding: 12 }}>Pokazuję 60 z {found.length}, zawęź szukanie.</p>}</div>
        <p className="small muted">Osoba bez dostępu do tego elementu zobaczy tylko, że jest tu odnośnik, bez nazwy i treści.</p>
      </div>
    </Modal>
  )
}

// ---------- czynności na wiadomości ----------
/** Plik zostaje na serwerze, jeśli ktoś przeniósł go już do sprawy albo ustalenia. */
const fileUsed = (path: string) => getRows('attachments').some((a) => a.file_path === path)
function MessageMenu({ m, room, write, onReply, onClose }: { m: ChatMessage; room: ChatRoom; write: boolean; onReply: () => void; onClose: () => void }) {
  const me = useMe(), lvl = useLevel(room.project_id), own = m.created_by === me.id && !m.is_ai, [mode, setMode] = useState<'' | 'sprawa' | 'claude'>(''), [ask, setAsk] = useState('')
  const readers = useRows('chat_reads', (r) => r.room_id === room.id && r.user_id !== m.created_by && r.user_id !== me.id && Date.parse(r.last_read_at) >= Date.parse(m.created_at), [room.id, m.id])
  const title = (m.body.split('\n')[0] || snippet(m)).slice(0, 200), where = `Z rozmowy „${roomName(room, me.id)}”, ${authorName(m)}, ${fmtTime(m.created_at)}`
  /** Odpowiedź z odnośnikiem, żeby w rozmowie było widać, że temat ma już swoje miejsce. */
  const linkBack = (l: ChatLink) => { if (write) insert('chat_messages', { room_id: room.id, project_id: room.project_id, body: '', links: [l], files: [], reply_to: m.id, created_by: me.id }) }
  const decision = () => {
    const id = insert('decisions', { project_id: room.project_id, happened_on: iso(new Date(m.created_at)), happened_at: new Date(m.created_at).toTimeString().slice(0, 5), title, content: `${m.body}\n\n${where}`.trim(), source: 'inne', participants: authorName(m), status: 'do_potwierdzenia', created_by: me.id })
    for (const f of m.files) insert('attachments', { project_id: room.project_id, parent_type: 'ustalenie', parent_id: id, ...f })
    linkBack({ t: 'decisions', id }); onClose(); toast('Dodano do ustaleń, do potwierdzenia')
  }
  const del = async () => {
    if (!(await confirmAsk('Usunąć wiadomość?', 'Treść i zdjęcia znikną u wszystkich. Zostanie ślad, że wiadomość była.'))) return
    onClose()
    const paths = m.files.map((f) => f.file_path).filter((x) => !fileUsed(x))
    update('chat_messages', m.id, { deleted_at: new Date().toISOString(), body: '', links: [], files: [] })
    if (paths.length) void supabase.storage.from(BUCKET).remove(paths)
  }
  if (mode === 'sprawa') return <NewIssue projectId={room.project_id} init={{ title, description: m.body.length > title.length ? `${m.body}\n\n${where}` : where }} onClose={onClose} onSaved={(id) => { for (const f of m.files) insert('attachments', { project_id: room.project_id, parent_type: 'sprawa', parent_id: id, ...f }); linkBack({ t: 'issues', id }) }} />
  if (mode === 'claude') return <FormModal title="Zadanie dla Claude z rozmowy" save="Dodaj do kolejki" onClose={onClose} onSave={() => { insert('ai_jobs', { project_id: room.project_id, kind: 'inne', title: `Z rozmowy: ${title}`.slice(0, 200), instruction: ask.trim() || 'Odpowiedz w rozmowie na tę wiadomość.', ref_type: 'chat_messages', ref_id: m.id }); toast('Dodano do kolejki w Asystencie AI'); onClose() }}><div className="stack"><div className="quote"><b>{authorName(m)}</b><span>{snippet(m)}</span></div><F l="Co zrobić"><Area autoFocus v={ask} set={setAsk} placeholder="Na przykład: sprawdź to w specyfikacji i odpisz w rozmowie" /></F><p className="small muted">Claude wykona zadanie, gdy uruchomisz kolejkę w Asystencie AI. Odpowie w tej rozmowie pod swoim imieniem.</p></div></FormModal>
  return (
    <Modal title="Wiadomość" w={420} onClose={onClose}>
      <div className="stack s acts">
        <div className="quote"><b>{authorName(m)}, {fmtTime(m.created_at)}</b><span className="clip">{snippet(m)}</span></div>
        {write && <button onClick={() => { onReply(); onClose() }}><Reply />Odpowiedz</button>}
        {m.body && <button onClick={() => { void navigator.clipboard.writeText(m.body).then(() => toast('Skopiowano'), () => toast('Nie udało się skopiować', true)); onClose() }}><Copy />Kopiuj tekst</button>}
        {lvl('sprawy') === 2 && <button onClick={() => setMode('sprawa')}><ClipboardList />Zrób z tego sprawę</button>}
        {lvl('ustalenia') === 2 && <button onClick={decision}><MessagesSquare />Zapisz w ustaleniach</button>}
        {me.is_admin && <button onClick={() => setMode('claude')}><Sparkles />Zleć Claude</button>}
        {(own || me.is_admin) && sendState(m.id) !== 'czeka' && <button className="danger" onClick={() => void del()}><Trash2 />Usuń</button>}
        <p className="small muted" style={{ paddingTop: 6 }}>{readers.length ? `Przeczytali: ${readers.map((r) => personName(r.user_id)).join(', ')}` : 'Nikt inny jeszcze nie przeczytał'}</p>
      </div>
    </Modal>
  )
}

// ---------- nowa rozmowa, uczestnicy ----------
function RoomForm({ projectId, room, onClose }: { projectId: string; room?: ChatRoom; onClose: () => void }) {
  const me = useMe(), talkers = useTalkers(projectId), [name, setName] = useState(room?.name ?? ''), [ids, setIds] = useState(() => (room ? getRows('chat_room_members').filter((m) => m.room_id === room.id).map((m) => m.user_id) : []))
  const people = room ? talkers : talkers.filter((p) => p.id !== me.id)
  const save = async () => {
    const { data, error } = await supabase.rpc('chat_save_room', { p_room: room?.id ?? null, p_project: projectId, p_name: name, p_users: ids })
    if (error) throw new Error(navigator.onLine ? error.message : 'Brak zasięgu. Nową rozmowę założysz po połączeniu z internetem')
    await refreshAll(); onClose()
    if (!room) go(`p/${projectId}/rozmowy/${data as string}`)
  }
  const del = async () => {
    if (!(await confirmAsk('Usunąć całą rozmowę?', 'Znikną wszystkie wiadomości i zdjęcia u wszystkich uczestników. Tego nie da się cofnąć.'))) return
    const { data } = await supabase.from('chat_messages').select('files').eq('room_id', room!.id).neq('files', '[]')
    const paths = ((data ?? []) as { files: ChatFile[] }[]).flatMap((x) => x.files.map((f) => f.file_path)).filter((x) => !fileUsed(x))
    onClose(); go(`p/${projectId}/rozmowy`); remove('chat_rooms', room!.id)
    for (let i = 0; i < paths.length; i += 100) void supabase.storage.from(BUCKET).remove(paths.slice(i, i + 100))
  }
  return (
    <FormModal title={room ? 'Nazwa i uczestnicy' : 'Nowa rozmowa'} save={room ? 'Zapisz' : 'Rozpocznij'} onClose={onClose} onSave={save} disabled={!ids.some((x) => x !== me.id)} extra={room && me.is_admin && <button className="btn ghost del" onClick={() => void del()}><Trash2 />Usuń rozmowę</button>}>
      <div className="stack">
        <F l="Nazwa" hint="opcjonalnie, np. Żelbet"><Txt v={name} set={setName} maxLength={80} /></F>
        <div className="stack s"><h3>Uczestnicy</h3>{people.map((p) => <Chk key={p.id} v={ids.includes(p.id)} set={(b) => setIds((x) => (b ? [...x, p.id] : x.filter((y) => y !== p.id)))}>{p.full_name}{p.is_admin && <> <Badge>administrator</Badge></>}</Chk>)}{!people.length && <p className="muted">W projekcie nie ma jeszcze innych osób z dostępem do rozmów. Dodasz je w Ustawieniach projektu.</p>}</div>
        <p className="small muted">Rozmowę widzą uczestnicy i administrator. Nowe osoby zobaczą też wcześniejsze wiadomości.</p>
      </div>
    </FormModal>
  )
}
