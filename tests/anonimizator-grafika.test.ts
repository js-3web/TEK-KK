// Logo, podpisy i pieczątki: czy program sam je zasłania, a rysunki i wykresy zostawia. Wszystkie dokumenty są wymyślone.
import { init } from '@embedpdf/pdfium'
import { Document, Header, ImageRun, Packer, Paragraph, TextRun } from 'docx'
import { readFileSync } from 'node:fs'
import PizZip from 'pizzip'
import pdfMake from 'pdfmake/build/pdfmake'
import vfs from 'pdfmake/build/vfs_fonts'
import { beforeAll, describe, expect, it } from 'vitest'
import { Batch, type Env } from '../src/lib/anon/batch'
import { Detector } from '../src/lib/anon/detect'
import { Nlp } from '../src/lib/anon/nlp'
import { Pdf, peek } from '../src/lib/anon/pdf-read'
import { PdfOut } from '../src/lib/anon/pdf-write'
import { Registry } from '../src/lib/anon/registry'

const ab = (u: Uint8Array) => u.buffer.slice(u.byteOffset, u.byteOffset + u.length) as ArrayBuffer
const file = (p: string) => ab(readFileSync(p))
let pdfium: ReturnType<typeof init> | undefined
const env: Env = {
  nlp: new Nlp(file('public/anonimizator/model/pl-md-3.8.0.bin')),
  pdfium: () => (pdfium ??= init({ wasmBinary: file('node_modules/@embedpdf/pdfium/dist/pdfium.wasm') } as Parameters<typeof init>[0]).then((m) => { m.PDFiumExt_Init(); return m })),
}
const batch = async (files: Record<string, ArrayBuffer>) => { const b = new Batch(env); await b.add(Object.entries(files).map(([rel, data]) => ({ rel, data }))); return b }
const pdf = async (def: object) => { pdfMake.vfs = vfs; return ab(await new Promise<Uint8Array>((ok, bad) => { const d = pdfMake.createPdf(def as never) as unknown as { getBuffer: (f?: (b: Uint8Array) => void) => Promise<Uint8Array> | void }; const p = d.getBuffer(ok); if (p) p.then(ok, bad) })) }
/** Odręczny zygzak o podanej szerokości. */
const squiggle = (x: number, y: number, w: number, color = '#1a2f8a') => ({ absolutePosition: { x, y }, canvas: [{ type: 'polyline', lineWidth: 1.2, lineColor: color, points: Array.from({ length: 24 }, (_, i) => ({ x: (i * w) / 24, y: 14 + (i % 2 ? 11 : -11) * Math.abs(Math.sin(i * 1.7)) })) }] })
const triangle = (x: number, y: number) => ({ absolutePosition: { x, y }, canvas: [{ type: 'polyline', closePath: true, color: '#d8500f', points: [{ x: 0, y: 34 }, { x: 20, y: 0 }, { x: 40, y: 34 }] }] })
const at = (x: number, y: number, text: string, more = {}) => ({ absolutePosition: { x, y }, text, fontSize: 10, ...more })

