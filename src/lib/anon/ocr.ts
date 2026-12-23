// OCR, czyli czytanie tekstu z obrazu (skanu). Tesseract z polskim słownikiem, w całości w przeglądarce.
import Tesseract from 'tesseract.js'
import type { Ocr, OcrChar } from './pdf-read'

export interface OcrPaths { workerPath?: string; corePath?: string; langPath: string }
/** Uruchamia do `n` równoległych czytników (każdy na osobnym rdzeniu procesora). */
export function makeOcr(paths: OcrPaths, n: number): Ocr {
  const free: Tesseract.Worker[] = [], wait: ((w: Tesseract.Worker) => void)[] = []
  let made = 0
  const take = async () => {
    const w = free.pop()
    if (w) return w
    if (made < n) {
      made++
      try {
        const x = await Tesseract.createWorker('pol', 1, { ...paths, workerBlobURL: false, cacheMethod: 'none', gzip: true })
        await x.setParameters({ tessedit_pageseg_mode: '3' as Tesseract.PSM, user_defined_dpi: '300' })
        return x
      } catch (e) { made--; throw e }
    }
    return new Promise<Tesseract.Worker>((r) => wait.push(r))
  }
  const give = (w: Tesseract.Worker) => { const next = wait.shift(); if (next) next(w); else free.push(w) }
  return async (gray, w, h) => {
    const head = new TextEncoder().encode(`P5\n${w} ${h}\n255\n`), img = new Uint8Array(head.length + gray.length) // PGM: najprostszy format obrazu
    img.set(head); img.set(gray, head.length)
    const t = await take()
    try {
      const { data } = await t.recognize(img as unknown as Tesseract.ImageLike, {}, { blocks: true, text: false })
      const out: OcrChar[][][] = []
      for (const b of data.blocks ?? []) for (const p of b.paragraphs) for (const l of p.lines) out.push(l.words.map((x) => x.symbols.map((s) => ({ t: s.text, b: [s.bbox.x0, s.bbox.y0, s.bbox.x1, s.bbox.y1] }))))
      return out
    } finally { give(t) }
  }
}
