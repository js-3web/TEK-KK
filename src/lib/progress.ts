// Zaawansowanie projektu (ważone) i ścieżka krytyczna. Czyste obliczenia, bez bazy i ekranu.
import { addDays, isWorkday } from './dates'
import type { LinkType, Task } from './types'

// ---------- kalendarz dni roboczych ----------
/** Numeruje dni robocze, żeby daty dało się dodawać i odejmować jak liczby. */
class Calendar {
  private before = new Map<string, number>()
  private days: string[] = []
  private last: string
  constructor(from: string, to: string) { this.last = addDays(from, -1); this.grow(to) }
  private grow(to: string) { while (this.last < to) { const d = addDays(this.last, 1); this.before.set(d, this.days.length); if (isWorkday(d)) this.days.push(d); this.last = d } }
  /** numer pierwszego dnia roboczego nie wcześniejszego niż data */
  start(d: string) { this.grow(d); return this.before.get(d)! }
  /** numer dnia po ostatnim dniu pracy */
  end(d: string) { return this.start(addDays(d, 1)) }
  /** data ostatniego dnia pracy dla numeru „dzień po” */
  endDate(n: number) { while (this.days.length < n) this.grow(addDays(this.last, 30)); return this.days[Math.max(0, n - 1)] }
}
const spanOf = (t: Task) => ({ s: (t.start_date ?? t.finish_date)!, f: (t.finish_date ?? t.start_date)! })
const calendarFor = (tasks: Task[], now: string) => {
  const all = tasks.flatMap((t) => [t.start_date, t.finish_date, t.baseline_start, t.baseline_finish]).filter(Boolean) as string[]
  const s = [...all, now].sort()
  return new Calendar(addDays(s[0], -7), addDays(s[s.length - 1], 60))
}

// ---------- drzewo zadań ----------
/** Zadanie jest grupą, gdy następne w kolejności ma głębszy poziom. */
export function childrenOf(tasks: Task[]): Map<string | null, Task[]> {
  const out = new Map<string | null, Task[]>([[null, []]]), stack: Task[] = []
  for (const t of [...tasks].sort((a, b) => a.sort - b.sort)) {
    while (stack.length && stack[stack.length - 1].outline_level >= t.outline_level) stack.pop()
    const parent = stack[stack.length - 1]?.id ?? null
    out.set(parent, [...(out.get(parent) ?? []), t]); stack.push(t)
  }
  return out
}

// ---------- zaawansowanie ważone ----------
export interface TaskProgress {
  group: boolean
  /** waga użyta w obliczeniu: wpisana albo wyliczona */
  weight: number; auto: number
  /** jaka część całego projektu, % */
  share: number
  /** wykonanie i plan na dziś, % */
  done: number; plan: number
}
export interface Progress { rows: Map<string, TaskProgress>; done: number; plan: number; hasOwnWeights: boolean; lastEntry: string | null }
/**
 * Waga zadania bez wpisanej wartości to liczba jego dni roboczych, waga grupy to suma wag w środku.
 * Gdy grupa ma własną wagę, dzielimy ją między jej zadania proporcjonalnie do ich wag.
 */
