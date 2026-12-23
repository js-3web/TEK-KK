import { createContext, useContext, useEffect, useState } from 'react'
import { supabase } from './supabase'
import { getRows, useRow, useRows, useTick } from './store'
import type { AlertRow, ModuleKey, Profile, Project } from './types'

export const MeContext = createContext<Profile | null>(null)
export const useMe = () => useContext(MeContext)!

/** Poziom dostępu do modułu: 0 brak, 1 podgląd, 2 edycja. Serwer sprawdza to samo niezależnie. */
export function useLevel(projectId: string | undefined): (m: ModuleKey) => number {
  const me = useMe()
  const [member] = useRows('project_members', (r) => r.project_id === projectId && r.user_id === me.id, [projectId, me.id])
  return (m) => (me.is_admin ? 2 : member?.perms[m] ?? 0)
}
export function useAnyLevel(m: ModuleKey): number {
  const me = useMe()
  const mine = useRows('project_members', (r) => r.user_id === me.id, [me.id])
  return me.is_admin ? 2 : Math.max(0, ...mine.map((x) => x.perms[m] ?? 0))
}
export const useTeamLevel = () => { const me = useMe(); return me.is_admin ? 2 : me.team_access }

const alertCache = new Map<string, AlertRow[]>()
/** Alerty liczy serwer. Odświeżają się po każdej zmianie danych. */
export function useAlerts(projectId: string | undefined): AlertRow[] {
  const tick = useTick(['schedule_tasks', 'milestones', 'scope_items', 'scope_costs', 'contracts', 'payment_plan', 'invoices', 'issues', 'alert_states', 'projects', 'profiles'], 900)
  const [rows, setRows] = useState<AlertRow[]>(() => alertCache.get(projectId ?? '') ?? [])
  useEffect(() => {
    if (!projectId) return
    let live = true
    void supabase.rpc('project_alerts', { p: projectId }).then(({ data }) => { if (data && live) { alertCache.set(projectId, data as AlertRow[]); setRows(data as AlertRow[]) } })
    return () => { live = false }
  }, [projectId, tick])
  return rows
}
export const isOpenAlert = (a: AlertRow) => a.status === 'nowy' || a.status === 'w_toku'

export const useProject = (id: string | undefined): Project | undefined => useRow('projects', id)
export const personName = (id: string | null | undefined) => (id ? getRows('profiles').find((p) => p.id === id)?.full_name ?? 'Osoba spoza projektu' : '–')
/** Osoby, którym można przypisać sprawę w tym projekcie. */
export function usePeople(projectId: string | undefined): Profile[] {
  const members = useRows('project_members', (m) => m.project_id === projectId, [projectId])
  const people = useRows('profiles')
  const ids = new Set(members.map((m) => m.user_id))
  return people.filter((p) => p.active && (p.is_admin || ids.has(p.id))).sort((a, b) => a.full_name.localeCompare(b.full_name, 'pl'))
}
export function deviceName(): string {
  const u = navigator.userAgent
  const os = /iPad|Macintosh.*Mobile/.test(u) || (/Macintosh/.test(u) && navigator.maxTouchPoints > 1) ? 'iPad' : /iPhone/.test(u) ? 'iPhone' : /Android/.test(u) ? (/Mobile/.test(u) ? 'Telefon Android' : 'Tablet Android') : /Windows/.test(u) ? 'Komputer Windows' : /Mac/.test(u) ? 'Mac' : 'Inne urządzenie'
  const br = /Edg\//.test(u) ? 'Edge' : /OPR\//.test(u) ? 'Opera' : /Firefox\//.test(u) ? 'Firefox' : /Chrome\//.test(u) ? 'Chrome' : /Safari\//.test(u) ? 'Safari' : ''
  return br ? `${os}, ${br}` : os
}
