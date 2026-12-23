// Raport ze spraw: najpierw układamy treść (wspólną dla PDF i Worda),
// potem report-pdf.ts albo report-docx.ts zamienia ją na plik.
import { fmt, fmtTime, today } from './dates'
import type { DxfModel } from './dxf'
import { ext, loadFile } from './files'
import { ISSUE_KINDS, ISSUE_STATUS, WEIGHTS } from './labels'
import { personName } from './session'
import { getRows } from './store'
import type { Issue, Project } from './types'
import type { PdfDoc } from './pdf'
import type { Source } from '../ui/viewport'

export interface ReportOptions { title: string; recipient: string; layout: 'karty' | 'tabela'; format: 'pdf' | 'docx'; group: '' | 'osoba' | 'firma' | 'rysunek'; desc: boolean; pics: boolean; map: boolean; comments: boolean; sign: boolean }
export interface Pic { data: string; w: number; h: number; cap: string }
export interface ReportItem { no: string; kind: string; title: string; desc: string; status: string; closed: boolean; weight: string; due: string; late: boolean; who: string; firm: string; place: string; added: string; notes: string[]; map: Pic | null; pics: Pic[] }
export interface ReportGroup { name: string; items: ReportItem[] }
export interface Report { title: string; recipient: string; project: string; address: string; date: string; author: string; summary: string; layout: ReportOptions['layout']; sign: boolean; groups: ReportGroup[]; /** czego nie udało się dołączyć */ missing: number }

const placeOf = (i: Issue) => {
  const d = i.drawing_id ? getRows('drawings').find((x) => x.id === i.drawing_id) : null, doc = i.document_id ? getRows('documents').find((x) => x.id === i.document_id) : null
  const src = d ? `${d.number} ${d.title}` : doc ? `${doc.title}, str. ${i.page}` : ''
  return [src, i.location].filter(Boolean).join(', ')
}
const groupName = (i: Issue, g: ReportOptions['group']) =>
  g === 'osoba' ? (i.assignee_id ? personName(i.assignee_id) : 'Bez osoby odpowiedzialnej') : g === 'firma' ? i.company_name || 'Bez wskazanej firmy'
    : g === 'rysunek' ? (i.drawing_id ? `Rysunek ${getRows('drawings').find((d) => d.id === i.drawing_id)?.number ?? ''}` : i.document_id ? `Dokument: ${getRows('documents').find((d) => d.id === i.document_id)?.title ?? ''}` : 'Bez rysunku') : ''

