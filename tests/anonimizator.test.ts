// Sprawdza anonimizator na wymyślonych dokumentach: co musi zniknąć, co musi zostać i czy gotowy plik naprawdę jest czysty.
import { Document, Header, Packer, Paragraph, TextRun } from 'docx'
import { init } from '@embedpdf/pdfium'
import { readFileSync } from 'node:fs'
import PizZip from 'pizzip'
import pdfMake from 'pdfmake/build/pdfmake'
import vfs from 'pdfmake/build/vfs_fonts'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { Batch, type Env } from '../src/lib/anon/batch'
import { EVIDENCE_OFF, presetCats } from '../src/lib/anon/presets'
import { Detector, dowodOk, nipOk, peselOk, regonOk, scanMissed } from '../src/lib/anon/detect'
import { fromDrop, saveTo, type Dir } from '../src/lib/anon/folder'
import { Nlp } from '../src/lib/anon/nlp'
import { makeOcr } from '../src/lib/anon/ocr'
import { addOcr, Pdf, tiles } from '../src/lib/anon/pdf-read'
import { PdfOut } from '../src/lib/anon/pdf-write'
import { fold } from '../src/lib/anon/registry'
import { OCR, PDFIUM } from '../src/lib/anon/versions'
import { docxText } from '../src/lib/anon/word'

vi.mock('../src/lib/files', () => ({ saveBlob: () => {} })) // ta część potrzebuje prawdziwej przeglądarki

const ab = (u: Uint8Array) => u.buffer.slice(u.byteOffset, u.byteOffset + u.length) as ArrayBuffer
const file = (p: string) => ab(readFileSync(p))
const utf = (s: string) => ab(new TextEncoder().encode(s))
const text = (d: Uint8Array) => new TextDecoder().decode(d)
const nlp = new Nlp(file('public/anonimizator/model/pl-md-3.8.0.bin'))
let pdfium: ReturnType<typeof init> | undefined
const env: Env = {
  nlp, ocrJobs: 1, ocr: makeOcr({ langPath: 'node_modules/@tesseract.js-data/pol/4.0.0_best_int' }, 1),
  pdfium: () => (pdfium ??= init({ wasmBinary: file('node_modules/@embedpdf/pdfium/dist/pdfium.wasm') } as Parameters<typeof init>[0]).then((m) => { m.PDFiumExt_Init(); return m })),
}
const batch = async (files: Record<string, ArrayBuffer>, more: Partial<Env> = {}) => { const b = new Batch({ ...env, ...more }); await b.add(Object.entries(files).map(([rel, data]) => ({ rel, data }))); return b }
const hide = async (t: string, more?: Partial<Env>) => { const b = await batch({ 'a.txt': utf(t) }, more); return { b, out: b.reg.replace(t).text } }

const UMOWA = `UMOWA NR 12/BUD/2026
zawarta w Bydgoszczy dnia 3 marca 2026 r. pomiędzy:
Janem Kowalskim, PESEL 44051401359, zam. w Osielsku, ul. Jana Pawła II 15/3, 86-031 Osielsko,
a firmą Budex Sp. z o.o. z siedzibą w Toruniu, NIP 526-104-08-28, REGON 012345678,
reprezentowaną przez Annę Nowak-Wiśniewską.
Wynagrodzenie wynosi 120 000,00 zł brutto. Konto: 61 1090 1014 0000 0712 1981 2874.
Kontakt: tel. 601 234 567, e-mail jan.kowalski@budex.pl.
Projektant: mgr inż. Piotr Zieliński, upr. nr KUP/0123/POOK/05.
Pan Kowalski oświadcza, że posiada prawo do dysponowania nieruchomością.`
const SECRET = /kowalsk|44051401359|osielsk|budex|526-?104|012345678|wiśniewsk|120 000|1090 1014|601 234|zieliń|KUP\/0123|12\/BUD/i

