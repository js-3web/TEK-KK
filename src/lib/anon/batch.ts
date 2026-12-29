// Paczka dokumentów: wczytanie, analiza, podgląd, zapis z obowiązkową kontrolą wyniku.
// Zasada: w gotowym pliku nie może zostać nic, co miało być ukryte. Gdy kontrola coś znajdzie, program zasłania to miejsce,
// a w ostateczności całą stronę. Pliku nie odrzuca: wątpliwe strony trafiają na listę „do sprawdzenia” i można je poprawić ręcznie.
import type { WrappedPdfiumModule } from '@embedpdf/pdfium'
import { parseDxf, type DxfModel } from '../dxf'
import { Solo, type Crew } from './crew'
import { Desk, isDrawing, type PageRead } from './desk'
import { CATEGORIES, Detector, INSTITUTION, LEGAL, lowWords, scanMissed, upFirst, type Cat, type Finding, type Lists, type Look, type Source } from './detect'
import { DxfFile, onText, type Cut, type Role } from './dxf-file'
import { cutUnder } from './dxf-view'
import { judge, sameBox, signSpots, titleBlock, withCaption, type Mark } from './ink'
import { extOf, KINDS, why, type Kind } from './kinds'
import { STOP_CAP } from './lists'
import { mailSegments, readMail, readText, type Mail } from './mail'
import type { Nlp } from './nlp'
import { boxAt, charBoxes, inside, Pdf, rects, type Box, type Ocr, type PageInfo, type PageText } from './pdf-read'
import { HIDDEN, pageRuns, PdfOut, runsText, type Jpeg, type Run, type Sheet } from './pdf-write'
import { fold, Registry, similar, type Entry, type Mode, type Span } from './registry'
import { docxText, readDocx, writeDocx, type Segment } from './word'

export interface Env { nlp: Nlp | null; pdfium: () => Promise<WrappedPdfiumModule>; ocr?: Ocr; ocrJobs?: number; jpeg?: Jpeg; lists?: Lists; crew?: Crew; progress?: (msg: string, done: number, total: number) => void }
/** effort: ile pracy będzie z plikiem, w dowolnej mierze. Od tego zależy pasek postępu. */
export interface InFile { rel: string; data: ArrayBuffer; effort?: number }
/** Plik bez kopii i powód. own: odznaczony przez użytkownika. */
export interface Left { rel: string; why: string; own?: boolean }
export type Status = 'OK' | 'SPRAWDŹ' | 'BŁĄD'
export interface Out { status: Status; name: string; n: number; issues: string[]; missed: { cat: Cat; value: string }[] }
/** Strona, którą człowiek powinien obejrzeć, i dlaczego. */
export interface Todo { page: number; why: string }
/** Wynik drugiego odczytu skanu: przy jakich zasłonach go zrobiono i co trzeba było dołożyć. Bez zmian nie czytamy drugi raz. */
interface Again { key: string; extra: Box[]; bad: boolean; missed: boolean }
interface Doc { id: string; rel: string; kind: Kind; parent?: string; data: ArrayBuffer; segments: Segment[]; warnings: string[]; error: string; pages: PageText[]; infos: PageInfo[]; masks: Box[][]; marks: Mark[][]; pics: number; todo: Todo[]; late: Todo[]; again: (Again | undefined)[]; hand: boolean[]; mail?: Mail; dxf?: DxfFile; cuts: Cut[][]; out?: Out
  rank: number; key: string; effort: number; done: number; what: string; halt: AbortController // przebieg pracy: kolejność, nazwa dla wątków, ile zrobione (0-1) i co się teraz dzieje
  found: Finding[]; kids: Doc[]; left: Left[] }

export interface EntryView { key: string; value: string; cat: Cat; token: string; on: boolean; conf: number; src: Source; user: boolean | null; count: number; docs: number }
export interface DocView { id: string; rel: string; kind: Kind; parent?: string; warnings: string[]; error: string; segments: { label: string; page?: number; ocr?: boolean }[]; sizes: [number, number][]; todo: Todo[]; pages: number; images: number; marks: [on: number, off: number]; spaces?: string[]; masks: number; found: number; out?: Out }
export interface State { entries: EntryView[]; docs: DocView[]; skipped: Left[]; mode: Mode; marksOn: boolean; catOn: Record<Cat, boolean> }
export interface Chunk { t: string; key?: string; on?: boolean }
/** Znaleziony fragment na rysunku: numer napisu, wiersz i znaki od-do. */
export interface DxfMark { ent: number; line: number; from: number; to: number; key: string; on: boolean; token: string }
export interface DxfLook { marks: DxfMark[]; masks: Box[]; texts: [number, string[]][]; cut: number[] }
export interface PageBox { box: Box; key: string; on: boolean; token: string }
/** Zasłony na stronie. masks: narysowane ręcznie, marks: logo, podpisy i pieczątki znalezione przez program. n: na ilu stronach jest to samo. */
export interface PageView { boxes: PageBox[]; masks: { box: Box; n: number }[]; marks: { box: Box; n: number; on: boolean; why: string }[] }
export interface Result { files: { name: string; data: Uint8Array }[]; key: string; report: string; state: State }

const TOKEN = /\[(?:[A-Z_]+_\d+|UKRYTE)\]/g
const blank = (s: string) => s.replace(TOKEN, (m) => ' '.repeat(m.length)) // znacznik [KWOTA_10] nie jest pozostałością liczby 10
const COMPANYISH = /(?<![\p{L}])(biuro|firma|sekretariat|kancelaria|pracownia|studio|projekt\p{L}*|office|info|kontakt|zesp[óo]ł|dzia[łl]|sp\.|s\.a\.|group|team|support|serwis|urz[ąę]d|starostwo|gmina)(?![\p{L}])/iu
const CONF: Record<Mode, number> = { max: 1, balanced: 2, min: 3 }
const HALTED = 'Przerwano na Twoją prośbę'
/** Numery od 0 do n-1 w porcjach. solo: takie, które mają iść osobno. */
const portions = (n: number, by: number, solo: (i: number) => boolean = () => false) => { const out: number[][] = []; for (let i = 0; i < n; i++) { const l = out.at(-1); if (l && l.length < by && !solo(i) && !solo(l[0])) l.push(i); else out.push([i]) } return out }
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/(['"])[^'"]*[\\/][^'"]*\1/g, "'…'").slice(0, 200)
/** Wiersz CSV dla Excela. Znak = lub @ na początku Excel wziąłby za formułę. */
const csv = (rows: (string | number)[][]) => '\ufeff' + rows.map((r) => r.map((x) => { const s = String(x); return `"${(/^[=@\t]/.test(s) ? "'" + s : s).replace(/"/g, '""')}"` }).join(';')).join('\r\n') + '\r\n'