export function computeProgress(tasks: Task[], now: string): Progress {
  const kids = childrenOf(tasks), cal = calendarFor(tasks, now), rows = new Map<string, TaskProgress>()
  const days = (a: string, b: string) => Math.max(1, cal.end(b) - cal.start(a))
  const planOf = (t: Task) => {
    if (!t.start_date && !t.finish_date) return 0
    const { s, f } = spanOf(t), a = t.baseline_start ?? s, b = t.baseline_finish ?? f
    return now < a ? 0 : now >= b ? 100 : Math.min(100, ((cal.end(now) - cal.start(a)) / days(a, b)) * 100)
  }
  const up = (t: Task): TaskProgress => {
    const inside = kids.get(t.id), group = !!inside?.length
    let r: TaskProgress
    if (group) {
      const k = inside.map(up), auto = k.reduce((s, x) => s + x.weight, 0), mean = (f: (x: TaskProgress) => number) => (auto > 0 ? k.reduce((s, x) => s + x.weight * f(x), 0) / auto : k.reduce((s, x) => s + f(x), 0) / k.length)
      r = { group, auto, weight: t.weight ?? auto, share: 0, done: mean((x) => x.done), plan: mean((x) => x.plan) }
    } else {
      const { s, f } = spanOf(t), auto = t.is_milestone || !s ? 0 : days(s, f)
      r = { group, auto, weight: t.weight ?? auto, share: 0, done: t.progress, plan: planOf(t) }
    }
    rows.set(t.id, r)
    return r
  }
  const top = kids.get(null)!, first = top.map(up), sum = first.reduce((s, x) => s + x.weight, 0)
  const down = (list: Task[], total: number, share: number) => list.forEach((t) => {
    const r = rows.get(t.id)!
    r.share = total > 0 ? (r.weight / total) * share : share / list.length
    if (r.group) down(kids.get(t.id)!, r.auto, r.share)
  })
  down(top, sum, 100)
  const all = (f: (x: TaskProgress) => number) => top.reduce((s, t) => { const r = rows.get(t.id)!; return s + (r.share * f(r)) / 100 }, 0)
  const entries = tasks.map((t) => t.progress_on).filter(Boolean).sort() as string[]
  return { rows, done: all((x) => x.done), plan: all((x) => x.plan), hasOwnWeights: tasks.some((t) => t.weight !== null && t.weight !== undefined), lastEntry: entries[entries.length - 1] ?? null }
}
// ---------- wagi z budżetów ----------
export interface BudgetWeights {
  /** tylko zadania bez podzadań: skąd wzięła się waga */
  rows: Map<string, { weight: number | null; from: 'budzet' | 'grupa' | 'szacunek' | 'brak' }>
  /** zadania z pracą do wykonania, które nie mają żadnego budżetu */ rest: string[]
}
/**
 * Waga zadania to jego udział w budżecie, w skali do 100. Budżet przypisany do grupy dzielimy między jej zadania
 * bez własnego budżetu, według dni roboczych. Zadania bez budżetu dostają szacunek: swoje dni razy średni budżet
 * na dzień. Bez tego skala złotówkowa mieszałaby się z dniami albo te zadania znikałyby z wyniku.
 */