/** Robi z PDF „skan”: ta sama strona jako sam obraz. */
const flat = async (data: ArrayBuffer) => { const p = new Pdf(await env.pdfium(), data), g = p.render(0, 200), { w, h } = p.text(0), out = new PdfOut(); p.close(); await out.start(); await out.page(w, h, g.px, g.w, g.h, []); return ab(out.end()) }
describe('podpis na skanie', () => {
  it('zostaje rozpoznany, nawet gdy czytnik wziął go za niepewny wyraz', async () => {
    const data = await pdf({ content: [at(60, 300, 'Projektant: mgr inż. Anna Dudek'), squiggle(260, 292, 70, '#111')] })
    // udawany czytnik: pięć pewnych wyrazów i jeden niepewny, dwa razy wyższy, dokładnie w miejscu podpisu
    const word = (t: string, conf: number, x: number, y: number, w: number, h: number) => ({ conf, chars: [...t].map((c) => ({ t: c, b: [x, y, x + w, y + h].map((v) => (v * 300) / 72) as [number, number, number, number] })) })
    const eye = async () => [[...['Projektant:', 'mgr', 'inż.', 'Anna', 'Dudek'].map((t, i) => word(t, 95, 60 + i * 32, 300, 30, 11)), word('AWW', 20, 258.3, 290.1, 76, 28)]]
    const b = new Batch({ ...env, ocr: eye }); await b.add([{ rel: 'skan.pdf', data: await flat(data) }])
    expect(b.boxes('d1', 0).marks.some(({ box: q, on }) => on && q[0] < 280 && q[2] > 310)).toBe(true)
  })
})
describe('zasłanianie logo, podpisów i pieczątek w PDF', () => {
  let data: ArrayBuffer, b: Batch
  const marks = (page: number) => b.boxes('d1', page).marks
  const index = (page: number, x: number, y: number) => marks(page).findIndex(({ box: q }) => x >= q[0] && x <= q[2] && y >= q[1] && y <= q[3]), over = (page: number, x: number, y: number) => marks(page)[index(page, x, y)]
  beforeAll(async () => {
    const head = () => [triangle(50, 40), at(95, 52, 'KONSTRUKTOR', { bold: true })]
    const wide = { absolutePosition: { x: 80, y: 420 }, canvas: Array.from({ length: 12 }, (_, i) => ({ type: 'polyline', lineWidth: 1, lineColor: '#444', points: Array.from({ length: 30 }, (_, k) => ({ x: k * 14, y: 100 + 80 * Math.sin(k / 3 + i / 2) })) })) }
    data = await pdf({ content: [
      ...head(), at(50, 150, 'PROJEKT BUDOWLANY HALI MAGAZYNOWEJ', { fontSize: 18 }), at(60, 300, 'Projektant: mgr inż. Anna Dudek'), squiggle(260, 292, 70), at(60, 340, 'Podpis zamawiającego:'), squiggle(260, 332, 70, '#111'), { text: '', pageBreak: 'after' },
      ...head(), at(50, 150, 'Opis techniczny. Słupy żelbetowe oparto na stopach fundamentowych.'), wide, { text: '', pageBreak: 'after' },
      ...head(), at(50, 150, 'Zestawienie obciążeń przyjęto według normy.'),
    ] })
    b = await batch({ 'projekt.pdf': data })
  })
  it('logo z napisem i podpisy są zasłonięte od razu, wykres zostaje', () => {
    for (const p of [0, 1, 2]) { const m = over(p, 70, 60)!; expect(m).toMatchObject({ on: true, n: 3 }); expect(m.box[2]).toBeGreaterThan(155) } // napis obok znaku też pod zasłoną
    expect(over(0, 295, 306)).toMatchObject({ on: true })
    expect(over(0, 295, 346)).toMatchObject({ on: true })
    expect(over(1, 280, 520)?.on ?? false).toBe(false)
    expect(over(0, 150, 160)).toBeUndefined() // zwykły tekst
  })
  it('w gotowym pliku pod zasłoną jest czarno, a po odsłonięciu widać grafikę', async () => {
    const dark = async () => {
      const r = await b.export({ noImages: false, txt: false }), q = new Pdf(await env.pdfium(), r.files[0].data)
      try { const g = q.render(0, 72, true), part = (x: number, y: number, w: number, h: number) => { let n = 0; for (let v = y; v < y + h; v++) for (let u = x; u < x + w; u++) if (g.px[v * g.w + u] < 60) n++; return n / (w * h) }; return [part(55, 45, 30, 25), part(265, 294, 55, 22)] } finally { q.close() }
    }
    expect((await dark()).every((v) => v > 0.6)).toBe(true)
    b.setMark('d1', 0, index(0, 295, 306), false)
    const [logo, sign] = await dark()
    expect(logo).toBeGreaterThan(0.6); expect(sign).toBeLessThan(0.4)
  })
  it('jedno kliknięcie zmienia decyzję na wszystkich stronach, a główny wyłącznik we wszystkich plikach', () => {
    b.setMark('d1', 1, index(1, 70, 60), false, true)
    expect([0, 1, 2].map((p) => over(p, 70, 60)!.on)).toEqual([false, false, false])
    expect(b.setMarks(true).docs[0].marks[0]).toBeGreaterThanOrEqual(5)
    expect([0, 1, 2].map((p) => over(p, 70, 60)!.on)).toEqual([true, true, true])
    expect(b.setMarks(false).docs[0].marks[0]).toBe(0)
    b.setMarks(true)
  })
  it('przed startem zna liczbę stron', async () => {
    const q = new Pdf(await env.pdfium(), data)
    try { expect(peek(q)).toEqual({ pages: 3, scans: 0, big: 0 }) } finally { q.close() }
  })
  it('na rysunku zasłania tylko grafikę w tabliczce', async () => {
    const W = 1684, H = 1191, plan = { absolutePosition: { x: 60, y: 60 }, canvas: Array.from({ length: 900 }, (_, i) => ({ type: 'line', lineWidth: 0.5, x1: (i * 37) % 900, y1: (i * 53) % 900, x2: ((i * 37) % 900) + 20, y2: ((i * 53) % 900) + 14 })) }
    b = await batch({ 'rzut.pdf': await pdf({ pageSize: { width: W, height: H }, pageMargins: 0, content: [plan, triangle(1300, 860), at(1300, 910, 'INWESTOR: Budmar Sp. z o.o.'), at(1300, 940, 'PROJEKTOWAŁ: mgr inż. Jan Nowak'), squiggle(1520, 930, 70), at(1300, 970, 'SPRAWDZIŁ: mgr inż. Anna Dudek'), at(1300, 1000, 'SKALA 1:100'), at(1300, 1030, 'BRANŻA: konstrukcja')] }) })
    expect(over(0, 1320, 885)).toMatchObject({ on: true })
    expect(over(0, 1550, 944)).toMatchObject({ on: true })
    expect(marks(0).every(({ box }) => box[0] > 1100)).toBe(true)
    expect(b.state().docs[0].todo).toEqual([])
  })
})

