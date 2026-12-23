// @vitest-environment jsdom
// Zaawansowanie ważone, ścieżka krytyczna, poprzedniki i zestawienia faktur.
import { describe, expect, it } from 'vitest'
import { parseMsProject } from '../src/lib/importers'
import { computeProgress, criticalPath, dependsOn, parsePredecessors, pct100, weightsFromBudgets, withoutWeight } from '../src/lib/progress'
import { settle } from '../src/lib/settle'
import { statementXlsx } from '../src/lib/statement'
import { invoicesStatement, planStatement, settlementStatement } from '../src/lib/statements'
import type { Company, Contract, Invoice, PlanRow, Task } from '../src/lib/types'
import { mergeSchedule } from '../src/pages/schedule'

let n = 0
const task = (id: string, start: string, finish: string, o: Partial<Task> = {}) => ({ id, name: id, project_id: 'p', uid: null, wbs: null, start_date: start, finish_date: finish, baseline_start: null, baseline_finish: null, progress: 0, is_milestone: false, is_summary: false, outline_level: 1, sort: n++, weight: null, progress_on: null, links: [], ...o }) as Task
const fs = (id: string, lag = 0) => ({ id, t: 'FS' as const, lag })
// poniedziałek 1.02.2027; tydzień roboczy bez świąt
const A = () => task('A', '2027-02-01', '2027-02-05'), B = (o = {}) => task('B', '2027-02-08', '2027-02-19', o)

describe('zaawansowanie ważone', () => {
  it('bez wpisanych wag liczy z dni roboczych', () => {
    const r = computeProgress([{ ...A(), progress: 100 }, B()], '2027-02-01')
    expect(r.rows.get('A')).toMatchObject({ weight: 5, done: 100 }); expect(r.rows.get('B')).toMatchObject({ weight: 10 })
    expect(r.done).toBeCloseTo(100 / 3); expect(r.rows.get('A')!.share).toBeCloseTo(100 / 3)
  })
  it('wpisana waga zmienia wynik całego projektu', () => {
    const r = computeProgress([{ ...A(), progress: 100, weight: 90 }, B({ weight: 10 })], '2027-02-01')
    expect(r.done).toBeCloseTo(90); expect(r.hasOwnWeights).toBe(true)
  })
  it('waga grupy dzieli się na zadania w środku', () => {
    const g = [task('G', '2027-02-01', '2027-02-19', { is_summary: true, weight: 30 }), { ...A(), outline_level: 2, progress: 50 }, B({ outline_level: 2 }), task('C', '2027-02-01', '2027-02-05', { weight: 10, progress: 100 })]
    const r = computeProgress(g, '2027-02-01')
    expect(r.rows.get('G')).toMatchObject({ group: true, share: 75, auto: 15 }); expect(r.rows.get('A')!.share).toBeCloseTo(25); expect(r.rows.get('B')!.share).toBeCloseTo(50)
    expect(r.rows.get('G')!.done).toBeCloseTo(100 / 6); expect(r.done).toBeCloseTo(12.5 + 25)
    expect([...r.rows.values()].filter((x) => !x.group).reduce((s, x) => s + x.share, 0)).toBeCloseTo(100)
  })
  it('plan na dziś rośnie z dniami roboczymi planu pierwotnego', () => {
    const t = B({ baseline_start: '2027-02-01', baseline_finish: '2027-02-12' })
    expect(computeProgress([t], '2027-01-29').plan).toBe(0); expect(computeProgress([t], '2027-02-05').plan).toBe(50)
    expect(computeProgress([t], '2027-02-07').plan).toBe(50); expect(computeProgress([t], '2027-02-12').plan).toBe(100)
  })
  it('kamień milowy nie waży, a wagi zerowe nie psują wyniku', () => {
    expect(computeProgress([{ ...A(), progress: 40 }, task('M', '2027-02-19', '2027-02-19', { is_milestone: true })], '2027-02-01').done).toBeCloseTo(40)
    expect(computeProgress([{ ...A(), weight: 0, progress: 40 }], '2027-02-01').done).toBeCloseTo(40)
    expect(pct100(99.7)).toBe(99); expect(pct100(99.99999999999)).toBe(100); expect(pct100(0.2)).toBe(1); expect(pct100(0)).toBe(0)
  })
})

