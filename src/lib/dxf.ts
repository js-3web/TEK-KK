// =====================================================================
// Odczyt plików DXF (przestrzeń modelu).
// DXF to zwykły tekst: na przemian numer („kod grupy”) i wartość, np.
//   0 / LINE, 8 / nazwa warstwy, 10 / X początku, 20 / Y początku...
// Czytamy pary, składamy z nich obiekty i zamieniamy je na linie, wypełnienia
// i napisy, które potrafi narysować przeglądarka.
// =====================================================================
export interface DxfLayer { name: string; visible: boolean; color: number }
export interface DxfText { x: number; y: number; h: number; rot: number; sx: number; text: string[]; ha: 0 | 1 | 2; va: 0 | 1 | 2 | 3; color: number; layer: number; ent?: number; top?: number }
export interface DxfModel {
  layers: DxfLayer[]
  /** współrzędne wszystkich elementów jedna po drugiej: x,y,x,y... */
  geom: Float64Array
  start: Uint32Array // indeks pierwszej liczby elementu w geom
  count: Uint32Array // liczba punktów
  kind: Uint8Array // 0 linia, 1 wypełnienie pełne, 2 kreskowanie (jasne tło)
  color: Uint32Array
  layer: Uint16Array
  dash: Uint16Array // numer wzoru linii, 0 = ciągła
  bbox: Float64Array // minx,miny,maxx,maxy
  texts: DxfText[]
  dashes: number[][]
  extents: [number, number, number, number]
  units: number
  skipped: Record<string, number>
  /** tylko z opcją `ids`: numer obiektu w pliku dla każdego elementu i numer obiektu nadrzędnego (wstawionego bloku, wymiaru) */
  ent?: Uint32Array; top?: Uint32Array
}
/** block: arkusz zamiast modelu, np. „*PAPER_SPACE0”. ids: dołącz numery obiektów, a obrazy i okna arkusza pokaż jako ramki. text: treść napisu o danym numerze. */
export interface DxfOptions { block?: string; ids?: boolean; text?: (ent: number) => string | undefined }
type Mat = [number, number, number, number, number, number]
interface Ent { type: string; id: number; c: number[]; v: string[]; sub?: Ent[] }

const ACI_FIXED: Record<number, number> = { 1: 0xff0000, 2: 0xffff00, 3: 0x00ff00, 4: 0x00ffff, 5: 0x0000ff, 6: 0xff00ff, 7: 0x000000, 8: 0x808080, 9: 0xc0c0c0, 250: 0x333333, 251: 0x5b5b5b, 252: 0x848484, 253: 0xadadad, 254: 0xd6d6d6, 255: 0x000000 }
/** Kolor z palety CAD zamieniony na RGB i przyciemniony tak, by był czytelny na białym tle. */
export function aci(i: number): number {
  if (i in ACI_FIXED) return readable(ACI_FIXED[i])
  if (i < 10 || i > 249) return 0
  const hue = (Math.floor(i / 10) - 1) * 15, mod = i % 10
  const v = [255, 204, 153, 127, 76][mod >> 1], s = mod & 1 ? 0.5 : 1
  const f = (n: number) => { const k = (n + hue / 60) % 6; return Math.round(v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) }
  return readable((f(5) << 16) | (f(3) << 8) | f(1))
}
export function readable(rgb: number): number {
  const r = (rgb >> 16) & 255, g = (rgb >> 8) & 255, b = rgb & 255
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255
  if (lum <= 0.62) return rgb
  if (lum > 0.97) return 0
  const k = 0.55 / lum
  return (Math.round(r * k) << 16) | (Math.round(g * k) << 8) | Math.round(b * k)
}

/** Zamienia bajty na tekst. Starsze DXF (przed 2007) mają polskie litery w kodowaniu Windows. `enc` mówi, jak zapisać plik z powrotem. */
export function openDxf(buf: ArrayBuffer): { src: string; enc: string } {
  const bytes = new Uint8Array(buf)
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 60000))
  if (head.startsWith('AutoCAD Binary DXF')) throw new Error('To jest binarny DXF. Zapisz rysunek jako DXF tekstowy (ASCII)')
  if (head.startsWith('AC10')) throw new Error('To jest plik DWG ze zmienioną nazwą. Zapisz rysunek jako DXF')
  const ver = head.match(/\$ACADVER\s+1\s+AC(\d+)/)?.[1]
  const page = head.match(/\$DWGCODEPAGE\s+3\s+ANSI_(\d+)/i)?.[1]
  if (ver && Number(ver) < 1021 && page) {
    try { return { src: new TextDecoder(`windows-${page}`).decode(bytes), enc: `windows-${page}` } } catch { /* nieznana strona kodowa */ }
  }
  return { src: new TextDecoder('utf-8').decode(bytes), enc: 'utf-8' }
}
export const decodeDxf = (buf: ArrayBuffer) => openDxf(buf).src

