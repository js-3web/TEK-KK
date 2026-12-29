// Zapis zanonimizowanego PDF. Wynik budujemy od zera: każda strona to OBRAZ z zamalowanymi miejscami
// plus niewidoczna warstwa tekstu (już po podmianie), żeby dało się w nim szukać i żeby Claude mógł go czytać.
// Dlaczego nie „czarny prostokąt na tekście”? Bo tekst pod prostokątem dalej jest w pliku i można go skopiować.
// Tu oryginału po prostu nie ma: ani tekstu, ani komentarzy, załączników, historii zmian czy autora.
import type { Registry } from './registry'
import { boxAt, inside, rects, type Box, type PageText } from './pdf-read'

export interface Run { t: string; box: Box | null; token?: boolean } // kawałek tekstu: wyraz, znacznik albo odstęp
export const HIDDEN = '[UKRYTE]' // znacznik miejsca zasłoniętego ręcznie
/** Dzieli stronę na wyrazy i znaczniki. Z tego samego źródła powstaje obraz, warstwa tekstu i plik .txt. */
export function pageRuns(p: PageText, reg: Registry, masks: Box[]): { runs: Run[]; black: Box[]; n: number; lost: string[] } {
  const spans = reg.spans(p.text, true), runs: Run[] = [], black: Box[] = [...masks], lost: string[] = []
  const covered = (i: number) => { if (!masks.length) return false; const b = boxAt(p, i); return !!b && masks.some((r) => inside(b, r)) }
  let word: Run | null = null, k = 0
  const flush = () => { if (word) runs.push(word); word = null }
  for (let i = 0; i < p.text.length; i++) {
    const sp = spans[k]
    if (sp && i === sp[0]) {
      flush()
      const token = reg.token(sp[2]), r = rects(p, sp[0], sp[1])
      if (!r.length) lost.push(token)
      black.push(...r)
      runs.push({ t: token, box: r.length ? r.reduce((a, b) => ((b[2] - b[0]) * (b[3] - b[1]) > (a[2] - a[0]) * (a[3] - a[1]) ? b : a)) : null, token: true })
      i = sp[1] - 1; k++
      continue
    }
    if (covered(i)) { flush(); continue }
    const c = p.text[i], b = boxAt(p, i)
    if (/\s/.test(c)) { flush(); runs.push({ t: c, box: null }); continue }
    const w: Run | null = word
    if (w) { w.t += c; if (b) w.box = w.box ? [Math.min(w.box[0], b[0]), Math.min(w.box[1], b[1]), Math.max(w.box[2], b[2]), Math.max(w.box[3], b[3])] : b } else word = { t: c, box: b }
  }
  flush()
  // dwa znaczniki w jednym wyrazie skanu („Nowak-Wiśniewska”): dzielimy pole, żeby napisy się nie nałożyły
  const tk = runs.filter((r) => r.token && r.box)
  for (let i = 1; i < tk.length; i++) { const [a, b] = [tk[i - 1].box!, tk[i].box!]; if (b[0] < a[2] && b[0] >= a[0] && Math.abs(a[1] - b[1]) < 1) { const mid = (a[0] + Math.max(a[2], b[2])) / 2; tk[i - 1].box = [a[0], a[1], mid, a[3]]; tk[i].box = [mid, b[1], Math.max(a[2], b[2]), b[3]] } }
  // pod zasłoną leży już znacznik, np. [OSOBA_1] na pieczątce: on mówi więcej, więc drugiego napisu na obrazie nie dajemy
  for (const m of masks) runs.push({ t: '\n', box: null }, { t: HIDDEN, box: runs.some((r) => r.token && r.box && inside(r.box, m)) ? null : m, token: true })
  return { runs, black, n: spans.length, lost }
}
export const runsText = (r: Run[]) => r.map((x) => x.t).join('')

/** Zamalowuje prostokąty w pikselach. Po tej operacji oryginalnych liter w obrazie już nie ma. */
export function paint(px: Uint8Array, w: number, h: number, k: number, boxes: Box[], color: number, ch: 1 | 4 = 4) {
  for (const b of boxes) {
    const x0 = Math.max(0, Math.floor(b[0] * k)), x1 = Math.min(w, Math.ceil(b[2] * k)), y0 = Math.max(0, Math.floor(b[1] * k)), y1 = Math.min(h, Math.ceil(b[3] * k))
    for (let y = y0; y < y1; y++) {
      if (ch === 1) px.fill(color, y * w + x0, y * w + x1)
      else for (let q = (y * w + x0) * 4, e = (y * w + x1) * 4; q < e; q += 4) { px[q] = px[q + 1] = px[q + 2] = color; px[q + 3] = 255 }
    }
  }
}

