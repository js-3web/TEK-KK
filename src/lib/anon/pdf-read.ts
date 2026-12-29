// Odczyt PDF: PDFium, ten sam silnik, którego używa przeglądarka Chrome. Działa tu jako WebAssembly,
// czyli program wczytany razem ze stroną, bez wysyłania pliku na serwer.
// Dla każdego znaku znamy jego prostokąt na stronie, więc wiemy dokładnie, co zaczernić.
import type { WrappedPdfiumModule } from '@embedpdf/pdfium'

export type Box = [number, number, number, number] // x0, y0, x1, y1 w punktach, od lewego górnego rogu widocznej strony
/** boxes: po cztery liczby na każdy znak tekstu, NaN = znak bez miejsca na stronie (odstęp). Zwarta tablica, bo duża paczka to miliony znaków. */
export interface PageText { w: number; h: number; text: string; boxes: Float32Array; ocr: boolean; px?: number; soft?: Box[]; sure?: Box[] } // soft: wyrazy, których OCR jest niepewny. Często to podpis wzięty za litery. sure: wyrazy z wierszy przeczytanych na pewno
export interface OcrChar { t: string; b: Box }
/** strona: zwykły układ, akapity i tabele. rozrzucone: pojedyncze napisy, np. na rysunku. Tam szukanie akapitów trwa dziesięć razy dłużej i gubi napisy. */
export type OcrMode = 'strona' | 'rozrzucone'
export interface OcrWord { chars: OcrChar[]; conf: number }
/** Czyta tekst z obrazu w odcieniach szarości. Wynik: wiersze, w nich wyrazy ze znakami (w pikselach) i pewnością 0-100. */
export type Ocr = (gray: Uint8Array, w: number, h: number, mode: OcrMode, signal?: AbortSignal) => Promise<OcrWord[][]>
/** Obraz: k to liczba pikseli na punkt, x i y to położenie wycinka na stronie. */
export interface Shot { px: Uint8Array; w: number; h: number; k: number; x: number; y: number }
export interface PageInfo { images: Box[]; imageArea: number; paths: number }

/** Prostokąt znaku o podanym numerze. */
export const boxAt = (p: { boxes: Float32Array }, i: number): Box | null => { const b = p.boxes, q = i * 4; return b[q] === b[q] && q < b.length ? [b[q], b[q + 1], b[q + 2], b[q + 3]] : null }
export const pack = (l: (Box | null)[]): Float32Array => { const o = new Float32Array(l.length * 4).fill(NaN); l.forEach((b, i) => b && o.set(b, i * 4)); return o }
/** Prostokąty wszystkich znaków, bez powtórek pod rząd: w skanie każda litera wyrazu ma prostokąt całego wyrazu. */
export function charBoxes(p: { boxes: Float32Array }): Box[] {
  const out: Box[] = []
  for (let i = 0; i * 4 < p.boxes.length; i++) { const b = boxAt(p, i), l = out.at(-1); if (b && !(l && l[0] === b[0] && l[1] === b[1] && l[2] === b[2] && l[3] === b[3])) out.push(b) }
  return out
}

const union = (a: Box, b: Box): Box => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]
const area = (b: Box) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1])
export const inside = (b: Box, r: Box) => { const x = (b[0] + b[2]) / 2, y = (b[1] + b[3]) / 2; return x >= r[0] && x <= r[2] && y >= r[1] && y <= r[3] }

/** Prostokąty zaczernienia dla znaków od s do e. Sąsiednie litery łączymy, nowy wiersz to nowy prostokąt. */
export function rects(p: PageText, s: number, e: number): Box[] {
  const out: Box[] = []
  let cur: Box | null = null
  for (let i = s; i < e; i++) {
    const b = boxAt(p, i)
    if (!b) continue
    if (cur) {
      const u = union(cur, b), size = Math.max(b[2] - b[0], b[3] - b[1])
      if (area(u) - area(cur) - area(b) <= 1.5 * size * size) { cur = u; continue }
      out.push(cur)
    }
    cur = b
  }
  if (cur) out.push(cur)
  const pad = p.ocr ? 1.5 : 0.6
  return out.map((b) => [Math.max(0, b[0] - pad), Math.max(0, b[1] - pad), Math.min(p.w, b[2] + pad), Math.min(p.h, b[3] + pad)])
}

