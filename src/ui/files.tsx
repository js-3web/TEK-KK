import { Camera, Download, FileText, Mic, Paperclip, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { downloadFile, ext, fmtSize, loadFile, storeFile, storeText } from '../lib/files'
import { insert, remove, useRows } from '../lib/store'
import type { Attachment } from '../lib/types'
import { confirmAsk, FileBtn, Modal, toast } from './ui'

export const isImage = (name: string) => ['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext(name))
const isAudio = (name: string) => ['mp3', 'm4a', 'wav', 'ogg', 'aac'].includes(ext(name))

/** Adres obrazka lub nagrania z pamięci urządzenia. */
export function useFileUrl(path: string | null | undefined, type?: string): { url: string | null; error: string | null } {
  const [s, setS] = useState<{ url: string | null; error: string | null }>({ url: null, error: null })
  useEffect(() => {
    if (!path) return
    let url: string | null = null, live = true
    loadFile(path).then((b) => { if (live) { url = URL.createObjectURL(type ? new Blob([b], { type }) : b); setS({ url, error: null }) } }, (e: Error) => live && setS({ url: null, error: e.message }))
    return () => { live = false; if (url) URL.revokeObjectURL(url) }
  }, [path, type])
  return s
}
const imgType = (n: string) => ({ png: 'image/png', webp: 'image/webp', gif: 'image/gif' })[ext(n)] ?? 'image/jpeg'

function Thumb({ a, onOpen }: { a: Attachment; onOpen: () => void }) {
  const { url } = useFileUrl(a.file_path, imgType(a.file_name))
  return <button type="button" className="photo" onClick={onOpen} aria-label={'Otwórz zdjęcie ' + a.file_name}>{url && <img src={url} alt={a.file_name} />}</button>
}
function Big({ a, onClose, onDelete }: { a: Attachment; onClose: () => void; onDelete?: () => void }) {
  const { url, error } = useFileUrl(a.file_path, imgType(a.file_name))
  return (
    <Modal title={a.file_name} w={1100} onClose={onClose} foot={<>{onDelete && <button className="btn del" onClick={onDelete}><Trash2 />Usuń</button>}<button className="btn" onClick={() => void downloadFile(a.file_path, a.file_name)}><Download />Pobierz</button></>}>
      {error ? <p className="muted">{error}</p> : url && <img src={url} alt={a.file_name} style={{ width: '100%', display: 'block', borderRadius: 8 }} />}
    </Modal>
  )
}
function Audio({ a }: { a: Attachment }) {
  const { url } = useFileUrl(a.file_path, a.mime ?? 'audio/mpeg')
  return url ? <audio controls src={url} style={{ width: '100%', height: 38 }} /> : null
}
/** PDF i tekst otwieramy w nowej karcie. Inne typy tylko pobieramy, żeby obcy plik nie uruchomił się w aplikacji. */
export async function openFile(path: string, name: string) {
  const type = ({ pdf: 'application/pdf', txt: 'text/plain;charset=utf-8' } as Record<string, string>)[ext(name)] ?? (isImage(name) ? imgType(name) : '')
  try {
    if (!type) return await downloadFile(path, name)
    const w = window.open('', '_blank')
    try {
      const url = URL.createObjectURL(new Blob([await loadFile(path)], { type }))
      if (w) w.location.href = url
      else await downloadFile(path, name)
      setTimeout(() => URL.revokeObjectURL(url), 120000)
    } catch (e) { w?.close(); throw e }
  } catch (e) { toast((e as Error).message, true) }
}

export async function addAttachments(files: File[], type: Attachment['parent_type'], parentId: string, projectId: string | null, scope: string, module: string) {
  for (const f of files) {
    try {
      const s = await storeFile(f, scope, module)
      insert('attachments', { project_id: projectId, parent_type: type, parent_id: parentId, ...s })
      if (projectId && ['pdf', 'docx', 'eml', 'txt'].includes(ext(f.name))) void storeText(s.file_path, projectId, f)
    } catch (e) { toast((e as Error).message, true) }
  }
}

export function Attachments({ type, parentId, projectId, scope, module, edit, camera, onAdded }: { type: Attachment['parent_type']; parentId: string; projectId: string | null; scope: string; module: string; edit: boolean; camera?: boolean; onAdded?: () => void }) {
  const list = useRows('attachments', (a) => a.parent_id === parentId, [parentId]).sort((a, b) => a.created_at.localeCompare(b.created_at))
  const [big, setBig] = useState<Attachment | null>(null)
  const add = async (f: File[]) => { await addAttachments(f, type, parentId, projectId, scope, module); onAdded?.() }
  const del = async (a: Attachment) => { if (await confirmAsk('Usunąć załącznik?', a.file_name)) { remove('attachments', a.id); setBig(null) } }
  const pics = list.filter((a) => isImage(a.file_name)), rest = list.filter((a) => !isImage(a.file_name))
  return (
    <div className="stack s">
      {pics.length > 0 && <div className="photos">{pics.map((a) => <Thumb key={a.id} a={a} onOpen={() => setBig(a)} />)}</div>}
      {rest.map((a) => (
        <div key={a.id}>
          <div className="row">
            {isAudio(a.file_name) ? <Mic size={17} className="muted" /> : <FileText size={17} className="muted" />}
            <button type="button" className="btn ghost sm clip grow" style={{ justifyContent: 'flex-start' }} onClick={() => void openFile(a.file_path, a.file_name)}>{a.file_name}</button>
            <span className="tiny muted nowrap">{fmtSize(a.size)}</span>
            {edit && <button type="button" className="btn ghost ico sm" aria-label={'Usuń ' + a.file_name} onClick={() => void del(a)}><Trash2 /></button>}
          </div>
          {isAudio(a.file_name) && <Audio a={a} />}
        </div>
      ))}
      {edit && <div className="row wrap">
        {camera && <FileBtn className="btn sm" accept="image/*" capture onFiles={(f) => void add(f)}><Camera />Zrób zdjęcie</FileBtn>}
        <FileBtn className="btn sm" multiple onFiles={(f) => void add(f)}><Paperclip />Dodaj plik</FileBtn>
      </div>}
      {!list.length && !edit && <span className="muted small">Brak załączników</span>}
      {big && <Big a={big} onClose={() => setBig(null)} onDelete={edit ? () => void del(big) : undefined} />}
    </div>
  )
}
