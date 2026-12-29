// Podgląd rysunku DXF w anonimizatorze: znalezione dane, zasłony i wersja „na gotowo”.
import { ChevronLeft, ChevronRight, Eraser, Maximize, Minus, Plus } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { DocView, DxfLook, DxfMark } from '../lib/anon/batch'
import { anon, useAnon } from '../lib/anon/client'
import { finished, markPoly, textBox } from '../lib/anon/dxf-view'
import type { Box } from '../lib/anon/pdf-read'
import type { DxfModel, DxfText } from '../lib/dxf'
import { Chk, Empty, toast } from '../ui/ui'
import { dxfSource, Viewport, type ViewportApi } from '../ui/viewport'

let pen: CanvasRenderingContext2D | null = null
/** Szerokość tekstu, gdy wielka litera ma wysokość 1. Ta sama czcionka co w `drawDxf`. */
const width = (s: string) => { pen ??= document.createElement('canvas').getContext('2d')!; pen.font = '138px Arial, sans-serif'; return pen.measureText(s).width / 100 }
type Pt = [number, number]
interface Shape { m: DxfMark; h: number; pts: Pt[] }
const mid = (p: Pt[]): Pt => [(p[0][0] + p[2][0]) / 2, (p[0][1] + p[2][1]) / 2]
const inside = (p: Pt[], x: number, y: number) => { let s = 0; for (let i = 0; i < 4; i++) { const a = p[i], b = p[(i + 1) % 4]; s += Math.sign((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])) } return Math.abs(s) >= 3 }
const TINY = 9 // napis niższy niż tyle pikseli pokazujemy kropką, inaczej na całym arkuszu nie byłoby go widać

