// Okno raportu ze spraw: układ, zawartość i format pliku.
import { useState } from 'react'
import { saveBlob } from '../lib/files'
import type { ReportOptions } from '../lib/report'
import { useMe, useProject } from '../lib/session'
import type { Issue } from '../lib/types'
import { Chips, Chk, F, FormModal, plural, Sel, toast, Txt, useForm, useStored } from './ui'

export function IssueReport({ projectId, issues, recipient, onClose }: { projectId: string; issues: Issue[]; recipient: string; onClose: () => void }) {
  const me = useMe(), project = useProject(projectId)
  const [layout, setLayout] = useStored<ReportOptions['layout']>('raport-uklad', 'karty'), [format, setFormat] = useStored<ReportOptions['format']>('raport-format', 'pdf')
  const [v, set] = useForm({ title: 'Zestawienie spraw', recipient, group: '' as ReportOptions['group'], desc: true, pics: true, map: true, comments: false, sign: false, secret: false })
  const [busy, setBusy] = useState(''), secret = issues.filter((i) => i.is_private).length, list = v.secret ? issues : issues.filter((i) => !i.is_private)
  const save = async () => {
    try {
      const { makeReport } = await import('../lib/report')
      const r = await makeReport(list, { ...v, layout, format }, project, me.full_name, setBusy)
      saveBlob(r.blob, r.name)
      toast(r.missing ? `Raport gotowy, ale ${plural(r.missing, 'obraz się nie dołączył', 'obrazy się nie dołączyły', 'obrazów się nie dołączyło')}. Sprawdź połączenie.` : 'Raport gotowy', !!r.missing)
      onClose()
    } finally { setBusy('') }
  }
  return <FormModal title={`Raport: ${plural(list.length, 'sprawa', 'sprawy', 'spraw')}`} w={600} onClose={onClose} onSave={save} save={format === 'pdf' ? 'Pobierz PDF' : 'Pobierz Word'} disabled={!list.length} extra={busy ? <span className="small muted" role="status">{busy}…</span> : undefined}>
    <div className="stack">
      <div className="row wrap" style={{ gap: 18 }}><Chips label="Układ" v={layout} set={setLayout} items={[['karty', 'Karty ze zdjęciami'], ['tabela', 'Tabela']]} /><Chips label="Format" v={format} set={setFormat} items={[['pdf', 'PDF'], ['docx', 'Word']]} /></div>
      <div className="fg"><F l="Tytuł" w2><Txt v={v.title} set={(title) => set({ title })} /></F><F l="Dla kogo" hint="opcjonalnie"><Txt v={v.recipient} set={(x) => set({ recipient: x })} /></F><F l="Podziel według"><Sel v={v.group} set={(group) => set({ group })} opts={{ osoba: 'Osoby odpowiedzialnej', firma: 'Firmy', rysunek: 'Rysunku' }} empty="Bez podziału" /></F></div>
      <div className="fg keep" style={{ gap: '0 12px' }}>
        <Chk v={v.desc} set={(desc) => set({ desc })}>Opis</Chk>{layout === 'karty' && <><Chk v={v.map} set={(map) => set({ map })}>Fragment rysunku z pinezką</Chk><Chk v={v.pics} set={(pics) => set({ pics })}>Zdjęcia</Chk></>}
        <Chk v={v.comments} set={(comments) => set({ comments })}>Komentarze</Chk><Chk v={v.sign} set={(sign) => set({ sign })}>Miejsce na podpisy</Chk></div>
      {secret > 0 && <div className="note warn"><Chk v={v.secret} set={(x) => set({ secret: x })}>Dołącz też {plural(secret, 'sprawę prywatną', 'sprawy prywatne', 'spraw prywatnych')}</Chk></div>}
    </div></FormModal>
}
