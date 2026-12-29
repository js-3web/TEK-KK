// Anonimizator pracuje w osobnym wątku przeglądarki, żeby ekran się nie zacinał.
// Pobiera z naszej strony tylko programy i słowniki. Dokumentów nigdzie nie wysyła.
import { init, type PdfiumModule } from '@embedpdf/pdfium'
import PizZip from 'pizzip'
import { Batch, type Result } from './batch'
import type { Lists } from './detect'
import { Nlp } from './nlp'
import { makeOcr } from './ocr'
import { Pdf, peek, type Peek } from './pdf-read'
import type { Jpeg } from './pdf-write'
import { OCR, PDFIUM } from './versions'

interface Req { id: number; m: string; a: unknown[] }
const post = (d: unknown, give: Transferable[] = []) => (self as unknown as { postMessage: (d: unknown, t: Transferable[]) => void }).postMessage(d, give)
const load = async (u: string) => {
  const r = await fetch(u)
  if (!r.ok) throw new Error('Nie udało się pobrać części anonimizatora. Sprawdź internet i spróbuj ponownie')
  return r.arrayBuffer()
}
const jpeg: Jpeg = async (px, w, h) => {
  const c = new OffscreenCanvas(w, h)
  c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(px.buffer as ArrayBuffer, px.byteOffset, px.length), w, h), 0, 0)
  return new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: 0.82 })).arrayBuffer())
}

let pdf: ReturnType<typeof init> | undefined, root = ''
const pdfium = () => (pdf ??= load(`${root}pdfium-${PDFIUM}.wasm`).then((b) => init({ wasmBinary: b } as Partial<PdfiumModule>)).then((m) => { m.PDFiumExt_Init(); return m }))
/** Ile skanów czytać naraz. Każdy czytnik zajmuje pamięć, więc na słabszym komputerze mniej. */
const readers = (cores: number, gb: number) => Math.max(1, Math.min(gb >= 8 ? 5 : 3, cores - 1))
let batch: Batch | null = null, files: Result['files'] = [], report = ''
const api: Record<string, (...a: never[]) => unknown> = {
  async start(base: string, lists: Lists) {
    const jobs = readers(navigator.hardwareConcurrency || 2, (navigator as { deviceMemory?: number }).deviceMemory ?? 4)
    root = base
    const ocr = `${base}ocr-${OCR}`
    batch = new Batch({
      nlp: new Nlp(await load(base + 'model/pl-md-3.8.0.bin')), pdfium, jpeg: typeof OffscreenCanvas === 'undefined' ? undefined : jpeg, lists, ocrJobs: jobs,
      ocr: makeOcr({ workerPath: ocr + '/worker.min.js', corePath: ocr, langPath: ocr }, jobs), progress: (msg, done, total) => post({ msg, done, total }),
    })
  },
  /** Liczba stron i skanów, zanim ruszy analiza. */
  async peek(base: string, file: File): Promise<Peek> { root = base; const p = new Pdf(await pdfium(), await file.arrayBuffer()); try { return peek(p) } finally { p.close() } },
  async export(opt: { noImages: boolean; txt: boolean }) { const r = await batch!.export(opt); files = r.files; report = r.report; return r },
  zip(stamp: string) {
    const z = new PizZip()
    for (const f of files) z.file(f.name, f.data)
    z.file(`_raport_${stamp}.csv`, new TextEncoder().encode(report))
    return z.generate({ type: 'uint8array', compression: 'STORE' })
  },
}
let queue = Promise.resolve() // zadania wykonujemy po kolei, żeby zapis nie mieszał się ze zmianami
self.addEventListener('message', (e: MessageEvent<Req>) => {
  const { id, m, a } = e.data
  if (m === 'interrupt') { batch?.interrupt(a[0] as boolean); return } // przerwanie nie czeka w kolejce, bo kolejka stoi za zadaniem, które przerywamy
  queue = queue.then(async () => {
    try {
      const r = await (m in api ? api[m](...(a as never[])) : (batch as unknown as Record<string, (...x: unknown[]) => unknown>)[m](...a))
      post({ id, r }, m === 'image' ? [(r as { px: Uint8Array }).px.buffer as ArrayBuffer] : []) // obraz strony przenosimy, zamiast kopiować
    } catch (x) { post({ id, e: x instanceof Error ? x.message : String(x) }) }
  })
})
