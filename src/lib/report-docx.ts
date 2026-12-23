// Ten sam raport w Wordzie, do dalszej edycji.
import { AlignmentType, BorderStyle, Document, Footer, HeadingLevel, ImageRun, Packer, PageNumber, Paragraph, ShadingType, Table, TableCell, TableRow, TextRun, VerticalAlign, WidthType, type IParagraphOptions } from 'docx'
import type { Pic, Report, ReportItem } from './report'

const MUTED = '667077', RED = 'B42318', DEEP = 'B3471C', FULL = 9900 // szerokość strony A4 między marginesami, w 1/20 punktu
const bytes = (data: string) => Uint8Array.from(atob(data.slice(data.indexOf(',') + 1)), (c) => c.charCodeAt(0))
const img = (p: Pic, w: number, h: number) => { const k = Math.min(w / p.w, h / p.h); return new ImageRun({ type: 'jpg', data: bytes(p.data), transformation: { width: Math.round(p.w * k), height: Math.round(p.h * k) }, altText: { name: p.cap, title: p.cap, description: p.cap } }) }
const run = (text: string, o: { bold?: boolean; color?: string; size?: number; italics?: boolean } = {}) => new TextRun({ text, ...o })
/** Znak nowego wiersza w tekście to w Wordzie osobny akapit. */
const paras = (text: string, o: Parameters<typeof run>[1] = {}, p: IParagraphOptions = {}) => text.split('\n').map((t) => new Paragraph({ ...p, children: [run(t, o)] }))
/** Wiersz, którego Word nie oderwie od następnego przy zmianie strony. */
const keep = (text: string) => paras(text, {}, { keepNext: true })
const none = { style: BorderStyle.NONE, size: 0, color: 'auto' }, thin = { style: BorderStyle.SINGLE, size: 4, color: 'D5DADD' }
const NO = { top: none, bottom: none, left: none, right: none, insideHorizontal: none, insideVertical: none }, ROWS = { top: thin, bottom: thin, left: none, right: none, insideHorizontal: thin, insideVertical: none }
const cell = (children: (Paragraph | Table)[], width: number, o: { fill?: string; span?: number } = {}) => new TableCell({ children: children.length ? children : [new Paragraph('')], width: { size: width, type: WidthType.DXA }, columnSpan: o.span, verticalAlign: VerticalAlign.TOP, margins: { top: 70, bottom: 70, left: 90, right: 90 }, ...(o.fill ? { shading: { type: ShadingType.CLEAR, fill: o.fill, color: 'auto' } } : {}) })
const due = (i: ReportItem, keepNext = false) => (i.due ? [new Paragraph({ keepNext, children: [run(i.due, { bold: i.late, color: i.late ? RED : undefined })] }), ...(i.late ? [new Paragraph({ keepNext, children: [run('po terminie', { color: RED, size: 16 })] })] : [])] : [new Paragraph({ keepNext, children: [run('brak', { color: MUTED })] })])