/** „Krzaki”: czcionka bez tablicy znaków. Takiego tekstu nie da się przeszukać, trzeba czytać obraz strony. */
const garbled = (t: string, bad: number) => t.trim().length + bad >= 30 && bad / (t.trim().length + bad) > 0.05

/** Pamięć programu WebAssembly widziana jako tablice liczb. */
type Heap = { HEAPU8: Uint8Array; HEAPF32: Float32Array; HEAPF64: Float64Array }
export class Pdf {
  private get heap() { return this.m.pdfium as unknown as Heap }
  private m: WrappedPdfiumModule; private mem: number; private doc: number; private tmp: number
  readonly pages: number
  constructor(m: WrappedPdfiumModule, data: ArrayBuffer | Uint8Array) {
    this.m = m
    const u = data instanceof Uint8Array ? data : new Uint8Array(data)
    this.mem = m.pdfium.wasmExports.malloc(u.length); this.tmp = m.pdfium.wasmExports.malloc(64)
    this.heap.HEAPU8.set(u, this.mem)
    this.doc = m.FPDF_LoadMemDocument(this.mem, u.length, '')
    if (!this.doc) { const e = m.FPDF_GetLastError(); this.close(); throw new Error(e === 4 ? 'PDF jest zabezpieczony hasłem' : 'Plik PDF jest uszkodzony') }
    this.pages = m.FPDF_GetPageCount(this.doc)
  }
  close() {
    if (this.doc) this.m.FPDF_CloseDocument(this.doc)
    this.doc = 0
    this.m.pdfium.wasmExports.free(this.mem); this.m.pdfium.wasmExports.free(this.tmp)
  }
  get attachments() { return this.m.FPDFDoc_GetAttachmentCount(this.doc) }
  meta(): string[] {
    const { pdfium: { wasmExports: x, UTF16ToString } } = this.m, p = x.malloc(2048)
    const out = ['Author', 'Title', 'Subject', 'Keywords', 'Creator'].map((k) => (this.m.FPDF_GetMetaText(this.doc, k, p, 2048) > 2 ? UTF16ToString(p).trim() : '')).filter(Boolean)
    x.free(p)
    return out
  }
  /** Otwiera stronę. Komentarze, pieczęcie i pola formularza wtapiamy w stronę, żeby też przeszły kontrolę. */
  private withPage<T>(i: number, fn: (page: number) => T): T {
    const m = this.m
    let page = m.FPDF_LoadPage(this.doc, i)
    if (page && m.FPDFPage_GetAnnotCount(page) > 0 && m.FPDFPage_Flatten(page, 0) === 1) { m.FPDF_ClosePage(page); page = m.FPDF_LoadPage(this.doc, i) }
    if (!page) throw new Error(`Nie można otworzyć strony ${i + 1}`)
    try { return fn(page) } finally { m.FPDF_ClosePage(page) }
  }
  /** Przelicza współrzędne PDF (od dołu, przed obrotem) na widok strony (od góry, po obrocie). */
  private view(page: number) {
    const m = this.m, h = this.heap.HEAPF32, p = this.tmp >> 2
    m.FPDF_GetPageBoundingBox(page, this.tmp)
    const [l, t, r, b] = [h[p], h[p + 1], h[p + 2], h[p + 3]], W = r - l, H = t - b, rot = m.FPDFPage_GetRotation(page)
    const pt = (x: number, y: number): [number, number] => { const u = x - l, v = y - b; return rot === 1 ? [v, u] : rot === 2 ? [W - u, v] : rot === 3 ? [H - v, W - u] : [u, H - v] }
    const box = (x0: number, y0: number, x1: number, y1: number): Box => { const [a, c] = pt(x0, y0), [d, e] = pt(x1, y1); return [Math.min(a, d), Math.min(c, e), Math.max(a, d), Math.max(c, e)] }
    return { w: rot & 1 ? H : W, h: rot & 1 ? W : H, box }
  }

