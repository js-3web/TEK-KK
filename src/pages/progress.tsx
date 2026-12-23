// Zaawansowanie prac: procenty i wagi (Harmonogram) oraz podsumowanie ze ścieżką krytyczną (Pulpit).
import { AlertTriangle, Calculator, CheckCircle2, Flag, Pencil, Plus, Route, X } from 'lucide-react'
import { useMemo, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { diffDays, fmt, fmtRange, qtyText, today } from '../lib/dates'
import { computeProgress, criticalPath, dependsOn, LINK_LABELS, pct100, weightsFromBudgets, withoutWeight, type Critical, type Progress } from '../lib/progress'
import { useLevel, useProject } from '../lib/session'
import { saveMany, update, useRows } from '../lib/store'
import type { LinkType, Milestone, Task, TaskLink } from '../lib/types'
import { Badge, Chips, Empty, FormModal, forms, go, Num, plural, Sel, toast, useStored } from '../ui/ui'

const ZERO: Progress = { rows: new Map(), done: 0, plan: 0, hasOwnWeights: false, lastEntry: null }
/** Wspólne obliczenia dla Pulpitu, wykresu i zakładki, żeby wszędzie była ta sama liczba. */
export function useProgress(projectId: string): { tasks: Task[]; prog: Progress; crit: Critical | null } {
  const all = useRows('schedule_tasks', (t) => t.project_id === projectId, [projectId]), t = today()
  return useMemo(() => { const tasks = [...all].sort((a, b) => a.sort - b.sort); return { tasks, prog: tasks.length ? computeProgress(tasks, t) : ZERO, crit: tasks.length ? criticalPath(tasks, t) : null } }, [all, t])
}
const openTab = (projectId: string, v: 'postep' | 'wykres') => { try { localStorage.setItem('tekkk-harmonogram-widok', v) } catch { /* tryb prywatny */ } go(`p/${projectId}/harmonogram`) }
const workdaysText = (n: number) => `${n} ${forms(n, 'dzień roboczy', 'dni robocze', 'dni roboczych')}`

/** Pasek wykonania z kreską pokazującą plan na dziś. */
export const Meter = ({ done, plan }: { done: number; plan?: number }) => <span className="pmeter" role="img" aria-label={`Wykonanie ${pct100(done)}%${plan === undefined ? '' : `, plan ${pct100(plan)}%`}`}><span className="meter"><i style={{ width: `${Math.min(100, done)}%` }} /></span>{plan !== undefined && <b style={{ left: `${Math.min(100, plan)}%` }} title={`Plan na dziś ${pct100(plan)}%`} />}</span>

function Overall({ projectId, prog, crit }: { projectId: string; prog: Progress; crit: Critical | null }) {
  const p = useProject(projectId), done = pct100(prog.done), plan = pct100(prog.plan), diff = done - plan, contract = p?.finish_date, late = !!crit && !!contract && crit.finish > contract
  return <div className="stack s">
    <div className="row wrap" style={{ alignItems: 'baseline', gap: '4px 14px' }}><b className="big num">{done}%</b><span className="muted">plan na dziś {plan}%</span>{diff < 0 ? <Badge tone={diff <= -10 ? 'crit' : 'warn'} icon={AlertTriangle}>{-diff} pkt proc. za planem</Badge> : <Badge tone="ok" icon={CheckCircle2}>{diff ? `${diff} pkt proc. przed planem` : 'zgodnie z planem'}</Badge>}</div>
    <Meter done={prog.done} plan={prog.plan} />
    {crit && crit.path.length > 0 && <span className="small">Przewidywany koniec robót: <b className="num">{fmt(crit.finish)}</b>{crit.delay > 0 && <span className="danger">, {workdaysText(crit.delay)} po dacie z harmonogramu</span>}{contract && <span className={late ? 'danger' : 'muted'}>{late ? `, ${plural(diffDays(crit.finish, contract), 'dzień', 'dni', 'dni')} po terminie projektu (${fmt(contract)})` : `, termin projektu ${fmt(contract)}`}</span>}</span>}
  </div>
}

// ---------- pulpit ----------
export function ProgressCard({ projectId }: { projectId: string }) {
  const { tasks, prog, crit } = useProgress(projectId), edit = useLevel(projectId)('harmonogram') === 2, t = today()
  if (!tasks.length) return null
  const heavy = tasks.filter((x) => x.outline_level === Math.min(...tasks.map((y) => y.outline_level)) && prog.rows.get(x.id)!.share > 0).sort((a, b) => prog.rows.get(b.id)!.share - prog.rows.get(a.id)!.share).slice(0, 5)
  const steps = crit?.path.slice(0, 6) ?? [], rest = (crit?.path.length ?? 0) - steps.length, room = crit?.path[0]?.slack ?? 0
  return <div className="card progcard">
    <section className="stack">
      <div className="row"><h2 className="grow">Zaawansowanie projektu</h2><button className="btn sm" onClick={() => openTab(projectId, 'postep')}>{edit ? <><Pencil />Wpisz wykonanie</> : 'Szczegóły'}</button></div>
      <Overall projectId={projectId} prog={prog} crit={crit} />
      {heavy.length > 1 && <div className="stack s">{heavy.map((x) => { const r = prog.rows.get(x.id)!; return <div key={x.id} className="grow2 small"><span className="clip">{x.name}</span><Meter done={r.done} plan={r.plan} /><b className="num right">{pct100(r.done)}%</b></div> })}</div>}
      {edit && <span className="small muted">{prog.lastEntry ? `Ostatni wpis wykonania: ${fmt(prog.lastEntry)}` : 'Wykonania nikt jeszcze nie wpisał w aplikacji.'}</span>}
    </section>
    <section className="stack s">
      <div className="row"><h2 className="grow">Ścieżka krytyczna</h2><button className="btn sm" onClick={() => openTab(projectId, 'wykres')}><Route />Na wykresie</button></div>
      {steps.length > 0 ? <><ol className="cpath">{steps.map((s) => <li key={s.task.id} className={s.delay > 0 ? 'late' : ''}><span className="grow"><b className="t">{s.task.name}</b><span className="small muted num">{s.task.is_milestone ? fmt(s.finish) : fmtRange(s.start, s.finish)}{s.slack > 0 ? `, zapas ${s.slack} dni rob.` : ''}</span></span>{s.delay > 0 ? <Badge tone="crit">+{s.delay} dni rob.</Badge> : s.task.progress > 0 ? <Badge tone="info">{s.task.progress}%</Badge> : s.start > t && <span className="small muted nowrap">za {diffDays(s.start, t)} dni</span>}</li>)}</ol>
        {rest > 0 && <span className="small muted">i jeszcze {plural(rest, 'zadanie', 'zadania', 'zadań')} do końca</span>}
        <span className="small muted">{crit!.basis === 'daty' ? 'To szacunek z samych dat, bo zadania nie mają poprzedników. Wczytaj harmonogram z MS Project albo ustaw poprzedniki w zadaniach.' : `${room > 0 ? `Na tej ścieżce zostało ${workdaysText(room)} zapasu. Dopiero większe opóźnienie przesunie koniec robót.` : 'Każdy dzień opóźnienia na tej ścieżce przesuwa koniec robót.'}${crit!.loose > 0 ? ` ${plural(crit!.loose, 'zadanie nie ma', 'zadania nie mają', 'zadań nie ma')} żadnych powiązań, więc ścieżka może być niepełna.` : ''}`}</span></> : <span className="muted">Wszystkie zadania są zakończone.</span>}
    </section>
  </div>
}
export function MilestonesCard({ projectId }: { projectId: string }) {
  const list = useRows('milestones', (m) => m.project_id === projectId && !m.done_on, [projectId]).sort((a, b) => a.due_date.localeCompare(b.due_date)).slice(0, 6)
  return list.length ? <div className="card"><div className="ch"><h2>Kamienie milowe</h2></div>{list.map((m) => <div className="li" key={m.id} style={{ minHeight: 48 }}><Flag size={17} className="muted" style={{ flex: 'none' }} /><span className="grow"><span className="t">{m.name}</span><span className="s">{[fmt(m.due_date), m.description].filter(Boolean).join(', ')}</span></span><MileBadge m={m} /></div>)}</div> : null
}
export const MileBadge = ({ m }: { m: Milestone }) => { const n = diffDays(m.due_date, today()); return m.done_on ? <Badge tone="ok" icon={CheckCircle2}>osiągnięty</Badge> : <Badge tone={n < 0 ? 'crit' : n <= 21 ? 'warn' : ''}>{n < 0 ? `${plural(-n, 'dzień', 'dni', 'dni')} po terminie` : n === 0 ? 'dziś' : `za ${plural(n, 'dzień', 'dni', 'dni')}`}</Badge> }

// ---------- zakładka w harmonogramie ----------
/** Liczba zapisywana po wyjściu z pola. Enter przechodzi do następnego wiersza, jak w Excelu. */
function CellNum({ v, set, col, label, placeholder, max, disabled }: { v: number | null; set: (n: number | null) => void; col: string; label: string; placeholder?: string; max?: number; disabled?: boolean }) {
  const [t, setT] = useState<{ n: number | null } | null>(null)
  const commit = () => { if (t) { const n = t.n === null ? null : Math.max(0, max === undefined ? t.n : Math.min(max, t.n)); if (n !== v) set(n); setT(null) } }
  const next = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return
    const all = [...document.querySelectorAll<HTMLInputElement>(`input[data-col="${col}"]`)], to = all[all.indexOf(e.currentTarget) + (e.shiftKey ? -1 : 1)]
    if (to) { to.focus(); to.select() } else e.currentTarget.blur()
  }
  return <span onBlur={commit}><Num dec={max === 100 ? 0 : 2} v={t ? t.n : v} set={(n) => setT({ n })} disabled={disabled} data-col={col} aria-label={label} placeholder={placeholder} onKeyDown={next} enterKeyHint="next" /></span>
}
const share = (n: number) => (n > 0 && n < 0.05 ? '<0,1' : n.toFixed(1).replace('.', ',').replace(',0', '')) + '%'
/** Zapisuje same wagi. Nazwa i projekt są w wierszu tylko dlatego, że baza wymaga ich przy zapisie paczką. */
const saveWeights = (list: Task[]) => saveMany('schedule_tasks', list.map(({ id, project_id, name, weight }) => ({ id, project_id, name, weight })))

