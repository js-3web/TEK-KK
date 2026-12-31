// Przenoszenie listy firm plikiem, np. do programu JS-Gwarancje i z powrotem.
// Najpierw powstaje plan (co dojdzie, co się zmieni, czego nie wczytamy),
// a dopiero po jego zatwierdzeniu dane trafiają do bazy.
import { csvText } from './csv'
import { ext } from './files'
import { plain, readTable, toText, type Cell } from './importers'
import { digits, nipValid } from './ksef'
import type { Company } from './types'

/** Pola w kolejności i pod nazwami kolumn, których używa JS-Gwarancje. */
export const FIRM_COLS = [['name', 'Nazwa'], ['nip', 'NIP'], ['address', 'Adres'], ['representative', 'Reprezentant'], ['contact_person', 'Osoba kontaktowa'], ['email', 'E-mail'], ['phone', 'Telefon'], ['branch', 'Branża'], ['note', 'Uwagi']] as const
export type FirmField = (typeof FIRM_COLS)[number][0]
export type FirmData = Record<FirmField, string | null>
export const FIRM_LABEL = Object.fromEntries(FIRM_COLS) as Record<FirmField, string>
const FIELDS = FIRM_COLS.map(([k]) => k)
const dataOf = (c: Company): FirmData => Object.fromEntries(FIELDS.map((k) => [k, c[k] || null])) as FirmData

export const firmsCsv = (list: Company[]) => csvText(FIRM_COLS.map(([, l]) => l), list.map((c) => FIELDS.map((k) => (k === 'nip' ? digits(c.nip) : c[k]))))

// ---------- odczyt pliku ----------
/** pos: która to firma w pliku, licząc od 1. */
export interface FileFirm { pos: number; data: FirmData; warn: string[] }
export interface FirmFile { rows: FileFirm[]; /** kolumny, których TEK-KK nie ma */ ignored: string[] }