  text(i: number): PageText & { bad: number } {
    const m = this.m
    return this.withPage(i, (page) => {
      const v = this.view(page), tp = m.FPDFText_LoadPage(page), n = m.FPDFText_CountChars(tp), t = this.tmp
      const chars: string[] = [], boxes: (Box | null)[] = []
      let bad = 0, prev: Box | null = null, gapAt = -1
      const push = (c: string, b: Box | null) => { for (const u of c.split('')) { chars.push(u); boxes.push(b) } }
      for (let k = 0; k < n; k++) {
        const u = m.FPDFText_GetUnicode(tp, k)
        if (u === 13) continue
        if (u === 10) { push('\n', null); prev = null; gapAt = -1; continue }
        if (u === 0 || u === 0xfffd || (u < 32 && u !== 9 && u !== 2) || (u >= 0xe000 && u < 0xf900)) bad++
        const c = u === 2 || u === 0xfffe ? '-\n' : u === 0 || u === 0xffff ? '\ufffd' : String.fromCodePoint(u)
        if (/\s/.test(c) && c.length === 1) { if (chars.length && !/\s/.test(chars[chars.length - 1])) { gapAt = chars.length; push(' ', null) } continue }
        const dv = this.heap.HEAPF64, fv = this.heap.HEAPF32
        let b: Box | null = null
        if (m.FPDFText_GetLooseCharBox(tp, k, t)) { const p = t >> 2, loose = v.box(fv[p], fv[p + 3], fv[p + 2], fv[p + 1]); if (area(loose) > 0) { const d = (loose[3] - loose[1]) * 0.1; b = [loose[0], loose[1] + d, loose[2], loose[3] - d] } }
        if (m.FPDFText_GetCharBox(tp, k, t, t + 8, t + 16, t + 24)) { const p = t >> 3, tight = v.box(dv[p], dv[p + 2], dv[p + 1], dv[p + 3]); if (area(tight) > 0 && (!b || area(tight) < 6 * area(b))) b = b ? union(b, tight) : tight }
        // duży odstęp w wierszu to nowa kolumna albo komórka tabeli, a nie dalszy ciąg nazwiska
        if (b && prev) {
          const size = Math.max(b[3] - b[1], prev[3] - prev[1]), gap = b[0] - prev[2]
          if (gap > 1.5 * size && Math.abs(b[3] - prev[3]) < size) { if (gapAt === chars.length - 1 && gapAt >= 0) chars[gapAt] = '\n'; else push('\n', null) }
        }
        push(c, b); prev = b ?? prev
      }
      m.FPDFText_ClosePage(tp)
      return { w: v.w, h: v.h, text: chars.join(''), boxes: pack(boxes), ocr: false, bad }
    })
  }