export function DxfView({ doc, space, look, toggle }: { doc: DocView; space: number; look: string; toggle: (k: string) => void }) {
  const { version } = useAnon(), api = useRef<ViewportApi>(null), screen = useRef<((x: number, y: number) => Pt) | null>(null)
  const [m, setM] = useState<DxfModel | null>(null), [d, setD] = useState<DxfLook | null>(null), [draw, setDraw] = useState(false), [r, setR] = useState<number[] | null>(null), [off, setOff] = useState(true), [cur, setCur] = useState(-1)
  const err = (e: Error) => toast(e.message, true), done = look === 'wynik'
  useEffect(() => { let live = true; setM(null); setD(null); setCur(-1); anon.drawing(doc.id, space).then((x) => live && setM(x), err); return () => { live = false } }, [doc.id, space])
  useEffect(() => { let live = true; anon.look(doc.id, space).then((x) => live && setD(x), err); return () => { live = false } }, [doc.id, space, version])
  const dark = useMemo(() => (m?.layers ?? []).flatMap((l, i) => (l.visible ? [] : [i])), [m])
  const frame = useMemo((): Box | undefined => { // zakres razem z napisami, żeby opis przy krawędzi nie wypadł poza ekran
    if (!m) return
    const [...e] = m.extents
    for (const t of m.texts) { const b = textBox(t, Math.max(...t.text.map(width)) * t.h); e[0] = Math.min(e[0], b[0]); e[1] = Math.min(e[1], b[1]); e[2] = Math.max(e[2], b[2]); e[3] = Math.max(e[3], b[3]) }
    return e as Box
  }, [m])
  const src = useMemo(() => m && d && dxfSource(done ? finished(m, d) : m, new Set(off ? [] : dark), frame), [m, d, done, off, dark, frame])
  const shapes = useMemo(() => {
    const by = new Map<number, DxfText[]>()
    for (const t of m?.texts ?? []) if (off || !dark.includes(t.layer)) by.set(t.ent!, [...(by.get(t.ent!) ?? []), t]) // ten sam napis z bloku może być na rysunku kilka razy
    return (d?.marks ?? []).flatMap((k): Shape[] => (by.get(k.ent) ?? []).map((t) => ({ m: k, h: t.h, pts: markPoly(t, k, width) })))
  }, [m, d, off, dark])
  if (!m || !d || !src) return <div className="an-wait an-dxf muted small">Wczytuję rysunek…</div>
  if (!m.start.length && !m.texts.length) return <Empty title="Tu nic nie ma">Ten arkusz jest pusty. Wybierz inny z listy.</Empty>
  const go = (k: number) => setCur((cur + k + shapes.length) % shapes.length), at = shapes[cur]
  const tap = (x: number, y: number) => { // najmniejsze zaznaczenie pod palcem, z zapasem kilku pikseli
    const to = screen.current!, [px, py] = to(x, y), near = shapes.map((s) => ({ s, p: s.pts.map(([a, b]) => to(a, b)) })).filter(({ p }) => inside(p, px, py) || Math.hypot(mid(p)[0] - px, mid(p)[1] - py) < 12)
    if (!done && near.length) toggle(near.sort((a, b) => Math.hypot(mid(a.p)[0] - px, mid(a.p)[1] - py) - Math.hypot(mid(b.p)[0] - px, mid(b.p)[1] - py))[0].s.m.key)
  }
  const drawn = (p: number[], end: boolean) => {
    if (p.length !== 4 || !end) { setR(p.length === 4 ? p : null); return }
    setR(null)
    const [a, b] = [screen.current!(p[0], p[1]), screen.current!(p[2], p[3])]
    if (Math.abs(a[0] - b[0]) > 4 && Math.abs(a[1] - b[1]) > 4) anon.addMask(doc.id, space, [Math.min(p[0], p[2]), Math.min(p[1], p[3]), Math.max(p[0], p[2]), Math.max(p[1], p[3])]).catch(err)
  }
  const rect = (b: Box | number[], xy: (x: number, y: number) => Pt) => { const [x0, y0] = xy(b[0], b[1]), [x1, y1] = xy(b[2], b[3]); return { x: Math.min(x0, x1), y: Math.min(y0, y1), width: Math.abs(x1 - x0), height: Math.abs(y1 - y0) } }
  return <div className="an-pagebox">
    <div className="row wrap an-tools"><button className={'btn sm' + (draw ? ' pri' : '')} aria-pressed={draw} onClick={() => setDraw(!draw)}><Eraser />{draw ? 'Zakończ zasłanianie' : 'Zasłoń prostokątem'}</button>
      {shapes.length > 0 && !done && <div className="row"><button className="btn ico sm" aria-label="Poprzednie znalezisko" onClick={() => go(cur < 0 ? 0 : -1)}><ChevronLeft /></button><span className="small nowrap">{cur < 0 ? `Znaleziska: ${shapes.length}` : `${cur + 1} z ${shapes.length}`}</span><button className="btn ico sm" aria-label="Następne znalezisko" onClick={() => go(1)}><ChevronRight /></button></div>}
      {dark.length > 0 && <Chk v={off} set={setOff}><span className="small">Pokaż wyłączone warstwy</span></Chk>}
      <span className="tiny muted an-hint">{draw ? 'Przeciągnij po logo, podpisie albo całej tabliczce. Wszystko pod prostokątem zniknie z pliku.' : done ? 'Tak będzie wyglądał zapisany rysunek.' : 'Kliknij zaznaczenie, żeby je ukryć albo zostawić. Kółkiem myszy przybliżasz.'}</span></div>
    <div className="an-dxf"><Viewport src={src} tool={draw ? 'rect' : 'pan'} api={api} onTap={tap} onDraw={drawn} focus={at ? { x: mid(at.pts)[0], y: mid(at.pts)[1], key: `${cur}`, s: 20 / at.h } : null} overlay={(xy) => {
      screen.current = xy
      return <>
        {!done && shapes.map((s, i) => {
          const p = s.pts.map(([x, y]) => xy(x, y)), c = 'an-dx ' + (s.m.on ? 'on' : 'off') + (i === cur ? ' cur' : '')
          return Math.hypot(p[0][0] - p[3][0], p[0][1] - p[3][1]) < TINY ? <circle key={i} className={c} cx={mid(p)[0]} cy={mid(p)[1]} r={i === cur ? 8 : 5} /> : <polygon key={i} className={c} points={p.map((q) => q.join(',')).join(' ')} />
        })}
        {d.masks.map((b, i) => { const q = rect(b, xy); return <g key={'m' + i}><rect className={'an-dx mask' + (done ? ' done' : '')} {...q} />{!done && <g className="pin" role="button" aria-label="Usuń zasłonę" onClick={() => void anon.dropMask(doc.id, space, i).catch(err)} transform={`translate(${q.x + q.width} ${q.y})`}><circle r={12} fill="var(--crit)" /><path d="M-4 -4L4 4M4 -4L-4 4" stroke="#fff" strokeWidth={2} /></g>}</g> })}
        {r && <rect className="an-dx on" {...rect(r, xy)} />}
      </>
    }}>
      <div className="vtools"><button className="btn ico" aria-label="Przybliż" onClick={() => api.current?.zoom(1.5)}><Plus /></button><button className="btn ico" aria-label="Oddal" onClick={() => api.current?.zoom(1 / 1.5)}><Minus /></button><button className="btn ico" aria-label="Pokaż całość" onClick={() => api.current?.fit()}><Maximize /></button></div>
    </Viewport></div>
  </div>
}
