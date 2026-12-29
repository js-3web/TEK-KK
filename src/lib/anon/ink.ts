// Logo, podpisy odręczne i pieczątki. Tego nie da się przeczytać, więc szukamy ich kształtu:
//   1. rysujemy stronę i zaznaczamy każdy piksel, na którym jest tusz (osobno czarny, osobno kolorowy),
//   2. wymazujemy to, co rozumiemy: przeczytane wyrazy i długie proste linie tabel oraz ramek,
//   3. co zostało, łączymy w plamy. Plama wielkości podpisu, logo albo pieczątki to kandydat do zasłonięcia.
// O tym, czy zasłonić od razu, decyduje miejsce: przy nazwisku, w nagłówku, w tabliczce rysunkowej, powtórka na wielu stronach.
import type { Box, PageText, Shot } from './pdf-read'

/** seed: sama plama, box: plama z napisem obok (logo). conf: 3 pewne, 2 prawdopodobne, 1 tylko propozycja. user: decyzja człowieka, null = decyduje program. */
export interface Mark { box: Box; seed: Box; image: boolean; colour: boolean; why: string; conf: number; user: boolean | null }
export const sameBox = (a: Box, b: Box, by = 0.5) => a.every((x, i) => Math.abs(x - b[i]) < by)
const size = (b: Box) => (b[2] - b[0]) * (b[3] - b[1])
const join = (a: Box, b: Box): Box => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]
const gapX = (a: Box, b: Box) => Math.max(0, a[0] - b[2], b[0] - a[2]), gapY = (a: Box, b: Box) => Math.max(0, a[1] - b[3], b[1] - a[3])
/** Łączy prostokąty leżące bliżej niż `by`. */
export function merge(list: Box[], by: number): Box[] {
  const out = [...list]
  for (let again = true; again;) {
    again = false
    for (let i = 0; i < out.length; i++) for (let j = out.length - 1; j > i; j--) if (gapX(out[i], out[j]) <= by && gapY(out[i], out[j]) <= by) { out[i] = join(out[i], out[j]); out.splice(j, 1); again = true }
  }
  return out
}

