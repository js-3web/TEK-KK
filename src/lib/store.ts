// =====================================================================
// SYNCHRONIZACJA
// 1. Po zalogowaniu pobieramy z serwera wszystko, co wolno nam widzieć.
// 2. Każda zmiana najpierw pojawia się na ekranie, a potem trafia do
//    kolejki („outbox”) i jest wysyłana. Bez zasięgu czeka w kolejce.
// 3. Zmiany innych osób serwer przysyła sam przez stałe połączenie
//    (Realtime), więc nie trzeba odświeżać strony.
// Gdy dwie osoby zmienią to samo pole, zostaje zmiana wysłana później.
// Wysyłamy tylko zmienione pola, więc zmiany różnych pól się nie gryzą.
// =====================================================================
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { idb } from './idb'
import { supabase } from './supabase'
import { BUCKET } from './config'
import { TABLES, type TableName, type Tables } from './types'

type Row = { id: string } & Record<string, unknown>
export interface Op {
  seq?: number
  type: 'insert' | 'update' | 'delete' | 'upload' | 'saveMany' | 'deleteMany'
  table?: TableName | 'file_texts'
  rowId: string
  data?: Record<string, unknown>
  path?: string
  rows?: Row[]
  ids?: string[]
  error?: string
}
export interface SyncState { phase: 'start' | 'ok' | 'saving' | 'offline'; live: boolean; pending: number; failed: Op[]; lastSync: number | null; loaded: boolean }

const data = Object.fromEntries(TABLES.map((t) => [t, new Map<string, Row>()])) as unknown as Record<TableName, Map<string, Row>>
const version = Object.fromEntries(TABLES.map((t) => [t, 0])) as Record<TableName, number>
const listeners = new Map<TableName, Set<() => void>>(TABLES.map((t) => [t, new Set()]))
let outbox: Op[] = []
let sync: SyncState = { phase: 'start', live: false, pending: 0, failed: [], lastSync: null, loaded: false }
const syncListeners = new Set<() => void>()
let userId: string | null = null
let flushing = false
let retryTimer: ReturnType<typeof setTimeout> | undefined
let retryDelay = 2000
let channel: ReturnType<typeof supabase.channel> | null = null

const setSync = (patch: Partial<SyncState>) => { sync = { ...sync, ...patch }; syncListeners.forEach((l) => l()) }
const refreshSync = () => {
  const failed = outbox.filter((o) => o.error)
  const pending = outbox.length - failed.length
  setSync({ pending, failed, phase: !navigator.onLine ? 'offline' : pending ? (sync.phase === 'offline' ? 'offline' : 'saving') : sync.loaded ? 'ok' : sync.phase })
}

const saveTimers = new Map<TableName, ReturnType<typeof setTimeout>>()
function changed(table: TableName) {
  version[table]++
  listeners.get(table)!.forEach((l) => l())
  clearTimeout(saveTimers.get(table))
  saveTimers.set(table, setTimeout(() => { if (userId) void idb.put('snapshot', [...data[table].values()], `${userId}:${table}`).catch(() => {}) }, 800))
}

/** Nakłada na wiersz z serwera zmiany, które jeszcze czekają w kolejce. */
function withPending(table: TableName, row: Row): Row {
  let r = row
  for (const o of outbox) if (o.table === table && o.rowId === row.id && o.type === 'update' && !o.error) r = { ...r, ...o.data }
  return r
}
const isDeletedLocally = (table: TableName, id: string) => outbox.some((o) => o.table === table && !o.error && ((o.type === 'delete' && o.rowId === id) || (o.type === 'deleteMany' && o.ids!.includes(id))))

// Tabele, które rosną bez końca: na urządzeniu trzymamy tylko najnowsze wpisy
const RECENT: Partial<Record<TableName, { by: string; limit: number }>> = { activity: { by: 'at', limit: 200 }, chat_messages: { by: 'created_at', limit: 500 } }