export class Batch {
  private env: Env; private det: Detector; private crew: Crew
  reg: Registry; docs: Doc[] = []; skipped: Left[] = []
  constructor(env: Env) { this.env = env; this.det = new Detector(env.nlp, env.lists); this.reg = new Registry(this.det.lemma); this.crew = env.crew ?? new Solo(new Desk({ pdfium: env.pdfium, det: this.det, ocr: env.ocr, jpeg: env.jpeg }), env.ocrJobs) }
  // ---------- postęp i przerywanie ----------
  private stopAll = false; private live: Doc[] = []; private batch: Doc[] = []; private serial = 0
  /** „Nie czekaj na ten plik” (pierwszy z tych, które są w robocie) albo „Zakończ”. Działa od razu, także w trakcie czytania strony. To, co już przeczytane, zostaje. */
  interrupt(all: boolean) {
    if (all) this.stopAll = true
    for (const d of all ? this.live : [...this.live].sort((a, b) => a.rank - b.rank).slice(0, 1)) d.halt.abort()
  }
  /** Co się dzieje z plikiem i ile już zrobione (0-1). */
  private at(d: Doc, what: string, done = d.done) { d.what = what; d.done = done; this.tell() }
  private tell() {
    const all = this.batch, sum = all.reduce((a, d) => a + d.effort, 0), now = [...this.live].sort((a, b) => a.rank - b.rank).map((d) => `${d.rel}: ${d.what}`)
    this.env.progress?.((all.length > 1 ? [`Gotowe pliki: ${all.filter((d) => d.done === 1 && !this.live.includes(d)).length} z ${all.length}`, ...now] : now).join('\n'), Math.round((1000 * all.reduce((a, d) => a + d.effort * d.done, 0)) / sum), 1000)
  }
  /** Kilka plików naraz, od najkrótszych, żeby po „Zakończ” jak najwięcej było gotowe. Wyniki składa się dopiero potem w kolejności z listy, więc numery znaczników nie zależą od tego, który plik skończył pierwszy. */
  private async line(list: Doc[], fn: (d: Doc) => Promise<void>) {
    const docs = [...list].sort((a, b) => a.effort - b.effort)
    this.stopAll = false; this.batch = docs; this.live = []
    for (const [i, d] of docs.entries()) { d.rank = i; d.done = 0 }
    await this.pool(docs, this.crew.size * (this.env.crew ? 2 : 1), async (d) => {
      d.halt = new AbortController(); this.live.push(d); this.at(d, 'otwieram')
      try { await new Promise((r) => setTimeout(r)); await fn(d) } finally { this.live.splice(this.live.indexOf(d), 1); d.done = 1; this.tell() }
    })
    this.crew.rest()
  }
  /** Wykonuje zadania po kilka naraz. */
  private async pool<T>(items: T[], n: number, fn: (x: T) => Promise<void>) {
    const q = [...items]
    const r = await Promise.allSettled(Array.from({ length: Math.min(q.length, n) }, async () => { try { for (let x = q.shift(); x !== undefined; x = q.shift()) await fn(x) } catch (e) { q.length = 0; throw e } }))
    for (const x of r) if (x.status === 'rejected') throw x.reason
  }
  private who = (d: Doc) => ({ rank: d.rank, key: d.key, data: d.data, signal: d.halt.signal })
  private doc = (id: string) => this.docs.find((d) => d.id === id)!