export function weightsFromBudgets(tasks: Task[], budgets: Map<string, number>, now: string, guess = true): BudgetWeights {
  const kids = childrenOf(tasks), cal = calendarFor(tasks, now), group = (t: Task) => !!kids.get(t.id)?.length
  const inside = (t: Task): Task[] => (group(t) ? kids.get(t.id)!.flatMap(inside) : [t]), leaves = kids.get(null)!.flatMap(inside)
  const days = new Map(leaves.map((t) => { const { s, f } = spanOf(t); return [t.id, t.is_milestone || !s ? 0 : Math.max(1, cal.end(f) - cal.start(s))] })), sum = (list: Task[], f: (t: Task) => number) => list.reduce((x, t) => x + f(t), 0)
  const value = new Map<string, number>(), rows: BudgetWeights['rows'] = new Map()
  // od najgłębszych: budżet zadania i podgrupy ma pierwszeństwo przed budżetem grupy nad nimi
  for (const t of tasks.filter((x) => (budgets.get(x.id) ?? 0) > 0).sort((a, b) => b.outline_level - a.outline_level)) {
    const all = inside(t), free = all.filter((x) => !value.has(x.id) && days.get(x.id)! > 0), to = free.length ? free : all
    const part = (x: Task) => (free.length ? days.get(x.id)! : value.get(x.id) ?? 0), total = sum(to, part)
    for (const x of to) {
      if (!value.has(x.id)) rows.set(x.id, { weight: null, from: group(t) ? 'grupa' : 'budzet' })
      value.set(x.id, (value.get(x.id) ?? 0) + budgets.get(t.id)! * (total > 0 ? part(x) / total : 1 / to.length))
    }
  }
  const known = leaves.filter((t) => value.has(t.id)), rest = leaves.filter((t) => !value.has(t.id) && days.get(t.id)! > 0)
  const perDay = sum(known, (t) => value.get(t.id)!) / (sum(known, (t) => days.get(t.id)!) || Infinity)
  for (const t of rest) { value.set(t.id, guess ? days.get(t.id)! * perDay : 0); rows.set(t.id, { weight: null, from: 'szacunek' }) }
  const total = sum(leaves, (t) => value.get(t.id) ?? 0)
  for (const t of leaves) {
    const v = value.get(t.id), r = rows.get(t.id) ?? { weight: null, from: 'brak' as const }
    rows.set(t.id, { ...r, weight: v === undefined ? null : v > 0 ? Math.max(0.01, Math.round((v / total) * 1e4) / 100) : 0 })
  }
  return { rows, rest: rest.map((t) => t.id) }
}
/** Zadania bez wagi (liczone w dniach) obok zadań z wpisaną wagą, np. dodane przy ponownym wczytaniu harmonogramu. */
export function withoutWeight(tasks: Task[]): Task[] {
  const kids = childrenOf(tasks), own = (t: Task) => t.weight !== null && t.weight !== undefined, out: Task[] = []
  let set = 0
  const walk = (list: Task[]) => { for (const t of list) { if (kids.get(t.id)?.length) { if (!own(t)) walk(kids.get(t.id)!) } else if (own(t)) set++; else if (!t.is_milestone && (t.start_date || t.finish_date)) out.push(t) } }
  walk(kids.get(null)!)
  return set > out.length ? out : []
}
/** Pełne 100% dopiero wtedy, gdy naprawdę wszystko jest zrobione. */
export const pct100 = (x: number) => { const n = Math.round(x * 1e6) / 1e6; return n > 99 && n < 100 ? 99 : n > 0 && n < 1 ? 1 : Math.round(n) }

// ---------- ścieżka krytyczna ----------
export interface CriticalStep { task: Task; /** przewidywane daty */ start: string; finish: string; /** o ile dni roboczych później niż w harmonogramie */ delay: number; /** zapas w dniach roboczych */ slack: number }
export interface Critical {
  /** „powiazania” z harmonogramu albo „daty”, czyli szacunek z samych terminów */
  basis: 'powiazania' | 'daty'; /** ile otwartych zadań nie ma żadnego powiązania */ loose: number
  path: CriticalStep[]; /** zadania ze ścieżki i wszystkie inne bez zapasu */ ids: Set<string>; slack: Map<string, number>
  finish: string; planned: string; /** opóźnienie całości, dni robocze */ delay: number
}
interface Node { t: Task; s: number; f: number; ds: number; df: number; started: boolean; done: boolean }
interface Edge { from: Node; to: Node; t: LinkType; gap: number }

/**
 * Metoda ścieżki krytycznej liczona od dziś. Punktem wyjścia są daty z harmonogramu, a przesuwa je to,
 * co jeszcze nie jest zrobione: zadanie w toku kończy się nie wcześniej niż dziś + pozostałe dni,
 * nierozpoczęte nie zacznie się wcześniej niż dziś. Opóźnienie przechodzi dalej po odjęciu zapasu.
 */