/** Zdjęcie zmniejszone do druku. */
async function photo(path: string, cap: string): Promise<Pic> {
  const bmp = await createImageBitmap(await loadFile(path), { imageOrientation: 'from-image' })
  const k = Math.min(1, 1000 / Math.max(bmp.width, bmp.height)), cv = document.createElement('canvas')
  cv.width = Math.max(1, Math.round(bmp.width * k)); cv.height = Math.max(1, Math.round(bmp.height * k))
  const g = cv.getContext('2d')!
  g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(bmp, 0, 0, cv.width, cv.height); bmp.close()
  return { data: cv.toDataURL('image/jpeg', 0.8), w: cv.width, h: cv.height, cap }
}
/** Wycinek rysunku wokół pinezki. Otwarte pliki trzymamy do końca raportu, bo wiele spraw leży na tym samym rzucie. */
class MapMaker {
  private open = new Map<string, Promise<{ pdf?: PdfDoc; dxf?: DxfModel }>>()
  private file(path: string) {
    let f = this.open.get(path)
    if (!f) this.open.set(path, (f = (async () => {
      const blob = await loadFile(path)
      if (ext(path) === 'dxf') return { dxf: await (await import('./dxfload')).parseInWorker(await blob.arrayBuffer()) }
      return { pdf: await (await import('./pdf')).openPdf(blob) }
    })()))
    return f
  }
  async make(i: Issue): Promise<Pic | null> {
    if (i.x === null || i.y === null || i.space === 'img') return null
    const d = i.drawing_id ? getRows('drawings').find((x) => x.id === i.drawing_id) : null, doc = i.document_id ? getRows('documents').find((x) => x.id === i.document_id) : null
    const rev = d ? getRows('drawing_revisions').find((r) => r.id === d.current_revision_id) : null, ver = doc ? getRows('document_versions').find((v) => v.id === doc.current_version_id) : null
    const path = rev?.file_path ?? ver?.file_path
    if (!path || !['pdf', 'dxf'].includes(ext(path)) || (ext(path) === 'dxf') !== (i.space === 'dxf')) return null
    const { pdfSource, dxfSource } = await import('../ui/viewport'), f = await this.file(path)
    const src: Source = f.dxf ? dxfSource(f.dxf, new Set(f.dxf.layers.flatMap((l, n) => (l.visible ? [] : [n])))) : await pdfSource(f.pdf!, i.page)
    const cv = document.createElement('canvas'), W = (cv.width = 900), H = (cv.height = 600), g = cv.getContext('2d')!
    g.fillStyle = '#fff'; g.fillRect(0, 0, W, H)
    const at = (x: number, y: number) => src.toWorld(x, y), [wx, wy] = at(i.x, i.y)
    // widać ok. 1/3 szerokości rysunku (dokumentu: 3/4, żeby dało się czytać zdania), a przy zaznaczonym obszarze tyle, żeby zmieścił się cały
    const pts = i.shape?.t === 'rect' ? [at(i.shape.x2, i.shape.y2)] : i.shape?.t === 'ink' ? i.shape.pts.flatMap((s) => pairs(s).map(([x, y]) => at(x, y))) : []
    const xs = [wx, ...pts.map((p) => p[0])], ys = [wy, ...pts.map((p) => p[1])], cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2
    const span = Math.max(src.w * (d ? 0.32 : 0.75), (Math.max(...xs) - Math.min(...xs)) * 1.5, (Math.max(...ys) - Math.min(...ys)) * 1.5 * (W / H)), s = W / span
    const v = { s, x: W / 2 - cx * s, y: H / 2 - cy * s }, scr = ([x, y]: [number, number]): [number, number] => [x * s + v.x, y * s + v.y]
    await src.draw(cv, v, {})
    g.setTransform(1, 0, 0, 1, 0, 0); g.strokeStyle = g.fillStyle = '#d02b12'; g.lineWidth = 5; g.lineJoin = g.lineCap = 'round'
    const [px, py] = scr([wx, wy])
    if (i.shape?.t === 'rect') { const [qx, qy] = scr(at(i.shape.x2, i.shape.y2)); g.strokeRect(Math.min(px, qx), Math.min(py, qy), Math.abs(qx - px), Math.abs(qy - py)) }
    if (i.shape?.t === 'ink') for (const st of i.shape.pts) { g.beginPath(); pairs(st).forEach(([x, y], n) => { const [a, b] = scr(at(x, y)); if (n) g.lineTo(a, b); else g.moveTo(a, b) }); g.stroke() }
    // pinezka z numerem sprawy
    g.beginPath(); g.moveTo(px, py); g.lineTo(px - 13, py - 30); g.lineTo(px + 13, py - 30); g.closePath(); g.fill()
    g.beginPath(); g.arc(px, py - 46, 27, 0, 7); g.fill(); g.lineWidth = 3; g.strokeStyle = '#fff'; g.stroke()
    g.fillStyle = '#fff'; g.font = `700 ${String(i.num ?? '').length > 2 ? 22 : 27}px sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(i.num ?? '•'), px, py - 45)
    g.strokeStyle = '#c3cacf'; g.lineWidth = 4; g.strokeRect(0, 0, W, H)
    return { data: cv.toDataURL('image/jpeg', 0.82), w: W, h: H, cap: d ? `${d.number}, rew. ${rev?.rev ?? ''}` : `${doc!.title}, str. ${i.page}` }
  }
  async close() { for (const f of this.open.values()) await f.then((x) => x.pdf?.loadingTask.destroy(), () => {}) }
}
const pairs = (a: number[]) => Array.from({ length: a.length >> 1 }, (_, n) => [a[n * 2], a[n * 2 + 1]] as [number, number])

export async function buildReport(issues: Issue[], o: ReportOptions, project: Project | undefined, author: string, say: (s: string) => void = () => {}): Promise<Report> {
  const maps = new MapMaker(), t = today(), files = getRows('attachments').filter((a) => a.parent_type === 'sprawa'), talk = getRows('issue_comments')
  const groups = new Map<string, ReportItem[]>()
  let missing = 0, n = 0
  const attempt = async <T,>(f: Promise<T>): Promise<T | null> => f.catch((e) => { console.warn(e); missing++; return null })
  try {
    for (const i of issues) {
      say(`Przygotowuję sprawę ${++n} z ${issues.length}`)
      const mine = files.filter((a) => a.parent_id === i.id && ['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext(a.file_name))).sort((a, b) => a.created_at.localeCompare(b.created_at))
      const late = i.status !== 'zamknieta' && !!i.due_date && i.due_date < t
      const cards = o.layout === 'karty'
      const item: ReportItem = {
        no: i.num ? String(i.num) : '', kind: ISSUE_KINDS[i.kind], title: i.title, desc: o.desc ? i.description?.trim() ?? '' : '', status: ISSUE_STATUS[i.status], closed: i.status === 'zamknieta', weight: WEIGHTS[i.weight],
        due: i.due_date ? fmt(i.due_date) : '', late, who: i.assignee_id ? personName(i.assignee_id) : '', firm: i.company_name ?? '', place: placeOf(i), added: fmt(i.created_at),
        notes: o.comments ? talk.filter((c) => c.issue_id === i.id && c.kind === 'komentarz').sort((a, b) => a.created_at.localeCompare(b.created_at)).map((c) => `${fmtTime(c.created_at)}, ${personName(c.created_by)}: ${c.body}`) : [],
        map: cards && o.map ? await attempt(maps.make(i)) : null,
        pics: cards && o.pics ? (await Promise.all(mine.map((a) => attempt(photo(a.file_path, a.file_name))))).filter((x): x is Pic => !!x) : [],
      }
      const g = groupName(i, o.group)
      groups.set(g, [...(groups.get(g) ?? []), item])
    }
  } finally { await maps.close() }
  const open = issues.filter((i) => i.status !== 'zamknieta').length, lateN = [...groups.values()].flat().filter((i) => i.late).length
  return {
    title: o.title.trim() || 'Zestawienie spraw', recipient: o.recipient.trim(), project: project?.name ?? '', address: project?.address ?? '', date: fmt(t), author, layout: o.layout, sign: o.sign, missing,
    summary: `Spraw: ${issues.length}, otwartych: ${open}${lateN ? `, po terminie: ${lateN}` : ''}`,
    groups: [...groups].map(([name, items]) => ({ name, items })).sort((a, b) => (o.group ? Number(a.name.startsWith('Bez ')) - Number(b.name.startsWith('Bez ')) || a.name.localeCompare(b.name, 'pl') : 0)),
  }
}
/** Logo z pliku SVG jako obrazek PNG, bo Word nie zawsze pokazuje SVG. */
export async function logoPng(): Promise<string | null> {
  try {
    const img = new Image()
    img.src = './logo-bin.svg'
    await img.decode()
    const cv = document.createElement('canvas'); cv.width = 580; cv.height = Math.round(580 * 183.6 / 386.7)
    cv.getContext('2d')!.drawImage(img, 0, 0, cv.width, cv.height)
    return cv.toDataURL('image/png')
  } catch { return null }
}
export async function makeReport(issues: Issue[], o: ReportOptions, project: Project | undefined, author: string, say?: (s: string) => void): Promise<{ blob: Blob; name: string; missing: number }> {
  const r = await buildReport(issues, o, project, author, say), logo = await logoPng()
  say?.('Składam plik')
  const blob = o.format === 'pdf' ? await (await import('./report-pdf')).reportPdf(r, logo) : await (await import('./report-docx')).reportDocx(r, logo)
  const tidy = (s: string) => s.trim().replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 40)
  return { blob, name: ['Sprawy', project?.code, r.recipient, today()].filter(Boolean).map((x) => tidy(x!)).join('_') + '.' + o.format, missing: r.missing }
}
