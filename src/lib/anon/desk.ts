// Stanowisko pracy: wszystko, co da się policzyć dla kilku stron jednego pliku bez wiedzy o reszcie paczki.
// Rysowanie, odczyt tekstu, skanów i zapis stron zajmują prawie cały czas, więc stoi ich obok siebie kilka,
// każde w osobnym wątku przeglądarki (patrz crew.ts). Decyzje „co ukryć” zapadają w jednym miejscu, w batch.ts.
import type { WrappedPdfiumModule } from '@embedpdf/pdfium'
import type { Detector, Finding, Look } from './detect'
import { ink, merge, titleBlock, type Mark } from './ink'
import { addOcr, charBoxes, inside, needsOcr, Pdf, rects, type Box, type Ocr, type PageInfo, type PageText } from './pdf-read'
import { paint, sheet, type Jpeg, type Run, type Sheet } from './pdf-write'

export interface DeskEnv { pdfium: () => Promise<WrappedPdfiumModule>; det: Detector; ocr?: Ocr; jpeg?: Jpeg }
/** Przeczytana strona. scan: trzeba ją jeszcze przeczytać z obrazu. */
export interface PageRead { text: PageText; info: PageInfo; marks: Mark[]; scan: boolean }
/** Strona do zapisania: tekst już po podmianie i miejsca do zamalowania (black na czarno, grey na szaro). */
export interface PageJob { i: number; runs: Run[]; black: Box[]; grey: Box[] }

/** Rysunek, a nie strona opisu: duży arkusz z gęstą grafiką albo z tabliczką rysunkową. */
export const isDrawing = (p: PageText, f: PageInfo) => p.w * p.h > 7.5e5 && (p.ocr || f.paths > 800 || !!titleBlock(p, (s, e) => rects(p, s, e)))

/** Plamy, które mogą być logo, podpisem albo pieczątką (patrz ink.ts). O zasłonięciu decyduje batch.ts, gdy zna już nazwiska z całej paczki. */
function spots(pdf: Pdf, i: number, p: PageText, f: PageInfo): Mark[] {
  const out: Mark[] = [], add = (box: Box, image: boolean, colour: boolean) => out.push({ box, seed: box, image, colour, why: '', conf: 1, user: null })
  if (!f.paths && !f.images.length) return out // sam tekst
  const page = p.w * p.h, pics = f.images.length > 300 ? [] : merge(f.images.filter((b) => (b[2] - b[0]) * (b[3] - b[1]) < page * (p.ocr ? 0.4 : 0.9)), 1.5)
  for (const b of pics) if (b[2] - b[0] > 7 && b[3] - b[1] > 7) add(b, true, false)
  // Na rysunku patrzymy tylko na tabliczkę. Reszta arkusza to same kształty, więc szukanie podpisu nie ma tam sensu.
  const drawing = isDrawing(p, f), area: Box | null = drawing ? titleBlock(p, (s, e) => rects(p, s, e)) : [0, 0, p.w, p.h]
  if (!area) return out
  const soft = new Set((p.soft ?? []).map(String)), all = charBoxes(p), words = soft.size ? all.filter((b) => !soft.has(String(b))) : all
  for (const x of ink(pdf.render(i, drawing ? 144 : 108, false, 8e6, area), words, p.ocr)) if (!pics.some((q) => inside(x.box, q))) add(x.box, false, x.colour)
  return out
}
const look = (pdf: Pdf, i: number, p: PageText, f: PageInfo) => { try { return spots(pdf, i, p, f) } catch (e) { console.warn(`Anonimizator: grafiki na stronie ${i + 1}`, e); return [] } }

export class Desk {
  private env: DeskEnv
  constructor(env: DeskEnv) { this.env = env }
  /** Ostatnio używane pliki zostają otwarte, żeby następne strony nie wczytywały ich od nowa. */
  private shelf = new Map<string, Pdf>()
  async open(key: string, data?: ArrayBuffer): Promise<Pdf> {
    let pdf = this.shelf.get(key)
    if (!pdf) { pdf = await this.fresh(data!); while (this.shelf.size > 1) this.put(this.shelf.keys().next().value!) } else this.shelf.delete(key)
    this.shelf.set(key, pdf)
    return pdf
  }
  fresh = async (data: ArrayBuffer) => new Pdf(await this.env.pdfium(), data)
  private put(key: string) { this.shelf.get(key)?.close(); this.shelf.delete(key) }
  clear() { for (const k of [...this.shelf.keys()]) this.put(k) }