export async function readFirms(file: File): Promise<FirmFile> {
  if (ext(file.name) === 'json') return firmsFromJson(await file.text())
  if (!['csv', 'txt', 'xlsx'].includes(ext(file.name))) throw new Error('Wczytasz plik .csv, .xlsx albo .json')
  return firmsFromTable(await readTable(file))
}
export function firmsFromJson(text: string): FirmFile {
  let j: unknown
  try { j = JSON.parse(text.replace(/^\ufeff/, '')) } catch { throw new Error('To nie jest poprawny plik JSON') }
  const list = Array.isArray(j) ? j : (j as { companies?: unknown } | null)?.companies
  if (!Array.isArray(list)) throw new Error('W pliku JSON nie ma listy „companies”')
  return collect(list.map((x) => (k) => { const v = (x as Record<string, unknown> | null)?.[k]; return typeof v === 'string' || typeof v === 'number' ? v : null }), [])
}
export function firmsFromTable(table: Cell[][]): FirmFile {
  const key = (s: string) => plain(s).replace(/[^a-z]/g, ''), head = (table[0] ?? []).map(toText)
  const at = Object.fromEntries(FIRM_COLS.map(([k, l]) => [k, head.findIndex((h) => key(h) === key(l) || h === k)])) as Record<FirmField, number>
  if (at.name < 0) throw new Error('W pierwszym wierszu pliku nie ma kolumny „Nazwa”. Potrzebny jest plik z eksportu TEK-KK albo JS-Gwarancje')
  return collect(table.slice(1).map((r) => (k) => (at[k] < 0 ? null : r[at[k]])), head.filter((h, i) => h && !Object.values(at).includes(i)))
}
function collect(list: ((k: FirmField) => Cell | undefined)[], ignored: string[]): FirmFile {
  const rows: FileFirm[] = []
  for (const get of list) {
    const warn: string[] = []
    const data = Object.fromEntries(FIELDS.map((k) => {
      // apostrof przed „=” lub „+” dokłada eksport, żeby Excel nie wziął tekstu za formułę
      const v = toText(get(k)).replace(/^'(?=[=+@-])/, '').trim()
      if (k === 'phone' && /^\d+([.,]\d+)?E\+?\d+$/i.test(v)) { warn.push(`Telefon zepsuty przez Excela (${v}), pomijam go.`); return [k, null] }
      return [k, (k === 'nip' ? v.replace(/^PL/i, '').replace(/[\s-]/g, '') : k === 'note' ? v : v.replace(/\s+/g, ' ')) || null]
    })) as FirmData
    if (Object.values(data).some(Boolean) || warn.length) rows.push({ pos: rows.length + 1, data, warn })
  }
  if (!rows.length) throw new Error('W pliku nie ma żadnej firmy')
  return { rows, ignored }
}

// ---------- plan ----------
export interface NewFirm extends FileFirm { /** podobna firma już jest, więc domyślnie nie dodajemy */ doubt: boolean }
export interface FirmDiff { field: FirmField; now: string | null; file: string }
export interface ChangedFirm { pos: number; id: string; now: FirmData; confirmed: boolean; diffs: FirmDiff[]; warn: string[] }
export interface FirmPlan { add: NewFirm[]; change: ChangedFirm[]; same: { pos: number; name: string }[]; bad: { pos: number; name: string; why: string }[] }

const LEGAL: [RegExp, string][] = [[/spolka z ograniczona odpowiedzialnoscia|sp(olka|\.)? ?z ?o\. ?o\.?|sp\.? ?z ?oo\b/g, ' spzoo'], [/spolka komandytowo-akcyjna/g, ' ska'], [/spolka akcyjna/g, ' sa'], [/spolka komandytowa/g, ' spk'], [/spolka jawna/g, ' spj'], [/spolka cywilna/g, ' sc']]
/** „Beton Spółka z ograniczoną odpowiedzialnością” i „BETON Sp. z o.o.” to ta sama nazwa. */
export const nameKey = (s: string | null) => LEGAL.reduce((t, [re, x]) => t.replace(re, x), plain(s ?? '')).replace(/[^\p{L}\d]+/gu, '')
/** Nazwa bez formy prawnej, tylko do ostrzeżeń o podobnych firmach. */
const looseKey = (s: string | null) => nameKey(LEGAL.reduce((t, [re]) => t.replace(re, ' '), plain(s ?? '')).replace(/ (s\. ?a\.?|sa|sp\. ?k\.?|spk|sp\. ?j\.?|spj|s\. ?c\.?|sc|p\. ?s\. ?a\.?|psa)(?= |$)/g, ' ')) || nameKey(s)
const phone = (s: string) => digits(s).replace(/^(00)?48(?=\d{9}$)/, '')
const equal = (k: FirmField, a: string, b: string) => (k === 'nip' ? digits(a) === digits(b) : k === 'phone' ? phone(a) === phone(b) && !!phone(a) || a === b : k === 'email' ? a.toLowerCase() === b.toLowerCase() : a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim())
const nipText = (c: Company) => (digits(c.nip) ? `NIP ${digits(c.nip)}` : 'bez NIP')

export function planFirms(rows: FileFirm[], companies: Company[]): FirmPlan {
  const plan: FirmPlan = { add: [], change: [], same: [], bad: [] }
  const base = companies.map((c) => ({ c, nip: digits(c.nip), key: nameKey(c.name), loose: looseKey(c.name) })), having = (f: (x: (typeof base)[number]) => boolean) => base.filter(f).map((x) => x.c)
  const taken = new Map<string, number>(), nips = new Map<string, number>(), names = new Map<string, number>()
  const bad = (r: FileFirm, why: string) => plan.bad.push({ pos: r.pos, name: r.data.name ?? 'Bez nazwy', why })
  const match = (r: FileFirm, c: Company, warn: string[] = []) => {
    taken.set(c.id, r.pos)
    const diffs = FIELDS.flatMap((field): FirmDiff[] => { const file = r.data[field], now = c[field] || null; return !file || (now && equal(field, now, file)) ? [] : [{ field, now, file }] })
    if (diffs.length) plan.change.push({ pos: r.pos, id: c.id, now: dataOf(c), confirmed: c.confirmed !== false, diffs, warn: [...warn, ...r.warn] })
    else plan.same.push({ pos: r.pos, name: c.name })
  }
  // 1. NIP rozstrzyga, więc firmy dopasowane po NIP zajmują swoje miejsca jako pierwsze
  const rest: FileFirm[] = []
  for (const r of rows) {
    const nip = r.data.nip
    if (!nip) { rest.push(r); continue }
    if (!/^[1-9]\d{9}$/.test(nip) || !nipValid(nip)) { bad(r, `NIP „${nip}” jest błędny: ${!/^\d{10}$/.test(nip) ? 'powinien mieć 10 cyfr' : nip[0] === '0' ? 'nie zaczyna się od zera' : 'nie zgadza się cyfra kontrolna'}. Popraw go w pliku albo zostaw puste pole.`); continue }
    if (nips.has(nip)) { bad(r, `Ten sam NIP ma pozycja ${nips.get(nip)}, wczytuję tylko ją.`); continue }
    nips.set(nip, r.pos)
    if (r.data.name) names.set(nameKey(r.data.name), r.pos)
    const found = having((x) => x.nip === nip)
    if (found.length > 1) bad(r, `W TEK-KK są ${found.length} firmy z tym NIP: ${found.map((c) => c.name).join(', ')}. Najpierw zostaw tam jedną.`)
    else if (found.length) match(r, found[0])
    else rest.push(r)
  }
  // 2. Bez pary po NIP: nazwa, ale tylko gdy NIP brakuje po którejś stronie. Dwa różne NIP-y to dwie firmy.
  for (const r of rest.sort((a, b) => Number(!a.data.nip) - Number(!b.data.nip) || a.pos - b.pos)) {
    const { name, nip } = r.data, key = nameKey(name)
    if (!name) { bad(r, 'Brak nazwy firmy.'); continue }
    if (!nip) {
      if (names.has(key)) { bad(r, `Tę samą nazwę ma pozycja ${names.get(key)}, a tu brakuje NIP, żeby je odróżnić.`); continue }
      names.set(key, r.pos)
    }
    const found = having((x) => x.key === key && (!nip || (!x.nip && !taken.has(x.c.id))))
    if (found.length > 1) { bad(r, `W TEK-KK jest kilka firm o tej nazwie (${found.map(nipText).join(', ')}), a bez NIP nie wiem, o którą chodzi.`); continue }
    if (found.length && taken.has(found[0].id)) { bad(r, `Wskazuje tę samą firmę co pozycja ${taken.get(found[0].id)}, a brakuje NIP, żeby je odróżnić.`); continue }
    if (found.length) { match(r, found[0], [`Dopasowana po nazwie, bo NIP brakuje ${nip ? 'w TEK-KK' : digits(found[0].nip) ? 'w pliku' : 'po obu stronach'}. Sprawdź, czy to ta sama firma.`]); continue }
    const loose = looseKey(name), like = having((x) => x.loose === loose)
    plan.add.push({ ...r, doubt: like.length > 0, warn: [...(like.length ? [`W TEK-KK jest już podobna firma: ${like.map((c) => `${c.name}, ${nipText(c)}`).join('; ')}. Zaznacz, jeśli to naprawdę inna firma.`] : []), ...(nip ? [] : ['Bez NIP faktury nie połączą się same z umową.']), ...r.warn] })
  }
  for (const l of [plan.add, plan.change, plan.same, plan.bad]) l.sort((a, b) => a.pos - b.pos)
  return plan
}

// ---------- wybór i zapis ----------
/** Zaznaczenia w podglądzie: „3” to nowa firma z pozycji 3, „5:phone” to telefon z pliku dla firmy z pozycji 5. */
export type FirmPick = ReadonlySet<string>
export const pickKey = (pos: number, field?: FirmField) => (field ? `${pos}:${field}` : String(pos))
/** Na start: nowe firmy i puste pola tak, różnice nie (zostaje to, co jest w TEK-KK). */
export const defaultPick = (p: FirmPlan): FirmPick => new Set([...p.add.filter((r) => !r.doubt).map((r) => pickKey(r.pos)), ...p.change.flatMap((r) => r.diffs.filter((d) => !d.now).map((d) => pickKey(r.pos, d.field)))])
export function firmsToSave(p: FirmPlan, pick: FirmPick, newId: () => string = () => crypto.randomUUID()): { added: number; changed: number; rows: (FirmData & { id: string; name: string })[] } {
  const add = p.add.filter((r) => pick.has(pickKey(r.pos))).map((r) => ({ id: newId(), ...r.data, name: r.data.name! }))
  const change = p.change.map((r) => ({ r, take: r.diffs.filter((d) => pick.has(pickKey(r.pos, d.field))) })).filter((x) => x.take.length)
    .map(({ r, take }) => { const d = { ...r.now, ...Object.fromEntries(take.map((t) => [t.field, t.file])) } as FirmData; return { id: r.id, ...d, name: d.name! } })
  return { added: add.length, changed: change.length, rows: [...add, ...change] }
}
