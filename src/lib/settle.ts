// Rozliczenie umów: ile wart jest kontrakt z aneksami, ile zafakturowano, ile zostało.
// Liczymy zawsze netto, bo w netto zapisana jest wartość umowy.
import { digits } from './ksef'
import { isSigned } from './scope'
import type { Company, Contract, Invoice } from './types'

export interface InvoiceStep { invoice: Invoice; /** udział w wartości umowy, % */ pct: number | null; /** ile zostało po tej fakturze */ left: number | null; leftPct: number | null }
export interface ContractSettle {
  contract: Contract; annexes: Contract[]; signed: boolean
  base: number; annexNet: number; total: number
  steps: InvoiceStep[]; billed: number; left: number; leftPct: number | null; billedPct: number | null
  /** faktury w innej walucie niż umowa: pokazujemy, ale nie dodajemy */
  foreign: Invoice[]
}
export interface PartySettle {
  key: string; name: string; nip: string | null; company: Company | null
  contracts: ContractSettle[]
  /** faktury tej firmy bez wskazanej umowy */
  loose: Invoice[]; looseNet: number
  /** tylko umowy podpisane */
  total: number; billed: number; left: number; leftPct: number | null; billedPct: number | null
  /** zafakturowano na umowach, które nie są podpisane */
  unsignedBilled: number
}

const cents = (n: number) => Math.round(n * 100) / 100
const pct = (part: number, whole: number) => (whole > 0 ? (part / whole) * 100 : null)
const netOf = (i: Invoice) => Number(i.net ?? 0)
const byDate = (a: Invoice, b: Invoice) => (a.issue_date ?? '9').localeCompare(b.issue_date ?? '9') || a.created_at.localeCompare(b.created_at)

export function settleContract(c: Contract, all: Contract[], invoices: Invoice[]): ContractSettle {
  const annexes = all.filter((a) => a.parent_id === c.id).sort((a, b) => a.created_at.localeCompare(b.created_at))
  const base = Number(c.value_net ?? 0), annexNet = cents(annexes.filter(isSigned).reduce((s, a) => s + Number(a.value_net ?? 0), 0)), total = cents(base + annexNet)
  const mine = invoices.filter((i) => i.contract_id === c.id || annexes.some((a) => a.id === i.contract_id)).sort(byDate)
  let billed = 0
  const steps: InvoiceStep[] = []
  for (const invoice of mine.filter((i) => i.currency === c.currency)) {
    billed = cents(billed + netOf(invoice))
    const left = c.value_net === null ? null : cents(total - billed)
    steps.push({ invoice, pct: pct(netOf(invoice), total), left, leftPct: left === null ? null : pct(left, total) })
  }
  const left = cents(total - billed)
  return { contract: c, annexes, signed: isSigned(c), base, annexNet, total, steps, billed, left, leftPct: pct(left, total), billedPct: pct(billed, total), foreign: mine.filter((i) => i.currency !== c.currency) }
}

const plain = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/sp(ółka|\.)?\s*z\s*o\.?\s*o\.?|\ss\.?\s?a\.?\s*$/g, '').replace(/[^\p{L}\d]+/gu, '')
/** Grupuje umowy i faktury według firmy: podwykonawcy (koszt) albo inwestorzy (przychód). */
export function settle(direction: 'koszt' | 'przychod', contracts: Contract[], invoices: Invoice[], companies: Company[]): PartySettle[] {
  const out = new Map<string, PartySettle>()
  const party = (company: Company | null, name: string, nip: string | null) => {
    const key = company?.id ?? (nip || plain(name) || '-')
    let p = out.get(key)
    if (!p) out.set(key, (p = { key, name: company?.name ?? (name || 'Bez wskazanej firmy'), nip: company?.nip ?? nip, company, contracts: [], loose: [], looseNet: 0, total: 0, billed: 0, left: 0, leftPct: null, billedPct: null, unsignedBilled: 0 }))
    return p
  }
  const own = contracts.filter((c) => c.direction === direction)
  // aneks, którego umowa zniknęła, liczymy jak osobną umowę, żeby kwota nie przepadła
  for (const c of own.filter((x) => !x.parent_id || !own.some((y) => y.id === x.parent_id))) party(companies.find((x) => x.id === c.company_id) ?? null, '', null).contracts.push(settleContract(c, own, invoices))
  const known = new Set(own.map((c) => c.id))
  for (const i of invoices.filter((x) => x.direction === direction && (!x.contract_id || !known.has(x.contract_id)))) {
    const nip = digits(direction === 'koszt' ? i.seller_nip : i.buyer_nip), name = (direction === 'koszt' ? i.seller_name : i.buyer_name) ?? ''
    party(companies.find((x) => (nip ? digits(x.nip) === nip : !!plain(name) && plain(x.name) === plain(name))) ?? null, name, nip || null).loose.push(i)
  }
  for (const p of out.values()) {
    const signed = p.contracts.filter((c) => c.signed && c.contract.currency === 'PLN'), sum = (f: (c: ContractSettle) => number) => cents(signed.reduce((s, c) => s + f(c), 0))
    p.total = sum((c) => c.total); p.billed = sum((c) => c.billed); p.left = cents(p.total - p.billed)
    p.leftPct = pct(p.left, p.total); p.billedPct = pct(p.billed, p.total)
    p.unsignedBilled = cents(p.contracts.filter((c) => !c.signed).reduce((s, c) => s + c.billed, 0))
    p.loose.sort(byDate); p.looseNet = cents(p.loose.filter((i) => i.currency === 'PLN').reduce((s, i) => s + netOf(i), 0))
    p.contracts.sort((a, b) => Number(b.signed) - Number(a.signed) || (a.contract.start_date ?? '9').localeCompare(b.contract.start_date ?? '9'))
  }
  return [...out.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'pl'))
}
/** 34 → „34%”, 0,4 → „0,4%”, 99,97 → „99,9%” (nie zaokrąglamy do pełnych 100, dopóki coś zostało). */
export function pctText(n: number | null): string {
  if (n === null) return '–'
  const a = Math.abs(n)
  const r = a > 0 && a < 1 ? Math.max(0.1, Math.floor(a * 10) / 10) : a > 99 && a < 100 ? Math.floor(a * 10) / 10 : Math.round(a)
  return `${n < 0 ? '-' : ''}${String(r).replace('.', ',')}%`
}
