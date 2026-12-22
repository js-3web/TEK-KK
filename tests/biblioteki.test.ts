// @vitest-environment jsdom
// Sprawdza rachunki i odczyt plików: daty, terminy zapytań, faktury KSeF, harmonogram, wzory umów.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { diffDays, easter, fmtRange, holidays, money, workdays } from '../src/lib/dates'
import { docxText, fillTemplate, knownValues, monthlyPlan, templateFields } from '../src/lib/docx'
import { guessColumns, parseMsProject, toDate, toNumber } from '../src/lib/importers'
import { matchInvoice, nipValid, normNumber, parseKsef } from '../src/lib/ksef'
import { guessBranch, guessDrawing, nextRev, sameNumber } from '../src/lib/naming'
import { DEFAULT_SETTINGS, scopeDates, suggestTask } from '../src/lib/scope'
import { slownie } from '../src/lib/slownie'
import type { AccountingRow, Company, Contract, Employee, Invoice, Leave, PlanRow, ScopeItem, Task } from '../src/lib/types'
import { compareBooks } from '../src/pages/invoices'
import { mergeSchedule } from '../src/pages/schedule'
import { balance } from '../src/pages/team'

const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ')

describe('daty i kwoty', () => {
  it('liczy święta i dni robocze', () => {
    expect(easter(2026)).toBe('2026-04-05')
    expect(easter(2027)).toBe('2027-03-28')
    expect([...holidays(2026).keys()]).toContain('2026-12-24')
    expect(workdays('2026-12-21', '2026-12-31')).toBe(7) // bez Wigilii, 25.12, 26-27.12
    expect(workdays('2026-05-01', '2026-05-03')).toBe(0)
  })
  it('różnica dni nie gubi się na zmianie czasu', () => { expect(diffDays('2027-03-29', '2027-03-27')).toBe(2); expect(diffDays('2026-10-26', '2026-10-24')).toBe(2) })
  it('zapisuje kwoty i zakresy dat', () => {
    expect(plain(money(5200))).toBe('5 200,00 zł')
    expect(fmtRange('2027-01-12', null)).toBe('od 12.01.2027')
  })
  it('kwota słownie', () => {
    expect(slownie(0)).toBe('zero złotych 00/100')
    expect(slownie(1)).toBe('jeden złoty 00/100')
    expect(slownie(1480000)).toBe('jeden milion czterysta osiemdziesiąt tysięcy złotych 00/100')
    expect(slownie(22.5)).toBe('dwadzieścia dwa złote 50/100')
    expect(slownie(1012.07)).toBe('jeden tysiąc dwanaście złotych 07/100')
    expect(slownie(312000)).toBe('trzysta dwanaście tysięcy złotych 00/100')
  })
})

describe('nazwy rysunków', () => {
  it.each([
    ['A-101_Rzut parteru_rev02.pdf', 'A-101', '02', 'Rzut parteru'],
    ['K-201 Rzut fundamentów rew. B.dxf', 'K-201', 'B', 'Rzut fundamentów'],
    ['K_05_Przekrój A-A.pdf', 'K-05', '', 'Przekrój A-A'],
    ['PW-KS-012-R01 Rama w osi 5.pdf', 'PW-KS-012', '01', 'Rama w osi 5'],
    ['Rzut parteru.pdf', 'Rzut parteru', '', ''],
    ['2024-15-K-03 (rev A).pdf', '2024-15-K-03', 'A', ''],
  ])('%s', (f, number, rev, title) => expect(guessDrawing(f)).toEqual({ number, rev, title }))
  it('rozpoznaje ten sam numer i kolejną rewizję', () => {
    expect(sameNumber('K-05', 'k_5')).toBe(true); expect(sameNumber('K-05', 'K-50')).toBe(false); expect(sameNumber('A-101', 'A-1010')).toBe(false)
    expect(nextRev('A')).toBe('B'); expect(nextRev('09')).toBe('10'); expect(nextRev(undefined)).toBe('00')
    expect(guessBranch('E-01', 'Oświetlenie', [])).toBe('Instalacje elektryczne')
  })
})

