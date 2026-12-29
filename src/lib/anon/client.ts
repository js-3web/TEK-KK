// Łącznik między ekranem a wątkiem, który anonimizuje. Paczka zostaje w pamięci karty,
// także po przejściu do innego modułu. Znika po zamknięciu karty albo po „Nowa paczka”.
import { useSyncExternalStore } from 'react'
import { supabase } from '../supabase'
import { today } from '../dates'
import { unsaved } from '../version'
import type { Batch, InFile, Left, Result, State } from './batch'
import type { Cat, Lists } from './detect'
import { allow, forgetFolder, lastFolder, pickFolder, SaveError, saveTo, type Chosen, type Dir, type Saved } from './folder'
import { extOf, KINDS, why } from './kinds'
import { presetCats, type Preset } from './presets'

/** Pozycja listy przed startem. why: powód, dla którego programu nie da się użyć. */
export interface Pick { rel: string; file?: File; on: boolean; why: string; again: boolean }
/** Zapis we wskazanym folderze: trwa (n z total), udany albo nieudany (err). */
interface Disk { n: number; total: number; done: Saved | null; err: string }
interface Store { pick: Pick[] | null; folder: Dir | null; disk: Disk | null; busy: string; done: number; total: number; since: number; moved: number; state: State | null; result: Result | null; preset: Preset; keySaved: boolean; version: number; open: { doc: string; page: number } | null }
const EMPTY: Store = { pick: null, folder: null, disk: null, busy: '', done: 0, total: 0, since: 0, moved: 0, state: null, result: null, preset: 'analiza', keySaved: true, version: 0, open: null }
let store = EMPTY
const subs = new Set<() => void>()
const put = (p: Partial<Store>) => {
  store = { ...store, ...p }
  unsaved.text = store.state || store.busy ? 'W Anonimizatorze masz otwartą paczkę. Odświeżenie strony ją skasuje, razem z analizą i zasłonami.' : ''
  subs.forEach((f) => f())
}
export const useAnon = () => useSyncExternalStore((cb) => { subs.add(cb); return () => subs.delete(cb) }, () => store)

// ---------- słowniki użytkownika: tylko na tym urządzeniu ----------
const LS = 'tekkk-anonimizator'
export const getLists = (): Lists => { try { return { never: [], always: [], ...(JSON.parse(localStorage.getItem(LS) ?? '{}') as Partial<Lists>) } } catch { return { never: [], always: [] } } }
export const saveLists = (l: Lists) => { try { localStorage.setItem(LS, JSON.stringify(l)) } catch { /* tryb prywatny */ } }

// ---------- rozmowa z wątkiem ----------
let worker: Worker | null = null, ready: Promise<unknown> | null = null, next = 1
const wait = new Map<number, { ok: (r: unknown) => void; bad: (e: Error) => void }>()
const send = <T,>(m: string, ...a: unknown[]) => post<T>([], m, ...a)
/** give: dane, które przenosimy do wątku zamiast kopiować, żeby duża paczka nie zajmowała pamięci dwa razy. */
const post = <T,>(give: ArrayBuffer[], m: string, ...a: unknown[]) => new Promise<T>((ok, bad) => { const id = next++; wait.set(id, { ok: ok as (r: unknown) => void, bad }); worker!.postMessage({ id, m, a }, give) })
function start() {
  if (ready) return ready
  worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  worker.onmessage = (e: MessageEvent<{ id?: number; r?: unknown; e?: string; msg?: string; done?: number; total?: number }>) => {
    const { id, r, e: err, msg, done, total } = e.data
    if (msg !== undefined) { put({ busy: msg, done, total, moved: Date.now() }); return }
    const w = wait.get(id!)
    wait.delete(id!)
    if (err !== undefined) w?.bad(new Error(err)); else w?.ok(r)
  }
  worker.onerror = (e) => { e.preventDefault(); const x = new Error('Anonimizator przerwał pracę, prawdopodobnie zabrakło pamięci. Wybierz mniej plików naraz'); for (const w of wait.values()) w.bad(x); wait.clear(); stop() }
  ready = send('start', new URL('anonimizator/', document.baseURI).href, getLists())
  ready.catch(() => stop())
  return ready
}
function stop() { worker?.terminate(); worker = null; ready = null }

type Api = { [K in keyof Batch as Batch[K] extends (...a: never[]) => unknown ? K : never]: Batch[K] extends (...a: infer A) => infer R ? (...a: A) => Promise<Awaited<R>> : never }
const call = <K extends keyof Api>(m: K, ...a: Parameters<Api[K]>) => send(m, ...a) as ReturnType<Api[K]>
/** Zmiana decyzji: nowy stan, a wcześniejszy zapis przestaje być aktualny. */
const change = async (p: Promise<State>) => { const state = await p; put({ state, result: null, version: store.version + 1 }) }

const begin = (busy: string) => { const t = Date.now(); put({ busy, done: 0, total: 0, since: t, moved: t }) }

