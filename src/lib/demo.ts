// Projekt przykładowy z fikcyjnymi danymi. Daty liczą się od dziś, więc
// przykład zawsze pokazuje „żywe” alerty.
import { addDays, today } from './dates'
import { ext, mimeOf, storeFile, storeText } from './files'
import { DEMO_MARK as MARK } from './labels'
import { getRows, insert, removeMany, saveMany, update } from './store'
import { supabase } from './supabase'
import { BUCKET } from './config'
import type { Company, Issue, PlanRow, Profile, ScopeItem, Task, TaskLink } from './types'

const nid = () => crypto.randomUUID()
export async function createDemo(me: Profile, say: (s: string) => void): Promise<string> {
  const t = today(), d = (n: number) => addDays(t, n)
  const get = async (name: string) => { const r = await fetch('./demo/' + name); if (!r.ok) throw new Error('Nie udało się pobrać plików przykładu'); const b = await r.blob(); return new File([b], name, { type: mimeOf(new File([], name)) }) }
  say('Pobieram pliki…')
  const [aA, aB, k0, k1, spec, umowa] = await Promise.all(['A-101_Rzut-parteru_revA.pdf', 'A-101_Rzut-parteru_revB.pdf', 'K-201_rzut-fundamentow_rew00.dxf', 'K-201_rzut-fundamentow_rew01.dxf', 'Specyfikacja-hali.pdf', 'Umowa-z-inwestorem.pdf'].map(get))
  say('Tworzę projekt…')
  const p = insert('projects', { code: 'DEMO', name: 'Hala magazynowa (przykład)', address: 'ul. Przykładowa 1, 00-000 Miasto', client_name: 'Inwestor Przykładowy', status: 'w_realizacji', start_date: d(-60), finish_date: d(150), description: MARK, is_demo: true, details: { plots: 'dz. nr 1/2, obręb Przykładowo', map: '52.0, 19.0', access: 'Wjazd od strony wschodniej, brama nr 2', object: 'Hala magazynowa z częścią biurową', area_built: '3456', area_usable: '3204', volume: '41 500', contract_no: 'GW/01/DEMO', permit_no: '123/PRZYKŁAD', permit_date: d(-90), contacts: [{ role: 'Inspektor nadzoru', name: 'Anna Przykładowa', phone: '000 000 000', email: 'nadzor@example.com' }, { role: 'Kierownik budowy', name: 'Jan Przykładowy', phone: '000 000 001', email: '' }], extra: [{ label: 'Klasa odporności pożarowej', value: 'E' }] }, settings: { prep_days: 7, tender_days: 21, delivery_days: 14, remind_days: 14 } })

  // harmonogram: nazwa, początek, koniec, plan pierwotny, wykonanie, poziom, zbiorcze
  const T: [string, number, number, number, number, number, number, boolean?][] = [
    ['Stan zero', -60, 24, -60, 10, 70, 1, true], ['Roboty ziemne i makroniwelacja', -60, -30, -60, -30, 100, 2], ['Fundamenty i podwaliny', -34, 6, -36, -6, 80, 2], ['Kanalizacja podposadzkowa', -8, 14, -10, 8, 25, 2], ['Podbudowa pod posadzkę', 12, 24, 4, 10, 0, 2],
    ['Konstrukcja i obudowa', 8, 92, 0, 80, 0, 1, true], ['Montaż konstrukcji hali', 8, 36, 0, 28, 0, 2], ['Pokrycie dachu', 32, 62, 26, 56, 0, 2], ['Montaż płyt warstwowych elewacji', 44, 80, 38, 72, 0, 2], ['Doki i bramy', 70, 92, 62, 80, 0, 2],
    ['Instalacje i wykończenie', 50, 140, 44, 130, 0, 1, true], ['Posadzka przemysłowa', 64, 84, 58, 78, 0, 2], ['Instalacja tryskaczowa', 50, 105, 44, 98, 0, 2], ['Instalacje elektryczne i oświetlenie', 52, 120, 46, 112, 0, 2], ['Biura i zaplecze socjalne', 84, 130, 78, 124, 0, 2], ['Drogi i plac manewrowy', 90, 138, 84, 128, 0, 2],
  ]
  // poprzedniki: zadanie zaczyna się po zakończeniu wskazanych, trzecia liczba to odstęp w dniach roboczych
  const L: [string, string, TaskLink['t'], number?][] = [['Fundamenty', 'Roboty ziemne', 'FS', -3], ['Kanalizacja', 'Fundamenty', 'SS', 15], ['Podbudowa', 'Fundamenty', 'FS'], ['Montaż konstrukcji', 'Fundamenty', 'FS', 1], ['Pokrycie dachu', 'Montaż konstrukcji', 'SS', 18], ['Montaż płyt', 'Pokrycie dachu', 'SS', 8], ['Doki', 'Montaż płyt', 'SS', 15], ['Posadzka', 'Pokrycie dachu', 'FS', 2], ['Instalacja tryskaczowa', 'Montaż konstrukcji', 'FS', 5], ['Instalacje elektryczne', 'Montaż konstrukcji', 'FS', 5], ['Biura', 'Montaż płyt', 'FS'], ['Drogi', 'Posadzka', 'FS', 5], ['Odbiór', 'Drogi', 'FS', 10], ['Odbiór', 'Biura', 'FS'], ['Odbiór', 'Instalacje elektryczne', 'FS']]
  const tasks: Task[] = T.map(([name, a, b, c, e, progress, outline_level, sum], i) => ({ id: nid(), project_id: p, uid: null, wbs: null, name, start_date: d(a), finish_date: d(b), baseline_start: d(c), baseline_finish: d(e), progress, outline_level, is_summary: !!sum, is_milestone: false, sort: i, weight: name === 'Konstrukcja i obudowa' ? 250 : name === 'Biura i zaplecze socjalne' ? 12 : null, progress_on: progress && !sum ? d(-4) : null, links: [] }))
  tasks.push({ ...tasks[0], id: nid(), name: 'Odbiór końcowy', start_date: d(150), finish_date: d(150), baseline_start: d(140), baseline_finish: d(140), progress: 0, outline_level: 1, is_summary: false, is_milestone: true, sort: tasks.length, weight: null, progress_on: null, links: [] })
  const byName = (n: string) => tasks.find((x) => !x.is_summary && x.name.startsWith(n))!
  for (const [to, from, t, lag] of L) byName(to).links.push({ id: byName(from).id, t, lag: lag ?? 0 })
  saveMany('schedule_tasks', tasks)
  const task = (n: string) => tasks.find((x) => x.name.startsWith(n))!.id
  const MS: [string, number, string, boolean?][] = [['Przekazanie placu budowy', -62, 'Protokół podpisany z inwestorem', true], ['Stan surowy zamknięty', 80, 'Warunek wypłaty drugiej transzy'], ['Dostęp dla najemcy', 120, 'Montaż regałów w części magazynowej'], ['Pozwolenie na użytkowanie', 150, 'Termin umowny']]
  saveMany('milestones', MS.map(([name, day, description, done]) => ({ id: nid(), project_id: p, name, due_date: d(day), description, done_on: done ? d(day) : null, created_at: new Date().toISOString() })))

  // firmy z NIP-ami, które nie należą do nikogo
  const C = [['Ziemia Przykład Sp. z o.o.', '1111111111', 'Roboty ziemne'], ['Beton Przykład S.A.', '2222222222', 'Żelbet'], ['Stal Przykład Sp. z o.o.', '3333333333', 'Stal'], ['Dach Przykład Sp. z o.o.', '4444444444', 'Dach'], ['Inwestor Przykładowy Sp. z o.o.', '5555555555', '']]
  const firms: Company[] = C.map(([name, nip, branch]) => ({ id: nid(), source: 'reczne' as const, confirmed: true, name, nip, branch: branch || null, address: 'ul. Przykładowa 2, 00-000 Miasto', representative: null, contact_person: 'Jan Przykładowy', email: null, phone: null, note: MARK }))
  saveMany('companies', firms)
  const con = (o: Partial<import('./types').Contract>) => insert('contracts', { project_id: p, vat_rate: 23, currency: 'PLN', kind: 'umowa', direction: 'koszt', ...o })
  const inw = con({ number: 'GW/01/DEMO', direction: 'przychod', company_id: firms[4].id, subject: 'Budowa hali magazynowej', value_net: 14800000, status: 'podpisana', signed_date: d(-75), start_date: d(-60), end_date: d(150), payment_days: 30 })
  const ziem = con({ number: 'PW/01/DEMO', company_id: firms[0].id, subject: 'Roboty ziemne', branch: 'Roboty ziemne', value_net: 620000, status: 'podpisana', signed_date: d(-66), start_date: d(-60), end_date: d(-30), payment_days: 30 })
  const bet = con({ number: 'PW/02/DEMO', company_id: firms[1].id, subject: 'Fundamenty i podwaliny', branch: 'Żelbet', value_net: 1480000, status: 'podpisana', signed_date: d(-40), start_date: d(-34), end_date: d(6), payment_days: 30, retention_pct: 5 })
  const stal = con({ number: 'PW/03/DEMO', company_id: firms[2].id, subject: 'Dostawa i montaż konstrukcji', branch: 'Stal', value_net: 3150000, status: 'wyslana', sent_date: d(-9), start_date: d(2), end_date: d(36) })
  const dach = con({ company_id: firms[3].id, subject: 'Pokrycie dachu', branch: 'Dach', status: 'do_przygotowania', start_date: d(32) })

  const S: [string, string, string, string, number, string, ScopeItem['status'], string?, number?, Partial<ScopeItem>?][] = [
    ['1', 'Roboty ziemne', 'Makroniwelacja i wykopy', 'Roboty ziemne', 5200, 'm³', 'umowa', ziem, 640000], ['2', 'Żelbet', 'Stopy, podwaliny, ściany doków', 'Fundamenty', 410, 'm³', 'umowa', bet, 1500000], ['3', 'Instalacje sanitarne', 'Kanalizacja podposadzkowa z wpustami', 'Kanalizacja', 360, 'm', 'zapytanie', undefined, 185000],
    ['4', 'Stal', 'Konstrukcja stalowa hali z montażem', 'Montaż konstrukcji', 148, 't', 'umowa', stal, 3000000], ['5', 'Dach', 'Pokrycie dachu: blacha, wełna, membrana', 'Pokrycie dachu', 3456, 'm²', 'negocjacje', dach, 1250000], ['6', 'Dach', 'Świetliki i klapy dymowe', 'Pokrycie dachu', 14, 'szt.', 'do_policzenia', undefined, 210000, { delivery_days: 28 }],
    ['7', 'Elewacja', 'Płyty warstwowe z montażem', 'Montaż płyt', 2150, 'm²', 'policzone', undefined, 690000], ['8', 'Posadzki', 'Posadzka przemysłowa zbrojona włóknem', 'Posadzka', 3204, 'm²', 'do_policzenia', undefined, 560000], ['9', 'Tryskacze', 'Instalacja tryskaczowa z pompownią i zbiornikiem', 'Instalacja tryskaczowa', 1, 'kpl.', 'policzone', undefined, 980000, { delivery_days: 42 }],
    ['10', 'Instalacje elektryczne', 'Zasilanie, oświetlenie, zasilanie doków', 'Instalacje elektryczne', 1, 'kpl.', 'do_policzenia', undefined, 870000], ['11', 'Technologia', 'Doki z rampami, bramy, fartuchy, odboje', 'Doki', 5, 'szt.', 'do_policzenia', undefined, 420000, { delivery_days: 35, note: 'W rewizji B doszedł dok D5' }], ['12', 'Drogi i place', 'Plac manewrowy i drogi', 'Drogi', 4100, 'm²', 'do_policzenia', undefined, 1100000],
    ['13', 'Ogólnobudowlana', 'Podkonstrukcja pod urządzenia dachowe', '', 1, 'kpl.', 'do_policzenia', undefined, undefined, { source: 'ai', confirmed: false, note: 'Specyfikacja, str. 1, pkt 3' }], ['14', 'Posadzki', 'Naprawa dylatacji po 6 miesiącach', '', 1, 'kpl.', 'do_policzenia', undefined, undefined, { source: 'ai', confirmed: false, note: 'Specyfikacja, str. 2, pkt 4' }],
  ]
  const items: ScopeItem[] = S.map(([lp, branch, name, tk, qty, unit, status, contract_id, , more], i) => ({ id: nid(), project_id: p, lp, branch, name, description: null, qty, unit, status, task_id: tk ? task(tk) : null, start_override: null, prep_days: null, tender_days: null, delivery_days: null, owner_id: i % 3 ? null : me.id, contract_id: contract_id ?? null, note: null, source: 'import', confirmed: true, sort: i, ...more }))
  saveMany('scope_items', items)
  saveMany('scope_costs', S.flatMap((s, i) => (s[8] ? [{ id: items[i].id, project_id: p, budget_net: s[8] }] : [])))

  const plan = (contract_id: string, rows: [string, number, number][]): PlanRow[] => rows.map(([name, day, amount_net]) => ({ id: nid(), contract_id, project_id: p, name, planned_date: d(day), amount_net, invoice_id: null, skipped: false }))
  const pl = [...plan(inw, [['Transza 1', -30, 900000], ['Transza 2', -3, 1400000], ['Transza 3', 28, 2100000]]), ...plan(ziem, [['Transza 1', -28, 620000]]), ...plan(bet, [['Transza 1', -20, 700000], ['Transza 2', 8, 780000]])]
  saveMany('payment_plan', pl)
  const inv = (number: string, dir: 'koszt' | 'przychod', firm: Company, contract_id: string | null, day: number, net: number, row?: PlanRow) => {
    const other = dir === 'koszt' ? { seller_name: firm.name, seller_nip: firm.nip } : { buyer_name: firm.name, buyer_nip: firm.nip }
    const id = insert('invoices', { project_id: p, direction: dir, number, issue_date: d(day), due_date: d(day + 30), net, vat: net * 0.23, gross: net * 1.23, contract_id, status: row ? 'zgodna' : 'do_sprawdzenia', kind: 'VAT', currency: 'PLN', source: 'reczna', note: MARK, ...other })
    if (row) update('payment_plan', row.id, { invoice_id: id })
  }
  inv('DEMO/1/S', 'przychod', firms[4], inw, -30, 900000, pl[0]); inv('DEMO/17/K', 'koszt', firms[0], ziem, -27, 620000, pl[3]); inv('DEMO/44/K', 'koszt', firms[1], bet, -19, 700000, pl[4]); inv('DEMO/45/K', 'koszt', firms[1], null, -5, 38000)

  say('Wysyłam rysunki…')
  const drawing = async (number: string, title: string, branch: string, files: [File, string, number, string | null][]) => {
    const id = insert('drawings', { project_id: p, number, title, branch }), revs: string[] = []
    for (const [f, rev, day, note] of files) {
      const s = await storeFile(f, p, 'rysunki')
      revs.push(insert('drawing_revisions', { drawing_id: id, project_id: p, rev, rev_date: d(day), file_path: s.file_path, file_name: s.file_name, size: s.size, file_type: ext(f.name) as 'pdf' | 'dxf', note, created_by: me.id }))
      if (ext(f.name) === 'pdf') void storeText(s.file_path, p, f)
    }
    update('drawings', id, { current_revision_id: revs.at(-1)! })
    return { id, revs }
  }
  const A = await drawing('A-101', 'Rzut parteru', 'Architektura', [[aA, 'A', -70, null], [aB, 'B', -6, 'Dodano dok D5, poszerzono biura o 2 m, dodano wyjście ewakuacyjne w osi 7']])
  const K = await drawing('K-201', 'Rzut fundamentów', 'Konstrukcja', [[k0, '00', -65, null], [k1, '01', -5, 'Dostosowano do architektury rew. B: stopa i ściana doku D5']])
  const doc = async (title: string, category: string, f: File, visibility: import('./types').Role[]) => {
    const id = insert('documents', { project_id: p, title, category, visibility }), s = await storeFile(f, p, 'dokumenty')
    update('documents', id, { current_version_id: insert('document_versions', { document_id: id, project_id: p, label: '1', version_date: d(-70), ...s }) })
    void storeText(s.file_path, p, f)
    return id
  }
  const sp = await doc('Specyfikacja wykonania hali', 'Specyfikacja', spec, ['prezes', 'kierownik_budowy', 'inzynier', 'projektant'])
  await doc('Umowa z inwestorem', 'Umowa', umowa, ['prezes'])

  // współrzędne z rysunku (metry): PDF jako ułamek strony, DXF jako centymetry modelu
  const onPdf = (x: number, y: number): Partial<Issue> => ({ drawing_id: A.id, revision_id: A.revs[1], space: 'pdf', x: (x * 3.9 + 45) / 420, y: (260 - y * 3.9) / 297 }), onDxf = (x: number, y: number): Partial<Issue> => ({ drawing_id: K.id, revision_id: K.revs[1], space: 'dxf', x: x * 100, y: y * 100 })
  const I: Partial<Issue>[] = [
    { kind: 'uwaga', title: 'Dok D5: brak ściany żelbetowej w zakresie wykonawcy fundamentów', weight: 4, due_date: d(-2), location: 'oś 5, dok D5', assignee_id: me.id, company_name: 'Beton Przykład S.A.', description: 'Rewizja B dodała dok D5, a zakres umowy PW/02/DEMO powstał przed nią. Ustalić, czy ścianę robi wykonawca fundamentów, i zlecić przed betonowaniem osi 5.', ...onDxf(49.6, -1.8) }, { kind: 'zakres', title: 'Odboje stalowe przy bramach, nikt ich nie wycenił', weight: 3, due_date: d(12), location: 'bramy D1–D5', ...onPdf(33.6, -1.8) },
    { kind: 'uwaga', title: 'Wpust koliduje ze stopą w osi B/3', weight: 3, due_date: d(3), status: 'w_toku', assignee_id: me.id, company_name: 'Beton Przykład S.A.', description: 'Przesunąć wpust o 60 cm w stronę osi C.', ...onDxf(24, 24) }, { kind: 'zadanie', title: 'Uzgodnić z projektantem ściankę biur po poszerzeniu', weight: 2, due_date: d(6), ...onPdf(14, 38) },
    { kind: 'zakres', title: 'Uszczelnienia przejść ppoż. wszystkich branż: zebrać dokumentację', weight: 3, due_date: d(40), document_id: sp, page: 2, space: 'pdf', x: 0.3, y: 0.55 }, { kind: 'notatka', title: 'Naprawa dylatacji po 6 miesiącach jest po naszej stronie', weight: 2, document_id: sp, page: 2, space: 'pdf', x: 0.5, y: 0.17 },
    { kind: 'uwaga', title: 'Zabezpieczyć wykop przy osi 7', weight: 2, status: 'zamknieta', ...onDxf(72, 10) },
    { kind: 'ryzyko', title: 'Opóźnienie konstrukcji przesunie dach na okres deszczowy', weight: 4, probability: 4, impact: 4, mitigation: 'Drugi dostawca w rezerwie, kary w umowie', due_date: d(10), assignee_id: me.id }, { kind: 'ryzyko', title: 'Długi termin dostawy pomp tryskaczowych', weight: 3, probability: 3, impact: 4, mitigation: 'Zamówienie pomp przed podpisaniem całej umowy', due_date: d(14) }, { kind: 'ryzyko', title: 'Wzrost ceny stali przed zamówieniem', weight: 2, probability: 2, impact: 3 },
  ]
  I.forEach((x) => insert('issues', { page: 1, status: 'nowa', ...x, project_id: p, created_by: me.id }))
  const D: [number, string | null, string, string, import('./types').DecisionSource, string, import('./types').Decision['status']][] = [
    [-52, '10:00', 'Poziom posadzki +0,00 bez zmian', 'Projektant potwierdził, że poziom posadzki zostaje jak w projekcie. Podbudowę dopasować do wyników badań gruntu.', 'spotkanie', 'Inwestor, projektant, generalny wykonawca', 'obowiazuje'],
    [-20, '14:35', 'Inwestor chce piąty dok', 'Prośba o wprowadzenie doku D5 do projektu. Wycena jako robota dodatkowa.', 'mail', 'Inwestor', 'nieaktualne'], [-6, '09:12', 'Dok D5 zaakceptowany, wprowadza go rewizja B', 'Inwestor zaakceptował wycenę. Zmiana wymaga aneksu do umowy z wykonawcą fundamentów.', 'mail', 'Inwestor, projektant', 'obowiazuje'], [-1, null, 'Kolor elewacji do potwierdzenia na próbkach', 'Dostawca przywiezie próbki w przyszłym tygodniu.', 'telefon', 'Inwestor', 'do_potwierdzenia'],
  ]
  D.forEach(([day, happened_at, title, content, source, participants, status]) => insert('decisions', { project_id: p, happened_on: d(day), happened_at, title, content, source, participants, status, created_by: me.id }))
  return p
}

/** Usuwa projekt przykładowy razem z plikami i firmami. */
export async function removeDemo(id: string) {
  const paths = [...getRows('drawing_revisions'), ...getRows('document_versions'), ...getRows('attachments'), ...getRows('invoices')].filter((r) => r.project_id === id).map((r) => r.file_path).filter((x): x is string => !!x)
  if (paths.length) await supabase.storage.from(BUCKET).remove(paths)
  removeMany('invoices', getRows('invoices').filter((i) => i.project_id === id).map((i) => i.id))
  removeMany('projects', [id])
  removeMany('companies', getRows('companies').filter((c) => c.note === MARK).map((c) => c.id))
}
