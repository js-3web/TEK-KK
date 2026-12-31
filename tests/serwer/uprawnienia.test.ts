// Testy uprawnień na LOKALNEJ kopii serwera (npx supabase start).
// Nie uruchamiaj ich na prawdziwej bazie: zakładają próbne konta.
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { beforeAll, describe, expect, test } from 'vitest'
import { execFileSync } from 'node:child_process'
import { randomBytes, createHash, randomUUID } from 'node:crypto'

const URL = 'http://127.0.0.1:54321'
const KEY = 'sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH' // stały, jawny klucz lokalnej kopii
const sql = (q: string) => execFileSync('psql', ['postgresql://postgres:postgres@127.0.0.1:54322/postgres', '-Atc', q], { encoding: 'utf8' }).trim()
const run = randomBytes(4).toString('hex')
const pass = randomBytes(12).toString('hex')
const mail = (n: string) => `${n}.${run}@test.local`
const fresh = () => createClient(URL, KEY, { auth: { persistSession: false, autoRefreshToken: false } })

type Who = 'admin' | 'prezes' | 'kb' | 'inz' | 'proj' | 'obcy'
const c = {} as Record<Who, SupabaseClient>
const id = {} as Record<Who, string>
let P = '' // projekt
let P2 = '' // drugi projekt, bez członków

const PERMS = {
  prezes: { rysunki: 1, sprawy: 1, dokumenty: 1, harmonogram: 1, umowy: 1, faktury: 1, ustalenia: 1, ryzyka: 1 },
  kierownik_budowy: { rysunki: 2, sprawy: 2, dokumenty: 1, harmonogram: 1, umowy: 0, faktury: 0, ustalenia: 2, ryzyka: 1 },
  inzynier: { rysunki: 1, sprawy: 2, dokumenty: 1, harmonogram: 1, umowy: 0, faktury: 0, ustalenia: 1, ryzyka: 0 },
  projektant: { rysunki: 2, sprawy: 1, dokumenty: 1, harmonogram: 0, umowy: 0, faktury: 0, ustalenia: 0, ryzyka: 0 },
}
const ins = async (who: Who, table: string, row: object) => {
  const r = await c[who].from(table).insert(row).select().maybeSingle()
  return r
}
const count = async (who: Who, table: string, eq?: [string, string]) => {
  let q = c[who].from(table).select('id')
  if (eq) q = q.eq(eq[0], eq[1])
  const { data } = await q
  return data?.length ?? 0
}
const upload = (who: Who, path: string) => c[who].storage.from('tek-kk').upload(path, new Blob(['tresc testowa'], { type: 'text/plain' }))
const canRead = async (who: Who, path: string) => !(await c[who].storage.from('tek-kk').download(path)).error

beforeAll(async () => {
  sql('delete from auth.users; delete from public.projects; delete from public.invoices; delete from private.setup')
  const code = randomBytes(6).toString('hex')
  sql(`insert into private.setup(code_hash) values ('${createHash('sha256').update(code).digest('hex')}')`)
  const anon = fresh()
  const bad = await anon.functions.invoke('konta', { body: { action: 'pierwszy_admin', code: 'zly', email: mail('x'), password: pass, full_name: 'X' } })
  expect(bad.error).toBeTruthy()
  const ok = await anon.functions.invoke('konta', { body: { action: 'pierwszy_admin', code, email: mail('admin'), password: pass, full_name: 'Admin Testowy' } })
  expect(ok.error).toBeNull()
  const again = await anon.functions.invoke('konta', { body: { action: 'pierwszy_admin', code, email: mail('y'), password: pass, full_name: 'Y' } })
  expect(again.error).toBeTruthy()

  c.admin = fresh()
  id.admin = (await c.admin.auth.signInWithPassword({ email: mail('admin'), password: pass })).data.user!.id
  P = (await ins('admin', 'projects', { code: 'T1', name: 'Hala testowa' })).data.id
  P2 = (await ins('admin', 'projects', { code: 'T2', name: 'Inny projekt' })).data.id
  for (const [who, role] of [['prezes', 'prezes'], ['kb', 'kierownik_budowy'], ['inz', 'inzynier'], ['proj', 'projektant']] as const) {
    const r = await c.admin.functions.invoke('konta', { body: { action: 'utworz', email: mail(who), password: pass, full_name: who } })
    expect(r.error).toBeNull()
    c[who] = fresh()
    id[who] = (await c[who].auth.signInWithPassword({ email: mail(who), password: pass })).data.user!.id
    expect((await ins('admin', 'project_members', { project_id: P, user_id: id[who], role, perms: PERMS[role] })).error).toBeNull()
  }
  // ktoś z internetu, kto sam założył konto z pominięciem aplikacji
  c.obcy = fresh()
  id.obcy = (await c.obcy.auth.signUp({ email: mail('obcy'), password: pass })).data.user!.id
}, 60000)

