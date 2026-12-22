// Daty trzymamy jako tekst RRRR-MM-DD, bez godzin i stref czasowych.
export const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
export const today = () => iso(new Date())
export const parse = (s: string) => { const [y, m, d] = s.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d) }
export const addDays = (s: string, n: number) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d) }
export const diffDays = (a: string, b: string) => Math.round((Date.UTC(...ymd(a)) - Date.UTC(...ymd(b))) / 864e5)
const ymd = (s: string): [number, number, number] => { const [y, m, d] = s.slice(0, 10).split('-').map(Number); return [y, m - 1, d] }

export const fmt = (s: string | null | undefined) => (s ? s.slice(0, 10).split('-').reverse().join('.') : '–')
export const fmtTime = (s: string | number | null | undefined) =>
  s ? new Date(s).toLocaleString('pl-PL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '–'
export const fmtAgo = (s: string | null | undefined) => {
  if (!s) return 'nigdy'
  const min = Math.round((Date.now() - new Date(s).getTime()) / 60000)
  if (min < 2) return 'przed chwilą'
  if (min < 60) return `${min} min temu`
  if (min < 24 * 60) return `${Math.round(min / 60)} godz. temu`
  return fmtTime(s)
}
export const money = (n: number | null | undefined, cur = 'PLN') =>
  n === null || n === undefined ? '–' : Number(n).toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: 'always' as unknown as boolean }) + (cur === 'PLN' ? ' zł' : ` ${cur}`)
export const qtyText = (n: number | null | undefined) => (n === null || n === undefined ? '' : Number(n).toLocaleString('pl-PL', { maximumFractionDigits: 3, useGrouping: 'always' as unknown as boolean }))
/** „12.01.2027 – 20.02.2027”, a gdy brakuje jednej daty: „od …” albo „do …”. */
export const fmtRange = (a: string | null | undefined, b: string | null | undefined) => (a && b ? `${fmt(a)} – ${fmt(b)}` : a ? `od ${fmt(a)}` : b ? `do ${fmt(b)}` : '')
export const MONTHS = ['styczeń', 'luty', 'marzec', 'kwiecień', 'maj', 'czerwiec', 'lipiec', 'sierpień', 'wrzesień', 'październik', 'listopad', 'grudzień']

/** Niedziela wielkanocna, algorytm Meeusa/Jonesa/Butchera. */
export function easter(y: number): string {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25)
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1
  return iso(new Date(y, month - 1, day))
}
const cache = new Map<number, Map<string, string>>()
/** Dni ustawowo wolne w Polsce (Wigilia od 2025 r.). */
export function holidays(y: number): Map<string, string> {
  let m = cache.get(y)
  if (!m) {
    const e = easter(y)
    m = new Map([
      [`${y}-01-01`, 'Nowy Rok'], [`${y}-01-06`, 'Trzech Króli'], [e, 'Wielkanoc'], [addDays(e, 1), 'Poniedziałek Wielkanocny'],
      [`${y}-05-01`, 'Święto Pracy'], [`${y}-05-03`, 'Święto Konstytucji'], [addDays(e, 49), 'Zesłanie Ducha Świętego'], [addDays(e, 60), 'Boże Ciało'],
      [`${y}-08-15`, 'Wniebowzięcie NMP'], [`${y}-11-01`, 'Wszystkich Świętych'], [`${y}-11-11`, 'Święto Niepodległości'],
      [`${y}-12-25`, 'Boże Narodzenie'], [`${y}-12-26`, 'Drugi dzień świąt'],
    ])
    if (y >= 2025) m.set(`${y}-12-24`, 'Wigilia')
    cache.set(y, m)
  }
  return m
}
export const isWorkday = (s: string) => { const wd = parse(s).getDay(); return wd !== 0 && wd !== 6 && !holidays(Number(s.slice(0, 4))).has(s) }
export function workdays(from: string, to: string): number {
  let n = 0
  for (let d = from; d <= to; d = addDays(d, 1)) if (isWorkday(d)) n++
  return n
}
