// Kontrahenci: eksport do pliku i import z podglądem zmian.
import { AlertTriangle, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { today } from '../lib/dates'
import { saveBlob } from '../lib/files'
import { defaultPick, FIRM_LABEL, firmsCsv, firmsToSave, pickKey, planFirms, readFirms, type FirmFile, type FirmPick, type FirmPlan } from '../lib/firms'
import { digits, nipValid } from '../lib/ksef'
import { DEMO_MARK } from '../lib/labels'
import { getRows, hasPending, refreshTable, saveAllNow } from '../lib/store'
import type { Company } from '../lib/types'
import { Badge, Drop, forms, FormModal, plural, toast } from './ui'

const firms = (n: number) => plural(n, 'firma', 'firmy', 'firm')
const toggle = (s: FirmPick, k: string) => { const n = new Set(s); if (!n.delete(k)) n.add(k); return n }

/** Dlaczego firma na start nie jest zaznaczona do eksportu. */
function doubt(c: Company): string | null {
  if (c.note === DEMO_MARK) return 'Przykładowa'
  if (c.confirmed === false) return 'Do sprawdzenia'
  if (digits(c.nip) && !nipValid(c.nip!)) return 'Błędny NIP'
  const own = getRows('contracts').filter((k) => k.company_id === c.id)
  return own.length && own.every((k) => k.direction === 'przychod') ? 'Inwestor' : null
}
export function FirmExport({ onClose }: { onClose: () => void }) {
  const [list] = useState(() => getRows('companies').map((c) => ({ c, why: doubt(c) })).sort((a, b) => Number(!!a.why) - Number(!!b.why) || a.c.name.localeCompare(b.c.name, 'pl')))
  const [pick, setPick] = useState<FirmPick>(() => new Set(list.filter((x) => !x.why).map((x) => x.c.id)))
  const save = () => {
    saveBlob(new Blob([firmsCsv(list.filter((x) => pick.has(x.c.id)).map((x) => x.c))], { type: 'text/csv;charset=utf-8' }), `firmy_TEK-KK_${today()}.csv`)
    toast(`Zapisano plik: ${firms(pick.size)}`); onClose()
  }
  return <FormModal title="Eksport firm do pliku" w={680} onClose={onClose} onSave={save} disabled={!pick.size} save={`Pobierz plik (${pick.size})`} extra={<button type="button" className="btn ghost" onClick={() => setPick(new Set(pick.size === list.length ? [] : list.map((x) => x.c.id)))}>{pick.size === list.length ? 'Odznacz wszystkie' : 'Zaznacz wszystkie'}</button>}>
    <div className="stack">
      <p>Plik CSV otworzysz w Excelu i wczytasz w JS-Gwarancje. Odznacz firmy, których nie chcesz przenosić. W pliku są osoby kontaktowe i telefony, więc trzymaj go na dysku firmowym.</p>
      <div className="card">{list.map(({ c, why }) => <label key={c.id} className="li" style={{ cursor: 'pointer' }}><input type="checkbox" className="pickbox" checked={pick.has(c.id)} onChange={() => setPick(toggle(pick, c.id))} /><span className="grow"><span className="t">{c.name}</span><span className="s">{[c.nip ? `NIP ${c.nip}` : 'bez NIP', c.branch].filter(Boolean).join(', ')}</span></span>{why && <Badge tone={why === 'Inwestor' ? 'info' : 'warn'}>{why}</Badge>}</label>)}</div>
    </div></FormModal>
}

const Warn = ({ list }: { list: string[] }) => <>{list.map((w) => <span key={w} className="s firmwarn"><AlertTriangle size={14} />{w}</span>)}</>
export function FirmImport({ onClose }: { onClose: () => void }) {
  const [file, setFile] = useState<(FirmFile & { name: string }) | null>(null), [plan, setPlan] = useState<FirmPlan | null>(null), [pick, setPick] = useState<FirmPick>(new Set())
  const [busy, setBusy] = useState(false)
  const fresh = async () => { if (hasPending('companies')) throw new Error('Wcześniejsze zmiany firm jeszcze się wysyłają. Spróbuj za chwilę'); await refreshTable('companies'); return getRows('companies') }
  const load = async (f: File) => {
    setBusy(true)
    try {
      const r = await readFirms(f), p = planFirms(r.rows, await fresh())
      setFile({ ...r, name: f.name }); setPlan(p); setPick(defaultPick(p))
    } catch (e) { toast((e as Error).message, true) } finally { setBusy(false) }
  }
  const todo = plan ? firmsToSave(plan, pick) : { added: 0, changed: 0, rows: [] }
  const save = async () => {
    // ktoś mógł w tym czasie zmienić listę firm: wtedy zatwierdzany byłby nieaktualny podgląd
    const now = planFirms(file!.rows, await fresh())
    if (JSON.stringify([now.add, now.change, now.bad]) !== JSON.stringify([plan!.add, plan!.change, plan!.bad])) {
      setPlan(now); setPick(defaultPick(now))
      toast('Lista firm zmieniła się w międzyczasie. Sprawdź podgląd jeszcze raz', true); return
    }
    await saveAllNow('companies', firmsToSave(now, pick).rows)
    toast(`Zapisano: ${[todo.added && `${todo.added} ${forms(todo.added, 'nowa', 'nowe', 'nowych')}`, todo.changed && `${todo.changed} ${forms(todo.changed, 'zmieniona', 'zmienione', 'zmienionych')}`].filter(Boolean).join(', ')}`); onClose()
  }
  const what = [todo.added && `dodaj ${todo.added}`, todo.changed && `zmień ${todo.changed}`].filter(Boolean).join(', ')
  const box = (k: string, label: string) => <input type="checkbox" className="pickbox" aria-label={label} checked={pick.has(k)} onChange={() => setPick(toggle(pick, k))} />
  return <FormModal title="Import firm z pliku" w={860} onClose={onClose} onSave={save} disabled={!todo.rows.length} save={what ? `Zatwierdź: ${what}` : plan ? 'Nie ma czego zapisać' : 'Zatwierdź'}
    extra={plan && <button type="button" className="btn ghost" onClick={() => { setPlan(null); setFile(null) }}>Inny plik</button>}>
    {!plan || !file ? <div className="stack"><Drop accept=".csv,.xlsx,.json" multiple={false} onFiles={(f) => void load(f[0])}><b>{busy ? 'Czytam plik…' : 'Przeciągnij plik albo dotknij, żeby wybrać'}</b><div className="small">CSV lub JSON z JS-Gwarancje albo eksport z TEK-KK, także po poprawkach w Excelu</div></Drop>
      <p className="small muted">Nic się nie zapisze, dopóki nie zatwierdzisz podglądu. Firmy są rozpoznawane po NIP. Puste pole w pliku niczego nie kasuje.</p></div> : (
      <div className="stack">
        <p><b style={{ overflowWrap: 'anywhere' }}>{file.name}</b>: {firms(file.rows.length)}. Nowe: {plan.add.length}, z różnicami: {plan.change.length}, bez zmian: {plan.same.length}{plan.bad.length > 0 && <>, <span className="danger strong">nie wczytam: {plan.bad.length}</span></>}.{file.ignored.length > 0 && ` Pomijam kolumny: ${file.ignored.join(', ')}.`}</p>
        {plan.bad.length > 0 && <section className="card"><div className="ch"><AlertTriangle size={18} className="danger" /><h2>Nie wczytam ({plan.bad.length})</h2></div>{plan.bad.map((r) => <div key={r.pos} className="li"><span className="grow"><span className="t">{r.name}</span><span className="s">Pozycja {r.pos} w pliku. {r.why}</span></span></div>)}</section>}
        {plan.add.length > 0 && <section className="card"><div className="ch"><h2>Nowe firmy ({plan.add.length})</h2></div>{plan.add.map((r) => <label key={r.pos} className="li" style={{ cursor: 'pointer' }}>{box(pickKey(r.pos), `Dodaj: ${r.data.name}`)}<span className="grow"><span className="t">{r.data.name}</span><span className="s">{[r.data.nip && `NIP ${r.data.nip}`, r.data.branch, r.data.address, r.data.representative, r.data.contact_person, r.data.phone, r.data.email, r.data.note].filter(Boolean).join(', ')}</span><Warn list={r.warn} /></span></label>)}</section>}
        {plan.change.length > 0 && <section className="card"><div className="ch"><h2>Różnice w firmach, które już są ({plan.change.length})</h2></div>
          <div className="firmdiff head"><span>Pole</span><span>W TEK-KK</span><span>Z pliku (zaznacz, co przenieść)</span></div>
          {plan.change.map((r) => <div key={r.pos} className="firmdiff"><span className="row wrap"><span className="t">{r.now.name}</span>{r.now.nip && <span className="small muted">NIP {r.now.nip}</span>}{!r.confirmed && <Badge tone="warn" icon={Sparkles}>Do sprawdzenia</Badge>}</span><Warn list={r.warn} />
            {r.diffs.map((d) => <label key={d.field}><span className="small muted">{FIRM_LABEL[d.field]}</span><span className={d.now && pick.has(pickKey(r.pos, d.field)) ? 'gone' : ''}>{d.now ?? <span className="muted">puste</span>}</span><span className="take">{box(pickKey(r.pos, d.field), `${r.now.name}, ${FIRM_LABEL[d.field]}: weź z pliku ${d.file}`)}<span>{d.file}</span></span></label>)}</div>)}</section>}
        {plan.same.length > 0 && <details><summary>Bez zmian ({plan.same.length})</summary><p className="small muted">{plan.same.map((r) => r.name).join(', ')}</p></details>}
      </div>)}
  </FormModal>
}
