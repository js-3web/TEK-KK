// Praca na kilku wątkach naraz: wynik ma być taki sam jak na jednym, niezależnie od tego, który plik skończy pierwszy i czy któryś wątek padnie.
import { init } from '@embedpdf/pdfium'
import { readFileSync } from 'node:fs'
import pdfMake from 'pdfmake/build/pdfmake'
import vfs from 'pdfmake/build/vfs_fonts'
import { beforeAll, describe, expect, it } from 'vitest'
import { Batch, type Env } from '../src/lib/anon/batch'
import { Team, type FromHand, type ToHand } from '../src/lib/anon/crew'
import { Desk, doJob } from '../src/lib/anon/desk'
import { Detector } from '../src/lib/anon/detect'
import { Nlp } from '../src/lib/anon/nlp'
import { Pdf, type Ocr, type PageText } from '../src/lib/anon/pdf-read'
import { Registry } from '../src/lib/anon/registry'

const ab = (u: Uint8Array) => u.buffer.slice(u.byteOffset, u.byteOffset + u.length) as ArrayBuffer
const file = (p: string) => ab(readFileSync(p))
const nlp = new Nlp(file('public/anonimizator/model/pl-md-3.8.0.bin'))
let pdfium: ReturnType<typeof init> | undefined
const engine = () => (pdfium ??= init({ wasmBinary: file('node_modules/@embedpdf/pdfium/dist/pdfium.wasm') } as Parameters<typeof init>[0]).then((m) => { m.PDFiumExt_Init(); return m }))
const env: Env = { nlp, pdfium: engine }
const pdf = async (pages: string[]) => { pdfMake.vfs = vfs; return ab(await new Promise<Uint8Array>((ok, bad) => { const d = pdfMake.createPdf({ content: pages.map((text, i) => ({ text, ...(i ? { pageBreak: 'before' } : {}) })) } as never) as unknown as { getBuffer: (f?: (b: Uint8Array) => void) => Promise<Uint8Array> | void }; const p = d.getBuffer(ok); if (p) p.then(ok, bad) })) }

/** Udaje wątek przeglądarki: te same wiadomości, ale z losowym opóźnieniem. crash: na którym zadaniu z kolei wątek pada. */
let made = 0, given = 0, crash = -1, ended = 0
class Hand {
  onmessage: ((e: { data: FromHand }) => void) | null = null; onerror: ((e: { preventDefault: () => void }) => void) | null = null
  private desk = new Desk({ pdfium: engine, det: new Detector(nlp) }); private n = ++made; private dead = false
  postMessage(x: ToHand) {
    if (!('job' in x)) return
    const no = ++given
    setTimeout(async () => {
      if (no === crash) return this.onerror?.({ preventDefault: () => {} })
      let m: FromHand
      try { m = { done: await doJob(this.desk, x.job, x.key, x.data, x.a, x.once) } } catch (e) { m = { fail: (e as Error).message } }
      if (!this.dead) this.onmessage?.({ data: m })
    }, (this.n * 7 + no * 13) % 29)
  }
  terminate() { this.dead = true; this.desk.clear(); ended++ }
}
const team = () => new Team(3, () => new Hand() as unknown as Worker, {})

const people = ['Jan Kowalski', 'Anna Dudek', 'Piotr Zieliński', 'Maria Wójcik', 'Tomasz Lewandowski']
let files: { rel: string; data: ArrayBuffer }[], one: Batch
const run = async (crew?: Team) => { const b = new Batch({ ...env, crew }); await b.add(files.map((f) => ({ ...f, data: f.data.slice(0) }))); return b }
const values = (b: Batch) => b.state().entries.map((e) => [e.token, e.value, e.count, e.on])
beforeAll(async () => {
  files = await Promise.all(people.map(async (p, i) => ({ rel: `${i + 1}.pdf`, data: await pdf(Array.from({ length: 1 + ((i * 3) % 7) }, (_, k) => `Strona ${k + 1}. Kierownik budowy: ${p}. Projektant: mgr inż. ${people[(i + k) % 5]}, firma Budex${i} Sp. z o.o.`)) })))
  one = await run()
})

describe('praca na kilku wątkach', () => {
  it('daje te same znaczniki i te same kopie co praca na jednym', async () => {
    const b = await run(team())
    expect(values(b)).toEqual(values(one)); expect(values(b).length).toBeGreaterThan(8)
    const [x, y] = [await one.export({ noImages: false, txt: true }), await b.export({ noImages: false, txt: true })]
    expect(y.files.map((f) => f.name)).toEqual(x.files.map((f) => f.name)); expect(y.key).toBe(x.key)
    for (const [i, f] of y.files.entries()) if (f.name.endsWith('.txt')) expect(new TextDecoder().decode(f.data)).toBe(new TextDecoder().decode(x.files[i].data))
    for (const p of people) expect(y.files.filter((f) => f.name.endsWith('.txt')).map((f) => new TextDecoder().decode(f.data)).join('')).not.toContain(p.split(' ')[1])
  })
  it('gdy wątek padnie, zadanie przejmuje nowy i nic nie ginie', async () => {
    given = 0; crash = 4
    try { expect(values(await run(team()))).toEqual(values(one)) } finally { crash = -1 }
  })
  it('po skończonej pracy wątki są zamknięte', () => { expect(ended).toBeGreaterThanOrEqual(made - 1); expect(made).toBeLessThanOrEqual(10) })
  it('uszkodzony plik nie zatrzymuje pozostałych', async () => {
    const b = new Batch({ ...env, crew: team() })
    const s = await b.add([files[0], { rel: 'zły.pdf', data: new ArrayBuffer(300) }, files[1]].map((f) => ({ ...f, data: f.data.slice(0) })))
    expect(s.docs.filter((d) => !d.error).map((d) => d.rel)).toEqual(['1.pdf', '2.pdf'])
  })
})