const deflate = async (d: Uint8Array) => new Uint8Array(await new Response(new Blob([d as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer())
export type Jpeg = (rgba: Uint8Array, w: number, h: number) => Promise<Uint8Array>
export interface Image { data: Uint8Array; dict: string }
/** Strony czarno-białe zapisujemy bez strat w 16 odcieniach szarości (ostre litery, mały plik), kolorowe i zdjęcia jako JPEG. */
async function encode(px: Uint8Array, w: number, h: number, jpeg?: Jpeg): Promise<Image> {
  let color = 0
  for (let i = 0; i < px.length; i += 4) if (Math.abs(px[i] - px[i + 1]) > 24 || Math.abs(px[i + 1] - px[i + 2]) > 24) color++
  const size = `/Width ${w} /Height ${h}`
  let best: Image
  if (color <= w * h * 0.0005) {
    const row = (w + 1) >> 1, g = new Uint8Array(row * h)
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) g[y * row + (x >> 1)] |= Math.min(15, ((px[i] * 77 + px[i + 1] * 150 + px[i + 2] * 29) / 256 + 8) >> 4) << (x & 1 ? 0 : 4)
    best = { data: await deflate(g), dict: `${size} /ColorSpace /DeviceGray /BitsPerComponent 4 /Filter /FlateDecode` }
    if (!jpeg || best.data.length < 500_000) return best
  } else if (!jpeg) {
    const rgb = new Uint8Array(w * h * 3)
    for (let i = 0, o = 0; i < px.length; i += 4) { rgb[o++] = px[i]; rgb[o++] = px[i + 1]; rgb[o++] = px[i + 2] }
    return { data: await deflate(rgb), dict: `${size} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode` }
  } else best = { data: new Uint8Array(0), dict: '' }
  const j = await jpeg(px, w, h)
  return best.dict && best.data.length <= j.length ? best : { data: j, dict: `${size} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode` }
}

// Szerokości znaków Helvetiki (w 1/1000), żeby biały znacznik zmieścił się w czarnym polu.
const HW: Record<string, number> = { A: 667, B: 667, C: 722, D: 722, E: 667, F: 611, G: 778, H: 722, I: 278, J: 500, K: 667, L: 556, M: 833, N: 722, O: 778, P: 667, Q: 778, R: 722, S: 667, T: 611, U: 722, V: 667, W: 944, X: 667, Y: 667, Z: 611, '[': 278, ']': 278 }
export const tokenWidth = (t: string) => [...t].reduce((a, c) => a + (HW[c] ?? 556), 0) / 1000
// Czcionka bez kształtów (572 bajty, z programu Tesseract, licencja Apache 2.0): niesie sam tekst, niczego nie rysuje.
const GLYPHLESS = 'AAEAAAAKAIAAAwAgT1MvMlbeyJQAAAEoAAAAYGNtYXAACgA0AAABkAAAAB5nbHlmFSJBJAAAAbgAAAAYaGVhZAt48WUAAACsAAAANmhoZWEMAgQCAAAA5AAAACRobXR4BAAAAAAAAYgAAAAIbG9jYQAMAAAAAAGwAAAABm1heHAABAAFAAABCAAAACBuYW1l8usW2gAAAdAAAABLcG9zdAABAAEAAAIcAAAAIAABAAAAAQAAsJRxEF8PPPUEBwgAAAAAAM+a/G4AAAAA1MOn8gAAAAAEAAgAAAAAEAACAAAAAAAAAAEAAAgA//8AAAQAAAAAAAQAAAEAAAAAAAAAAAAAAAAAAAACAAEAAAACAAQAAQAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAwAAAZAABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUAAQABAAAAAAAAAAAAAAAAAAAAAAAAAAAAR09PRwBAAAAAAAAB//8AAAABAAGAAAAAAAAAAAAAAAAAAAABAAAAAAAABAAAAAAAAAIAAQAAAAAAFAADAAAAAAAUAAYACgAAAAAAAAAAAAAAAAAMAAAAAQAAAAAEAAgAAAMAADEhESEEAPwACAAAAAADACoAAAADAAAABQAWAAAAAQAAAAAABQALABYAAwABBAkABQAWAAAAVgBlAHIAcwBpAG8AbgAgADEALgAwVmVyc2lvbiAxLjAAAAEAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAA='
const TOUNICODE = '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identify-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n1 beginbfrange\n<0000> <FFFF> <0000>\nendbfrange\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n'

const f = (x: number) => (Math.round(x * 100) / 100).toString()
const hex = (s: string) => s.split('').map((c) => c.charCodeAt(0).toString(16).padStart(4, '0')).join('')
/** Rozkazy PDF rysujące tekst strony: wyrazy niewidoczne (tryb 3), znaczniki białe na czarnym. */
function textOps(runs: Run[], H: number): string {
  const out: string[] = []
  runs.forEach((r, i) => {
    if (!r.box || !r.t.trim()) return
    const [x0, y0, x1, y1] = r.box, w = Math.max(0.5, x1 - x0), h = Math.max(1, y1 - y0)
    const turned = h > w * 1.8 && r.t.length > 2, len = turned ? h : w, high = turned ? w : h // tekst pisany pionowo
    if (r.token) {
      const tw = tokenWidth(r.t), fs = Math.min(high * 0.75, Math.max(3.5, len / tw)), z = Math.min(100, (len / (tw * fs)) * 98), b = (high - fs * 0.72) / 2
      const at = turned ? `0 1 -1 0 ${f(x1 - b)} ${f(H - y1 + 0.3)}` : `1 0 0 1 ${f(x0 + 0.3)} ${f(H - y1 + b)}`
      out.push(`BT 0 Tr 1 g /H ${f(fs)} Tf ${f(z)} Tz ${at} Tm (${r.t}) Tj ET`)
    } else {
      const fs = high, z = (len / (r.t.length * 0.5 * fs)) * 100, t = r.t + (runs[i + 1]?.t === ' ' ? ' ' : '')
      const at = turned ? `0 1 -1 0 ${f(x1)} ${f(H - y1)}` : `1 0 0 1 ${f(x0)} ${f(H - y1 + high * 0.2)}`
      out.push(`BT 3 Tr /G ${f(fs)} Tf ${f(z)} Tz ${at} Tm <${hex(t)}> Tj ET`)
    }
  })
  return out.join('\n')
}

const enc = new TextEncoder()
/** Gotowa strona: obraz i rozkazy rysowania, już spakowane. Powstaje w osobnym wątku, a plik składa z nich PdfOut. */
export interface Sheet { img: Image; ops: Uint8Array }
export const sheet = async (w: number, h: number, px: Uint8Array, iw: number, ih: number, runs: Run[], jpeg?: Jpeg): Promise<Sheet> => ({ img: await encode(px, iw, ih, jpeg), ops: await deflate(enc.encode(`q ${f(w)} 0 0 ${f(h)} 0 0 cm /I Do Q\n${textOps(runs, h)}\n`)) })
export class PdfOut {
  private parts: Uint8Array[] = []; private size = 0; private offs: number[] = []; private kids: number[] = []
  private raw(d: Uint8Array | string) { const u = typeof d === 'string' ? enc.encode(d) : d; this.parts.push(u); this.size += u.length }
  private obj(n: number, dict: string, stream?: Uint8Array) {
    this.offs[n] = this.size
    if (!stream) { this.raw(`${n} 0 obj\n${dict}\nendobj\n`); return }
    this.raw(`${n} 0 obj\n${dict.replace(/>>$/, ` /Length ${stream.length} >>`)}\nstream\n`); this.raw(stream); this.raw('\nendstream\nendobj\n')
  }
  async start() {
    this.raw('%PDF-1.5\n'); this.raw(new Uint8Array([37, 226, 227, 207, 211, 10]))
    const ttf = Uint8Array.from(atob(GLYPHLESS), (c) => c.charCodeAt(0)), gid = new Uint8Array(131072)
    for (let i = 1; i < gid.length; i += 2) gid[i] = 1
    this.obj(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')
    this.obj(4, '<< /Type /Font /Subtype /Type0 /BaseFont /GlyphLessFont /Encoding /Identity-H /DescendantFonts [5 0 R] /ToUnicode 7 0 R >>')
    this.obj(5, '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /GlyphLessFont /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /CIDToGIDMap 6 0 R /DW 500 /FontDescriptor 8 0 R >>')
    this.obj(6, '<< /Filter /FlateDecode >>', await deflate(gid))
    this.obj(7, '<< >>', enc.encode(TOUNICODE))
    this.obj(8, '<< /Type /FontDescriptor /FontName /GlyphLessFont /Flags 5 /FontBBox [0 0 500 1000] /Ascent 1000 /Descent -1 /CapHeight 1000 /ItalicAngle 0 /StemV 80 /FontFile2 9 0 R >>')
    this.obj(9, `<< /Length1 ${ttf.length} >>`, ttf)
  }
  async page(w: number, h: number, px: Uint8Array, iw: number, ih: number, runs: Run[], jpeg?: Jpeg) { this.add(w, h, await sheet(w, h, px, iw, ih, runs, jpeg)) }
  add(w: number, h: number, { img, ops }: Sheet) {
    const n = 10 + this.kids.length * 3
    this.kids.push(n)
    this.obj(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(w)} ${f(h)}] /Contents ${n + 1} 0 R /Resources << /XObject << /I ${n + 2} 0 R >> /Font << /H 3 0 R /G 4 0 R >> >> >>`)
    this.obj(n + 1, '<< /Filter /FlateDecode >>', ops)
    this.obj(n + 2, `<< /Type /XObject /Subtype /Image ${img.dict} >>`, img.data)
  }
  end(): Uint8Array {
    this.obj(1, '<< /Type /Catalog /Pages 2 0 R >>')
    this.obj(2, `<< /Type /Pages /Count ${this.kids.length} /Kids [${this.kids.map((k) => `${k} 0 R`).join(' ')}] >>`)
    const at = this.size, n = this.offs.length
    this.raw(`xref\n0 ${n}\n0000000000 65535 f \n${Array.from({ length: n - 1 }, (_, i) => `${String(this.offs[i + 1]).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${n} /Root 1 0 R >>\nstartxref\n${at}\n%%EOF\n`)
    const out = new Uint8Array(this.size)
    let o = 0
    for (const p of this.parts) { out.set(p, o); o += p.length }
    return out
  }
}
