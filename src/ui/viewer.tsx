// Przeglądarka rysunków i dokumentów z uwagami przypiętymi do miejsca.
import { ArrowLeft, ChevronLeft, ChevronRight, Layers, List, Maximize, MapPin, Minus, Pencil, Plus, Square, Undo2, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { DxfModel } from '../lib/dxf'
import { loadFile } from '../lib/files'
import type { PdfDoc } from '../lib/pdf'
import { update } from '../lib/store'
import type { Issue, IssueKind, Shape } from '../lib/types'
import { IssueDrawer, IssueRow, NewIssue } from '../pages/issues'
import { Chk, Empty, go, toast, useStored } from './ui'
import { dxfSource, imgSource, pdfSource, Viewport, type Source, type Tool, type ViewportApi } from './viewport'

export type FileType = 'pdf' | 'dxf' | 'img'
type Loaded = { type: 'pdf'; doc: PdfDoc } | { type: 'dxf'; model: DxfModel } | { type: 'img'; src: Source }
const NO_LAYERS = new Set<number>()

function parseInWorker(buf: ArrayBuffer): Promise<DxfModel> {
  return new Promise((ok, bad) => {
    const w = new Worker(new URL('../lib/dxf.worker.ts', import.meta.url), { type: 'module' })
    w.onmessage = (e: MessageEvent<{ ok?: DxfModel; error?: string }>) => { w.terminate(); if (e.data.ok) ok(e.data.ok); else bad(new Error(e.data.error)) }
    w.onerror = () => { w.terminate(); bad(new Error('Nie udało się odczytać pliku DXF')) }
    w.postMessage(buf, [buf])
  })
}
/** Pobiera i otwiera plik. Zwalnia pamięć po zamknięciu. */
function useLoaded(path: string | null | undefined, type: FileType) {
  const [s, setS] = useState<{ path: string | null; data: Loaded | null; error: string | null }>({ path: null, data: null, error: null })
  useEffect(() => {
    if (!path) return
    let live = true, close: (() => void) | undefined
    void (async () => {
      try {
        const blob = await loadFile(path)
        let data: Loaded
        if (type === 'pdf') {
          const { openPdf } = await import('../lib/pdf')
          const doc = await openPdf(blob)
          close = () => void doc.loadingTask.destroy()
          data = { type, doc }
        } else if (type === 'dxf') data = { type, model: await parseInWorker(await blob.arrayBuffer()) }
        else data = { type, src: await imgSource(blob) }
        if (live) setS({ path, data, error: null })
        else close?.()
      } catch (e) { if (live) setS({ path, data: null, error: /password/i.test((e as Error).name) ? 'Ten PDF jest zabezpieczony hasłem' : (e as Error).message }) }
    })()
    return () => { live = false; close?.() }
  }, [path, type])
  return s.path === path ? s : { path: null, data: null, error: null }
}
function useSource(l: Loaded | null, page: number, hidden: Set<number>, origin?: DxfModel['extents']): Source | null {
  const [src, setSrc] = useState<Source | null>(null)
  useEffect(() => {
    let live = true
    if (!l) setSrc(null)
    else if (l.type === 'pdf') pdfSource(l.doc, page).then((s) => { if (live) setSrc(s) }, () => {})
    else if (l.type === 'dxf') setSrc(dxfSource(l.model, hidden, origin))
    else setSrc(l.src)
    return () => { live = false }
  }, [l, page, hidden, origin])
  return src
}

const COLORS: Record<number, string> = { 1: '#6b757b', 2: '#1f5f9e', 3: '#e09a00', 4: '#b42318' }
export const pinColor = (i: Issue) => (i.status === 'zamknieta' ? '#1c7443' : COLORS[i.weight])

export function Viewer({ projectId, title, subtitle, path, type, compare, issues, link, defaultKind, canAdd, backTo, focusId, header, banner, startPage }: {
  projectId: string; title: string; subtitle: ReactNode; path: string; type: FileType
  compare?: { path: string; label: string; current: string } | null
  issues: Issue[]; link: Partial<Issue>; defaultKind: IssueKind; canAdd: boolean; backTo: string; focusId?: string | null; header?: ReactNode; banner?: ReactNode; startPage?: number
}) {
  const main = useLoaded(path, type), second = useLoaded(compare?.path, type)
  const focused = issues.find((i) => i.id === focusId)
  const [page, setPage] = useState(focused?.page ?? startPage ?? 1)
  const [hidden, setHidden] = useState<Set<number>>(NO_LAYERS)
  const [tool, setTool] = useState<Tool>('pan')
  const [panel, setPanel] = useState<'' | 'list' | 'layers'>(() => (innerWidth > 1100 ? 'list' : ''))
  const [open, setOpen] = useState<string | null>(focusId ?? null)
  const [spot, setSpot] = useState(focused && focused.x !== null ? { x: focused.x, y: focused.y!, key: focused.id } : null)
  const [draft, setDraft] = useState<Partial<Issue> | null>(null)
  const [line, setLine] = useState<number[]>([])
  const [strokes, setStrokes] = useState<number[][]>([])
  const [moving, setMoving] = useState<Issue | null>(null)
  const [closed, setClosed] = useStored<'tak' | 'nie'>('pokaz-zamkniete', 'nie')
  const api = useRef<ViewportApi>(null)
  const pages = main.data?.type === 'pdf' ? main.data.doc.numPages : 1
  const model = main.data?.type === 'dxf' ? main.data.model : null
  const src = useSource(main.data, page, hidden, model?.extents)
  const old = useSource(compare ? second.data : null, page, NO_LAYERS, model?.extents)

  // DXF: na start ukrywamy warstwy wyłączone w CAD
  useEffect(() => { if (model) setHidden(new Set(model.layers.flatMap((l, i) => (l.visible ? [] : [i])))) }, [model])
  useEffect(() => { document.title = title + ' | TEK-KK'; return () => { document.title = 'TEK-KK Zarządzanie kontraktem' } }, [title])

  const shown = useMemo(() => issues.filter((i) => closed === 'tak' || i.status !== 'zamknieta' || i.id === open).sort((a, b) => a.page - b.page || b.weight - a.weight), [issues, closed, open])
  const here = shown.filter((i) => i.x !== null && i.y !== null && i.page === page && i.space === src?.space)
  const usedLayers = useMemo(() => { if (!model) return []; const s = new Set<number>(model.layer); model.texts.forEach((t) => s.add(t.layer)); return model.layers.map((l, i) => ({ ...l, i })).filter((l) => s.has(l.i)).sort((a, b) => a.name.localeCompare(b.name, 'pl')) }, [model])

  const create = (x: number, y: number, shape: Shape | null) => { if (src) setDraft({ ...link, kind: defaultKind, page, x, y, space: src.space, shape }) }
  const tap = (x: number, y: number) => {
    if (moving && src) { update('issues', moving.id, { x, y, page, space: src.space, shape: null, revision_id: link.revision_id ?? null }); setMoving(null); toast('Pinezka przeniesiona'); setOpen(moving.id); return }
    if (tool === 'pin') create(x, y, null)
  }
  const drawn = (pts: number[], done: boolean) => {
    if (!done) return setLine(pts)
    setLine([])
    if (tool === 'rect') { if (pts.length === 4) { create(pts[0], pts[1], { t: 'rect', x2: pts[2], y2: pts[3] }) } } else if (pts.length >= 4) setStrokes((s) => [...s, pts])
  }
  const pick = (i: Issue) => { setOpen(i.id); if (i.x !== null) { if (i.page !== page) setPage(i.page); setSpot({ x: i.x, y: i.y!, key: i.id + Date.now() }) } if (innerWidth < 900) setPanel('') }
  const pickTool = (t: Tool) => { setMoving(null); setStrokes([]); setTool((c) => (c === t ? 'pan' : t)) }
  const error = main.error ?? (compare ? second.error : null)
  const openIssue = open && issues.some((i) => i.id === open)

  return (
    <div className="viewer">
      <div className="vbar">
        <button className="btn ico" aria-label="Wróć" onClick={() => go(backTo)}><ArrowLeft /></button>
        <div className="vtitle"><b className="clip">{title}</b><span>{subtitle}</span></div>
        {header}
        {canAdd && !compare && <div className="row" role="group" aria-label="Zaznaczanie">
          <button className={'btn' + (tool === 'pin' ? ' on' : '')} aria-pressed={tool === 'pin'} onClick={() => pickTool('pin')} title="Dotknij miejsca na rysunku"><MapPin />Uwaga</button>
          <button className={'btn ico' + (tool === 'rect' ? ' on' : '')} aria-pressed={tool === 'rect'} aria-label="Zaznacz obszar" title="Zaznacz obszar" onClick={() => pickTool('rect')}><Square /></button>
          <button className={'btn ico' + (tool === 'ink' ? ' on' : '')} aria-pressed={tool === 'ink'} aria-label="Szkic odręczny" title="Szkic odręczny, także rysikiem" onClick={() => pickTool('ink')}><Pencil /></button>
        </div>}
        {model && <button className={'btn ico later' + (panel === 'layers' ? ' on' : '')} aria-label="Warstwy" title="Warstwy" onClick={() => setPanel((p) => (p === 'layers' ? '' : 'layers'))}><Layers /></button>}
        <button className={'btn' + (panel === 'list' ? ' on' : '')} aria-label={`Sprawy tutaj: ${shown.length}`} onClick={() => setPanel((p) => (p === 'list' ? '' : 'list'))}><List />{shown.length}</button>
      </div>
      {banner}
      {compare && <div className="note row wrap" style={{ borderRadius: 0 }}><span className="row"><i style={{ width: 14, height: 14, background: '#dc2626', borderRadius: 3 }} />tylko w {compare.label} (usunięte)</span><span className="row"><i style={{ width: 14, height: 14, background: '#0a58ca', borderRadius: 3 }} />tylko w {compare.current} (dodane)</span><span>ciemne: bez zmian</span></div>}
      {(tool !== 'pan' || moving) && <div className="note row wrap" style={{ borderRadius: 0 }}>
        <span className="grow">{moving ? 'Dotknij nowego miejsca pinezki.' : tool === 'pin' ? 'Dotknij miejsca, którego dotyczy uwaga. Rysunek możesz dalej przesuwać.' : tool === 'rect' ? 'Przeciągnij, żeby zaznaczyć obszar. Dwoma palcami przesuwasz rysunek.' : 'Rysuj palcem, myszą albo rysikiem. Dwoma palcami przesuwasz rysunek.'}</span>
        {tool === 'ink' && strokes.length > 0 && <><button className="btn sm" onClick={() => setStrokes((s) => s.slice(0, -1))}><Undo2 />Cofnij</button><button className="btn sm pri" onClick={() => create(strokes[0][0], strokes[0][1], { t: 'ink', pts: strokes })}>Zapisz szkic</button></>}
        <button className="btn sm ghost" onClick={() => { setTool('pan'); setMoving(null); setStrokes([]) }}><X />Zakończ</button>
      </div>}
      <div className="vbody">
        {error ? <div className="grow"><Empty title="Nie można pokazać pliku">{error}</Empty></div>
          : !src ? <div className="grow"><Empty title="Otwieram plik…" /></div>
            : <Viewport src={src} old={compare ? old : null} tool={moving ? 'pin' : tool} api={api} focus={spot} onTap={tap} onDraw={drawn} overlay={(xy) => <>
              {here.map((i) => <Mark key={i.id} i={i} xy={xy} on={i.id === open} onClick={() => setOpen(i.id)} />)}
              {[...strokes, ...(tool === 'ink' && line.length ? [line] : [])].map((s, k) => <polyline key={k} points={toPoints(s, xy)} fill="none" stroke="#eb612e" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />)}
              {tool === 'rect' && line.length === 4 && <Box a={xy(line[0], line[1])} b={xy(line[2], line[3])} color="#eb612e" />}
            </>}>
              {panel === 'layers' && model && <div className="card layers">
                <div className="row"><b className="grow">Warstwy</b><button className="btn ghost sm" onClick={() => setHidden(NO_LAYERS)}>Wszystkie</button><button className="btn ghost sm" onClick={() => setHidden(new Set(model.layers.map((_, i) => i)))}>Żadna</button></div>
                {usedLayers.map((l) => <Chk key={l.i} v={!hidden.has(l.i)} set={(b) => setHidden((h) => { const n = new Set(h); if (b) n.delete(l.i); else n.add(l.i); return n })}><span style={{ overflowWrap: 'anywhere' }}>{l.name}</span></Chk>)}
                <p className="tiny muted" style={{ marginTop: 6 }}>Podgląd pokazuje przestrzeń modelu. Ramki arkuszy i dołączone odnośniki (xref) zobaczysz w PDF.{Object.keys(model.skipped).length > 0 && ` Pominięte obiekty: ${Object.entries(model.skipped).map(([k, n]) => `${k} (${n})`).join(', ')}.`}</p>
              </div>}
              <div className="vtools">
                {pages > 1 && <><button className="btn ico" aria-label="Poprzednia strona" disabled={page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft /></button><select className="btn ico tiny pageno" aria-label={`Strona ${page} z ${pages}`} value={page} onChange={(e) => setPage(Number(e.target.value))}>{Array.from({ length: pages }, (_, k) => <option key={k} value={k + 1}>{k + 1}</option>)}</select><button className="btn ico" aria-label="Następna strona" disabled={page >= pages} onClick={() => setPage(page + 1)}><ChevronRight /></button></>}
                <button className="btn ico" aria-label="Przybliż" onClick={() => api.current?.zoom(1.5)}><Plus /></button>
                <button className="btn ico" aria-label="Oddal" onClick={() => api.current?.zoom(1 / 1.5)}><Minus /></button>
                <button className="btn ico" aria-label="Pokaż całość" onClick={() => api.current?.fit()}><Maximize /></button>
              </div>
            </Viewport>}
        {panel === 'list' && <aside className="vlist" aria-label="Sprawy na tym arkuszu">
          <div className="ch"><b className="grow">Sprawy tutaj</b><Chk v={closed === 'tak'} set={(b) => setClosed(b ? 'tak' : 'nie')}><span className="small">Zamknięte</span></Chk></div>
          {shown.map((i) => <IssueRow key={i.id} i={i} active={i.id === open} onClick={() => pick(i)} />)}
          {!shown.length && <Empty title="Brak uwag">{canAdd && 'Wybierz „Uwaga” i dotknij miejsca.'}</Empty>}
        </aside>}
      </div>
      {draft && <NewIssue projectId={projectId} init={draft} onClose={() => { setDraft(null); setStrokes([]) }} onSaved={() => { setStrokes([]); setTool('pan') }} />}
      {openIssue && !moving && <IssueDrawer key={open} id={open} onClose={() => setOpen(null)} onPlace={(i) => { setMoving(i); setOpen(null) }} />}
    </div>
  )
}

type Xy = (x: number, y: number) => [number, number]
const toPoints = (s: number[], xy: Xy) => { const out: string[] = []; for (let k = 0; k + 1 < s.length; k += 2) out.push(xy(s[k], s[k + 1]).map((n) => n.toFixed(1)).join()); return out.join(' ') }
const Box = ({ a, b, color }: { a: [number, number]; b: [number, number]; color: string }) => <rect x={Math.min(a[0], b[0])} y={Math.min(a[1], b[1])} width={Math.abs(a[0] - b[0])} height={Math.abs(a[1] - b[1])} fill={color} fillOpacity={0.1} stroke={color} strokeWidth={2.5} rx={3} />
function Mark({ i, xy, on, onClick }: { i: Issue; xy: Xy; on: boolean; onClick: () => void }) {
  const c = pinColor(i), p = xy(i.x!, i.y!), k = on ? 1.25 : 1
  return (
    <g className="pin" role="button" tabIndex={0} aria-label={`Sprawa ${i.num ?? ''}: ${i.title}`} onClick={onClick} onKeyDown={(e) => e.key === 'Enter' && onClick()}>
      <title>{i.title}</title>
      {i.shape?.t === 'rect' && <Box a={p} b={xy(i.shape.x2, i.shape.y2)} color={c} />}
      {i.shape?.t === 'ink' && i.shape.pts.map((s, n) => <polyline key={n} points={toPoints(s, xy)} fill="none" stroke={c} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />)}
      <g transform={`translate(${p[0]},${p[1]}) scale(${k})`}>
        <circle r={20} cy={-18} fill="transparent" />
        <path d="M0 0C-3-8-13-11-13-21a13 13 0 1 1 26 0C13-11 3-8 0 0Z" fill={c} stroke="#fff" strokeWidth={2} />
        <text y={-17} textAnchor="middle" fill={i.weight === 3 && i.status !== 'zamknieta' ? '#2b1c00' : '#fff'} fontSize={(i.num ?? 0) > 99 ? 9.5 : 12} fontWeight={700}>{i.status === 'zamknieta' ? '✓' : i.num ?? '…'}</text>
      </g>
    </g>
  )
}
