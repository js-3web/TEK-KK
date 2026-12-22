import { describe, expect, test } from 'vitest'
import { aci, cleanMtext, decodeDxf, parseDxf } from '../src/lib/dxf'

const dxf = (ents: string, blocks = '', layers = '') =>
  `0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1032\n9\n$INSUNITS\n70\n4\n0\nENDSEC\n0\nSECTION\n2\nTABLES\n0\nTABLE\n2\nLAYER\n0\nLAYER\n2\nOSIE\n70\n0\n62\n1\n6\nCENTER\n0\nLAYER\n2\nUKRYTA\n70\n1\n62\n3\n${layers}0\nENDTAB\n0\nENDSEC\n0\nSECTION\n2\nBLOCKS\n${blocks}0\nENDSEC\n0\nSECTION\n2\nENTITIES\n${ents}0\nENDSEC\n0\nEOF\n`
const pts = (m: ReturnType<typeof parseDxf>, i: number) => [...m.geom.slice(m.start[i], m.start[i] + 2 * m.count[i])]
const near = (a: number[], b: number[]) => a.forEach((x, i) => expect(x).toBeCloseTo(b[i], 6))

describe('DXF', () => {
  test('linia, warstwy, kolor warstwy i jednostki', () => {
    const m = parseDxf(dxf('0\nLINE\n8\nOSIE\n10\n0\n20\n0\n11\n100\n21\n50\n'))
    expect(pts(m, 0)).toEqual([0, 0, 100, 50])
    expect(m.layers.map((l) => [l.name, l.visible])).toEqual([['0', true], ['OSIE', true], ['UKRYTA', false]])
    expect(m.color[0]).toBe(0xff0000)
    expect(m.units).toBe(4)
    expect(m.extents).toEqual([0, 0, 100, 50])
  })
  test('łuk z parametru bulge: półokrąg o średnicy 2', () => {
    const m = parseDxf(dxf('0\nLWPOLYLINE\n8\n0\n90\n2\n70\n0\n10\n0\n20\n0\n42\n1\n10\n2\n20\n0\n'))
    const p = pts(m, 0)
    expect(Math.min(...p.filter((_, i) => i % 2))).toBeCloseTo(-1, 6)
    expect(p.slice(-2)).toEqual([2, 0])
  })
  test('blok wstawiony ze skalą, obrotem i punktem bazowym', () => {
    const b = '0\nBLOCK\n8\n0\n2\nSLUP\n70\n0\n10\n1\n20\n1\n0\nLINE\n8\n0\n62\n0\n10\n1\n20\n1\n11\n2\n21\n1\n0\nENDBLK\n8\n0\n'
    const m = parseDxf(dxf('0\nINSERT\n8\nOSIE\n2\nSLUP\n10\n10\n20\n20\n41\n3\n42\n3\n50\n90\n', b))
    near(pts(m, 0), [10, 20, 10, 23])
    expect(m.layers[m.layer[0]].name).toBe('OSIE') // warstwa 0 w bloku dziedziczy
    expect(m.color[0]).toBe(0xff0000)
  })
  test('lustrzany łuk (kierunek -Z)', () => {
    const m = parseDxf(dxf('0\nARC\n8\n0\n10\n5\n20\n0\n40\n1\n230\n-1\n50\n0\n51\n90\n'))
    const p = pts(m, 0)
    near(p.slice(0, 2), [-6, 0]); near(p.slice(-2), [-5, 1])
  })
  test('kreskowanie z obrysem i punkt startowy (98) nie psuje kształtu', () => {
    const m = parseDxf(dxf('0\nHATCH\n8\n0\n10\n0\n20\n0\n30\n0\n2\nSOLID\n70\n1\n71\n0\n91\n1\n92\n3\n72\n0\n73\n1\n93\n4\n10\n0\n20\n0\n10\n4\n20\n0\n10\n4\n20\n3\n10\n0\n20\n3\n97\n0\n75\n0\n76\n1\n98\n1\n10\n99\n20\n99\n'))
    expect(m.kind[0]).toBe(1)
    expect([...m.bbox]).toEqual([0, 0, 4, 3])
  })
  test('teksty: MTEXT z formatowaniem, polskie znaki, symbole', () => {
    expect(cleanMtext('{\\fArial|b0|i0;Słup \\H2.5;S-1}\\P%%c20 \\S1/2;')).toEqual(['Słup S-1', 'Ø20 1/2'])
    expect(cleanMtext('\\U+0141awa')).toEqual(['Ława'])
    const m = parseDxf(dxf('0\nTEXT\n8\n0\n10\n1\n20\n2\n40\n2.5\n1\n%%p0,00\n'))
    expect(m.texts[0]).toMatchObject({ x: 1, y: 2, h: 2.5, text: ['±0,00'] })
  })
  test('stary DXF w kodowaniu Windows-1250', () => {
    const head = '0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1015\n9\n$DWGCODEPAGE\n3\nANSI_1250\n1\n'
    const bytes = new Uint8Array([...head].map((c) => c.charCodeAt(0)).concat([0xa3, 0x61, 0x77, 0x61])) // Ława
    expect(decodeDxf(bytes.buffer)).toContain('Ława')
  })
  test('obiekt porzucony daleko nie psuje dopasowania widoku', () => {
    let e = ''
    for (let i = 0; i < 300; i++) e += `0\nLINE\n8\n0\n10\n${i}\n20\n0\n11\n${i}\n21\n100\n`
    const m = parseDxf(dxf(e + '0\nLINE\n8\n0\n10\n900000\n20\n0\n11\n900001\n21\n1\n'))
    expect(m.extents[2]).toBeLessThan(1000)
  })
  test('czytelne kolory i odrzucenie DWG', () => {
    expect(aci(7)).toBe(0)
    expect(aci(2)).not.toBe(0xffff00)
    expect(() => decodeDxf(new TextEncoder().encode('AC1032aaaa').buffer as ArrayBuffer)).toThrow(/DWG/)
  })
})
