// Testy komunikatora na LOKALNEJ kopii serwera (npx supabase start).
// Nie uruchamiaj ich na prawdziwej bazie: zakładają próbne konta i czyszczą dane.
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { beforeAll, describe, expect, test } from 'vitest'
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'

const URL = 'http://127.0.0.1:54321'
const KEY = 'sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH' // stały, jawny klucz lokalnej kopii
const sql = (q: string) => execFileSync('psql', ['postgresql://postgres:postgres@127.0.0.1:54322/postgres', '-Atqc', q], { encoding: 'utf8' }).trim()
const pass = randomBytes(12).toString('hex')
const run = randomBytes(4).toString('hex')
const mail = (n: string) => `${n}.${run}@test.local`
const fresh = () => createClient(URL, KEY, { auth: { persistSession: false, autoRefreshToken: false } })

type Who = 'admin' | 'kb' | 'inz' | 'proj' | 'widz' | 'obcy'
const c = {} as Record<Who, SupabaseClient>
const id = {} as Record<Who, string>
let P = '', P2 = '', general = '', group = ''

const say = (who: Who, room: string, row: object = {}) => c[who].from('chat_messages').insert({ room_id: room, project_id: P, body: 'test', ...row }).select().maybeSingle()
const sees = async (who: Who, table: string, col: string, val: string) => ((await c[who].from(table).select('id').eq(col, val)).data ?? []).length
const save = (who: Who, a: { room?: string; name?: string | null; users: string[]; project?: string }) => c[who].rpc('chat_save_room', { p_room: a.room ?? null, p_project: a.project ?? P, p_name: a.name ?? null, p_users: a.users })
const upload = (who: Who, path: string) => c[who].storage.from('tek-kk').upload(path, new Blob(['zdjecie'], { type: 'image/jpeg' }))
const canRead = async (who: Who, path: string) => !(await c[who].storage.from('tek-kk').download(path)).error
const take = () => JSON.parse(sql('select public.srv_push_take()')) as { title: string; body: string; path: string; subs: { endpoint: string }[] }[]

beforeAll(async () => {
  sql(`delete from auth.users; delete from public.projects; delete from private.setup; delete from private.push_queue; update private.config set value = 'http://127.0.0.1:9' where key = 'adres_serwera'`)
  const code = randomBytes(6).toString('hex')
  sql(`insert into private.setup(code_hash) values ('${createHash('sha256').update(code).digest('hex')}')`)
  expect((await fresh().functions.invoke('konta', { body: { action: 'pierwszy_admin', code, email: mail('admin'), password: pass, full_name: 'Adam Admin' } })).error).toBeNull()
  c.admin = fresh()
  id.admin = (await c.admin.auth.signInWithPassword({ email: mail('admin'), password: pass })).data.user!.id
  P = (await c.admin.from('projects').insert({ code: 'T1', name: 'Hala testowa' }).select().single()).data.id
  P2 = (await c.admin.from('projects').insert({ code: 'T2', name: 'Inny projekt' }).select().single()).data.id
  for (const [who, role, project, rozmowy] of [['kb', 'kierownik_budowy', 0, 2], ['inz', 'inzynier', 0, 2], ['proj', 'projektant', 0, 0], ['widz', 'prezes', 0, 1], ['obcy', 'inzynier', 1, 2]] as const) {
    expect((await c.admin.functions.invoke('konta', { body: { action: 'utworz', email: mail(who), password: pass, full_name: who } })).error).toBeNull()
    c[who] = fresh()
    id[who] = (await c[who].auth.signInWithPassword({ email: mail(who), password: pass })).data.user!.id
    expect((await c.admin.from('project_members').insert({ project_id: project ? P2 : P, user_id: id[who], role, perms: { sprawy: 1, rozmowy } })).error).toBeNull()
  }
  general = sql(`select id from public.chat_rooms where project_id = '${P}' and is_general`)
}, 60000)

