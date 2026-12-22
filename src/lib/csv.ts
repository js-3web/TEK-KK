import { saveBlob } from './files'
/** Plik CSV, który polski Excel otwiera od razu w kolumnach (średnik i znacznik kodowania). */
export function exportCsv(name: string, head: string[], rows: (string | number | null | undefined)[][]) {
  const cell = (v: string | number | null | undefined) => {
    let s = v === null || v === undefined ? '' : typeof v === 'number' ? String(v).replace('.', ',') : v
    if (/^[=+@]/.test(s)) s = `'${s}` // Excel nie wykona wtedy tekstu jako formuły
    return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  saveBlob(new Blob(['\ufeff' + [head, ...rows].map((r) => r.map(cell).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' }), name)
}
export function parseCsv(text: string): string[][] {
  const t = text.replace(/^\ufeff/, '')
  const first = t.slice(0, t.indexOf('\n') < 0 ? undefined : t.indexOf('\n'))
  const sep = [';', '\t', ','].map((s) => [s, first.split(s).length] as const).sort((a, b) => b[1] - a[1])[0][0]
  const rows: string[][] = [[]]
  let cur = '', q = false
  for (let i = 0; i < t.length; i++) {
    const ch = t[i]
    if (q) { if (ch === '"') { if (t[i + 1] === '"') { cur += '"'; i++ } else q = false } else cur += ch } else if (ch === '"') q = true
    else if (ch === sep) { rows[rows.length - 1].push(cur); cur = '' } else if (ch === '\n') { rows[rows.length - 1].push(cur.replace(/\r$/, '')); cur = ''; rows.push([]) } else cur += ch
  }
  rows[rows.length - 1].push(cur.replace(/\r$/, ''))
  return rows.filter((r) => r.some((c) => c.trim()))
}
