// Treść zestawień z zakładki Faktury: rozliczenie umów, lista faktur, plan transz.
import { fmt, money, today } from './dates'
import { CONTRACT_STATUS, INVOICE_STATUS } from './labels'
import { pctText, type PartySettle } from './settle'
import type { Statement, StCol, StRow, StTable } from './statement'
import type { Contract, Invoice, PlanRow, Project } from './types'

export interface StContext { project?: Project; author: string; /** opis użytych filtrów, pusty gdy wszystko */ filter: string }
const cents = (n: number) => Math.round(n * 100) / 100
const base = (c: StContext, title: string, file: string) => ({
  title, author: c.author, file: `${file}_${c.project?.code ?? 'projekt'}_${today()}`,
  meta: [['Projekt', [c.project?.name, c.project?.address].filter(Boolean).join(', ')], ['Stan na', fmt(today())], ['Zakres', c.filter || 'wszystko']] as [string, string][],
})
const contractLabel = (c?: Contract) => (c ? c.number || c.subject || 'Umowa bez numeru' : '')

/** Podwykonawcy albo inwestor: umowy, faktury po kolei i ile zostało. */
export function settlementStatement(rows: PartySettle[], dir: 'koszt' | 'przychod', ctx: StContext): Statement {
  const sum = (f: (p: PartySettle) => number) => cents(rows.reduce((s, p) => s + f(p), 0)), total = sum((p) => p.total), billed = sum((p) => p.billed), share = (n: number) => (total > 0 ? (n / total) * 100 : null)
  const outside = (p: PartySettle) => cents(p.looseNet + p.unsignedBilled)
  const summary = (nip: boolean): StTable => ({
    name: 'Podsumowanie',
    cols: [{ h: 'Firma', w: 38 }, ...(nip ? [{ h: 'NIP', w: 14 }] : []), { h: 'Umowy netto', t: 'money', w: 17, pw: 70 }, { h: 'Zafakturowano', t: 'money', w: 17, pw: 70 }, { h: '%', t: 'pct', w: 9, pw: 34 }, { h: 'Zostało', t: 'money', w: 17, pw: 70 }, { h: '%', t: 'pct', w: 9, pw: 34 }, { h: 'Poza umową', t: 'money', w: 17, pw: 58 }],
    rows: [...rows.map((p): StRow => ({ c: p.contracts.some((c) => c.signed) ? [p.name, ...(nip ? [p.nip] : []), p.total, p.billed, p.billedPct, p.left, p.leftPct, outside(p) || null] : [`${p.name} (${p.contracts.length ? 'umowa niepodpisana' : 'bez umowy'})`, ...(nip ? [p.nip] : []), null, null, null, null, null, outside(p) || null] })), { kind: 'sum', ...(nip ? { f: { 4: 'IF(C{r}=0,0,D{r}/C{r})', 6: 'IF(C{r}=0,0,F{r}/C{r})' } } : {}), c: ['Razem', ...(nip ? [null] : []), total, billed, share(billed), cents(total - billed), share(total - billed), sum(outside) || null] }],
  })
  const detail: StRow[] = rows.flatMap((p) => [
    ...p.contracts.flatMap((c): StRow[] => {
      const cur = c.contract.currency, priced = c.contract.value_net !== null
      return [{ kind: 'group', c: [`${p.name}, ${contractLabel(c.contract)}: ${priced ? `umowa ${money(c.total, cur)}, zafakturowano ${money(c.billed, cur)} (${pctText(c.billedPct)}), zostało ${money(c.left, cur)} (${pctText(c.leftPct)})` : 'bez wpisanej wartości'}${c.signed ? '' : ', niepodpisana, nie wchodzi do podsumowania'}`] },
        ...(c.steps.length ? c.steps.map((x): StRow => ({ c: [x.invoice.number, x.invoice.issue_date, x.invoice.net, x.pct, x.left, x.leftPct, INVOICE_STATUS[x.invoice.status]] })) : [{ c: ['Brak faktur'] }]),
        ...c.foreign.map((i): StRow => ({ c: [`${i.number} (${i.currency}, nie liczona)`, i.issue_date, i.net, null, null, null, INVOICE_STATUS[i.status]] }))]
    }),
    ...(p.loose.length ? [{ kind: 'group' as const, c: [`${p.name}: faktury bez wskazanej umowy`] }, ...p.loose.map((i): StRow => ({ c: [i.number + (i.currency === 'PLN' ? '' : ` (${i.currency})`), i.issue_date, i.net, null, null, null, INVOICE_STATUS[i.status]] }))] : []),
  ])
  const flat: StRow[] = rows.flatMap((p) => [
    ...p.contracts.flatMap((c) => {
      const b = [p.name, p.nip, c.contract.number, c.contract.subject, CONTRACT_STATUS[c.contract.status], c.contract.value_net === null ? null : c.total, c.contract.currency]
      const list = c.steps.map((x): StRow => ({ c: [...b, x.invoice.number, x.invoice.issue_date, x.invoice.net, x.pct, x.left, x.leftPct, INVOICE_STATUS[x.invoice.status]] }))
      return list.length ? list : [{ c: [...b, null, null, null, null, c.contract.value_net === null ? null : c.left, c.leftPct, null] }]
    }),
    ...[...p.contracts.flatMap((c) => c.foreign), ...p.loose].map((i): StRow => ({ c: [p.name, p.nip, i.contract_id ? 'inna waluta niż umowa' : 'bez umowy', null, null, null, i.currency, i.number, i.issue_date, i.net, null, null, null, INVOICE_STATUS[i.status]] })),
  ])
  return {
    ...base(ctx, dir === 'koszt' ? 'Rozliczenie podwykonawców' : 'Rozliczenie z inwestorem', dir === 'koszt' ? 'rozliczenie-podwykonawcow' : 'rozliczenie-inwestor'),
    note: 'Kwoty netto. „Zostało” oznacza kwotę jeszcze niezafakturowaną, a nie niezapłaconą. Podsumowanie obejmuje podpisane umowy w złotych razem z podpisanymi aneksami.',
    pdf: [summary(false), { name: 'Umowy i faktury', cols: [{ h: 'Faktura', w: 20 }, { h: 'Data', t: 'date', w: 12, pw: 52 }, { h: 'Netto', t: 'money', w: 16, pw: 76 }, { h: 'Część umowy', t: 'pct', w: 9, pw: 52 }, { h: 'Zostało po niej', t: 'money', w: 16, pw: 80 }, { h: '%', t: 'pct', w: 9, pw: 36 }, { h: 'Status', w: 16, pw: 66 }], rows: detail }],
    xlsx: [summary(true), { name: 'Umowy i faktury', cols: [{ h: 'Firma', w: 34 }, { h: 'NIP', w: 14 }, { h: 'Umowa', w: 18 }, { h: 'Przedmiot', w: 34 }, { h: 'Status umowy', w: 16 }, { h: 'Wartość z aneksami netto', t: 'money', w: 17 }, { h: 'Waluta', w: 8 }, { h: 'Faktura', w: 20 }, { h: 'Data faktury', t: 'date', w: 13 }, { h: 'Faktura netto', t: 'money', w: 16 }, { h: 'Część umowy', t: 'pct', w: 10 }, { h: 'Zostało po fakturze', t: 'money', w: 17 }, { h: 'Zostało %', t: 'pct', w: 10 }, { h: 'Status faktury', w: 16 }], rows: flat }],
  }
}

