// Odczyt maili (.eml) i zwykłego tekstu.
import PostalMime, { type Address } from 'postal-mime'
import type { Segment } from './word'

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', oacute: 'ó', Oacute: 'Ó', ndash: '–', mdash: '—', bdquo: '„', rdquo: '”', ldquo: '“', rsquo: '’', lsquo: '‘', hellip: '…', bull: '•', euro: '€', sect: '§', copy: '©', reg: '®', deg: '°', sup2: '²', sup3: '³', times: '×', shy: '', zwnj: '' }
export function htmlToText(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->|<(script|style|head|title)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/<\/?(?:p|div|br|tr|table|li|ul|ol|h\d|blockquote|hr|section|article|header|footer|pre)\b[^>]*>/gi, '\n')
    .replace(/<\/t[dh]\s*>/gi, '\t')
    .replace(/<a\b[^>]*href\s*=\s*["']?mailto:([^"'?>\s]+)[^>]*>([\s\S]*?)<\/a>/gi, (_m, a: string, t: string) => (t.includes(a) ? t : `${t} ${a}`))
    .replace(/<[^>]+>/g, '')
    .replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (m, h, d, n) => (h ? String.fromCodePoint(parseInt(h, 16)) : d ? String.fromCodePoint(+d) : NAMED[n] ?? m))
    .split('\n').map((l) => l.replace(/ +/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

export interface Mail { head: string; body: string; people: string[]; files: { name: string; data: ArrayBuffer }[]; warnings: string[] }
const flat = (l: Address | Address[] | undefined) => (l ? [l].flat() : []).flatMap((a) => (a.group ? a.group : [a])) as { name: string; address?: string }[]
const show = (l: Address | Address[] | undefined) => flat(l).map((a) => (a.name && a.name !== a.address ? `${a.name} <${a.address ?? ''}>` : a.address ?? '')).filter(Boolean).join(', ')

export async function readMail(buf: ArrayBuffer): Promise<Mail> {
  const m = await PostalMime.parse(buf, { rfc822Attachments: true, attachmentEncoding: 'arraybuffer' })
  const rows: [string, string][] = [['Od', show(m.from)], ['Do', show(m.to)], ['DW', show(m.cc)], ['UDW', show(m.bcc)], ['Odpowiedz do', show(m.replyTo)], ['Data', m.date ? new Date(m.date).toString() === 'Invalid Date' ? m.date : m.date.slice(0, 16).replace('T', ' ') : ''], ['Temat', m.subject ?? '']]
  const body = m.text?.trim() ? m.text.replace(/\r\n?/g, '\n') : htmlToText(m.html ?? '')
  const people = [m.from, m.to, m.cc, m.bcc, m.replyTo].flatMap((x) => flat(x)).map((a) => a.name?.trim().replace(/^["']|["']$/g, '')).filter((x): x is string => !!x && !x.includes('@'))
  const files: Mail['files'] = [], warnings: string[] = []
  let images = 0
  m.attachments.forEach((a, i) => {
    if (a.mimeType.startsWith('image/')) { images++; return }
    files.push({ name: a.filename || (a.mimeType === 'message/rfc822' ? `wiadomosc${i + 1}.eml` : `zalacznik${i + 1}`), data: a.content as ArrayBuffer })
  })
  if (images) warnings.push(`Mail zawiera obrazy (${images}), np. logo, stopkę, zrzut ekranu. Nie trafią do wyniku.`)
  if (/^\s*>/m.test(body) || /(wiadomość oryginalna|original message|napisał\(a\):|wrote:)/i.test(body)) warnings.push('Mail zawiera wcześniejszą korespondencję. Przejrzyj ją dokładnie, bywają tam inne osoby i stopki.')
  return { head: rows.filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join('\n'), body, people: [...new Set(people)], files, warnings }
}
export const mailSegments = (m: Mail): Segment[] => [{ label: 'Nagłówki', text: m.head }, { label: 'Treść', text: m.body }]

/** Stare pliki tekstowe z Windowsa mają inne kodowanie polskich liter. */
export function readText(buf: ArrayBuffer): string {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/\r\n?/g, '\n') } catch { return new TextDecoder('windows-1250').decode(buf).replace(/\r\n?/g, '\n') }
}