export function criticalPath(tasks: Task[], now: string): Critical | null {
  const kids = childrenOf(tasks), leaves = tasks.filter((t) => !kids.get(t.id)?.length && !t.is_summary && (t.start_date || t.finish_date))
  if (!leaves.length) return null
  const cal = calendarFor(tasks, now), T = cal.start(now)
  const nodes = new Map<string, Node>(leaves.map((t) => {
    const { s, f } = spanOf(t), b = cal.end(f), a = t.is_milestone ? b : Math.min(cal.start(s), b - 1), done = t.progress >= 100, started = t.progress > 0
    const rest = Math.ceil(((b - a) * (100 - t.progress)) / 100 - 1e-9)
    const late = done ? 0 : t.is_milestone ? Math.max(0, T - b) : started ? Math.max(0, T + rest - b) : Math.max(0, T - a)
    return [t.id, { t, s: a, f: b, ds: started ? 0 : late, df: late, started, done }]
  }))
  // powiązanie z grupą dotyczy wszystkich zadań w środku
  const leafsOf = (id: string): Node[] => nodes.has(id) ? [nodes.get(id)!] : (kids.get(id) ?? []).flatMap((k) => leafsOf(k.id))
  let edges: Edge[] = []
  const add = (from: Node, to: Node, t: LinkType, lag: number) => { if (from !== to) edges.push({ from, to, t, gap: Math.max(0, (t[1] === 'S' ? to.s : to.f) - (t[0] === 'F' ? from.f : from.s) - lag) }) }
  for (const t of tasks) for (const l of t.links ?? []) {
    const early = (n: Node[]) => n.filter((x) => x.s === Math.min(...n.map((y) => y.s))).slice(0, 1), late = (n: Node[]) => n.filter((x) => x.f === Math.max(...n.map((y) => y.f))).slice(0, 1)
    for (const from of l.t[0] === 'S' ? early(leafsOf(l.id)) : leafsOf(l.id)) for (const to of l.t[1] === 'F' ? late(leafsOf(t.id)) : leafsOf(t.id)) add(from, to, l.t, l.lag)
  }
  const basis = edges.length ? 'powiazania' : 'daty', linked = new Set(edges.flatMap((e) => [e.from, e.to]))
  if (!edges.length) for (const to of nodes.values()) { // brak powiązań: poprzednikiem jest zadanie, które kończy się najpóźniej przed startem
    const prev = [...nodes.values()].filter((n) => n !== to && n.f <= to.s && !(n.t.is_milestone && to.t.is_milestone)), last = Math.max(...prev.map((n) => n.f))
    prev.filter((n) => n.f === last).forEach((from) => add(from, to, 'FS', 0))
  }
  // to, co skończone, niczego już nie blokuje, a rozpoczęte zadanie nie czeka na poprzednika
  edges = edges.filter((e) => !e.from.done && !e.to.done && !(e.to.started && e.t[1] === 'S'))
  // kolejność od początku do końca; powiązania tworzące pętlę pomijamy
  const into = new Map<Node, Edge[]>(), out = new Map<Node, Edge[]>(), order: Node[] = [], state = new Map<Node, 1 | 2>()
  for (const e of edges) into.set(e.to, [...(into.get(e.to) ?? []), e])
  const visit = (n: Node) => {
    state.set(n, 1)
    into.set(n, (into.get(n) ?? []).filter((e) => { if (!state.has(e.from)) visit(e.from); return state.get(e.from) === 2 }))
    state.set(n, 2); order.push(n)
  }
  for (const n of nodes.values()) if (!state.has(n)) visit(n)
  const dOf = (e: Edge) => (e.t[0] === 'F' ? e.from.df : e.from.ds), room = (e: Edge) => e.gap + (e.t[1] === 'S' ? e.to.ds : e.to.df) - dOf(e)
  for (const n of order) {
    for (const e of into.get(n)!) {
      out.set(e.from, [...(out.get(e.from) ?? []), e])
      const push = Math.max(0, dOf(e) - e.gap)
      if (e.t[1] === 'F') n.df = Math.max(n.df, push); else n.ds = Math.max(n.ds, push)
    }
    if (!n.started) n.df = Math.max(n.df, n.ds)
  }
  const end = Math.max(...[...nodes.values()].map((n) => n.f + n.df)), planned = Math.max(...[...nodes.values()].map((n) => n.f))
  const slack = new Map<Node, number>()
  for (const n of [...order].reverse()) slack.set(n, Math.min(end - n.f - n.df, ...(out.get(n) ?? []).map((e) => slack.get(e.to)! + Math.max(0, room(e)))))
  const open = [...nodes.values()].filter((n) => !n.done)
  const step = (n: Node): CriticalStep => ({ task: n.t, start: n.started || !n.ds ? spanOf(n.t).s : cal.endDate(n.s + n.ds + 1), finish: n.df ? cal.endDate(n.f + n.df) : spanOf(n.t).f, delay: n.df, slack: slack.get(n)! })
  // od końca projektu wstecz, zawsze przez poprzednika z najmniejszym zapasem
  const path: Node[] = []
  for (let n: Node | undefined = open.filter((x) => x.f + x.df === end).sort((a, b) => (into.get(b)!.length > 0 ? 1 : 0) - (into.get(a)!.length > 0 ? 1 : 0) || b.s - a.s)[0]; n;) {
    path.unshift(n)
    n = into.get(n)!.filter((e) => !path.includes(e.from)).sort((a, b) => room(a) - room(b) || slack.get(a.from)! - slack.get(b.from)! || b.from.f - a.from.f)[0]?.from
  }
  const last = leaves.map((t) => spanOf(t).f).sort().pop()!
  return {
    basis, loose: basis === 'daty' ? 0 : open.filter((n) => !linked.has(n)).length, path: path.map(step), ids: new Set([...path, ...open.filter((n) => slack.get(n)! <= 0)].map((n) => n.t.id)), slack: new Map([...nodes.values()].map((n) => [n.t.id, slack.get(n)!])),
    finish: end > planned ? cal.endDate(end) : last, planned: last, delay: end - planned,
  }
}