/** Podgląd wag wyliczonych z budżetów zakresu. Do zapisu nic się nie zmienia. */
function BudgetWeightsForm({ projectId, tasks, prog, onClose, onScope, onSaved }: { projectId: string; tasks: Task[]; prog: Progress; onClose: () => void; onScope: () => void; onSaved: (before: Task[]) => void }) {
  const items = useRows('scope_items', (s) => s.project_id === projectId, [projectId]), costs = useRows('scope_costs', (c) => c.project_id === projectId, [projectId]), [rest, setRest] = useState<'szacunek' | 'zero'>('szacunek')
  const m = useMemo(() => {
    const cost = new Map(costs.map((c) => [c.id, Number(c.budget_net ?? 0)])), priced = items.filter((s) => cost.get(s.id)! > 0), ids = new Set(tasks.map((x) => x.id)), budgets = new Map<string, number>()
    const good = priced.filter((s) => s.confirmed && s.task_id && ids.has(s.task_id)), loose = priced.filter((s) => s.confirmed && !good.includes(s)), sum = (list: typeof priced) => list.reduce((x, s) => x + cost.get(s.id)!, 0)
    for (const s of good) budgets.set(s.task_id!, (budgets.get(s.task_id!) ?? 0) + cost.get(s.id)!)
    const w = weightsFromBudgets(tasks, budgets, today(), rest === 'szacunek'), next = tasks.map((x) => ({ ...x, weight: w.rows.get(x.id)?.weight ?? null }))
    // w wierszu grupy pokazujemy sumę budżetów ze środka
    const inside = new Map<string, number>(), above: Task[] = []
    for (const x of tasks) { while (above.length && above[above.length - 1].outline_level >= x.outline_level) above.pop(); above.push(x); for (const g of above) inside.set(g.id, (inside.get(g.id) ?? 0) + (budgets.get(x.id) ?? 0)) }
    return { any: good.length > 0, loose, looseSum: sum(loose), waiting: priced.filter((s) => !s.confirmed).length, w, next, after: computeProgress(next, today()), inside }
  }, [items, costs, tasks, rest])
  const typed = tasks.filter((x) => x.weight !== null && x.weight !== undefined).length, leaves = [...m.w.rows.values()].filter((r) => r.from !== 'brak').length, base = Math.min(...tasks.map((x) => x.outline_level))
  const save = () => { const before = tasks.filter((x, i) => (x.weight ?? null) !== m.next[i].weight), ids = new Set(before.map((x) => x.id)); saveWeights(m.next.filter((x) => ids.has(x.id))); onSaved(before); toast('Zapisano wagi'); onClose() }
  if (!m.any) return <FormModal title="Wagi z budżetów zakresu" w={520} onClose={onClose} save="Przejdź do zakresu" onSave={onScope}><p>{m.loose.length ? `Budżet ma ${plural(m.loose.length, 'pozycja', 'pozycje', 'pozycji')} zakresu, ale żadna nie jest przypisana do zadania z harmonogramu. Otwórz pozycję w zakładce „Zakres” i wybierz zadanie.` : 'Nie ma z czego liczyć. W zakładce „Zakres” wpisz przy pozycjach budżet netto i wybierz zadanie z harmonogramu.'}</p></FormModal>
  return <FormModal title="Wagi z budżetów zakresu" w={780} onClose={onClose} save="Zapisz wagi" onSave={save}><div className="stack">
    <p>Im większy budżet, tym większa waga. Wagi sumują się do 100, więc waga 25 to ćwierć projektu.</p>
    <div className="row wrap" style={{ gap: '4px 18px', alignItems: 'baseline' }}><span>Zaawansowanie projektu teraz <b className="num">{pct100(prog.done)}%</b></span><span>po zmianie <b className="big num">{pct100(m.after.done)}%</b></span></div>
    {m.loose.length > 0 && <div className="note warn row wrap"><span className="grow">{plural(m.loose.length, 'pozycja', 'pozycje', 'pozycji')} z budżetem ({qtyText(Math.round(m.looseSum))} zł) nie {forms(m.loose.length, 'ma', 'mają', 'ma')} zadania w harmonogramie, więc nie {forms(m.loose.length, 'wchodzi', 'wchodzą', 'wchodzi')} do wag: {m.loose.slice(0, 3).map((s) => s.name).join(', ')}{m.loose.length > 3 && ' i inne'}.</span><button type="button" className="btn sm" onClick={onScope}>Przypisz</button></div>}
    {m.waiting > 0 && <div className="note">Pominąłem {plural(m.waiting, 'pozycję', 'pozycje', 'pozycji')} od Claude, bo {forms(m.waiting, 'czeka', 'czekają', 'czeka')} na potwierdzenie.</div>}
    {m.w.rest.length > 0 && <div className="stack s"><span><b>{m.w.rest.length} z {leaves} zadań nie ma budżetu.</b> {m.w.rest.length * 2 > leaves ? 'To większość, więc wynik będzie tylko orientacyjny. ' : ''}Co z nimi zrobić?</span>
      <Chips label="Zadania bez budżetu" v={rest} set={setRest} items={[['szacunek', 'Oszacuj z dni roboczych'], ['zero', 'Daj wagę 0']]} /></div>}
    <div className="card tw"><table className="cards ptable"><thead><tr><th>Zakres</th><th className="right">Budżet netto</th><th className="right">Udział teraz</th><th className="right">Udział po zmianie</th></tr></thead>
      <tbody>{tasks.map((x) => { const r = prog.rows.get(x.id)!, a = m.after.rows.get(x.id)!, from = m.w.rows.get(x.id)?.from, sum = m.inside.get(x.id) ?? 0
        return <tr key={x.id} className={r.group ? 'grp' : ''}><td className="wide" style={{ '--lvl': x.outline_level - base } as CSSProperties}><span className="ptask">{r.group ? <b>{x.name}</b> : x.name}</span></td>
          <td className="right num" data-l="Budżet">{sum > 0 ? `${qtyText(Math.round(sum))} zł` : <span className="small muted">{from === 'grupa' ? 'część budżetu grupy' : from === 'szacunek' ? (rest === 'szacunek' ? 'szacunek z dni' : 'brak') : '–'}</span>}</td>
          <td className="right num nowrap muted" data-l="Teraz">{share(r.share)}</td><td className="right num nowrap" data-l="Po zmianie"><b>{share(a.share)}</b></td></tr> })}</tbody></table></div>
    <p className="small muted">{typed > 0 && `Zastąpi ${plural(typed, 'wpisaną wagę', 'wpisane wagi', 'wpisanych wag')}. `}Po zapisie każdą wagę możesz poprawić w tabeli. Wagi widzi każdy, kto widzi harmonogram: nie pozna kwot, ale pozna proporcje budżetu.</p>
  </div></FormModal>
}