  info(i: number): PageInfo {
    const m = this.m
    return this.withPage(i, (page) => {
      const v = this.view(page), images: Box[] = []
      let paths = 0
      type M = [number, number, number, number, number, number]
      const walk = (count: number, get: (k: number) => number, mx: M) => {
        for (let k = 0; k < count; k++) {
          const o = get(k), type = m.FPDFPageObj_GetType(o), t = this.tmp, p = t >> 2
          if (type === 2) paths++
          if (type === 3 && m.FPDFPageObj_GetBounds(o, t, t + 4, t + 8, t + 12)) {
            const f = this.heap.HEAPF32, [l, b, r, u] = [f[p], f[p + 1], f[p + 2], f[p + 3]]
            const c = [[l, b], [r, b], [l, u], [r, u]].map(([x, y]) => [mx[0] * x + mx[2] * y + mx[4], mx[1] * x + mx[3] * y + mx[5]])
            const xs = c.map((q) => q[0]), ys = c.map((q) => q[1])
            const bx = v.box(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys))
            images.push([Math.max(0, bx[0]), Math.max(0, bx[1]), Math.min(v.w, bx[2]), Math.min(v.h, bx[3])])
          }
          if (type === 5 && m.FPDFPageObj_GetMatrix(o, t)) {
            const [a, b, c, d, e, f] = Array.from(this.heap.HEAPF32.subarray(p, p + 6))
            walk(m.FPDFFormObj_CountObjects(o), (q) => m.FPDFFormObj_GetObject(o, q), [mx[0] * a + mx[2] * b, mx[1] * a + mx[3] * b, mx[0] * c + mx[2] * d, mx[1] * c + mx[3] * d, mx[0] * e + mx[2] * f + mx[4], mx[1] * e + mx[3] * f + mx[5]])
          }
        }
      }
      walk(m.FPDFPage_CountObjects(page), (k) => m.FPDFPage_GetObject(page, k), [1, 0, 0, 1, 0, 0])
      return { images: images.filter((b) => area(b) > 0), imageArea: Math.min(1, images.reduce((a, b) => a + area(b), 0) / (v.w * v.h)), paths }
    })
  }

  /** Obraz strony albo jej wycinka (clip, w punktach). gray: jeden bajt na piksel (do czytania skanu), inaczej RGBA. */
  render(i: number, dpi: number, gray = false, maxPx = 24e6, clip?: Box): Shot {
    const m = this.m
    return this.withPage(i, (page) => {
      const v = this.view(page), [x0, y0, x1, y1] = clip ?? [0, 0, v.w, v.h], k = Math.min(dpi / 72, Math.sqrt(maxPx / ((x1 - x0) * (y1 - y0)))), w = Math.max(1, Math.round((x1 - x0) * k)), h = Math.max(1, Math.round((y1 - y0) * k)), ch = gray ? 1 : 4
      const stride = w * ch + ((4 - ((w * ch) & 3)) & 3), size = stride * h, buf = m.pdfium.wasmExports.malloc(size)
      if (!buf) throw new Error('Za mało pamięci na tak dużą stronę')
      const bmp = m.FPDFBitmap_CreateEx(w, h, gray ? 1 : 4, buf, stride)
      m.FPDFBitmap_FillRect(bmp, 0, 0, w, h, 0xffffffff)
      m.FPDF_RenderPageBitmap(bmp, page, -Math.round(x0 * k), -Math.round(y0 * k), clip ? Math.round(v.w * k) : w, clip ? Math.round(v.h * k) : h, 0, gray ? 0x08 : 0x10)
      const src = this.heap.HEAPU8.subarray(buf, buf + size), px = new Uint8Array(w * h * ch)
      if (stride === w * ch) px.set(src); else for (let y = 0; y < h; y++) px.set(src.subarray(y * stride, y * stride + w * ch), y * w * ch)
      if (!gray) for (let q = 3; q < px.length; q += 4) px[q] = 255
      m.FPDFBitmap_Destroy(bmp); m.pdfium.wasmExports.free(buf)
      return { px, w, h, k, x: x0, y: y0 }
    })
  }
}

export const OCR_DPI = 300
/** Czy stronę trzeba przeczytać z obrazu? Skan, nieczytelna czcionka, duży obraz bez tekstu albo rysunek z tekstem zamienionym na linie. */
export function needsOcr(t: PageText & { bad: number }, f: PageInfo): boolean {
  const len = t.text.trim().length
  if (garbled(t.text, t.bad) || (len < 30 && f.images.length > 0) || (len < 200 && f.paths > 800)) return true
  if (f.imageArea < 0.25) return false
  return Array.from({ length: t.text.length }, (_, i) => boxAt(t, i)).filter((b) => b && f.images.some((r) => inside(b, r))).length < 100 // np. skan z dopisanym cyfrowym podpisem
}