const party = (i: Invoice) => ({ name: (i.direction === 'koszt' ? i.seller_name : i.buyer_name) ?? '', nip: i.direction === 'koszt' ? i.seller_nip : i.buyer_nip })
export function invoicesStatement(invoices: Invoice[], contracts: Contract[], ctx: StContext): Statement {
  const list = [...invoices].sort((a, b) => (a.issue_date ?? '9').localeCompare(b.issue_date ?? '9') || a.number.localeCompare(b.number, 'pl', { numeric: true }))
  const foreign = list.some((i) => i.currency !== 'PLN'), add = (l: Invoice[], k: 'net' | 'vat' | 'gross') => cents(l.reduce((s, i) => s + Number(i[k] ?? 0), 0))
  const byCurrency = (l: Invoice[]) => [...new Set(l.map((i) => i.currency))].sort((a, b) => Number(b === 'PLN') - Number(a === 'PLN')).map((cur) => ({ cur, l: l.filter((i) => i.currency === cur) }))
  const name = (d: string) => (d === 'koszt' ? 'Faktury kosztowe' : 'Faktury sprzedażowe'), dirs = (['koszt', 'przychod'] as const).filter((d) => list.some((i) => i.direction === d))
  const cur: StCol[] = foreign ? [{ h: 'Waluta', w: 8, pw: 36 }] : []
  const firms = (d: string): StTable => {
    const g = new Map<string, Invoice[]>()
    for (const i of list.filter((x) => x.direction === d)) { const k = `${party(i).nip || party(i).name}|${i.currency}`; g.set(k, [...(g.get(k) ?? []), i]) }
    return {
      name: `${name(d)} według firm`, cols: [{ h: 'Firma', w: 38 }, { h: 'NIP', w: 14, pw: 70 }, { h: 'Faktur', t: 'int', w: 9, pw: 40 }, ...cur, { h: 'Netto', t: 'money', w: 17, pw: 84 }, { h: 'VAT', t: 'money', w: 16, pw: 78 }, { h: 'Brutto', t: 'money', w: 17, pw: 84 }],
      rows: [...[...g.values()].sort((a, b) => add(b, 'net') - add(a, 'net')).map((l): StRow => ({ c: [party(l[0]).name, party(l[0]).nip, l.length, ...(foreign ? [l[0].currency] : []), add(l, 'net'), add(l, 'vat'), add(l, 'gross')] })),
        ...byCurrency(list.filter((i) => i.direction === d)).map(({ cur, l }): StRow => ({ kind: 'sum', c: [cur === 'PLN' ? 'Razem' : `Razem ${cur}`, null, l.length, ...(foreign ? [cur] : []), add(l, 'net'), add(l, 'vat'), add(l, 'gross')] }))],
    }
  }
  const table = (d: string, excel: boolean): StTable => {
    const own = list.filter((i) => i.direction === d), text = (n: number) => Array.from({ length: n }, () => null)
    return {
      name: name(d),
      cols: [{ h: 'Numer', w: 22, pw: 92 }, { h: 'Kontrahent', w: 36 }, ...(excel ? [{ h: 'NIP', w: 14 }] : []), { h: 'Umowa', w: 22, pw: 96 }, { h: 'Wystawiona', t: 'date', w: 12, pw: 52 }, { h: 'Płatność', t: 'date', w: 12, pw: 52 }, ...cur, { h: 'Netto', t: 'money', w: 16, pw: 74 }, { h: 'VAT', t: 'money', w: 15, pw: 68 }, { h: 'Brutto', t: 'money', w: 16, pw: 74 }, { h: 'Status', w: 16, pw: 66 }, ...(excel ? [{ h: 'Numer KSeF', w: 40 }, { h: 'Uwagi', w: 34 }] : [])],
      rows: [...own.map((i): StRow => { const p = party(i), con = contractLabel(contracts.find((c) => c.id === i.contract_id)); return { c: [i.number, excel ? p.name : [p.name, p.nip && `NIP ${p.nip}`].filter(Boolean).join('\n'), ...(excel ? [p.nip] : []), con || (i.contract_id ? 'powiązana' : 'bez umowy'), i.issue_date, i.due_date, ...(foreign ? [i.currency] : []), i.net, i.vat, i.gross, INVOICE_STATUS[i.status], ...(excel ? [i.ksef_number, i.note] : [])] } }),
        ...byCurrency(own).map(({ cur, l }): StRow => ({ kind: 'sum', c: [cur === 'PLN' ? 'Razem' : `Razem ${cur}`, `faktur: ${l.length}`, ...text(excel ? 4 : 3), ...(foreign ? [cur] : []), add(l, 'net'), add(l, 'vat'), add(l, 'gross'), null, ...text(excel ? 2 : 0)] }))],
    }
  }
  const both = (excel: boolean) => dirs.flatMap((d) => { const f = firms(d); return [table(d, excel), ...(f.rows.length > 2 ? [f] : [])] })
  return { ...base(ctx, 'Zestawienie faktur', 'zestawienie-faktur'), landscape: true, pdf: both(false), xlsx: both(true) }
}