  // ---------- wczytanie i analiza ----------
  async add(files: InFile[], left: Left[] = []): Promise<State> {
    const now = new Set([...files, ...left].map((x) => x.rel)) // plik dodany drugi raz: liczy się nowa decyzja
    this.skipped = [...this.skipped.filter((x) => !now.has(x.rel)), ...left]
    this.hide()
    const docs = files.map((f) => this.fresh(f.rel, f.data, f.effort))
    await this.line(docs, async (d) => {
      const no = this.stopAll ? 'przerwano, zanim przyszła na niego kolej. Dodaj go jeszcze raz' : d.kind ? '' : why(d.rel)
      if (no) d.left.push({ rel: d.rel, why: no }); else await this.load(d)
    })
    this.env.progress?.('Porównuję nazwiska i nazwy ze wszystkich plików', 0, 0)
    const enter = (d: Doc) => {
      this.skipped.push(...d.left)
      if (d.left.some((x) => x.rel === d.rel)) return
      d.id = 'd' + (this.docs.length + 1); this.docs.push(d)
      for (const f of d.found) this.reg.add(f, d.id)
      for (const x of d.dxf?.roles ?? []) { const f = this.role(x); if (f) this.reg.add(f, d.id) }
      for (const n of d.mail?.people ?? []) this.reg.add(this.headerPerson(n), d.id)
      d.found = []
      for (const k of d.kids) { k.parent = d.id; enter(k) }
    }
    docs.forEach(enter)
    this.inflections()
    this.reg.refresh(); this.recount()
    for (const d of this.docs) this.judgeMarks(d)
    return this.state()
  }
  private fresh = (rel: string, data: ArrayBuffer, effort = 1): Doc => ({
    id: '', rel, kind: KINDS[extOf(rel)], data, segments: [], warnings: [], error: '', pages: [], infos: [], masks: [], marks: [], pics: 0, cuts: [], todo: [], late: [], again: [], hand: [],
    rank: 0, key: 'p' + ++this.serial, effort: Math.max(0.01, effort), done: 0, what: '', halt: new AbortController(), found: [], kids: [], left: [],
  })
  private async load(d: Doc) {
    try {
      if (d.kind === 'pdf') await this.readPdf(d)
      else if (d.kind === 'docx') { const r = readDocx(d.data); d.segments = r.segments; d.warnings = r.warnings; d.pics = r.pics }
      else if (d.kind === 'dxf') this.readDxf(d)
      else if (d.kind === 'eml') { d.mail = await readMail(d.data); d.segments = mailSegments(d.mail); d.warnings = d.mail.warnings }
      else d.segments = [{ label: 'Treść', text: readText(d.data) }]
    } catch (e) { d.error = errText(e); d.pages = []; d.masks = []; d.marks = []; d.segments = []; d.todo = []; console.warn('Anonimizator: nie odczytano pliku', e) }
    // nazwa pliku i folderów też bywa daną osobową („Kowalski_umowa.pdf”)
    d.segments.push({ label: 'Nazwa pliku i folderów', text: d.rel.replace(/\.[^.]+$/, '').replace(/[_\\/›]+/g, ' / ') })
    this.at(d, 'szukam danych')
    d.found = await this.detect(d)
    for (const a of d.mail?.files ?? []) {
      const rel = `${d.rel} › ${a.name}`
      if (KINDS[extOf(a.name)]) d.kids.push({ ...this.fresh(rel, a.data), rank: d.rank, halt: d.halt }); else d.left.push({ rel, why: 'załącznik maila: ' + why(a.name) })
    }
    for (const k of d.kids) await this.load(k)
  }
  /** Długi tekst dzielimy na kawałki na granicy stron, żeby szukało w nim kilka wątków. */
  private async detect(d: Doc): Promise<Finding[]> {
    const parts: [string, Look][] = [], full = d.segments.map((s) => (s.weak ? '' : fold(s.text).t)), low = lowWords(full.join('\n\n'))
    const split = (texts: string[], o: Look) => { let t = ''; for (const x of texts) { t += (t ? '\n\n' : '') + x; if (t.length > 12_000) { parts.push([t, o]); t = '' } } if (t.trim()) parts.push([t, o]) }
    split(full, { rows: d.kind === 'dxf', low })
    split(d.segments.flatMap((s, i) => (s.ocr ? [full[i]] : [])), { ocr: true, rules: true })
    split(d.segments.filter((s) => s.weak).map((s) => fold(s.text).t), { rules: true, rows: true })
    const from = d.done
    let k = 0
    return (await Promise.all(parts.map(async (x) => { const f = await this.crew.ask({ rank: d.rank }, 'detect', [x]); this.at(d, 'szukam danych', from + ((1 - from) * ++k) / (parts.length + 1)); return f }))).flat()
  }
  /** Nazwa z nagłówka maila: osoba („Jan Kowalski”) albo firma („Biuro Projektowe”). */
  private headerPerson(n: string): Finding {
    const f = (cat: Cat, conf: number): Finding => ({ value: n, cat, src: 'naglowek', conf })
    return this.det.hasFirstName(n.split(/\s+/)) ? f('OSOBA', 3) : INSTITUTION.test(n) ? f('URZAD', 2) : COMPANYISH.test(n) || n === n.toUpperCase() ? f('FIRMA', 2) : f('OSOBA', 2)
  }
  private readDxf(d: Doc) {
    d.dxf = new DxfFile(d.data)
    d.data = new ArrayBuffer(0) // treść jest już w pamięci jako tekst
    d.segments = d.dxf.segments; d.warnings = d.dxf.warnings
    d.masks = d.dxf.spaces.map(() => []); d.cuts = d.dxf.spaces.map(() => [])
    if (!d.dxf.fields.length) d.warnings.push('W rysunku nie ma napisów. Jeśli je widać, zostały zamienione na linie: sprawdź rysunek wzrokowo i zasłoń dane prostokątem.')
  }
  /** Atrybut tabliczki nazwany „PROJEKTANT” albo „INWESTOR” mówi, co w nim jest, nawet gdy model tego nie rozpozna. */
  private role({ value, cat }: Role): Finding | null {
    const v = value.replace(/^(?:(?:mgr|in[żz]|dr|hab|arch|tech)\.?\s*)+/iu, '').trim(), words = v.split(/\s+/)
    if (!/\p{L}{3}/u.test(v) && cat !== 'UPRAWNIENIA') return null
    if (cat === 'UPRAWNIENIA') return /\d{2}/.test(v) ? { value: v, cat, src: 'podpowiedz', conf: 3 } : null
    if (words.every((w) => STOP_CAP.has(upFirst(w.toLowerCase())) || this.det.isTradeTerm(w)) || this.det.isNever(v)) return null
    if (cat === 'OSOBA') return /\d/.test(v) || words.length > 4 ? null : { value: v, cat, src: 'podpowiedz', conf: 3 }
    return { value: v, cat: cat === 'FIRMA' && this.det.hasFirstName(words) && words.length < 4 ? 'OSOBA' : cat, src: 'podpowiedz', conf: 2 }
  }
  private async readPdf(d: Doc) {
    const who = this.who(d), { pages, meta, attachments } = await this.crew.ask(who, 'head'), got: PageRead[] = new Array(pages)
    let read = 0
    await Promise.all(portions(pages, 8).map(async (l) => {
      const r = await this.crew.ask(who, 'read', l)
      l.forEach((i, k) => { got[i] = r[k] })
      read += l.length; this.at(d, `przeczytane strony: ${read} z ${pages}`, (0.4 * read) / pages)
    }))
    d.pages = got.map((x) => x.text); d.infos = got.map((x) => x.info); d.marks = got.map((x) => x.marks)
    const todo = got.flatMap((x, i) => (x.scan ? [i] : [])), ocr = this.env.ocr ? todo : [], blind = this.env.ocr ? [] : todo, cad = got.flatMap((x, i) => (x.text.text.trim().length < 200 && x.info.paths > 800 ? [i] : []))
    const unread: number[] = [], rough: number[] = []
    let done = 0
    const step = () => this.at(d, `czytam skany, gotowe strony ${done} z ${ocr.length}`, ocr.length ? 0.05 + (0.9 * done) / ocr.length : d.done)
    if (ocr.length) step()
    await this.pool(ocr, this.crew.size, async (i) => {
      // Za drugim razem w mniejszej rozdzielczości: szybciej i oszczędniej dla pamięci. Gdy i to zawiedzie, strona zostaje cała zasłonięta.
      for (const px of unread.length < 3 ? [undefined, 4e6] : [undefined]) {
        if (d.halt.signal.aborted) break
        try { const r = await this.crew.ask(who, 'scan', i, d.infos[i], this.par(ocr.length), px); d.pages[i] = r.text; d.marks[i] = r.marks; if (px) rough.push(i); break } catch (e) { console.warn(`Anonimizator: strona ${i + 1}, próba ${px ? 2 : 1}`, e) }
      }
      if (!d.pages[i].ocr) { unread.push(i); if (!d.halt.signal.aborted) d.marks[i] = await this.crew.ask(who, 'read', [i], true).then((r) => r[0].marks, () => []) }
      done++; step()
    })
    d.masks = d.pages.map((p, i) => (unread.includes(i) ? [[0, 0, p.w, p.h]] : []))
    d.segments = d.pages.map((p, i) => ({ label: `Strona ${i + 1}`, text: p.text, page: i, ocr: p.ocr }))
    const pl = (a: number[]) => a.slice(0, 12).map((i) => i + 1).join(', ') + (a.length > 12 ? '…' : '')
    if (meta.length) d.segments.push({ label: 'Metadane (zostaną usunięte)', text: meta.join('\n') })
    for (const i of unread) d.todo.push({ page: i, why: 'nieprzeczytana, więc cała zasłonięta' })
    d.pages.forEach((p, i) => { if (!unread.includes(i) && p.text.trim().length < 2) d.todo.push({ page: i, why: 'program nie znalazł na niej tekstu, więc niczego nie sprawdził' }) })
    d.pages.forEach((p, i) => { if (!unread.includes(i) && isDrawing(p, d.infos[i]) && p.text.trim().length > 1 && !titleBlock(p, (s, e) => rects(p, s, e))) d.todo.push({ page: i, why: 'program nie znalazł tabliczki rysunkowej, sprawdź na niej logo i podpisy' }) })
    d.todo.sort((a, b) => a.page - b.page)
    if (unread.length) d.warnings.push(`Nie przeczytano stron: ${pl(unread.sort((a, b) => a - b))}. Program nie wie, co na nich jest, więc są w całości zasłonięte. Jeśli taka strona jest Ci potrzebna, obejrzyj ją w podglądzie, zdejmij zasłonę krzyżykiem i sam zasłoń na niej dane prostokątem.`)
    if (rough.length) d.warnings.push(`Strony ${pl(rough.sort((a, b) => a - b))} są trudne do odczytania. Udało się dopiero w niższej jakości, więc sprawdź je słowo po słowie albo zasłoń.`)
    if (ocr.length > unread.length) d.warnings.push(`Strony ${pl(ocr.filter((i) => !unread.includes(i)))} odczytano z obrazu (OCR). Program myli przy tym znaki, więc przejrzyj je szczególnie dokładnie.`)
    if (blind.length) d.warnings.push(`Strony ${pl(blind)} to obraz bez tekstu. Ich treść nie została sprawdzona.`)
    if (cad.length) d.warnings.push(`Strony ${pl(cad)} wyglądają na rysunek z tekstem zamienionym na linie. Sprawdź na nich tabliczkę rysunkową.`)
    if (attachments) d.warnings.push(`PDF ma załączniki w środku (${attachments}). Nie trafią do wyniku.`)
  }
  /** Które z plam zasłonić od razu. Liczone na końcu, bo podpis poznajemy między innymi po nazwisku obok. */
  private judgeMarks(d: Doc) {
    d.marks.forEach((l, i) => {
      if (!l.length) return
      const p = d.pages[i], at = (s: number, e: number) => rects(p, s, e), drawing = isDrawing(p, d.infos[i])
      const c = { w: p.w, h: p.h, scan: p.ocr, first: i === 0, drawing, block: drawing ? titleBlock(p, at) : null, spots: signSpots(p, at), people: this.reg.spans(p.text).flatMap(([s, e, x]) => (x.cat === 'OSOBA' && this.reg.effConf(x) > 1 ? at(s, e) : [])) }
      let words: Box[] | undefined
      for (const m of l) {
        m.box = m.seed; judge(m, { ...c, repeat: d.marks.filter((q) => q.some((x) => sameBox(x.seed, m.seed, 3))).length })
        if (!drawing && m.conf > 1) m.box = withCaption(m.seed, (words ??= charBoxes(p).filter((b) => b[3] <= p.h * 0.14)), p.h)
      }
      // szkice i wykresy w opisie to nie podpisy: duże plamy odpadają, zostają małe propozycje do kliknięcia
      const hint = l.filter((m) => m.conf < 2 && !m.image && (m.box[2] - m.box[0]) * (m.box[3] - m.box[1]) <= 25_000)
      d.marks[i] = l.filter((m) => m.conf > 1 || m.image || (!drawing && hint.length <= 8 && hint.includes(m)))
    })
  }
  private markOn = (m: Mark) => m.user ?? (this.marksOn && m.conf >= CONF[this.reg.mode])
  private marksOn = true
  /** Wszystko, co na stronie zasłonięte: prostokąty narysowane ręcznie oraz logo, podpisy i pieczątki. */
  private covers = (d: Doc, i: number): Box[] => [...d.masks[i], ...(d.marks[i] ?? []).filter(this.markOn).map((m) => m.box)]
  /** Ile kawałków jednej strony czytać naraz, żeby zająć wszystkie czytniki także przy krótkim pliku. */
  private par = (pages: number) => Math.max(1, Math.floor(this.crew.size / pages))
  /** Model nie zawsze zauważa samo nazwisko albo skrót firmy. Skoro jest „Jan Kowalski” i „Budex Sp. z o.o.”,
   *  to „Kowalskiemu” i „Budexu” też trzeba ukryć. */
  private inflections() {
    this.reg.refresh()
    const by = new Map<string, [string, Entry][]>(), firms = new Map<string, Entry>()
    const known = (w: string, e: Entry) => { const k = w.slice(0, 3); by.set(k, [...(by.get(k) ?? []), [w, e]]) }
    const common = (w: string) => STOP_CAP.has(upFirst(w.toLowerCase())) || this.det.isTradeTerm(w) || this.det.isNever(w)
    for (const e of [...this.reg.entries.values()]) {
      if (this.reg.effConf(e) < 2) continue
      if (e.cat === 'OSOBA' && e.words.length > 1 && e.words.at(-1)!.length >= 4) known(e.words.at(-1)!, e)
      else if (e.cat === 'FIRMA' && LEGAL.test(e.value)) {
        const core = e.value.replace(LEGAL, '').replace(/^[\s„”"',.-]+|[\s„”"',.-]+$/g, '')
        if (core.length < 4 || common(core)) continue
        if (/\s/.test(core)) firms.set(core, e); else known(core.toLowerCase(), e)
      }
    }
    if (!by.size && !firms.size) return
    const same = (l: string, n: string, e: Entry) => (e.cat === 'FIRMA' ? l.startsWith(n) && l.length <= n.length + 3
      : similar([l], [n]) || (n.length >= 6 && l.length > n.length + 2 && l.startsWith(n.slice(0, -1)))) // nazwisko sklejone z następnym słowem („Kowalskiegonapisz”), częste w tekście z PDF
    const word = /(?<![\p{L}\p{N}])\p{Lu}\p{L}{3,}(?:-\p{Lu}\p{L}+)?(?![\p{L}\p{N}])/gu
    const loose = (t: string) => { const sp = this.reg.spans(t, true); let k = 0; return [...t.matchAll(word)].filter((m) => { while (k < sp.length && sp[k][1] <= m.index) k++; return !(k < sp.length && sp[k][0] <= m.index) }).map((m) => m[0]) } // tylko wyrazy, których nic jeszcze nie zasłania
    // model bierze czasem samą nazwę firmy za osobę albo miejsce: wtedy dostaje znacznik tej firmy
    const firmOf = (e: Entry) => (e.words.length === 1 ? by.get(e.key.slice(0, 3))?.find(([n, f]) => f.cat === 'FIRMA' && same(e.key, n, f))?.[1] : undefined)
    const groups = new Map<string, Entry[]>()
    for (const e of this.reg.entries.values()) groups.set(e.group, [...(groups.get(e.group) ?? []), e])
    for (const e of [...this.reg.entries.values()].filter((x) => x.cat !== 'FIRMA' && x.src === 'model' && x.conf <= 2 && firmOf(x) && groups.get(x.group)!.every(firmOf))) { const f = firmOf(e); if (f) this.reg.attach(e.value, f) }
    for (const d of this.docs) {
      const texts = d.segments.map((s) => fold(s.text).t), flat = firms.size ? texts.join('\n').replace(/\s+/g, ' ').toLowerCase() : ''
      for (const [core, e] of firms) if (flat.includes(core.toLowerCase())) this.reg.attach(core, e, d.id)
      // nazwy warstw i bloków bywają pisane małymi literami („kowalski_opisy”), a część z nich jest poza przeglądem, bo wygląda na nazwy techniczne
      const hidden = d.dxf ? [d.dxf.quiet, ...d.segments.filter((s) => s.weak).map((s) => s.text)].join('\n').toLowerCase().match(/\p{L}{4,}(?:-\p{L}+)?/gu) ?? [] : []
      for (const w of new Set([...texts.flatMap(loose), ...loose(fold(d.dxf?.quiet ?? '').t), ...hidden.filter((w) => by.get(w.slice(0, 3))?.some(([n]) => n === w)).map(upFirst)])) {
        const l = w.toLowerCase(), old = this.reg.entries.get(l)
        if (!by.has(l.slice(0, 3))) continue
        if ((old && this.reg.effConf(old) >= 2) || common(w)) continue
        const hit = by.get(l.slice(0, 3))?.find(([n, e]) => same(l, n, e))
        if (hit) this.reg.attach(w, hit[1], d.id)
      }
    }
  }
  private recount() {
    for (const e of this.reg.entries.values()) { e.count = 0; e.docs = new Set() }
    for (const d of this.docs) for (const s of d.segments) for (const [, , e] of this.reg.spans(s.text)) { e.count++; e.docs.add(d.id) }
  }

  // ---------- decyzje człowieka ----------
  setUser(keys: string[], on: boolean) {
    for (const k of keys) {
      this.reg.setUser(k, on)
      const e = this.reg.entries.get(k)
      // odsłaniasz „Jan Kowalski”, więc samo „Kowalski” też: inaczej w tekście zostałoby „Jan [OSOBA_1]”
      if (e && !on) for (const x of this.reg.entries.values()) if (x.group === e.group && x !== e && x.words.length < e.words.length && ` ${e.key} `.includes(` ${x.key} `)) this.reg.setUser(x.key, false)
    }
    return this.state()
  }
  setMode(m: Mode) { this.reg.setMode(m); return this.state() }
  setCats(c: Partial<Record<Cat, boolean>>) { for (const [k, v] of Object.entries(c)) this.reg.setCatOn(k as Cat, v!); return this.state() }
  setCategory(key: string, cat: Cat) { this.reg.setCategory(key, cat); return this.state() }
  addManual(value: string, cat: Cat) {
    if (!this.reg.add({ value: value.replace(/\s+/g, ' '), cat, src: 'reczne', conf: 3 }, undefined, true)) throw new Error('Ten fragment jest za krótki, zaznacz co najmniej dwa znaki')
    this.recount()
    return this.state()
  }
  addMask(id: string, page: number, box: Box) {
    const d = this.doc(id)
    if (d.dxf) {
      const cut = cutUnder(this.drawing(id, page), box, d.dxf.type)
      if (!cut.ents.size && !cut.blank.size) throw new Error('Pod prostokątem nic nie ma. Kreska musi leżeć w nim w całości, więc obejmij ją z zapasem')
      d.cuts[page].push(cut)
    }
    d.masks[page].push(box)
    return this.state()
  }
  /** all: zdejmij tę samą zasłonę ze wszystkich stron. */
  dropMask(id: string, page: number, i: number, all = false) {
    const d = this.doc(id), box = d.masks[page][i], p = d.pages[page]
    if (!box) return this.state() // podwójne kliknięcie: zasłony już nie ma
    if (p && box[0] <= 0 && box[1] <= 0 && box[2] >= p.w && box[3] >= p.h) d.hand[page] = true // człowiek obejrzał stronę i zdjął pełną zasłonę: jego decyzja jest ostateczna
    d.masks[page].splice(i, 1); d.cuts[page]?.splice(i, 1)
    if (all && !d.dxf) d.masks = d.masks.map((l) => l.filter((b) => !sameBox(b, box)))
    return this.state()
  }
  /** Ta sama zasłona na wszystkich stronach tego samego rozmiaru: logo w nagłówku, tabliczka rysunkowa. */
  repeatMask(id: string, page: number, i: number) {
    const d = this.doc(id), box = d.masks[page][i], { w, h } = d.pages[page]
    if (!box) return this.state()
    d.pages.forEach((p, k) => { if (Math.abs(p.w - w) < 4 && Math.abs(p.h - h) < 4 && !d.masks[k].some((b) => sameBox(b, box))) d.masks[k].push([...box]) })
    return this.state()
  }

  /** Zasłania albo odsłania jedną znalezioną grafikę. all: to samo miejsce na wszystkich stronach. */
  setMark(id: string, page: number, i: number, on: boolean, all = false) {
    const d = this.doc(id), m = d.marks[page]?.[i]
    if (m) for (const l of all ? d.marks : [[m]]) for (const x of l) if (sameBox(x.seed, m.seed, 3)) x.user = on
    return this.state()
  }
  /** Główny wyłącznik: logo, podpisy i pieczątki we wszystkich plikach. */
  setMarks(on: boolean) { this.marksOn = on; for (const d of this.docs) for (const m of d.marks.flat()) m.user = null; return this.state() }

  // ---------- podgląd ----------
  state(): State {
    const r = this.reg
    return {
      mode: r.mode, marksOn: this.marksOn, catOn: { ...r.catOn }, skipped: this.skipped,
      entries: [...r.entries.values()].map((e) => ({ key: e.key, value: e.value, cat: e.cat, token: r.token(e), on: e.on, conf: r.effConf(e), src: e.src, user: e.user, count: e.count, docs: e.docs.size })),
      docs: this.docs.map((d) => ({
        id: d.id, rel: d.rel, kind: d.kind, parent: d.parent, warnings: d.warnings, error: d.error, pages: d.pages.length, images: d.infos.reduce((a, f) => a + f.images.length, 0), marks: d.marks.flat().reduce((a, m): [number, number] => (this.markOn(m) ? [a[0] + 1, a[1]] : [a[0], a[1] + 1]), this.marksOn ? [d.pics, 0] : [0, d.pics]), spaces: d.dxf?.spaces.map((s) => s.label), masks: d.masks.reduce((a, m) => a + m.length, 0), out: d.out, sizes: d.pages.map((p): [number, number] => [p.w, p.h]), todo: [...d.todo, ...d.late.filter((x) => !d.todo.some((y) => y.page === x.page))].sort((a, b) => a.page - b.page),
        segments: d.segments.map((s) => ({ label: s.label, page: s.page, ocr: s.ocr })), found: [...r.entries.values()].filter((e) => e.on && e.docs.has(d.id)).length,
      })),
    }
  }
  /** Wystąpienia do podglądu: najpierw to, co będzie ukryte, potem reszta znalezisk (widoczna, do kliknięcia). */
  private marks(text: string): Span[] {
    const on = this.reg.spans(text, true), rest = this.reg.spans(text).filter(([s, e]) => !on.some(([a, b]) => e > a && s < b))
    return [...on, ...rest].sort((a, b) => a[0] - b[0])
  }
  view(id: string, seg: number): Chunk[] {
    const s = this.doc(id).segments[seg], out: Chunk[] = []
    if (!s) return out
    let last = 0
    for (const [a, b, e] of this.marks(s.text)) { if (a > last) out.push({ t: s.text.slice(last, a) }); out.push({ t: s.text.slice(a, b), key: e.key, on: e.on }); last = b }
    if (last < s.text.length) out.push({ t: s.text.slice(last) })
    return out
  }
  boxes(id: string, page: number): PageView {
    const d = this.doc(id), p = d.pages[page]
    return { marks: (d.marks[page] ?? []).map((m) => ({ box: m.box, on: this.markOn(m), why: m.why, n: d.marks.filter((l) => l.some((x) => sameBox(x.seed, m.seed, 3))).length })), masks: (d.masks[page] ?? []).map((box) => ({ box, n: d.masks.filter((l) => l.some((b) => sameBox(b, box))).length })), boxes: this.marks(p.text).flatMap(([s, e, x]) => rects(p, s, e).map((box) => ({ box, key: x.key, on: x.on, token: this.reg.token(x) }))) }
  }
  private drawn: { key: string; m: DxfModel } | null = null
  /** Rysunek (model albo arkusz) do narysowania na ekranie. */
  drawing(id: string, space: number): DxfModel {
    const key = `${id}|${space}`, x = this.doc(id).dxf!
    if (this.drawn?.key !== key) this.drawn = { key, m: parseDxf(x.src, { block: x.spaces[space].block, ids: true, text: (e) => x.textOf(e)?.t }) }
    return this.drawn.m
  }
  /** Zaznaczenia na rysunku i to, co się zmieni „na gotowo”. */
  look(id: string, space: number): DxfLook {
    const d = this.doc(id), x = d.dxf!, marks: DxfMark[] = [], texts: DxfLook['texts'] = [], cut = this.cut(d)
    for (const [ent, sp] of x.marks((t) => this.marks(t))) {
      const t = x.textOf(ent)!.t
      for (const [s, e, m] of sp) for (let a = s; a < e;) { // znaleziona wartość może przechodzić do następnego wiersza
        const nl = t.indexOf('\n', a), b = nl < 0 || nl > e ? e : nl, from = t.lastIndexOf('\n', a - 1) + 1
        if (b > a) marks.push({ ent, line: t.slice(0, a).split('\n').length - 1, from: a - from, to: b - from, key: m.key, on: m.on, token: this.reg.token(m) })
        a = b + 1
      }
      const on = sp.filter(([, , m]) => m.on)
      if (on.length) texts.push([ent, onText(t, on.map(([s, e, m]) => [s, e, this.reg.token(m)])).split('\n')])
    }
    return { marks, texts, masks: d.masks[space], cut: [...cut.ents, ...cut.blank] }
  }
  private cut = (d: Doc): Cut => ({ ents: new Set(d.cuts.flat().flatMap((c) => [...c.ents])), blank: new Set(d.cuts.flat().flatMap((c) => [...c.blank])) })
  private shown: { id: string; pdf: Pdf } | null = null
  private hide() { this.shown?.pdf.close(); this.shown = null }
  /** Obraz strony o podanej szerokości w pikselach. Plik zostaje otwarty, żeby przewijanie długiego dokumentu nie czytało go za każdym razem od nowa. */
  async image(id: string, page: number, width: number): Promise<{ px: Uint8Array; w: number; h: number }> {
    if (this.shown?.id !== id) { this.hide(); this.shown = { id, pdf: new Pdf(await this.env.pdfium(), this.doc(id).data) } }
    const { px, w, h } = this.shown.pdf.render(page, (72 * width) / this.doc(id).pages[page].w, false, 16e6)
    return { px, w, h }
  }
  /** Tekst strony pod narysowanym prostokątem, żeby można było od razu zaproponować go do ukrycia wszędzie. */
  textAt(id: string, page: number, box: Box): string {
    const p = this.doc(id).pages[page]
    return [...p.text].length ? p.text.split('').filter((c, i) => { const b = boxAt(p, i); return b ? inside(b, box) : c === ' ' || c === '\n' }).join('').replace(/\s+/g, ' ').trim() : ''
  }

  // ---------- zapis ----------
  /** Nazwa pliku po podmianie. Podkreślenie w nazwie działa jak spacja („Jan_Kowalski.pdf”). */
  private rename(n: string): string {
    // numer umowy 12/BUD/2026 w nazwie pliku bywa zapisany z kreską, bo ukośnika system nie dopuszcza
    for (const e of this.reg.entries.values()) if (e.on && e.value.includes('/') && e.value.length > 4) n = n.replace(new RegExp(`(?<![\\p{L}\\p{N}])${e.value.split('/').map((x) => x.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')).join('[-_. ]')}(?![\\p{L}\\p{N}])`, 'giu'), this.reg.token(e))
    const sp = this.reg.spans(n.replace(/_/g, ' '), true, true)
    let out = '', last = 0
    for (const [a, b, e] of sp) { out += n.slice(last, a) + this.reg.token(e); last = b }
    return (out + n.slice(last)).replace(/[<>:"|?*\\]/g, '_')
  }
  async export(opt: { noImages: boolean; txt: boolean }): Promise<Result> {
    const out = new Map<Doc, Result['files']>(), used = new Set<string>(), names = new Map(this.docs.map((d) => [d, d.error ? '' : this.stem(d, used)])) // nazwy z góry, żeby nie zależały od tego, który plik skończy pierwszy
    this.hide()
    await this.line(this.docs, async (d) => {
      d.out = undefined
      if (this.stopAll) d.out = { status: 'BŁĄD', name: '', n: 0, issues: ['Zapis przerwany, zanim przyszła kolej na ten plik'], missed: [] }
      else if (d.error) d.out = { status: 'BŁĄD', name: '', n: 0, issues: [d.error], missed: [] }
      else try { out.set(d, await this.exportDoc(d, opt, names.get(d)!)) } catch (e) { console.warn(e); d.out = { status: 'BŁĄD', name: '', n: 0, issues: ['Błąd zapisu: ' + errText(e)], missed: [] } }
    })
    return { files: this.docs.flatMap((d) => out.get(d) ?? []), key: this.keyCsv(), report: this.reportCsv(), state: this.state() }
  }
  /** Nazwa kopii bez rozszerzenia, inna dla każdego pliku. */
  private stem(d: Doc, used: Set<string>): string {
    const parts = d.rel.split(' › '), base = this.rename(parts[0]).replace(/\.[^./]+$/, '')
    const stem = this.clean(parts.length > 1 ? `${base}__zal_${parts.slice(1).map((x) => this.rename(x).replace(/\.[^./]+$/, '').replace(/\//g, '_')).join('__')}` : base, '_', true)
    let name = stem
    for (let k = 2; used.has(name.toLowerCase()); k++) name = `${stem}_${k}`
    used.add(name.toLowerCase())
    return name
  }
  private async exportDoc(d: Doc, opt: { noImages: boolean; txt: boolean }, name: string): Promise<Result['files']> {
    const ext = d.kind === 'pdf' ? '.pdf' : d.kind === 'docx' ? '.docx' : d.kind === 'dxf' ? '.dxf' : '.txt'

    const issues: string[] = [], out: Result['files'] = [], put = (file: string, data: Uint8Array | string) => out.push({ name: file, data: typeof data === 'string' ? new TextEncoder().encode(data) : data })
    const plain = () => d.segments.filter((s) => !s.weak && !/^(Metadane|Właściwości|Nazwa pliku|Autorzy)/.test(s.label)).map((s) => `=== ${s.label} ===\n${this.reg.replace(s.text).text}`).join('\n\n')
    const left = (sp: Span[]) => { const t = [...new Set(sp.map(([, , e]) => this.reg.token(e)))]; return t.slice(0, 8).join(', ') + (t.length > 8 ? '…' : '') }
    /** Sam tekst zamiast pliku w oryginalnym formacie: ostatnia deska ratunku, żeby dokument nie przepadł. */
    const only = (why: string) => { out.length = 0; issues.unshift(`${why} Dlatego w kopii jest sam tekst (.txt), bez układu i obrazów.`); put(`${name}.txt`, plain()) }
    let n = 0, check = ''
    d.late = []
    try {
      if (d.kind === 'pdf') {
        const r = await this.exportPdf(d, opt.noImages, issues)
        n = r.n; check = r.text; put(name + ext, r.data)
        if (opt.txt) put(`${name} (tekst).txt`, r.pages.map((t, i) => `=== Strona ${i + 1} ===\n${t}`).join('\n\n'))
      } else if (d.kind === 'docx') {
        let r = writeDocx(d.data, this.reg, opt.noImages, this.marksOn), sp: Span[] = []
        n = r.n; issues.push(...r.issues)
        for (let k = 0; k < 3; k++) { check = docxText(r.data); sp = this.reg.spans(blank(check), true); if (!sp.length) break; r = writeDocx(r.data.buffer as ArrayBuffer, this.reg, opt.noImages) }
        if (sp.length) only(`Pliku Worda nie udało się oczyścić do końca, zostawało w nim: ${left(sp)}.`)
        else { put(name + ext, r.data); if (opt.txt) put(`${name} (tekst).txt`, plain()) }
      } else if (d.dxf) {
        const r = d.dxf.write(this.reg, this.cut(d)), back = new DxfFile(r.data.buffer as ArrayBuffer), sp = back.left(this.reg, blank) // gotowy plik czytamy od nowa, tak jak zrobi to CAD
        n = r.n + d.masks.flat().length; check = back.segments.map((s) => s.text).join('\n\n')
        const again = sp.length || this.reg.spans(blank(check), true).length ? back.write(this.reg) : null, last = again ? new DxfFile(again.data.buffer as ArrayBuffer) : back, rest = again ? last.left(this.reg, blank) : []
        check = last.segments.map((s) => s.text).join('\n\n')
        if (rest.length) only(`Rysunku nie udało się oczyścić do końca, zostawało w nim: ${left(rest)}.`)
        else { put(name + ext, (again ?? r).data); if (opt.txt) put(`${name} (tekst).txt`, last.segments.filter((s) => s.parts).map((s) => `=== ${s.label} ===\n${s.text}`).join('\n\n')) }
      } else {
        const r = this.reg.replace(d.mail ? `${d.mail.head}\n\n${d.mail.body}` : d.segments[0].text)
        n = r.n
        const att = this.docs.filter((x) => x.parent === d.id).map((x) => '- ' + this.rename(x.rel.split(' › ').at(-1)!))
        put(name + ext, r.text + (att.length ? `\n\nZałączniki (osobne pliki):\n${att.join('\n')}` : ''))
      }
    } catch (e) { console.warn(e); check = ''; only(errText(e) === HALTED ? 'Zapis tego pliku przerwano na Twoją prośbę.' : `Nie udało się zapisać pliku: ${errText(e)}.`) }
    // KONTROLA: czytamy gotowe pliki jeszcze raz i szukamy w nich wszystkiego, co miało zniknąć
    for (const f of out) if (f.name.endsWith('.txt')) { const t = this.clean(new TextDecoder().decode(f.data)); f.data = new TextEncoder().encode(t); check += '\n' + t }
    check = blank(check)
    const strict = new Set(this.reg.spans(check, true).map(([a]) => a)), small = this.reg.spans(check, true, true).filter(([a]) => !strict.has(a))
    if (small.length) issues.push(`Wartości ukryte jako ${left(small)} występują też małą literą (${small.length}). To zwykłe słowa, np. „mróz”, albo nazwisko wpisane małymi literami.`)
    const missed = scanMissed(check).filter((m) => !this.reg.entries.has(m.value.replace(/\s+/g, ' ').trim().toLowerCase()))
    issues.push(...d.warnings.filter((w) => !(opt.noImages && w.includes('zawiera obrazy większe')))) // obrazy usunięte, więc uwaga o nich jest nieaktualna
    d.out = { status: missed.length || issues.length || d.late.length || d.todo.length ? 'SPRAWDŹ' : 'OK', name: out[0].name, n, issues, missed }
    return out
  }
  /** Ostatnie sito dla samego tekstu. Wartość mogła powstać dopiero po podmianie, np. „Jan [FIRMA_1] Kowalski”. */
  private clean(t: string, mark = HIDDEN, anyCase = false): string {
    for (let k = 0; k < 5; k++) {
      const sp = this.reg.spans(anyCase ? blank(t).replace(/_/g, ' ') : blank(t), true, anyCase)
      if (!sp.length) break
      t = onText(t, sp.map(([s, e]) => [s, e, mark]))
    }
    return t
  }
  /** To samo dla warstwy tekstu strony PDF: wyraz, który jeszcze coś zdradza, znika z tekstu i z obrazu. */
  private tidy(r: { runs: Run[]; black: Box[] }) {
    for (let k = 0; k < 5; k++) {
      const sp = this.reg.spans(blank(runsText(r.runs)), true)
      if (!sp.length) return
      let at = 0
      for (const x of r.runs) { const a = at; at += x.t.length; if (!x.token && x.t.trim() && sp.some(([s, e]) => s < at && e > a)) { x.t = HIDDEN; x.token = true; if (x.box) r.black.push(x.box) } }
    }
    r.runs = []
  }
  /** Skan po zaczernieniu czytamy drugi raz, bo za pierwszym OCR mógł coś przeoczyć. Wynik pamiętamy: kolejny zapis bez zmian na stronie nie czyta jej od nowa. */
  private async reread(d: Doc, i: number, black: Box[], many: number): Promise<Again> {
    const { w, h, px, sure } = d.pages[i], key = JSON.stringify(black.map((b) => b.map(Math.round))), old = d.again[i]
    if (old?.key === key) return old
    const a: Again = { key, extra: [], bad: false, missed: false }
    for (let round = 0; round < 2; round++) {
      let text: PageText
      try { text = await this.crew.ask(this.who(d), 'again', i, { w, h, px, sure }, [...black, ...a.extra], this.par(many)) } catch { if (d.halt.signal.aborted) return { ...a, missed: true }; a.bad = true; break }
      const sp = this.reg.spans(text.text, true)
      if (!sp.length) break
      for (const [s, e] of sp) a.extra.push(...rects(text, s, e))
    }
    return (d.again[i] = a)
  }
  private async exportPdf(d: Doc, noImages: boolean, issues: string[]) {
    const plan = d.pages.map((p, i) => pageRuns(p, this.reg, this.covers(d, i))), late = (page: number, why: string) => { d.late.push({ page, why }) }, total = d.pages.length
    const whole = (i: number) => { const p = d.pages[i]; return plan[i].black.some((b) => b[0] <= 0 && b[1] <= 0 && b[2] >= p.w && b[3] >= p.h) }
    const scans = this.env.ocr ? d.pages.flatMap((p, i) => (p.ocr && !d.hand[i] && !whole(i) ? [i] : [])) : [], share = scans.length / (scans.length + total * 0.06) // jaka część czasu to drugie czytanie skanów
    let n = 0, done = 0
    const step = () => this.at(d, `sprawdzam skany po zaczernieniu, gotowe strony ${done} z ${scans.length}`, (share * done) / scans.length)
    if (scans.length) step()
    await this.pool(scans, this.crew.size, async (i) => {
      const p = d.pages[i], r = plan[i], a = await this.reread(d, i, r.black, scans.length)
      r.black.push(...a.extra)
      r.runs = r.runs.filter((x) => x.token || !x.box || !a.extra.some((b) => inside(x.box!, b)))
      if (a.bad) { d.masks[i].push([0, 0, p.w, p.h]); r.black.push([0, 0, p.w, p.h]); r.runs = []; late(i, 'nie udało się jej sprawdzić po zasłonięciu, więc jest zasłonięta w całości') }
      else if (a.missed) late(i, 'przerwano drugi odczyt skanu, więc obejrzyj ją dokładniej')
      else if (a.extra.length) late(i, 'drugi odczyt skanu znalazł coś jeszcze i to zasłonił')
      done++; step()
    })
    if (d.halt.signal.aborted && !this.stopAll) d.halt = new AbortController() // „nie czekaj” dotyczyło drugiego czytania, a nie samego zapisu
    for (const [i, r] of plan.entries()) { n += r.n + this.covers(d, i).length; this.tidy(r); if (r.lost.length) late(i, `nie wiadomo, gdzie dokładnie leży ${r.lost.join(', ')}`) }
    const sheets: Sheet[] = new Array(total), bare = new Set<number>() // strony, które oddamy bez warstwy tekstu
    let ready = 0
    const write = async (l: number[]) => {
      if (d.halt.signal.aborted) throw new Error(HALTED)
      const jobs = l.map((i) => ({ i, runs: bare.has(i) ? [] : plan[i].runs, black: plan[i].black, grey: noImages ? d.infos[i].images.filter((b) => !(d.pages[i].ocr && (b[2] - b[0]) * (b[3] - b[1]) > 0.5 * d.pages[i].w * d.pages[i].h)) : [] }))
      const out = await this.crew.ask(this.who(d), 'write', jobs, l.map((i) => [d.pages[i].w, d.pages[i].h]))
      l.forEach((i, k) => { sheets[i] = out[k].sheet; if (!out[k].drawn && !bare.has(i)) late(i, 'zabrakło pamięci, żeby ją narysować, więc w kopii jest pusta') })
      ready += l.length; this.at(d, `zapisuję strony, gotowe ${Math.min(ready, total)} z ${total}`, share + ((1 - share) * 0.95 * Math.min(ready, total)) / total)
    }
    const big = (i: number) => d.pages[i].w * d.pages[i].h > 7.5e5
    await this.pool(portions(total, 4, big), this.crew.size, write)
    for (let turn = 0; ; turn++) {
      const w = new PdfOut()
      await w.start()
      d.pages.forEach((p, i) => w.add(p.w, p.h, sheets[i]))
      const data = w.end(), text = await this.crew.ask({ rank: d.rank, key: 'gotowa', data: data.buffer as ArrayBuffer, once: true }, 'texts')
      const bad = text.flatMap((t, i) => (!bare.has(i) && this.reg.spans(blank(t), true).length ? [i] : []))
      if (!bad.length) return { data, n, pages: plan.map((r, i) => (bare.has(i) ? '' : runsText(r.runs))), text: text.join('\n') }
      for (const i of bad) { bare.add(i); late(i, 'zapisana bez tekstu do zaznaczania, bo kontrola znalazła w nim resztki') }
      if (turn === 0) issues.push('Część stron zapisano bez warstwy tekstu. Obraz tych stron jest w kopii.')
      for (const i of bad) await write([i])
    }
  }

  /** KLUCZ: znacznik i prawdziwa wartość. Kto go ma, ten odtworzy dane, więc nie wolno go nigdzie wysyłać. */
  private keyCsv = () => csv([['znacznik', 'kategoria', 'wartosc_oryginalna', 'ukryto'], ...[...this.reg.entries.values()].map((e) => [this.reg.token(e), CATEGORIES[e.cat], e.value, e.on ? 'tak' : 'NIE']).sort((a, b) => a[0].localeCompare(b[0], 'pl', { numeric: true }))])
  /** Raport bez oryginalnych wartości: może leżeć obok plików. */
  private reportCsv = () => csv([
    ['plik_wynikowy', 'status', 'liczba_podmian', 'uwagi', 'mozliwe_pominiecia'],
    ...this.docs.map((d) => [d.out?.name || this.rename(d.rel), d.out?.status ?? '', d.out?.n ?? 0, (d.out?.issues ?? []).join(' | '), [...new Set(d.out?.missed.map((m) => CATEGORIES[m.cat]))].join(', ')]),
    ...this.skipped.map((s) => [this.rename(s.rel), s.own ? 'ODZNACZONY' : 'POMINIĘTY', 0, s.why, '']),
  ])
}