describe('obrazy w Wordzie', () => {
  const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0)), img = (w: number, h: number, tail: number) => new ImageRun({ type: 'png', data: new Uint8Array([...png, tail]), transformation: { width: w, height: h } })
  it('znikają logo z nagłówka i mały podpis, a duży rysunek zostaje z uwagą', async () => {
    const data = await Packer.toArrayBuffer(new Document({ sections: [{ headers: { default: new Header({ children: [new Paragraph({ children: [img(600, 200, 1)] })] }) }, children: [new Paragraph({ children: [new TextRun('Podpis kierownika:'), img(120, 50, 2)] }), new Paragraph({ children: [img(560, 400, 3)] })] }] }))
    const b = await batch({ 'pismo.docx': data }), left = async () => { const r = await b.export({ noImages: false, txt: false }), z = new PizZip(r.files[0].data); return { n: Object.keys(z.files).filter((f) => /media\/./.test(f) && !f.endsWith('pusty.png')).length, r } }
    expect(b.state().docs[0].marks).toEqual([2, 0])
    const { n, r } = await left()
    expect(n).toBe(1)
    expect(r.state.docs[0].out!.issues.join()).toContain('obrazy większe niż logo albo podpis (1)')
    b.setMarks(false)
    expect((await left()).n).toBe(3)
  })
})

describe('tabele i tabliczki projektowe', () => {
  const cats = (t: string) => new Detector(null).detect(t).map((f) => `${f.cat}:${f.value}`)
  it('numery uprawnień i izby w różnych zapisach', () => {
    for (const x of ['12/WPOKK/2014', 'WP-OIA/OKK/UpB/12/2008', 'UAN-7342/17/92']) expect(cats(`mgr inż. arch. ${x}`).join()).toContain(x)
    expect(cats('C30/37, XC4/XF1, 12/15, rys. K-01/02')).toEqual([])
  })
  it('nazwa pracowni bez „Sp. z o.o.”', () => {
    expect(cats('Pracownia Projektowa KONSTRUKTOR\ntel.').join()).toContain('KONSTRUKTOR')
    expect(cats('Projekt budowlany konstrukcji hali').join()).toBe('')
  })
  it('nazwisko w tabeli zespołu projektowego', () => {
    expect(cats('Projektant\nmgr inż. Oleh Shevchenko\n12/WPOKK/2014').join()).toContain('Shevchenko')
  })
})

it('spis wartości po trzech pierwszych znakach znajduje to samo co przeglądanie wszystkich', () => {
  const r = new Registry(), words = ['Jan Kowalski', 'Ja', 'A-B', 'S.A.', 'Kowal-Nowak', 'K 12', '601 234 567', '+48 601', 'Kowalskiego', 'ab', 'Łódź', 'os. Leśne']
  for (const w of words) r.add({ value: w, cat: 'INNE', src: 'reczne', conf: 3 }, undefined, true)
  const text = 'Jan Kowalski i Ja, A-B oraz S.A. Kowal-Nowak; K 12, 601 234 567 i +48 601. Kowalskiego ab ŁÓDŹ os. Leśne Janek Kowal ab-b K12 Abc'
  const slow = [...r.entries.values()].filter((e) => { const p = e.pat.toLowerCase(), t = text.toLowerCase(); for (let i = t.indexOf(p); i >= 0; i = t.indexOf(p, i + 1)) if (!/[\p{L}\p{N}]/u.test(p[0] + '') || !/[\p{L}\p{N}]/u.test(t[i - 1] ?? '')) return !e.exact || text.includes(e.pat); return false }).map((e) => e.value)
  expect(new Set(r.spans(text).map(([, , e]) => e.value))).toEqual(new Set(slow))
  expect(r.spans(text).map(([a, z]) => text.slice(a, z))).toEqual(['Jan Kowalski', 'Ja', 'A-B', 'S.A.', 'Kowal-Nowak', 'K 12', '601 234 567', '+48 601', 'Kowalskiego', 'ab', 'ŁÓDŹ', 'os. Leśne', 'ab'])
})