describe('dostęp z zewnątrz', () => {
  test('bez logowania i obce konto nie widzą niczego', async () => {
    const tables = sql("select string_agg(tablename, ',') from pg_tables where schemaname='public'").split(',')
    expect(tables.length).toBeGreaterThan(25)
    for (const t of tables) {
      expect((await fresh().from(t).select('*')).data ?? [], `anon ${t}`).toEqual([])
      expect((await c.obcy.from(t).select('*')).data ?? [], `obcy ${t}`).toEqual([])
    }
    expect((await ins('obcy', 'projects', { code: 'H', name: 'H' })).error).toBeTruthy()
    expect((await c.obcy.rpc('register_login', { p_event: 'logowanie', p_device: 'x' })).error).toBeTruthy()
  })
  test('funkcje serwerowe są zamknięte dla użytkowników', async () => {
    for (const f of ['srv_check_setup', 'srv_finish_setup', 'srv_use_token']) {
      const args = f === 'srv_check_setup' ? { p_code: 'a' } : f === 'srv_use_token' ? { p_token: 'a', p_mode: 'read' } : {}
      expect((await c.kb.rpc(f, args)).error, f).toBeTruthy()
    }
    expect((await c.kb.functions.invoke('konta', { body: { action: 'utworz', email: mail('z'), password: pass, full_name: 'Z' } })).error).toBeTruthy()
  })
})

describe('projekty i role', () => {
  test('członek widzi tylko swój projekt, admin wszystkie', async () => {
    expect(await count('kb', 'projects')).toBe(1)
    expect(await count('admin', 'projects')).toBe(2)
    expect((await ins('kb', 'project_members', { project_id: P2, user_id: id.kb, role: 'prezes', perms: { umowy: 2 } })).error).toBeTruthy()
  })
  test('nazwisko administratora widzą aktywne konta, obcych sobie ludzi nikt', async () => {
    expect(await count('inz', 'profiles', ['id', id.admin])).toBe(1)
    expect(await count('inz', 'profiles', ['id', id.kb])).toBe(1)
    expect(await count('obcy', 'profiles', ['id', id.kb])).toBe(0)
  })
  test('nikt poza adminem nie podniesie sobie uprawnień', async () => {
    await c.kb.from('project_members').update({ perms: { umowy: 2, faktury: 2 } }).eq('user_id', id.kb)
    await c.kb.from('profiles').update({ is_admin: true, team_access: 2 }).eq('id', id.kb)
    expect(sql(`select perms->>'umowy' from public.project_members where user_id='${id.kb}'`)).toBe('0')
    expect(sql(`select is_admin from public.profiles where id='${id.kb}'`)).toBe('f')
  })
  test('ostatni administrator nie może się sam zdegradować', async () => {
    expect((await c.admin.from('profiles').update({ is_admin: false }).eq('id', id.admin)).error).toBeTruthy()
  })
})