describe('wykrywanie', () => {
  it('sumy kontrolne', () => {
    expect([peselOk('44051401359'), peselOk('44051401358'), nipOk('526-104-08-28'), nipOk('5261040827'), regonOk('012345675'), regonOk('012345678'), dowodOk('ABS123456'), dowodOk('ABS123457')]).toEqual([true, false, true, false, true, false, true, false])
  })
  it('ukrywa dane, a zostawia słownictwo budowlane i urzędy', async () => {
    const { out } = await hide(`OPIS TECHNICZNY
do Projektu Budowlanego konstrukcji hali magazynowej
Inwestor: Magnolia Park Europe Sp. z o.o., ul. Lipowa 59, 00-120 Warszawa
Dokumentacja Geotechniczna opracowana przez Geoprojekt Kraków.
Mróz nie wpływa na posadowienie. W zimie mróz bywa silny.
Pod warstwą Nasypu Niekontrolowanego zalegają Piaski Średnie i Gliny Pylaste.
Kamień łamany i Gruz występują lokalnie. Skarpy zabezpieczyć.
Dach: dźwigary strunobetonowe, pokrycie Blachą Trapezową T-55.
Ściany z Płyt Warstwowych, kolor RAL 9006.
Kierownik budowy
Projekt Budowlany Konstrukcji
Zespół Projektowy
Sprawdzający: mgr inż. Tomasz Lewandowski
Projektant: mgr inż. Katarzyna Wójcik, tel. 601 234 567
Wydział Architektury i Budownictwa
Starostwo Powiatowe w Bydgoszczy
Z poważaniem
Adam Kamiński
`)
    for (const x of ['Tomasz Lewandowski', 'Katarzyna Wójcik', 'Adam Kamiński', '601 234 567', 'Lipowa 59', '00-120', 'Magnolia Park', 'Bydgoszczy']) expect(out).not.toContain(x)
    for (const x of ['mróz bywa', 'Blachą Trapezową', 'Płyt Warstwowych', 'Zespół Projektowy', 'Projekt Budowlany Konstrukcji', 'Piaski Średnie', 'Gliny Pylaste', 'Kamień łamany', 'Starostwo Powiatowe w', 'Wydział Architektury']) expect(out).toContain(x)
  })
  it('numer uprawnień rozpoznaje w nowym i starym zapisie', () => {
    const d = new Detector(null), cats = (t: string) => d.detect(t).map((f) => `${f.cat}:${f.value}`)
    expect(cats('upr. nr KUP/0123/POOK/05')).toEqual(['UPRAWNIENIA:KUP/0123/POOK/05'])
    expect(cats('nr izby KUP/BO/0123/06')).toEqual(['UPRAWNIENIA:KUP/BO/0123/06'])
    expect(cats('uprawnienia budowlane w specjalności konstrukcyjno-budowlanej bez ograniczeń nr 123/98')).toEqual(['UPRAWNIENIA:123/98'])
    expect(cats('upr. bud. GP-I-7342/123/94')).toEqual(['UPRAWNIENIA:GP-I-7342/123/94'])
    expect(cats('uprawnienia do kierowania 3/4 robót')).toEqual([])
  })
  it('nazwisko podobne do słowa z budowy też ukrywa, a samego słowa nie', async () => {
    const { out } = await hide('Pan Kamiński i Pani Glińska byli na budowie. Pan Belka też.\nPan Inspektor odebrał zbrojenie.\nKamień i Glina\nGliny Pylaste')
    expect(out).not.toMatch(/Kamińsk|Glińsk|Belka/)
    for (const x of ['Pan Inspektor', 'Kamień', 'Gliny Pylaste']) expect(out).toContain(x)
  })
  it('druga linia obrony znajduje dane, których nikt nie oznaczył', () => {
    expect(scanMissed('zostało 526-104-08-28 oraz a@b.pl i +48 601 234 567').map((x) => x.cat).sort()).toEqual(['EMAIL', 'NIP', 'TELEFON'])
  })
})