describe('kto widzi rozmowy', () => {
  test('nowy projekt ma rozmowę ogólną: czytają ją osoby z dostępem, reszta nie', async () => {
    expect(general).not.toBe('')
    const m = await say('kb', general, { body: ' Betonowanie o 7:00 ', created_by: id.admin, is_ai: true, kind: 'zmiana' })
    expect(m.error).toBeNull()
    expect(m.data).toMatchObject({ body: 'Betonowanie o 7:00', created_by: id.kb, is_ai: false, kind: 'wiadomosc' }) // autora nie da się podrobić
    for (const [who, n] of [['admin', 1], ['inz', 1], ['widz', 1], ['proj', 0], ['obcy', 0]] as const) {
      expect(await sees(who, 'chat_rooms', 'id', general), who).toBe(n)
      expect(await sees(who, 'chat_messages', 'room_id', general), who).toBe(n)
    }
    expect((await fresh().from('chat_messages').select('*')).data ?? []).toEqual([])
    for (const who of ['widz', 'proj', 'obcy'] as const) expect((await say(who, general)).error, who).toBeTruthy()
  })
  test('rozmowa w wybranym gronie: widzą ją uczestnicy i administrator, pisze tylko uczestnik', async () => {
    const r = await save('kb', { name: 'Żelbet', users: [id.inz] })
    expect(r.error).toBeNull()
    group = r.data
    expect((await say('inz', group, { body: 'tajne' })).error).toBeNull()
    for (const [who, n] of [['kb', 1], ['inz', 1], ['admin', 1], ['widz', 0], ['proj', 0], ['obcy', 0]] as const) expect(await sees(who, 'chat_messages', 'room_id', group), who).toBe(n)
    expect((await say('admin', group)).error).toBeTruthy()
    expect((await say('widz', group)).error).toBeTruthy()
    // administrator dołącza jawnie: w rozmowie zostaje wpis
    expect((await save('admin', { room: group, name: 'Żelbet', users: [id.kb, id.inz, id.admin] })).error).toBeNull()
    expect(sql(`select body from public.chat_messages where room_id = '${group}' and kind = 'zmiana'`)).toBe('Dołączyli do rozmowy: Adam Admin')
    expect((await say('admin', group)).error).toBeNull()
  })
  test('grona nie zmieni osoba postronna, nie da się dodać kogoś bez dostępu ani obejść funkcji', async () => {
    expect((await save('inz', { room: group, users: [id.inz, id.widz] })).error).toBeTruthy()
    expect((await save('kb', { users: [id.proj] })).error).toBeTruthy()
    expect((await save('kb', { users: [id.obcy] })).error).toBeTruthy()
    expect((await save('widz', { users: [id.kb] })).error).toBeTruthy()
    expect((await save('kb', { project: P2, users: [id.obcy] })).error).toBeTruthy()
    expect((await save('kb', { users: [] })).error).toBeTruthy()
    expect((await save('kb', { room: general, name: 'x', users: [id.kb, id.inz] })).error).toBeTruthy()
    expect((await c.widz.from('chat_room_members').insert({ room_id: group, user_id: id.widz })).error).toBeTruthy()
    expect((await c.kb.from('chat_rooms').insert({ project_id: P, name: 'x' })).error).toBeTruthy()
    await c.kb.from('chat_rooms').delete().eq('id', group)
    expect(await sees('kb', 'chat_rooms', 'id', group)).toBe(1)
  })
  test('ta sama para nie zakłada drugiej rozmowy, a usunięty uczestnik traci wgląd', async () => {
    const a = await save('kb', { users: [id.inz] }), b = await save('inz', { users: [id.kb] })
    expect(b.data).toBe(a.data)
    const t = (await save('kb', { name: 'Trójka', users: [id.inz, id.widz] })).data
    expect(await sees('widz', 'chat_rooms', 'id', t)).toBe(1)
    expect((await save('kb', { room: t, name: 'Trójka', users: [id.kb, id.inz] })).error).toBeNull()
    expect(await sees('widz', 'chat_rooms', 'id', t)).toBe(0)
  })
})