export function ProgressView({ projectId, edit, onImport, onScope }: { projectId: string; edit: boolean; onImport: () => void; onScope: () => void }) {
  const { tasks, prog, crit } = useProgress(projectId), [only, setOnly] = useStored<'wszystko' | 'teraz'>('postep-tryb', 'wszystko'), t = today(), money = useLevel(projectId)('umowy') > 0
  const [calc, setCalc] = useState(false), [before, setBefore] = useState<Task[] | null>(null), plain = useMemo(() => (edit ? withoutWeight(tasks) : []), [tasks, edit])
  if (!tasks.length) return <div className="card"><Empty title="Najpierw wczytaj harmonogram" action={edit && <button className="btn pri" onClick={onImport}>Wczytaj harmonogram</button>}>Zaawansowanie wpisujesz przy zadaniach z harmonogramu.</Empty></div>
  const current = (x: Task) => !prog.rows.get(x.id)!.group && x.progress < 100 && (x.progress > 0 || (!!x.start_date && x.start_date <= t))
  const list = only === 'teraz' ? tasks.filter(current) : tasks, n = tasks.filter(current).length, base = Math.min(...tasks.map((x) => x.outline_level))
  return <>
    <div className="card pad" style={{ marginBottom: 14 }}><Overall projectId={projectId} prog={prog} crit={crit} /></div>
    <div className="filters"><Chips label="Pokaż" v={only} set={setOnly} items={[['wszystko', 'Cały harmonogram'], ['teraz', `W toku i spóźnione (${n})`]]} /><span className="grow" />{edit && money && <button className="btn" onClick={() => setCalc(true)}><Calculator />Wagi z budżetów</button>}</div>
    {before && <div className="note row wrap" style={{ marginBottom: 12 }}><span className="grow">Wagi są wyliczone z budżetów. Możesz je teraz poprawić w tabeli.</span><button className="btn sm" onClick={() => { saveWeights(before); setBefore(null); toast('Przywrócono poprzednie wagi') }}>Przywróć poprzednie</button><button className="btn ghost ico sm" aria-label="Ukryj" onClick={() => setBefore(null)}><X /></button></div>}
    {plain.length > 0 && <div className="note warn" style={{ marginBottom: 12 }}>{plural(plain.length, 'zadanie nie ma', 'zadania nie mają', 'zadań nie ma')} wagi i {forms(plain.length, 'liczy', 'liczą', 'liczy')} się z dni roboczych, a reszta ma wagi w innej skali: {plain.slice(0, 3).map((x) => x.name).join(', ')}{plain.length > 3 && ' i inne'}. Wpisz {forms(plain.length, 'mu', 'im', 'im')} wagę{money && ' albo wylicz wagi z budżetów jeszcze raz'}.</div>}
    {calc && <BudgetWeightsForm projectId={projectId} tasks={tasks} prog={prog} onClose={() => setCalc(false)} onScope={onScope} onSaved={setBefore} />}
    <div className="card tw"><table className="cards ptable"><thead><tr><th>Zakres</th><th className="right">Waga</th><th className="right">Udział w projekcie</th><th className="right">Wykonanie, %</th><th style={{ width: '24%' }}>Wobec planu</th></tr></thead>
      <tbody>{list.map((x) => { const r = prog.rows.get(x.id)!, behind = r.plan - r.done, tone = r.done >= 100 ? 'muted' : behind >= 10 ? 'danger' : 'muted'
        return <tr key={x.id} className={r.group ? 'grp' : ''}>
          <td className="wide" style={{ '--lvl': only === 'teraz' ? 0 : x.outline_level - base } as CSSProperties}><span className="ptask">{r.group ? <b>{x.name}</b> : x.name}</span><div className="sub num">{x.is_milestone ? fmt(x.finish_date) : fmtRange(x.start_date, x.finish_date)}{crit?.ids.has(x.id) && <>{' '}<Badge tone="org" icon={Route}>ścieżka krytyczna</Badge></>}</div></td>
          <td className="right" data-l="Waga">{edit ? <CellNum v={x.weight} set={(weight) => update('schedule_tasks', x.id, { weight })} col="waga" label={`Waga: ${x.name}`} placeholder={String(Math.round(r.auto * 100) / 100).replace('.', ',')} /> : <span className="num">{String(Math.round(r.weight * 100) / 100).replace('.', ',')}</span>}</td>
          <td className="right num nowrap" data-l="Udział">{r.group ? <b>{share(r.share)}</b> : share(r.share)}</td>
          <td className="right" data-l="Wykonanie, %">{r.group || !edit ? <b className="num">{pct100(r.done)}%</b> : <CellNum v={x.progress} max={100} set={(p) => update('schedule_tasks', x.id, { progress: Math.round(p ?? 0), progress_on: today() })} col="wykonanie" label={`Wykonanie w procentach: ${x.name}`} />}</td>
          <td className="pcell"><Meter done={r.done} plan={r.plan} /><span className={'small num ' + tone}>{r.done >= 100 ? 'zakończone' : r.plan === 0 ? 'jeszcze nie w planie' : `plan ${pct100(r.plan)}%`}</span></td>
        </tr> })}</tbody></table>{!list.length && <Empty title="Nic nie jest teraz w toku" />}</div>
    <p className="small muted" style={{ marginTop: 10 }}>{edit ? 'Szara liczba w polu Waga to waga wyliczona z liczby dni roboczych, a w grupie suma wag ze środka. Wpisz własną, żeby zakres ważył więcej albo mniej, a wyczyść pole, żeby wrócić do wyliczonej. Waga grupy dzieli się na zadania w środku.' : 'Waga mówi, jak mocno zakres wpływa na zaawansowanie całego projektu.'}</p>
  </>
}