describe('wagi z budżetów', () => {
  const NOW = '2027-02-01', kid = { outline_level: 2 }
  const put = (tasks: Task[], w: ReturnType<typeof weightsFromBudgets>) => tasks.map((t) => ({ ...t, weight: w.rows.get(t.id)?.weight ?? null }))
  it('waga to udział w budżecie w skali do 100', () => {
    const list = [{ ...A(), progress: 100 }, B()], w = weightsFromBudgets(list, new Map([['A', 750000], ['B', 250000]]), NOW)
    expect(w.rows.get('A')).toEqual({ weight: 75, from: 'budzet' }); expect(w.rows.get('B')!.weight).toBe(25); expect(w.rest).toEqual([])
    expect(computeProgress(put(list, w), NOW).done).toBeCloseTo(75)
  })
  it('zadanie bez budżetu: szacunek z dni albo zero', () => {
    const list = [A(), B(), task('M', '2027-02-19', '2027-02-19', { is_milestone: true, weight: 7 })], b = new Map([['A', 100000]]) // 5 dni = 100 tys., więc 10 dni = 200 tys.
    const w = weightsFromBudgets(list, b, NOW)
    expect(w.rows.get('A')!.weight).toBe(33.33); expect(w.rows.get('B')).toEqual({ weight: 66.67, from: 'szacunek' }); expect(w.rows.get('M')).toEqual({ weight: null, from: 'brak' }); expect(w.rest).toEqual(['B'])
    const z = weightsFromBudgets(list, b, NOW, false); expect(z.rows.get('A')!.weight).toBe(100); expect(z.rows.get('B')!.weight).toBe(0)
  })
  it('budżet grupy dzieli się na jej zadania bez własnego budżetu, według dni', () => {
    const list = [task('G', '2027-02-01', '2027-02-19', { is_summary: true, weight: 30 }), { ...A(), ...kid }, B(kid), task('C', '2027-02-01', '2027-02-05', kid), task('D', '2027-02-01', '2027-02-05')]
    const w = weightsFromBudgets(list, new Map([['G', 300], ['C', 500], ['D', 200]]), NOW)
    expect([...w.rows].map(([id, r]) => [id, r.weight, r.from])).toEqual(expect.arrayContaining([['A', 10, 'grupa'], ['B', 20, 'grupa'], ['C', 50, 'budzet'], ['D', 20, 'budzet']]))
    expect(w.rows.has('G')).toBe(false); expect(computeProgress(put(list, w), NOW).rows.get('G')).toMatchObject({ share: 80, weight: 80 }) // stara waga grupy znika
  })
  it('gdy całe wnętrze grupy ma budżety, budżet grupy powiększa je proporcjonalnie', () => {
    const w = weightsFromBudgets([task('G', '2027-02-01', '2027-02-19', { is_summary: true }), { ...A(), ...kid }, B(kid)], new Map([['G', 100], ['A', 100], ['B', 300]]), NOW)
    expect(w.rows.get('A')!.weight).toBe(25); expect(w.rows.get('B')!.weight).toBe(75)
  })
  it('podgrupa ma pierwszeństwo przed grupą nad nią, a grupa samych kamieni nie psuje liczb', () => {
    const list = [task('G', '2027-02-01', '2027-02-19', { is_summary: true }), task('H', '2027-02-01', '2027-02-05', { is_summary: true, outline_level: 2 }), { ...A(), outline_level: 3 }, B(kid), task('K', '2027-02-19', '2027-02-19', { is_summary: true }), task('M', '2027-02-19', '2027-02-19', { is_milestone: true, ...kid })]
    const w = weightsFromBudgets(list, new Map([['G', 60], ['H', 30], ['K', 10]]), NOW)
    expect([w.rows.get('A')!.weight, w.rows.get('B')!.weight, w.rows.get('M')!.weight]).toEqual([30, 60, 10])
  })
  it('bez budżetów nie powstają błędne liczby', () => {
    const w = weightsFromBudgets([A(), task('X', '', '', { start_date: null, finish_date: null })], new Map(), NOW)
    expect(w.rows.get('A')!.weight).toBe(0); expect(w.rows.get('X')!.weight).toBeNull()
  })
  it('wskazuje zadania w innej skali po ponownym wczytaniu harmonogramu', () => {
    const list = [{ ...A(), weight: 40 }, B({ weight: 60 }), task('N', '2027-02-01', '2027-02-05')]
    expect(withoutWeight(list).map((t) => t.id)).toEqual(['N']); expect(withoutWeight([A(), B({ weight: 5 }), task('N', '2027-02-01', '2027-02-05')])).toEqual([])
    expect(withoutWeight([{ ...A(), weight: 40 }, B({ weight: 60 }), task('G', '2027-02-01', '2027-02-05', { weight: 9 }), task('N', '2027-02-01', '2027-02-05', kid)])).toEqual([])
  })
})

