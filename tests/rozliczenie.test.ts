// Rozliczenie podwykonawców: wartość z aneksami, faktury po kolei, ile zostało.
import { describe, expect, it } from 'vitest'
import { pctText, settle } from '../src/lib/settle'
import type { Company, Contract, Invoice } from '../src/lib/types'

const firm = (id: string, name: string, nip: string | null) => ({ id, name, nip }) as Company
const con = (id: string, o: Partial<Contract>) => ({ id, direction: 'koszt', kind: 'umowa', status: 'podpisana', currency: 'PLN', confirmed: true, parent_id: null, company_id: 'A', value_net: 100000, start_date: null, created_at: '2026-01-01', ...o }) as Contract
const inv = (id: string, net: number, o: Partial<Invoice> = {}) => ({ id, number: id, direction: 'koszt', currency: 'PLN', kind: 'VAT', net, contract_id: 'c1', issue_date: '2026-02-01', created_at: '2026-02-01', seller_nip: null, seller_name: null, ...o }) as Invoice
const FIRMS = [firm('A', 'Alfa Sp. z o.o.', '1111111111'), firm('B', 'Beta S.A.', '2222222222')]

describe('rozliczenie umów', () => {
  it('liczy resztę po każdej fakturze, z podpisanym aneksem i korektą', () => {
    const [p] = settle('koszt', [con('c1', {}), con('a1', { kind: 'aneks', parent_id: 'c1', value_net: 20000 }), con('a2', { kind: 'aneks', parent_id: 'c1', value_net: 50000, status: 'wyslana' })],
      [inv('F2', 30000, { issue_date: '2026-03-01' }), inv('F1', 60000), inv('K1', -6000, { kind: 'KOR', issue_date: '2026-03-15' })], FIRMS)
    expect(p).toMatchObject({ name: 'Alfa Sp. z o.o.', total: 120000, billed: 84000, left: 36000, leftPct: 30, billedPct: 70 })
    expect(p.contracts[0].steps.map((s) => [s.invoice.id, s.left, s.leftPct])).toEqual([['F1', 60000, 50], ['F2', 30000, 25], ['K1', 36000, 30]])
  })
  it('faktura do aneksu wchodzi do rozliczenia umowy', () => {
    const [p] = settle('koszt', [con('c1', {}), con('a1', { kind: 'aneks', parent_id: 'c1', value_net: 10000 })], [inv('F1', 110000, { contract_id: 'a1' })], FIRMS)
    expect(p).toMatchObject({ total: 110000, billed: 110000, left: 0, leftPct: 0 })
  })
  it('umowy niepodpisane i niezatwierdzone wpisy Claude nie wchodzą do sum', () => {
    const [p] = settle('koszt', [con('c1', { status: 'wyslana' }), con('c2', { confirmed: false, value_net: 500 }), con('c3', { value_net: 1000 })], [inv('F1', 40000), inv('F3', 250, { contract_id: 'c3' })], FIRMS)
    expect(p).toMatchObject({ total: 1000, billed: 250, left: 750, leftPct: 75, unsignedBilled: 40000 })
    expect(p.contracts.map((c) => c.signed)).toEqual([true, false, false])
  })
  it('faktury bez umowy przypisuje do firmy po NIP albo nazwie, nieznaną firmę pokazuje osobno', () => {
    const r = settle('koszt', [con('c1', {})], [inv('L1', 10, { contract_id: null, seller_nip: '111-111-11-11' }), inv('L2', 20, { contract_id: null, seller_name: 'BETA SA' }), inv('L3', 30, { contract_id: null, seller_name: 'Gamma', seller_nip: '3333333333' }), inv('S', 99, { direction: 'przychod', contract_id: null })], FIRMS)
    expect(r.map((p) => [p.name, p.looseNet])).toEqual([['Alfa Sp. z o.o.', 10], ['Beta S.A.', 20], ['Gamma', 30]])
    expect(r[0].billed).toBe(0)
  })
  it('przekroczenie umowy i inna waluta', () => {
    const [p] = settle('koszt', [con('c1', {})], [inv('F1', 130000), inv('E1', 5000, { currency: 'EUR' })], FIRMS)
    expect(p).toMatchObject({ left: -30000, leftPct: -30 }); expect(p.contracts[0].foreign).toHaveLength(1)
  })
  it('procenty nie udają zera ani pełnej setki', () => {
    expect([pctText(null), pctText(0), pctText(0.04), pctText(0.46), pctText(34.4), pctText(99.96), pctText(100), pctText(-30)]).toEqual(['–', '0%', '0,1%', '0,4%', '34%', '99,9%', '100%', '-30%'])
  })
})
