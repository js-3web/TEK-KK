// Podgląd rysunku lub dokumentu z przesuwaniem, przybliżaniem i zaznaczaniem.
// Wszystko liczymy w „świecie”: dla PDF to punkty strony, dla zdjęcia piksele,
// dla DXF prawdziwe współrzędne z CAD przesunięte do lewego górnego rogu.
// Ekran = świat * skala + przesunięcie.
import { useCallback, useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from 'react'
import { drawDxf, type DxfModel } from '../lib/dxf'
import type { PdfDoc } from '../lib/pdf'

export interface View { s: number; x: number; y: number }
export interface Source {
  space: 'pdf' | 'dxf' | 'img'
  w: number; h: number
  /** współrzędne zapisywane w bazie na współrzędne świata i z powrotem */
  toWorld: (x: number, y: number) => [number, number]
  fromWorld: (x: number, y: number) => [number, number]
  draw: (cv: HTMLCanvasElement, v: View, stop: { cancel?: () => void }) => Promise<void>
  dxf?: DxfModel
}

export async function pdfSource(doc: PdfDoc, pageNo: number): Promise<Source> {
  const page = await doc.getPage(Math.min(Math.max(1, pageNo), doc.numPages))
  const { width: w, height: h } = page.getViewport({ scale: 1 })
  return {
    space: 'pdf', w, h, toWorld: (x, y) => [x * w, y * h], fromWorld: (x, y) => [x / w, y / h],
    draw: async (cv, v, stop) => {
      const task = page.render({ canvas: cv, viewport: page.getViewport({ scale: v.s, offsetX: v.x, offsetY: v.y }) })
      stop.cancel = () => task.cancel()
      await task.promise
    },
  }
}
export function dxfSource(m: DxfModel, hidden: Set<number>, origin?: [number, number, number, number]): Source {
  const [x0, y0, x1, y1] = origin ?? m.extents
  return {
    space: 'dxf', w: Math.max(x1 - x0, 1e-6), h: Math.max(y1 - y0, 1e-6), dxf: m,
    toWorld: (x, y) => [x - x0, y1 - y], fromWorld: (x, y) => [x + x0, y1 - y],
    draw: async (cv, v) => {
      const g = cv.getContext('2d')!
      g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height)
      drawDxf(g, m, { scale: v.s, ox: v.x - x0 * v.s, oy: v.y + y1 * v.s, w: cv.width, h: cv.height }, hidden, Math.max(1, cv.width / 1600))
    },
  }
}
export async function imgSource(blob: Blob): Promise<Source> {
  const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' })
  return {
    space: 'img', w: bmp.width, h: bmp.height, toWorld: (x, y) => [x * bmp.width, y * bmp.height], fromWorld: (x, y) => [x / bmp.width, y / bmp.height],
    draw: async (cv, v) => { const g = cv.getContext('2d')!; g.setTransform(v.s, 0, 0, v.s, v.x, v.y); g.drawImage(bmp, 0, 0); g.setTransform(1, 0, 0, 1, 0, 0) },
  }
}

const mkCanvas = (w: number, h: number) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); return c }
/** Porównanie rewizji: najpierw usuwa kolory rysunku, żeby niebieska linia projektanta nie udawała zmiany, potem barwi kreski. */
function tint(c: HTMLCanvasElement, color: string) { const g = c.getContext('2d')!; g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'saturation'; g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height); g.globalCompositeOperation = 'lighten'; g.fillStyle = color; g.fillRect(0, 0, c.width, c.height); g.globalCompositeOperation = 'source-over' }

export type Tool = 'pan' | 'pin' | 'rect' | 'ink'
export interface ViewportApi { zoom: (k: number) => void; fit: () => void }
const BLEED = 0.15 // zapas obrazu poza ekranem, żeby przy przesuwaniu nie było białych brzegów