describe('ścieżka krytyczna', () => {
  const net = (o: Partial<Record<string, Partial<Task>>> = {}) => [ // A → B → D oraz krótsza gałąź A → C → D
    { ...A(), ...o.A }, B({ links: [fs('A')], ...o.B }), task('C', '2027-02-08', '2027-02-10', { links: [fs('A')], ...o.C }), task('D', '2027-02-22', '2027-02-26', { links: [fs('B'), fs('C')], ...o.D }),
  ]
  it('wybiera najdłuższą gałąź i podaje zapas pozostałych', () => {
    const c = criticalPath(net(), '2027-02-01')!
    expect(c).toMatchObject({ basis: 'powiazania', finish: '2027-02-26', delay: 0, loose: 0 })
    expect(c.path.map((s) => s.task.id)).toEqual(['A', 'B', 'D']); expect(c.slack.get('C')).toBe(7); expect([...c.ids].sort()).toEqual(['A', 'B', 'D'])
  })
  it('spóźnione zadanie przesuwa koniec o dni robocze', () => {
    const c = criticalPath(net({ A: { progress: 40 } }), '2027-02-08')! // zostały 3 dni pracy, miało być gotowe 5.02
    expect(c.path[0]).toMatchObject({ delay: 3, finish: '2027-02-10', start: '2027-02-01' }); expect(c).toMatchObject({ delay: 3, finish: '2027-03-03', planned: '2027-02-26' })
    expect(c.path[1]).toMatchObject({ start: '2027-02-11', finish: '2027-02-24' })
  })
  it('opóźnienie krótsze od zapasu nie rusza końca, a dłuższe zmienia ścieżkę', () => {
    const ok = criticalPath(net({ A: { progress: 100 }, B: { progress: 50 } }), '2027-02-15')! // C powinno być już gotowe, a nie ruszyło
    expect(ok).toMatchObject({ delay: 0 }); expect(ok.path.map((s) => s.task.id)).toEqual(['B', 'D']); expect(ok.slack.get('C')).toBe(2)
    const bad = criticalPath(net({ A: { progress: 100 }, B: { progress: 100 } }), '2027-02-22')!
    expect(bad).toMatchObject({ delay: 3, finish: '2027-03-03' }); expect(bad.path.map((s) => s.task.id)).toEqual(['C', 'D'])
  })
  it('uwzględnia odstęp i zależność start-start', () => {
    const c = criticalPath([{ ...A(), progress: 0 }, B({ links: [{ id: 'A', t: 'SS', lag: 2 }] })], '2027-02-10')!
    expect(c.path.map((s) => [s.task.id, s.delay])).toEqual([['A', 7], ['B', 4]].slice(0, 2)) // A rusza 7 dni później, B miało 3 dni zapasu
  })
  it('bez powiązań szacuje z dat i mówi o tym', () => {
    const c = criticalPath([A(), B(), task('X', '2027-02-08', '2027-02-09')], '2027-02-01')!
    expect(c.basis).toBe('daty'); expect(c.path.map((s) => s.task.id)).toEqual(['A', 'B'])
  })
  it('powiązanie z grupą obejmuje zadania w środku, a pętla nie zawiesza obliczeń', () => {
    const g = [task('G', '2027-02-01', '2027-02-05', { is_summary: true }), { ...A(), outline_level: 2 }, B({ links: [fs('G')] })]
    expect(criticalPath(g, '2027-02-01')!.path.map((s) => s.task.id)).toEqual(['A', 'B'])
    const loop = [{ ...A(), links: [fs('B')] }, B({ links: [fs('A')] })]
    expect(criticalPath(loop, '2027-02-01')).toBeTruthy(); expect(dependsOn(loop, 'B', 'A')).toBe(true); expect(dependsOn([A(), B()], 'B', 'A')).toBe(false)
  })
  it('gdy wszystko zrobione, ścieżka jest pusta', () => { expect(criticalPath([{ ...A(), progress: 100 }], '2027-03-01')).toMatchObject({ path: [], delay: 0 }); expect(criticalPath([], '2027-03-01')).toBeNull() })
  it('duży harmonogram liczy szybko', () => {
    const many = Array.from({ length: 600 }, (_, i) => task('t' + i, `2027-0${1 + (i % 9)}-05`, `2027-0${1 + (i % 9)}-20`)), t0 = Date.now()
    criticalPath(many, '2027-03-01'); computeProgress(many, '2027-03-01'); expect(Date.now() - t0).toBeLessThan(700)
  })
})

