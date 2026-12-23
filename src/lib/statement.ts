// Zestawienia do Excela i PDF. Ekran podaje tabele, a ten plik zamienia je na gotowy dokument.
// Obie biblioteki wczytują się dopiero po kliknięciu, żeby nie spowalniać startu aplikacji.
import type { CellObject } from 'write-excel-file/browser'
import { fmt, fmtTime, money } from './dates'
import { saveBlob } from './files'

export type StValue = string | number | null | undefined
/** w: szerokość w znakach (Excel), pw: szerokość w punktach w PDF, bez niej kolumna wypełnia resztę strony */
export interface StCol { h: string; t?: 'date' | 'money' | 'pct' | 'int'; w: number; pw?: number }
/** group: nagłówek w tabeli, sum: podsumowanie; f: formuły Excela dla kolumn, {r} to numer wiersza */
export interface StRow { c: StValue[]; kind?: 'group' | 'sum'; f?: Record<number, string> }
export interface StTable { name: string; cols: StCol[]; rows: StRow[] }
export interface Statement {
  title: string; file: string; meta: [string, string][]; note?: string; author: string; landscape?: boolean
  /** Excel dostaje płaskie tabele do filtrowania, PDF tabele do czytania i podpisania */
  xlsx: StTable[]; pdf: StTable[]
}
export type StFormat = 'xlsx' | 'pdf'
const num = (c: StCol) => c.t === 'money' || c.t === 'pct' || c.t === 'int', isDay = (v: StValue) => /^\d{4}-\d{2}-\d{2}/.test(String(v))
const text = (c: StCol, v: StValue) => (v === null || v === undefined || v === '' ? '' : c.t === 'date' && isDay(v) ? fmt(String(v)) : c.t === 'money' ? money(Number(v)).replace(' zł', '') : c.t === 'pct' ? `${Number(v).toFixed(1).replace('.', ',').replace(',0', '')}%` : String(v))

const HEAD = '#f1ede9', LINE = '#d5dadd'
export async function statementXlsx(s: Statement): Promise<Blob> {
  const { default: write } = await import('write-excel-file/browser')
  const cell = (c: StCol, v: StValue, bold: boolean): CellObject | null => {
    const look = { ...(bold ? { fontWeight: 'bold' as const, backgroundColor: HEAD } : {}), bottomBorderStyle: 'thin' as const, bottomBorderColor: LINE, alignVertical: 'top' as const }
    if (v === null || v === undefined || v === '') return { value: undefined, ...look } as unknown as CellObject
    if (c.t === 'date' && isDay(v)) { const [y, m, d] = String(v).slice(0, 10).split('-').map(Number); return { value: new Date(Date.UTC(y, m - 1, d)), type: Date, format: 'dd.mm.yyyy', align: 'left', ...look } }
    // zapisujemy liczby, a nie tekst, żeby w Excelu dało się dalej liczyć
    if (num(c)) return { value: c.t === 'pct' ? Math.round(Number(v) * 100) / 10000 : Number(v), type: Number, format: c.t === 'pct' ? '0.0%' : c.t === 'int' ? '0' : '#,##0.00', ...look }
    return { value: String(v), type: String, wrap: true, ...look }
  }
  return write(s.xlsx.map((t, i) => {
    const top: (CellObject | null)[][] = [[{ value: i ? `${s.title}: ${t.name}` : s.title, type: String, fontWeight: 'bold', fontSize: 14 }], ...s.meta.map(([l, v]) => [{ value: `${l}: ${v}`, type: String, textColor: '#667077' }]), []]
    const head = t.cols.map((c): CellObject => ({ value: c.h, type: String, fontWeight: 'bold', backgroundColor: HEAD, wrap: true, align: num(c) ? 'right' : 'left', bottomBorderStyle: 'thin', bottomBorderColor: '#8d979c' }))
    const body = t.rows.filter((r) => r.kind !== 'sum'), sums = t.rows.filter((r) => r.kind === 'sum')
    return {
      sheet: t.name.slice(0, 31), columns: t.cols.map((c) => ({ width: c.w })), orientation: 'landscape' as const, stickyRowsCount: top.length + 1,
      data: [...top, head, ...body.map((r) => t.cols.map((c, k) => cell(c, r.c[k], false))), ...sums.map((r, i) => t.cols.map((c, k) => {
        const x = cell(c, r.c[k], true), from = top.length + 2, to = top.length + 1 + body.length, col = String.fromCharCode(65 + k)
        // suma jako formuła, żeby po filtrowaniu w Excelu liczyła tylko widoczne wiersze
        const plain = (c.t === 'money' || c.t === 'int') && body.length > 0 && Math.abs(body.reduce((n, b) => n + Number(b.c[k] ?? 0), 0) - Number(r.c[k] ?? NaN)) < 0.005
        const f = plain ? `SUBTOTAL(109,${col}${from}:${col}${to})` : r.f?.[k]?.replaceAll('{r}', String(to + 1 + i))
        return x && f ? { ...x, formula: f } as CellObject : x
      }))],
      ...(body.length > 1 ? { autoFilter: { from: { row: top.length + 1, column: 1 }, to: { row: top.length + 1 + body.length, column: t.cols.length } } } : {}),
    }
  }), { fontFamily: 'Calibri', fontSize: 11 }).toBlob()
}

export async function statementPdf(s: Statement): Promise<Blob> {
  const [{ tablesPdf }, { logoPng }] = await Promise.all([import('./report-pdf'), import('./report')])
  return tablesPdf({
    title: s.title, meta: s.meta, note: s.note, author: s.author, landscape: !!s.landscape, date: fmtTime(Date.now()),
    tables: s.pdf.map((t) => ({ name: s.pdf.length > 1 ? t.name : '', widths: t.cols.map((c) => c.pw ?? '*'), right: t.cols.map(num), head: t.cols.map((c) => c.h), rows: t.rows.map((r) => ({ kind: r.kind, cells: r.kind === 'group' ? [String(r.c[0] ?? '')] : t.cols.map((c, i) => text(c, r.c[i])) })) })),
  }, await logoPng())
}
export async function saveStatement(s: Statement, f: StFormat) {
  saveBlob(await (f === 'xlsx' ? statementXlsx(s) : statementPdf(s)), `${s.file.replace(/[\\/:*?"<>|\s]+/g, '-')}.${f}`)
}