describe('wiadomości', () => {
  test('odnośniki tylko znanego rodzaju, puste i zbyt duże odrzucone', async () => {
    const issue = (await c.admin.from('issues').insert({ project_id: P, title: 'Rysa' }).select().single()).data.id
    expect((await say('kb', general, { body: '', links: [{ t: 'issues', id: issue }] })).error).toBeNull()
    expect((await say('kb', general, { links: [{ t: 'profiles', id: issue }] })).error).toBeTruthy()
    expect((await say('kb', general, { links: [{ t: 'issues', id: 'x' }] })).error).toBeTruthy()
    expect((await say('kb', general, { links: 'x' })).error).toBeTruthy()
    expect((await say('kb', general, { body: '  \n ' })).error).toBeTruthy()
    expect((await say('kb', general, { body: 'x'.repeat(4001) })).error).toBeTruthy()
  })
  test('odpowiedź nie sięga do innej rozmowy', async () => {
    const secret = (await say('kb', group, { body: 'z grupy' })).data.id
    expect((await say('inz', general, { reply_to: secret })).data.reply_to).toBeNull()
    expect((await say('inz', group, { reply_to: secret })).data.reply_to).toBe(secret)
  })
  test('autor może tylko usunąć treść, cudzej nie ruszy', async () => {
    const m = (await say('kb', general, { body: 'pomyłka' })).data
    await c.inz.from('chat_messages').update({ deleted_at: new Date().toISOString() }).eq('id', m.id)
    expect(sql(`select body from public.chat_messages where id = '${m.id}'`)).toBe('pomyłka')
    expect((await c.kb.from('chat_messages').update({ body: 'inna treść', created_by: id.inz }).eq('id', m.id)).error).toBeNull()
    expect(sql(`select body || '|' || (deleted_at is not null) || '|' || (created_by = '${id.kb}') from public.chat_messages where id = '${m.id}'`)).toBe('|true|true')
  })
  test('zdjęcie widzą tylko osoby z rozmowy, cudzej ścieżki nie da się podpiąć', async () => {
    const path = `${P}/rozmowy/${group}/${randomUUID()}/f.jpg`
    expect((await upload('kb', path)).error).toBeNull()
    expect((await say('kb', group, { body: '', files: [{ file_path: path, file_name: 'f.jpg', mime: 'image/jpeg', size: 7 }] })).error).toBeNull()
    for (const [who, ok] of [['inz', true], ['admin', true], ['widz', false], ['proj', false], ['obcy', false]] as const) expect(await canRead(who, path), who).toBe(ok)
    expect((await upload('widz', `${P}/rozmowy/${group}/${randomUUID()}/f.jpg`)).error).toBeTruthy()
    expect((await upload('kb', `${P2}/rozmowy/${group}/${randomUUID()}/f.jpg`)).error).toBeTruthy()
    expect((await say('kb', general, { files: [{ file_path: path, file_name: 'f.jpg' }] })).error).toBeTruthy()
    expect((await c.kb.from('file_texts').insert({ file_path: path, project_id: P, content: 'tekst' })).error).toBeNull()
    expect(await sees('inz', 'file_texts', 'file_path', path)).toBe(1)
    expect(await sees('widz', 'file_texts', 'file_path', path)).toBe(0)
    await c.inz.storage.from('tek-kk').remove([path])
    expect(await canRead('kb', path)).toBe(true)
    await c.kb.storage.from('tek-kk').remove([path])
    expect(await canRead('kb', path)).toBe(false)
  })
  test('usunięta wiadomość i usunięta rozmowa znikają z wyszukiwarki, a plik przeniesiony do sprawy zostaje', async () => {
    const add = async (room: string, text: string) => {
      const path = `${P}/rozmowy/${room}/${randomUUID()}/plik.txt`
      expect((await upload('kb', path)).error).toBeNull()
      expect((await c.kb.from('file_texts').insert({ project_id: P, file_path: path, content: text })).error).toBeNull()
      return { path, msg: (await say('kb', room, { files: [{ file_path: path, file_name: 'plik.txt' }] })).data!.id as string }
    }
    const found = async (q: string) => ((await c.inz.rpc('search_texts', { p: P, q })).data as unknown[]).length
    const drop = async (path: string) => { await c.kb.storage.from('tek-kk').remove([path]); return sql(`select count(*) from storage.objects where name = '${path}'`) }
    const a = await add(general, 'zaprawa murarska'), b = await add(general, 'kotwa chemiczna')
    const issue = (await c.admin.from('issues').insert({ project_id: P, title: 'Kotwy' }).select().single()).data.id
    expect((await c.admin.from('attachments').insert({ project_id: P, parent_type: 'sprawa', parent_id: issue, file_path: b.path, file_name: 'plik.txt' })).error).toBeNull()
    expect([await found('zaprawa'), await found('kotwa')]).toEqual([1, 1])
    for (const m of [a.msg, b.msg]) expect((await c.kb.from('chat_messages').update({ deleted_at: new Date().toISOString() }).eq('id', m).select()).data).toHaveLength(1)
    expect([await found('zaprawa'), await found('kotwa')]).toEqual([0, 1])
    expect([await drop(a.path), await drop(b.path)]).toEqual(['0', '1'])
    const room = (await save('kb', { name: 'Na chwilę', users: [id.inz] })).data as string
    await add(room, 'papa termozgrzewalna')
    expect(await found('termozgrzewalna')).toBe(1)
    expect((await c.admin.from('chat_rooms').delete().eq('id', room).select()).data).toHaveLength(1)
    expect(sql(`select count(*) from public.file_texts where content like 'papa%'`)).toBe('0')
  })
  test('odczytanie zapisuje się tylko na własne konto i nie cofa się', async () => {
    const now = new Date().toISOString()
    expect((await c.inz.rpc('chat_set_read', { p_room: general, p_at: now })).error).toBeNull()
    expect((await c.inz.rpc('chat_set_read', { p_room: general, p_at: '2020-01-01' })).error).toBeNull()
    expect(sql(`select last_read_at = '${now}' from public.chat_reads where room_id = '${general}' and user_id = '${id.inz}'`)).toBe('t')
    expect((await c.widz.rpc('chat_set_read', { p_room: group, p_at: now })).error).toBeTruthy()
    expect((await c.inz.from('chat_reads').update({ last_read_at: now }).eq('user_id', id.kb)).error).toBeTruthy()
  })
})