describe('znaczniki i decyzje', () => {
  it('ta sama osoba w każdej odmianie ma jeden znacznik, a zwykłe słowo zostaje', async () => {
    const { b, out } = await hide('Projektant: Jan Mróz. Pismo przekazano Janowi Mrozowi. Pan Mróz potwierdził, że mróz ustąpił.')
    expect(out).toContain('że mróz ustąpił')
    expect(out).not.toMatch(/Mróz|Mroz/)
    expect(new Set([...b.reg.entries.values()].filter((e) => /^m/.test(e.key.split(' ').at(-1)!)).map((e) => b.reg.token(e))).size).toBeLessThanOrEqual(2)
    const k = await hide('Inwestor: Jan Kowalski. Kowalskiemu przekazano klucze. Rozmowa z Janem Kowalskim.')
    expect(k.out).toBe('Inwestor: [OSOBA_1]. [OSOBA_1] przekazano klucze. Rozmowa z [OSOBA_1].')
  })
  it('znajduje nazwisko przeniesione do nowego wiersza i sklejone z następnym słowem', async () => {
    expect(fold('Kowal-\nski').t).toBe('Kowalski')
    const { out } = await hide('Inwestor: Jan Kowalski.\nOdbiór potwierdził Kowal-\nski bez uwag.\nTekst od Kowalskiegonapisz dalej.')
    expect(out).not.toMatch(/Kowal/)
  })
  it('sama nazwa firmy, bez „Sp. z o.o.”, też znika, także w odmianie', async () => {
    const { b, out } = await hide('Umowa z Budex Sp. z o.o. oraz Magnolia Park Europe Sp. z o.o.\nKary dla Budexu. BUDEX odpowiada. Uwagi zgłosi Magnolia Park Europe w terminie.')
    expect(out).not.toMatch(/budex|magnolia/i)
    expect(b.reg.token(b.reg.entries.get('budexu')!)).toBe(b.reg.token(b.reg.entries.get('budex sp. z o.o')!))
  })
  it('odsłonięcie osoby odsłania też samo nazwisko', async () => {
    const t = 'Inwestor: Jan Kowalski. Pan Kowalski podpisał.', { b } = await hide(t)
    b.setUser(['jan kowalski'], false)
    expect(b.reg.replace(t).text).toBe(t)
  })
  it('słowniki użytkownika mają pierwszeństwo', async () => {
    const { out } = await hide('Umowa z firmą Budex Sp. z o.o. dotyczy zadania Srebrny Jeleń.', { lists: { never: ['Budex'], always: ['Srebrny Jeleń'] } })
    expect(out).toContain('Budex')
    expect(out).not.toContain('Jeleń')
  })
  it('profil do ewidencji zostawia firmę, NIP i kwoty, ale ukrywa ludzi i uprawnienia', async () => {
    const { b } = await hide(UMOWA)
    b.setCats(presetCats('ewidencja'))
    const out = b.reg.replace(UMOWA).text
    for (const x of ['12/BUD/2026', 'Budex Sp. z o.o', '526-104-08-28', '120 000,00 zł', '3 marca 2026']) expect(out).toContain(x)
    for (const x of ['Kowalsk', '44051401359', '1090', 'Zieliński', 'KUP/0123', '601 234']) expect(out).not.toContain(x)
    expect(EVIDENCE_OFF).not.toContain('UPRAWNIENIA')
  })
})