const FA = (o: { nr?: string; seller?: string; buyer?: string; net?: string; kor?: string } = {}) => `<?xml version="1.0" encoding="UTF-8"?>
<Faktura xmlns="http://crd.gov.pl/wzor/2025/06/25/13775/"><Podmiot1><DaneIdentyfikacyjne><NIP>${o.seller ?? '1111111111'}</NIP><Nazwa>Beton &amp; Syn</Nazwa></DaneIdentyfikacyjne></Podmiot1>
<Podmiot2><DaneIdentyfikacyjne><NIP>${o.buyer ?? '2222222222'}</NIP><Nazwa>My</Nazwa></DaneIdentyfikacyjne></Podmiot2>
<Fa><KodWaluty>PLN</KodWaluty><P_1>2026-12-10</P_1><P_2>${o.nr ?? 'FV/12/2026'}</P_2><P_6>2026-12-09</P_6><P_13_1>${o.net ?? '100000.00'}</P_13_1><P_14_1>23000.00</P_14_1><P_13_10>500.10</P_13_10><P_15>123500.10</P_15>
<RodzajFaktury>${o.kor ? 'KOR' : 'VAT'}</RodzajFaktury>${o.kor ? `<DaneFaKorygowanej><DataWystFaKorygowanej>2026-11-01</DataWystFaKorygowanej><NrFaKorygowanej>${o.kor}</NrFaKorygowanej></DaneFaKorygowanej>` : ''}
<Platnosc><TerminPlatnosci><Termin>2027-01-09</Termin></TerminPlatnosci></Platnosc></Fa></Faktura>`
const co = (id: string, nip: string) => ({ id, nip, name: id }) as Company
const k = (id: string, company_id: string, o: Partial<Contract> = {}) => ({ id, company_id, direction: 'koszt', kind: 'umowa', status: 'podpisana', ...o }) as Contract
const pr = (id: string, contract_id: string, amount_net: number, planned_date = '2026-12-31') => ({ id, contract_id, amount_net, planned_date, invoice_id: null, skipped: false }) as PlanRow

describe('faktury z KSeF', () => {
  it('odczytuje pola faktury', () => {
    const f = parseKsef(FA(), '1111111111-20261210-0A1B2C-3D4E5F-7A.xml')
    expect(f).toMatchObject({ number: 'FV/12/2026', issue_date: '2026-12-10', sale_date: '2026-12-09', due_date: '2027-01-09', seller_nip: '1111111111', seller_name: 'Beton & Syn', net: 100500.1, vat: 23000, gross: 123500.1, kind: 'VAT', ksef_number: '1111111111-20261210-0A1B2C-3D4E5F-7A' })
  })
  it('odrzuca inne pliki', () => { expect(() => parseKsef('<a/>')).toThrow(/KSeF/); expect(() => parseKsef('nie xml')).toThrow() })
  it('dopasowuje umowę i transzę', () => {
    const cs = [co('beton', '111-111-11-11'), co('inwestor', '3333333333')]
    const list = [k('k1', 'beton'), k('k2', 'beton'), k('s1', 'inwestor', { direction: 'przychod' })]
    const plan = [pr('p1', 'k1', 40000), pr('p2', 'k2', 100500), pr('p3', 's1', 900000)]
    expect(matchInvoice(parseKsef(FA()), '222-222-22-22', list, cs, plan, [])).toMatchObject({ direction: 'koszt', contract: { id: 'k2' }, plan: { id: 'p2' } })
    expect(matchInvoice(parseKsef(FA({ net: '7' })), '2222222222', list, cs, plan, []).contract).toBeNull()
    expect(matchInvoice(parseKsef(FA({ seller: '2222222222', buyer: '3333333333' })), '2222222222', list, cs, plan, [])).toMatchObject({ direction: 'przychod', contract: { id: 's1' }, plan: null })
    expect(matchInvoice(parseKsef(FA({ nr: 'KOR/1', kor: 'FV/1' })), '2222222222', list, cs, plan, [{ number: 'FV/1', seller_nip: '1111111111', contract_id: 'k1' } as Invoice]).contract?.id).toBe('k1')
  })
  it('sprawdza NIP i numery', () => { expect(nipValid('526-025-02-74')).toBe(true); expect(nipValid('5260250275')).toBe(false); expect(normNumber('fv 12\\2026')).toBe('FV12/2026') })
  it('porównuje z księgowością', () => {
    const i = (number: string, gross: number, seller_nip = '1') => ({ id: number, number, gross, seller_nip, direction: 'koszt' }) as Invoice
    const a = (number: string, gross: number, nip: string | null = '1') => ({ number, gross, nip }) as AccountingRow
    const r = compareBooks([i('FV/1', 100), i('FV/2', 200), i('FV/3', 300), i('FV/1', 50, '9')], [a('fv/1', 100), a('FV / 2', 210), a('FV/9', 1), a('FV/1', 50, '9')])
    expect(r.ok).toBe(2); expect(r.amount).toHaveLength(1); expect(r.onlyBooks.map((x) => x.number)).toEqual(['FV/9']); expect(r.onlyApp.map((x) => x.number)).toEqual(['FV/3'])
  })
})

