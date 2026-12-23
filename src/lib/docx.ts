// Generator umów: wzór to zwykły plik Word (.docx), w którym miejsca do
// uzupełnienia są wpisane w podwójnych klamrach, np. {{wykonawca_nazwa}}.
import Docxtemplater from 'docxtemplater'
import PizZip from 'pizzip'
import { addDays, diffDays, fmt, money } from './dates'
import { slownie } from './slownie'
import type { Company, Contract, OrgSettings, Project } from './types'

const make = (buf: ArrayBuffer) => new Docxtemplater(new PizZip(buf), { delimiters: { start: '{{', end: '}}' }, paragraphLoop: true, linebreaks: true, nullGetter: () => '…………' })
const explain = (e: unknown): Error => {
  const errs = (e as { properties?: { errors?: { properties?: { explanation?: string } }[] } }).properties?.errors
  return new Error(errs?.length ? 'We wzorze są błędnie wpisane pola: ' + errs.slice(0, 3).map((x) => x.properties?.explanation).join('; ') : 'Nie udało się odczytać pliku Word (.docx)')
}
export function templateFields(buf: ArrayBuffer): string[] {
  try {
    const doc = make(buf)
    const all = Object.keys(new PizZip(buf).files).filter((n) => /^word\/(document|header\d*|footer\d*)\.xml$/.test(n)).map((n) => doc.getFullText(n)).join('\n')
    return [...new Set([...all.matchAll(/\{\{\s*([^{}#/^]+?)\s*\}\}/g)].map((m) => m[1]))]
  } catch (e) { throw explain(e) }
}
export function fillTemplate(buf: ArrayBuffer, values: Record<string, string>): Blob {
  try {
    const doc = make(buf)
    const clean = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== ''))
    doc.render(clean)
    return new Blob([doc.toArrayBuffer()], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })
  } catch (e) { throw explain(e) }
}
export function docxText(buf: ArrayBuffer): string {
  const xml = new PizZip(buf).file('word/document.xml')?.asText() ?? ''
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  return [...doc.getElementsByTagName('w:p')].map((p) => [...p.getElementsByTagName('*')].map((n) => (n.nodeName === 'w:t' ? n.textContent : n.nodeName === 'w:tab' ? '\t' : n.nodeName === 'w:br' ? '\n' : '')).join('')).join('\n').trim()
}

/** Pola, które aplikacja uzupełnia sama z ewidencji. */
export const KNOWN_FIELDS: Record<string, string> = {
  numer_umowy: 'Numer umowy', data_umowy: 'Data zawarcia', przedmiot: 'Przedmiot umowy', branza: 'Branża',
  zamawiajacy_nazwa: 'Nasza firma', zamawiajacy_nip: 'Nasz NIP', zamawiajacy_adres: 'Nasz adres',
  wykonawca_nazwa: 'Kontrahent', wykonawca_nip: 'NIP kontrahenta', wykonawca_adres: 'Adres kontrahenta', wykonawca_reprezentant: 'Reprezentant kontrahenta',
  inwestycja_nazwa: 'Nazwa inwestycji', inwestycja_adres: 'Adres inwestycji', inwestor: 'Inwestor',
  inwestycja_dzialki: 'Działki i obręb', inwestycja_obiekt: 'Rodzaj obiektu', umowa_inwestor_numer: 'Numer umowy z inwestorem', pozwolenie_numer: 'Pozwolenie na budowę', pozwolenie_data: 'Data pozwolenia', dziennik_budowy: 'Dziennik budowy',
  wartosc_netto: 'Wartość netto', wartosc_netto_slownie: 'Wartość netto słownie', stawka_vat: 'Stawka VAT', wartosc_brutto: 'Wartość brutto', wartosc_brutto_slownie: 'Wartość brutto słownie',
  data_rozpoczecia: 'Data rozpoczęcia', data_zakonczenia: 'Data zakończenia', kaucja_procent: 'Kaucja (%)', termin_platnosci_dni: 'Termin płatności (dni)',
}
export function knownValues(c: Partial<Contract>, co: Company | undefined, p: Project | undefined, org: OrgSettings | undefined): Record<string, string> {
  const net = c.value_net ?? null, gross = net === null ? null : Math.round(net * (100 + Number(c.vat_rate ?? 23))) / 100
  const v = (x: string | number | null | undefined) => (x === null || x === undefined ? '' : String(x))
  const d = (x: string | null | undefined) => (x ? fmt(x) + ' r.' : '')
  return {
    numer_umowy: v(c.number), data_umowy: d(c.signed_date), przedmiot: v(c.subject), branza: v(c.branch),
    zamawiajacy_nazwa: v(org?.name), zamawiajacy_nip: v(org?.nip), zamawiajacy_adres: v(org?.address),
    wykonawca_nazwa: v(co?.name), wykonawca_nip: v(co?.nip), wykonawca_adres: v(co?.address), wykonawca_reprezentant: v(co?.representative),
    inwestycja_nazwa: v(p?.name), inwestycja_adres: v(p?.address), inwestor: v(p?.client_name),
    inwestycja_dzialki: v(p?.details?.plots), inwestycja_obiekt: v(p?.details?.object), umowa_inwestor_numer: v(p?.details?.contract_no), pozwolenie_numer: v(p?.details?.permit_no), pozwolenie_data: d(p?.details?.permit_date), dziennik_budowy: v(p?.details?.journal_no),
    wartosc_netto: net === null ? '' : money(net), wartosc_netto_slownie: net === null ? '' : slownie(net), stawka_vat: `${Number(c.vat_rate ?? 23)}%`,
    wartosc_brutto: gross === null ? '' : money(gross), wartosc_brutto_slownie: gross === null ? '' : slownie(gross),
    data_rozpoczecia: d(c.start_date), data_zakonczenia: d(c.end_date), kaucja_procent: v(c.retention_pct), termin_platnosci_dni: v(c.payment_days),
  }
}
/** Dzieli wartość umowy na równe transze miesięczne (ostatnia wyrównuje grosze). */
export function monthlyPlan(value: number, from: string, to: string): { name: string; planned_date: string; amount_net: number }[] {
  const dates: string[] = []
  for (let d = from; ;) {
    const [y, m] = d.split('-').map(Number)
    const end = addDays(m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`, -1)
    if (diffDays(end, to) >= 0) { dates.push(to); break }
    dates.push(end)
    d = addDays(end, 1)
  }
  const part = Math.floor((value / dates.length) * 100) / 100
  return dates.map((planned_date, i) => ({ name: `Transza ${i + 1}/${dates.length}`, planned_date, amount_net: i === dates.length - 1 ? Math.round((value - part * (dates.length - 1)) * 100) / 100 : part }))
}
