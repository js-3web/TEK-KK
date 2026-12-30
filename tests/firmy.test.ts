// @vitest-environment jsdom
// Lista firm w pliku: format JS-Gwarancje, kontrola NIP, dopasowanie i to, co trafi do bazy. Firmy są zmyślone.
import { describe, expect, it } from 'vitest'
import { csvText, parseCsv } from '../src/lib/csv'
import { defaultPick, firmsCsv, firmsFromJson, firmsFromTable, firmsToSave, nameKey, planFirms, readFirms, type FileFirm, type FirmData } from '../src/lib/firms'
import type { Company } from '../src/lib/types'

const EMPTY: FirmData = { name: null, nip: null, address: null, representative: null, contact_person: null, email: null, phone: null, branch: null, note: null }
const firm = (id: string, o: Partial<Company>) => ({ id, ...EMPTY, source: 'reczne', confirmed: true, ...o }) as Company
const row = (pos: number, o: Partial<FirmData>): FileFirm => ({ pos, data: { ...EMPTY, ...o }, warn: [] })
const HEAD = 'Nazwa;NIP;Adres;Reprezentant;Osoba kontaktowa;E-mail;Telefon;Branża;Uwagi;Rodzaj;Skrót w JS-Gwarancje'
const plan = (rows: FileFirm[], base: Company[]) => { const p = planFirms(rows, base); return { ...p, save: firmsToSave(p, defaultPick(p), () => 'nowy') } }

describe('plik z firmami', () => {
  it('eksport ma format JS-Gwarancje: BOM, średnik, CRLF, NIP bez kresek', () => {
    const t = firmsCsv([firm('a', { name: 'Zakład „Wzór”; "Beta" Sp. z o.o.', nip: '111-111-11-11', phone: '+48 600 000 000', note: 'pierwsza linia\ndruga' })])
    expect(t).toBe('\ufeffNazwa;NIP;Adres;Reprezentant;Osoba kontaktowa;E-mail;Telefon;Branża;Uwagi\r\n"Zakład „Wzór”; ""Beta"" Sp. z o.o.";1111111111;;;;;+48 600 000 000;;"pierwsza linia\ndruga"')
  })
  it('to, co wyeksportowane, po wczytaniu niczego nie zmienia', async () => {
    const base = [firm('a', { name: 'Alfa "Test"; Sp. z o.o.', nip: '1111111111', address: 'ul. Próbna 1, 00-000 Miasto', representative: 'Jan Próbny, prezes', contact_person: 'Ewa Próbna', email: 'biuro@example.com', phone: '+48 (22) 600-00-00', branch: 'Żelbet', note: 'a\n\nb' }), firm('b', { name: '=Beta', nip: null }), firm('c', { name: '@Gamma', nip: '3333333333' })]
    const r = await readFirms(new File([firmsCsv(base)], 'firmy.csv')), p = plan(r.rows, base)
    expect(r.rows.map((x) => x.data.name)).toEqual(['Alfa "Test"; Sp. z o.o.', '=Beta', '@Gamma'])
    expect([p.add, p.change, p.bad, p.same.length, p.save.rows]).toEqual([[], [], [], 3, []])
  })
  it('czyta plik z JS-Gwarancje i mówi, które kolumny pomija', () => {
    const r = firmsFromTable(parseCsv(`\ufeff${HEAD}\r\nAlfa Sp. z o.o.;PL 111-111-11-11;ul. Próbna 1;;Ewa Próbna;;600 000 000;Dach;;Podwykonawca;ALFA\r\n;;;;;;;;;;\r\nBeta;;;;;;;;;;\r\n`))
    expect(r.ignored).toEqual(['Rodzaj', 'Skrót w JS-Gwarancje'])
    expect(r.rows).toEqual([row(1, { name: 'Alfa Sp. z o.o.', nip: '1111111111', address: 'ul. Próbna 1', contact_person: 'Ewa Próbna', phone: '600 000 000', branch: 'Dach' }), row(2, { name: 'Beta' })])
  })
  it('czyta JSON z nazwami pól TEK-KK', () => {
    expect(firmsFromJson('\ufeff{"companies":[{"name":"Alfa","nip":1111111111,"email":null,"inne":{"a":1}},{"name":" "}]}').rows).toEqual([row(1, { name: 'Alfa', nip: '1111111111' })])
    expect(() => firmsFromJson('{"firmy":[]}')).toThrow(/companies/); expect(() => firmsFromJson('{')).toThrow(/JSON/); expect(() => firmsFromJson('null')).toThrow(/companies/)
  })
  it('odrzuca plik bez nazw, pusty i uszkodzony', async () => {
    expect(() => firmsFromTable([['Firma', 'NIP'], ['Alfa', '1']])).toThrow(/Nazwa/); expect(() => firmsFromTable([['Nazwa']])).toThrow(/żadnej firmy/); expect(() => firmsFromTable([])).toThrow(/Nazwa/)
    expect(() => parseCsv('Nazwa;NIP\r\n"Alfa;1111111111\r\nBeta;2222222222')).toThrow(/cudzysłow/)
    await expect(readFirms(new File([''], 'firmy.pdf'))).rejects.toThrow(/\.csv/)
  })
  it('telefon zamieniony przez Excela na liczbę nie psuje danych', () => {
    const [r] = firmsFromTable([['Nazwa', 'Telefon'], ['Alfa', '4,86E+10']]).rows
    expect(r.data.phone).toBeNull(); expect(r.warn[0]).toMatch(/Excela/)
  })
  it('zabezpieczenie przed formułami dotyczy formuł, a nie telefonów', () => {
    expect(csvText(['a'], [['=1+1'], ['+48 600-000-000'], ['+A1'], ['@x'], [-1.5]]).split('\r\n').slice(1)).toEqual(["'=1+1", '+48 600-000-000', "'+A1", "'@x", '-1,5'])
    expect(parseCsv('a;b\nFirma "Alfa" sp. j.; "x;y" ')).toEqual([['a', 'b'], ['Firma "Alfa" sp. j.', 'x;y ']])
  })
})