const cleanText = (s: string) => s.replace(/%%c/gi, 'Ø').replace(/%%d/gi, '°').replace(/%%p/gi, '±').replace(/%%[uo]/gi, '').replace(/%%%/g, '%').replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
export function cleanMtext(s: string): string[] {
  const out = s.replace(/\\\\/g, '\u0001').replace(/\\\{/g, '\u0002').replace(/\\\}/g, '\u0003')
    .replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\S([^;]*?)[\^#/]([^;]*);/g, (_, a, b) => (b.trim() ? `${a}/${b}` : a))
    .replace(/\\[fFHWQTACpc][^;]*;/g, '').replace(/\\[LlOoKkNX]/g, '').replace(/\\~/g, ' ').replace(/\\P/g, '\n').replace(/\^[IJM]/g, ' ')
    .replace(/[{}]/g, '').replace(/\u0001/g, '\\').replace(/\u0002/g, '{').replace(/\u0003/g, '}')
  return cleanText(out).split('\n').map((x) => x.trimEnd())
}

export function parseDxf(src: string, opt: DxfOptions = {}): DxfModel {
  // ---------- 1. pary kod/wartość ----------
  let pos = 0
  const len = src.length
  let code = 0, val = '', no = -1 // no: który to z kolei obiekt w pliku
  const line = () => {
    let e = src.indexOf('\n', pos)
    if (e < 0) e = len
    const s = src.slice(pos, src.charCodeAt(e - 1) === 13 ? e - 1 : e)
    pos = e + 1
    return s
  }
  const next = () => { if (pos >= len) return false; code = parseInt(line(), 10); val = line(); if (code === 0) no++; return !Number.isNaN(code) }

  const layers: DxfLayer[] = []
  const layerIdx = new Map<string, number>()
  const layerLt: string[] = []
  const getLayer = (name: string) => {
    let i = layerIdx.get(name)
    if (i === undefined) { i = layers.length; layers.push({ name, visible: true, color: 0 }); layerLt.push('CONTINUOUS'); layerIdx.set(name, i) }
    return i
  }
  getLayer('0')
  const ltypes = new Map<string, number[]>()
  const blocks = new Map<string, { x: number; y: number; ents: Ent[] }>()
  const model: Ent[] = []
  let units = 0, ltscale = 1

  const readEntities = (endTypes: string[], into: Ent[]) => {
    // wywoływane, gdy bieżąca para to początek obiektu (kod 0)
    while (!endTypes.includes(val)) {
      const e: Ent = { type: val, id: no, c: [], v: [] }
      let more: boolean
      while ((more = next()) && code !== 0) { e.c.push(code); e.v.push(val) }
      if (e.type === 'VERTEX' || e.type === 'ATTRIB') { const parent = into[into.length - 1]; if (parent?.sub) parent.sub.push(e) } else if (e.type !== 'SEQEND') {
        if (e.type === 'POLYLINE' || e.type === 'INSERT') e.sub = []
        into.push(e)
      }
      if (!more) return
    }
  }
  let section = ''
  let ok = next()
  if (!ok) throw new Error('Plik DXF jest pusty albo uszkodzony')
  while (ok) {
    if (code === 0 && val === 'SECTION') { ok = next(); section = val; ok = next(); continue }
    if (code === 0 && val === 'ENDSEC') { section = ''; ok = next(); continue }
    if (code === 0 && val === 'EOF') break
    if (section === 'HEADER') {
      if (code === 9) {
        const name = val
        ok = next()
        if (name === '$INSUNITS') units = parseInt(val, 10) || 0
        if (name === '$LTSCALE') ltscale = parseFloat(val) || 1
        continue
      }
    } else if (section === 'TABLES' && code === 0 && (val === 'LAYER' || val === 'LTYPE')) {
      const kind = val
      let name = '', color = 7, flags = 0, tc = -1, lt = 'CONTINUOUS'
      const dash: number[] = []
      while ((ok = next()) && code !== 0) {
        if (code === 2) name = val
        else if (code === 62) color = parseInt(val, 10)
        else if (code === 70) flags = parseInt(val, 10)
        else if (code === 420) tc = parseInt(val, 10)
        else if (code === 6) lt = val.toUpperCase()
        else if (code === 49) dash.push(Math.abs(parseFloat(val)))
      }
      if (kind === 'LAYER' && name) { const i = getLayer(name); layers[i].visible = color >= 0 && !(flags & 1); layers[i].color = tc >= 0 ? readable(tc) : aci(Math.abs(color)); layerLt[i] = lt }
      if (kind === 'LTYPE' && name && dash.length > 1) ltypes.set(name.toUpperCase(), dash.length % 2 ? [...dash, dash[dash.length - 1]] : dash)
      continue
    } else if (section === 'BLOCKS' && code === 0 && val === 'BLOCK') {
      const b = { x: 0, y: 0, ents: [] as Ent[] }
      let name = ''
      while ((ok = next()) && code !== 0) { if (code === 2) name = val; else if (code === 10) b.x = parseFloat(val); else if (code === 20) b.y = parseFloat(val) }
      if (ok) readEntities(['ENDBLK', 'ENDSEC', 'EOF'], b.ents)
      blocks.set(name.toUpperCase(), b)
      if (['ENDSEC', 'EOF'].includes(val)) continue
    } else if (section === 'ENTITIES' && code === 0) {
      readEntities(['ENDSEC', 'EOF'], model)
      continue
    }
    ok = next()
  }

  // ---------- 2. obiekty na linie ----------
  let geom = new Float64Array(1 << 16), gl = 0
  const start: number[] = [], count: number[] = [], kind: number[] = [], colorA: number[] = [], layerA: number[] = [], dashA: number[] = [], bbox: number[] = []
  const texts: DxfText[] = []
  const skipped: Record<string, number> = {}
  const ents: number[] = [], tops: number[] = []
  let ent = 0, top = 0
  const paper = !!opt.block && opt.block !== '*MODEL_SPACE'
  const dashes: number[][] = [[]]
  const dashIdx = new Map<string, number>()
  const emit = (pts: number[], m: Mat, k: number, color: number, layer: number, dash: number) => {
    if (pts.length < 4) return
    if (gl + pts.length > geom.length) { const g = new Float64Array(Math.max(geom.length * 2, gl + pts.length)); g.set(geom); geom = g }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    const s = gl
    for (let i = 0; i < pts.length; i += 2) {
      const x = m[0] * pts[i] + m[2] * pts[i + 1] + m[4], y = m[1] * pts[i] + m[3] * pts[i + 1] + m[5]
      geom[gl++] = x; geom[gl++] = y
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y
    }
    if (!Number.isFinite(x0 + x1 + y0 + y1)) { gl = s; return }
    start.push(s); count.push(pts.length / 2); kind.push(k); colorA.push(color); layerA.push(layer); dashA.push(dash); bbox.push(x0, y0, x1, y1)
    if (opt.ids) { ents.push(ent); tops.push(top) }
  }
  const mul = (a: Mat, b: Mat): Mat => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]]
  const arc = (cx: number, cy: number, r: number, a0: number, a1: number, out: number[] = []) => {
    const n = Math.max(2, Math.ceil(Math.abs(a1 - a0) / (Math.PI / 24)))
    for (let i = 0; i <= n; i++) { const a = a0 + ((a1 - a0) * i) / n; out.push(cx + r * Math.cos(a), cy + r * Math.sin(a)) }
    return out
  }
  const poly = (v: { x: number; y: number; b: number }[], closed: boolean) => {
    const out: number[] = []
    const n = v.length
    for (let i = 0; i < n; i++) {
      const p = v[i]
      out.push(p.x, p.y)
      if (!p.b || (i === n - 1 && !closed)) continue
      const q = v[(i + 1) % n], dx = q.x - p.x, dy = q.y - p.y, chord = Math.hypot(dx, dy)
      if (!chord) continue
      const th = 4 * Math.atan(p.b), r = chord / (2 * Math.sin(th / 2)), h = r * Math.cos(th / 2)
      const cx = (p.x + q.x) / 2 - (h * dy) / chord, cy = (p.y + q.y) / 2 + (h * dx) / chord
      const a0 = Math.atan2(p.y - cy, p.x - cx), steps = Math.max(2, Math.ceil(Math.abs(th) / (Math.PI / 24)))
      for (let s = 1; s < steps; s++) out.push(cx + Math.abs(r) * Math.cos(a0 + (th * s) / steps), cy + Math.abs(r) * Math.sin(a0 + (th * s) / steps))
    }
    if (closed && n > 1) out.push(v[0].x, v[0].y)
    return out
  }
  const ellipse = (cx: number, cy: number, mx: number, my: number, ratio: number, t0: number, t1: number) => {
    if (t1 <= t0) t1 += 2 * Math.PI
    const out: number[] = [], n = Math.max(8, Math.ceil((t1 - t0) / (Math.PI / 24)))
    for (let i = 0; i <= n; i++) { const t = t0 + ((t1 - t0) * i) / n; out.push(cx + mx * Math.cos(t) - my * ratio * Math.sin(t), cy + my * Math.cos(t) + mx * ratio * Math.sin(t)) }
    return out
  }
  const spline = (deg: number, knots: number[], cp: number[], w: number[]) => {
    const n = cp.length / 2
    if (n < 2) return []
    if (knots.length < n + deg + 1) return cp
    const out: number[] = [], t0 = knots[deg], t1 = knots[n], steps = Math.min(400, Math.max(16, n * 8))
    for (let s = 0; s <= steps; s++) {
      const t = s === steps ? t1 - (t1 - t0) * 1e-9 : t0 + ((t1 - t0) * s) / steps
      let k = deg
      while (k < n - 1 && knots[k + 1] <= t) k++
      const d: number[][] = []
      for (let j = 0; j <= deg; j++) { const i = j + k - deg, ww = w[i] ?? 1; d.push([cp[2 * i] * ww, cp[2 * i + 1] * ww, ww]) }
      for (let r = 1; r <= deg; r++) for (let j = deg; j >= r; j--) {
        const den = knots[j + 1 + k - r] - knots[j + k - deg], al = den ? (t - knots[j + k - deg]) / den : 0
        for (let q = 0; q < 3; q++) d[j][q] = (1 - al) * d[j - 1][q] + al * d[j][q]
      }
      out.push(d[deg][0] / d[deg][2], d[deg][1] / d[deg][2])
    }
    return out
  }

  const draw = (e: Ent, m0: Mat, pLayer: number, pColor: number, depth: number) => {
    const { c, v } = e
    const g = (k: number, d = 0) => { const i = c.indexOf(k); return i < 0 ? d : parseFloat(v[i]) }
    const s = (k: number, d = '') => { const i = c.indexOf(k); return i < 0 ? d : v[i] }
    if ((g(67) === 1 && !paper) || g(60) === 1) return
    ent = e.id
    const read = (f: () => string[]) => (opt.text ? (opt.text(e.id) ?? '').split('\n') : f())
    let layer = getLayer(s(8, '0'))
    if (depth && layers[layer].name === '0') layer = pLayer
    const col = g(62, 256), tc = g(420, -1)
    const color = tc >= 0 ? readable(tc) : col === 256 ? layers[layer].color : col === 0 ? pColor : aci(Math.abs(col))
    const lt = s(6, 'BYLAYER').toUpperCase()
    const ltName = lt === 'BYLAYER' ? layerLt[layer] : lt
    let dash = 0
    const pat = ltypes.get(ltName)
    if (pat) {
      const scale = ltscale * g(48, 1), key = `${ltName}|${scale}`
      dash = dashIdx.get(key) ?? 0
      if (!dash) { dash = dashes.length; dashes.push(pat.map((x) => x * scale)); dashIdx.set(key, dash) }
    }
    // „lustrzany” układ obiektu (kierunek 0,0,-1)
    const flip = g(230, 1) < 0
    const m: Mat = flip && ['ARC', 'CIRCLE', 'LWPOLYLINE', 'POLYLINE', 'INSERT', 'TEXT', 'SOLID', 'TRACE', 'HATCH'].includes(e.type) ? mul(m0, [-1, 0, 0, 1, 0, 0]) : m0
    const out = (pts: number[], k = 0) => emit(pts, m, k, color, layer, k ? 0 : dash)
    const addText = (lines: string[], x: number, y: number, h: number, rot: number, wf: number, ha: 0 | 1 | 2, va: 0 | 1 | 2 | 3) => {
      if (!lines.some((l) => l.trim()) || !(h > 0)) return
      const cx = Math.cos(rot), sx = Math.sin(rot)
      const ux = m[0] * cx + m[2] * sx, uy = m[1] * cx + m[3] * sx, vx = -m[0] * sx + m[2] * cx, vy = -m[1] * sx + m[3] * cx
      const hs = Math.hypot(vx, vy)
      texts.push({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5], h: h * hs, rot: Math.atan2(uy, ux), sx: hs ? (wf * Math.hypot(ux, uy)) / hs : wf, text: lines, ha, va, color, layer, ...(opt.ids && { ent: e.id, top }) })
    }
    const pairs = (kx: number, ky: number) => { const p: number[] = []; for (let i = 0; i < c.length; i++) if (c[i] === kx) { p.push(parseFloat(v[i])); if (c[i + 1] === ky) p.push(parseFloat(v[i + 1])); else p.push(0) } return p }

    switch (e.type) {
      case 'LINE': out([g(10), g(20), g(11), g(21)]); break
      case 'CIRCLE': out(arc(g(10), g(20), g(40), 0, 2 * Math.PI)); break
      case 'ARC': { const a0 = (g(50) * Math.PI) / 180; let a1 = (g(51) * Math.PI) / 180; if (a1 <= a0) a1 += 2 * Math.PI; out(arc(g(10), g(20), g(40), a0, a1)); break }
      case 'ELLIPSE': { const rev = g(230, 1) < 0; out(rev ? ellipse(g(10), g(20), g(11), g(21), -g(40, 1), g(41), g(42, 2 * Math.PI)) : ellipse(g(10), g(20), g(11), g(21), g(40, 1), g(41), g(42, 2 * Math.PI))); break }
      case 'LWPOLYLINE': {
        const vs: { x: number; y: number; b: number }[] = []
        for (let i = 0; i < c.length; i++) { if (c[i] === 10) vs.push({ x: parseFloat(v[i]), y: 0, b: 0 }); else if (c[i] === 20 && vs.length) vs[vs.length - 1].y = parseFloat(v[i]); else if (c[i] === 42 && vs.length) vs[vs.length - 1].b = parseFloat(v[i]) }
        if (vs.length > 1) out(poly(vs, (g(70) & 1) === 1))
        break
      }
      case 'POLYLINE': {
        if (g(70) & 0x50) { skipped.POLYLINE_3D = (skipped.POLYLINE_3D ?? 0) + 1; break }
        const vs = (e.sub ?? []).filter((x) => x.type === 'VERTEX').map((x) => { const f = (k: number) => { const i = x.c.indexOf(k); return i < 0 ? 0 : parseFloat(x.v[i]) }; return { x: f(10), y: f(20), b: f(42), fl: f(70) } }).filter((x) => !(x.fl & 16))
        if (vs.length > 1) out(poly(vs, (g(70) & 1) === 1))
        break
      }
      case 'SPLINE': {
        const kn: number[] = [], w: number[] = []
        for (let i = 0; i < c.length; i++) { if (c[i] === 40) kn.push(parseFloat(v[i])); else if (c[i] === 41) w.push(parseFloat(v[i])) }
        const cp = pairs(10, 20)
        out(cp.length >= 4 ? spline(g(71, 3), kn, cp, w) : pairs(11, 21))
        break
      }
      case 'SOLID': case 'TRACE': { const p = [g(10), g(20), g(11), g(21), g(13, g(12)), g(23, g(22)), g(12), g(22)]; out([...p, p[0], p[1]], 1); break }
      case '3DFACE': out([g(10), g(20), g(11), g(21), g(12), g(22), g(13, g(12)), g(23, g(22)), g(10), g(20)]); break
      case 'LEADER': out(pairs(10, 20)); break
      case 'MULTILEADER': case 'MLEADER': {
        let inLine = false, pts: number[] = [], th = 0, tx = NaN, ty = NaN, txt = ''
        for (let i = 0; i < c.length; i++) {
          if (c[i] === 304 && v[i].startsWith('LEADER_LINE')) { inLine = true; pts = [] } else if (c[i] === 305 && inLine) { inLine = false; if (!Number.isNaN(tx) && pts.length) pts.push(tx, ty); out(pts) } else if (inLine && c[i] === 10) pts.push(parseFloat(v[i]), c[i + 1] === 20 ? parseFloat(v[i + 1]) : 0)
          else if (c[i] === 304) txt = v[i]
          else if (c[i] === 41 && !th) th = parseFloat(v[i])
          else if (c[i] === 12 && c[i + 1] === 22 && Number.isNaN(tx)) { tx = parseFloat(v[i]); ty = parseFloat(v[i + 1]) }
        }
        if (txt && !Number.isNaN(tx)) addText(read(() => cleanMtext(txt)), tx, ty, th || 2.5, 0, 1, 0, 3)
        break
      }
      case 'TEXT': case 'ATTRIB': {
        if (e.type === 'ATTRIB' && g(70) & 1) break
        const ha = g(72), va = g(e.type === 'ATTRIB' ? 74 : 73), alt = (ha || va) && c.includes(11)
        const h2 = (ha === 1 || ha === 4 ? 1 : ha === 2 ? 2 : 0) as 0 | 1 | 2
        addText(read(() => [cleanText(s(1))]), alt && ha !== 3 && ha !== 5 ? g(11) : g(10), alt && ha !== 3 && ha !== 5 ? g(21) : g(20), g(40), (g(50) * Math.PI) / 180, g(41, 1) || 1, h2, (ha === 4 ? 2 : va) as 0 | 1 | 2 | 3)
        break
      }
      case 'MTEXT': {
        let raw = ''
        for (let i = 0; i < c.length; i++) if (c[i] === 3 || c[i] === 1) raw += v[i]
        const at = g(71, 1) - 1
        const rot = c.includes(11) ? Math.atan2(g(21), g(11)) : (g(50) * Math.PI) / 180
        addText(read(() => cleanMtext(raw)), g(10), g(20), g(40), rot, 1, (at % 3) as 0 | 1 | 2, (3 - Math.floor(at / 3)) as 1 | 2 | 3)
        break
      }
      case 'HATCH': hatch(e, out); break
      case 'INSERT': case 'DIMENSION': case 'ACAD_TABLE': {
        const b = blocks.get(s(2).toUpperCase())
        if (b && depth < 12) {
          const isDim = e.type === 'DIMENSION'
          const rot = isDim ? 0 : (g(50) * Math.PI) / 180, cs = Math.cos(rot), sn = Math.sin(rot)
          const sx = isDim ? 1 : g(41, 1) || 1, sy = isDim ? 1 : g(42, 1) || 1
          const nc = Math.min(500, Math.max(1, g(70, 1))), nr = Math.min(500, Math.max(1, g(71, 1)))
          for (let i = 0; i < (e.type === 'INSERT' ? nc : 1); i++) for (let j = 0; j < (e.type === 'INSERT' ? nr : 1); j++) {
            const dx = i * g(44), dy = j * g(45)
            const mm = isDim ? m : mul(m, mul([cs, sn, -sn, cs, g(10) + dx * cs - dy * sn, g(20) + dx * sn + dy * cs], [sx, 0, 0, sy, -b.x * sx, -b.y * sy]))
            for (const x of b.ents) draw(x, mm, layer, color, depth + 1)
          }
        }
        for (const a of e.sub ?? []) if (a.type === 'ATTRIB') draw(a, m0, layer, color, depth)
        break
      }
      case 'IMAGE': case 'VIEWPORT': {
        if (!opt.ids || (e.type === 'VIEWPORT' && g(69) === 1)) { if (e.type === 'IMAGE') skipped.IMAGE = (skipped.IMAGE ?? 0) + 1; break }
        const w = g(e.type === 'IMAGE' ? 13 : 40), h = g(e.type === 'IMAGE' ? 23 : 41), x = g(10), y = g(20)
        if (e.type === 'VIEWPORT') out([x - w / 2, y - h / 2, x + w / 2, y - h / 2, x + w / 2, y + h / 2, x - w / 2, y + h / 2, x - w / 2, y - h / 2])
        else { const p = (a: number, b: number) => [x + g(11) * a + g(12) * b, y + g(21) * a + g(22) * b]; out([...p(0, 0), ...p(w, 0), ...p(w, h), ...p(0, h), ...p(0, 0), ...p(w, h)]) }
        break
      }
      case 'ATTDEF': case 'POINT': case 'WIPEOUT': break
      default: skipped[e.type] = (skipped[e.type] ?? 0) + 1
    }
  }
  const hatch = (e: Ent, out: (p: number[], k?: number) => void) => {
    const { c, v } = e
    let i = c.indexOf(91)
    if (i < 0) return
    const solid = v[c.indexOf(70)]?.trim() === '1'
    const paths = parseInt(v[i++], 10)
    const n = (k: number, d = 0) => { if (c[i] === k) return parseFloat(v[i++]); return d }
    const loops: number[][] = []
    for (let p = 0; p < paths && i < c.length; p++) {
      while (i < c.length && c[i] !== 92) i++
      const flag = n(92)
      const pts: number[] = []
      if (flag & 2) {
        const hasB = n(72)
        n(73)
        const cnt = n(93), vs: { x: number; y: number; b: number }[] = []
        for (let k = 0; k < cnt; k++) { const x = n(10), y = n(20); vs.push({ x, y, b: hasB ? n(42) : 0 }) }
        pts.push(...poly(vs, true))
      } else {
        const edges = n(93)
        for (let k = 0; k < edges && i < c.length; k++) {
          const t = n(72)
          if (t === 1) { pts.push(n(10), n(20), n(11), n(21)) } else if (t === 2) {
            const cx = n(10), cy = n(20), r = n(40), a = n(50), b = n(51), ccw = n(73)
            const k2 = Math.PI / 180
            pts.push(...(ccw ? arc(cx, cy, r, a * k2, b * k2) : arc(cx, cy, r, -a * k2, -b * k2)))
          } else if (t === 3) {
            const cx = n(10), cy = n(20), mx = n(11), my = n(21), ratio = n(40), a = n(50), b = n(51), ccw = n(73), k2 = Math.PI / 180
            pts.push(...(ccw ? ellipse(cx, cy, mx, my, ratio, a * k2, b * k2) : ellipse(cx, cy, mx, my, -ratio, a * k2, b * k2)))
          } else if (t === 4) {
            const deg = n(94); n(73); n(74)
            const nk = n(95), nc = n(96), kn: number[] = [], cp: number[] = [], w: number[] = []
            for (let q = 0; q < nk; q++) kn.push(n(40))
            for (let q = 0; q < nc; q++) { cp.push(n(10), n(20)); if (c[i] === 42) w.push(n(42)) }
            pts.push(...spline(deg, kn, cp, w))
          } else break
        }
        if (pts.length > 3) pts.push(pts[0], pts[1])
      }
      if (pts.length >= 6) loops.push(pts)
    }
    if (!loops.length) return
    // Pętle łączymy w jeden obrys (po każdej wracamy do punktu startowego),
    // a otwory wycina potem reguła wypełniania „evenodd”.
    const all: number[] = [...loops[0]]
    for (const l of loops.slice(1)) all.push(...l, loops[0][0], loops[0][1])
    out(all, solid ? 1 : 2)
  }
  const ID: Mat = [1, 0, 0, 1, 0, 0]
  const on67 = (e: Ent) => { const i = e.c.indexOf(67); return i >= 0 && parseInt(e.v[i], 10) === 1 }
  const list = paper ? [...(opt.block === '*PAPER_SPACE' ? model.filter(on67) : []), ...(blocks.get(opt.block!)?.ents ?? [])] : model
  for (const e of list) { top = e.id; draw(e, ID, 0, 0, 0) }

  const n = start.length
  const bb = Float64Array.from(bbox)
  return {
    layers, geom: geom.slice(0, gl), start: Uint32Array.from(start), count: Uint32Array.from(count), kind: Uint8Array.from(kind), color: Uint32Array.from(colorA), layer: Uint16Array.from(layerA), dash: Uint16Array.from(dashA), bbox: bb, texts, dashes, extents: extentsOf(bb, n, texts), units, skipped, ...(opt.ids && { ent: Uint32Array.from(ents), top: Uint32Array.from(tops) }),
  }
}

