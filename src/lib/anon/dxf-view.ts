// Podgląd rysunku w anonimizatorze: co leży pod prostokątem i gdzie na rysunku są znalezione dane.
import type { DxfModel, DxfText } from '../dxf'
import type { DxfLook, DxfMark } from './batch'
import type { Cut } from './dxf-file'
import type { Box } from './pdf-read'

/** Przybliżony obrys napisu w układzie rysunku (dokładne szerokości liter zna dopiero przeglądarka). */
export function textBox(t: DxfText, width = Math.max(...t.text.map((x) => x.length)) * t.h * 0.72): Box {
  const w = width * t.sx, lh = t.h * 1.67, total = t.h + lh * (t.text.length - 1)
  const x0 = t.ha === 1 ? -w / 2 : t.ha === 2 ? -w : 0, y1 = t.va === 3 ? 0 : t.va === 2 ? total / 2 : total, c = Math.cos(t.rot), s = Math.sin(t.rot)
  const p = [[x0, y1], [x0 + w, y1], [x0, y1 - total], [x0 + w, y1 - total]].map(([u, v]) => [t.x + u * c - v * s, t.y + u * s + v * c])
  return [Math.min(...p.map((q) => q[0])), Math.min(...p.map((q) => q[1])), Math.max(...p.map((q) => q[0])), Math.max(...p.map((q) => q[1]))]
}

/** Co usunąć pod prostokątem: kreski leżące w nim w całości i napisy, których choć trochę dotyka.
 *  Gdy pod prostokątem jest cały wstawiony blok, znika to jedno wstawienie. Gdy tylko jego część (podpis w tabliczce),
 *  ta część znika z definicji bloku, czyli z każdego arkusza, na którym jest ta sama tabliczka. */
export function cutUnder(m: DxfModel, box: Box, type: (ent: number) => string): Cut {
  const cut: Cut = { ents: new Set(), blank: new Set() }, tops = new Map<number, { all: boolean; text: boolean; ents: Set<number>; blank: Set<number> }>()
  const get = (t: number) => { let x = tops.get(t); if (!x) tops.set(t, x = { all: true, text: false, ents: new Set(), blank: new Set() }); return x }
  for (let i = 0; i < m.start.length; i++) {
    const x = get(m.top![i]), b = m.bbox
    if (b[4 * i] >= box[0] && b[4 * i + 1] >= box[1] && b[4 * i + 2] <= box[2] && b[4 * i + 3] <= box[3]) x.ents.add(m.ent![i]); else x.all = false
  }
  for (const t of m.texts) {
    const x = get(t.top!), b = textBox(t), dx = (b[2] - b[0]) * 0.05, dy = (b[3] - b[1]) * 0.1
    if (b[0] + dx <= box[2] && b[2] - dx >= box[0] && b[1] + dy <= box[3] && b[3] - dy >= box[1]) { x.text = true; (type(t.ent!) === 'ATTRIB' ? x.blank : x.ents).add(t.ent!) } else x.all = false
  }
  for (const [t, x] of tops) {
    if (!x.ents.size && !x.blank.size) continue
    if (x.all || (x.text && /^(?:DIMENSION|ACAD_TABLE)$/.test(type(t)))) cut.ents.add(t)
    else { x.ents.forEach((e) => cut.ents.add(e)); x.blank.forEach((e) => cut.blank.add(e)) }
  }
  return cut
}

/** Obrys znalezionego fragmentu: cztery rogi w układzie rysunku. Liczony tak samo, jak `drawDxf` układa litery.
 *  width podaje szerokość tekstu, gdy wielka litera ma wysokość 1. */
export function markPoly(t: DxfText, m: DxfMark, width: (s: string) => number): [number, number][] {
  const line = t.text[m.line] ?? '', full = t.ha ? width(line) : 0, u0 = -(t.ha === 1 ? full / 2 : t.ha === 2 ? full : 0) + width(line.slice(0, m.from)), u1 = u0 + width(line.slice(m.from, m.to))
  const total = 1 + 1.67 * (t.text.length - 1), base = (t.va === 3 ? 1 : t.va === 2 ? 1 - total / 2 : 1 - total) + 1.67 * m.line, c = Math.cos(t.rot), s = Math.sin(t.rot)
  return [[u0, base - 1.2], [u1, base - 1.2], [u1, base + 0.35], [u0, base + 0.35]].map(([u, v]) => { const x = u * t.h * t.sx, y = -v * t.h; return [t.x + x * c - y * s, t.y + x * s + y * c] })
}

/** Rysunek „na gotowo”: znaczniki zamiast danych, bez tego, co jest pod prostokątami. */
export function finished(m: DxfModel, look: DxfLook): DxfModel {
  const cut = new Set(look.cut), text = new Map(look.texts), bbox = m.bbox.slice()
  for (let i = 0; i < m.start.length; i++) if (cut.has(m.ent![i]) || cut.has(m.top![i])) bbox.fill(NaN, 4 * i, 4 * i + 4) // NaN: element nigdy nie mieści się na ekranie
  return { ...m, bbox, texts: m.texts.filter((t) => !cut.has(t.ent!) && !cut.has(t.top!)).map((t) => { const x = text.get(t.ent!); return x ? { ...t, text: x } : t }) }
}
