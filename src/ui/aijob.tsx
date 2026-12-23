// Zlecenie dla Claude: pliki, wklejona treść i polecenie trafiają do kolejki w bazie.
import { CheckCircle2, Copy, FileText, X } from 'lucide-react'
import { useState } from 'react'
import { ext, extractText, fmtSize } from '../lib/files'
import { AI_KINDS } from '../lib/labels'
import { useMe, useProject } from '../lib/session'
import { insert } from '../lib/store'
import type { AiJob, Project } from '../lib/types'
import { addAttachments } from './files'
import { Area, Drop, F, FormModal, Modal, plural, Sel, toast, Txt, useForm } from './ui'

type Kind = AiJob['kind']
export const AI_HINT: Record<Kind, string> = {
  ustalenia: 'Wypisz z materiału wszystkie ustalenia, każde osobno: co ustalono, kto, kiedy i do kiedy. Zadania z terminem dodaj też do spraw. Nie zgaduj dat ani osób.',
  umowy_pliki: 'Odczytaj załączone umowy, zlecenia i aneksy i wpisz je do ewidencji: numer, kontrahent, przedmiot, wartość netto, terminy, kaucja, termin płatności i plan płatności, jeśli jest w umowie. Brakującego kontrahenta dodaj do bazy. Kwoty i daty wpisz tylko z dokumentu, z numerem strony w uwagach.',
  kontrahenci: 'Odczytaj załączone pliki i dodaj firmy do bazy kontrahentów: nazwa, NIP, adres, kto podpisuje umowę, osoba kontaktowa, telefon, e-mail, branża. Firmy, która już jest w bazie (ten sam NIP), nie dodawaj drugi raz.',
  zakres: 'Na podstawie specyfikacji, opisów i rysunków z modułów Dokumenty i Rysunki przygotuj pełną tabelę zakresu robót: branża, zakres, jednostka, ilość tam, gdzie wynika z dokumentów, i źródło (dokument, strona). Niczego nie zgaduj, wątpliwości wpisz w uwagach.',
  umowa: 'Przygotuj projekt umowy na podstawie wzoru i danych z ewidencji.',
  rewizja: 'Porównaj ostatnią rewizję z poprzednią i wypisz zmiany, które wpływają na zakres, koszt lub termin.',
  ryzyka: 'Porównaj umowę z inwestorem, specyfikację i tabelę zakresu. Wypisz braki, sprzeczności i rzeczy, o których można zapomnieć.', inne: '',
}
/** Zadania, które bez materiału nie mają sensu. */
const NEEDS: Partial<Record<Kind, { title: string; drop: string; text: string; hint: string }>> = {
  ustalenia: { title: 'Ustalenia z plików i wiadomości', drop: 'Maile (.eml), notatki, pisma, zdjęcia, zrzuty rozmów', text: 'Albo wklej treść', hint: 'mail, SMS, notatka ze spotkania' },
  umowy_pliki: { title: 'Umowy z plików', drop: 'Umowy, zlecenia, aneksy: PDF, Word lub skan', text: 'Wskazówki', hint: 'opcjonalnie, np. pomiń załączniki' },
  kontrahenci: { title: 'Kontrahenci z plików', drop: 'Oferta, umowa, wizytówka, lista firm w Excelu', text: 'Albo wklej dane firm', hint: 'np. stopka z maila' },
}
/** „Wykonaj kolejkę” to stałe polecenie z wytycznych projektu Claude, w którym prowadzone są kontrakty. Ten projekt nie ma dostępu do repozytorium. */
export const aiCommand = (p: Project | undefined) => `Wykonaj kolejkę dla projektu „${p?.name ?? ''}” (kod ${p?.code ?? ''}). Zasady są w pliku 2_WYTYCZNE_TEK-KK.md, punkt 6. Jeśli nie widzisz tego pliku, napisz mi o tym i niczego nie zapisuj w bazie.`
export const copyCommand = (p: Project | undefined) => void navigator.clipboard.writeText(aiCommand(p)).then(() => toast('Skopiowano. Wklej w projekcie Claude do pracy z kontraktami'), () => toast('Nie udało się skopiować', true))

