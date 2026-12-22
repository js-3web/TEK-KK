// Odgadywanie numeru, rewizji i tytułu rysunku z nazwy pliku,
// np. „A-101_Rzut parteru_rev02.pdf” daje A-101, 02, Rzut parteru.
import type { Drawing, DrawingRevision } from './types'

export interface Guess { number: string; rev: string; title: string }
export function guessDrawing(fileName: string): Guess {
  let s = fileName.replace(/\.[^.]+$/, '').trim()
  let rev = ''
  const m = s.match(/[\s_\-.([]+(?:rewizja|rew|rev|r)[\s._-]*([0-9]{1,3}|[A-Z])(?=$|[\s_\-.)\]])/i)
  if (m) { rev = m[1].toUpperCase(); s = (s.slice(0, m.index) + ' ' + s.slice(m.index! + m[0].length)).replace(/[()[\]]/g, ' ') }
  s = s.replace(/\s+/g, ' ').trim()
  const first = s.match(/^[^\s_]+/)?.[0] ?? s
  // numer to pierwszy człon, o ile zawiera cyfrę; „K 05” traktujemy razem
  const pair = s.match(/^([A-Za-z]{1,4})[\s_](\d[A-Za-z0-9.-]*)/)
  const number = pair ? `${pair[1]}-${pair[2]}` : /\d/.test(first) ? first : s
  const used = pair ? pair[0].length : /\d/.test(first) ? first.length : s.length
  const title = s.slice(used).replace(/_/g, ' ').replace(/^[\s\-–.]+|[\s\-–.]+$/g, '')
  return { number: number.replace(/^[-_.]+|[-_.]+$/g, ''), rev, title }
}
const key = (n: string) => n.toUpperCase().replace(/[\s_.-]/g, '').replace(/([A-Z])0+(\d)/g, '$1$2')
export const sameNumber = (a: string, b: string) => key(a) === key(b)
/** Kolejne oznaczenie: A na B, 01 na 02. */
export function nextRev(last: string | undefined): string {
  if (!last) return '00'
  if (/^[A-Y]$/i.test(last)) return String.fromCharCode(last.toUpperCase().charCodeAt(0) + 1)
  if (/^\d+$/.test(last)) return String(Number(last) + 1).padStart(last.length, '0')
  return ''
}
export const sortRevs = (r: DrawingRevision[]) => [...r].sort((a, b) => b.created_at.localeCompare(a.created_at))
export function guessBranch(number: string, title: string, known: Drawing[]): string {
  const letter = number.match(/^[A-Za-z]+/)?.[0].toUpperCase() ?? ''
  const like = known.find((d) => letter && d.number.toUpperCase().startsWith(letter))
  if (like) return like.branch
  const t = title.toLowerCase()
  if (/zbroj|fundament|żelbet|zelbet|stop[ay]|ław/.test(t)) return 'Żelbet'
  if (/stal|kratow/.test(t)) return 'Stal'
  return ({ A: 'Architektura', K: 'Konstrukcja', KS: 'Stal', KZ: 'Żelbet', S: 'Instalacje sanitarne', IS: 'Instalacje sanitarne', E: 'Instalacje elektryczne', IE: 'Instalacje elektryczne', EL: 'Instalacje elektryczne', W: 'Wentylacja i klimatyzacja', T: 'Teletechnika', D: 'Drogi i place', PZT: 'Drogi i place' } as Record<string, string>)[letter] ?? 'Architektura'
}