async function fetchTable(table: TableName) {
  const rows: Row[] = []
  const recent = RECENT[table]
  for (let from = 0; ; from += 1000) {
    let q = supabase.from(table).select('*')
    q = recent ? q.order(recent.by, { ascending: false }).limit(recent.limit) : q.order('id').range(from, from + 999)
    const { data: part, error } = await q
    if (error) throw error
    rows.push(...(part as Row[]))
    if (part.length < 1000 || recent) break
  }
  const next = new Map<string, Row>()
  for (const r of rows) if (!isDeletedLocally(table, r.id)) next.set(r.id, withPending(table, r))
  for (const o of outbox) if (o.table === table && o.type === 'insert' && !o.error && !next.has(o.rowId)) next.set(o.rowId, data[table].get(o.rowId) ?? ({ ...o.data, id: o.rowId } as Row))
  for (const o of outbox) if (o.table === table && o.type === 'saveMany' && !o.error) for (const r of o.rows!) next.set(r.id, { ...next.get(r.id), ...r })
  data[table] = next
  changed(table)
}

let fetching: Promise<void> | null = null
/** Pobiera komplet danych z serwera. */
export function refreshAll(): Promise<void> {
  fetching ??= (async () => {
    try {
      const queue = [...TABLES]
      await Promise.all(Array.from({ length: 6 }, async () => { for (let t = queue.shift(); t; t = queue.shift()) await fetchTable(t) }))
      setSync({ loaded: true, lastSync: Date.now(), phase: 'ok' })
      refreshSync()
    } catch (e) {
      if (isNetwork(e)) setSync({ phase: 'offline' })
      else console.error('Pobieranie danych', e)
    } finally { fetching = null }
  })()
  return fetching
}

function isNetwork(e: unknown) {
  const x = e as { message?: string; code?: string; status?: number; statusCode?: string | number; name?: string }
  if (!navigator.onLine) return true
  const status = Number(x?.status ?? x?.statusCode ?? 0)
  return /fetch|network|load failed|timeout|aborted/i.test(x?.message ?? '') || (status >= 500 && status < 600) || status === 429
}
const isAuth = (e: unknown) => /jwt|token/i.test((e as { message?: string })?.message ?? '') && /expired|invalid/i.test((e as { message?: string })?.message ?? '')

const polish = (e: { message?: string; code?: string }) => {
  if (e.code === '42501' && /row-level security/i.test(e.message ?? '')) return 'Nie masz uprawnień do tej zmiany'
  if (e.code === '23505') return 'Taka pozycja już istnieje'
  if (/exceeded the maximum allowed size/i.test(e.message ?? '')) return 'Plik jest za duży (limit 50 MB)'
  return e.message ?? 'Nieznany błąd'
}

async function send(op: Op) {
  if (op.type === 'upload') {
    const blob = await idb.get<Blob>('blobs', op.path!)
    if (!blob) return // plik już wysłany przez inną kartę
    const { error } = await supabase.storage.from(BUCKET).upload(op.path!, blob, { contentType: blob.type || 'application/octet-stream', cacheControl: '31536000' })
    if (error && !/already exists|duplicate/i.test(error.message)) throw error
    await idb.del('blobs', op.path!)
    return
  }
  const table = op.table!
  if (op.type === 'saveMany') {
    const { error } = await supabase.from(table).upsert(op.rows!, { onConflict: 'id', defaultToNull: false })
    if (error) throw error
    return
  }
  if (op.type === 'deleteMany') {
    const { error } = await supabase.from(table).delete().in('id', op.ids!)
    if (error) throw error
    return
  }
  if (op.type === 'insert') {
    const { data: row, error } = await supabase.from(table).insert({ ...op.data, id: op.rowId }).select().maybeSingle()
    if (error) {
      // powtórka po zerwanym połączeniu: wiersz już jest na serwerze
      if (error.code === '23505' && /_pkey/.test(error.message)) return
      throw error
    }
    if (row && table !== 'file_texts') applyRemote(table, row as Row)
  } else if (op.type === 'update') {
    const { data: row, error } = await supabase.from(table).update(op.data!).eq('id', op.rowId).select().maybeSingle()
    if (error) throw error
    if (row && table !== 'file_texts') applyRemote(table, row as Row, op)
    else if (!row && table !== 'file_texts') { const e = new Error('Nie masz uprawnień do tej zmiany albo pozycja została usunięta') as Error & { code: string }; e.code = 'BRAK'; throw e }
  } else {
    const { error } = await supabase.from(table).delete().eq('id', op.rowId)
    if (error) throw error
  }
}

