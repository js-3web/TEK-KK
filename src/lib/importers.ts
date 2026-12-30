// Wczytywanie harmonogramu (MS Project XML) i tabel (Excel, CSV).
import { iso } from './dates'
import { parseCsv } from './csv'
import { ext } from './files'
import type { LinkType, Task } from './types'

export type Cell = string | number | boolean | Date | null
export async function readTable(file: File): Promise<Cell[][]> {
  const e = ext(file.name)
  if (e === 'xlsx') {
    const { readSheet } = await import('read-excel-file/browser')
    const rows = (await readSheet(file)) as Cell[][]
    return rows.filter((r) => r.some((c) => c !== null && String(c).trim() !== ''))
  }
  if (e === 'csv' || e === 'txt') {
    const buf = await file.arrayBuffer()
    let t = new TextDecoder('utf-8').decode(buf)
    if (t.includes('\ufffd')) t = new TextDecoder('windows-1250').decode(buf)
    return parseCsv(t)
  }
  if (e === 'xls') throw new Error('Stary format .xls. Otwórz plik w Excelu i zapisz jako .xlsx')
  throw new Error('Wczytasz plik .xlsx albo .csv')
}

export function toDate(v: Cell | undefined): string | null {
  if (v === null || v === undefined || v === '') return null
  if (v instanceof Date) return iso(new Date(v.getUTCFullYear(), v.getUTCMonth(), v.getUTCDate()))
  if (typeof v === 'number') return v > 20000 && v < 80000 ? iso(new Date(1899, 11, 30 + Math.floor(v))) : null
  const s = String(v).trim()
  let m = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})/)
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`
  m = s.match(/(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/)
  if (!m) return null
  const y = m[3].length === 2 ? `20${m[3]}` : m[3]
  if (Number(m[2]) > 12) return null
  return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
}
export function toNumber(v: Cell | undefined): number | null {
  if (v === null || v === undefined || v === '') return null
  if (typeof v === 'number') return v
  let s = String(v).replace(/[^\d,.-]/g, '')
  if (s.includes(',') && s.includes('.')) s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '')
  else s = s.replace(',', '.')
  const n = parseFloat(s)
  return Number.isNaN(n) ? null : n
}
export const toText = (v: Cell | undefined): string => (v === null || v === undefined ? '' : v instanceof Date ? toDate(v) ?? '' : String(v).trim())

export interface FieldDef { key: string; label: string; words: string[]; required?: boolean }
/** Małe litery, bez polskich znaków i podwójnych odstępów: do porównywania. */
export const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l').replace(/\s+/g, ' ').trim()
/** Znajduje wiersz nagłówka i zgaduje, która kolumna jest czym. */
export function guessColumns(rows: Cell[][], fields: FieldDef[]): { header: number; map: Record<string, number> } {
  let best = { header: 0, map: {} as Record<string, number>, hits: -1 }
  rows.slice(0, 15).forEach((row, r) => {
    const map: Record<string, number> = {}
    const used = new Set<number>()
    const cells = row.map((c) => plain(toText(c)))
    for (const exact of [true, false]) for (const f of fields) {
      if (f.key in map) continue
      const i = cells.findIndex((c, k) => !used.has(k) && c && c.length < 60 && f.words.some((w) => (exact ? c === w : c.includes(w))))
      if (i >= 0) { map[f.key] = i; used.add(i) }
    }
    const hits = Object.keys(map).length
    if (hits > best.hits) best = { header: r, map, hits }
  })
  return best
}

export type ImportedTask = Pick<Task, 'uid' | 'wbs' | 'name' | 'start_date' | 'finish_date' | 'baseline_start' | 'baseline_finish' | 'progress' | 'is_milestone' | 'is_summary' | 'outline_level' | 'sort'> & {
  /** poprzedniki z pliku: numer UID (MS Project) albo Lp (Excel); przy zapisie zamieniamy je na nasze identyfikatory */
  preds?: { ref: string; t: LinkType; lag: number }[]
}
export function parseMsProject(xml: string): ImportedTask[] {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length || doc.documentElement.localName !== 'Project') throw new Error('To nie jest harmonogram MS Project zapisany jako XML')
  const kid = (el: Element, n: string) => [...el.children].find((c) => c.localName === n)
  const t = (el: Element, n: string) => kid(el, n)?.textContent?.trim() ?? ''
  const day = (s: string) => (/^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null)
  const out: ImportedTask[] = [], KIND: LinkType[] = ['FF', 'FS', 'SF', 'SS'], perDay = Number(t(doc.documentElement, 'MinutesPerDay')) || 480
  for (const el of kid(doc.documentElement, 'Tasks')?.children ?? []) {
    const name = t(el, 'Name')
    if (el.localName !== 'Task' || !name || t(el, 'UID') === '0' || t(el, 'IsNull') === '1') continue
    const bl = kid(el, 'Baseline')
    out.push({
      uid: t(el, 'UID'), wbs: t(el, 'WBS') || t(el, 'OutlineNumber') || null, name,
      start_date: day(t(el, 'Start')), finish_date: day(t(el, 'Finish')),
      baseline_start: bl ? day(t(bl, 'Start')) : null, baseline_finish: bl ? day(t(bl, 'Finish')) : null,
      progress: Math.min(100, Math.max(0, Math.round(Number(t(el, 'PercentComplete')) || 0))),
      is_milestone: t(el, 'Milestone') === '1', is_summary: t(el, 'Summary') === '1', outline_level: Number(t(el, 'OutlineLevel')) || 1, sort: out.length,
      // LinkLag jest w dziesiątych częściach minuty; formaty 19 i 20 to procenty, ich nie przeliczamy
      preds: [...el.children].filter((c) => c.localName === 'PredecessorLink' && t(c, 'CrossProject') !== '1').map((c) => ({ ref: t(c, 'PredecessorUID'), t: KIND[Number(t(c, 'Type') || 1)] ?? 'FS', lag: ['19', '20'].includes(t(c, 'LagFormat')) ? 0 : Math.round(Number(t(c, 'LinkLag') || 0) / 10 / perDay) })),
    })
  }
  if (!out.length) throw new Error('W pliku nie ma żadnych zadań')
  return out
}