describe('dokumenty', () => {
  test('umowa tylko dla admina i prezesa, specyfikacja dla wszystkich, także pliki', async () => {
    const add = async (title: string, visibility: string[]) => {
      const d = (await ins('admin', 'documents', { project_id: P, title, visibility })).data
      const path = `${P}/dokumenty/${randomUUID()}/plik.txt`
      expect((await upload('admin', path)).error).toBeNull()
      expect((await ins('admin', 'document_versions', { document_id: d.id, project_id: P, file_path: path, file_name: 'plik.txt' })).error).toBeNull()
      expect((await ins('admin', 'file_texts', { file_path: path, project_id: P, content: 'tajna tresc' })).error).toBeNull()
      return { d, path }
    }
    const umowa = await add('Umowa GW', ['prezes'])
    const spec = await add('Specyfikacja', ['prezes', 'kierownik_budowy', 'inzynier', 'projektant'])
    for (const [who, sees] of [['admin', true], ['prezes', true], ['kb', false], ['inz', false], ['proj', false]] as const) {
      expect(await count(who, 'documents', ['id', umowa.d.id]), who).toBe(sees ? 1 : 0)
      expect(await count(who, 'document_versions', ['document_id', umowa.d.id]), who).toBe(sees ? 1 : 0)
      expect(await count(who, 'file_texts', ['file_path', umowa.path]), who).toBe(sees ? 1 : 0)
      expect(((await c[who].rpc('search_texts', { p: P, q: 'tajna' })).data as { file_path: string }[]).map((h) => h.file_path).includes(umowa.path), `szukanie w treści: ${who}`).toBe(sees)
      expect(await canRead(who, umowa.path), who).toBe(sees)
      expect(await canRead(who, spec.path), who).toBe(true)
    }
    expect(await canRead('obcy', spec.path)).toBe(false)
    // notatka do ukrytego dokumentu też jest ukryta
    const n = await ins('admin', 'issues', { project_id: P, kind: 'notatka', title: 'kara umowna', document_id: umowa.d.id })
    expect(n.error).toBeNull()
    expect(await count('kb', 'issues', ['id', n.data.id])).toBe(0)
    expect(await count('prezes', 'issues', ['id', n.data.id])).toBe(1)
    expect(await count('kb', 'activity', ['ref_id', n.data.id])).toBe(0)
  })
})

describe('rysunki', () => {
  test('rewizje: dodaje KB i projektant, inżynier tylko ogląda, nowa staje się obowiązująca', async () => {
    const d = (await ins('proj', 'drawings', { project_id: P, number: 'A-01', title: 'Rzut' })).data
    const path = `${P}/rysunki/${randomUUID()}/a01.pdf`
    expect((await upload('proj', path)).error).toBeNull()
    const r0 = await ins('proj', 'drawing_revisions', { drawing_id: d.id, project_id: P, rev: '0', file_path: path, file_name: 'a.pdf', file_type: 'pdf' })
    expect(r0.error).toBeNull()
    const r1 = await ins('kb', 'drawing_revisions', { drawing_id: d.id, project_id: P, rev: '1', file_path: path + 'x', file_name: 'a.pdf', file_type: 'pdf' })
    expect((await c.inz.from('drawings').select('current_revision_id').eq('id', d.id).single()).data!.current_revision_id).toBe(r1.data.id)
    expect(await canRead('inz', path)).toBe(true)
    expect((await upload('inz', `${P}/rysunki/${randomUUID()}/z.pdf`)).error).toBeTruthy()
    expect((await ins('inz', 'drawing_revisions', { drawing_id: d.id, project_id: P, rev: '2', file_path: 'q', file_name: 'a', file_type: 'pdf' })).error).toBeTruthy()
  })
  test('nie da się wgrać pliku do cudzego projektu ani modułu', async () => {
    expect((await upload('kb', `${P2}/rysunki/${randomUUID()}/z.pdf`)).error).toBeTruthy()
    expect((await upload('kb', `${P}/umowy/${randomUUID()}/z.pdf`)).error).toBeTruthy()
    expect((await upload('kb', `global/umowy/${randomUUID()}/z.pdf`)).error).toBeTruthy()
  })
})