function applyRemote(table: TableName, row: Row, sentOp?: Op) {
  let r = row
  for (const o of outbox) if (o !== sentOp && o.table === table && o.rowId === row.id && o.type === 'update' && !o.error) r = { ...r, ...o.data }
  data[table].set(row.id, r)
  changed(table)
}

async function flush() {
  if (flushing || !userId) return
  flushing = true
  clearTimeout(retryTimer)
  try {
    // blokada, żeby dwie otwarte karty nie wysyłały tego samego
    const work = async () => {
      for (;;) {
        const op = outbox.find((o) => !o.error)
        if (!op) break
        setSync({ phase: 'saving' })
        try {
          await send(op)
          outbox = outbox.filter((o) => o !== op)
          if (op.seq !== undefined) await idb.del('outbox', op.seq)
          retryDelay = 2000
          setSync({ lastSync: Date.now() })
          refreshSync()
        } catch (e) {
          if (isNetwork(e) || isAuth(e)) {
            if (isAuth(e)) await supabase.auth.refreshSession().catch(() => {})
            setSync({ phase: 'offline' })
            retryTimer = setTimeout(() => void flush(), retryDelay)
            retryDelay = Math.min(retryDelay * 2, 60000)
            return
          }
          op.error = polish(e as Error)
          await idb.put('outbox', op).catch(() => {})
          // zależne operacje na tym samym wierszu i tak się nie udadzą
          for (const o of outbox) if (!o.error && o.rowId === op.rowId && op.type === 'insert') { o.error = op.error; await idb.put('outbox', o).catch(() => {}) }
          if (op.table && op.table !== 'file_texts') await fetchTable(op.table).catch(() => {})
          refreshSync()
        }
      }
    }
    if (navigator.locks) await navigator.locks.request('tekkk-outbox', work)
    else await work()
  } finally {
    flushing = false
    refreshSync()
    if (sync.phase !== 'offline' && outbox.some((o) => !o.error)) void flush()
  }
}

async function enqueue(op: Op) {
  outbox.push(op)
  refreshSync()
  try { op.seq = (await idb.put('outbox', op)) as number } catch { /* tryb prywatny: kolejka tylko w pamięci */ }
  void flush()
}