describe('druga kontrola skanu', () => {
  it('nie czyta drugi raz wierszy przeczytanych na pewno, a niepewne czyta', async () => {
    const data = await pdf(['PIERWSZY WIERSZ\n\n\n\nDRUGI WIERSZ']), p = new Pdf(await engine(), data), { w, h } = p.text(0)
    const dark: number[] = []
    const eye: Ocr = async (px, iw, ih) => { dark.push(...[[0, 0.075], [0.075, 0.2]].map(([a, b]) => { let n = 0; for (let i = Math.floor(ih * a) * iw; i < Math.floor(ih * b) * iw; i++) if (px[i] < 128) n++; return n })); return [] }
    const desk = new Desk({ pdfium: engine, det: new Detector(null), ocr: eye }), sure: PageText['sure'] = [[0, 0, w, h * 0.075]]
    await desk.again(p, 0, { w, h }, [], 1); await desk.again(p, 0, { w, h, sure }, [], 1); await desk.again(p, 0, { w, h, sure }, [[0, 0, w, 20]], 1); p.close()
    expect(dark[0]).toBeGreaterThan(500); expect(dark[1]).toBeGreaterThan(500) // wszystko
    expect(dark[2]).toBe(0); expect(dark[3]).toBe(dark[1]) // pewny wiersz wybielony
    expect(dark[4]).toBeGreaterThan(5000) // zasłona ma pierwszeństwo przed wybieleniem
  })
})

describe('dane na styku wierszy i wyrazów', () => {
  const det = new Detector(nlp), found = (t: string) => det.detect(t).map((f) => `${f.cat} ${f.value}`)
  it('osoba z końca wiersza lub strony nie wchodzi do nazwy firmy', () => {
    for (const gap of ['\n', '\n\n']) { const f = found(`Osoba do kontaktu Zbigniew Dąbrowicki${gap}Geoex S.A. wykona roboty.`); expect(f).toContain('OSOBA Zbigniew Dąbrowicki'); expect(f).toContain('FIRMA Geoex S.A') }
    expect(found('Zbrojenie ze stali B500SP.\nWykonawca Proex Sp. z o.o. wykona roboty.')).toContain('FIRMA Proex Sp. z o.o')
  })
  it('telefon nie zabiera początku następnego wiersza, bo wtedy rejestr by go nie znalazł i zostałby widoczny', () => {
    expect(found('Geoex S.A., tel. 519 188 544\n1. Opis techniczny')).toContain('TELEFON 519 188 544')
    expect(found('fax 22 621 45 12\n3 stropy żelbetowe')).toContain('TELEFON 22 621 45 12')
    expect(found('tel. 519 188\n544\nUwaga')).toContain('TELEFON 519 188\n544')
  })
  it('numer sklejony ze słowem też znika', () => {
    const f = found('Kontakt NIP5261040828 oraz tel519188544 i PESEL44051401359, bez zmian.')
    for (const x of ['NIP NIP5261040828', 'TELEFON tel519188544', 'PESEL PESEL44051401359']) expect(f).toContain(x)
  })
  it('podwójne nazwisko znika całe, także gdy znana jest tylko połowa', () => {
    expect(found('reprezentowaną przez Prezesa Zarządu Halinę Wiśniewską-Kot, zwaną dalej').join()).toContain('Halinę Wiśniewską-Kot')
    const r = new Registry(); r.add({ value: 'Wiśniewska', cat: 'OSOBA', src: 'model', conf: 3 })
    for (const x of ['Wiśniewska-Kot', 'Kot-Wiśniewska', 'Wiśniewska']) expect(r.replace(`Uwagi: ${x}, hala A-B.`).text).toBe('Uwagi: [OSOBA_1], hala A-B.')
  })
  it('nazwa złamana na dwa wiersze zostaje cała', () => {
    expect(found('Umowę zawarto z Magnolia Park\nEurope Sp. z o.o. w dniu 3 marca.').join()).toMatch(/Magnolia Park\s+Europe Sp\. z o\.o/)
    expect(found('Umowę zawarto z Jan Kowalski\nSp. z o.o. w dniu 3 marca.').join()).toMatch(/Kowalski\s+Sp\. z o\.o/)
  })
})