// ---------- powiązania ----------
/** Czy „from” już zależy (także pośrednio) od „to”? Wtedy nowe powiązanie zrobiłoby pętlę. */
export function dependsOn(tasks: Task[], from: string, to: string, seen = new Set<string>()): boolean {
  if (from === to) return true
  if (seen.has(from)) return false
  seen.add(from)
  return (tasks.find((t) => t.id === from)?.links ?? []).some((l) => dependsOn(tasks, l.id, to, seen))
}
export const LINK_LABELS: Record<LinkType, string> = { FS: 'po zakończeniu', SS: 'po rozpoczęciu', FF: 'koniec razem z końcem', SF: 'koniec po rozpoczęciu' }
const PL: Record<string, LinkType> = { ZR: 'FS', RR: 'SS', ZZ: 'FF', RZ: 'SF', FS: 'FS', SS: 'SS', FF: 'FF', SF: 'SF' }
/** Kolumna „Poprzedniki” z MS Project lub Excela: „3”, „3ZR+2 dni”, „1.2RR-1; 7”. */
export function parsePredecessors(text: string): { ref: string; t: LinkType; lag: number }[] {
  return text.replace(/([+-]\s*\d+),(\d)/g, '$1.$2').split(/[;,\n]/).map((x) => x.trim()).filter(Boolean).flatMap((x) => {
    const m = /^([\w.]*?\d\.?)\s*(ZR|RR|ZZ|RZ|FS|SS|FF|SF)?\s*(?:([+-])\s*(\d+(?:\.\d+)?)\s*(\S*))?$/i.exec(x)
    if (!m) return []
    const n = m[4] ? Number(m[4]) : 0, unit = (m[5] ?? '').toLowerCase()
    const days = unit.startsWith('tyg') || unit.startsWith('w') ? n * 5 : unit.startsWith('mies') || unit.startsWith('mon') ? n * 20 : unit.startsWith('g') || unit.startsWith('h') ? n / 8 : unit.includes('%') ? 0 : n
    return [{ ref: m[1].replace(/\.$/, ''), t: PL[(m[2] ?? 'FS').toUpperCase()], lag: Math.round(days) * (m[3] === '-' ? -1 : 1) }]
  })
}