describe('sprawy', () => {
  test('numeracja, autor z serwera i sprawa prywatna', async () => {
    const a = await ins('kb', 'issues', { project_id: P, title: 'Uwaga', created_by: id.admin })
    expect(a.data.created_by).toBe(id.kb)
    expect(a.data.num).toBeGreaterThan(0)
    const pr = await ins('kb', 'issues', { project_id: P, kind: 'zakres', title: 'Moje', is_private: true })
    expect(await count('inz', 'issues', ['id', pr.data.id])).toBe(0)
    expect(await count('kb', 'issues', ['id', pr.data.id])).toBe(1)
  })
  test('projektant zmienia tylko status swojej sprawy i może odpowiedzieć', async () => {
    const mine = (await ins('kb', 'issues', { project_id: P, title: 'Do projektanta', assignee_id: id.proj })).data
    const other = (await ins('kb', 'issues', { project_id: P, title: 'Nie jego' })).data
    expect((await ins('proj', 'issues', { project_id: P, title: 'x' })).error).toBeTruthy()
    expect((await c.proj.from('issues').update({ status: 'do_sprawdzenia' }).eq('id', mine.id)).error).toBeNull()
    expect((await c.proj.from('issues').update({ title: 'podmiana' }).eq('id', mine.id)).error).toBeTruthy()
    await c.proj.from('issues').update({ status: 'zamknieta' }).eq('id', other.id)
    expect(sql(`select status from public.issues where id='${other.id}'`)).toBe('nowa')
    expect((await ins('proj', 'issue_comments', { project_id: P, issue_id: mine.id, body: 'ok' })).error).toBeNull()
    expect((await ins('proj', 'issue_comments', { project_id: P, issue_id: other.id, body: 'ok' })).error).toBeTruthy()
    expect(sql(`select body from public.issue_comments where issue_id='${mine.id}' and kind='zmiana'`)).toBe('Status: nowa → do sprawdzenia')
  })
  test('ryzyko widzą tylko role z dostępem do ryzyk', async () => {
    const r = await ins('admin', 'issues', { project_id: P, kind: 'ryzyko', title: 'Grunt', probability: 4, impact: 4 })
    expect(await count('kb', 'issues', ['id', r.data.id])).toBe(1)
    expect(await count('inz', 'issues', ['id', r.data.id])).toBe(0)
  })
  test('zdjęcie do sprawy widzi ten, kto widzi sprawę', async () => {
    const i = (await ins('kb', 'issues', { project_id: P, title: 'Foto', is_private: true })).data
    const path = `${P}/sprawy/${randomUUID()}/f.jpg`
    expect((await upload('kb', path)).error).toBeNull()
    expect((await ins('kb', 'attachments', { project_id: P, parent_type: 'sprawa', parent_id: i.id, file_path: path, file_name: 'f.jpg' })).error).toBeNull()
    expect(await canRead('kb', path)).toBe(true)
    expect(await canRead('inz', path)).toBe(false)
  })
})