function table(items: ReportItem[]) {
  const W = [560, 3990, 1800, 1200, 1150, 1200]
  return new Table({ width: { size: FULL, type: WidthType.DXA }, columnWidths: W, borders: ROWS, rows: [
    new TableRow({ tableHeader: true, children: ['Nr', 'Sprawa', 'Odpowiada', 'Termin', 'Waga', 'Status'].map((t, n) => cell([new Paragraph({ children: [run(t, { bold: true, color: MUTED, size: 17 })] })], W[n], { fill: 'F4F6F8' })) }),
    ...items.map((i) => new TableRow({ cantSplit: true, children: [
      cell(paras(i.no, { bold: true }), W[0]), cell([...paras(i.title, { bold: true }), ...(i.desc ? paras(i.desc) : []), ...(i.place ? paras(i.place, { color: MUTED, size: 17 }) : []), ...i.notes.flatMap((x) => paras(x, { italics: true, size: 17 }))], W[1]),
      cell(paras([i.who, i.firm].filter(Boolean).join('\n') || '–'), W[2]), cell(due(i), W[3]), cell(paras(i.weight), W[4]), cell(paras(i.status), W[5])] }))] })
}
function card(i: ReportItem): (Paragraph | Table)[] {
  const F = FULL / 6, fact = (l: string, v: Paragraph[]) => cell([new Paragraph({ keepNext: true, children: [run(l, { color: MUTED, size: 15 })] }), ...v], F), body: (Paragraph | Table)[] = []
  const text = [...(i.place ? [new Paragraph({ children: [run('Miejsce: ', { color: MUTED }), run(i.place)] })] : []), ...(i.desc ? paras(i.desc, {}, { spacing: { before: 60 } }) : []), ...i.notes.flatMap((x) => paras(x, { italics: true, size: 18 }, { spacing: { before: 60 } }))]
  if (i.map) body.push(new Table({ width: { size: FULL - 200, type: WidthType.DXA }, columnWidths: [5300, 4400], borders: NO, rows: [new TableRow({ children: [cell(text, 5300), cell([new Paragraph({ keepNext: true, children: [img(i.map, 280, 187)] }), ...paras(i.map.cap, { color: MUTED, size: 15 })], 4400)] })] }))
  else body.push(...text)
  for (let n = 0; n < i.pics.length; n += 3) body.push(new Paragraph({ spacing: { before: 90 }, children: i.pics.slice(n, n + 3).flatMap((p) => [img(p, 205, 190), run('  ')]) }))
  return [new Table({ width: { size: FULL, type: WidthType.DXA }, columnWidths: Array(6).fill(F), borders: { ...NO, top: thin, bottom: thin, left: thin, right: thin }, rows: [
    new TableRow({ cantSplit: true, children: [cell([new Paragraph({ keepNext: true, children: [run(i.no ? `${i.no}. ` : '', { bold: true, color: DEEP, size: 23 }), run(i.title, { bold: true, size: 23 })] })], F * 5, { fill: 'F4F6F8', span: 5 }), cell([new Paragraph({ keepNext: true, alignment: AlignmentType.RIGHT, children: [run(i.status, { bold: true, color: i.closed ? '1C7443' : undefined })] })], F, { fill: 'F4F6F8' })] }),
    new TableRow({ cantSplit: true, children: [fact('Rodzaj', keep(i.kind)), fact('Waga', keep(i.weight)), fact('Termin', due(i, true)), fact('Odpowiada', keep(i.who || '–')), fact('Firma', keep(i.firm || '–')), fact('Dodano', keep(i.added))] }),
    ...(body.length ? [new TableRow({ children: [cell([...body, ...(body.at(-1) instanceof Table ? [new Paragraph({ spacing: { after: 0, line: 20 }, children: [] })] : [])], FULL, { span: 6 })] })] : [])] }), new Paragraph({ spacing: { after: 120 }, children: [] })]
}
export async function reportDocx(r: Report, logo: string | null): Promise<Blob> {
  const meta = [r.recipient && ['Dla', r.recipient], ['Projekt', [r.project, r.address].filter(Boolean).join(', ')], ['Data', r.date], ['Przygotowanie', r.author], ['Zakres', r.summary]].filter(Boolean) as string[][]
  const doc = new Document({
    title: r.title, creator: r.author, styles: { default: { document: { run: { font: 'Calibri', size: 20, language: { value: 'pl-PL' } } }, heading1: { run: { font: 'Calibri', size: 36, bold: true, color: '222426' } }, heading2: { run: { font: 'Calibri', size: 25, bold: true, color: '222426' }, paragraph: { spacing: { before: 200, after: 120 }, keepNext: true } } } },
    sections: [{
      properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 900, bottom: 900, left: 1003, right: 1003 } } },
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [run(`${r.title}, ${r.date}   `, { color: MUTED, size: 16 }), new TextRun({ color: MUTED, size: 16, children: ['Strona ', PageNumber.CURRENT, ' z ', PageNumber.TOTAL_PAGES] })] })] }) },
      children: [
        ...(logo ? [new Paragraph({ alignment: AlignmentType.RIGHT, children: [new ImageRun({ type: 'png', data: bytes(logo), transformation: { width: 122, height: 58 }, altText: { name: 'Logo', title: 'Bin', description: 'Logo Bin Biuro Inżynierskie' } })] })] : []),
        new Paragraph({ heading: HeadingLevel.HEADING_1, spacing: { after: 160 }, children: [new TextRun(r.title)] }),
        ...meta.map(([l, v]) => new Paragraph({ children: [run(`${l}: `, { color: MUTED }), run(v)] })), new Paragraph({ spacing: { after: 100 }, children: [] }),
        ...r.groups.flatMap((g) => [...(g.name ? [new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun(`${g.name} (${g.items.length})`)] })] : []), ...(r.layout === 'tabela' ? [table(g.items), new Paragraph('')] : g.items.flatMap(card))]),
        ...(r.sign ? [new Paragraph({ spacing: { before: 700 }, children: [] }), new Table({ width: { size: FULL, type: WidthType.DXA }, columnWidths: [FULL / 2, FULL / 2], borders: NO, rows: [new TableRow({ cantSplit: true, children: ['Przekazał(a)', 'Przyjął/przyjęła do realizacji'].map((t) => cell([new Paragraph({ children: [run('.'.repeat(60), { color: '888888' })] }), ...paras(`${t}: data i podpis`, { color: MUTED, size: 16 })], FULL / 2)) })] })] : []),
      ],
    }],
  })
  return Packer.toBlob(doc)
}