export function planStatement(rows: { p: PlanRow; c?: Contract; i?: Invoice; firm: string }[], ctx: StContext): Statement {
  const t = today(), cols: StCol[] = [{ h: 'Termin', t: 'date', w: 12, pw: 52 }, { h: 'Firma', w: 34 }, { h: 'Umowa', w: 22, pw: 90 }, { h: 'Transza', w: 24, pw: 84 }, { h: 'Netto', t: 'money', w: 16, pw: 76 }, { h: 'Faktura', w: 22, pw: 92 }]
  const table = (d: 'koszt' | 'przychod', name: string): StTable[] => { const l = rows.filter((r) => r.c?.direction === d); return l.length ? [{ name, cols, rows: [...l.map(({ p, c, i, firm }): StRow => ({ c: [p.planned_date, firm, contractLabel(c), p.name, Number(p.amount_net), i?.number ?? (p.planned_date < t ? 'BRAK' : 'oczekuje')] })), { kind: 'sum', c: ['Razem', null, null, null, cents(l.reduce((s, r) => s + Number(r.p.amount_net), 0)), null] }] }] : [] }
  const all = [...table('koszt', 'Od podwykonawców'), ...table('przychod', 'Do inwestora')]
  return { ...base(ctx, 'Plan transz', 'plan-transz'), pdf: all, xlsx: all }
}