  head(pdf: Pdf) { return { pages: pdf.pages, meta: pdf.meta(), attachments: pdf.attachments } }
  /** all: szukaj grafik także na stronach, których czytnik skanów nie przeczyta. */
  read(pdf: Pdf, pages: number[], all = !this.env.ocr): PageRead[] {
    return pages.map((i) => {
      const { bad, ...text } = pdf.text(i), info = pdf.info(i), scan = needsOcr({ ...text, bad }, info)
      return { text, info, scan, marks: scan && !all ? [] : look(pdf, i, text, info) }
    })
  }
  /** Czyta stronę z obrazu. px: mniejsza rozdzielczość, gdy w zwykłej się nie udało. par: ile kawałków dużego arkusza naraz. */
  async scan(pdf: Pdf, i: number, info: PageInfo, par: number, px: number | undefined, signal?: AbortSignal): Promise<{ text: PageText; marks: Mark[] }> {
    const text: PageText = { ...await addOcr(pdf.text(i), (box, dpi) => pdf.render(i, dpi, true, px, box), this.env.ocr!, signal, par), px }
    return { text, marks: look(pdf, i, text, info) }
  }
  /** Czyta stronę skanu jeszcze raz, już zamalowaną. Wiersze przeczytane za pierwszym razem na pewno (sure) wybiela, żeby nie czytać ich dwa razy:
   *  na 60 próbnych skanach dało to ten sam wynik trzy razy szybciej. */
  again(pdf: Pdf, i: number, p: { w: number; h: number; px?: number; sure?: Box[] }, black: Box[], par: number, signal?: AbortSignal): Promise<PageText> {
    const seen = (box: Box, dpi: number) => { const g = pdf.render(i, dpi, true, p.px, box), here = (l: Box[]) => l.map((b): Box => [b[0] - g.x, b[1] - g.y, b[2] - g.x, b[3] - g.y]); paint(g.px, g.w, g.h, g.k, here(p.sure ?? []), 255, 1); paint(g.px, g.w, g.h, g.k, here(black), 0, 1); return g }
    return addOcr({ w: p.w, h: p.h, text: '', boxes: new Float32Array(0), ocr: true, bad: 0 }, seen, this.env.ocr!, signal, par)
  }
  /** Gotowe strony kopii: obraz z zamalowanymi miejscami i niewidoczny tekst. null: zabrakło pamięci, żeby stronę narysować. */
  async write(pdf: Pdf, jobs: PageJob[], size: [number, number][]): Promise<{ sheet: Sheet; drawn: boolean }[]> {
    const out: { sheet: Sheet; drawn: boolean }[] = []
    for (const [k, { i, runs, black, grey }] of jobs.entries()) {
      let img: ReturnType<Pdf['render']> | null = null
      for (const px of [24e6, 6e6]) if (!img) try { img = pdf.render(i, 200, false, px) } catch (e) { console.warn(e) }
      if (img) { paint(img.px, img.w, img.h, img.k, grey, 217); paint(img.px, img.w, img.h, img.k, black, 0) }
      out.push({ sheet: await sheet(size[k][0], size[k][1], img?.px ?? new Uint8Array([255, 255, 255, 255]), img?.w ?? 1, img?.h ?? 1, runs, this.env.jpeg), drawn: !!img })
    }
    return out
  }
  /** Cały tekst gotowego pliku, strona po stronie. Do kontroli. */
  texts(pdf: Pdf): string[] { return Array.from({ length: pdf.pages }, (_, i) => pdf.text(i).text) }
  detect(_: Pdf | null, parts: [string, Look][]): Finding[] { return parts.flatMap(([t, o]) => this.env.det.detect(t, o)) }
}
/** Zadania, które można zlecić stanowisku. Pierwszy argument (otwarty plik) dokłada samo stanowisko. */
export type Job = 'head' | 'read' | 'scan' | 'again' | 'write' | 'texts' | 'detect'
type Rest<T> = T extends [unknown, ...infer R] ? R : never
export type JobArgs<M extends Job> = Rest<Parameters<Desk[M]>>
export type JobResult<M extends Job> = Awaited<ReturnType<Desk[M]>>
/** Wykonuje zadanie na stanowisku. once: pliku już nikt nie będzie potrzebował (kontrola gotowej kopii). */
export async function doJob(desk: Desk, m: Job, key: string, data: ArrayBuffer | undefined, a: unknown[], once = false): Promise<unknown> {
  const pdf = !key ? null : once ? await desk.fresh(data!) : await desk.open(key, data)
  try { return await (desk[m] as (...x: unknown[]) => unknown)(pdf, ...a) } finally { if (once) pdf?.close() }
}
