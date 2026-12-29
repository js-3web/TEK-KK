// Rysunki DXF: co musi zniknąć z pliku (także z miejsc, których na rysunku nie widać) i co musi zostać bez zmian.
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { Batch } from '../src/lib/anon/batch'
import { DxfFile } from '../src/lib/anon/dxf-file'
import { Nlp } from '../src/lib/anon/nlp'

vi.mock('../src/lib/files', () => ({ saveBlob: () => {} })) // ta część potrzebuje prawdziwej przeglądarki

const b = readFileSync('public/anonimizator/model/pl-md-3.8.0.bin'), nlp = new Nlp(b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer)
const utf = (s: string) => { const u = new TextEncoder().encode(s); return u.buffer as ArrayBuffer }
const p = (...x: (string | number)[]) => x.map((v, i) => (i % 2 ? v : String(v).padStart(3))).join('\r\n') + '\r\n'
const text = (layer: string, t: string, x: number, y: number, h: number, more: (string | number)[] = []) => p(0, 'TEXT', 5, `A${h++}`, 330, '1F', 100, 'AcDbEntity', 8, layer, 100, 'AcDbText', 10, `${x}.0`, 20, `${y}.0`, 40, 3, 1, t, ...more)
const plik = (ents: string, { head = '', objects = '', blocks = '', first = '' } = {}) => first
  + p(0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, 'AC1032', 9, '$DWGCODEPAGE', 3, 'ANSI_1250', 9, '$LASTSAVEDBY', 1, 'jkowalski') + head + p(0, 'ENDSEC')
  + p(0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'LAYER', 5, '2', 70, 2, 0, 'LAYER', 5, '10', 100, 'AcDbLayerTableRecord', 2, 'BUDEX_ŚCIANY', 70, 0, 62, 1, 0, 'LAYER', 5, '11', 100, 'AcDbLayerTableRecord', 2, 'Budex-Ściany', 70, 0, 62, 2, 0, 'LAYER', 5, '12', 100, 'AcDbLayerTableRecord', 2, 'kowalski_opisy', 70, 0, 62, 3, 0, 'ENDTAB', 0, 'ENDSEC')
  + p(0, 'SECTION', 2, 'BLOCKS') + blocks + p(0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES') + ents + p(0, 'ENDSEC', 0, 'SECTION', 2, 'OBJECTS', 0, 'DICTIONARY', 5, 'C', 330, '0', 100, 'AcDbDictionary') + objects + p(0, 'ENDSEC', 0, 'EOF')
const LINIA = p(0, 'LINE', 5, 'B1', 330, '1F', 100, 'AcDbEntity', 8, 'BUDEX_ŚCIANY', 100, 'AcDbLine', 10, '1234.56789012345', 20, '-0.0', 11, '1e-05', 21, '7.0')
const OPIS = text('0', 'PROJEKTANT: MGR INŻ. JAN KOWALSKI', 0, 100, 1) + text('0', 'Wykonawca: Budex Sp. z o.o.', 0, 90, 2)
const zapisz = async (dxf: string, przed?: (b: Batch) => void) => {
  const x = new Batch({ nlp, pdfium: null as never }); await x.add([{ rel: 'rzut.dxf', data: utf(dxf) }]); przed?.(x)
  const r = await x.export({ noImages: false, txt: true }), f = r.files.find((q) => q.name.endsWith('.dxf'))
  return { x, doc: r.state.docs[0], dxf: f ? new TextDecoder().decode(f.data) : '', txt: r.files.filter((q) => q.name.endsWith('.txt')).map((q) => new TextDecoder().decode(q.data)).join('\n') }
}
const DANE = /kowalsk|budex/i

describe('Anonimizator: rysunek DXF', () => {
  it('ukrywa napisy, a geometrii i oznaczeń technicznych nie rusza', async () => {
    const r = await zapisz(plik(LINIA + OPIS + text('0', 'HEB 200 S235JR, beton C30/37 W8', 0, 80, 3) + text('0', 'OŚ A-B, L=4610', 0, 70, 4)))
    expect(r.doc.out?.name).toBe('rzut.dxf')
    expect(r.dxf).not.toMatch(DANE)
    expect(r.dxf).toMatch(/PROJEKTANT: MGR INŻ\. \[OSOBA_1\]/)
    for (const s of ['HEB 200 S235JR, beton C30/37 W8', 'OŚ A-B, L=4610', '1234.56789012345', '\r\n-0.0\r\n', '1e-05']) expect(r.dxf).toContain(s)
    expect(r.txt).toContain('[FIRMA_1]'); expect(r.txt).not.toMatch(DANE)
  })
  it('nazwy warstw: wszędzie ten sam zamiennik, a dwie różne warstwy się nie sklejają', async () => {
    const { dxf } = await zapisz(plik(LINIA + OPIS)), names = [...dxf.matchAll(/AcDbLayerTableRecord\r\n {2}2\r\n(.*)\r\n/g)].map((m) => m[1])
    expect(names).toEqual(['[FIRMA_1]_ŚCIANY', '[FIRMA_1]-Ściany', '[OSOBA_1]_opisy'])
    expect(dxf).toMatch(/AcDbEntity\r\n {2}8\r\n\[FIRMA_1\]_ŚCIANY\r\n100\r\nAcDbLine/)
  })
  it('MTEXT: nazwisko przecięte kodem formatowania, zapisane jako \\U+ albo podzielone na dwa kawałki', async () => {
    const m = (...x: (string | number)[]) => p(0, 'MTEXT', 5, 'B2', 100, 'AcDbEntity', 8, '0', 100, 'AcDbMText', 10, '0.0', 20, '50.0', 40, 3, ...x)
    const a = await zapisz(plik(OPIS + m(1, 'Uzgodniono z {\\fArial|b1;Janem Kowal}skim\\P\\U+004Aan Kowalski, tel. 601 234 567')))
    expect(a.dxf).not.toMatch(/Kowal|skim|U\+004A|601/)
    expect(a.dxf).toContain('{\\fArial|b1;[OSOBA_1]}')
    const b = await zapisz(plik(OPIS + m(3, 'Opis '.repeat(49) + 'Jan Kowal', 1, 'ski i dalej')))
    expect(b.dxf).not.toMatch(/Kowal|ski i dalej/); expect(b.dxf).toContain('[OSOBA_1] i dalej')
  })
  it('imię i nazwisko w dwóch osobnych napisach obok siebie', async () => {
    const { dxf } = await zapisz(plik(OPIS + text('0', 'JAN', 0, 60, 5) + text('0', 'KOWALSKI', 9, 60, 6)))
    expect(dxf).not.toMatch(/\r\nJAN\r\n|KOWALSKI/)
  })
  it('atrybut tabliczki mówi, czyje to nazwisko', async () => {
    const at = (tag: string, v: string, h: string) => p(0, 'ATTRIB', 5, h, 100, 'AcDbEntity', 8, '0', 100, 'AcDbText', 10, '0.0', 20, '0.0', 40, 3, 1, v, 100, 'AcDbAttribute', 2, tag, 70, 0)
    const { dxf } = await zapisz(plik(p(0, 'INSERT', 5, 'B3', 100, 'AcDbEntity', 8, '0', 100, 'AcDbBlockReference', 66, 1, 2, 'TABELKA', 10, '0.0', 20, '0.0') + at('PROJEKTANT', 'MGR INŻ. X. BRZĘCZYK', 'B4') + at('INWESTOR', 'MAGNOLIA PARK', 'B5') + at('SKALA', '1:50', 'B6') + p(0, 'SEQEND', 5, 'B7', 8, '0')))
    expect(dxf).not.toMatch(/BRZĘCZYK|MAGNOLIA/); expect(dxf).toContain('1:50'); expect(dxf).toContain('\r\nPROJEKTANT\r\n')
  })
  it('tabliczka pisana bez polskich liter', async () => {
    const { dxf } = await zapisz(plik(['PROJEKTANT: MGR INZ. JAN KOWALSKI', 'SPRAWDZIL: MGR INZ. ANNA NOWAK', 'OPRACOWAL: INZ. P. ZIELINSKI', 'RYSOWAL: T. WOJCIK', 'SCIANA OPOROWA, PLYTA GR. 20 CM'].map((t, i) => text('0', t, 0, 100 - 6 * i, i + 1)).join('')))
    expect(dxf).not.toMatch(/KOWALSKI|NOWAK|ZIELINSKI|WOJCIK/)
    for (const s of ['SPRAWDZIL: MGR INZ. [', 'RYSOWAL: [', 'SCIANA OPOROWA, PLYTA GR. 20 CM']) expect(dxf).toContain(s)
  })
  it('miejsca, których na rysunku nie widać', async () => {
    const hex = [...'Jan Kowalski'].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0') + '00').join('').toUpperCase()
    const { dxf, doc } = await zapisz(plik(
      OPIS + LINIA + p(1001, 'NAKLADKA_X', 1000, 'autor Jan Kowalski') + p(0, 'OLE2FRAME', 5, 'B8', 100, 'AcDbEntity', 8, '0', 3, 'Arkusz Budex', 310, hex)
      + p(0, 'LINE', 5, 'B9', 100, 'AcDbEntity', 8, '0', 92, 24, 310, hex, 100, 'AcDbLine', 10, '0.0', 20, '0.0', 11, '1.0', 21, '1.0'),
      {
        first: p(999, 'zapisał Jan Kowalski'), head: p(9, '$PROJECTNAME', 1, 'Hala_Kowalski', 9, '$CUSTOMPROPERTYTAG', 1, 'Klient', 9, '$CUSTOMPROPERTY', 1, 'Budex Sp. z o.o.'),
        objects: p(3, 'BUDEX_DANE', 350, 'D', 0, 'XRECORD', 5, 'D', 330, 'C', 100, 'AcDbXrecord', 280, 1, 1, 'Budex Sp. z o.o.', 310, hex, 0, 'IMAGEDEF', 5, 'E', 330, 'C', 100, 'AcDbRasterImageDef', 1, 'C:\\Projekty\\Budex\\Kowalski\\logo.png'),
      }) + 'dopisek Jan Kowalski za końcem pliku\r\n')
    expect(dxf).not.toMatch(DANE); expect(dxf).not.toContain(hex); expect(dxf).not.toMatch(/NAKLADKA|OLE2FRAME|999|Projekty/)
    expect(dxf).toContain('\r\nlogo.png\r\n')
    expect(doc.warnings.join(' ')).toMatch(/wklejone obiekty.*NAKLADKA_X/s)
  })
  it('„Usuń z rysunku” kasuje to, co leży pod prostokątem, a cofnięcie przywraca', async () => {
    const podpis = p(0, 'LINE', 5, 'BA', 100, 'AcDbEntity', 8, '0', 62, 5, 100, 'AcDbLine', 10, '500.0', 20, '500.0', 11, '510.0', 21, '505.0')
    const dxf = plik(OPIS + LINIA + podpis), box = [495, 495, 515, 510] as [number, number, number, number]
    const a = await zapisz(dxf, (x) => { x.addMask('d1', 0, box) })
    expect(a.dxf).not.toContain('510.0'); expect(a.dxf).toContain('1234.56789012345')
    const b = await zapisz(dxf, (x) => { x.addMask('d1', 0, box); x.dropMask('d1', 0, 0) })
    expect(b.dxf).toContain('510.0')
    await expect(zapisz(dxf, (x) => { x.addMask('d1', 0, [900, 900, 910, 910]) })).rejects.toThrow('nic nie ma')
  })
  it('dane zostały w nietypowym miejscu: zamiast rysunku oddaje sam oczyszczony tekst', async () => {
    const r = await zapisz(plik(OPIS).replace('ANSI_1250', 'ANSI_1250 Jan Kowalski'))
    expect(r.dxf).toBe(''); expect(r.doc.out).toMatchObject({ status: 'SPRAWDŹ', name: expect.stringMatching(/\.txt$/) }); expect(r.doc.out!.issues[0]).toMatch(/jest sam tekst/)
  })
  it('bez danych do ukrycia oddaje rysunek znak w znak', () => {
    const s = plik(text('0', 'RZUT FUNDAMENTÓW', 0, 0, 1)).replace('jkowalski', ''), x = new Batch({ nlp, pdfium: null as never })
    expect(new TextDecoder().decode(new DxfFile(utf(s)).write(x.reg).data)).toBe(s)
  })
  it('mówi po polsku, co zrobić z plikiem, którego nie przeczyta', async () => {
    const x = new Batch({ nlp, pdfium: null as never })
    await x.add([{ rel: 'a.dxf', data: utf('AutoCAD Binary DXF\r\n\x1a\0') }, { rel: 'b.dxf', data: utf('to nie jest rysunek') }])
    expect(x.docs[0].error).toMatch(/ASCII/); expect(x.docs[1].error).toMatch(/DXF/)
  })
})