describe('całe pliki', () => {
  const files: Record<string, ArrayBuffer> = {}
  let b: Batch, r: Awaited<ReturnType<Batch['export']>>
  let kow = '' // znacznik Jana Kowalskiego
  const got = (n: string) => r.files.find((f) => f.name === n)!.data
  beforeAll(async () => {
    const line = (t: string) => new Paragraph({ children: [...t.matchAll(/.{1,7}/g)].map((m, i) => new TextRun({ text: m[0], bold: i % 2 === 0 })) }) // tekst pocięty na kawałki jak w prawdziwym Wordzie
    files['Umowa Kowalski.docx'] = await Packer.toArrayBuffer(new Document({ creator: 'Jan Kowalski', title: 'Umowa Budex', sections: [{ headers: { default: new Header({ children: [line('Budex Sp. z o.o., tel. 601 234 567')] }) }, children: UMOWA.split('\n').map(line) }] }))
    pdfMake.vfs = vfs
    const pdf = await new Promise<Uint8Array>((ok, bad) => { const d = pdfMake.createPdf({ info: { author: 'Jan Kowalski' }, content: UMOWA.split('\n').map((t) => ({ text: t, fontSize: 11 })) } as never) as unknown as { getBuffer: (f?: (b: Uint8Array) => void) => Promise<Uint8Array> | undefined }; try { const p = d.getBuffer(ok); p?.then(ok, bad) } catch (e) { bad(e) } })
    files['12-BUD-2026.pdf'] = ab(pdf)
    // skan: ta sama strona jako sam obraz, bez tekstu
    const src = new Pdf(await env.pdfium(), files['12-BUD-2026.pdf']), t = src.text(0), g = src.render(0, 200), o = new PdfOut()
    await o.start(); await o.page(t.w, t.h, g.px, g.w, g.h, []); src.close()
    files['skan.pdf'] = ab(o.end())
    files['mail.eml'] = utf(['From: Jan Kowalski <jan.kowalski@budex.pl>', 'To: biuro@example.com', 'Subject: Umowa Kowalski', 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary=G', '', '--G', 'Content-Type: text/plain; charset=utf-8', '', 'Prosze o kontakt. Jan Kowalski, tel. 601 234 567', '--G', 'Content-Type: text/plain; name="notatka Kowalski.txt"', 'Content-Disposition: attachment; filename="notatka Kowalski.txt"', '', 'Dzwonil Jan Kowalski z Budex Sp. z o.o.', '--G--', ''].join('\r\n'))
    files['rysunek.dwg'] = utf('AC1027')
    files['zepsuty.pdf'] = utf('to nie jest pdf')
    b = await batch(files); r = await b.export({ noImages: false, txt: true })
    kow = b.reg.token(b.reg.entries.get('jan kowalski')!)
  }, 90_000)

  it('nic, co miało zniknąć, nie zostało w żadnym pliku, nazwie ani raporcie', async () => {
    const m = await env.pdfium()
    for (const f of r.files) {
      expect(f.name).not.toMatch(SECRET)
      let t = ''
      if (f.name.endsWith('.pdf')) { const p = new Pdf(m, ab(f.data)); t = Array.from({ length: p.pages }, (_, i) => p.text(i).text).join('\n') + p.meta().join(); p.close() }
      else if (f.name.endsWith('.docx')) t = docxText(f.data) + Object.values(new PizZip(f.data).files).filter((x) => /xml|rels/.test(x.name)).map((x) => x.asText().replace(/<[^>]+>/g, '')).join('')
      else t = text(f.data)
      expect(t.replace(/\s+/g, ' '), f.name).not.toMatch(SECRET)
      expect(t, f.name).toMatch(/\[[A-Z_]+_\d+\]/)
    }
    expect(r.report).not.toMatch(SECRET)
  })
  it('nazwy, liczba plików i powody braku kopii się zgadzają', () => {
    expect(r.files.map((f) => f.name)).toEqual(expect.arrayContaining([`Umowa ${kow}.docx`, '[NR_DOKUMENTU_1].pdf', 'skan.pdf', 'mail.txt', `mail__zal_notatka ${kow}.txt`]))
    expect(r.state.docs.find((d) => d.rel === 'zepsuty.pdf')!.out!.status).toBe('BŁĄD')
    expect(r.state.skipped.map((s) => s.rel)).toEqual(['rysunek.dwg'])
  })
  it('klucz pozwala odtworzyć dane, a w paczce go nie ma', () => {
    expect(r.key).toContain(`"${kow}";"Osoba";"Jan Kowalski"`)
    expect(r.files.some((f) => /klucz/i.test(f.name) || text(f.data).includes('Jan Kowalski'))).toBe(false)
  })
  it('strona PDF jest obrazem z czarnymi polami, a jej tekst da się zaznaczyć', async () => {
    const p = new Pdf(await env.pdfium(), ab(got('[NR_DOKUMENTU_1].pdf'))), t = p.text(0).text, g = p.render(0, 100)
    p.close()
    expect(t).toContain('PESEL [PESEL_1]')
    expect(t).toContain('prawo do dysponowania')
    let black = 0
    for (let i = 0; i < g.px.length; i += 4) if (g.px[i] < 20) black++
    expect(black / (g.w * g.h)).toBeGreaterThan(0.01)
  })
  it('zasłonięty prostokąt usuwa też tekst pod spodem', async () => {
    const x = await batch({ 'a.pdf': files['12-BUD-2026.pdf'] })
    const { w, h } = { w: 595, h: 842 }
    x.addMask('d1', 0, [0, 0, w, h])
    const out = await x.export({ noImages: false, txt: true })
    expect(text(out.files.find((f) => f.name.endsWith('.txt'))!.data)).not.toContain('dysponowania')
  })
})

describe('czytnik skanów, który utknął', () => {
  // cztery strony: na każdej 1 inna wysokość obrazu, po której atrapa czytnika poznaje stronę
  const scan = async (n: number) => { const o = new PdfOut(); await o.start(); for (let i = 0; i < n; i++) { const w = 300, h = 400 + i, px = new Uint8Array(w * h * 4).fill(255); px.fill(0, 0, 4000); await o.page(w, h, px, w, h, []) } return ab(o.end()) }
  const word = (t: string, y: number) => [{ conf: 95, chars: [...t].map((c, i) => ({ t: c, b: [100 + i * 20, y, 118 + i * 20, y + 30] as [number, number, number, number] })) }]
  const page = (h: number) => Math.round((h * 72) / 300) - 400 // przy 300 dpi
  const never = (signal?: AbortSignal) => new Promise<never>((_, bad) => signal?.addEventListener('abort', () => bad(new Error('Przerwano'))))
  it('trudna strona jest zasłonięta w całości, a reszta pliku i następne pliki idą dalej', async () => {
    let tries = 0
    const b = await batch({ 'skan.pdf': await scan(4), 'b.txt': utf('Kierownik budowy: Jan Kowalski') }, { ocrJobs: 2, ocr: async (_, __, h) => { if (page(h) === 2) { tries++; throw new Error('Czytnik skanów nie odpowiada') } return [word('Kowalski', 200), word('Beton', 400)] } })
    const [d, t] = b.state().docs
    expect([d.error, t.error, tries]).toEqual(['', '', 2])
    expect(d.warnings.join()).toMatch(/Nie przeczytano stron: 3\./)
    expect([0, 1, 2, 3].map((i) => b.boxes('d1', i).masks.length)).toEqual([0, 0, 1, 0])
    const r = await b.export({ noImages: false, txt: true })
    // atrapa zawsze „widzi” to samo, nawet po zaczernieniu: strony są zasłonięte w całości i wskazane do obejrzenia, ale plik jest
    expect(r.state.docs[0].out).toMatchObject({ status: 'SPRAWDŹ', name: 'skan.pdf' })
    expect(r.state.docs[0].todo.map((x) => x.page)).toEqual([0, 1, 2, 3])
    expect(r.files.filter((f) => f.name.startsWith('skan')).map((f) => text(f.data)).join()).not.toMatch(/Kowalski/)
    expect(r.state.docs[1].out!.name).toBe('b.txt')
  })
  it('kontrola po zaczernieniu, która utknęła, zasłania stronę zamiast zatrzymać zapis', async () => {
    const seen = new Set<number>()
    const b = await batch({ 'skan.pdf': await scan(2) }, { ocr: async (_, __, h) => { if (seen.has(h)) throw new Error('Czytnik skanów nie odpowiada'); seen.add(h); return [word('Kowalski', 200), word('Beton', 400)] } })
    const r = await b.export({ noImages: false, txt: true }), o = r.state.docs[0].out!
    expect(o.name).toBe('skan.pdf'); expect(r.state.docs[0].todo.map((x) => x.why).join()).toMatch(/nie udało się jej sprawdzić po zasłonięciu/)
    expect(r.files.map((f) => text(f.data)).join()).not.toMatch(/Kowalski|Beton/)
  })
  it('„nie czekaj” zostawia przeczytane strony, „zakończ” zostawia gotowe pliki', async () => {
    const pdf = await scan(3), ocr: Env['ocr'] = (_, __, h, ___, signal) => (page(h) === 1 ? never(signal) : Promise.resolve([word('Beton', 200)]))
    const b = new Batch({ ...env, ocr, ocrJobs: 3 }), p = b.add([{ rel: 'a.pdf', data: pdf }, { rel: 'b.txt', data: utf('Beton C30/37') }])
    setTimeout(() => b.interrupt(false), 300)
    let s = await p
    expect(s.docs.map((d) => [d.rel, d.error, d.masks])).toEqual([['a.pdf', '', 1], ['b.txt', '', 0]])
    const c = new Batch({ ...env, ocr, ocrJobs: 1 }), q = c.add([{ rel: 'b.txt', data: utf('Beton C30/37') }, { rel: 'a.pdf', data: pdf }, { rel: 'c.txt', data: utf('Stal') }])
    setTimeout(() => c.interrupt(true), 300)
    s = await q
    expect(s.docs.map((d) => [d.rel, d.masks])).toEqual([['b.txt', 0], ['a.pdf', 2]]) // strona, na której stanął, i następna
    expect(s.skipped.map((x) => x.rel)).toEqual(['c.txt'])
  })
  it('prawdziwy czytnik: po przekroczeniu czasu zgłasza błąd, a następna strona się czyta', async () => {
    let ms = 1
    const ocr = makeOcr({ langPath: 'node_modules/@tesseract.js-data/pol/4.0.0_best_int' }, 1, () => ms), px = new Uint8Array(1200 * 1200).fill(255)
    await expect(ocr(px, 1200, 1200, 'strona')).rejects.toThrow(/nie odpowiada/)
    ms = 60000
    await expect(ocr(px, 1200, 1200, 'strona')).resolves.toEqual([])
  })
})

describe('PDF: zasłony na wielu stronach i arkusze większe niż A4', () => {
  const blank = async (sizes: [number, number][]) => { const o = new PdfOut(); await o.start(); for (const [w, h] of sizes) await o.page(w, h, new Uint8Array(40 * 40 * 4).fill(255), 40, 40, []); return ab(o.end()) }
  it('zasłonę da się powtórzyć na stronach tego samego rozmiaru i zdjąć jednym ruchem', async () => {
    const b = await batch({ 'a.pdf': await blank([[595, 842], [595, 842], [842, 595], [595, 842]]) }), m = () => [0, 1, 2, 3].map((i) => b.boxes('d1', i).masks.length)
    expect(b.state().docs[0].todo).toHaveLength(4) // strony bez tekstu są wskazane do obejrzenia
    b.addMask('d1', 1, [20, 20, 120, 60]); b.repeatMask('d1', 1, 0); b.repeatMask('d1', 1, 0)
    expect(m()).toEqual([1, 1, 0, 1]); expect(b.boxes('d1', 3).masks[0].n).toBe(3)
    b.dropMask('d1', 3, 0); expect(m()).toEqual([1, 1, 0, 0])
    b.dropMask('d1', 0, 0, true); expect(m()).toEqual([0, 0, 0, 0])
  })
  it('kawałki dużego arkusza pokrywają go w całości, a A4 jest jednym kawałkiem', () => {
    expect(tiles(595, 842)).toHaveLength(1)
    for (const [w, h] of [[2384, 1684], [1684, 2384], [3370, 2384], [1191, 842], [842, 1191], [6000, 842]]) {
      const t = tiles(w, h).filter((x) => !x.turn)
      for (let x = 1; x < w; x += 37) for (let y = 1; y < h; y += 37) if (!t.some(({ box: b }) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3])) throw new Error(`dziura ${w}x${h} w ${x},${y}`)
      expect(Math.max(...t.map(({ box: b, dpi }) => ((b[2] - b[0]) * (b[3] - b[1]) * dpi * dpi) / 72 / 72))).toBeLessThan(60e6)
    }
  })
  it('napis pionowy trafia na swoje miejsce na stronie', async () => {
    // atrapa czyta tylko kawałki obrócone: jeden wyraz w lewym górnym rogu obróconego obrazu, czyli przy lewej krawędzi, na dole arkusza
    const p = await addOcr({ w: 1191, h: 842, text: '', boxes: new Float32Array(0), bad: 0 }, (box, dpi) => { const k = dpi / 72, w = Math.round((box[2] - box[0]) * k), h = Math.round((box[3] - box[1]) * k); return { px: new Uint8Array(w * h), w, h, k, x: box[0], y: box[1] } },
      async (_, w, h, mode) => (mode === 'rozrzucone' && w > h * 5 ? [[{ conf: 90, chars: [...'Nowak'].map((t) => ({ t, b: [100, 50, 400, 100] as [number, number, number, number] })) }]] : []))
    expect(p.text.trim()).toBe('Nowak')
    const b = [...p.boxes.slice(0, 4)], k = 250 / 72
    expect(b.map(Math.round)).toEqual([50 / k, 842 - 400 / k, 100 / k, 842 - 100 / k].map(Math.round))
  })
})

describe('nazwy plików', () => {
  it('numer z kreską, plusem albo nawiasem nie zatrzymuje zapisu i znika też z nazwy', async () => {
    const b = await batch({ 'UM-12-BUD-2026.txt': utf('Umowa nr UM-12/BUD/2026 z dnia 1 marca 2026.'), 'b.txt': utf('Beton C30/37') })
    for (const v of ['A+B=C/7 (x)', 'P.#1/[2]{3}|^$', 'Zak\\lad/„9”']) b.addManual(v, 'INNE')
    const r = await b.export({ noImages: false, txt: true })
    expect(r.state.docs.map((d) => d.out!.name)).toEqual(['[NR_DOKUMENTU_1].txt', 'b.txt'])
    expect(r.report).not.toMatch(/UM-12/)
  })
})

describe('lista przed startem i zapis w folderze', () => {
  it('odznaczone pliki nie mają kopii, ale są w spisie i w raporcie', async () => {
    const b = await batch({ 'Umowa Kowalski.txt': utf('Umowa: Jan Kowalski') })
    await b.add([], [{ rel: 'Karta Kowalski.pdf', why: 'odznaczony', own: true }, { rel: 'rzut.dwg', why: 'rysunek' }])
    let r = await b.export({ noImages: false, txt: true })
    expect(r.files.map((f) => f.name)).toEqual(['Umowa [OSOBA_1].txt'])
    expect(r.state.skipped.map((x) => [x.rel, !!x.own])).toEqual([['Karta Kowalski.pdf', true], ['rzut.dwg', false]])
    expect(r.report).toMatch(/ODZNACZONY/); expect(r.report).not.toMatch(/Kowalski/)
    await b.add([{ rel: 'rzut.dwg', data: utf('x') }], []) // dodany drugi raz: nie dubluje się w spisie
    r = await b.export({ noImages: false, txt: true })
    expect(r.state.skipped).toHaveLength(2)
  })
  // folder na niby: to samo, co daje przeglądarka, tylko w pamięci
  const err = (n: string) => new DOMException(n, n)
  class FakeDir {
    kids = new Map<string, FakeDir | { data?: Uint8Array }>()
    constructor(public name: string, public locked = '') {}
    isSameEntry = async (o: unknown) => o === this
    async getDirectoryHandle(n: string, o?: { create?: boolean }) { const x = this.kids.get(n); if (x instanceof FakeDir) return x; if (x) throw err('TypeMismatchError'); if (!o?.create) throw err('NotFoundError'); const d = new FakeDir(n, this.locked); this.kids.set(n, d); return d }
    async getFileHandle(n: string) { if (/[<>:"|?*\\/]|[. ]$/.test(n)) throw new TypeError('zła nazwa'); const f: { data?: Uint8Array } = {}; return { createWritable: async () => { if (n === this.locked) throw err('NoModificationAllowedError'); return { write: async (d: Uint8Array) => { f.data = d }, close: async () => { this.kids.set(n, f) } } } } }
    async removeEntry(n: string) { if (!this.kids.delete(n)) throw err('NotFoundError') }
    list = (p = ''): string[] => [...this.kids].flatMap(([n, x]) => (x instanceof FakeDir ? x.list(p + n + '/') : [p + n])).sort()
  }
  const dir = (locked = '') => new FakeDir('Kopie', locked), as = (d: FakeDir) => d as unknown as Dir, f = (...n: string[]) => n.map((name) => ({ name, data: new Uint8Array(1) }))
  it('każda paczka ma własny podfolder, a ponowny zapis zastępuje poprzednie kopie', async () => {
    const d = dir()
    d.kids.set('anonimizacja_2026-12-29', new FakeDir('x')) // z poprzedniej paczki
    const one = await saveTo(as(d), '2026-12-29', f('PDF/Umowa.pdf', 'raport.csv', 'Dz. 1./a: b.txt'))
    expect(one.name).toBe('anonimizacja_2026-12-29_2')
    expect(d.list()).toEqual(['anonimizacja_2026-12-29_2/Dz. 1/a_ b.txt', 'anonimizacja_2026-12-29_2/PDF/Umowa.pdf', 'anonimizacja_2026-12-29_2/raport.csv'])
    ;(d.kids.get(one.name) as FakeDir).kids.set('moja notatka.txt', {}) // cudzych plików nie ruszamy
    const two = await saveTo(as(d), '2026-12-29', f('PDF/Umowa [FIRMA_1].pdf', 'raport.csv'), one)
    expect(two.name).toBe(one.name)
    expect(d.list().map((x) => x.split('/').slice(1).join('/'))).toEqual(['PDF/Umowa [FIRMA_1].pdf', 'moja notatka.txt', 'raport.csv'])
  })
  it('mówi po polsku, ile zapisano i na czym stanęło', async () => {
    await expect(saveTo(as(dir('b.pdf')), '2026-12-29', f('a.pdf', 'b.pdf'))).rejects.toThrow('Zapisano 1 z 2 plików. Przy pliku „b.pdf” zapis się nie udał: plik jest otwarty w innym programie')
  })
  it('upuszczony folder czyta w całości, także gdy przeglądarka oddaje go porcjami', async () => {
    const file = (fullPath: string, bad = false) => ({ isFile: true, fullPath, file: (ok: (x: unknown) => void, no: (e: unknown) => void) => (bad ? no(err('NotReadableError')) : ok(new File(['x'], fullPath.split('/').at(-1)!))) })
    const folder = (fullPath: string, parts: unknown[][]) => ({ isFile: false, fullPath, createReader: () => { const q = [...parts, []]; return { readEntries: (ok: (x: unknown) => void) => ok(q.shift()) } } })
    const root = folder('/Mat', [[file('/Mat/a.pdf'), folder('/Mat/PDF', [[file('/Mat/PDF/b.pdf')]])], [file('/Mat/c.pdf', true)]])
    const got = await fromDrop({ items: [{ kind: 'file', webkitGetAsEntry: () => root }], files: [] } as unknown as DataTransfer)
    expect(got.map((x) => [x.rel, !!x.file])).toEqual([['Mat/a.pdf', true], ['Mat/PDF/b.pdf', true], ['Mat/c.pdf', false]])
  })
})

it('wersje silników zgadzają się z zainstalowanymi', () => {
  const v = (p: string) => (JSON.parse(readFileSync(p, 'utf8')) as { version: string }).version

  expect(v('node_modules/@embedpdf/pdfium/package.json')).toBe(PDFIUM)
  expect(v('node_modules/tesseract.js-core/package.json')).toBe(OCR)
})
