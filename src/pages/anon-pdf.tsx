// Podgląd PDF w anonimizatorze: wszystkie strony jedna pod drugą, powiększanie, znalezione dane i zasłony.
// Rysujemy tylko strony blisko ekranu, dlatego dokument z setkami stron nie zapełnia pamięci.
import { CopyCheck, Eraser, X, ZoomIn, ZoomOut } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import type { DocView, PageView } from '../lib/anon/batch'
import { anon, useAnon } from '../lib/anon/client'
import type { Box } from '../lib/anon/pdf-read'
import { toast } from '../ui/ui'

const ZOOM = [0.5, 0.75, 1, 1.5, 2, 3, 4, 6]
const pct = (n: number, of: number) => `${(n / of) * 100}%`
const run = (p: Promise<unknown>) => void p.catch((e: Error) => toast(e.message, true))
export const whole = (b: Box, w: number, h: number) => b[0] <= 0 && b[1] <= 0 && b[2] >= w && b[3] >= h

/** page i onPage: strona widoczna na środku. jump: numer rośnie, gdy trzeba przewinąć do `page` (strzałki, lista, „Pokaż”). */
export function PdfView({ doc, look, toggle, page, onPage, jump }: { doc: DocView; look: string; toggle: (k: string) => void; page: number; onPage: (p: number) => void; jump: number }) {
  const box = useRef<HTMLDivElement>(null), [zoom, setZoom] = useState(1), [draw, setDraw] = useState(false), [width, setWidth] = useState(0), [near, setNear] = useState<Set<number>>(new Set()), hold = useRef<{ x: number; y: number; fx: number; fy: number } | null>(null), quiet = useRef(0)
  const at = (i: number) => box.current?.querySelector<HTMLElement>(`[data-page="${i}"]`)
  useEffect(() => { const o = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width))); o.observe(box.current!); return () => o.disconnect() }, [])
  useEffect(() => { // które strony są na ekranie albo tuż obok
    const o = new IntersectionObserver((l) => setNear((s) => { const n = new Set(s); for (const e of l) { const i = +(e.target as HTMLElement).dataset.page!; if (e.isIntersecting) n.add(i); else n.delete(i) } return n }), { root: box.current, rootMargin: '70% 0px' })
    box.current!.querySelectorAll('[data-page]').forEach((x) => o.observe(x))
    return () => o.disconnect()
  }, [doc.pages])
  useLayoutEffect(() => { const el = at(page); if (el && width) { quiet.current = Date.now() + 250; box.current!.scrollTop = el.offsetTop - 8 } }, [jump, width > 0]) // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { // po zmianie powiększenia ten sam punkt zostaje pod kursorem
    const h = hold.current, b = box.current!
    if (h) { quiet.current = Date.now() + 250; b.scrollLeft = h.fx * b.scrollWidth - h.x; b.scrollTop = h.fy * b.scrollHeight - h.y; hold.current = null }
  }, [zoom])
  const scale = (dir: number, x?: number, y?: number) => {
    const b = box.current!, px = x ?? b.clientWidth / 2, py = y ?? b.clientHeight / 2, z = ZOOM[Math.min(ZOOM.length - 1, Math.max(0, ZOOM.indexOf(zoom) + dir))]
    if (z !== zoom) { hold.current = { x: px, y: py, fx: (b.scrollLeft + px) / b.scrollWidth, fy: (b.scrollTop + py) / b.scrollHeight }; setZoom(z) }
  }
  const wheel = useRef(scale)
  useEffect(() => { wheel.current = scale })
  useEffect(() => { // Ctrl + kółko powiększa stronę zamiast całej aplikacji (React nie pozwala tu zatrzymać przeglądarki)
    const b = box.current!; let last = 0
    const f = (e: WheelEvent) => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); if (Date.now() - last < 90) return; last = Date.now(); const r = b.getBoundingClientRect(); wheel.current(e.deltaY < 0 ? 1 : -1, e.clientX - r.left, e.clientY - r.top) }
    b.addEventListener('wheel', f, { passive: false })
    return () => b.removeEventListener('wheel', f)
  }, [])
  const scrolled = () => {
    if (Date.now() < quiet.current) return
    const b = box.current!, mid = b.scrollTop + b.clientHeight * 0.4
    let i = page
    while (i + 1 < doc.pages && (at(i + 1)?.offsetTop ?? Infinity) <= mid) i++
    while (i > 0 && (at(i)?.offsetTop ?? 0) > mid) i--
    if (i !== page) onPage(i)
  }
  return <div className="an-pagebox">
    <div className="row wrap an-tools"><button className={'btn sm' + (draw ? ' pri' : '')} aria-pressed={draw} onClick={() => setDraw(!draw)}><Eraser />{draw ? 'Zakończ zasłanianie' : 'Zasłoń prostokątem'}</button>
      <button className="btn ico sm" aria-label="Pomniejsz" disabled={zoom === ZOOM[0]} onClick={() => scale(-1)}><ZoomOut /></button><span className="tiny an-zoom">{Math.round(zoom * 100)}%</span><button className="btn ico sm" aria-label="Powiększ" disabled={zoom === ZOOM.at(-1)} onClick={() => scale(1)}><ZoomIn /></button>
      <span className="tiny muted an-hint">{draw ? 'Przeciągnij po podpisie, pieczątce albo tabliczce. Zasłonę możesz potem powtórzyć na wszystkich stronach.' : 'Kliknij zaznaczenie albo zasłonę, żeby zmienić decyzję. Ctrl i kółko myszy powiększa.'}</span></div>
    <div ref={box} className="an-scroll" onScroll={scrolled} tabIndex={0} aria-label="Strony dokumentu">
      {doc.sizes.map(([w, h], i) => <PageBoxView key={i} doc={doc} page={i} w={w} h={h} near={near.has(i)} width={Math.max(0, width - 4) * zoom} draw={draw} look={look} toggle={toggle} />)}
    </div>
  </div>
}

