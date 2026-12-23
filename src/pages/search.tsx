import { TextSearch as Icon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { getRows } from '../lib/store'
import { supabase } from '../lib/supabase'
import { Empty, go, Modal } from '../ui/ui'

interface Hit { file_path: string; page: number; snippet: string }
/** Szukanie w treści wszystkich PDF, Word i maili, do których mam dostęp. */
export function TextSearch({ projectId }: { projectId: string }) {
  const [open, setOpen] = useState(false), [q, setQ] = useState('')
  const [hits, setHits] = useState<Hit[] | null>(null)
  useEffect(() => {
    if (q.trim().length < 3) { setHits(null); return }
    let live = true
    const t = setTimeout(() => void supabase.rpc('search_texts', { p: projectId, q: q.trim() }).then(({ data }) => { if (live) setHits((data as Hit[]) ?? []) }), 350)
    return () => { live = false; clearTimeout(t) }
  }, [q, projectId])
  const where = (h: Hit): { name: string; path: string } | null => {
    const r = getRows('drawing_revisions').find((x) => x.file_path === h.file_path)
    if (r) { const d = getRows('drawings').find((x) => x.id === r.drawing_id); return { name: `Rysunek ${d?.number ?? ''}, rew. ${r.rev}`, path: `p/${projectId}/rysunki/${r.drawing_id}?rew=${r.id}&str=${h.page}` } }
    const v = getRows('document_versions').find((x) => x.file_path === h.file_path)
    if (v) { const d = getRows('documents').find((x) => x.id === v.document_id); return { name: `${d?.title ?? v.file_name}, str. ${h.page}`, path: `p/${projectId}/dokumenty/${v.document_id}?wer=${v.id}&str=${h.page}` } }
    const a = getRows('attachments').find((x) => x.file_path === h.file_path)
    if (a) return { name: `Załącznik: ${a.file_name}`, path: a.parent_type === 'ustalenie' ? `p/${projectId}/ustalenia/${a.parent_id}` : a.parent_type === 'umowa' ? `p/${projectId}/umowy/${a.parent_id}` : `p/${projectId}/sprawy/${a.parent_id}` }
    const [, mod, room, , file] = h.file_path.split('/')
    if (mod === 'rozmowy') return { name: `Rozmowa: ${file}`, path: `p/${projectId}/rozmowy/${room}` }
    return null
  }
  return (
    <>
      <button className="btn" onClick={() => setOpen(true)}><Icon />Szukaj w treści plików</button>
      {open && <Modal title="Szukaj w treści plików" w={680} onClose={() => setOpen(false)}>
        <input className="in" type="search" autoFocus placeholder="np. klasa odporności, posadzka, dylatacja" aria-label="Szukany tekst" value={q} onChange={(e) => setQ(e.target.value)} />
        <div style={{ margin: '10px -18px 0' }}>
          {hits?.map((h, i) => { const w = where(h); return w && <button key={i} className="li" onClick={() => { setOpen(false); go(w.path) }}><span className="grow"><span className="t">{w.name}</span><span className="s">…{h.snippet.replace(/\[?[a-z]*\s*\d+\]\s*/g, '')}…</span></span></button> })}
          {hits && !hits.length && <Empty title="Nie znaleziono">Skany bez warstwy tekstowej nie są przeszukiwane.</Empty>}
          {!hits && <p className="muted small" style={{ padding: '4px 18px' }}>Wpisz co najmniej 3 litery. Szukam w PDF, plikach Word, mailach i tekstach. Wyszukiwanie wymaga połączenia.</p>}
        </div>
      </Modal>}
    </>
  )
}