/** Zakres rysunku. Pojedyncze elementy porzucone daleko od rzutu są pomijane. */
function extentsOf(bb: Float64Array, n: number, texts: DxfText[]): [number, number, number, number] {
  const xs: number[] = [], ys: number[] = []
  let e: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity]
  const add = (a: number, b: number, c: number, d: number) => { e = [Math.min(e[0], a), Math.min(e[1], b), Math.max(e[2], c), Math.max(e[3], d)] }
  for (let i = 0; i < n; i++) { add(bb[4 * i], bb[4 * i + 1], bb[4 * i + 2], bb[4 * i + 3]); xs.push(bb[4 * i], bb[4 * i + 2]); ys.push(bb[4 * i + 1], bb[4 * i + 3]) }
  if (!n) { for (const t of texts) add(t.x, t.y, t.x + t.h * 5, t.y + t.h); return Number.isFinite(e[0]) ? e : [0, 0, 1, 1] }
  if (n > 50) {
    xs.sort((a, b) => a - b); ys.sort((a, b) => a - b)
    const q = (a: number[], p: number) => a[Math.min(a.length - 1, Math.floor(a.length * p))]
    const x0 = q(xs, 0.005), x1 = q(xs, 0.995), y0 = q(ys, 0.005), y1 = q(ys, 0.995), w = x1 - x0, h = y1 - y0
    if (w > 0 && h > 0 && (e[2] - e[0] > 6 * w || e[3] - e[1] > 6 * h)) {
      let f: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity]
      for (let i = 0; i < n; i++) if (bb[4 * i] >= x0 - w && bb[4 * i + 2] <= x1 + w && bb[4 * i + 1] >= y0 - h && bb[4 * i + 3] <= y1 + h) f = [Math.min(f[0], bb[4 * i]), Math.min(f[1], bb[4 * i + 1]), Math.max(f[2], bb[4 * i + 2]), Math.max(f[3], bb[4 * i + 3])]
      return f
    }
  }
  return e
}