// ---------- zmiany wywoływane z ekranów ----------
export function insert<T extends TableName>(table: T, row: Partial<Tables[T]>): string {
  const id = (row as { id?: string }).id ?? crypto.randomUUID()
  const { id: _omit, ...rest } = row as Row
  void _omit
  const now = new Date().toISOString()
  data[table].set(id, { created_at: now, updated_at: now, created_by: userId, ...defaults(table), ...rest, id })
  changed(table)
  void enqueue({ type: 'insert', table, rowId: id, data: rest })
  return id
}
export function update<T extends TableName>(table: T, id: string, patch: Partial<Tables[T]>) {
  const cur = data[table].get(id)
  if (!cur) return
  const diff = Object.fromEntries(Object.entries(patch).filter(([k, v]) => JSON.stringify(cur[k] ?? null) !== JSON.stringify(v ?? null)))
  if (!Object.keys(diff).length) return
  data[table].set(id, { ...cur, ...diff })
  changed(table)
  void enqueue({ type: 'update', table, rowId: id, data: diff })
}
export function remove(table: TableName, id: string) {
  data[table].delete(id)
  changed(table)
  void enqueue({ type: 'delete', table, rowId: id })
}
/** Zapis wielu wierszy naraz (import). Paczki po 200, żeby jedno żądanie nie było za duże. */
export function saveMany<T extends TableName>(table: T, rows: (Partial<Tables[T]> & { id: string })[]) {
  const now = new Date().toISOString()
  for (const r of rows) data[table].set(r.id, { created_at: now, updated_at: now, ...defaults(table), ...data[table].get(r.id), ...r } as Row)
  changed(table)
  for (let i = 0; i < rows.length; i += 200) void enqueue({ type: 'saveMany', table, rowId: '', rows: rows.slice(i, i + 200) as Row[] })
}
/** Pobiera jedną tabelę od nowa: przed zapisem, który musi trafić w aktualne dane. */
export async function refreshTable(table: TableName) {
  try { await fetchTable(table) } catch (e) { throw new Error(isNetwork(e) ? 'Brak połączenia z serwerem. Spróbuj, gdy wróci internet' : polish(e as { message?: string })) }
}
/** Czy na wysłanie czekają jeszcze zmiany w tej tabeli. */
export const hasPending = (table: TableName) => outbox.some((o) => o.table === table && !o.error)
/**
 * Zapis wszystkich wierszy jednym poleceniem i od razu na serwer, z pominięciem kolejki.
 * Jedno polecenie to w bazie jedna transakcja: gdy choć jeden wiersz jest zły, nie zapisze się żaden.
 * Każdy wiersz musi mieć te same pola, bo brakujące baza zastąpiłaby wartością domyślną.
 */
export async function saveAllNow<T extends TableName>(table: T, rows: (Partial<Tables[T]> & { id: string })[]) {
  const { error, status } = await supabase.from(table).upsert(rows as Row[], { onConflict: 'id', defaultToNull: false })
  if (error) throw new Error(isNetwork({ ...error, status }) ? 'Połączenie zerwało się i nie wiem, czy zapis doszedł. Zatwierdź jeszcze raz: sprawdzę to i niczego nie zdubluję' : `Nic nie zapisano. ${polish(error)}`)
  await fetchTable(table).catch(() => {}) // zapis już jest na serwerze, w razie czego odświeży go synchronizacja
}
export function removeMany(table: TableName, ids: string[]) {
  for (const id of ids) data[table].delete(id)
  changed(table)
  for (let i = 0; i < ids.length; i += 100) void enqueue({ type: 'deleteMany', table, rowId: '', ids: ids.slice(i, i + 100) })
}
export async function queueUpload(path: string, blob: Blob) {
  await idb.put('blobs', blob, path)
  await enqueue({ type: 'upload', rowId: path, path })
}
export function queueText(path: string, projectId: string | null, content: string) {
  void enqueue({ type: 'insert', table: 'file_texts', rowId: crypto.randomUUID(), data: { file_path: path, project_id: projectId, content: content.slice(0, 900000) } })
}
export async function retryFailed() {
  for (const o of outbox) if (o.error) { delete o.error; await idb.put('outbox', o).catch(() => {}) }
  refreshSync()
  void flush()
}
export async function discardFailed() {
  const bad = outbox.filter((o) => o.error)
  outbox = outbox.filter((o) => !o.error)
  for (const o of bad) { if (o.seq !== undefined) await idb.del('outbox', o.seq); if (o.path) await idb.del('blobs', o.path) }
  refreshSync()
  await refreshAll()
}
export const pendingBlob = (path: string) => idb.get<Blob>('blobs', path)