describe('poprzedniki z plików', () => {
  it('czyta zapis polski i angielski', () => {
    expect(parsePredecessors('3')).toEqual([{ ref: '3', t: 'FS', lag: 0 }])
    expect(parsePredecessors('3ZR+2 dni;1.2RR-1; 7ZZ+1,6 tyg.')).toEqual([{ ref: '3', t: 'FS', lag: 2 }, { ref: '1.2', t: 'SS', lag: -1 }, { ref: '7', t: 'FF', lag: 8 }])
    expect(parsePredecessors('4FS+3 days, 5SS')).toEqual([{ ref: '4', t: 'FS', lag: 3 }, { ref: '5', t: 'SS', lag: 0 }]); expect(parsePredecessors('brak')).toEqual([])
  })
  const xml = (links: string, progress = 10) => `<?xml version="1.0"?><Project xmlns="http://schemas.microsoft.com/project"><MinutesPerDay>480</MinutesPerDay><Tasks>
<Task><UID>7</UID><Name>Fundamenty</Name><Start>2027-02-01T08:00:00</Start><Finish>2027-02-05T16:00:00</Finish><PercentComplete>${progress}</PercentComplete><OutlineLevel>1</OutlineLevel></Task>
<Task><UID>9</UID><Name>Konstrukcja</Name><Start>2027-02-10T08:00:00</Start><Finish>2027-02-19T16:00:00</Finish><OutlineLevel>1</OutlineLevel>${links}</Task></Tasks></Project>`
  const LINK = '<PredecessorLink><PredecessorUID>7</PredecessorUID><Type>1</Type><CrossProject>0</CrossProject><LinkLag>9600</LinkLag><LagFormat>7</LagFormat></PredecessorLink>'
  it('MS Project: rodzaj zależności i odstęp, a potem nasze identyfikatory', () => {
    const s = mergeSchedule([], parseMsProject(xml(LINK)), 'p').save
    expect(s[1].links).toEqual([{ id: s[0].id, t: 'FS', lag: 2 }]); expect(s[0]).not.toHaveProperty('preds')
  })
  it('ponowne wczytanie zostawia wagi, wpisane wykonanie i ręczne powiązania', () => {
    const s = mergeSchedule([], parseMsProject(xml('')), 'p').save, mine = [{ ...s[0], weight: 40, progress: 80, progress_on: '2027-02-03' }, { ...s[1], links: [fs(s[0].id)] }]
    const again = mergeSchedule(mine, parseMsProject(xml('', 20)), 'p').save
    expect(again[0]).toMatchObject({ weight: 40, progress: 80, progress_on: '2027-02-03' }); expect(again[1].links).toEqual([fs(s[0].id)])
    expect(mergeSchedule(mine, parseMsProject(xml(LINK, 20)), 'p', true).save).toMatchObject([{ weight: 40, progress: 20, progress_on: null }, { links: [{ id: s[0].id, lag: 2 }] }])
  })
})

