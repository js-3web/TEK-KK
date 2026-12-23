import { CheckCircle2, Copy, Paperclip, Plus, Sparkles, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { fmtTime } from '../lib/dates'
import { AI_KINDS } from '../lib/labels'
import { useProject } from '../lib/session'
import { remove, removeMany, update, useRow, useRows } from '../lib/store'
import type { AiJob } from '../lib/types'
import { AiJobForm, copyCommand } from '../ui/aijob'
import { Attachments } from '../ui/files'
import { Badge, confirmAsk, Empty, go, Modal, useRoute, type Tone } from '../ui/ui'

const ST: Record<AiJob['status'], [string, Tone]> = { oczekuje: ['Czeka', 'warn'], w_toku: ['W toku', 'info'], gotowe: ['Gotowe', 'ok'], blad: ['Nie udało się', 'crit'] }
export function AiPage({ projectId }: { projectId: string }) {
  const { q } = useRoute(), p = useProject(projectId), jobs = useRows('ai_jobs', (j) => j.project_id === projectId, [projectId]).sort((a, b) => b.created_at.localeCompare(a.created_at))
  const first = q.get('nowe') as AiJob['kind'] | null, [add, setAdd] = useState<AiJob['kind'] | null>(first), [open, setOpen] = useState<string | null>(null), files = useRows('attachments', (a) => a.parent_type === 'zadanie_ai'), n = jobs.filter((j) => j.status === 'oczekuje').length
  return <>
    <div className="head"><h1>Asystent AI</h1><button className="btn pri" onClick={() => setAdd('inne')}><Plus />Nowe zadanie</button></div>
    <div className="card pad stack" style={{ marginBottom: 14 }}><p>Tu zbierasz pracę dla Claude. Claude łączy się z tą samą bazą, więc wyniki pojawią się od razu w aplikacji: nowe pozycje zakresu, ustalenia, ryzyka. Pozycje dodane przez Claude są oznaczone i czekają na Twoje potwierdzenie.</p>
      <div className="row wrap"><button className="btn" disabled={!n} onClick={() => copyCommand(p)}><Copy />Kopiuj polecenie dla Claude</button><span className="small muted">{n ? `W kolejce: ${n}. Wklej polecenie w projekcie Claude, w którym powstała ta aplikacja.` : 'Kolejka jest pusta.'}</span></div></div>
    <div className="card">{jobs.map((j) => <button key={j.id} className="li" onClick={() => setOpen(j.id)}><Sparkles size={18} className="muted" style={{ flex: 'none' }} /><span className="grow"><span className="t">{j.title}</span><span className="s">{AI_KINDS[j.kind]}, {fmtTime(j.created_at)}</span></span>{files.some((a) => a.parent_id === j.id) && <Badge icon={Paperclip}>{files.filter((a) => a.parent_id === j.id).length}</Badge>}<Badge tone={ST[j.status][1]} icon={j.status === 'gotowe' ? CheckCircle2 : undefined}>{ST[j.status][0]}</Badge></button>)}{!jobs.length && <Empty title="Brak zadań">Zacznij od tabeli zakresu na podstawie specyfikacji.</Empty>}</div>
    {add && <AiJobForm kind={add} projectId={projectId} onClose={() => { setAdd(null); if (first) go(`p/${projectId}/ai`, true) }} />}
    {open && <Job id={open} onClose={() => setOpen(null)} />}
  </>
}
function Job({ id, onClose }: { id: string; onClose: () => void }) {
  const j = useRow('ai_jobs', id), files = useRows('attachments', (a) => a.parent_id === id, [id])
  if (!j) return null
  const del = async () => { if (await confirmAsk('Usunąć zadanie?', 'Wyniki zapisane w innych modułach zostaną.')) { onClose(); removeMany('attachments', files.map((a) => a.id)); remove('ai_jobs', id) } }
  return <Modal drawer title={j.title} onClose={onClose} foot={<><button className="btn ghost del" onClick={() => void del()}><Trash2 />Usuń</button>{(j.status === 'blad' || j.status === 'gotowe') && <button className="btn" onClick={() => { update('ai_jobs', id, { status: 'oczekuje' }); onClose() }}>Zleć ponownie</button>}</>}>
    <div className="stack l"><span><Badge tone={ST[j.status][1]}>{ST[j.status][0]}</Badge></span>
      {j.result && <div className="stack s"><h3>Wynik</h3><p className="pre">{j.result}</p></div>}
      {j.instruction && <div className="stack s"><h3>Polecenie</h3><p className="pre">{j.instruction}</p></div>}
      {(files.length > 0 || j.status === 'oczekuje') && <div className="stack s"><h3>Pliki</h3><Attachments type="zadanie_ai" parentId={id} projectId={j.project_id} scope={j.project_id} module="ai" edit={j.status === 'oczekuje'} /></div>}</div></Modal>
}
