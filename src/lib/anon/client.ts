// Łącznik między ekranem a wątkiem, który anonimizuje. Paczka zostaje w pamięci karty,
// także po przejściu do innego modułu. Znika po zamknięciu karty albo po „Nowa paczka”.
import { useSyncExternalStore } from 'react'
import { supabase } from '../supabase'
import type { Batch, InFile, Result, State } from './batch'
import type { Cat, Lists } from './detect'
import { presetCats, type Preset } from './presets'

interface Store { busy: string; done: number; total: number; since: number; moved: number; state: State | null; result: Result | null; preset: Preset; keySaved: boolean; version: number }
const EMPTY: Store = { busy: '', done: 0, total: 0, since: 0, moved: 0, state: null, result: null, preset: 'analiza', keySaved: true, version: 0 }
let store = EMPTY
const subs = new Set<() => void>()
const put = (p: Partial<Store>) => { store = { ...store, ...p }; subs.forEach((f) => f()) }
export const useAnon = () => useSyncExternalStore((cb) => { subs.add(cb); return () => subs.delete(cb) }, () => store)

// ---------- słowniki użytkownika: tylko na tym urządzeniu ----------
const LS = 'tekkk-anonimizator'
export const getLists = (): Lists => { try { return { never: [], always: [], ...(JSON.parse(localStorage.getItem(LS) ?? '{}') as Partial<Lists>) } } catch { return { never: [], always: [] } } }
export const saveLists = (l: Lists) => { try { localStorage.setItem(LS, JSON.stringify(l)) } catch { /* tryb prywatny */ } }

// ---------- rozmowa z wątkiem ----------
let worker: Worker | null = null, ready: Promise<unknown> | null = null, next = 1
const wait = new Map<number, { ok: (r: unknown) => void; bad: (e: Error) => void }>()
const send = <T,>(m: string, ...a: unknown[]) => new Promise<T>((ok, bad) => { const id = next++; wait.set(id, { ok: ok as (r: unknown) => void, bad }); worker!.postMessage({ id, m, a }) })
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
  async add(files: File[]) {
    begin(store.state ? 'Wczytuję pliki' : 'Uruchamiam program (za pierwszym razem pobiera ok. 25 MB)')
    try {
      const inp: InFile[] = await Promise.all(files.filter((f) => !/^(~\$|\.|Thumbs\.db$)/.test(f.name)).map(async (f) => ({ rel: f.webkitRelativePath || f.name, data: await f.arrayBuffer() })))
      await start()
      const first = !store.state
      let state = await call('add', inp)
      if (first && store.preset === 'ewidencja') state = await call('setCats', presetCats('ewidencja'))
      put({ state, result: null, version: store.version + 1 })
    } finally { put({ busy: '' }) }
  },
  async preset(preset: Preset) { put({ preset }); if (store.state) await change(call('setCats', presetCats(preset))) },
  setUser: (keys: string[], on: boolean) => change(call('setUser', keys, on)),
  setMode: (m: State['mode']) => change(call('setMode', m)),
  setCat: (c: Cat, on: boolean) => change(call('setCats', { [c]: on })),
  setCategory: (key: string, c: Cat) => change(call('setCategory', key, c)),
  addManual: (v: string, c: Cat) => change(call('addManual', v, c)),
  addMask: (id: string, page: number, box: [number, number, number, number]) => change(call('addMask', id, page, box)),
  dropMask: (id: string, page: number, i: number) => change(call('dropMask', id, page, i)),
  view: (id: string, seg: number) => call('view', id, seg),
  boxes: (id: string, page: number) => call('boxes', id, page),
  image: (id: string, page: number) => call('image', id, page),
  async export(opt: { noImages: boolean; txt: boolean }) {
    begin('Zapisuję i sprawdzam')
    try { const r = await call('export', opt); put({ result: r, state: r.state, keySaved: false }) } finally { put({ busy: '' }) }
  },
  /** all: zakończ całość. Bez tego: nie czekaj na bieżący plik i idź do następnego. */
  interrupt: (all: boolean) => worker?.postMessage({ id: 0, m: 'interrupt', a: [all] }),
  zip: (stamp: string) => send<Uint8Array>('zip', stamp),
  keySaved: () => put({ keySaved: true }),
  back: () => put({ result: null }),
  reset() { stop(); wait.clear(); put({ ...EMPTY, preset: store.preset, version: store.version + 1 }) },
}
// Karta z niezapisanym kluczem: przeglądarka zapyta przed zamknięciem.
window.addEventListener('beforeunload', (e) => { if (store.state && !store.keySaved) e.preventDefault() })
// Na wspólnym komputerze loguje się ktoś inny: nie może zobaczyć cudzych dokumentów.
let owner = ''
supabase.auth.onAuthStateChange((_, x) => { const id = x?.user.id; if (!id) return; if (owner && id !== owner) anon.reset(); owner = id })
