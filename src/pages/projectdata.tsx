// Dane projektu wpisywane raz: lokalizacja, obiekt, formalności, kontakty, kamienie milowe.
import { ExternalLink, Mail, Phone, Plus, X } from 'lucide-react'
import { useState } from 'react'
import { fmt, today } from '../lib/dates'
import { PROJECT_STATUS } from '../lib/labels'
import { insert, remove, update, useRows } from '../lib/store'
import type { Milestone, Project, ProjectContact, ProjectDetails } from '../lib/types'
import { Area, Chk, confirmAsk, DateIn, Empty, F, FormModal, Sel, toast, Txt, useForm } from '../ui/ui'
import { MileBadge } from './progress'

type Key = Exclude<keyof ProjectDetails, 'contacts' | 'extra'>
export const DETAIL_LABELS: Record<Key, string> = {
  plots: 'Działki i obręb', map: 'Mapa', access: 'Dojazd i wjazd na budowę', object: 'Rodzaj obiektu', area_built: 'Powierzchnia zabudowy (m²)', area_usable: 'Powierzchnia użytkowa (m²)', volume: 'Kubatura (m³)',
  contract_no: 'Numer umowy z inwestorem', permit_no: 'Pozwolenie na budowę', permit_date: 'Data pozwolenia', journal_no: 'Dziennik budowy',
}
/** Link do mapy z tego, co wpisano: gotowy adres internetowy, współrzędne albo adres budowy. */
export function mapLink(p: Pick<Project, 'address' | 'details'>): string | null {
  const m = p.details?.map?.trim(), q = m || p.address?.trim()
  return m && /^https:\/\//i.test(m) ? m : q ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}` : null
}
const ROLES_HINT = ['Inwestor', 'Kierownik budowy', 'Inspektor nadzoru', 'Projektant', 'Koordynator BHP', 'Geodeta', 'Ochrona budowy']