const css = (c: number) => '#' + c.toString(16).padStart(6, '0')
/** Rysuje model. (ox, oy) to położenie punktu (0,0) rysunku na ekranie, oś Y rysunku rośnie w górę. */
export function drawDxf(g: CanvasRenderingContext2D, d: DxfModel, view: { scale: number; ox: number; oy: number; w: number; h: number }, hidden: Set<number>, lineWidth = 1) {
  const { scale: s, ox, oy, w, h } = view
  const x0 = -ox / s, x1 = (w - ox) / s, y1 = oy / s, y0 = (oy - h) / s
  const n = d.start.length
  g.lineJoin = 'round'
  g.lineCap = 'round'
  g.lineWidth = lineWidth
  const seen = (i: number) => {
    const l = d.layer[i]
    if (hidden.has(l)) return false
    const b = 4 * i
    return d.bbox[b] <= x1 && d.bbox[b + 2] >= x0 && d.bbox[b + 1] <= y1 && d.bbox[b + 3] >= y0
  }
  const trace = (i: number) => {
    const st = d.start[i], c = d.count[i]
    g.moveTo(d.geom[st] * s + ox, oy - d.geom[st + 1] * s)
    for (let k = 1; k < c; k++) g.lineTo(d.geom[st + 2 * k] * s + ox, oy - d.geom[st + 2 * k + 1] * s)
  }
  for (let i = 0; i < n; i++) if (d.kind[i] && seen(i)) {
    g.beginPath(); trace(i)
    g.globalAlpha = d.kind[i] === 1 ? 0.85 : 0.13
    g.fillStyle = css(d.color[i]); g.fill('evenodd')
  }
  g.globalAlpha = 1
  let curColor = -1, curDash = -1, open = 0
  const flush = () => { if (open) { g.stroke(); open = 0 } }
  for (let i = 0; i < n; i++) if (!d.kind[i] && seen(i)) {
    const b = 4 * i
    if ((d.bbox[b + 2] - d.bbox[b]) * s < 0.4 && (d.bbox[b + 3] - d.bbox[b + 1]) * s < 0.4) continue
    const pat = d.dashes[d.dash[i]], per = pat.reduce((a, x) => a + x, 0) * s
    const dash = per > 5 && per < 4000 ? d.dash[i] : 0
    if (d.color[i] !== curColor || dash !== curDash || open > 400) {
      flush()
      if (d.color[i] !== curColor) { g.strokeStyle = css(d.color[i]); curColor = d.color[i] }
      if (dash !== curDash) { g.setLineDash(dash ? pat.map((x) => Math.max(x * s, 1)) : []); curDash = dash }
      g.beginPath()
    }
    trace(i); open++
  }
  flush()
  g.setLineDash([])
  for (const t of d.texts) {
    const px = t.h * s
    if (px < 2.5 || px > 4000 || hidden.has(t.layer)) continue
    const X = t.x * s + ox, Y = oy - t.y * s, reach = px * (4 + Math.max(...t.text.map((q) => q.length)))
    if (X < -reach || X > w + reach || Y < -reach || Y > h + reach) continue
    g.save()
    g.translate(X, Y); g.rotate(-t.rot); g.scale(t.sx, 1)
    // wysokość tekstu w CAD to wysokość wielkich liter, w przeglądarce cały font
    g.font = `${px * 1.38}px Arial, sans-serif`
    g.fillStyle = css(t.color)
    g.textAlign = (['left', 'center', 'right'] as const)[t.ha]
    const lh = px * 1.67, total = px + lh * (t.text.length - 1)
    const top = t.va === 3 ? px : t.va === 2 ? px - total / 2 : px - total
    t.text.forEach((q, k) => g.fillText(q, 0, top + k * lh))
    g.restore()
  }
}
