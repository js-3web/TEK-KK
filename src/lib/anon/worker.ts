// Anonimizator pracuje w osobnym wątku przeglądarki, żeby ekran się nie zacinał.
// Pobiera z naszej strony tylko programy i słowniki. Dokumentów nigdzie nie wysyła.
import { init, type PdfiumModule } from '@embedpdf/pdfium'
import PizZip from 'pizzip'
import { Batch, type Result } from './batch'
import { Team, type FromHand, type ToHand } from './crew'
import { Desk, doJob } from './desk'
import { Detector, type Lists } from './detect'
import { threads } from './kinds'
import { Nlp } from './nlp'
import { makeOcr } from './ocr'
import { Pdf, peek, type Ocr, type Peek } from './pdf-read'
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

let pdf: ReturnType<typeof init> | undefined, root = '', wasm: Promise<ArrayBuffer> | undefined
const engine = () => (wasm ??= load(`${root}pdfium-${PDFIUM}.wasm`))
const pdfium = () => (pdf ??= engine().then((b) => init({ wasmBinary: b } as Partial<PdfiumModule>)).then((m) => { m.PDFiumExt_Init(); return m }))

// ---------- ten sam program w roli pomocnika: czyta i zapisuje strony, które zleci mu wątek główny ----------
interface Boot { wasm: ArrayBuffer; model: ArrayBuffer; lists: Lists; ocr: boolean }
let desk: Desk | undefined, asked = 0
const reading = new Map<number, { ok: (r: Awaited<ReturnType<Ocr>>) => void; bad: (e: Error) => void }>()
const tell = (m: FromHand, give: Transferable[] = []) => post(m, give)
/** Czytniki skanów są wspólne dla wszystkich pomocników, więc obraz do przeczytania oddajemy wątkowi głównemu. */
const askOcr: Ocr = (gray, w, h, mode) => new Promise((ok, bad) => { const read = ++asked; reading.set(read, { ok, bad }); tell({ read, args: [gray, w, h, mode] }, [gray.buffer as ArrayBuffer]) })
async function help(x: ToHand) {
  if ('boot' in x) { const b = x.boot as Boot; wasm = Promise.resolve(b.wasm); desk = new Desk({ pdfium, det: new Detector(new Nlp(b.model), b.lists), jpeg: draw, ocr: b.ocr ? askOcr : undefined }); return }
  if ('read' in x) { const r = reading.get(x.read)!; reading.delete(x.read); if (x.lines) r.ok(x.lines); else r.bad(new Error(x.err)); return }
  try { tell({ done: await doJob(desk!, x.job, x.key, x.data, x.a, x.once) }) } catch (e) { tell({ fail: e instanceof Error ? e.message : String(e) }) }
}

const draw = typeof OffscreenCanvas === 'undefined' ? undefined : jpeg
let batch: Batch | null = null, files: Result['files'] = [], report = ''
const api: Record<string, (...a: never[]) => unknown> = {
  async start(base: string, lists: Lists) {
    const jobs = threads()
    root = base
    const at = `${base}ocr-${OCR}`, ocr = makeOcr({ workerPath: at + '/worker.min.js', corePath: at, langPath: at }, jobs)
    const [model, wasm] = await Promise.all([load(base + 'model/pl-md-3.8.0.bin'), engine()])
    const crew = typeof Worker === 'undefined' ? undefined : new Team(jobs, () => new Worker(self.location.href, { type: 'module' }), { wasm, model, lists, ocr: true } satisfies Boot, ocr)
    batch = new Batch({ nlp: new Nlp(model), pdfium, jpeg: draw, lists, ocr, crew, progress: (msg, done, total) => post({ msg, done, total }) })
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
self.addEventListener('message', (e: MessageEvent<Req | ToHand>) => {
  if (!('m' in e.data)) return void help(e.data)
  const { id, m, a } = e.data
  if (m === 'interrupt') { batch?.interrupt(a[0] as boolean); return } // przerwanie nie czeka w kolejce, bo kolejka stoi za zadaniem, które przerywamy
  queue = queue.then(async () => {
    try {
      const r = await (m in api ? api[m](...(a as never[])) : (batch as unknown as Record<string, (...x: unknown[]) => unknown>)[m](...a))
      post({ id, r }, m === 'image' ? [(r as { px: Uint8Array }).px.buffer as ArrayBuffer] : []) // obraz strony przenosimy, zamiast kopiować
    } catch (x) { post({ id, e: x instanceof Error ? x.message : String(x) }) }
  })
})
