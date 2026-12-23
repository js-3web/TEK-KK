// Rozmowy: które widzę, ile mam nieprzeczytanych i do czego prowadzą odnośniki.
import { CalendarRange, ClipboardList, FileSignature, FileText, ListChecks, Map as MapIcon, MessagesSquare, ReceiptText, type LucideIcon } from 'lucide-react'
import { useMemo } from 'react'
import { fmt, today, addDays, iso } from './dates'
import { shrinkImage, storeFile, storeText, ext, type Stored } from './files'
import { ISSUE_KINDS } from './labels'
import { personName, useMe } from './session'
import { getRow, getRows, mergeRow, useRows } from './store'
import { supabase } from './supabase'
import type { ChatLink, ChatMessage, ChatRead, ChatRoom, Contract, Decision, Doc, Drawing, Invoice, Issue, LinkTable, ModuleKey, Profile, ScopeItem, Task } from './types'

/** Rozmowa, która jest teraz na ekranie: o jej wiadomościach nie trzeba powiadamiać. */
export const onScreen = { room: '' }

const ms = (s: string | null | undefined) => (s ? Date.parse(s) : 0)
export interface RoomInfo { room: ChatRoom; joined: boolean; muted: boolean; unread: number; readTo: number; last?: ChatMessage }

/** Rozmowy, które mogę otworzyć, z licznikiem nieprzeczytanych. Bez projektu: ze wszystkich projektów. */
export function useRooms(projectId?: string): RoomInfo[] {
  const me = useMe()
  const rooms = useRows('chat_rooms', (r) => !projectId || r.project_id === projectId, [projectId]), msgs = useRows('chat_messages')
  const mine = useRows('chat_room_members', (m) => m.user_id === me.id, [me.id]), reads = useRows('chat_reads', (r) => r.user_id === me.id, [me.id]), access = useRows('project_members', (m) => m.user_id === me.id, [me.id])
  return useMemo(() => {
    const by = new Map<string, ChatMessage[]>()
    for (const m of msgs) { const l = by.get(m.room_id); if (l) l.push(m); else by.set(m.room_id, [m]) }
    return rooms.map((room) => {
      const member = mine.find((m) => m.room_id === room.id), read = reads.find((r) => r.room_id === room.id), list = by.get(room.id) ?? []
      // kto dołącza później, nie dostaje w liczniku całej historii
      const since = room.is_general ? access.find((a) => a.project_id === room.project_id)?.created_at ?? room.created_at : member?.created_at
      const joined = room.is_general || !!member, readTo = Math.max(ms(read?.last_read_at), ms(since))
      let last: ChatMessage | undefined, unread = 0
      for (const m of list) {
        if (!last || m.created_at > last.created_at) last = m
        if (joined && m.kind === 'wiadomosc' && !m.deleted_at && (m.is_ai || m.created_by !== me.id) && ms(m.created_at) > readTo) unread++
      }
      return { room, joined, muted: !!read?.muted, unread, readTo, last }
    }).sort((a, b) => Number(b.joined) - Number(a.joined) || Number(b.room.is_general) - Number(a.room.is_general) || ms(b.room.last_message_at ?? b.room.created_at) - ms(a.room.last_message_at ?? a.room.created_at))
  }, [rooms, msgs, mine, reads, access, me.id])
}
export const sumUnread = (l: RoomInfo[]) => l.reduce((s, r) => s + (r.muted ? 0 : r.unread), 0)

export const authorName = (m: ChatMessage) => (m.is_ai ? 'Claude' : personName(m.created_by))
/** Nazwa rozmowy: własna albo złożona z nazwisk pozostałych uczestników. */
export function roomName(room: ChatRoom, meId: string): string {
  if (room.name) return room.name
  const people = getRows('chat_room_members').filter((m) => m.room_id === room.id && m.user_id !== meId).map((m) => personName(m.user_id))
  return people.sort((a, b) => a.localeCompare(b, 'pl')).join(', ') || 'Rozmowa'
}
export const snippet = (m: ChatMessage) => (m.deleted_at ? 'Wiadomość usunięta' : m.body ? m.body : m.files.length ? (m.files[0].mime?.startsWith('image/') ? (m.files.length > 1 ? `Zdjęcia: ${m.files.length}` : 'Zdjęcie') : `Plik: ${m.files[0].file_name}`) : 'Odnośnik')
export const dayLabel = (s: string) => { const d = iso(new Date(s)), t = today(); return d === t ? 'Dziś' : d === addDays(t, -1) ? 'Wczoraj' : fmt(d) }
export const hour = (s: string) => new Date(s).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' })