describe('zestawienia faktur', () => {
  const con = { id: 'c1', number: 'PW/1', subject: 'Dach', direction: 'koszt', kind: 'umowa', status: 'podpisana', currency: 'PLN', confirmed: true, parent_id: null, company_id: 'A', value_net: 100000, start_date: null, created_at: '1' } as unknown as Contract
  const inv = (number: string, net: number, o: Partial<Invoice> = {}) => ({ id: number, number, direction: 'koszt', currency: 'PLN', kind: 'VAT', status: 'zgodna', net, vat: net * 0.23, gross: net * 1.23, contract_id: 'c1', issue_date: '2026-02-01', due_date: null, created_at: '1', seller_nip: '1111111111', seller_name: 'Alfa', buyer_name: 'My', buyer_nip: null, ksef_number: null, note: null, ...o }) as Invoice
  const ctx = { author: 'Test', filter: 'luty 2026' }, list = [inv('F2', 200.1), inv('F1', 100.2, { issue_date: '2026-01-05' }), inv('E1', 50, { currency: 'EUR', contract_id: null, seller_name: 'Beta', seller_nip: '2' }), inv('S1', 900, { direction: 'przychod' })]
  it('lista: osobno koszty i sprzedaż, sumy w każdej walucie', () => {
    const s = invoicesStatement(list, [con], ctx)
    expect(s.xlsx.map((t) => t.name)).toEqual(['Faktury kosztowe', 'Faktury kosztowe według firm', 'Faktury sprzedażowe'])
    expect(s.xlsx[0].rows.map((r) => r.c[0])).toEqual(['F1', 'E1', 'F2', 'Razem', 'Razem EUR']); expect(s.pdf[0].rows[3].c[6]).toBe(300.3)
    expect(s.xlsx[1].rows.map((r) => [r.c[0], r.c[4]])).toEqual([['Alfa', 300.3], ['Beta', 50], ['Razem', 300.3], ['Razem EUR', 50]])
    for (const t of [...s.xlsx, ...s.pdf]) for (const r of t.rows) if (r.kind !== 'group') expect(r.c.length).toBe(t.cols.length)
  })
  it('rozliczenie: podsumowanie zgadza się z ekranem', () => {
    const p = settle('koszt', [con], [inv('F1', 40000)], [{ id: 'A', name: 'Alfa', nip: '1111111111' } as Company]), s = settlementStatement(p, 'koszt', ctx)
    expect(s.xlsx[0].rows[0].c).toEqual(['Alfa', '1111111111', 100000, 40000, 40, 60000, 60, null]); expect(s.xlsx[1].rows[0].c.length).toBe(s.xlsx[1].cols.length)
    expect(s.pdf[1].rows[0].kind).toBe('group')
  })
  it('Excel dostaje prawdziwe liczby i formułę sumy', async () => {
    const PizZip = (await import('pizzip')).default, z = new PizZip(await (await statementXlsx(invoicesStatement(list.slice(0, 2), [con], ctx))).arrayBuffer()), sheet = z.file('xl/worksheets/sheet1.xml')!.asText()
    const plan = new PizZip(await (await statementXlsx(planStatement([{ p: { id: 'x', name: 'T1', planned_date: '2026-02-01', amount_net: 10 } as PlanRow, c: con, firm: 'Alfa' }], ctx))).arrayBuffer())
    expect(plan.file('xl/worksheets/sheet1.xml')!.asText()).not.toContain('NaN')
    expect(sheet).toContain('SUBTOTAL(109,H7:H8)'); expect(sheet).toContain('<v>300.3</v>'); expect(sheet).toMatch(/autoFilter ref="A6:/)
  })
})