export function Viewport({ src, old, tool, onTap, onDraw, overlay, api, focus, children }: {
  src: Source; old?: Source | null; tool: Tool
  onTap?: (x: number, y: number) => void
  onDraw?: (pts: number[], done: boolean) => void
  overlay: (toScreen: (x: number, y: number) => [number, number]) => ReactNode
  api?: Ref<ViewportApi>; /** s: skala, w której pokazać miejsce. Bez niej przybliżamy tylko trochę. */
  focus?: { x: number; y: number; key: string; s?: number } | null; children?: ReactNode
}) {
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [view, setView] = useState<View | null>(null)
  const [busy, setBusy] = useState(false)
  const shown = useRef<{ v: View; k: number; bx: number; by: number } | null>(null)
  const lastSrc = useRef<{ w: number; h: number; space: string } | null>(null)

  const fit = useCallback(() => {
    if (!size.w) return
    const s = Math.min(size.w / src.w, size.h / src.h) * 0.96
    setView({ s, x: (size.w - src.w * s) / 2, y: (size.h - src.h * s) / 2 })
  }, [size.w, size.h, src.w, src.h])

  useEffect(() => {
    const el = box.current!
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  // Nowy arkusz o innym wymiarze: pokaż całość. Ta sama wielkość (np. inna rewizja): zostań w tym samym miejscu.
  useEffect(() => {
    if (!size.w) return
    const p = lastSrc.current
    if (!p || p.space !== src.space || Math.abs(p.w - src.w) > src.w * 0.02 || Math.abs(p.h - src.h) > src.h * 0.02) { fit(); lastSrc.current = { w: src.w, h: src.h, space: src.space } }
  }, [src, size.w, size.h, fit])

  const min = size.w ? Math.min(size.w / src.w, size.h / src.h) * 0.3 : 0
  const max = size.w ? Math.max(size.w / src.w, size.h / src.h) * (src.space === 'dxf' ? 400 : 40) : 1
  const zoomAt = useCallback((k: number, cx: number, cy: number) => setView((v) => {
    if (!v) return v
    const s = Math.min(max, Math.max(min, v.s * k)), q = s / v.s
    return { s, x: cx - (cx - v.x) * q, y: cy - (cy - v.y) * q }
  }), [min, max])
  useImperativeHandle(api, () => ({ zoom: (k) => zoomAt(k, size.w / 2, size.h / 2), fit }), [zoomAt, fit, size])
  // Skok do wskazanej pinezki
  const ready = size.w > 0
  useEffect(() => {
    if (!focus || !ready) return
    const [wx, wy] = src.toWorld(focus.x, focus.y)
    setView((v) => { const f = Math.min(size.w / src.w, size.h / src.h), s = focus.s ? Math.min(max, Math.max(f, focus.s)) : Math.max(v?.s ?? f, f * 2.2); return { s, x: size.w / 2 - wx * s, y: size.h / 2 - wy * s } })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.key, ready, src.space])

  // Podczas ruchu przesuwamy gotowy obraz, a po chwili rysujemy go od nowa w pełnej ostrości.
  useEffect(() => {
    const c = canvas.current, r = shown.current
    if (c && view && r) c.style.transform = `translate(${view.x - (r.v.x + r.bx) * (view.s / r.v.s)}px, ${view.y - (r.v.y + r.by) * (view.s / r.v.s)}px) scale(${view.s / r.v.s})`
  }, [view])
  useEffect(() => {
    if (!view || !size.w) return
    const stop: { cancel?: () => void } = {}
    let dead = false
    const t = setTimeout(async () => {
      setBusy(true)
      const bx = Math.round(size.w * BLEED), by = Math.round(size.h * BLEED), W = size.w + 2 * bx, H = size.h + 2 * by
      const k = Math.min(window.devicePixelRatio || 1, Math.sqrt(12e6 / (W * H)))
      const v = { s: view.s * k, x: (view.x + bx) * k, y: (view.y + by) * k }
      const cw = Math.round(W * k), ch = Math.round(H * k)
      try {
        const out = mkCanvas(cw, ch)
        await src.draw(out, v, stop)
        if (old && !dead) {
          const o = mkCanvas(cw, ch)
          await old.draw(o, v, stop)
          tint(out, '#0a58ca'); tint(o, '#dc2626')
          const g = out.getContext('2d')!
          g.globalCompositeOperation = 'multiply'; g.drawImage(o, 0, 0); g.globalCompositeOperation = 'source-over'
        }
        const c = canvas.current
        if (dead || !c) return
        c.width = cw; c.height = ch
        c.style.width = W + 'px'; c.style.height = H + 'px'
        c.getContext('2d')!.drawImage(out, 0, 0)
        shown.current = { v: { ...view }, k, bx, by }
        c.style.transform = `translate(${-bx}px, ${-by}px)`
        setBusy(false)
      } catch (e) { if ((e as Error).name !== 'RenderingCancelledException') { console.error(e); setBusy(false) } }
    }, shown.current ? 110 : 0)
    return () => { dead = true; clearTimeout(t); stop.cancel?.() }
  }, [view, size, src, old])

  // ---------- palce, rysik, mysz ----------
  const pts = useRef(new Map<number, { x: number; y: number }>())
  const g = useRef<{ mode: 'none' | 'pan' | 'pinch' | 'draw'; moved: boolean; sx: number; sy: number; pen: boolean; line: number[] }>({ mode: 'none', moved: false, sx: 0, sy: 0, pen: false, line: [] })
  const at = (e: React.PointerEvent) => { const r = box.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top } }
  const stored = (p: { x: number; y: number }): [number, number] => src.fromWorld((p.x - view!.x) / view!.s, (p.y - view!.y) / view!.s)
  const down = (e: React.PointerEvent) => {
    if (!view || (e.target as HTMLElement).closest('.vtools, .layers, .pin, .vload')) return
    const p = at(e)
    try { box.current!.setPointerCapture(e.pointerId) } catch { /* zdarzenie testowe */ }
    pts.current.set(e.pointerId, p)
    const s = g.current
    if (e.pointerType === 'pen') s.pen = true
    if (pts.current.size === 2) { if (s.mode === 'draw') onDraw?.([], false); s.mode = 'pinch'; s.moved = true; return }
    const draws = (tool === 'ink' || tool === 'rect') && e.button === 0 && !(s.pen && e.pointerType === 'touch')
    s.mode = draws ? 'draw' : 'pan'; s.moved = false; s.sx = p.x; s.sy = p.y
    if (draws) { s.line = [...stored(p)]; onDraw?.(s.line, false) }
  }
  const move = (e: React.PointerEvent) => {
    const prev = pts.current.get(e.pointerId)
    if (!prev || !view) return
    const p = at(e), s = g.current
    if (s.mode === 'pinch' && pts.current.size >= 2) {
      const other = [...pts.current.entries()].find(([id]) => id !== e.pointerId)![1]
      const d0 = Math.hypot(prev.x - other.x, prev.y - other.y), d1 = Math.hypot(p.x - other.x, p.y - other.y)
      const m0 = { x: (prev.x + other.x) / 2, y: (prev.y + other.y) / 2 }, m1 = { x: (p.x + other.x) / 2, y: (p.y + other.y) / 2 }
      setView((v) => v && ({ ...v, x: v.x + m1.x - m0.x, y: v.y + m1.y - m0.y }))
      if (d0 > 5) zoomAt(d1 / d0, m1.x, m1.y)
    } else if (s.mode === 'pan') {
      if (!s.moved && Math.hypot(p.x - s.sx, p.y - s.sy) > 6) s.moved = true
      if (s.moved) setView((v) => v && ({ ...v, x: v.x + p.x - prev.x, y: v.y + p.y - prev.y }))
      else return
    } else if (s.mode === 'draw') {
      const n = s.line.length
      const q = stored(p)
      if (tool === 'rect') s.line = [s.line[0], s.line[1], ...q]
      else if (n < 2 || Math.hypot(p.x - prev.x, p.y - prev.y) > 1.5) s.line = [...s.line, ...q]
      else return
      s.moved = true
      onDraw?.(s.line, false)
    }
    pts.current.set(e.pointerId, p)
  }
  const up = (e: React.PointerEvent) => {
    if (!pts.current.delete(e.pointerId)) return
    const s = g.current
    if (s.mode === 'draw') { onDraw?.(s.line, true); s.line = [] } else if (s.mode === 'pan' && !s.moved && e.type === 'pointerup' && view) onTap?.(...stored({ x: s.sx, y: s.sy }))
    s.mode = pts.current.size ? 'pan' : 'none'
    if (pts.current.size) s.moved = true
  }
  useEffect(() => {
    const el = box.current!
    const wheel = (e: WheelEvent) => {
      if ((e.target as HTMLElement).closest('.layers')) return
      e.preventDefault()
      const r = el.getBoundingClientRect()
      const dy = e.deltaMode === 1 ? e.deltaY * 30 : e.deltaY
      zoomAt(Math.exp(-Math.max(-240, Math.min(240, dy)) * (e.ctrlKey ? 0.01 : 0.0022)), e.clientX - r.left, e.clientY - r.top)
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [zoomAt])

  return (
    <div className={'vport' + (tool !== 'pan' ? ' pick' : '')} ref={box} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      <canvas ref={canvas} />
      <svg className="ov">{view && overlay((x, y) => { const [wx, wy] = src.toWorld(x, y); return [wx * view.s + view.x, wy * view.s + view.y] })}</svg>
      {busy && <div className="vload">Rysuję…</div>}
      {children}
    </div>
  )
}
