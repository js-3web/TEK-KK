// Raport w PDF. Biblioteka i czcionka z polskimi znakami są w osobnym pliku, żeby nie spowalniać startu aplikacji.
import pdfMake from 'pdfmake/build/pdfmake'
import vfs from 'pdfmake/build/vfs_fonts'
import type { Pic, Report, ReportItem } from './report'
pdfMake.addVirtualFileSystem(vfs)

const INK = '#222426', MUTED = '#667077', LINE = '#d5dadd', DEEP = '#b3471c', RED = '#b42318'
const line = { hLineWidth: () => 0.6, vLineWidth: () => 0, hLineColor: () => LINE, paddingTop: () => 5, paddingBottom: () => 5, paddingLeft: () => 5, paddingRight: () => 5 }
const frame = { hLineWidth: () => 0.6, vLineWidth: () => 0.6, hLineColor: () => LINE, vLineColor: () => LINE, paddingTop: () => 0, paddingBottom: () => 0, paddingLeft: () => 0, paddingRight: () => 0 }
const fit = (p: Pic, w: number, h: number) => ({ image: p.data, fit: [w, h] })

const due = (i: ReportItem) => (i.due ? { text: i.due + (i.late ? '\npo terminie' : ''), color: i.late ? RED : INK, bold: i.late } : { text: 'brak', color: MUTED })
function table(items: ReportItem[]) {
  const head = ['Nr', 'Sprawa', 'Odpowiada', 'Termin', 'Waga', 'Status'].map((text) => ({ text, bold: true, fontSize: 8, color: MUTED, fillColor: '#f4f6f8' }))
  return { layout: line, fontSize: 9, margin: [0, 0, 0, 14], table: { headerRows: 1, dontBreakRows: true, widths: [22, '*', 92, 54, 48, 62], body: [head, ...items.map((i) => [
    { text: i.no, bold: true }, { stack: [{ text: i.title, bold: true }, i.desc && { text: i.desc, margin: [0, 2, 0, 0] }, i.place && { text: i.place, color: MUTED, fontSize: 8, margin: [0, 2, 0, 0] }, ...i.notes.map((text) => ({ text, fontSize: 8, italics: true, margin: [0, 2, 0, 0] }))].filter(Boolean) },
    { text: [i.who, i.firm].filter(Boolean).join('\n') || '–' }, due(i), i.weight, i.status])] } }
}
function card(i: ReportItem) {
  const cell = (l: string, v: object | string) => ({ stack: [{ text: l, fontSize: 7.5, color: MUTED }, typeof v === 'string' ? { text: v || '–' } : v] })
  const facts = [i.place && { text: [{ text: 'Miejsce: ', color: MUTED }, i.place] }, i.desc && { text: i.desc, margin: [0, 4, 0, 0] }, ...i.notes.map((text) => ({ text, fontSize: 8.5, italics: true, margin: [0, 4, 0, 0] }))].filter(Boolean)
  const grid: object[] = []
  for (let n = 0; n < i.pics.length; n += 3) grid.push({ columns: [0, 1, 2].map((k) => (i.pics[n + k] ? { width: 160, ...fit(i.pics[n + k], 160, 150) } : { width: 160, text: '' })), columnGap: 8, margin: [0, 8, 0, 0], unbreakable: true })
  const top = { stack: [
    { fillColor: '#f4f6f8', layout: 'noBorders', table: { widths: ['*', 'auto'], body: [[{ text: [{ text: i.no ? `${i.no}. ` : '', color: DEEP }, i.title], bold: true, fontSize: 11, margin: [8, 6, 0, 6], fillColor: '#f4f6f8' }, { text: i.status, bold: true, color: i.closed ? '#1c7443' : INK, margin: [0, 7, 8, 6], fillColor: '#f4f6f8' }]] } },
    { margin: [10, 7, 10, 0], columns: [cell('Rodzaj', i.kind), cell('Waga', i.weight), cell('Termin', due(i)), cell('Odpowiada', i.who), cell('Firma', i.firm), cell('Dodano', i.added)], columnGap: 6 },
    (i.map || facts.length > 0) && { margin: [10, 8, 10, 0], columnGap: 12, columns: [{ width: '*', stack: facts.length ? facts : [''] }, ...(i.map ? [{ width: 204, stack: [fit(i.map, 204, 136), { text: i.map.cap, fontSize: 7.5, color: MUTED, margin: [0, 2, 0, 0] }] }] : [])] },
    grid.length > 0 && { margin: [10, 0, 10, 0], stack: grid.slice(0, 1) },
  ].filter(Boolean) }
  return { layout: frame, fontSize: 9, margin: [0, 0, 0, 12], unbreakable: grid.length < 3, table: { widths: ['*'], body: [[{ stack: [top, grid.length > 1 && { margin: [10, 0, 10, 0], stack: grid.slice(1) }, { text: '', fontSize: 2, margin: [0, 0, 0, 5] }].filter(Boolean) }]] } }
}
export async function reportPdf(r: Report, logo: string | null): Promise<Blob> {
  const meta = [r.recipient && ['Dla', r.recipient], ['Projekt', [r.project, r.address].filter(Boolean).join(', ')], ['Data', r.date], ['Przygotowanie', r.author], ['Zakres', r.summary]].filter(Boolean) as string[][]
  return pdfMake.createPdf({
    pageSize: 'A4', pageMargins: [36, 36, 36, 44], info: { title: r.title, author: r.author }, defaultStyle: { font: 'Roboto', fontSize: 9.5, color: INK, lineHeight: 1.15 },
    footer: (p: number, all: number) => ({ margin: [36, 14, 36, 0], fontSize: 8, color: MUTED, columns: [{ text: `${r.title}, ${r.project}, ${r.date}` }, { text: `Strona ${p} z ${all}`, alignment: 'right', width: 80 }] }),
    content: [
      { columns: [{ width: '*', text: r.title, fontSize: 18, bold: true, margin: [0, 8, 0, 0] }, logo ? { image: logo, width: 92 } : { text: '', width: 1 }] },
      { margin: [0, 10, 0, 16], layout: 'noBorders', table: { widths: [70, '*'], body: meta.map(([l, v]) => [{ text: l, color: MUTED }, v]) } },
      ...r.groups.flatMap((g) => [g.name && { text: `${g.name} (${g.items.length})`, fontSize: 12.5, bold: true, margin: [0, 6, 0, 7], headlineLevel: 1 }, ...(r.layout === 'tabela' ? [table(g.items)] : g.items.map(card))]).filter(Boolean),
      ...(r.sign ? [{ unbreakable: true, margin: [0, 26, 0, 0], columnGap: 40, columns: ['Przekazał(a)', 'Przyjął/przyjęła do realizacji'].map((text) => ({ stack: [{ canvas: [{ type: 'line', x1: 0, y1: 0, x2: 230, y2: 0, lineWidth: 0.6, lineColor: '#888' }] }, { text: `${text}: data i podpis`, fontSize: 8, color: MUTED, margin: [0, 4, 0, 0] }] })) }] : []),
    ],
    pageBreakBefore: (node: { headlineLevel?: number }, near: { getFollowingNodesOnPage: () => unknown[] }) => node.headlineLevel === 1 && near.getFollowingNodesOnPage().length === 0,
  }).getBlob()
}