export const anon = {
  /** Wybrane pliki trafiają najpierw na listę. Nic się nie dzieje, dopóki użytkownik nie kliknie „Rozpocznij”. */
  choose(files: Chosen[]) {
    const all = new Map((store.pick ?? []).map((x) => [x.rel, x])), have = new Set(store.state?.docs.map((d) => d.rel))
    for (const { rel, file } of files) {
      if (/^(~\$|\.|Thumbs\.db$|desktop\.ini$)/i.test(rel.split('/').at(-1)!)) continue // pliki pomocnicze Worda i systemu
      const no = !KINDS[extOf(rel)] ? why(rel) : !file ? 'nie udało się go odczytać z dysku' : '', again = have.has(rel)
      all.set(rel, { rel, file, why: no, again, on: !no && !again })
    }
    const dir = (r: string) => r.slice(0, r.lastIndexOf('/') + 1), cmp = (a: string, b: string) => a.localeCompare(b, 'pl', { numeric: true })
    put({ pick: [...all.values()].sort((a, b) => cmp(dir(a.rel), dir(b.rel)) || cmp(a.rel, b.rel)) })
    if (!store.folder) void lastFolder().then((folder) => { if (folder && !store.folder) put({ folder }) })
  },
  tick: (rels: string[], on: boolean) => { const w = new Set(rels); put({ pick: store.pick!.map((x) => (w.has(x.rel) && !x.why ? { ...x, on } : x)) }) },
  unpick: () => put({ pick: null }),
  async add() {
    const list = store.pick!, go = list.filter((x) => x.on)
    begin(store.state ? 'Wczytuję pliki' : 'Uruchamiam program (za pierwszym razem pobiera ok. 25 MB)')
    try {
      const left: Left[] = list.filter((x) => !x.on && !x.again).map((x) => (x.why ? { rel: x.rel, why: x.why } : { rel: x.rel, why: 'bez anonimizacji, odznaczony na liście przed startem', own: true }))
      const inp: InFile[] = []
      for (const x of go) try { inp.push({ rel: x.rel, data: await x.file!.arrayBuffer() }) } catch { left.push({ rel: x.rel, why: 'nie udało się go odczytać z dysku. Jeśli leży tylko w chmurze (np. OneDrive), otwórz go raz i dodaj jeszcze raz' }) }
      await start()
      const first = !store.state
      let state = await post<State>(inp.map((x) => x.data), 'add', inp, left)
      if (first && store.preset === 'ewidencja') state = await call('setCats', presetCats('ewidencja'))
      put({ state, result: null, pick: null, version: store.version + 1 })
    } finally { put({ busy: '' }) }
  },
  async preset(preset: Preset) { put({ preset }); if (store.state) await change(call('setCats', presetCats(preset))) },
  setUser: (keys: string[], on: boolean) => change(call('setUser', keys, on)),
  setMode: (m: State['mode']) => change(call('setMode', m)),
  setCat: (c: Cat, on: boolean) => change(call('setCats', { [c]: on })),
  setCategory: (key: string, c: Cat) => change(call('setCategory', key, c)),
  addManual: (v: string, c: Cat) => change(call('addManual', v, c)),
  addMask: (id: string, page: number, box: [number, number, number, number]) => change(call('addMask', id, page, box)),
  dropMask: (id: string, page: number, i: number, all = false) => change(call('dropMask', id, page, i, all)),
  repeatMask: (id: string, page: number, i: number) => change(call('repeatMask', id, page, i)),
  view: (id: string, seg: number) => call('view', id, seg),
  boxes: (id: string, page: number) => call('boxes', id, page),
  image: (id: string, page: number, width: number) => call('image', id, page, width),
  drawing: (id: string, space: number) => call('drawing', id, space),
  look: (id: string, space: number) => call('look', id, space),
  async export(opt: { noImages: boolean; txt: boolean }) {
    // o zgodę pytamy teraz: zapis kończy się po minutach, a wtedy przeglądarka już o nią nie zapyta
    const ok = !store.folder || await allow(store.folder).catch(() => false)
    begin('Zapisuję i sprawdzam')
    try { const r = await call('export', opt); put({ result: r, state: r.state, keySaved: false, disk: store.disk && { ...store.disk, err: '' } }) } finally { put({ busy: '' }) }
    if (ok) await anon.toFolder(); else put({ disk: { n: 0, total: 0, done: store.disk?.done ?? null, err: `Przeglądarka nie dostała zgody na zapis w folderze „${store.folder?.name ?? ''}”.` } })
  },
  /** Wskazanie folderu. Zwraca false, gdy użytkownik zamknął okno. */
  async pickFolder() { const folder = await pickFolder(); if (folder) put({ folder }); return !!folder },
  noFolder: () => { void forgetFolder(); put({ folder: null }) },
  async toFolder() {
    const { folder, result, disk } = store
    if (!folder || !result?.files.length) return
    const stamp = today(), files = [...result.files, { name: `_raport_${stamp}.csv`, data: new TextEncoder().encode(result.report) }], now = (p: Partial<Disk>) => put({ disk: { n: 0, total: files.length, done: null, err: '', ...p } })
    now({})
    try { now({ done: await saveTo(folder, stamp, files, disk?.done, (n) => now({ n })) }) } catch (e) { now({ err: (e as Error).message, done: e instanceof SaveError ? e.saved : disk?.done ?? null }) }
  },
  /** all: zakończ całość. Bez tego: nie czekaj na bieżący plik i idź do następnego. */
  interrupt: (all: boolean) => worker?.postMessage({ id: 0, m: 'interrupt', a: [all] }),
  zip: (stamp: string) => send<Uint8Array>('zip', stamp),
  keySaved: () => put({ keySaved: true }),
  /** Z wyniku z powrotem do przeglądu, od razu na wskazaną stronę. */
  back: (doc = '', page = 0) => put({ result: null, open: doc ? { doc, page } : null }),
  reset() { stop(); wait.clear(); put({ ...EMPTY, preset: store.preset, folder: store.folder, version: store.version + 1 }) },
}
// Karta z niezapisanym kluczem: przeglądarka zapyta przed zamknięciem.
window.addEventListener('beforeunload', (e) => { if (store.state && !store.keySaved) e.preventDefault() })
// Na wspólnym komputerze loguje się ktoś inny: nie może zobaczyć cudzych dokumentów.
let owner = ''
supabase.auth.onAuthStateChange((_, x) => { const id = x?.user.id; if (!id) return; if (owner && id !== owner) { anon.reset(); put({ folder: null }) } owner = id })
