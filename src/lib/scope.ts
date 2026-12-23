import { addDays, diffDays, today } from './dates'
import type { Contract, Project, ProjectSettings, ScopeItem, Task } from './types'

export const DEFAULT_SETTINGS: ProjectSettings = { prep_days: 7, tender_days: 21, delivery_days: 14, remind_days: 14 }
export interface ScopeDates { start: string; contractBy: string; rfqBy: string; prepBy: string }

/**
 * Terminy liczone wstecz od startu robót:
 * start − dostawa/mobilizacja = umowa najpóźniej,
 * umowa − zbieranie ofert i negocjacje = zapytanie najpóźniej,
 * zapytanie − liczenie zakresu = początek liczenia.
 */
export function scopeDates(s: ScopeItem, task: Task | undefined, cfg: ProjectSettings): ScopeDates | null {
  const start = s.start_override ?? task?.start_date
  if (!start) return null
  const contractBy = addDays(start, -(s.delivery_days ?? cfg.delivery_days))
  const rfqBy = addDays(contractBy, -(s.tender_days ?? cfg.tender_days))
  return { start, contractBy, rfqBy, prepBy: addDays(rfqBy, -(s.prep_days ?? cfg.prep_days)) }
}
export interface NextStep { label: string; deadline: string; daysLeft: number; severity: number }
export function nextStep(s: ScopeItem, d: ScopeDates | null, cfg: ProjectSettings): NextStep | null {
  if (!d || s.status === 'umowa' || s.status === 'wlasne') return null
  const [label, deadline] = s.status === 'do_policzenia' ? ['Policz zakres', d.prepBy] : s.status === 'policzone' ? ['Wyślij zapytanie', d.rfqBy] : ['Podpisz umowę', d.contractBy]
  const daysLeft = diffDays(deadline, today())
  return { label, deadline, daysLeft, severity: daysLeft < -7 ? 4 : daysLeft <= 0 ? 3 : daysLeft <= cfg.remind_days ? 2 : 1 }
}
export const cfgOf = (p: Project | undefined): ProjectSettings => ({ ...DEFAULT_SETTINGS, ...(p?.settings ?? {}) })
/** Umowa wpisana przez Claude liczy się dopiero po zatwierdzeniu przez człowieka. */
export const isSigned = (c: Contract | undefined) => !!c && c.confirmed !== false && (c.status === 'podpisana' || c.status === 'zakonczona')

// ---------- dopasowanie tabeli do harmonogramu po nazwie ----------
const STOP = new Set(['oraz', 'wraz', 'robo', 'prac', 'wyko', 'mont', 'dost', 'hali', 'hala', 'dla', 'nad', 'pod', 'the'])
// początek słowa wystarcza, bo polskie końcówki się zmieniają: dach, dachu, dachowe
const stems = (s: string) => {
  const w = s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l').match(/[a-z0-9]{3,}/g) ?? []
  return new Set(w.map((x) => x.slice(0, 4)).filter((x) => !STOP.has(x)))
}
export function similarity(a: string, b: string): number {
  const x = stems(a), y = stems(b)
  if (!x.size || !y.size) return 0
  let hit = 0
  for (const w of x) if (y.has(w)) hit++
  return hit / Math.min(x.size, y.size) * (0.6 + 0.4 * (hit / Math.max(x.size, y.size)))
}
export function suggestTask(s: Pick<ScopeItem, 'name' | 'branch'>, tasks: Task[]): { task: Task; score: number } | null {
  let best: { task: Task; score: number } | null = null
  for (const t of tasks) {
    if (t.is_summary) continue
    const score = similarity(s.name, t.name) + (s.branch ? 0.15 * similarity(s.branch, t.name) : 0)
    if (score > (best?.score ?? 0)) best = { task: t, score }
  }
  return best && best.score >= 0.45 ? best : null
}
