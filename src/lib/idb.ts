// IndexedDB = mała baza danych wbudowana w przeglądarkę. Trzymamy w niej
// kopię danych (żeby aplikacja otwierała się bez zasięgu) i kolejkę zmian,
// które czekają na wysłanie na serwer.
const NAME = 'tekkk'
const STORES = ['snapshot', 'outbox', 'blobs', 'files'] as const
type StoreName = (typeof STORES)[number]
let opening: Promise<IDBDatabase> | null = null

function open(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(NAME, 1)
    req.onupgradeneeded = () => {
      for (const s of STORES) req.result.createObjectStore(s, s === 'outbox' ? { keyPath: 'seq', autoIncrement: true } : undefined)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => { opening = null; reject(req.error) }
  })
  return opening
}
async function tx<T>(store: StoreName, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open()
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode)
    const req = fn(t.objectStore(store))
    t.oncomplete = () => resolve(req.result)
    t.onerror = () => reject(t.error)
    t.onabort = () => reject(t.error)
  })
}
export const idb = {
  get: <T,>(s: StoreName, k: IDBValidKey) => tx<T | undefined>(s, 'readonly', (o) => o.get(k)),
  all: <T,>(s: StoreName) => tx<T[]>(s, 'readonly', (o) => o.getAll()),
  put: (s: StoreName, v: unknown, k?: IDBValidKey) => tx(s, 'readwrite', (o) => o.put(v, k)),
  del: (s: StoreName, k: IDBValidKey) => tx(s, 'readwrite', (o) => o.delete(k)),
  clear: (s: StoreName) => tx(s, 'readwrite', (o) => o.clear()),
}