// ---------- poprzedniki w oknie zadania ----------
export function Predecessors({ task, tasks, links, set, readOnly }: { task?: Task; tasks: Task[]; links: TaskLink[]; set: (l: TaskLink[]) => void; readOnly?: boolean }) {
  // nie proponujemy zadań, które już zależą od tego, bo powstałaby pętla
  const options = tasks.filter((t) => t.id !== task?.id && (!task || !dependsOn(tasks, t.id, task.id))), known = links.filter((l) => tasks.some((t) => t.id === l.id))
  if (readOnly) return known.length ? <div className="small muted">Zależy od: {known.map((l) => `${tasks.find((t) => t.id === l.id)!.name} (${LINK_LABELS[l.t]})`).join(', ')}</div> : null
  const change = (i: number, p: Partial<TaskLink>) => set(known.map((l, k) => (k === i ? { ...l, ...p } : l)))
  return <div className="stack s"><h3>Zależy od (poprzedniki)</h3>
    {known.map((l, i) => <div key={l.id} className="predrow"><span className="name">{tasks.find((t) => t.id === l.id)!.name}</span><Sel aria-label="Rodzaj zależności" v={l.t} set={(t) => change(i, { t: t as LinkType })} opts={LINK_LABELS} /><span className="lag"><Num aria-label="Odstęp w dniach roboczych" dec={0} v={l.lag} set={(n) => change(i, { lag: Math.round(n ?? 0) })} /><span className="small muted">dni rob.</span></span><button type="button" className="btn ghost ico sm" aria-label="Usuń zależność" onClick={() => set(known.filter((_, k) => k !== i))}><X /></button></div>)}
    <div className="row"><Plus size={17} className="muted" style={{ flex: 'none' }} /><Sel aria-label="Dodaj poprzednika" v="" set={(id) => id && set([...known, { id, t: 'FS', lag: 0 }])} opts={options.filter((t) => !known.some((l) => l.id === t.id)).map((t) => [t.id, `${t.name}, do ${fmt(t.finish_date)}`] as const)} empty="Dodaj zadanie, które musi być wcześniej…" /></div>
  </div>
}
