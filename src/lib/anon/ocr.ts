// OCR, czyli czytanie tekstu z obrazu (skanu). Tesseract z polskim słownikiem, w całości w przeglądarce.
import Tesseract from 'tesseract.js'
import type { Ocr, OcrMode, OcrWord } from './pdf-read'

export interface OcrPaths { workerPath?: string; corePath?: string; langPath: string }
/** Ile najdłużej czekamy na jedną stronę. Zwykła kartka A4 (ok. 9 mln punktów) zajmuje kilka albo kilkanaście sekund, zapisana drobnym drukiem nawet minutę. */
const LIMIT = (px: number) => Math.min(150_000, 60_000 + (px / 1e6) * 10_000)
const PSM: Record<OcrMode, string> = { strona: '3', rozrzucone: '11' }
/** Uruchamia do `n` równoległych czytników (każdy na osobnym rdzeniu procesora).
 *  Czytnik potrafi utknąć na trudnej stronie albo paść z braku pamięci i wtedy NIE daje żadnego znaku.
 *  Dlatego każda strona ma limit czasu, a czytnik, który zawiódł, jest zamykany i zastępowany nowym. */
export function makeOcr(paths: OcrPaths, n: number, limit = LIMIT): Ocr {
  const free: { t: Tesseract.Worker; mode: OcrMode | '' }[] = [], line: (() => void)[] = []
  let busy = 0
  /** Wynik zadania albo błąd: po czasie, po awarii czytnika lub po przerwaniu przez użytkownika. */
  const guard = async <T,>(job: Promise<T>, ms: number, w?: Tesseract.Worker, signal?: AbortSignal): Promise<T> => {
    let undo = () => {}
    const fail = new Promise<never>((_, bad) => {
      const t = setTimeout(() => bad(new Error('Czytnik skanów nie odpowiada')), ms), stop = () => bad(new Error('Przerwano'))
      const raw = (w as unknown as { worker?: { onerror: unknown } } | undefined)?.worker
      if (raw) raw.onerror = () => bad(new Error('Czytnik skanów przerwał pracę'))
      if (signal?.aborted) stop()
      signal?.addEventListener('abort', stop)
      undo = () => { clearTimeout(t); signal?.removeEventListener('abort', stop) }
    })
    try { return await Promise.race([job, fail]) } finally { undo() }
  }
  const make = async (signal?: AbortSignal) => {
    // errorHandler: bez niego zwykły błąd jednej strony zatrzymywał cały program
    const start = Tesseract.createWorker('pol', 1, { ...paths, workerBlobURL: false, cacheMethod: 'none', gzip: true, errorHandler: () => {} })
    const x = await guard(start, 90_000, undefined, signal).catch((e) => { start.then((w) => w.terminate(), () => {}); throw e })
    return { t: x, mode: '' as OcrMode | '' }
  }
  return async (gray, w, h, mode, signal) => {
    const head = new TextEncoder().encode(`P5\n${w} ${h}\n255\n`), img = new Uint8Array(head.length + gray.length) // PGM: najprostszy format obrazu
    img.set(head); img.set(gray, head.length)
    if (busy >= n) await new Promise<void>((r) => line.push(r)); else busy++
    let r: { t: Tesseract.Worker; mode: OcrMode | '' } | undefined
    try {
      r = free.pop() ?? await make(signal)
      const t = r.t
      if (r.mode !== mode) { await guard(t.setParameters({ tessedit_pageseg_mode: PSM[mode] as Tesseract.PSM, user_defined_dpi: '300' }), 20_000, t, signal); r.mode = mode }
      const { data } = await guard(t.recognize(img as unknown as Tesseract.ImageLike, {}, { blocks: true, text: false }), limit(w * h), t, signal)
      const out: OcrWord[][] = []
      for (const b of data.blocks ?? []) for (const p of b.paragraphs) for (const l of p.lines) out.push(l.words.map((x) => ({ conf: x.confidence, chars: x.symbols.map((s) => ({ t: s.text, b: [s.bbox.x0, s.bbox.y0, s.bbox.x1, s.bbox.y1] })) })))
      free.push(r)
      return out
    } catch (e) { void r?.t.terminate(); throw e } finally { const next = line.shift(); if (next) next(); else busy-- }
  }
}
