// Paczka dokumentów: wczytanie, analiza, podgląd, zapis z obowiązkową kontrolą wyniku.
// Zasada: jeśli w gotowym pliku zostało cokolwiek, co miało być ukryte, plik NIE jest oddawany.
import type { WrappedPdfiumModule } from '@embedpdf/pdfium'
import { parseDxf, type DxfModel } from '../dxf'
import { CATEGORIES, Detector, INSTITUTION, LEGAL, scanMissed, upFirst, type Cat, type Finding, type Lists, type Source } from './detect'
import { DxfFile, onText, type Cut, type Role } from './dxf-file'
import { cutUnder } from './dxf-view'
import { extOf, KINDS, why, type Kind } from './kinds'
import { STOP_CAP } from './lists'
import { mailSegments, readMail, readText, type Mail } from './mail'
import type { Nlp } from './nlp'
import { addOcr, inside, needsOcr, OCR_DPI, Pdf, rects, type Box, type Ocr, type PageInfo, type PageText } from './pdf-read'
import { pageRuns, paint, PdfOut, runsText, type Jpeg } from './pdf-write'
import { fold, Registry, similar, type Entry, type Mode, type Span } from './registry'
import { docxText, readDocx, writeDocx, type Segment } from './word'

export interface Env { nlp: Nlp | null; pdfium: () => Promise<WrappedPdfiumModule>; ocr?: Ocr; ocrJobs?: number; jpeg?: Jpeg; lists?: Lists; progress?: (msg: string, done: number, total: number) => void }
export interface InFile { rel: string; data: ArrayBuffer }
/** Plik bez kopii i powód. own: odznaczony przez użytkownika. */
export interface Left { rel: string; why: string; own?: boolean }
export type Status = 'OK' | 'SPRAWDŹ' | 'BŁĄD'
export interface Out { status: Status; name: string; n: number; issues: string[]; missed: { cat: Cat; value: string }[] }
interface Doc { id: string; rel: string; kind: Kind; parent?: string; data: ArrayBuffer; segments: Segment[]; warnings: string[]; error: string; pages: PageText[]; infos: PageInfo[]; masks: Box[][]; mail?: Mail; dxf?: DxfFile; cuts: Cut[][]; out?: Out }

export interface EntryView { key: string; value: string; cat: Cat; token: string; on: boolean; conf: number; src: Source; user: boolean | null; count: number; docs: number }
export interface DocView { id: string; rel: string; kind: Kind; parent?: string; warnings: string[]; error: string; segments: { label: string; page?: number; ocr?: boolean }[]; pages: number; spaces?: string[]; masks: number; found: number; out?: Out }
export interface State { entries: EntryView[]; docs: DocView[]; skipped: Left[]; mode: Mode; catOn: Record<Cat, boolean> }
export interface Chunk { t: string; key?: string; on?: boolean }
/** Znaleziony fragment na rysunku: numer napisu, wiersz i znaki od-do. */
export interface DxfMark { ent: number; line: number; from: number; to: number; key: string; on: boolean; token: string }
export interface DxfLook { marks: DxfMark[]; masks: Box[]; texts: [number, string[]][]; cut: number[] }
export interface PageBox { box: Box; key: string; on: boolean; token: string }
export interface Result { files: { name: string; data: Uint8Array }[]; key: string; report: string; state: State }

const TOKEN = /\[(?:[A-Z_]+_\d+|UKRYTE)\]/g
const blank = (s: string) => s.replace(TOKEN, (m) => ' '.repeat(m.length)) // znacznik [KWOTA_10] nie jest pozostałością liczby 10
const COMPANYISH = /(?<![\p{L}])(biuro|firma|sekretariat|kancelaria|pracownia|studio|projekt\p{L}*|office|info|kontakt|zesp[óo]ł|dzia[łl]|sp\.|s\.a\.|group|team|support|serwis|urz[ąę]d|starostwo|gmina)(?![\p{L}])/iu
const HALTED = 'Przerwano na Twoją prośbę'
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/(['"])[^'"]*[\\/][^'"]*\1/g, "'…'").slice(0, 200)
/** Wiersz CSV dla Excela. Znak = lub @ na początku Excel wziąłby za formułę. */
const csv = (rows: (string | number)[][]) => '\ufeff' + rows.map((r) => r.map((x) => { const s = String(x); return `"${(/^[=@\t]/.test(s) ? "'" + s : s).replace(/"/g, '""')}"` }).join(';')).join('\r\n') + '\r\n'