function PageBoxView({ doc, page, w, h, near, width, draw, look, toggle }: { doc: DocView; page: number; w: number; h: number; near: boolean; width: number; draw: boolean; look: string; toggle: (k: string) => void }) {
  const { version } = useAnon(), cv = useRef<HTMLCanvasElement>(null), wrap = useRef<HTMLDivElement>(null), have = useRef(0), [ready, setReady] = useState(false), [fail, setFail] = useState('')
  const [data, setData] = useState<PageView | null>(null), [r, setR] = useState<Box | null>(null), from = useRef<[number, number] | null>(null)
  const need = Math.round(Math.min(width * Math.min(2, devicePixelRatio || 1), 6000)), done = look === 'wynik', todo = doc.todo.find((x) => x.page === page)
  useEffect(() => {
    if (!near || !need) { if (!near && have.current && cv.current) { cv.current.width = cv.current.height = 0; have.current = 0; setReady(false) } return }
    if (have.current >= need * 0.8) return
    let live = true
    const t = setTimeout(() => void anon.image(doc.id, page, need).then((x) => { // chwila zwłoki: przy szybkim przewijaniu nie rysujemy stron, które tylko mignęły
      if (!live || !cv.current) return
      cv.current.width = x.w; cv.current.height = x.h
      cv.current.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(x.px.buffer as ArrayBuffer, x.px.byteOffset, x.px.length), x.w, x.h), 0, 0)
      have.current = need; setReady(true); setFail('')
    }, (e: Error) => live && setFail(e.message)), 90)
    return () => { live = false; clearTimeout(t) }
  }, [doc.id, page, near, need])
  useEffect(() => { if (!near) return; let live = true; anon.boxes(doc.id, page).then((x) => live && setData(x), () => {}); return () => { live = false } }, [doc.id, page, version, near])
  const at = (e: PointerEvent): [number, number] => { const b = wrap.current!.getBoundingClientRect(); return [Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)) * w, Math.min(1, Math.max(0, (e.clientY - b.top) / b.height)) * h] }
  const rect = (a: [number, number], b: [number, number]): Box => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])]
  const css = (b: Box) => ({ left: pct(b[0], w), top: pct(b[1], h), width: pct(b[2] - b[0], w), height: pct(b[3] - b[1], h) })
  // zasłony leżą na znalezionych danych, a propozycje pod nimi, żeby dało się kliknąć i jedno, i drugie
  const pics = (on: boolean) => near && data?.marks.map((m, i) => (m.on !== on || (done && !on) ? null : <div key={'g' + i} className={'an-box an-gfx ' + (done ? 'out' : m.on ? 'on' : 'off')} style={css(m.box)}>{!done && <>
        <button type="button" tabIndex={-1} className="an-pic" aria-label={m.on ? 'Odsłoń grafikę' : 'Zasłoń grafikę'} title={`${m.on ? 'Zasłonięte' : 'Propozycja'}: ${m.why}. Kliknij, żeby ${m.on ? 'odsłonić' : 'zasłonić'}`} onClick={() => !draw && run(anon.setMark(doc.id, page, i, !m.on))} />
        {m.n > 1 && !draw && <div className={'an-mb' + (m.box[0] < w / 2 ? ' left' : '')}><button type="button" onClick={() => run(anon.setMark(doc.id, page, i, !m.on, true))}>{m.on ? <X size={14} /> : <CopyCheck size={14} />}{m.on ? 'Odsłoń' : 'Zasłoń'} na {m.n} str.</button></div>}</>}</div>))
  return <div data-page={page} style={{ width }} className="an-sheet">
    <div className="tiny muted an-no">Strona {page + 1}{todo && <b> · sprawdź: {todo.why}</b>}</div>
    <div ref={wrap} className={'an-page' + (draw ? ' draw' : '')} style={{ aspectRatio: `${w} / ${h}` }}
      onPointerDown={(e) => { if (!draw || e.button || (e.target as HTMLElement).closest('.an-mb')) return; e.currentTarget.setPointerCapture(e.pointerId); from.current = at(e); setR(null) }}
      onPointerMove={(e) => { if (from.current) setR(rect(from.current, at(e))) }}
      onPointerUp={(e) => { if (!from.current) return; const b = rect(from.current, at(e)); from.current = null; setR(null); if (b[2] - b[0] > 3 && b[3] - b[1] > 3) run(anon.addMask(doc.id, page, b)) }} onPointerCancel={() => { from.current = null; setR(null) }}>
      <canvas ref={cv} aria-label={`Strona ${page + 1}`} />
      {!ready && <div className="an-wait muted small">{fail || 'Wczytuję stronę…'}</div>}
      {pics(false)}
      {near && data?.boxes.map((b, i) => (done && !b.on ? null : <button key={i} type="button" tabIndex={-1} title={b.token} className={'an-box ' + (done ? 'out' : b.on ? 'on' : 'off')} style={css(b.box)} onClick={() => !draw && toggle(b.key)}>{done && <span>{b.token}</span>}</button>))}
      {pics(true)}
      {near && data?.masks.map(({ box: b, n }, i) => { const all = whole(b, w, h); return <div key={'m' + i} className={'an-box mask' + (!done && all ? ' whole' : '')} style={css(b)}><div className="an-mb">
        {!all && doc.pages > 1 && n < 2 && <button type="button" title="Zasłoń to samo miejsce na wszystkich stronach tego rozmiaru" onClick={() => run(anon.repeatMask(doc.id, page, i))}><CopyCheck size={14} />Na wszystkich</button>}
        {!all && n > 1 && <button type="button" title="Zdejmij tę zasłonę ze wszystkich stron" onClick={() => run(anon.dropMask(doc.id, page, i, true))}><X size={14} />Ze wszystkich ({n})</button>}
        <button type="button" aria-label="Usuń zasłonę" title={all ? 'Odsłoń stronę' : 'Usuń zasłonę'} onClick={() => run(anon.dropMask(doc.id, page, i))}><X size={14} />{all ? 'Odsłoń stronę' : ''}</button></div></div> })}
      {r && <div className="an-box on" style={css(r)} />}
    </div>
  </div>
}