export async function setRead(roomId: string, p: { at?: string; muted?: boolean }) {
  const { data, error } = await supabase.rpc('chat_set_read', { p_room: roomId, p_at: p.at ?? null, p_muted: p.muted ?? null })
  if (error) throw new Error(navigator.onLine ? error.message : 'Brak zasięgu, spróbuj później')
  if (data) mergeRow('chat_reads', data as ChatRead)
}
/** Osoby, które mogą rozmawiać w tym projekcie. */
export function useTalkers(projectId: string): Profile[] {
  const members = useRows('project_members', (m) => m.project_id === projectId && (m.perms.rozmowy ?? 0) > 0, [projectId]), people = useRows('profiles')
  return useMemo(() => people.filter((p) => p.active && (p.is_admin || members.some((m) => m.user_id === p.id))).sort((a, b) => a.full_name.localeCompare(b.full_name, 'pl')), [members, people])
}

/** Zdjęcie na potrzeby rozmowy zmniejszamy mocniej niż w innych modułach (dłuższy bok 1600 px), bo zdjęć będzie dużo, a miejsce na serwerze jest wspólne. */
export async function storeChatFile(file: File, room: ChatRoom): Promise<Stored> {
  const small = await shrinkImage(file, 1600)
  const f = small === file ? file : new File([small], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' })
  const s = await storeFile(f, room.project_id, `rozmowy/${room.id}`)
  if (['pdf', 'docx', 'eml', 'txt'].includes(ext(file.name))) void storeText(s.file_path, room.project_id, file)
  return s
}

// ---------- odnośniki do elementów projektu ----------
interface LinkKind<T> { label: string; mod: ModuleKey; icon: LucideIcon; title: (r: T) => string; path: (r: T) => string }
const kind = <T,>(k: LinkKind<T>) => k as unknown as LinkKind<{ id: string }>
export const LINKS: Record<LinkTable, LinkKind<{ id: string }>> = {
  drawings: kind<Drawing>({ label: 'Rysunek', mod: 'rysunki', icon: MapIcon, title: (r) => `${r.number} ${r.title}`, path: (r) => `rysunki/${r.id}` }),
  issues: kind<Issue>({ label: 'Sprawa lub notatka', mod: 'sprawy', icon: ClipboardList, title: (r) => `${ISSUE_KINDS[r.kind]}${r.num ? ` ${r.num}` : ''}: ${r.title}`, path: (r) => `${r.kind === 'ryzyko' ? 'alerty' : 'sprawy'}/${r.id}` }),
  documents: kind<Doc>({ label: 'Dokument', mod: 'dokumenty', icon: FileText, title: (r) => r.title, path: (r) => `dokumenty/${r.id}` }),
  decisions: kind<Decision>({ label: 'Ustalenie', mod: 'ustalenia', icon: MessagesSquare, title: (r) => `${r.num ? `${r.num}. ` : ''}${r.title}`, path: (r) => `ustalenia/${r.id}` }),
  schedule_tasks: kind<Task>({ label: 'Harmonogram', mod: 'harmonogram', icon: CalendarRange, title: (r) => r.name, path: () => 'harmonogram' }),
  scope_items: kind<ScopeItem>({ label: 'Pozycja zakresu', mod: 'harmonogram', icon: ListChecks, title: (r) => r.name, path: (r) => `harmonogram/${r.id}` }),
  contracts: kind<Contract>({ label: 'Umowa', mod: 'umowy', icon: FileSignature, title: (r) => [r.number, r.subject].filter(Boolean).join(' '), path: (r) => `umowy/${r.id}` }),
  invoices: kind<Invoice>({ label: 'Faktura', mod: 'faktury', icon: ReceiptText, title: (r) => [r.number, r.direction === 'koszt' ? r.seller_name : r.buyer_name].filter(Boolean).join(', '), path: (r) => `faktury/${r.id}` }),
}
export const LINK_KEYS = Object.keys(LINKS) as LinkTable[]
/** Nazwa i adres elementu. Brak wyniku oznacza, że go usunięto albo nie mam do niego dostępu (serwer go nie przysłał). */
export function resolveLink(l: ChatLink, projectId: string): { title: string; path: string } | null {
  const r = getRow(l.t, l.id), k = LINKS[l.t]
  return r && k ? { title: k.title(r), path: `p/${projectId}/${k.path(r)}` } : null
}