export function AiJobForm({ kind, projectId, fixed, init, onClose }: { kind: Kind; projectId: string; fixed?: boolean; init?: { files: File[]; note: string }; onClose: () => void }) {
  const me = useMe(), project = useProject(projectId)
  const [v, set] = useForm({ kind, title: kind === 'inne' ? '' : AI_KINDS[kind], instruction: AI_HINT[kind], text: '' })
  const [files, setFiles] = useState<File[]>(init?.files ?? []), [done, setDone] = useState(false)
  const need = NEEDS[v.kind]
  const add = async (list: File[]) => {
    const all = [...list]
    for (const f of list) if (ext(f.name) === 'eml') all.push(...((await extractText(f)).files ?? [])) // załączniki maila osobno
    setFiles((x) => [...x, ...all])
  }
  const save = async () => {
    const text = v.text.trim()
    if (!v.title.trim()) throw new Error('Wpisz tytuł zadania')
    if (need && !files.length && !text) throw new Error('Dodaj plik albo wklej treść')
    const instruction = [v.instruction.trim(), init?.note, text && `${need && v.kind !== 'umowy_pliki' ? 'Wklejony materiał' : 'Wskazówki'}:\n${text}`].filter(Boolean).join('\n\n')
    const title = need && files.length ? `${v.title.trim()}: ${files.length === 1 ? files[0].name : plural(files.length, 'plik', 'pliki', 'plików')}` : v.title.trim()
    const id = insert('ai_jobs', { project_id: projectId, kind: v.kind, title, instruction: instruction || null, created_by: me.id } as Partial<AiJob>)
    if (files.length) await addAttachments(files, 'zadanie_ai', id, projectId, projectId, 'ai')
    setDone(true)
  }
  if (done) return <Modal title="Zadanie czeka na Claude" onClose={onClose} foot={<><button className="btn" onClick={onClose}>Zamknij</button><button className="btn pri" onClick={() => copyCommand(project)}><Copy />Kopiuj polecenie</button></>}>
    <div className="stack"><div className="row top"><CheckCircle2 size={20} className="good" style={{ flex: 'none' }} /><p>Zapisałem zadanie i pliki. Teraz skopiuj polecenie i wklej je w projekcie Claude, w którym prowadzisz kontrakty.</p></div>
      <p className="small muted">{v.kind === 'ustalenia' ? 'Ustalenia pojawią się w rejestrze ze statusem „Do potwierdzenia”.' : v.kind === 'umowy_pliki' || v.kind === 'kontrahenci' ? 'Wpisy pojawią się w tym module z oznaczeniem „Do sprawdzenia”. Do Twojego zatwierdzenia umowy nie liczą się do sum.' : 'Wynik pojawi się w aplikacji.'} Możesz dodać więcej zadań i wysłać jedno polecenie na wszystkie.</p></div></Modal>
  return <FormModal title={fixed && need ? need.title : 'Zadanie dla Claude'} w={640} onClose={onClose} save="Dodaj do kolejki" onSave={save}>
    <div className="stack">
      {!fixed && <><F l="Rodzaj"><Sel v={v.kind} set={(k) => set({ kind: k, title: k === 'inne' ? '' : AI_KINDS[k], instruction: AI_HINT[k] })} opts={AI_KINDS} /></F><F l="Tytuł"><Txt v={v.title} set={(title) => set({ title })} /></F></>}
      <Drop onFiles={(f) => void add(f)}><b>{need?.drop ?? 'Pliki do zadania'}</b><div className="small">{need ? 'Przeciągnij albo kliknij, możesz dodać kilka naraz' : 'Opcjonalnie. Dokumenty i rysunki z aplikacji Claude już widzi'}</div></Drop>
      {!init && <p className="small muted">Są tam dane osobowe albo ceny? Najpierw ukryj je w <a href={`#/p/${projectId}/anonimizator`} onClick={onClose}>Anonimizatorze</a>.</p>}
      {files.map((f, i) => <div className="row" key={i}><FileText size={17} className="muted" /><span className="grow clip">{f.name}</span><span className="tiny muted nowrap">{fmtSize(f.size)}</span><button type="button" className="btn ghost ico sm" aria-label={`Usuń ${f.name}`} onClick={() => setFiles((x) => x.filter((_, k) => k !== i))}><X /></button></div>)}
      {need && <F l={need.text} hint={need.hint}><Area v={v.text} set={(text) => set({ text })} style={{ minHeight: v.kind === 'ustalenia' ? 130 : 70 }} /></F>}
      {fixed ? <details><summary className="small muted" style={{ cursor: 'pointer' }}>Co dokładnie zrobi Claude</summary><Area aria-label="Polecenie" v={v.instruction} set={(instruction) => set({ instruction })} style={{ minHeight: 110, marginTop: 8 }} /></details>
        : <F l="Co dokładnie zrobić"><Area v={v.instruction} set={(instruction) => set({ instruction })} style={{ minHeight: 130 }} /></F>}
    </div></FormModal>
}
