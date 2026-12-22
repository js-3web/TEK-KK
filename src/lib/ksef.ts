// Odczyt faktury z pliku XML pobranego z KSeF (struktura FA(3), działa też z FA(2)).
// Nazwy pól wg broszury informacyjnej Ministerstwa Finansów o FA(3).
import type { Contract, Company, Invoice, PlanRow } from './types'

export const digits = (s: string | null | undefined) => (s ?? '').replace(/\D/g, '')
export function nipValid(nip: string): boolean {
  const d = digits(nip)
  if (d.length !== 10) return false
  const w = [6, 5, 7, 2, 3, 4, 5, 6, 7]
  return w.reduce((s, x, i) => s + x * Number(d[i]), 0) % 11 === Number(d[9])
}
const child = (el: Element | null | undefined, ...path: string[]): Element | null => {
  let cur: Element | null | undefined = el
  for (const name of path) cur = cur ? [...cur.children].find((c) => c.localName === name) : null
  return cur ?? null
}
const text = (el: Element | null | undefined, ...path: string[]) => child(el, ...path)?.textContent?.trim() || null
const num = (s: string | null) => (s === null ? 0 : Number(s.replace(',', '.')) || 0)

export type ParsedInvoice = Omit<Invoice, 'id' | 'created_at' | 'project_id' | 'contract_id' | 'status' | 'note' | 'file_path' | 'direction'>
export function parseKsef(xml: string, fileName = ''): ParsedInvoice {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length) throw new Error('To nie jest poprawny plik XML')
  const root = doc.documentElement
  const fa = child(root, 'Fa')
  if (root.localName !== 'Faktura' || !fa) throw new Error('To nie jest faktura w strukturze KSeF')
  const number = text(fa, 'P_2')
  if (!number) throw new Error('W pliku brakuje numeru faktury')
  const sum = (re: RegExp) => [...fa.children].filter((c) => re.test(c.localName)).reduce((s, c) => s + num(c.textContent), 0)
  const round = (n: number) => Math.round(n * 100) / 100
  const seller = child(root, 'Podmiot1', 'DaneIdentyfikacyjne')
  const buyer = child(root, 'Podmiot2', 'DaneIdentyfikacyjne')
  return {
    number,
    // numer KSeF nie jest częścią pliku XML, ale zwykle jest w jego nazwie
    ksef_number: fileName.match(/\d{10}-\d{8}-[0-9A-F]{6,12}-?[0-9A-F]{0,6}-[0-9A-F]{2}/i)?.[0] ?? null,
    kind: text(fa, 'RodzajFaktury') ?? 'VAT',
    issue_date: text(fa, 'P_1'),
    sale_date: text(fa, 'P_6'),
    due_date: text(fa, 'Platnosc', 'TerminPlatnosci', 'Termin'),
    seller_nip: text(seller, 'NIP'), seller_name: text(seller, 'Nazwa'),
    buyer_nip: text(buyer, 'NIP'), buyer_name: text(buyer, 'Nazwa'),
    net: round(sum(/^P_13_\d+(_\d+)?$/)), vat: round(sum(/^P_14_\d+$/)), gross: round(num(text(fa, 'P_15'))),
    currency: text(fa, 'KodWaluty') ?? 'PLN',
    corrected_number: text(fa, 'DaneFaKorygowanej', 'NrFaKorygowanej'),
    source: 'ksef',
  }
}

export interface Match { direction: 'koszt' | 'przychod'; contract: Contract | null; plan: PlanRow | null; reason: string }
/** Szuka umowy po NIP kontrahenta, a potem transzy o najbliższej kwocie. */
export function matchInvoice(inv: { seller_nip: string | null; buyer_nip: string | null; net: number | null; issue_date: string | null; corrected_number?: string | null }, ownNip: string, contracts: Contract[], companies: Company[], plan: PlanRow[], invoices: Invoice[]): Match {
  const own = digits(ownNip)
  const direction = own && digits(inv.seller_nip) === own ? 'przychod' : 'koszt'
  if (inv.corrected_number) {
    const src = invoices.find((i) => i.number === inv.corrected_number && digits(i.seller_nip) === digits(inv.seller_nip))
    const c = contracts.find((k) => k.id === src?.contract_id)
    if (c) return { direction, contract: c, plan: null, reason: `korekta do ${inv.corrected_number}` }
  }
  const other = digits(direction === 'przychod' ? inv.buyer_nip : inv.seller_nip)
  const ids = new Set(companies.filter((c) => other && digits(c.nip) === other).map((c) => c.id))
  const hits = contracts.filter((k) => k.direction === direction && k.company_id && ids.has(k.company_id) && k.kind !== 'aneks')
  const open = plan.filter((p) => !p.invoice_id && !p.skipped && hits.some((h) => h.id === p.contract_id))
  const near = open.map((p) => ({ p, d: Math.abs(p.amount_net - (inv.net ?? 0)) })).sort((a, b) => a.d - b.d || a.p.planned_date.localeCompare(b.p.planned_date))[0]
  if (near && near.d <= Math.max(1, Math.abs(inv.net ?? 0) * 0.02)) return { direction, contract: hits.find((h) => h.id === near.p.contract_id)!, plan: near.p, reason: 'NIP i kwota transzy' }
  if (hits.length === 1) return { direction, contract: hits[0], plan: null, reason: 'NIP kontrahenta' }
  return { direction, contract: null, plan: null, reason: hits.length ? `kilka umów z tym kontrahentem (${hits.length}), wybierz` : 'brak umowy z tym kontrahentem' }
}
/** Numer do porównania z księgowością: bez spacji i różnic w wielkości liter. */
export const normNumber = (s: string) => s.toUpperCase().replace(/[\s]/g, '').replace(/\\/g, '/')