describe('dopasowanie firm', () => {
  const alfa = firm('A', { name: 'Alfa Sp. z o.o.', nip: '1111111111', address: 'ul. Stara 1', phone: '600 000 000' })
  it('po NIP: puste uzupełnia, różnicę zostawia, pustym polem niczego nie kasuje', () => {
    const p = plan([row(1, { name: 'ALFA SP. Z O.O.', nip: '1111111111', address: 'ul. Nowa 2', phone: '+48 600-000-000', email: 'alfa@example.com' })], [alfa])
    expect(p.change[0].diffs).toEqual([{ field: 'name', now: 'Alfa Sp. z o.o.', file: 'ALFA SP. Z O.O.' }, { field: 'address', now: 'ul. Stara 1', file: 'ul. Nowa 2' }, { field: 'email', now: null, file: 'alfa@example.com' }])
    expect(p.save).toEqual({ added: 0, changed: 1, rows: [{ ...EMPTY, id: 'A', name: 'Alfa Sp. z o.o.', nip: '1111111111', address: 'ul. Stara 1', phone: '600 000 000', email: 'alfa@example.com' }] })
    expect(firmsToSave(p, new Set(['1:address'])).rows[0]).toMatchObject({ address: 'ul. Nowa 2', email: null })
    expect(firmsToSave(p, new Set()).rows).toEqual([])
  })
  it('po nazwie z ostrzeżeniem, gdy NIP brakuje po jednej stronie', () => {
    const a = plan([row(1, { name: 'Alfa Spółka z ograniczoną odpowiedzialnością', branch: 'Dach' })], [alfa])
    expect(a.change[0]).toMatchObject({ id: 'A', warn: [expect.stringMatching(/po nazwie.*w pliku/)] }); expect(a.save.rows[0]).toMatchObject({ nip: '1111111111', branch: 'Dach' })
    const b = plan([row(1, { name: 'Beta S.A.', nip: '2222222222' })], [firm('B', { name: 'BETA SA' })])
    expect(b.change[0].warn[0]).toMatch(/w TEK-KK/); expect(b.save.rows[0]).toMatchObject({ id: 'B', name: 'BETA SA', nip: '2222222222' })
  })
  it('dwa różne NIP-y to dwie firmy, ale podobnej nazwy sam nie dodaje', () => {
    const p = plan([row(1, { name: 'Alfa Sp. z o.o.', nip: '2222222222' }), row(2, { name: 'Alfa S.A.', nip: '3333333333' }), row(3, { name: 'Omega', nip: '4444444444' })], [alfa])
    expect(p.change).toEqual([]); expect(p.add.map((r) => [r.pos, r.doubt])).toEqual([[1, true], [2, true], [3, false]])
    expect(p.save.rows).toEqual([{ ...EMPTY, id: 'nowy', name: 'Omega', nip: '4444444444' }])
    expect(firmsToSave(p, new Set(['1', '3'])).added).toBe(2)
  })
  it('błędny NIP nie przechodzi', () => {
    const p = plan([row(1, { name: 'A', nip: '1111111112' }), row(2, { name: 'B', nip: '123' }), row(3, { name: 'C', nip: '0000000000' }), row(4, { name: 'D', nip: 'DE123456789' })], [])
    expect(p.bad.map((b) => b.why.match(/cyfra kontrolna|10 cyfr|od zera/)?.[0])).toEqual(['cyfra kontrolna', '10 cyfr', 'od zera', '10 cyfr']); expect(p.save.rows).toEqual([])
  })
  it('powtórki w pliku wczytuje raz', () => {
    const p = plan([row(1, { name: 'Beta' }), row(2, { name: 'Beta', nip: '2222222222' }), row(3, { name: 'Beta 2', nip: '2222222222' }), row(4, { name: 'Gamma' }), row(5, { name: 'GAMMA' }), row(6, { nip: '5555555555' })], [])
    expect(p.add.map((r) => r.pos)).toEqual([2, 4]); expect(p.bad.map((r) => r.pos)).toEqual([1, 3, 5, 6])
  })
  it('nie zgaduje, gdy pasuje kilka firm albo dwie pozycje wskazują jedną', () => {
    const p = plan([row(1, { name: 'Alfa Sp. z o.o.' }), row(2, { name: 'Beta', nip: '2222222222' })], [alfa, firm('A2', { name: 'Alfa sp. z o.o.', nip: '9999999999' }), firm('B1', { name: 'B', nip: '2222222222' }), firm('B2', { name: 'B', nip: '222-222-22-22' })])
    expect(p.bad.map((b) => b.pos)).toEqual([1, 2])
    const q = plan([row(1, { name: 'Alfa Budowa', nip: '1111111111' }), row(2, { name: 'Alfa Sp. z o.o.', branch: 'Dach' })], [alfa])
    expect(q.bad).toEqual([{ pos: 2, name: 'Alfa Sp. z o.o.', why: expect.stringMatching(/pozycja 1/) }])
  })
  it('sama nazwa bez NIP wystarczy, gdy NIP z pliku pasuje', () => { expect(plan([row(1, { nip: '1111111111', branch: 'Dach' })], [alfa]).save.changed).toBe(1) })
  it('nazwy porównuje bez względu na zapis formy prawnej', () => {
    expect(new Set(['Żółw Sp. z o.o.', 'ŻÓŁW Sp. z o. o.', 'Żółw spółka z o.o.', 'Zolw Spółka z ograniczoną odpowiedzialnością', 'Żółw sp.z.o.o.'].map(nameKey)).size).toBe(1)
    expect(nameKey('Alfa Sp. z o.o.')).not.toBe(nameKey('Alfa S.A.')); expect(nameKey('Alfa S.A.')).toBe(nameKey('Alfa Spółka Akcyjna'))
  })
  it('radzi sobie z tysiącem firm', () => { const many = Array.from({ length: 1000 }, (_, i) => i), p = plan(many.map((i) => row(i + 1, { name: `Firma ${i + 500}` })), many.map((i) => firm(String(i), { name: `Firma ${i}` }))); expect([p.add.length, p.same.length]).toEqual([500, 500]) })
})