// ---------- zestawienia tabelaryczne ----------
export interface PdfTables {
  title: string; meta: [string, string][]; note?: string; author: string; date: string; landscape: boolean
  tables: { name: string; widths: (number | '*')[]; right: boolean[]; head: string[]; rows: { kind?: 'group' | 'sum'; cells: string[] }[] }[]
}
export async function tablesPdf(r: PdfTables, logo: string | null): Promise<Blob> {
  const small = { ...line, paddingTop: () => 3.5, paddingBottom: () => 3.5, paddingLeft: () => 4, paddingRight: () => 4 }
  const cell = (text: string, right: boolean, more: object = {}) => ({ text, alignment: right ? 'right' : 'left', ...(right ? { noWrap: true } : {}), ...more })
  return pdfMake.createPdf({
    pageSize: 'A4', pageOrientation: r.landscape ? 'landscape' : 'portrait', pageMargins: [36, 36, 36, 44], info: { title: r.title, author: r.author }, defaultStyle: { font: 'Roboto', fontSize: 8.5, color: INK, lineHeight: 1.12 },
    footer: (p: number, all: number) => ({ margin: [36, 14, 36, 0], fontSize: 8, color: MUTED, columns: [{ text: `${r.title}, wygenerowano ${r.date}, ${r.author}` }, { text: `Strona ${p} z ${all}`, alignment: 'right', width: 80 }] }),
    content: [
      { columns: [{ width: '*', text: r.title, fontSize: 18, bold: true, margin: [0, 8, 0, 0] }, logo ? { image: logo, width: 92 } : { text: '', width: 1 }] },
      { margin: [0, 10, 0, 14], layout: 'noBorders', fontSize: 9.5, table: { widths: [80, '*'], body: r.meta.map(([l, v]) => [{ text: l, color: MUTED }, v]) } },
      ...r.tables.flatMap((t) => [t.name && { text: t.name, fontSize: 12.5, bold: true, margin: [0, 6, 0, 6], headlineLevel: 1 }, { layout: small, margin: [0, 0, 0, 14], table: { headerRows: 1, dontBreakRows: true, keepWithHeaderRows: 1, widths: t.widths, body: [
        t.head.map((h, i) => ({ text: h, bold: true, fontSize: 8, color: MUTED, fillColor: '#f4f6f8', alignment: t.right[i] ? 'right' : 'left' })),
        ...t.rows.map((x) => x.kind === 'group' ? [{ text: x.cells[0], bold: true, colSpan: t.head.length, fillColor: '#faf5f2', color: DEEP }, ...t.head.slice(1).map(() => '')] : x.cells.map((c, i) => cell(c, t.right[i], x.kind === 'sum' ? { bold: true, fillColor: '#f4f6f8' } : {}))),
      ] } }]).filter(Boolean),
      r.note && { text: r.note, fontSize: 8, color: MUTED },
    ].filter(Boolean),
    pageBreakBefore: (node: { headlineLevel?: number }, near: { getFollowingNodesOnPage: () => unknown[] }) => node.headlineLevel === 1 && near.getFollowingNodesOnPage().length < 12,
  }).getBlob()
}