describe('zaawansowanie i kamienie milowe', () => {
  test('kamienie i dane projektu widzi każdy z projektu, a zmienia tylko administrator', async () => {
    const day = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10)
    const m = await ins('admin', 'milestones', { project_id: P, name: 'Stan surowy', due_date: day(5), description: 'warunek transzy' })
    expect(m.error).toBeNull(); expect(m.data.created_by).toBe(id.admin)
    for (const who of ['prezes', 'kb', 'inz', 'proj'] as const) {
      expect(await count(who, 'milestones'), who).toBe(1)
      expect((await ins(who, 'milestones', { project_id: P, name: 'obcy wpis', due_date: day(1) })).error, who).toBeTruthy()
      await c[who].from('milestones').update({ name: 'podmiana' }).eq('id', m.data.id); await c[who].from('milestones').delete().eq('id', m.data.id)
      await c[who].from('projects').update({ details: { plots: 'podmiana' } }).eq('id', P)
    }
    expect((await c.admin.from('milestones').select('name').eq('id', m.data.id).single()).data?.name).toBe('Stan surowy')
    expect((await c.admin.from('projects').update({ details: { plots: '1/2' } }).eq('id', P).select('details').single()).data?.details).toEqual({ plots: '1/2' })
    expect((await c.kb.from('projects').select('details').eq('id', P).single()).data?.details).toEqual({ plots: '1/2' })
    const keys = async (who: Who) => ((await c[who].rpc('project_alerts', { p: P })).data ?? []).filter((a: { key: string }) => a.key.startsWith('kamien:'))
    expect(await keys('kb')).toMatchObject([{ severity: 3, ref_table: 'milestones' }]); expect(await keys('proj')).toEqual([])
    await c.admin.from('milestones').update({ done_on: day(0) }).eq('id', m.data.id); expect(await keys('kb')).toEqual([])
  })
  test('wagę i wykonanie zapisuje tylko osoba z edycją harmonogramu, a baza pilnuje wartości', async () => {
    const t = await ins('admin', 'schedule_tasks', { project_id: P, name: 'Konstrukcja', start_date: '2027-02-01', finish_date: '2027-02-26' })
    expect(t.data).toMatchObject({ weight: null, links: [], progress_on: null })
    await c.kb.from('schedule_tasks').update({ progress: 90, weight: 1 }).eq('id', t.data.id)
    expect((await c.kb.from('schedule_tasks').select('progress,weight').eq('id', t.data.id).single()).data).toEqual({ progress: 0, weight: null })
    expect((await c.admin.from('schedule_tasks').update({ weight: -1 }).eq('id', t.data.id)).error).toBeTruthy()
    expect((await c.admin.from('schedule_tasks').update({ weight: 40, progress: 25 }).eq('id', t.data.id).select().single()).data).toMatchObject({ weight: 40, progress: 25 })
  })
})

describe('pieniądze', () => {
  test('umowy, faktury i budżet niewidoczne dla KB, inżyniera i projektanta', async () => {
    const k = (await ins('admin', 'contracts', { project_id: P, number: 'U/1', subject: 'Żelbet', value_net: 1000, status: 'podpisana' })).data
    const s = (await ins('admin', 'scope_items', { project_id: P, name: 'Żelbet', contract_id: k.id })).data
    await ins('admin', 'scope_costs', { id: s.id, project_id: P, budget_net: 900 })
    await ins('admin', 'invoices', { project_id: P, direction: 'koszt', number: 'F/1', net: 1500, gross: 1845, contract_id: k.id })
    await ins('admin', 'invoices', { direction: 'koszt', number: 'F/2', net: 1, gross: 1 })
    expect(await count('kb', 'scope_items')).toBe(1)
    for (const who of ['kb', 'inz', 'proj'] as const) for (const t of ['contracts', 'scope_costs', 'invoices', 'payment_plan', 'companies', 'activity']) {
      const { data } = await c[who].from(t).select('*')
      const leak = t === 'activity' ? data!.filter((a) => ['umowy', 'faktury'].includes(a.module)) : data!
      expect(leak, `${who} ${t}`).toEqual([])
    }
    expect(await count('prezes', 'invoices')).toBe(1) // nieprzypisanej nie widzi
    const alerts = async (w: Who) => ((await c[w].rpc('project_alerts', { p: P })).data as { key: string }[]).map((a) => a.key.split(':')[0])
    expect(await alerts('admin')).toEqual(expect.arrayContaining(['ponad_umowe', 'budzet']))
    expect(await alerts('kb')).not.toEqual(expect.arrayContaining(['ponad_umowe']))
    expect(await alerts('kb')).not.toEqual(expect.arrayContaining(['bez_umowy']))
  })
})

