import { CheckCircle2, Copy, Plus, Sparkles, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { fmtTime } from '../lib/dates'
import { AI_KINDS } from '../lib/labels'
import { useProject } from '../lib/session'
import { insert, remove, update, useRows } from '../lib/store'
import type { AiJob } from '../lib/types'
import { Area, Badge, confirmAsk, Empty, F, FormModal, go, Modal, Sel, toast, Txt, useForm, useRoute, type Tone } from '../ui/ui'

const ST: Record<AiJob['status'], [string, Tone]> = { oczekuje: ['Czeka', 'warn'], w_toku: ['W toku', 'info'], gotowe: ['Gotowe', 'ok'], blad: ['Nie udało się', 'crit'] }
const HINT: Record<AiJob['kind'], string> = {
  zakres: 'Na podstawie specyfikacji, opisów i rysunków z modułów Dokumenty i Rysunki przygotuj pełną tabelę zakresu robót: branża, zakres, jednostka, ilość tam, gdzie wynika z dokumentów, i źródło (dokument, strona). Niczego nie zgaduj, wątpliwości wpisz w uwagach.',
  ustalenia: 'Wyciągnij z załączonych maili, pism i notatek ustalenia: co, kto, do kiedy.', umowa: 'Przygotuj projekt umowy na podstawie wzoru i danych z ewidencji.',
  rewizja: 'Porównaj ostatnią rewizję z poprzednią i wypisz zmiany, które wpływają na zakres, koszt lub termin.', ryzyka: 'Porównaj umowę z inwestorem, specyfikację i tabelę zakresu. Wypisz braki, sprzeczności i rzeczy, o których można zapomnieć.', inne: '',
}
export function AiPage({ projectId }: { projectId: string }) {
  const { q } = useRoute(), p = useProject(projectId), jobs = useRows('ai_jobs', (j) => j.project_id === projectId, [projectId]).sort((a, b) => b.created_at.localeCompare(a.created_at))
  const first = q.get('nowe') as AiJob['kind'] | null, [add, setAdd] = useState<AiJob['kind'] | null>(first), [open, setOpen] = useState<AiJob | null>(null), n = jobs.filter((j) => j.status === 'oczekuje').length
  const msg = `Wykonaj zadania z kolejki aplikacji TEK-KK dla projektu „${p?.name ?? ''}” (${p?.code ?? ''}). Instrukcja jest w pliku docs/CLAUDE_KOLEJKA.md w repozytorium js-3web/tek-kk.`
  return <>
    <div className="head"><h1>Asystent AI</h1><button className="btn pri" onClick={() => setAdd('inne')}><Plus />Nowe zadanie</button></div>
    <div className="card pad stack" style={{ marginBottom: 14 }}><p>Tu zbierasz pracę dla Claude. Claude łączy się z tą samą bazą, więc wyniki pojawią się od razu w aplikacji: nowe pozycje zakresu, ustalenia, ryzyka. Pozycje dodane przez Claude są oznaczone i czekają na Twoje potwierdzenie.</p>
      <div className="row wrap"><button className="btn" disabled={!n} onClick={() => void navigator.clipboard.writeText(msg).then(() => toast('Skopiowano. Wklej do rozmowy z Claude'), () => toast('Nie udało się skopiować', true))}><Copy />Kopiuj polecenie dla Claude</button><span className="small muted">{n ? `W kolejce: ${n}. Wklej polecenie w projekcie Claude, w którym powstała ta aplikacja.` : 'Kolejka jest pusta.'}</span></div></div>
    <div className="card">{jobs.map((j) => <button key={j.id} className="li" onClick={() => setOpen(j)}><Sparkles size={18} className="muted" style={{ flex: 'none' }} /><span className="grow"><span className="t">{j.title}</span><span className="s">{AI_KINDS[j.kind]}, {fmtTime(j.created_at)}</span></span><Badge tone={ST[j.status][1]} icon={j.status === 'gotowe' ? CheckCircle2 : undefined}>{ST[j.status][0]}</Badge></button>)}{!jobs.length && <Empty title="Brak zadań">Zacznij od tabeli zakresu na podstawie specyfikacji.</Empty>}</div>
    {add && <NewJob kind={add} projectId={projectId} onClose={() => { setAdd(null); if (first) go(`p/${projectId}/ai`, true) }} />}
    {open && <Modal drawer title={open.title} onClose={() => setOpen(null)} foot={<><button className="btn ghost del" onClick={async () => { if (await confirmAsk('Usunąć zadanie?', 'Wyniki zapisane w innych modułach zostaną.')) { remove('ai_jobs', open.id); setOpen(null) } }}><Trash2 />Usuń</button>{(open.status === 'blad' || open.status === 'gotowe') && <button className="btn" onClick={() => { update('ai_jobs', open.id, { status: 'oczekuje' }); setOpen(null) }}>Zleć ponownie</button>}</>}><div className="stack"><Badge tone={ST[open.status][1]}>{ST[open.status][0]}</Badge>{open.instruction && <div><h3>Polecenie</h3><p className="pre">{open.instruction}</p></div>}{open.result && <div><h3>Wynik</h3><p className="pre">{open.result}</p></div>}</div></Modal>}
  </>
}
function NewJob({ kind, projectId, onClose }: { kind: AiJob['kind']; projectId: string; onClose: () => void }) {
  const [v, set] = useForm({ kind, title: kind === 'inne' ? '' : AI_KINDS[kind], instruction: HINT[kind] })
  return <FormModal title="Zadanie dla Claude" onClose={onClose} save="Dodaj do kolejki" onSave={() => { if (!v.title.trim()) throw new Error('Wpisz tytuł zadania'); insert('ai_jobs', { project_id: projectId, ...v, title: v.title.trim(), instruction: v.instruction || null }); toast('Dodano do kolejki'); onClose() }}>
    <div className="stack"><F l="Rodzaj"><Sel v={v.kind} set={(k) => set({ kind: k, title: k === 'inne' ? '' : AI_KINDS[k], instruction: HINT[k] })} opts={AI_KINDS} /></F><F l="Tytuł"><Txt v={v.title} set={(title) => set({ title })} /></F><F l="Co dokładnie zrobić"><Area v={v.instruction} set={(instruction) => set({ instruction })} style={{ minHeight: 160 }} /></F></div></FormModal>
}