/** Wartości domyślne z bazy, potrzebne zanim serwer odeśle zapisany wiersz. */
function defaults(table: TableName): Record<string, unknown> {
  switch (table) {
    case 'projects': return { settings: {}, details: {}, is_demo: false }
    case 'milestones': return { description: null, done_on: null }
    case 'issues': return { num: null, kind: 'uwaga', status: 'nowa', weight: 2, page: 1, is_private: false }
    case 'drawings': return { archived: false, current_revision_id: null }
    case 'documents': return { current_version_id: null, visibility: [] }
    case 'contracts': return { kind: 'umowa', direction: 'koszt', status: 'do_przygotowania', vat_rate: 23, currency: 'PLN', fields: {} }
    case 'scope_items': return { status: 'do_policzenia', branch: '', source: 'reczne', confirmed: true, sort: 0 }
    case 'schedule_tasks': return { progress: 0, is_milestone: false, is_summary: false, outline_level: 1, sort: 0, weight: null, progress_on: null, links: [] }
    case 'decisions': return { num: null, status: 'do_potwierdzenia', ai_state: 'brak', source: 'inne' }
    case 'invoices': return { kind: 'VAT', currency: 'PLN', status: 'do_sprawdzenia', source: 'reczna' }
    case 'payment_plan': return { skipped: false, invoice_id: null }
    case 'leaves': return { status: 'wniosek' }
    case 'advances': return { status: 'otwarta', returned: 0 }
    case 'employees': return { active: true, limits: {} }
    case 'ai_jobs': return { status: 'oczekuje' }
    case 'issue_comments': return { kind: 'komentarz' }
    case 'chat_messages': return { kind: 'wiadomosc', body: '', links: [], files: [], reply_to: null, is_ai: false, deleted_at: null }
    default: return {}
  }
}

// ---------- start i zakończenie pracy ----------
export async function startStore(uid: string) {
  if (userId === uid) return
  userId = uid
  setSync({ phase: 'start', loaded: false, live: false, lastSync: null })
  const mark = await idb.get<string>('snapshot', 'owner').catch(() => undefined)
  if (mark && mark !== uid) await wipeLocal()
  await idb.put('snapshot', uid, 'owner').catch(() => {})
  outbox = (await idb.all<Op>('outbox').catch(() => [])) ?? []
  let hasSnapshot = false
  await Promise.all(TABLES.map(async (t) => {
    const rows = await idb.get<Row[]>('snapshot', `${uid}:${t}`).catch(() => undefined)
    if (rows) { hasSnapshot ||= t === 'profiles' && rows.length > 0; data[t] = new Map(rows.map((r) => [r.id, r])); version[t]++; listeners.get(t)!.forEach((l) => l()) }
  }))
  if (hasSnapshot) setSync({ loaded: true })
  refreshSync()
  await refreshAll()
  connectLive()
  void flush()
}

function connectLive() {
  if (channel) void supabase.removeChannel(channel)
  channel = supabase.channel('zmiany').on('postgres_changes', { event: '*', schema: 'public' }, (p) => {
    const table = p.table as TableName
    if (!data[table]) return
    if (p.eventType === 'DELETE') {
      const id = (p.old as Row).id, member = table === 'chat_room_members' ? data[table].get(id) : undefined
      if (id && data[table].delete(id)) changed(table)
      if (member?.user_id === userId) void refreshAll() // zabrano mi dostęp do rozmowy
    } else if (!isDeletedLocally(table, (p.new as Row).id)) applyRemote(table, p.new as Row)
    setSync({ lastSync: Date.now() })
    // zmiana uprawnień zmienia widoczność danych, więc pobieramy je od nowa
    if (table === 'project_members' || table === 'documents' || (table === 'profiles' && (p.new as Row)?.id === userId) || (table === 'chat_room_members' && (p.new as Row)?.user_id === userId)) void refreshAll()
  }).on('system', {}, (p: { extension?: string; status?: string }) => {
    // Serwer przekazuje zmiany dopiero od tego komunikatu, parę sekund po połączeniu.
    // Dane pobieramy jeszcze raz, żeby nie zgubić tego, co ktoś zapisał w przerwie.
    if (p.extension === 'postgres_changes' && p.status === 'ok') void refreshAll()
  }).subscribe((status) => setSync({ live: status === 'SUBSCRIBED' }))
}