/** Kawałek strony do przeczytania. turn: obrócony o 90 stopni, czyli napisy pionowe. */
interface Tile { box: Box; dpi: number; mode: OcrMode; turn: boolean }
const NONE = new Uint8Array(0)
const SURE = 90 // od jakiej pewności (0-100) każdego wyrazu cały wiersz uznajemy za dobrze przeczytany
const LAP = 40 // kawałki zachodzą na siebie, żeby żaden wyraz nie został przecięty w obu
/** Kartkę A4 czytamy w całości. Większy arkusz to zwykle rysunek: tabliczka leży w prawym dolnym rogu (PN-EN ISO 5457),
 *  uwagi nad nią, a czasem tabliczka zajmuje całą szerokość u dołu. Te dwa pasy czytamy dokładnie, a resztę szybciej, jako pojedyncze napisy. */
export function tiles(w: number, h: number): Tile[] {
  if (w * h < 7.5e5) return [{ box: [0, 0, w, h], dpi: OCR_DPI, mode: 'strona', turn: false }]
  const x = Math.max(0, w - Math.max(560, Math.min(640, w * 0.4))), out: Tile[] = [], step = 1250
  for (let y = 0; y < h; y += step) out.push({ box: [x, Math.max(0, y - LAP), w, Math.min(h, y + step + LAP)], dpi: OCR_DPI, mode: 'strona', turn: false })
  if (x > 60) out.push({ box: [0, Math.max(0, h - 200), Math.min(w, x + LAP), h], dpi: OCR_DPI, mode: 'strona', turn: false }, { box: [0, 0, Math.min(w, x + LAP), h], dpi: 200, mode: 'rozrzucone', turn: false }, { box: [0, 0, Math.min(90, x), h], dpi: 250, mode: 'rozrzucone', turn: true })
  out.push({ box: [x, 0, w, h], dpi: 200, mode: 'rozrzucone', turn: true })
  return out
}
/** Obrót obrazu o 90 stopni w prawo: napis biegnący z dołu do góry staje się poziomy. */
function turned(g: Shot): Shot {
  const px = new Uint8Array(g.w * g.h)
  for (let y = 0; y < g.h; y++) for (let x = 0, r = y * g.w; x < g.w; x++) px[x * g.h + (g.h - 1 - y)] = g.px[r + x]
  return { ...g, px, w: g.h, h: g.w }
}

