// Pliki z dysku i na dysk: wczytanie całego folderu oraz zapis kopii tam, gdzie wskaże użytkownik.
// Przeglądarka wpuszcza stronę tylko do folderu wybranego w oknie systemowym i nie zdradza jej pełnej ścieżki.
// Potrafią to Chrome i Edge na komputerze. W innych przeglądarkach zostaje zwykłe pobranie pliku.
import { saveBlob } from '../files'
import { idb } from '../idb'

const RW = { mode: 'readwrite' } as const
export type Dir = FileSystemDirectoryHandle & Partial<Record<'queryPermission' | 'requestPermission', (o: typeof RW) => Promise<PermissionState>>>
interface Pickers { showDirectoryPicker?: (o: object) => Promise<Dir>; showSaveFilePicker?: (o: object) => Promise<FileSystemFileHandle> }
const win = globalThis as unknown as Pickers
export const canFolder = () => typeof win.showDirectoryPicker === 'function'
const KEY = 'anon-folder'
/** Zamknięcie okna wyboru to nie błąd. */
const closed = (e: unknown) => { if (e instanceof DOMException && e.name === 'AbortError') return null; throw e }

export const lastFolder = () => (canFolder() ? idb.get<Dir>('snapshot', KEY).catch(() => undefined) : Promise.resolve(undefined))
export async function pickFolder(): Promise<Dir | null> {
  const d = await win.showDirectoryPicker!({ id: 'tekkk-kopie', startIn: 'documents', ...RW }).catch(closed)
  if (d) await idb.put('snapshot', d, KEY).catch(() => {})
  return d
}
export const forgetFolder = () => idb.del('snapshot', KEY).catch(() => {})
/** Po ponownym otwarciu strony przeglądarka pyta jeszcze raz o zgodę na zapis. Wolno o nią prosić tylko zaraz po kliknięciu. */
export const allow = async (d: Dir) => !d.queryPermission || (await d.queryPermission(RW)) === 'granted' || (await d.requestPermission!(RW)) === 'granted'

export interface Out { name: string; data: Uint8Array }
export interface Saved { root: Dir; name: string; files: string[] }
/** Zapis przerwany w połowie. saved: co już jest na dysku, żeby następna próba to zastąpiła. */
export class SaveError extends Error { saved: Saved; constructor(text: string, saved: Saved, cause: unknown) { super(text, { cause }); this.saved = saved } }
const missing = (e: unknown) => e instanceof DOMException && (e.name === 'NotFoundError' || e.name === 'TypeMismatchError')
const part = (s: string) => s.replace(/[<>:"|?*\\]/g, '_').replace(/[. ]+$/, '') || '_' // Windows nie lubi kropki i spacji na końcu nazwy
const why = (e: unknown) => {
  const n = e instanceof DOMException ? e.name : ''
  return n === 'NotAllowedError' ? 'brak zgody na zapis w tym folderze' : n === 'QuotaExceededError' ? 'na dysku zabrakło miejsca' : n === 'NoModificationAllowedError' ? 'plik jest otwarty w innym programie' : missing(e) ? 'folder został przeniesiony albo ścieżka jest za długa' : String((e as Error).message ?? e)
}
/** Zapisuje kopie w nowym podfolderze, więc nigdy nie nadpisze oryginałów.
 *  Ponowny zapis tej samej paczki (`prev`) zastępuje poprzednie kopie, żeby nie została na dysku wersja z niedopatrzeniem. */
export async function saveTo(root: Dir, stamp: string, files: Out[], prev?: Saved | null, step?: (n: number) => void): Promise<Saved> {
  let dir: FileSystemDirectoryHandle | undefined, name = ''
  const written: string[] = []
  const at = async (path: string[]) => { let d = dir!; for (const p of path) d = await d.getDirectoryHandle(p, { create: true }); return d }
  try {
    if (prev && await prev.root.isSameEntry(root)) dir = await root.getDirectoryHandle(name = prev.name).catch((e) => { if (missing(e)) return undefined; throw e })
    for (let k = 1; !dir; k++) {
      name = `anonimizacja_${stamp}${k > 1 ? '_' + k : ''}`
      try { await root.getDirectoryHandle(name) } catch (e) { if (!missing(e)) throw e; if ((e as DOMException).name === 'NotFoundError') dir = await root.getDirectoryHandle(name, { create: true }) }
    }
    if (prev?.name === name) for (const f of prev.files) { const p = f.split('/'); await (await at(p.slice(0, -1))).removeEntry(p.at(-1)!).catch((e) => { if (!missing(e)) throw e }) }
  } catch (e) { throw new Error(`Nie udało się zapisać w folderze „${root.name}”: ${why(e)}.`, { cause: e }) }
  for (const f of files) {
    const p = f.name.split('/').filter(Boolean).map(part)
    try {
      const w = await (await (await at(p.slice(0, -1))).getFileHandle(p.at(-1)!, { create: true })).createWritable()
      await w.write(f.data as BufferSource); await w.close()
    } catch (e) { throw new SaveError(`Zapisano ${written.length} z ${files.length} plików. Przy pliku „${f.name}” zapis się nie udał: ${why(e)}.`, { root, name, files: written }, e) }
    written.push(p.join('/')); step?.(written.length)
  }
  return { root, name, files: written }
}
/** Zapis jednego pliku w miejscu wskazanym przez użytkownika. false = zamknięto okno bez zapisu. */
export async function saveAs(name: string, make: () => Promise<Blob> | Blob, id: string): Promise<'wskazane' | 'pobrane' | false> {
  if (!win.showSaveFilePicker) { saveBlob(await make(), name); return 'pobrane' }
  const ext = name.slice(name.lastIndexOf('.')), type = ext === '.zip' ? 'application/zip' : 'text/csv'
  // najpierw okno, potem praca: przeglądarka otwiera je tylko tuż po kliknięciu
  const h = await win.showSaveFilePicker({ id, suggestedName: name, types: [{ accept: { [type]: [ext] } }] }).catch(closed)
  if (!h) return false
  const w = await h.createWritable()
  await w.write(await make()); await w.close()
  return 'wskazane'
}

// ---------- wczytanie ----------
/** Plik wskazany przez użytkownika. Bez `file`: system go nie oddał. */
export interface Chosen { rel: string; file?: File }
export const fromInput = (f: File[]): Chosen[] => f.map((file) => ({ rel: file.webkitRelativePath || file.name, file }))
/** Pliki upuszczone myszą, także z całych folderów. */
export async function fromDrop(d: DataTransfer): Promise<Chosen[]> {
  // listę trzeba odczytać od razu: po pierwszym „await” przeglądarka ją czyści
  const top = [...d.items].filter((i) => i.kind === 'file').map((i) => i.webkitGetAsEntry?.() ?? null), plain = [...d.files]
  if (top.some((x) => !x)) return fromInput(plain)
  const out: Chosen[] = []
  const walk = async (e: FileSystemEntry): Promise<void> => {
    if (e.isFile) { out.push({ rel: e.fullPath.replace(/^\//, ''), file: await new Promise<File>((ok, bad) => (e as FileSystemFileEntry).file(ok, bad)).catch(() => undefined) }); return }
    const r = (e as FileSystemDirectoryEntry).createReader()
    for (;;) { // przeglądarka oddaje zawartość folderu porcjami po 100
      const some = await new Promise<FileSystemEntry[]>((ok, bad) => r.readEntries(ok, bad))
      if (!some.length) return
      for (const x of some) await walk(x)
    }
  }
  for (const e of top) await walk(e!)
  return out
}