const MSP = `<?xml version="1.0"?><Project xmlns="http://schemas.microsoft.com/project"><Tasks>
<Task><UID>0</UID><Name>Projekt</Name></Task>
<Task><UID>1</UID><Name>Stan zero</Name><WBS>1</WBS><Start>2027-01-11T08:00:00</Start><Finish>2027-02-19T16:00:00</Finish><Summary>1</Summary><OutlineLevel>1</OutlineLevel></Task>
<Task><UID>2</UID><Name>Fundamenty</Name><WBS>1.1</WBS><Start>2027-01-11T08:00:00</Start><Finish>2027-01-29T16:00:00</Finish><PercentComplete>30</PercentComplete><OutlineLevel>2</OutlineLevel><Baseline><Number>0</Number><Start>2027-01-04T08:00:00</Start><Finish>2027-01-22T16:00:00</Finish></Baseline></Task>
</Tasks></Project>`
describe('harmonogram i zakres', () => {
  it('czyta MS Project', () => {
    const t = parseMsProject(MSP)
    expect(t).toHaveLength(2); expect(t[0]).toMatchObject({ is_summary: true, start_date: '2027-01-11' })
    expect(t[1]).toMatchObject({ uid: '2', progress: 30, baseline_finish: '2027-01-22', finish_date: '2027-01-29', outline_level: 2 })
  })
  it('kolejne wczytanie zachowuje plan pierwotny i powiązania', () => {
    const first = mergeSchedule([], parseMsProject(MSP.replace(/<Baseline>.*<\/Baseline>/, '')), 'p').save
    const again = mergeSchedule(first, parseMsProject(MSP.replace(/<Baseline>.*<\/Baseline>/, '').replaceAll('2027-01-29', '2027-02-12').replace('<Name>Stan zero</Name>', '<Name>Stan 0</Name>')), 'p')
    expect(again).toMatchObject({ added: 0, moved: 1, missing: [] })
    expect(again.save[1]).toMatchObject({ id: first[1].id, finish_date: '2027-02-12', baseline_finish: '2027-01-29' })
  })
  it('liczy terminy wstecz', () => {
    const s = { name: 'Dach', prep_days: null, tender_days: null, delivery_days: 28, start_override: null } as unknown as ScopeItem
    expect(scopeDates(s, { start_date: '2027-03-01' } as Task, DEFAULT_SETTINGS)).toEqual({ start: '2027-03-01', contractBy: '2027-02-01', rfqBy: '2027-01-11', prepBy: '2027-01-04' })
    expect(scopeDates(s, undefined, DEFAULT_SETTINGS)).toBeNull()
  })
  it('podpowiada zadanie po nazwie', () => {
    const t = ['Roboty ziemne', 'Montaż konstrukcji stalowej', 'Pokrycie dachu', 'Instalacja tryskaczowa'].map((name, i) => ({ id: String(i), name, is_summary: false }) as Task)
    expect(suggestTask({ name: 'Pokrycie dachowe: blacha trapezowa i membrana', branch: 'Dach' }, t)?.task.name).toBe('Pokrycie dachu')
    expect(suggestTask({ name: 'Konstrukcja stalowa hali', branch: 'Stal' }, t)?.task.name).toBe('Montaż konstrukcji stalowej')
    expect(suggestTask({ name: 'Zieleń i trawniki', branch: null }, t)).toBeNull()
  })
  it('rozpoznaje kolumny, daty i liczby', () => {
    const g = guessColumns([['Tabela zakresu'], ['Lp.', 'Zakres robót', 'Ilość', 'Jedn.']], [{ key: 'name', label: '', words: ['zakres', 'nazwa'] }, { key: 'qty', label: '', words: ['ilosc'] }])
    expect(g).toMatchObject({ header: 1, map: { name: 1, qty: 2 } })
    expect(toDate('5.01.2027')).toBe('2027-01-05'); expect(toDate(46397)).toBe('2027-01-10'); expect(toDate('brak')).toBeNull()
    expect(toNumber('1 234,50 zł')).toBe(1234.5); expect(toNumber('1,234.50')).toBe(1234.5); expect(toNumber('1.234,50')).toBe(1234.5)
  })
})