/** Czyta stronę z obrazu i dokłada tekst tam, gdzie PDF nie ma własnego. `shot` daje obraz kawałka strony, przy drugim czytaniu już zamalowany. */
export async function addOcr(t: PageText & { bad: number }, shot: (box: Box, dpi: number) => Shot, ocr: Ocr, signal?: AbortSignal, par = 1): Promise<PageText> {
  const base = garbled(t.text, t.bad) ? { text: '', boxes: [] as (Box | null)[] } : { text: t.text, boxes: Array.from({ length: t.text.length }, (_, i) => boxAt(t, i)) }
  const own = base.boxes.filter((b): b is Box => !!b), chars: string[] = base.text ? [...base.text.split(''), '\n'] : [], boxes = base.text ? [...base.boxes, null] : [], sure: Box[] = [], seen: { wb: Box; tall: number; conf: number; n: number }[] = []
  // par: ile kawałków czytać naraz. Przy wielu stronach naraz idą strony, przy jednej dużej jej kawałki.
  const parts = tiles(t.w, t.h), read: { g: Shot; lines: OcrWord[][] }[] = [], left = parts.map((_, i) => i)
  await Promise.all(Array.from({ length: Math.min(par, parts.length) }, async () => {
    for (let i = left.shift(); i !== undefined; i = left.shift()) { const { box, dpi, mode, turn } = parts[i], g = shot(box, dpi), img = turn ? turned(g) : g, lines = await ocr(img.px, img.w, img.h, mode, signal); read[i] = { g: { ...g, px: NONE }, lines } }
  }))
  for (const [i, { box, turn }] of parts.entries()) {
    const { g, lines } = read[i], fresh: Box[] = []
    for (const line of lines) {
      let prev: Box | null = null, low = 100
      const from = fresh.length
      for (const { chars: word, conf } of line) {
        low = Math.min(low, conf)
        if (!word.length || (turn && (conf < 60 || word.length < 2))) continue // przy obróconym obrazie poziome kreski udają litery
        const q = word.map((c) => c.b).reduce(union), cut = (v: number, end: number, page: boolean) => !page && (v < 2 || v > end - 2)
        const f: Box = turn ? [q[1], g.h - q[2], q[3], g.h - q[0]] : q // z powrotem do układu wycinka
        // wyraz przecięty brzegiem wycinka: w całości przeczyta go sąsiedni kawałek
        if (cut(f[0], Infinity, box[0] <= 0) || cut(f[2], g.w, box[2] >= t.w) || cut(f[1], Infinity, box[1] <= 0) || cut(f[3], g.h, box[3] >= t.h)) continue
        const wb = [f[0] / g.k + g.x, f[1] / g.k + g.y, f[2] / g.k + g.x, f[3] / g.k + g.y].map(Math.fround) as Box // ta sama dokładność co w `boxes`, bo porównujemy z nimi `soft`
        if (own.some((b) => inside(wb, b) || inside(b, wb))) continue
        const size = turn ? wb[2] - wb[0] : wb[3] - wb[1], gap = !prev ? 0 : turn ? prev[1] - wb[3] : wb[0] - prev[2]
        if (prev) { chars.push(gap > 1.5 * size ? '\n' : ' '); boxes.push(null) }
        // każda litera dostaje prostokąt całego wyrazu: pojedyncze litery OCR obrysowuje niedokładnie i skrajna cyfra mogłaby wystawać
        for (const c of word) for (const u of c.t.split('')) { chars.push(u); boxes.push(wb) }
        prev = wb; fresh.push(wb)
        const tall = turn ? wb[2] - wb[0] : wb[3] - wb[1]; seen.push({ wb, tall, conf, n: word.map((c) => c.t).join('').replace(/[^\p{L}\p{N}]/gu, '').length })
      }
      if (prev) { chars.push('\n'); boxes.push(null) }
      if (low >= SURE) sure.push(...fresh.slice(from))
    }
    own.push(...fresh)
  }
  // „wyraz” wyższy od reszty tekstu i przeczytany niepewnie to zwykle podpis lub logo wzięte za litery
  const mid = seen.map((x) => x.tall).sort((a, b) => a - b)[seen.length >> 1] ?? 0
  const soft = seen.filter((x) => (x.conf < 50 && (x.tall > 1.3 * mid || t.w * t.h > 7.5e5)) || (x.n < 2 && x.conf < 85 && x.tall > 1.3 * mid) || (x.tall > 1.8 * mid && (x.conf < 70 || (x.n <= 3 && x.conf < 90)))).map((x) => x.wb)
  return { w: t.w, h: t.h, text: chars.join(''), boxes: pack(boxes), ocr: true, soft, sure }
}

/** Szybki rzut oka na plik przed startem: ile stron, ile z nich to skany. Długi dokument sprawdzamy wyrywkowo. */
export interface Peek { pages: number; scans: number; big: number }
export function peek(pdf: Pdf): Peek {
  const n = pdf.pages, step = Math.max(1, n / 16), hit = [0, 0]
  let seen = 0
  for (let x = 0; Math.floor(x) < n; x += step) {
    const i = Math.floor(x), t = pdf.text(i); seen++
    if (needsOcr(t, pdf.info(i))) hit[t.w * t.h > 7.5e5 ? 1 : 0]++
  }
  const [scans, big] = hit.map((h) => Math.round((h / Math.max(1, seen)) * n))
  return { pages: n, scans, big }
}