export function ProjectDataForm({ p }: { p: Project }) {
  const [v, set] = useForm({ code: p.code, name: p.name, status: p.status, address: p.address, client_name: p.client_name, start_date: p.start_date, finish_date: p.finish_date, description: p.description })
  const [d, setD] = useForm<ProjectDetails>(p.details ?? {}), contacts = d.contacts ?? [], extra = d.extra ?? []
  const save = () => {
    if (!v.name.trim() || !v.code.trim()) return toast('Wpisz nazwę i skrót projektu', true)
    if (v.start_date && v.finish_date && v.finish_date < v.start_date) return toast('Koniec projektu jest przed początkiem', true)
    const plain = Object.fromEntries((Object.keys(DETAIL_LABELS) as Key[]).flatMap((k) => (d[k]?.trim() ? [[k, d[k].trim()]] : [])))
    update('projects', p.id, { ...v, details: { ...plain, contacts: contacts.filter((c) => c.role || c.name || c.phone || c.email), extra: extra.filter((e) => e.label.trim() || e.value.trim()) } })
    toast('Zapisano dane projektu')
  }
  const t = (k: Key, w2?: boolean, hint?: string) => <F l={DETAIL_LABELS[k]} w2={w2} hint={hint}><Txt v={d[k]} set={(x) => setD({ [k]: x })} /></F>
  const contact = (i: number, c: Partial<ProjectContact>) => setD({ contacts: contacts.map((x, k) => (k === i ? { ...x, ...c } : x)) })
  return <form className="stack l" style={{ maxWidth: 820 }} onSubmit={(e) => { e.preventDefault(); save() }}>
    <div className="card pad stack"><h2>Podstawowe</h2><div className="fg keep">
      <F l="Nazwa" w2><Txt v={v.name} set={(name) => set({ name })} /></F><F l="Skrót"><Txt v={v.code} set={(code) => set({ code })} maxLength={20} /></F><F l="Status"><Sel v={v.status} set={(status) => set({ status })} opts={PROJECT_STATUS} /></F>
      <F l="Inwestor" w2><Txt v={v.client_name} set={(x) => set({ client_name: x || null })} /></F><F l="Początek"><DateIn v={v.start_date} set={(x) => set({ start_date: x })} /></F><F l="Koniec"><DateIn v={v.finish_date} set={(x) => set({ finish_date: x })} /></F>
      <F l="Opis inwestycji" w2><Area v={v.description} set={(x) => set({ description: x || null })} /></F></div></div>
    <div className="card pad stack"><h2>Lokalizacja</h2><div className="fg">
      <F l="Adres budowy" w2><Txt v={v.address} set={(x) => set({ address: x || null })} /></F>{t('plots')}{t('map', false, 'link albo współrzędne')}{t('access', true)}</div></div>
    <div className="card pad stack"><h2>Obiekt i formalności</h2><div className="fg">
      {t('object', true)}{t('area_built')}{t('area_usable')}{t('volume')}{t('contract_no')}{t('permit_no')}<F l={DETAIL_LABELS.permit_date}><DateIn v={d.permit_date} set={(x) => setD({ permit_date: x ?? '' })} /></F>{t('journal_no', true, 'numer papierowego albo elektronicznego')}</div></div>
    <div className="card pad stack"><h2>Ważne osoby</h2>
      {contacts.map((c, i) => <div key={i} className="crow"><Txt aria-label="Funkcja" placeholder="Funkcja" list="funkcje" v={c.role} set={(role) => contact(i, { role })} /><Txt aria-label="Imię i nazwisko" placeholder="Imię i nazwisko" v={c.name} set={(name) => contact(i, { name })} /><Txt aria-label="Telefon" placeholder="Telefon" type="tel" v={c.phone} set={(phone) => contact(i, { phone })} /><Txt aria-label="E-mail" placeholder="E-mail" type="email" v={c.email} set={(email) => contact(i, { email })} /><button type="button" className="btn ghost ico" aria-label="Usuń osobę" onClick={() => setD({ contacts: contacts.filter((_, k) => k !== i) })}><X /></button></div>)}
      <datalist id="funkcje">{ROLES_HINT.map((r) => <option key={r} value={r} />)}</datalist>
      <button type="button" className="btn" style={{ alignSelf: 'flex-start' }} onClick={() => setD({ contacts: [...contacts, { role: '', name: '', phone: '', email: '' }] })}><Plus />Dodaj osobę</button></div>
    <div className="card pad stack"><h2>Inne dane</h2><p className="small muted">Wszystko, czego brakuje wyżej, na przykład klasa odporności pożarowej albo numer polisy.</p>
      {extra.map((e, i) => <div key={i} className="crow two"><Txt aria-label="Nazwa" placeholder="Nazwa" v={e.label} set={(label) => setD({ extra: extra.map((x, k) => (k === i ? { ...x, label } : x)) })} /><Txt aria-label="Wartość" placeholder="Wartość" v={e.value} set={(value) => setD({ extra: extra.map((x, k) => (k === i ? { ...x, value } : x)) })} /><button type="button" className="btn ghost ico" aria-label="Usuń" onClick={() => setD({ extra: extra.filter((_, k) => k !== i) })}><X /></button></div>)}
      <button type="button" className="btn" style={{ alignSelf: 'flex-start' }} onClick={() => setD({ extra: [...extra, { label: '', value: '' }] })}><Plus />Dodaj pole</button></div>
    <div className="savebar"><span className="small muted grow">Te dane widzą wszyscy przydzieleni do projektu. Kwot i haseł tu nie wpisuj.</span><button className="btn pri">Zapisz</button></div>
  </form>
}