const LINE = 25 // prosta kreska dłuższa niż tyle punktów to linia tabeli albo ramki
const THICK = 3
/** Plamy tuszu, które nie są tekstem ani linią. words: przeczytane wyrazy. scan: strona ze skanu, gdzie kolorowy wyraz to zwykle napis na pieczątce, więc zostaje. */
export function ink(g: Shot, words: Box[], scan: boolean): { box: Box; colour: boolean }[] {
  const { px, w, h, k } = g, m = new Uint8Array(w * h)
  for (let i = 0, p = 0; i < m.length; i++, p += 4) {
    const r = px[p], v = px[p + 1], b = px[p + 2], hi = Math.max(r, v, b), lo = Math.min(r, v, b), lum = (r * 77 + v * 150 + b * 29) >> 8
    m[i] = hi - lo > 45 && lum < 225 ? 2 : lum < 150 ? 1 : 0
  }
  for (const q of words) {
    const x0 = Math.max(0, Math.floor((q[0] - g.x - 0.8) * k)), x1 = Math.min(w, Math.ceil((q[2] - g.x + 0.8) * k)), y0 = Math.max(0, Math.floor((q[1] - g.y - 0.8) * k)), y1 = Math.min(h, Math.ceil((q[3] - g.y + 0.8) * k))
    if (x1 <= x0 || y1 <= y0) continue
    let dark = 0, col = 0
    if (scan) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const c = m[y * w + x]; if (c === 1) dark++; else if (c) col++ }
    if (col <= 1.2 * dark || !scan) for (let y = y0; y < y1; y++) m.fill(0, y * w + x0, y * w + x1)
  }
  // Linie: idziemy po tuszu w prawo (potem w dół), z dopuszczalnym lekkim skosem, bo skan bywa krzywy. Linia jest długa i w poprzek cienka.
  // Zamalowany trójkąt w logo też jest długi, ale gruby, więc zostaje. Na skanie zostają też krótsze linie kolorowe: to ramka pieczątki.
  const long = LINE * k, max = Math.ceil(THICK * k) + (scan ? 1 : 0), path = new Int32Array(Math.max(w, h))
  const sweep = (len: number, rows: number, step: number, jump: number) => {
    const on = (a: number, r: number) => a >= 0 && a < len && r >= 0 && r < rows && m[r * jump + a * step] > 0
    const across = (a: number, r: number) => { let lo = r, hi = r; while (hi - lo < max && on(a, lo - 1)) lo--; while (hi - lo < max && on(a, hi + 1)) hi++; return [lo, hi] }
    for (let r0 = 0; r0 < rows; r0++) for (let a0 = 0; a0 < len; a0++) {
      if (!on(a0, r0) || on(a0 - 1, r0) || on(a0 - 1, r0 - 1) || on(a0 - 1, r0 + 1)) continue
      let n = 0, r = r0, miss = 0, colour = 0
      for (let a = a0; a < len; a++) {
        const room = 0.04 * (a - a0) + 1.5, next = [r, r - 1, r + 1].find((q) => Math.abs(q - r0) <= room && on(a, q))
        if (next === undefined) { if (++miss > 2) break } else { r = next; miss = 0; if (m[r * jump + a * step] === 2) colour++ }
        path[n++] = r
      }
      n -= miss
      if (n < long || (scan && colour > 0.6 * n && n < 240 * k)) continue
      let thin = 0
      for (let q = 1; q < 8; q++) { const i = Math.floor((n * q) / 8), [lo, hi] = across(a0 + i, path[i]); if (hi - lo < max) thin++ }
      if (thin >= 5) for (let i = 0; i < n; i++) { const [lo, hi] = across(a0 + i, path[i]); if (hi - lo < max) for (let q = lo; q <= hi; q++) m[q * jump + (a0 + i) * step] = 0 }
    }
  }
  sweep(w, h, 1, w); sweep(h, w, w, 1)
  // Siatka oczek 2 × 2 punkty: plamy łączymy na niej, bo tak jest wielokrotnie szybciej niż piksel po pikselu.
  const cell = Math.max(2, Math.round(2 * k)), cw = Math.ceil(w / cell), chh = Math.ceil(h / cell), all = new Uint16Array(cw * chh), col = new Uint16Array(cw * chh)
  for (let y = 0; y < h; y++) for (let x = 0, r = y * w, c = Math.floor(y / cell) * cw; x < w; x++) if (m[r + x]) { const q = c + ((x / cell) | 0); all[q]++; if (m[r + x] === 2) col[q]++ }
  const seen = new Uint8Array(cw * chh), out: { box: Box; colour: boolean }[] = [], least = cell > 2 ? 2 : 1, R = 3, stack: number[] = []
  for (let s = 0; s < all.length; s++) {
    if (seen[s] || all[s] < least) continue
    let x0 = cw, y0 = chh, x1 = 0, y1 = 0, n = 0, c = 0, cells = 0
    seen[s] = 1; stack.push(s)
    while (stack.length) {
      const q = stack.pop()!, x = q % cw, y = (q / cw) | 0
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); n += all[q]; c += col[q]; cells++
      for (let v = Math.max(0, y - R); v <= Math.min(chh - 1, y + R); v++) for (let u = Math.max(0, x - R); u <= Math.min(cw - 1, x + R); u++) { const z = v * cw + u; if (!seen[z] && all[z] >= least) { seen[z] = 1; stack.push(z) } }
    }
    const bw = ((x1 - x0 + 1) * cell) / k, bh = ((y1 - y0 + 1) * cell) / k
    if (Math.max(bw, bh) < 16 || Math.min(bw, bh) < 7 || cells < 8 || cells / ((x1 - x0 + 1) * (y1 - y0 + 1)) < 0.05) continue // kropki, ogonki liter, resztki linii
    out.push({ box: [g.x + (x0 * cell) / k - 1, g.y + (y0 * cell) / k - 1, g.x + ((x1 + 1) * cell) / k + 1, g.y + ((y1 + 1) * cell) / k + 1], colour: c > 0.4 * n })
  }
  return out
}