describe('zespół', () => {
  test('pracownik widzi i składa tylko swoje wnioski, nie zatwierdzi ich sam', async () => {
    const e1 = (await ins('admin', 'employees', { full_name: 'KB', user_id: id.kb })).data
    const e2 = (await ins('admin', 'employees', { full_name: 'Inny' })).data
    await ins('admin', 'advances', { employee_id: e2.id, amount: 500 })
    const adv = (await ins('admin', 'advances', { employee_id: e1.id, amount: 300 })).data
    expect(await count('kb', 'employees')).toBe(1)
    expect(await count('kb', 'advances')).toBe(1)
    const l = await ins('kb', 'leaves', { employee_id: e1.id, date_from: '2027-01-18', date_to: '2027-01-22', days: 5, status: 'zatwierdzony' })
    expect(l.data.status).toBe('wniosek')
    await c.kb.from('leaves').update({ status: 'zatwierdzony' }).eq('id', l.data.id)
    expect(sql(`select status from public.leaves where id='${l.data.id}'`)).toBe('wniosek')
    expect((await ins('kb', 'leaves', { employee_id: e2.id, date_from: '2027-01-18', date_to: '2027-01-22', days: 5 })).error).toBeTruthy()
    expect((await ins('kb', 'advance_items', { advance_id: adv.id, description: 'Paliwo', amount: 100 })).error).toBeNull()
    expect((await c.admin.from('leaves').update({ status: 'zatwierdzony' }).eq('id', l.data.id)).error).toBeNull()
    expect(sql(`select approved_by from public.leaves where id='${l.data.id}'`)).toBe(id.admin)
    await c.kb.from('leaves').delete().eq('id', l.data.id)
    expect(sql(`select count(*) from public.leaves where id='${l.data.id}'`)).toBe('1')
  })
})