/** Skrót danych na Pulpicie, żeby każdy na budowie miał adres i telefony pod ręką. */
export function ProjectInfoCard({ p }: { p: Project }) {
  const d = p.details ?? {}, map = mapLink(p), contacts = d.contacts ?? []
  const rows = [['Adres', p.address], ['Inwestor', p.client_name], ...(Object.keys(DETAIL_LABELS) as Key[]).filter((k) => k !== 'map').map((k) => [DETAIL_LABELS[k], k === 'permit_date' && d[k] ? fmt(d[k]) : d[k]]), ...(d.extra ?? []).map((e) => [e.label, e.value])].filter((r) => r[1]) as [string, string][]
  const desc = p.description && !p.is_demo ? p.description : null
  if (!rows.length && !contacts.length && !desc) return null
  return <div className="card"><div className="ch"><h2>Dane projektu</h2>{map && <a className="small row" href={map} target="_blank" rel="noreferrer">Mapa<ExternalLink size={14} /></a>}</div><div className="cardb stack">
    {desc && <p style={{ whiteSpace: 'pre-wrap' }}>{desc}</p>}
    {rows.length > 0 && <dl className="dl">{rows.map(([l, x], i) => <div key={i}><dt>{l}</dt><dd>{x}</dd></div>)}</dl>}
    {contacts.map((c, i) => <div key={i} className="row wrap" style={{ gap: '4px 12px' }}><span className="grow"><b>{c.name || c.role}</b>{c.name && c.role && <span className="small muted">, {c.role}</span>}</span>{c.phone && <a className="btn sm" href={`tel:${c.phone.replace(/[^\d+]/g, '')}`}><Phone />{c.phone}</a>}{c.email && <a className="btn sm ico" href={`mailto:${c.email}`} aria-label={`Napisz do: ${c.name || c.role}`} title={c.email}><Mail /></a>}</div>)}
  </div></div>
}

// ---------- kamienie milowe ----------
export function MilestonesSettings({ projectId }: { projectId: string }) {
  const list = useRows('milestones', (m) => m.project_id === projectId, [projectId]).sort((a, b) => a.due_date.localeCompare(b.due_date)), [form, setForm] = useState<Partial<Milestone> | null>(null)
  return <div className="stack" style={{ maxWidth: 820 }}>
    <div className="row wrap"><p className="small muted" style={{ flex: '1 1 260px' }}>Daty z umowy i ważne terminy projektu. Pokażę je na Pulpicie i na wykresie, a trzy tygodnie przed terminem dodam alert.</p><button className="btn pri" onClick={() => setForm({ due_date: today() })}><Plus />Kamień milowy</button></div>
    <div className="card">{list.map((m) => <button key={m.id} className="li" onClick={() => setForm(m)}><span className="num nowrap strong" style={{ minWidth: 88 }}>{fmt(m.due_date)}</span><span className="grow"><span className="t">{m.name}</span><span className="s">{[m.done_on && m.done_on !== m.due_date && `osiągnięty ${fmt(m.done_on)}`, m.description].filter(Boolean).join(', ')}</span></span><MileBadge m={m} /></button>)}
      {!list.length && <Empty title="Nie ma jeszcze kamieni milowych">Na przykład: przekazanie placu budowy, stan surowy, dostęp dla najemcy, pozwolenie na użytkowanie.</Empty>}</div>
    {form && <MilestoneForm projectId={projectId} m={form} onClose={() => setForm(null)} />}
  </div>
}
function MilestoneForm({ projectId, m, onClose }: { projectId: string; m: Partial<Milestone>; onClose: () => void }) {
  const [v, set] = useForm({ name: m.name ?? '', due_date: m.due_date ?? today(), description: m.description ?? null as string | null, done_on: m.done_on ?? null as string | null })
  const save = () => {
    if (!v.name.trim()) throw new Error('Wpisz nazwę')
    const row = { ...v, name: v.name.trim() }
    if (m.id) update('milestones', m.id, row); else insert('milestones', { ...row, project_id: projectId })
    onClose()
  }
  return <FormModal title={m.id ? 'Kamień milowy' : 'Nowy kamień milowy'} onClose={onClose} onSave={save} extra={m.id && <button className="btn ghost del" onClick={async () => { if (await confirmAsk('Usunąć kamień milowy?', m.name)) { onClose(); remove('milestones', m.id!) } }}>Usuń</button>}>
    <div className="fg keep"><F l="Nazwa" w2><Txt autoFocus v={v.name} set={(name) => set({ name })} /></F><F l="Termin"><DateIn v={v.due_date} set={(x) => set({ due_date: x ?? today() })} /></F>{v.done_on && <F l="Osiągnięty dnia"><DateIn v={v.done_on} set={(done_on) => set({ done_on })} /></F>}<F l="Opis" w2><Area v={v.description} set={(x) => set({ description: x || null })} /></F></div>
    <Chk v={!!v.done_on} set={(b) => set({ done_on: b ? today() : null })}>Osiągnięty</Chk>
  </FormModal>
}