async function wipeLocal() {
  for (const s of ['snapshot', 'outbox', 'blobs', 'files'] as const) await idb.clear(s).catch(() => {})
}
/** Wylogowanie: czyścimy kopię danych z tego urządzenia. */
export async function stopStore() {
  userId = null
  clearTimeout(retryTimer)
  if (channel) { void supabase.removeChannel(channel); channel = null }
  for (const t of saveTimers.values()) clearTimeout(t)
  outbox = []
  for (const t of TABLES) { data[t] = new Map(); version[t]++ ; listeners.get(t)!.forEach((l) => l()) }
  setSync({ phase: 'start', live: false, pending: 0, failed: [], lastSync: null, loaded: false })
  await wipeLocal()
}

window.addEventListener('online', () => { retryDelay = 2000; setSync({ phase: 'saving' }); void refreshAll(); void flush() })
window.addEventListener('offline', () => setSync({ phase: 'offline', live: false }))
let hiddenAt = 0
document.addEventListener('visibilitychange', () => {
  if (document.hidden) hiddenAt = Date.now()
  else if (userId && Date.now() - hiddenAt > 60000) { void refreshAll(); void flush() }
})

// ---------- odczyt w komponentach ----------
export function useRows<T extends TableName>(table: T, filter?: (r: Tables[T]) => boolean, deps: unknown[] = []): Tables[T][] {
  const v = useSyncExternalStore((cb) => { listeners.get(table)!.add(cb); return () => listeners.get(table)!.delete(cb) }, () => version[table])
  return useMemo(() => {
    const all = [...data[table].values()] as unknown as Tables[T][]
    return filter ? all.filter(filter) : all
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v, table, ...deps])
}
export function useRow<T extends TableName>(table: T, id: string | null | undefined): Tables[T] | undefined {
  useSyncExternalStore((cb) => { listeners.get(table)!.add(cb); return () => listeners.get(table)!.delete(cb) }, () => version[table])
  return id ? (data[table].get(id) as unknown as Tables[T] | undefined) : undefined
}
export const getRow = <T extends TableName>(table: T, id: string | null | undefined) => (id ? (data[table].get(id) as unknown as Tables[T] | undefined) : undefined)
export const getRows = <T extends TableName>(table: T) => [...data[table].values()] as unknown as Tables[T][]
/** Wiersz, który serwer odesłał poza kolejką (wynik funkcji). */
export const mergeRow = <T extends TableName>(table: T, row: Tables[T]) => applyRemote(table, row as unknown as Row)
/** Stan wpisu na tym urządzeniu: czeka na wysłanie, odrzucony albo już na serwerze. */
export const sendState = (id: string): 'czeka' | 'blad' | 'wyslane' => { const o = outbox.find((x) => x.rowId === id); return !o ? 'wyslane' : o.error ? 'blad' : 'czeka' }
export const useSync = () => useSyncExternalStore((cb) => { syncListeners.add(cb); return () => syncListeners.delete(cb) }, () => sync)

/** Zwraca licznik, który zmienia się po każdej zmianie podanych tabel (z małym opóźnieniem). */
export function useTick(tables: TableName[], delay = 500): number {
  const [n, setN] = useState(0)
  const key = tables.join()
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>
    const cb = () => { clearTimeout(t); t = setTimeout(() => setN((x) => x + 1), delay) }
    const list = key.split(',') as TableName[]
    list.forEach((x) => listeners.get(x)!.add(cb))
    return () => { clearTimeout(t); list.forEach((x) => listeners.get(x)!.delete(cb)) }
  }, [key, delay])
  return n
}