// ---------- gdzie leży plama ----------
const KEYS = /projektant|projektowa[łl]|sprawdz|opracowa[łl]|rysowa[łl]|inwestor|skala|nr\s*rys|bran[żz]a|stadium|faza|podpis|tytu[łl]\s+rys|obiekt|uprawnie|zamawiaj|wykonawc|rewizj|arkusz/giu
const SIGN = /podpis\p{L}*|piecz[ęeąa]\p{L}*|projektant\p{L}*|projektowa[łl]a?|sprawdzi[łl]a?|sprawdzaj[ąa]c\p{L}*|opracowa[łl]a?|zatwierdzi[łl]a?|kierownik\p{L}*|inspektor\p{L}*|przyj[ąa][łl]|przekaza[łl]|parafa|zamawiaj[ąa]c\p{L}*|wykonawc\p{L}*|zlecenio(?:bior|daw)c\p{L}*|prezes\p{L}*|powa[żz]aniem|upowa[żz]nieni\p{L}*/giu
type Rects = (s: number, e: number) => Box[]
/** Miejsca, przy których zwykle jest podpis albo pieczątka. */
export const signSpots = (p: PageText, rects: Rects): Box[] => [...p.text.matchAll(SIGN)].flatMap((m) => rects(m.index, m.index + m[0].length))
/** Tabliczka rysunkowa: skupisko słów „Inwestor”, „Projektant”, „Skala” przy prawej albo dolnej krawędzi arkusza. */
export function titleBlock(p: PageText, rects: Rects): Box | null {
  const keys = [...p.text.matchAll(KEYS)].flatMap((m) => rects(m.index, m.index + m[0].length).slice(0, 1).map((box) => ({ box, w: m[0].toLowerCase().slice(0, 5) }))).filter((x) => x.box[0] > p.w - 680 || x.box[1] > p.h - 220).sort((a, b) => a.box[1] - b.box[1])
  let best: typeof keys = [], cur: typeof keys = []
  const kinds = (l: typeof keys) => new Set(l.map((x) => x.w)).size
  for (const x of [...keys, null]) {
    if (x && (!cur.length || x.box[1] - Math.max(...cur.map((c) => c.box[3])) < 140)) { cur.push(x); continue }
    if (kinds(cur) > kinds(best)) best = cur
    if (x) cur = [x]
  }
  if (kinds(best) < 3) return null
  const u = best.map((x) => x.box).reduce(join)
  return [u[0] < p.w - 700 ? 0 : Math.min(u[0] - 25, p.w - 520), Math.max(0, u[1] - (u[0] < p.w - 700 ? 40 : 130)), p.w, Math.min(p.h, u[3] + 90)].map((x) => Math.max(0, x)) as Box
}

/** Logo to często znak i napis obok. Napis przeczytany jako tekst nie należy do plamy, więc dołączamy go tutaj. Tylko w nagłówku strony. */
export function withCaption(b: Box, words: Box[], h: number): Box {
  if (b[3] > h * 0.14 || b[3] - b[1] < 14) return b
  let u = b
  for (let more = true; more;) {
    more = false
    for (const q of words) {
      if (q[3] > h * 0.14 || (q[0] >= u[0] && q[1] >= u[1] && q[2] <= u[2] && q[3] <= u[3])) continue
      const n = join(u, q)
      if (((gapY(u, q) === 0 && gapX(u, q) <= 14) || (gapX(u, q) === 0 && gapY(u, q) <= 7)) && n[2] - n[0] <= 280 && n[3] - n[1] <= 95) { u = n; more = true }
    }
  }
  return u
}

export interface Ctx { w: number; h: number; scan: boolean; first: boolean; drawing: boolean; block: Box | null; spots: Box[]; people: Box[]; repeat: number }
/** Ocena jednej plamy: czy zasłonić od razu i dlaczego. */
export function judge(m: Mark, c: Ctx): void {
  const b = m.box, w = b[2] - b[0], h = b[3] - b[1], S = size(b), say = (conf: number, why: string) => { m.conf = conf; m.why = why }
  const edge = b[3] < c.h * 0.14 || b[1] > c.h * 0.9, banner = edge && h <= 110, small = S <= 25_000 && w <= 300 && h <= 200
  const by = (l: Box[], dx: number, dy: number) => l.some((q) => (gapY(b, q) === 0 && gapX(b, q) <= dx) || (gapX(b, q) <= 40 && gapY(b, q) <= dy))
  if (c.drawing) return c.block && gapX(b, c.block) === 0 && gapY(b, c.block) === 0 ? say(3, 'grafika w tabliczce rysunkowej') : m.image && small ? say(2, 'mały obraz na rysunku') : m.colour && c.scan && small ? say(2, 'kolorowa pieczątka albo podpis') : say(1, 'obraz na rysunku')
  if (c.repeat >= 3 && (small || banner) && (b[3] < c.h * 0.2 || b[1] > c.h * 0.8 || b[2] < 70 || b[0] > c.w - 70)) return say(3, 'powtarza się na wielu stronach')
  if (small && by(c.people, 260, 45)) return say(m.colour || m.image ? 3 : 2, 'obok nazwiska')
  if (small && by(c.spots, 220, 60)) return say(m.colour || m.image ? 3 : 2, 'obok słowa „podpis” albo funkcji')
  if (banner) return say(2, 'w nagłówku albo stopce')
  if (small && c.first && Math.min(w, h) >= 20) return say(2, 'na stronie tytułowej')
  if (small && m.colour && c.scan) return say(2, 'kolorowa pieczątka albo podpis')
  if (small && m.image) return say(2, 'mały obraz')
  say(1, m.image ? 'obraz' : 'rysunek albo szkic')
}
