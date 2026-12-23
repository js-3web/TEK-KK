import { idb } from './idb'
import { supabase } from './supabase'
import { BUCKET } from './config'
import { pendingBlob, queueText, queueUpload } from './store'

export const MAX_SIZE = 50 * 1024 * 1024
export const ext = (name: string) => (name.match(/\.([^.]+)$/)?.[1] ?? '').toLowerCase()
export const fmtSize = (n: number | null | undefined) => (!n ? '' : n > 1048576 ? `${(n / 1048576).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)
const safe = (name: string) => name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l').replace(/Ł/g, 'L').replace(/[^\w.-]+/g, '_').slice(-80)

const MIME: Record<string, string> = { pdf: 'application/pdf', dxf: 'application/dxf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', eml: 'message/rfc822', txt: 'text/plain', xml: 'application/xml', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif', mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg' }
export const mimeOf = (f: File) => f.type || MIME[ext(f.name)] || 'application/octet-stream'

/** Zmniejsza zdjęcie do rozsądnego rozmiaru, żeby nie zużywać miejsca i transferu. */
export async function shrinkImage(file: File, max = 1920): Promise<Blob> {
  if (!/^image\/(jpeg|png|webp|heic|heif)/.test(mimeOf(file))) return file
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' })
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height))
    const heic = /hei[cf]$/.test(mimeOf(file)) // format iPhone'a, którego Windows i raporty nie pokażą
    if (k === 1 && file.size < 700_000 && !heic) { bmp.close(); return file }
    const cv = document.createElement('canvas')
    cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k)
    const g = cv.getContext('2d')!
    g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height)
    g.drawImage(bmp, 0, 0, cv.width, cv.height)
    bmp.close()
    const out = await new Promise<Blob | null>((r) => cv.toBlob(r, 'image/jpeg', 0.82))
    return out && (out.size < file.size || heic) ? out : file
  } catch { return file } // np. HEIC z iPhone'a w przeglądarce, która go nie zna
}

const SCANS = new Set(['umowy', 'dokumenty', 'ustalenia', 'zespol', 'ai'])
export interface Stored { file_path: string; file_name: string; mime: string; size: number }
/** Wstawia plik do kolejki wysyłania i od razu zwraca jego ścieżkę. */
export async function storeFile(file: File, scope: string, module: string): Promise<Stored> {
  if (file.size > MAX_SIZE) throw new Error(`Plik ${file.name} jest za duży (limit 50 MB)`)
  // zdjęcia z budowy do 1920 px, skany pism i umów do 2600 px, żeby drobny druk dało się przeczytać
  let blob: Blob = await shrinkImage(file, SCANS.has(module) ? 2600 : 1920)
  const mime = blob === file ? mimeOf(file) : 'image/jpeg'
  if (blob.type !== mime) blob = new Blob([blob], { type: mime })
  const name = blob === file || mime !== 'image/jpeg' ? file.name : file.name.replace(/\.\w+$/, '') + '.jpg'
  const path = `${scope}/${module}/${crypto.randomUUID()}/${safe(name)}`
  await queueUpload(path, blob)
  return { file_path: path, file_name: name, mime, size: blob.size }
}

/** Pobiera plik: z kolejki, z pamięci urządzenia albo z serwera. */
export async function loadFile(path: string): Promise<Blob> {
  const local = (await pendingBlob(path).catch(() => undefined)) ?? (await idb.get<Blob>('files', path).catch(() => undefined))
  if (local) return local
  const { data, error } = await supabase.storage.from(BUCKET).download(path)
  if (error) throw new Error(navigator.onLine ? 'Nie udało się pobrać pliku. Mógł jeszcze nie zostać wysłany albo nie masz do niego dostępu' : 'Brak zasięgu, a pliku nie ma jeszcze na tym urządzeniu')
  await idb.put('files', data, path).catch(() => {}) // pliki się nie zmieniają (nowa rewizja = nowy plik)
  return data
}
export async function downloadFile(path: string, name: string) { saveBlob(await loadFile(path), name) }
export function saveBlob(blob: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  document.body.append(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}

// ---------- wyciąganie tekstu ----------
export interface Extracted { text: string; date?: string; title?: string; people?: string; files?: File[] }
export async function extractText(file: File): Promise<Extracted> {
  const e = ext(file.name)
  try {
    if (e === 'pdf') {
      const { openPdf } = await import('./pdf')
      const doc = await openPdf(file)
      const parts: string[] = []
      for (let i = 1; i <= Math.min(doc.numPages, 300); i++) {
        const c = await (await doc.getPage(i)).getTextContent()
        parts.push(`[strona ${i}]\n` + c.items.map((x) => ('str' in x ? x.str + (x.hasEOL ? '\n' : ' ') : '')).join('').replace(/ +/g, ' '))
      }
      void doc.loadingTask.destroy()
      const text = parts.join('\n\n')
      return { text: text.replace(/\[strona \d+\]/g, '').trim() ? text : '' }
    }
    if (e === 'docx') {
      const { docxText } = await import('./docx')
      return { text: docxText(await file.arrayBuffer()) }
    }
    if (e === 'eml') {
      const { default: PostalMime } = await import('postal-mime')
      const m = await PostalMime.parse(await file.arrayBuffer())
      const who = [m.from, ...(m.to ?? []), ...(m.cc ?? [])].filter(Boolean).map((a) => a!.name || a!.address).filter(Boolean)
      const text = m.text || new DOMParser().parseFromString(m.html ?? '', 'text/html').body.textContent || ''
      const files = m.attachments.filter((a) => a.disposition !== 'inline' && a.filename).map((a) => new File([a.content as ArrayBuffer], a.filename!, { type: a.mimeType }))
      return { text: text.trim(), title: m.subject, date: m.date, people: [...new Set(who)].join(', '), files }
    }
    if (['txt', 'md', 'csv'].includes(e)) return { text: await file.text() }
  } catch (err) { console.warn('Nie odczytano tekstu z', file.name, err) }
  return { text: '' }
}
export async function storeText(path: string, projectId: string | null, file: File) {
  const { text } = await extractText(file)
  if (text) queueText(path, projectId, text)
}