export class Batch {
  private env: Env; private det: Detector
  reg: Registry; docs: Doc[] = []; skipped: Left[] = []
  constructor(env: Env) { this.env = env; this.det = new Detector(env.nlp, env.lists); this.reg = new Registry(this.det.lemma) }
  // ---------- postęp i przerywanie ----------
  private stopAll = false; private halt = new AbortController(); private turn = ''
  /** „Nie czekaj na ten plik” albo „Zakończ”. Działa od razu, także w trakcie czytania strony. To, co już przeczytane, zostaje. */
  interrupt(all: boolean) { if (all) this.stopAll = true; this.halt.abort() }
  private say(msg: string, done: number, total: number) { this.env.progress?.(this.turn + msg, done, total) }
  private next(rel: string, k: number, of: number) { this.halt = new AbortController(); this.turn = of > 1 ? `Plik ${k} z ${of}: ` : ''; this.say(rel, 0, 0) }
  /** Oddaje na chwilę sterowanie, żeby dotarło kliknięcie „Zakończ”. */
  private async breathe() { await new Promise((r) => setTimeout(r)); if (this.halt.signal.aborted) throw new Error(HALTED) }
  private doc = (id: string) => this.docs.find((d) => d.id === id)!

  // ---------- wczytanie i analiza ----------
  async add(files: InFile[], left: Left[] = []): Promise<State> {
    let k = 0
    const now = new Set([...files, ...left].map((x) => x.rel)) // plik dodany drugi raz: liczy się nowa decyzja
    this.skipped = [...this.skipped.filter((x) => !now.has(x.rel)), ...left]
    this.stopAll = false
    for (const f of files) {
      if (this.stopAll) { this.skipped.push({ rel: f.rel, why: 'przerwano, zanim przyszła na niego kolej. Dodaj go jeszcze raz' }); continue }
      this.next(f.rel, ++k, files.length)
      if (!KINDS[extOf(f.rel)]) { this.skipped.push({ rel: f.rel, why: why(f.rel) }); continue }
      await this.addFile(f.rel, f.data)
    }
    this.turn = ''; this.say('Szukam odmian nazwisk', 0, 0)
    this.inflections()
    this.reg.refresh(); this.recount()
    return this.state()
  }
  private async addFile(rel: string, data: ArrayBuffer, parent?: string) {
    const d: Doc = { id: 'd' + (this.docs.length + 1), rel, kind: KINDS[extOf(rel)], parent, data, segments: [], warnings: [], error: '', pages: [], infos: [], masks: [], cuts: [] }
    this.docs.push(d)
    try {
      if (d.kind === 'pdf') await this.readPdf(d)
      else if (d.kind === 'docx') { const r = readDocx(data); d.segments = r.segments; d.warnings = r.warnings }
      else if (d.kind === 'dxf') this.readDxf(d)
      else if (d.kind === 'eml') { d.mail = await readMail(data); d.segments = mailSegments(d.mail); d.warnings = d.mail.warnings }
      else d.segments = [{ label: 'Treść', text: readText(data) }]
    } catch (e) { d.error = errText(e); d.pages = []; d.masks = []; d.segments = []; console.warn('Anonimizator: nie odczytano pliku', e) }
    // nazwa pliku i folderów też bywa daną osobową („Kowalski_umowa.pdf”)
    d.segments.push({ label: 'Nazwa pliku i folderów', text: rel.replace(/\.[^.]+$/, '').replace(/[_\\/›]+/g, ' / ') })
    const weak = d.segments.filter((s) => s.weak).map((s) => fold(s.text).t)
    const all = d.segments.map((s) => (s.weak ? '' : fold(s.text).t)), scan = d.segments.flatMap((s, i) => (s.ocr ? [all[i]] : []))
    for (const f of [...this.det.detect(all.join('\n\n'), { rows: d.kind === 'dxf' }), ...(scan.length ? this.det.detect(scan.join('\n\n'), { ocr: true }) : []), ...(weak.length ? this.det.detect(weak.join('\n\n'), { rules: true, rows: true }) : [])]) this.reg.add(f, d.id)
    for (const x of d.dxf?.roles ?? []) { const f = this.role(x); if (f) this.reg.add(f, d.id) }
    for (const n of d.mail?.people ?? []) this.reg.add(this.headerPerson(n), d.id)
    for (const a of d.mail?.files ?? []) {
      const r = `${rel} › ${a.name}`
      if (KINDS[extOf(a.name)]) await this.addFile(r, a.data, d.id)
      else this.skipped.push({ rel: r, why: 'załącznik maila: ' + why(a.name) })
    }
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
    const pdf = new Pdf(await this.env.pdfium(), d.data)
    try {
      const raw: (PageText & { bad: number })[] = [], ocr: number[] = [], cad: number[] = [], blind: number[] = []
      let images = 0
      for (let i = 0; i < pdf.pages; i++) {
        this.say(`${d.rel}: strona ${i + 1} z ${pdf.pages}`, i, pdf.pages); await this.breathe()
        const t = pdf.text(i), f = pdf.info(i)
        raw.push(t); d.infos.push(f); images += f.images.length
        if (needsOcr(t, f)) (this.env.ocr ? ocr : blind).push(i)
        if (t.text.trim().length < 200 && f.paths > 800) cad.push(i)
      }
      d.pages = raw.map(({ bad: _b, ...p }) => { void _b; return p })
      let done = 0
      const unread: number[] = [], rough: number[] = [], step = () => this.say(`${d.rel}: czytam skan, gotowe strony ${done} z ${ocr.length}`, done, ocr.length)
      if (ocr.length) step()
      await this.pool(ocr, async (i) => {
        // Za drugim razem w mniejszej rozdzielczości: szybciej i oszczędniej dla pamięci. Gdy i to zawiedzie, strona zostaje cała zasłonięta.
        for (const px of unread.length < 3 ? [undefined, 4e6] : [undefined]) {
          if (this.halt.signal.aborted) break
          try { d.pages[i] = { ...await addOcr(raw[i], pdf.render(i, OCR_DPI, true, px), this.env.ocr!, this.halt.signal), px }; if (px) rough.push(i); break } catch (e) { console.warn(`Anonimizator: strona ${i + 1}, próba ${px ? 2 : 1}`, e) }
        }
        if (!d.pages[i].ocr) unread.push(i)
        done++; step()
      })
      if (unread.length === pdf.pages) throw new Error(this.halt.signal.aborted ? HALTED : 'Nie udało się przeczytać żadnej strony tego skanu')
      d.masks = d.pages.map((p, i) => (unread.includes(i) ? [[0, 0, p.w, p.h]] : []))
      d.segments = d.pages.map((p, i) => ({ label: `Strona ${i + 1}`, text: p.text, page: i, ocr: p.ocr }))
      const meta = pdf.meta(), pl = (a: number[]) => a.slice(0, 12).map((i) => i + 1).join(', ') + (a.length > 12 ? '…' : '')
      if (meta.length) d.segments.push({ label: 'Metadane (zostaną usunięte)', text: meta.join('\n') })
      if (unread.length) d.warnings.push(`Nie przeczytano stron: ${pl(unread.sort((a, b) => a - b))}. Program nie wie, co na nich jest, więc są w całości zasłonięte. Jeśli taka strona jest Ci potrzebna, obejrzyj ją w podglądzie, zdejmij zasłonę krzyżykiem i sam zasłoń na niej dane prostokątem.`)
      if (rough.length) d.warnings.push(`Strony ${pl(rough.sort((a, b) => a - b))} są trudne do odczytania. Udało się dopiero w niższej jakości, więc sprawdź je słowo po słowie albo zasłoń.`)
      if (ocr.length > unread.length) d.warnings.push(`Strony ${pl(ocr.filter((i) => !unread.includes(i)))} odczytano z obrazu (OCR). Program myli przy tym znaki, więc przejrzyj je szczególnie dokładnie. Podpisów odręcznych i pieczątek nie czyta: zasłoń je prostokątem na podglądzie strony.`)
      if (blind.length) d.warnings.push(`Strony ${pl(blind)} to obraz bez tekstu. Ich treść nie została sprawdzona.`)
      if (cad.length) d.warnings.push(`Strony ${pl(cad)} wyglądają na rysunek z tekstem zamienionym na linie. Tabliczkę rysunkową sprawdź i zasłoń ręcznie.`)
      if (images && ocr.length < pdf.pages) d.warnings.push(`PDF zawiera obrazy (${images}): mogą to być podpisy, pieczątki albo logo. Zasłoń je na podglądzie strony albo zaznacz „Usuń obrazy”.`)
      if (pdf.attachments) d.warnings.push(`PDF ma załączniki w środku (${pdf.attachments}). Nie trafią do wyniku.`)
      if (!d.pages.some((p) => p.text.trim().length >= 2)) d.error = 'W pliku nie ma tekstu, a z obrazu nic nie udało się odczytać'
    } finally { pdf.close() }
  }
  /** Wykonuje zadania po kilka naraz (tyle, ilu jest czytników OCR). */
  private async pool<T>(items: T[], fn: (x: T) => Promise<void>) {
    const q = [...items]
    // przy błędzie czekamy, aż skończą pozostali: inaczej czytaliby z pliku, który jest już zamknięty
    const r = await Promise.allSettled(Array.from({ length: Math.min(q.length, this.env.ocrJobs ?? 1) }, async () => { try { for (let x = q.shift(); x !== undefined; x = q.shift()) await fn(x) } catch (e) { q.length = 0; throw e } }))
    for (const x of r) if (x.status === 'rejected') throw x.reason
  }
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
    const loose = (text: string) => { const t = fold(text).t, sp = this.reg.spans(t, true); return [...t.matchAll(word)].filter((m) => !sp.some(([a, b]) => m.index >= a && m.index < b)).map((m) => m[0]) } // tylko wyrazy, których nic jeszcze nie zasłania
    // model bierze czasem samą nazwę firmy za osobę albo miejsce: wtedy dostaje znacznik tej firmy
    const firmOf = (e: Entry) => (e.words.length === 1 ? by.get(e.key.slice(0, 3))?.find(([n, f]) => f.cat === 'FIRMA' && same(e.key, n, f))?.[1] : undefined)
    const all = [...this.reg.entries.values()]
    for (const e of all.filter((x) => x.cat !== 'FIRMA' && x.src === 'model' && x.conf <= 2 && all.every((y) => y.group !== x.group || firmOf(y)))) { const f = firmOf(e); if (f) this.reg.attach(e.value, f) }
    for (const d of this.docs) {
      for (const [core, e] of firms) if (d.segments.some((s) => fold(s.text).t.replace(/\s+/g, ' ').toLowerCase().includes(core.toLowerCase()))) this.reg.attach(core, e, d.id)
      // nazwy warstw i bloków bywają pisane małymi literami („kowalski_opisy”), a część z nich jest poza przeglądem, bo wygląda na nazwy techniczne
      const hidden = d.dxf ? [d.dxf.quiet, ...d.segments.filter((s) => s.weak).map((s) => s.text)].join('\n').toLowerCase().match(/\p{L}{4,}(?:-\p{L}+)?/gu) ?? [] : []
      for (const w of new Set([...d.segments.flatMap((s) => loose(s.text)), ...loose(d.dxf?.quiet ?? ''), ...hidden.filter((w) => by.get(w.slice(0, 3))?.some(([n]) => n === w)).map(upFirst)])) {
        const l = w.toLowerCase(), old = this.reg.entries.get(l)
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
  dropMask(id: string, page: number, i: number) { const d = this.doc(id); d.masks[page].splice(i, 1); d.cuts[page]?.splice(i, 1); return this.state() }

  // ---------- podgląd ----------
  state(): State {
    const r = this.reg
    return {
      mode: r.mode, catOn: { ...r.catOn }, skipped: this.skipped,
      entries: [...r.entries.values()].map((e) => ({ key: e.key, value: e.value, cat: e.cat, token: r.token(e), on: e.on, conf: r.effConf(e), src: e.src, user: e.user, count: e.count, docs: e.docs.size })),
      docs: this.docs.map((d) => ({
        id: d.id, rel: d.rel, kind: d.kind, parent: d.parent, warnings: d.warnings, error: d.error, pages: d.pages.length, spaces: d.dxf?.spaces.map((s) => s.label), masks: d.masks.reduce((a, m) => a + m.length, 0), out: d.out,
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
  boxes(id: string, page: number): { boxes: PageBox[]; masks: Box[] } {
    const d = this.doc(id), p = d.pages[page]
    return { masks: d.masks[page] ?? [], boxes: this.marks(p.text).flatMap(([s, e, x]) => rects(p, s, e).map((box) => ({ box, key: x.key, on: x.on, token: this.reg.token(x) }))) }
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
  async image(id: string, page: number): Promise<{ px: Uint8Array; w: number; h: number; pw: number; ph: number }> {
    const d = this.doc(id), pdf = new Pdf(await this.env.pdfium(), d.data)
    try { const r = pdf.render(page, 144, false, 4e6); return { px: r.px, w: r.w, h: r.h, pw: d.pages[page].w, ph: d.pages[page].h } } finally { pdf.close() }
  }
  /** Tekst strony pod narysowanym prostokątem, żeby można było od razu zaproponować go do ukrycia wszędzie. */
  textAt(id: string, page: number, box: Box): string {
    const p = this.doc(id).pages[page]
    return [...p.text].length ? p.text.split('').filter((c, i) => (p.boxes[i] ? inside(p.boxes[i]!, box) : c === ' ' || c === '\n')).join('').replace(/\s+/g, ' ').trim() : ''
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
    const files: Result['files'] = [], used = new Set<string>()
    let k = 0
    this.stopAll = false
    for (const d of this.docs) {
      this.next(d.rel, ++k, this.docs.length)
      d.out = undefined
      if (this.stopAll) { d.out = { status: 'BŁĄD', name: '', n: 0, issues: ['Zapis przerwany, zanim przyszła kolej na ten plik'], missed: [] }; continue }
      await this.breathe().catch(() => {})
      if (d.error) { d.out = { status: 'BŁĄD', name: '', n: 0, issues: [d.error], missed: [] }; continue }
      try { files.push(...await this.exportDoc(d, opt, used)) } catch (e) { console.warn(e); d.out = { status: 'BŁĄD', name: '', n: 0, issues: ['Błąd zapisu: ' + errText(e)], missed: [] } }
    }
    return { files, key: this.keyCsv(), report: this.reportCsv(), state: this.state() }
  }
  private async exportDoc(d: Doc, opt: { noImages: boolean; txt: boolean }, used: Set<string>): Promise<Result['files']> {
    const parts = d.rel.split(' › '), base = this.rename(parts[0]).replace(/\.[^./]+$/, '')
    const stem = parts.length > 1 ? `${base}__zal_${parts.slice(1).map((x) => this.rename(x).replace(/\.[^./]+$/, '').replace(/\//g, '_')).join('__')}` : base
    const ext = d.kind === 'pdf' ? '.pdf' : d.kind === 'docx' ? '.docx' : d.kind === 'dxf' ? '.dxf' : '.txt'
    let name = stem
    for (let k = 2; used.has(name.toLowerCase()); k++) name = `${stem}_${k}`
    used.add(name.toLowerCase())

    const issues: string[] = [], out: Result['files'] = [], rep = (t: string) => this.reg.replace(t)
    let n = 0, check = ''
    let left: Span[] = []
    if (d.kind === 'pdf') {
      const r = await this.exportPdf(d, opt.noImages, issues)
      n = r.n; left = r.left; check = r.text
      out.push({ name: name + ext, data: r.data })
      if (opt.txt) out.push({ name: `${name} (tekst).txt`, data: new TextEncoder().encode(r.pages.map((t, i) => `=== Strona ${i + 1} ===\n${t}`).join('\n\n')) })
    } else if (d.kind === 'docx') {
      const r = writeDocx(d.data, this.reg, opt.noImages)
      n = r.n; issues.push(...r.issues); check = docxText(r.data)
      out.push({ name: name + ext, data: r.data })
      if (opt.txt) out.push({ name: `${name} (tekst).txt`, data: new TextEncoder().encode(d.segments.filter((s) => !/^(Metadane|Nazwa pliku|Autorzy)/.test(s.label)).map((s) => `=== ${s.label} ===\n${rep(s.text).text}`).join('\n\n')) })
    } else if (d.dxf) {
      const r = d.dxf.write(this.reg, this.cut(d)), back = new DxfFile(r.data.buffer as ArrayBuffer) // gotowy plik czytamy od nowa, tak jak zrobi to CAD
      n = r.n + d.masks.flat().length; left = back.left(this.reg, blank); check = back.segments.map((s) => s.text).join('\n\n')
      out.push({ name: name + ext, data: r.data })
      if (opt.txt) out.push({ name: `${name} (tekst).txt`, data: new TextEncoder().encode(back.segments.filter((s) => s.parts).map((s) => `=== ${s.label} ===\n${s.text}`).join('\n\n')) })
    } else {
      const src = d.mail ? `${d.mail.head}\n\n${d.mail.body}` : d.segments[0].text, r = rep(src)
      n = r.n
      const att = this.docs.filter((x) => x.parent === d.id).map((x) => '- ' + this.rename(x.rel.split(' › ').at(-1)!))
      out.push({ name: name + ext, data: new TextEncoder().encode(r.text + (att.length ? `\n\nZałączniki (osobne pliki):\n${att.join('\n')}` : '')) })
    }
    // KONTROLA: czytamy gotowe pliki jeszcze raz i szukamy w nich wszystkiego, co miało zniknąć
    for (const f of out) if (f.name.endsWith('.txt')) check += '\n' + new TextDecoder().decode(f.data)
    check = blank(check)
    left = [...left, ...this.reg.spans(check, true), ...this.reg.spans(blank(name).replace(/_/g, ' '), true, true)]
    const strict = new Set(this.reg.spans(check, true).map(([a]) => a)), small = this.reg.spans(check, true, true).filter(([a]) => !strict.has(a))
    const toks = (s: Span[]) => { const t = [...new Set(s.map(([, , e]) => this.reg.token(e)))]; return t.slice(0, 8).join(', ') + (t.length > 8 ? '…' : '') }
    if (small.length) issues.push(`Wartości ukryte jako ${toks(small)} występują też małą literą (${small.length}). To zwykłe słowa, np. „mróz”, albo nazwisko wpisane małymi literami.`)
    const missed = scanMissed(check).filter((m) => !this.reg.entries.has(m.value.replace(/\s+/g, ' ').trim().toLowerCase()))
    if (left.length) {
      issues.unshift(`W gotowym pliku nadal było widać: ${toks(left)}. Plik nie został zapisany.`)
      d.out = { status: 'BŁĄD', name: '', n, issues, missed }
      return []
    }
    issues.push(...d.warnings.filter((w) => !(opt.noImages && w.includes('zawiera obrazy')))) // obrazy usunięte, więc uwaga o nich jest nieaktualna
    d.out = { status: missed.length || issues.length ? 'SPRAWDŹ' : 'OK', name: name + ext, n, issues, missed }
    return out
  }
  private async exportPdf(d: Doc, noImages: boolean, issues: string[]) {
    const pdf = new Pdf(await this.env.pdfium(), d.data), w = new PdfOut(), pages: string[] = [], left: Span[] = []
    let n = 0, extra = 0
    try {
      await w.start()
      const plan = d.pages.map((p, i) => pageRuns(p, this.reg, d.masks[i])), scans = this.env.ocr ? d.pages.flatMap((p, i) => (p.ocr ? [i] : [])) : []
      let done = 0
      const step = () => this.say(`${d.rel}: sprawdzam skan po zaczernieniu, gotowe strony ${done} z ${scans.length}`, done, scans.length)
      if (scans.length) step()
      await this.pool(scans, async (i) => { // skan: czytamy zamalowaną stronę jeszcze raz, OCR mógł za pierwszym razem coś przeoczyć
        const p = d.pages[i], black = plan[i].black, whole = black.some((b) => b[0] <= 0 && b[1] <= 0 && b[2] >= p.w && b[3] >= p.h)
        for (let round = 0; round < 3 && !whole; round++) {
          const g = pdf.render(i, OCR_DPI, true, p.px)
          paint(g.px, g.w, g.h, g.k, black, 0, 1)
          let again: PageText
          try { again = await addOcr({ w: p.w, h: p.h, text: '', boxes: [], ocr: true, bad: 0 }, g, this.env.ocr!, this.halt.signal) } catch (e) {
            if (this.halt.signal.aborted) throw new Error(HALTED, { cause: e })
            black.push([0, 0, p.w, p.h]); plan[i].runs = []; issues.push(`Strony ${i + 1} nie udało się sprawdzić po zaczernieniu, więc jest w całości zasłonięta.`)
            break
          }
          const sp = this.reg.spans(again.text, true)
          if (!sp.length) break
          if (round === 2) { left.push(...sp); break }
          extra++
          for (const [a, b] of sp) black.push(...rects(again, a, b))
        }
        done++; step()
      })
      for (let i = 0; i < d.pages.length; i++) {
        this.say(`${d.rel}: zapisuję stronę ${i + 1} z ${d.pages.length}`, i, d.pages.length); await this.breathe()
        const p = d.pages[i], r = plan[i], black = r.black
        n += r.n + d.masks[i].length
        if (r.lost.length) { issues.push(`Strona ${i + 1}: nie wiadomo, gdzie leży ${r.lost.join(', ')}. Sprawdź ją wzrokowo.`) }
        const img = pdf.render(i, 200)
        const grey = noImages ? d.infos[i].images.filter((b) => !(p.ocr && (b[2] - b[0]) * (b[3] - b[1]) > 0.5 * p.w * p.h)) : []
        paint(img.px, img.w, img.h, img.k, grey, 217); paint(img.px, img.w, img.h, img.k, black, 0)
        await w.page(p.w, p.h, img.px, img.w, img.h, r.runs, this.env.jpeg)
        pages.push(runsText(r.runs))
      }
    } finally { pdf.close() }
    if (extra) issues.push('Na skanie trzeba było zaczernić dodatkowe miejsca, bo drugi odczyt pokazał coś jeszcze. Sprawdź wzrokowo.')
    const data = w.end(), back = new Pdf(await this.env.pdfium(), data)
    try { return { data, n, pages, left, text: Array.from({ length: back.pages }, (_, i) => back.text(i).text).join('\n') } } finally { back.close() }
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