describe('umowy', () => {
  it('dzieli wartość na transze co do grosza', () => {
    const p = monthlyPlan(100000, '2027-01-15', '2027-03-10')
    expect(p.map((x) => x.planned_date)).toEqual(['2027-01-31', '2027-02-28', '2027-03-10'])
    expect(Math.round(p.reduce((s, x) => s + x.amount_net, 0) * 100)).toBe(10000000)
    expect(monthlyPlan(10, '2027-01-31', '2027-01-31')).toHaveLength(1)
  })
  it('uzupełnia wzór Word', async () => {
    const f = readFileSync('public/demo/wzor-umowy.docx'), buf = f.buffer.slice(f.byteOffset, f.byteOffset + f.byteLength) as ArrayBuffer
    const fields = templateFields(buf)
    expect(fields).toContain('wykonawca_nazwa')
    const vals = knownValues({ number: 'PW/07', value_net: 1000, vat_rate: 23, start_date: '2027-01-12', subject: 'Dach' }, { name: 'Dach & Spółka <test>' } as Company, undefined, undefined)
    expect(plain(vals.wartosc_brutto)).toBe('1 230,00 zł')
    const out = docxText(await new Promise<ArrayBuffer>((ok) => { const r = new FileReader(); r.onload = () => ok(r.result as ArrayBuffer); r.readAsArrayBuffer(fillTemplate(buf, vals)) }))
    expect(out).toContain('PW/07'); expect(out).toContain('Dach & Spółka <test>'); expect(out).toContain('jeden tysiąc złotych 00/100'); expect(out).toContain('…………'); expect(out).not.toMatch(/\{\{|undefined/)
  })
})

it('urlopy: pula minus dni robocze, urlop na przełomie roku dzielony na lata', () => {
  const e = { id: 'e', limits: { 2027: { days: 26, carried: 3 } } } as unknown as Employee
  const l = [{ employee_id: 'e', kind: 'wypoczynkowy', status: 'zatwierdzony', date_from: '2026-12-28', date_to: '2027-01-08', days: 8 }, { employee_id: 'e', kind: 'wypoczynkowy', status: 'wniosek', date_from: '2027-07-05', date_to: '2027-07-09', days: 5 }, { employee_id: 'e', kind: 'chorobowe', status: 'zatwierdzony', date_from: '2027-02-01', date_to: '2027-02-05', days: 5 }] as unknown as Leave[]
  expect(balance(e, l, 2027)).toEqual({ total: 29, used: 4, asked: 5, left: 20 }) // 4, 5, 7 i 8 stycznia (6 to święto)
  expect(balance(e, l, 2026)).toMatchObject({ total: null, used: 4, left: null })
})