describe('logowania, blokada konta, Claude', () => {
  test('historię logowań widzi tylko admin', async () => {
    expect((await c.kb.rpc('register_login', { p_event: 'logowanie', p_device: 'Telefon' })).error).toBeNull()
    expect(await count('admin', 'login_log')).toBeGreaterThan(0)
    expect(await count('admin', 'presence')).toBeGreaterThan(0)
    expect(await count('kb', 'login_log')).toBe(0)
    expect(await count('kb', 'presence')).toBe(0)
  })
  test('zablokowane konto od razu traci dostęp', async () => {
    expect((await c.admin.functions.invoke('konta', { body: { action: 'aktywnosc', user_id: id.inz, active: false } })).error).toBeNull()
    expect(await count('inz', 'projects')).toBe(0)
    expect(await count('inz', 'issues')).toBe(0)
    expect((await fresh().auth.signInWithPassword({ email: mail('inz'), password: pass })).error).toBeTruthy()
  })
  test('pliki dla Claude widzi tylko admin, a po podpięciu do umowy także ten, kto widzi umowy', async () => {
    const path = `${P}/ai/${randomUUID()}/umowa.pdf`, job = (await ins('admin', 'ai_jobs', { project_id: P, kind: 'umowy_pliki', title: 'Umowy z plików' })).data
    expect((await upload('kb', `${P}/ai/${randomUUID()}/x.pdf`)).error).toBeTruthy()
    expect((await upload('admin', path)).error).toBeNull()
    expect((await ins('admin', 'attachments', { project_id: P, parent_type: 'zadanie_ai', parent_id: job.id, file_path: path, file_name: 'umowa.pdf' })).error).toBeNull()
    expect((await ins('prezes', 'attachments', { project_id: P, parent_type: 'zadanie_ai', parent_id: job.id, file_path: path, file_name: 'cudze.pdf' })).error).toBeTruthy()
    expect(await canRead('admin', path)).toBe(true); expect(await canRead('prezes', path)).toBe(false); expect(await canRead('kb', path)).toBe(false)
    // tak zapisuje Claude (docs/CLAUDE_KOLEJKA.md)
    const firm = sql(`insert into companies(name, nip, source, confirmed, created_by) values ('Firma z pliku', '5250000000', 'ai', false, '${id.admin}') returning id`).split('\n')[0]
    const k = sql(`insert into contracts(project_id, company_id, number, subject, value_net, status, source, confirmed, created_by) values ('${P}', '${firm}', 'U/AI', 'Dach', 100, 'podpisana', 'ai', false, '${id.admin}') returning id`).split('\n')[0]
    sql(`insert into attachments(project_id, parent_type, parent_id, file_path, file_name, mime, size, created_by) select project_id, 'umowa', '${k}', file_path, file_name, mime, size, created_by from attachments where parent_type = 'zadanie_ai' and parent_id = '${job.id}'`)
    expect(await canRead('prezes', path)).toBe(true); expect(await canRead('kb', path)).toBe(false)
    // niezatwierdzona umowa: jeden alert „do sprawdzenia”, bez alertów o pieniądzach
    await ins('admin', 'invoices', { project_id: P, direction: 'koszt', number: 'F/AI', net: 500, gross: 615, contract_id: k })
    const keys = async () => ((await c.admin.rpc('project_alerts', { p: P })).data as { key: string }[]).map((a) => a.key)
    expect(await keys()).toContain('ai_umowy'); expect((await keys()).filter((x) => x.includes(k))).toEqual([])
    expect((await c.admin.from('contracts').update({ confirmed: true }).eq('id', k)).error).toBeNull()
    expect(await keys()).not.toContain('ai_umowy'); expect((await keys()).some((x) => x.startsWith('ponad_umowe') && x.includes(k))).toBe(true)
  })
  test('import firm zapisuje się w całości albo wcale i tylko z prawem edycji umów', async () => {
    const nip = null, more = { address: null, note: null }
    const old = sql(`insert into companies(name, nip, source, confirmed, created_by) values ('Stara', '5555555555', 'ai', false, '${id.admin}') returning id`).split('\n')[0]
    const save = (who: Who, rows: object[]) => c[who].from('companies').upsert(rows, { onConflict: 'id', defaultToNull: false }) // jak saveAllNow w src/lib/store.ts
    const a = randomUUID(), b = randomUUID(), names = () => sql(`select string_agg(name, ',' order by name) from companies where id in ('${old}','${a}','${b}')`)
    expect((await save('admin', [{ id: a, name: 'Nowa A', nip, ...more }, { id: old, name: 'Zmieniona', nip, ...more }, { id: b, name: null, nip, ...more }])).error).toBeTruthy()
    expect(names()).toBe('Stara')
    for (const who of ['prezes', 'kb', 'obcy'] as const) expect((await save(who, [{ id: a, name: 'Nowa A', nip, ...more }])).error, who).toBeTruthy()
    expect((await save('prezes', [{ id: old, name: 'Zmieniona', nip, ...more }])).error).toBeTruthy(); expect(names()).toBe('Stara')
    const good = [{ id: a, name: 'Nowa A', nip: '2222222222', ...more }, { id: old, name: 'Zmieniona', nip: '5555555555', ...more }]
    expect((await save('admin', good)).error).toBeNull(); expect((await save('admin', good)).error).toBeNull() // powtórka niczego nie dubluje
    expect(names()).toBe('Nowa A,Zmieniona')
    // nowa firma jest zatwierdzona, a wpis od Claude dalej czeka na sprawdzenie
    expect(sql(`select string_agg(source || confirmed || (created_by = '${id.admin}'), ',' order by name) from companies where id in ('${old}','${a}')`)).toBe('reczne' + 'truetrue,ai' + 'falsetrue')
  })
  test('przepustka do pliku działa raz i nie zastąpi innego trybu', async () => {
    const path = `${P}/dokumenty/${randomUUID()}/ai.txt`
    const w = sql(`select private.ai_grant('${path}','write')`)
    const put = (t: string) => fetch(`${URL}/functions/v1/ai-plik?przepustka=${t}`, { method: 'PUT', body: 'od Claude', headers: { 'Content-Type': 'text/plain' } })
    expect((await put(w)).status).toBe(200)
    expect((await put(w)).status).toBe(403)
    const r = sql(`select private.ai_grant('${path}')`)
    const get = () => fetch(`${URL}/functions/v1/ai-plik?przepustka=${r}`)
    expect(await (await get()).text()).toBe('od Claude')
    expect((await get()).status).toBe(403)
    expect((await c.kb.schema('private' as never).rpc('ai_grant' as never, { p_path: path } as never)).error).toBeTruthy()
  })
})