describe('powiadomienia', () => {
  const sub = (who: Who, n = who as string) => c[who].rpc('push_save', { p_endpoint: `https://fcm.googleapis.com/fcm/send/${n}`, p_p256dh: 'k', p_auth: 'a', p_device: 'Test' })
  const to = (t: ReturnType<typeof take>) => t.flatMap((x) => x.subs.map((s) => s.endpoint.split('/').pop())).sort()
  test('zapis urządzenia: tylko znane usługi i tylko własne wpisy', async () => {
    for (const who of ['admin', 'kb', 'inz', 'widz', 'proj', 'obcy'] as const) expect((await sub(who)).error, who).toBeNull()
    for (const bad of ['http://fcm.googleapis.com/x', 'https://zly.pl/fcm.googleapis.com/', 'https://169.254.169.254/', 'https://xfcm.googleapis.com/', 'https://a@zly.pl/.google.com/'])
      expect((await c.kb.rpc('push_save', { p_endpoint: bad, p_p256dh: 'k', p_auth: 'a', p_device: '' })).error, bad).toBeTruthy()
    expect(((await c.kb.from('push_subscriptions').select('endpoint')).data ?? []).length).toBe(1)
    for (const f of ['srv_push_take', 'srv_vapid']) expect((await c.admin.rpc(f)).error, f).toBeTruthy()
  })
  test('trafiają do uczestników z dostępem, bez autora i bez osób, które wyciszyły rozmowę', async () => {
    take()
    await say('kb', general, { body: 'Dźwig jutro o 6:00' })
    const g = take()
    expect(to(g)).toEqual(['admin', 'inz', 'widz'])
    expect(g[0]).toMatchObject({ title: 'kb (T1)', body: 'Dźwig jutro o 6:00', path: `p/${P}/rozmowy/${general}` })
    expect(take()).toEqual([]) // każda wiadomość idzie raz
    expect((await c.widz.rpc('chat_set_read', { p_room: general, p_muted: true })).error).toBeNull()
    await say('kb', general)
    expect(to(take())).toEqual(['admin', 'inz'])
    const priv = (await save('kb', { users: [id.inz] })).data
    await say('kb', priv)
    expect(to(take())).toEqual(['inz']) // administrator czyta, ale nie dostaje powiadomień z cudzych rozmów
    await c.kb.from('chat_messages').insert({ room_id: general, body: 'cofnięta' }).select().single().then(({ data }) => c.kb.from('chat_messages').update({ deleted_at: 'now' }).eq('id', data!.id))
    expect(take()).toEqual([])
  })
  test('funkcja serwerowa opróżnia kolejkę i podaje stały klucz', async () => {
    const call = async (body: object) => (await fetch(`${URL}/functions/v1/powiadom`, { method: 'POST', body: JSON.stringify(body) })).json()
    take()
    expect(await call({})).toEqual({ sent: 0, gone: 0, errors: 0 })
    const { key } = await call({ action: 'klucz' })
    expect(key).toMatch(/^[\w-]{87}$/)
    expect((await call({ action: 'klucz' })).key).toBe(key)
    expect(await call({ action: 'proba' })).toEqual({ error: 'Zaloguj się ponownie' })
  })
  test('zablokowane konto i odebrany dostęp nie dostają powiadomień', async () => {
    await c.admin.from('project_members').update({ perms: { rozmowy: 0 } }).eq('user_id', id.inz)
    await say('kb', general)
    expect(to(take())).toEqual(['admin'])
    expect(await sees('inz', 'chat_messages', 'room_id', general)).toBe(0)
  })
})

describe('Claude', () => {
  test('pisze pod swoim imieniem, a użytkownik nie może się za niego podać', async () => {
    const m = sql(`select private.claude_message('${general}', 'Podsumowanie dnia')`)
    expect((await c.kb.from('chat_messages').select('is_ai, created_by').eq('id', m).single()).data).toEqual({ is_ai: true, created_by: null })
    expect(take()[0].title).toBe('Claude (T1)')
    expect((await c.kb.schema('private' as never).rpc('claude_message' as never, { p_room: general, p_body: 'x' } as never)).error).toBeTruthy()
  })
})
