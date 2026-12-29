// Odczyt i zapis rysunku DXF. DXF to zwykły tekst: na przemian numer („kod”) i wartość, np. 8 / nazwa warstwy, 1 / treść napisu.
// Zmieniamy tylko te wartości, w których są dane. Cała reszta (współrzędne, kolory, układ) zostaje przepisana znak w znak.
// Dane w rysunku siedzą nie tylko w napisach: także w atrybutach tabliczek, nazwach warstw, bloków i arkuszy,
// właściwościach pliku (autor, kto ostatnio zapisał), ścieżkach do podkładów i w danych dopisanych przez inne programy.
import { openDxf } from '../dxf'
import type { Cat } from './detect'
import type { Entry, Registry, Span } from './registry'

// ---------- pojedynczy napis: kody formatowania osobno, tekst osobno ----------
/** Tekst widoczny na rysunku. a[i], b[i]: skąd dokąd w zapisie z pliku sięga i-ty znak. */
export interface Decoded { t: string; a: number[]; b: number[] }
/** `rich`: tekst wielowierszowy, gdzie „{\fArial;Jan} \C1;Kowalski” to po prostu „Jan Kowalski”. */
export function decode(raw: string, rich: boolean): Decoded {
  const d: Decoded = { t: '', a: [], b: [] }, n = raw.length
  const put = (c: string, s: number, e: number) => { for (let k = 0; k < c.length; k++) { d.a.push(s); d.b.push(e) } d.t += c }
  let stack = false // ułamek \S1/2;
  for (let i = 0; i < n;) {
    const c = raw[i], x = raw[i + 1]
    if (c === '\\' && x === 'U' && raw[i + 2] === '+' && /^[\da-f]{4}$/i.test(raw.slice(i + 3, i + 7))) { put(String.fromCharCode(parseInt(raw.slice(i + 3, i + 7), 16)), i, i + 7); i += 7; continue }
    if (c === '%' && x === '%' && i + 2 < n) {
      const y = raw[i + 2].toLowerCase(), num = /^\d{3}/.exec(raw.slice(i + 2, i + 5))
      if (num) { put(String.fromCharCode(+num[0]), i, i + 5); i += 5; continue }
      if ('cdp%'.includes(y)) put({ c: 'Ø', d: '°', p: '±', '%': '%' }[y]!, i, i + 3)
      if ('cdp%uok'.includes(y)) { i += 3; continue }
    }
    if (rich && stack) {
      if (c === ';') { stack = false; i++; continue }
      if (c === '^' || c === '#' || c === '/') { const e = raw.indexOf(';', i); if (raw.slice(i + 1, e < 0 ? n : e).trim()) put('/', i, i + 1); i++; continue }
    } else if (c === '^' && x !== undefined && 'IJM '.includes(x)) { if (x !== 'M') put(x === 'J' ? '\n' : x === 'I' ? ' ' : '^', i, i + 2); i += 2; continue }
    if (rich && (c === '{' || c === '}')) { i++; continue }
    if (rich && c === '\\' && x !== undefined) {
      if ('\\{}'.includes(x)) { put(x, i, i + 2); i += 2 } else if ('PNX'.includes(x)) { put('\n', i, i + 2); i += 2 } else if (x === '~') { put(' ', i, i + 2); i += 2 } else if (x === 'S') { stack = true; i += 2 } else if ('LlOoKk'.includes(x)) i += 2
      else if ('fFHWQTACcp'.includes(x)) { const e = raw.indexOf(';', i); i = e < 0 ? n : e + 1 } else i++
      continue
    }
    put(c, i, i + 1); i++
  }
  return d
}
export type Edit = [number, number, string]
/** Wstawia znaczniki zamiast fragmentów tekstu. Kody formatowania ze środka fragmentu zostają, żeby nawiasy się zgadzały. */
export function patch(raw: string, d: Decoded, edits: Edit[]): string {
  let out = '', last = 0
  for (const [s, e, token] of edits) {
    if (s >= e) continue
    out += raw.slice(last, Math.max(last, d.a[s])) + token; last = Math.max(last, d.b[s])
    for (let i = s + 1; i < e; i++) { if (d.a[i] > last) out += raw.slice(last, d.a[i]); last = Math.max(last, d.b[i]) }
  }
  return out + raw.slice(last)
}
export const onText = (t: string, edits: Edit[]) => { let out = '', last = 0; for (const [s, e, x] of edits) { out += t.slice(last, s) + x; last = e } return out + t.slice(last) }
/** Długi napis DXF dzieli na kawałki po 250 znaków. Nie tniemy w środku kodu „\U+0142” ani znacznika. */
function chunks(s: string): string[] {
  const out: string[] = []
  while (s.length > 250) { let k = 250; const b = s.lastIndexOf('\\', k - 1); if (b > 0 && k - b < 8) k = s[b - 1] === '\\' ? b - 1 : b; if (/[%^]$/.test(s.slice(0, k))) k -= 2; const t = /\[[A-Z_\d]{1,24}$/.exec(s.slice(0, k)); if (t) k = t.index; out.push(s.slice(0, k)); s = s.slice(k) }
  return [...out, s]
}

// ---------- znaczenie kodów ----------
const isStr = (c: number) => (c >= 1 && c <= 8 && c !== 5) || (c >= 300 && c <= 309) || (c >= 410 && c <= 419) || (c >= 430 && c <= 439) || (c >= 470 && c <= 479) || c === 9 || c === 1000 || c === 1001 || c === 1003
const isHex = (c: number) => (c >= 310 && c <= 319) || c === 1004
const NAMES = new Set([2, 3, 6, 7, 8, 9, 410, 1001, 1003])
/** Stałe programów CAD: nie są danymi, a ich zmiana popsułaby rysunek. */
const FIXED = /^(?:|0|bylayer|byblock|continuous|standard|annotative|annotativedata|defpoints|model|layout\d*|arkusz ?\d*|iso-25|none|normal|global|active|acad|mview|dstyle|ezdxf|acadannotative|acad_(?:colou?r|group|layout|material|mleaderstyle|mlinestyle|plotsettings|plotstylename|scalelist|tablestyle|visualstyle|detailviewstyle|sectionviewstyle|assocnetwork|cip_previous_product_info|filter|sortents|layerfilters|layerstates|xrec_roundtrip|dstyle_dim[a-z_]*|reactors|xdictionary)|(?:acdb|objectdbx|accm)[a-z:]*|\*[a-z_]+\d*)$/i
/** Szerzej: czego nie pokazywać w przeglądzie, bo to nazwy techniczne z samego programu. */
const NOISE = /^(?:acad.*|acdb.*|accm.*|acis.*|asde.*|ace_.*|acvalue.*|acfd_.*|(?:table|cell|content|grid|linkedtable|formatted|datamap)[a-z]*(?:_begin|_end)?|margin|leader(?:_line)?\{?|context_data\{?|dwgmgr.*|.*\.(?:shx|ttf|tif|ctb|stb|pat|lin)|(?:din|gost|iso|ansi|acad_iso|ar-)[\w-]*\d*|(?:iso|ansi|arch)_.*|imperial24|metric50|basic|brighten|colorchange|conceptual|dim|edgecoloroff|facepattern|flat(?:withedges)?|gouraud(?:withedges)?|hidden|jitteroff|linepattern|modeling|overhangoff|realistic|shaded(?: with edges)?|shades of gray|sketchy|thicken|(?:2d|3d)? ?wireframe|x-ray|dwgprops.*|[*{}].*)$/i
const TABLE_NOISE = new Set(['TABLE', 'CLASS', 'LTYPE', 'VISUALSTYLE', 'STYLE', 'APPID', 'ACDSSCHEMA', 'ACDSRECORD', 'TABLESTYLE', 'CELLSTYLEMAP', 'DICTIONARYVAR', 'ACDBDETAILVIEWSTYLE', 'ACDBSECTIONVIEWSTYLE'])
const DROP_ENTITY = new Set(['OLEFRAME', 'OLE2FRAME', 'ACAD_PROXY_ENTITY', 'ACAD_PROXY_OBJECT', 'VBA_PROJECT'])
const META = new Set(['$TITLE', '$SUBJECT', '$AUTHOR', '$KEYWORDS', '$COMMENTS', '$LASTSAVEDBY', '$REVISIONNUMBER', '$HYPERLINKBASE', '$PROJECTNAME', '$MENU', '$STYLESHEET'])
const APP_OK = /^(?:AC(?!E)|ZW|EZDXF|GRADIENT|HATCHBACKGROUND|CONTENTBLOCK|RAK|MVIEW|DBSAVE)/i
const PATHY = /^(?:[A-Za-z]:[\\/]|\\\\|\.{1,2}[\\/]|file:)|^[^{};]*\\[^{};]*\.\w{2,4}$/
const base = (s: string) => s.replace(/^.*[\\/]/, '')
const RICH = new Set(['MTEXT', 'DIMENSION', 'ARC_DIMENSION', 'LARGE_RADIAL_DIMENSION', 'MULTILEADER', 'MLEADER', 'TOLERANCE', 'ACAD_TABLE', 'TABLECONTENT', 'FIELD'])
const ANON_BLOCK = /^\*[A-Z]/i

export interface Field { rec: number; pairs: number[]; rich: boolean; t: string; space: string; x: number; y: number; h: number; w: number; rot: number }
export interface Part { f: Field; s: number }
export interface DxfSegment { label: string; text: string; parts?: Part[]; weak?: boolean }
export interface Space { block: string; label: string }
export interface Role { value: string; cat: Cat }
export interface Cut { ents: Set<number>; blank: Set<number> }

const SOLID = /\n(?:3DSOLID|REGION|BODY|[A-Z]*SURFACE)\r?\n/
const ROLES: [RegExp, Cat][] = [
  [/projektant|projektowa[lł]|opracowa[lł]|sprawdz|rysowa[lł]|kre[sś]li[lł]|autor|kierownik|inspektor|asystent|nazwisk|weryfik|zatwierdz/i, 'OSOBA'],
  [/inwestor|zamawiaj|klient|wykonawca|firma|biuro|jednostka/i, 'FIRMA'], [/adres|lokaliz|miejscow/i, 'ADRES'], [/^upr|uprawn/i, 'UPRAWNIENIA'],
]

export class DxfFile {
  readonly src: string; readonly enc: string; readonly warnings: string[] = []
  /** Nazwy, które wyglądają na techniczne, więc nie ma ich w przeglądzie. Szukamy w nich tylko nazwisk i firm znanych skądinąd. */
  quiet = ''
  readonly fields: Field[] = []; readonly spaces: Space[] = []; readonly roles: Role[] = []; segments: DxfSegment[] = []
  private eol = '\r\n'; private n = 0; private old = false
  private code: Int16Array; private p: Uint32Array; private a: Uint32Array; private b: Uint32Array // kod, początek pary, początek i koniec wartości
  private rec: number[] = [] // od której pary zaczyna się każdy obiekt
  private cls: Uint8Array // co zrobić z wartością: 0 nic, 1 usuń, 2 tekst widoczny, 3 nazwa, 4 inne dane, 5 wyczyść
  private meta: string[] = []; private gone = new Set<number>()
  private byRec = new Map<number, Field>()
  private uses = new Map<string, number[]>(); private inside = new Map<string, number[]>() // kto wstawia blok i co w nim jest

  constructor(buf: ArrayBuffer) {
    if (buf.byteLength > 250e6) throw new Error('Rysunek jest za duży dla przeglądarki (limit 250 MB)')
    const { src, enc } = openDxf(buf)
    this.src = src; this.enc = enc
    let lines = 1
    for (let i = src.indexOf('\n'); i >= 0; i = src.indexOf('\n', i + 1)) lines++
    const max = (lines >> 1) + 1
    this.code = new Int16Array(max); this.p = new Uint32Array(max); this.a = new Uint32Array(max); this.b = new Uint32Array(max); this.cls = new Uint8Array(max)
    if (!/^[^\n]*\r\n/.test(src)) this.eol = '\n'
    this.pairs(); this.walk(); this.layout()
    if (src.includes('\ufffd')) this.warnings.push('Nie udało się odczytać części liter. Zamień rysunek jeszcze raz w ODA File Converter na wersję 2018 ASCII DXF, inaczej program może przeoczyć dane.')
  }
  private pairs() {
    const { src } = this, len = src.length
    let pos = 0, line = 1
    while (pos < len) {
      let e = src.indexOf('\n', pos)
      if (e < 0) e = len
      const c = parseInt(src.slice(pos, e), 10)
      if (Number.isNaN(c)) { if (!src.slice(pos).trim()) break; throw new Error(`Plik DXF jest uszkodzony (wiersz ${line})`) }
      const v = Math.min(e + 1, len)
      let f = src.indexOf('\n', v)
      if (f < 0) f = len
      const i = this.n++
      this.code[i] = c; this.p[i] = pos; this.a[i] = v; this.b[i] = src.charCodeAt(f - 1) === 13 && f > v ? f - 1 : f
      pos = f + 1; line += 2
      if (c === 0) { this.rec.push(i); if (this.val(i).trim() === 'EOF') { this.p[i + 1] = Math.min(pos, len); return } } // co stoi za końcem pliku, nie jest rysunkiem i nie trafi do kopii
    }
    this.p[this.n] = Math.min(pos, len)
    if (!this.rec.length) throw new Error('Plik DXF jest pusty albo uszkodzony')
  }
  private val = (i: number) => this.src.slice(this.a[i], this.b[i])
  private end = (r: number) => this.rec[r + 1] ?? this.n
  private find(r: number, c: number, from = this.rec[r] + 1): number { for (let i = from, e = this.end(r); i < e; i++) if (this.code[i] === c) return i; return -1 }
  type = (r: number) => this.val(this.rec[r]).trim()
  private get = (r: number, c: number) => { const i = this.find(r, c); return i < 0 ? '' : this.val(i).trim() }
  private num = (r: number, c: number, d = 0) => { const v = parseFloat(this.get(r, c)); return Number.isFinite(v) ? v : d }
  private kill(r: number) { this.gone.add(r); this.cls.fill(1, this.rec[r], this.end(r)) }

  // ---------- przegląd wszystkich obiektów ----------
  private walk() {
    const { rec, code, cls } = this
    let sec = '', block = '', props = '', ole = 0, proxy = 0, images = 0, xrefs = 0
    const apps = new Set<string>(), layouts: { label: string; rec: string; order: number }[] = [], blockRec = new Map<string, string>(), count = new Map<string, number>()
    const dictOf = (key: string) => { for (let r = 0; r < rec.length; r++) if (this.val(rec[r]).trim() === 'DICTIONARY') for (let i = rec[r] + 1; i < this.end(r); i++) if (code[i] === 3 && this.val(i).trim() === key) return this.val(i + 1).trim(); return '' }
    props = this.src.includes('DWGPROPS') ? dictOf('DWGPROPS') : ''
    for (let i = 0; i < rec[0]; i++) if (code[i] === 999) cls[i] = 1 // komentarze na samym początku pliku
    for (let r = 0; r < rec.length; r++) {
      const s = rec[r], e = this.end(r), type = this.val(s).trim()
      if (type === 'SECTION') { sec = this.get(r, 2); this.section(r, sec); if (sec === 'THUMBNAILIMAGE' || (sec === 'ACDSDATA' && !SOLID.test(this.src))) { // miniatura to obrazek całego rysunku z danymi
        for (; r < rec.length && this.val(rec[r]).trim() !== 'ENDSEC'; r++) this.kill(r); this.kill(r); sec = '' } continue }
      if (type === 'ENDSEC') { sec = ''; continue }
      const drawn = sec === 'ENTITIES' || sec === 'BLOCKS'
      if (type === 'BLOCK' && sec === 'BLOCKS') { block = this.get(r, 2); const k = this.find(r, 1); if (k > 0 && this.val(k).trim()) xrefs++ }
      const space = sec === 'ENTITIES' ? (this.num(r, 67) === 1 ? '*PAPER_SPACE' : '*MODEL_SPACE') : drawn ? this.space(block) : ''
      if (drawn) {
        const put = (m: Map<string, number[]>, k: string) => { const l = m.get(k); if (l) l.push(r); else m.set(k, [r]) }
        if (sec === 'BLOCKS' && type !== 'BLOCK' && type !== 'ENDBLK') put(this.inside, space)
        if (type === 'INSERT' || type === 'DIMENSION' || type === 'ACAD_TABLE') put(this.uses, this.get(r, 2).toUpperCase())
      }
      if (drawn && type !== 'BLOCK' && type !== 'ENDBLK' && type !== 'VIEWPORT') count.set(space, (count.get(space) ?? 0) + 1)
      if (type === 'IMAGE' || /^(PDF|DWF|DGN)UNDERLAY$/.test(type)) images++
      if (type === 'BLOCK_RECORD') blockRec.set(this.get(r, 5), this.get(r, 2))
      if (type === 'ACDSRECORD' && [...Array(e - s).keys()].some((k) => this.val(s + k) === 'Thumbnail_Data')) { this.kill(r); continue }
      if (DROP_ENTITY.has(type)) { this.kill(r); if (type.startsWith('OLE')) ole++; else proxy++; continue }
      if (type === 'LAYOUT') { let i = s; while (i < e && !(code[i] === 100 && this.val(i).trim() === 'AcDbLayout')) i++; layouts.push({ label: this.val(this.find(r, 1, i)), rec: this.val(this.find(r, 330, i)).trim(), order: parseInt(this.val(this.find(r, 71, i)), 10) || 0 }) }
      const blankAll = !!props && type === 'XRECORD' && this.get(r, 5) === props

      let app = '', sub = '', embedded = false
      for (let i = s + 1; i < e; i++) {
        const c = code[i]
        if (c === 100) { sub = this.val(i).trim(); app = ''; continue }
        if (c === 101) { embedded = true; continue }
        if (c === 999) { cls[i] = 1; continue }
        if (c === 1002 && !/^\s*[{}]\s*$/.test(this.val(i))) { cls[i] = 1; continue }
        if (c === 1001) { app = this.val(i).trim(); if (!APP_OK.test(app)) apps.add(app) }
        if (c >= 1000 && c !== 1001 && !app) app = '?'
        if (app && !APP_OK.test(app)) { cls[i] = 1; continue } // dane dopisane przez inny program: nikt ich nie widzi, więc nie zostają
        // zapamiętany „podgląd” obiektu ma w środku kopię tekstu, CAD odtworzy go sam
        if (drawn && sub === 'AcDbEntity' && (c === 310 || ((c === 92 || c === 160) && code[i + 1] === 310))) { cls[i] = 1; continue }
        if (!isStr(c) || (type === 'CLASS' && c < 3)) continue
        cls[i] = blankAll && !/^DWGPROPS/.test(this.val(i)) ? 5 : this.visible(type, c, sub, i, app, embedded) ? 2 : NAMES.has(c) || (type === 'LAYOUT' && c === 1 && sub === 'AcDbLayout') || (type === 'MATERIAL' && c === 1) ? 3 : 4
        if (cls[i] === 5) this.meta.push(this.val(i))
      }
      if (drawn) this.texts(r, type, space)
    }
    if (ole) this.warnings.push(`Usunięto wklejone obiekty z innych programów, np. tabele Excela albo logo (${ole}). Ich treści program nie potrafi sprawdzić.`)
    if (proxy) this.warnings.push(`Usunięto obiekty nakładek CAD, których treści nie da się sprawdzić (${proxy}). Jeśli to elementy rysunku, rozbij je w ZWCAD przed konwersją.`)
    if (apps.size) this.warnings.push(`Usunięto niewidoczne dane dopisane przez inne programy: ${[...apps].slice(0, 6).join(', ')}${apps.size > 6 ? '…' : ''}.`)
    if (images) this.warnings.push(`Rysunek ma wstawione obrazy lub podkłady PDF (${images}). W DXF jest tylko ich nazwa, samej treści kopia nie zawiera.`)
    if (xrefs) this.warnings.push(`Rysunek ma podłączone odnośniki do innych rysunków (${xrefs}). Ich treści tu nie ma, każdy z tych plików trzeba przygotować osobno.`)
    if (this.gone.size) this.orphans()
    this.spaces.push({ block: '*MODEL_SPACE', label: 'Model' })
    const lay = layouts.filter((l) => /^\*paper_space/i.test(blockRec.get(l.rec) ?? '')).sort((a, b) => a.order - b.order).map((l) => ({ block: blockRec.get(l.rec)!.toUpperCase(), label: `Arkusz: ${decode(l.label, false).t}` }))
    if (!lay.some((l) => l.block === '*PAPER_SPACE')) lay.push({ block: '*PAPER_SPACE', label: 'Arkusz' })
    this.spaces.push(...lay.filter((l) => count.get(l.block)))
  }
  private space = (block: string) => block.toUpperCase().replace(/^\$(MODEL|PAPER)_SPACE/, '*$1_SPACE')
  /** Czy ta wartość jest napisem, który widać na rysunku? */
  private visible(type: string, c: number, sub: string, i: number, app: string, embedded: boolean): boolean {
    if (app) return false
    switch (type) {
      case 'TEXT': case 'RTEXT': case 'ARCALIGNEDTEXT': case 'TOLERANCE': case 'DIMENSION': case 'ARC_DIMENSION': case 'LARGE_RADIAL_DIMENSION': return c === 1
      case 'MTEXT': return c === 1 || c === 3
      case 'ATTRIB': case 'ATTDEF': return c === 1 || (embedded && c === 3)
      case 'MULTILEADER': case 'MLEADER': return (c === 304 || c === 302) && !/^(?:LEADER(?:_LINE)?\{?|CONTEXT_DATA\{|\})$/.test(this.val(i).trim())
      case 'ACAD_TABLE': return (c === 1 || c === 302 || (c === 2 && sub === 'AcDbTable') || (c === 3 && sub === 'AcDbTable')) && !NOISE.test(this.val(i).trim())
      default: return false
    }
  }
  private section(r: number, sec: string) {
    if (sec !== 'HEADER') return
    const { code, cls } = this
    for (let i = this.rec[r] + 2, name = ''; i < this.end(r); i++) {
      if (code[i] === 999) { cls[i] = 1; continue }
      if (code[i] === 9) { name = this.val(i).trim(); if (name.startsWith('$CUSTOMPROPERTY')) cls[i] = 1; continue }
      if (name === '$ACADVER') { this.old = parseInt(this.val(i).trim().slice(2), 10) < 1015; continue }
      if (name === '$DWGCODEPAGE' || !isStr(code[i])) continue
      if (name.startsWith('$CUSTOMPROPERTY')) { this.meta.push(this.val(i)); cls[i] = 1 } else if (META.has(name)) { this.meta.push(this.val(i)); cls[i] = 5 } else if (/GUID$/.test(name)) cls[i] = 5
      else cls[i] = 3
    }
  }
  /** Po usunięciu obiektów czyścimy wskazania na nie, żeby CAD nie zgłaszał błędów. */
  private orphans() {
    const { rec, code, cls } = this, dead = new Set<string>()
    const handle = (r: number) => this.get(r, 5)
    for (const r of this.gone) if (handle(r)) dead.add(handle(r))
    dead.delete('')
    if (!dead.size) return
    const objs: number[] = []
    let sec = ''
    for (let r = 0; r < rec.length; r++) { const t = this.val(rec[r]).trim(); if (t === 'SECTION') sec = this.get(r, 2); else if (sec === 'OBJECTS' && t !== 'ENDSEC' && !this.gone.has(r)) objs.push(r) }
    const owner = (r: number) => { let depth = 0; for (let i = rec[r] + 1; i < this.end(r); i++) { if (code[i] === 102) depth += this.val(i).trim().startsWith('{') ? 1 : -1; else if (code[i] === 330 && !depth) return this.val(i).trim(); else if (code[i] === 100) return '' } return '' }
    for (let more = true; more;) { more = false; for (const r of objs) if (!this.gone.has(r) && dead.has(owner(r))) { this.kill(r); if (handle(r)) dead.add(handle(r)); more = true } }
    for (const r of objs) if (!this.gone.has(r)) {
      const t = this.val(rec[r]).trim()
      for (let i = rec[r] + 1; i < this.end(r); i++) {
        if (t === 'DICTIONARY' && code[i] === 3 && dead.has(this.val(i + 1).trim())) cls[i] = cls[i + 1] = 1
        else if (t === 'GROUP' && code[i] === 340 && dead.has(this.val(i).trim())) cls[i] = 1
        else if (t === 'SORTENTSTABLE' && code[i] === 331 && dead.has(this.val(i).trim()) && code[i + 1] === 5) cls[i] = cls[i + 1] = 1
      }
    }
  }

  // ---------- napisy ----------
  private texts(r: number, type: string, space: string) {
    const { code, cls } = this
    let group: number[] = []
    const flush = () => {
      if (!group.length) return
      const rich = RICH.has(type) || (group.some((i) => code[i] === 3) && type !== 'TEXT') || (type !== 'TEXT' && /\\[fP]|\{\\/.test(this.join(group)))
      const t = decode(this.join(group), rich).t
      if (!t.trim()) { group = []; return }
      const rows = t.split('\n'), h = this.num(r, 40, 2.5) || 2.5, vec = type === 'MTEXT' && this.find(r, 11) > 0
      const f: Field = {
        rec: r, pairs: group, rich, t, space, x: this.num(r, 10), y: this.num(r, 20), h, w: Math.max(...rows.map((x) => x.length)) * h * 0.8,
        rot: vec ? Math.atan2(this.num(r, 21), this.num(r, 11)) : type === 'MTEXT' || type === 'TEXT' || type.startsWith('ATT') ? (this.num(r, 50) * Math.PI) / 180 : 0,
      }
      this.fields.push(f); if (!this.byRec.has(r)) this.byRec.set(r, f)
      if (type === 'ATTRIB') { const tag = this.get(r, 2), role = ROLES.find(([re]) => re.test(tag)); if (role && t.trim()) this.roles.push({ value: t.trim(), cat: role[1] }) }
      group = []
    }
    for (let i = this.rec[r] + 1; i < this.end(r); i++) {
      if (cls[i] !== 2) continue
      const p = group.at(-1)
      // dalszy ciąg tego samego napisu: MTEXT ma kawałki z kodem 3 i ostatni z kodem 1, w tabelach kawałki mają pełne 250 znaków
      if (p !== undefined && !((type === 'MTEXT' && code[p] === 3) || ((code[p] === 3 || code[p] === 2) && this.b[p] - this.a[p] >= 240))) flush()
      group.push(i)
    }
    flush()
  }
  private join = (g: number[]) => g.map(this.val).join('')
  textOf = (rec: number) => this.byRec.get(rec)

  /** Układa napisy w kolejności czytania. Najpierw grupuje te, które leżą blisko siebie (tabliczka, opis, legenda), potem czyta grupę wierszami. */
  private order(list: Field[]): Field[][] {
    const q = (f: Field) => ((Math.round(f.rot / (Math.PI / 2)) % 4) + 4) % 4
    const pos = list.map((f) => { const k = q(f), x = [f.x, f.y, -f.x, -f.y][k], y = [f.y, -f.x, -f.y, f.x][k]; return { f, k, x, y } })
    const up = pos.map((_, i) => i), root = (i: number): number => { while (up[i] !== i) i = up[i] = up[up[i]]; return i }
    const hs = pos.map((p) => p.f.h).sort((a, b) => a - b), cell = Math.max(hs[hs.length >> 1] * 14, 1e-9), grid = new Map<string, number[]>()
    pos.forEach((p, i) => { for (let cx = Math.floor(p.x / cell), n = 0; cx <= Math.floor((p.x + p.f.w) / cell) && n < 40; cx++, n++) { const key = `${p.k}|${cx}|${Math.floor(p.y / cell)}`; const g = grid.get(key); if (g) g.push(i); else grid.set(key, [i]) } })
    for (const [key, g] of grid) {
      const [k, cx, cy] = key.split('|').map(Number)
      for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1], [1, -1]]) for (const j of grid.get(`${k}|${cx + dx}|${cy + dy}`) ?? []) for (const i of g) {
        if (i === j || root(i) === root(j)) continue
        const a = pos[i], b = pos[j], h = Math.max(a.f.h, b.f.h), gx = Math.max(a.x, b.x) - Math.min(a.x + a.f.w, b.x + b.f.w)
        if (Math.abs(a.y - b.y) < 5 * h && gx < 12 * h) up[root(i)] = root(j)
      }
    }
    const groups = new Map<number, typeof pos>()
    pos.forEach((p, i) => { const r = root(i); const g = groups.get(r); if (g) g.push(p); else groups.set(r, [p]) })
    return [...groups.values()].flatMap((g) => {
      g.sort((a, b) => b.y - a.y || a.x - b.x)
      const rows: (typeof pos)[] = []
      for (const p of g) { const row = rows.at(-1); if (row && row[0].y - p.y < 0.6 * Math.min(row[0].f.h, p.f.h)) row.push(p); else rows.push([p]) }
      return rows.map((row) => row.sort((a, b) => a.x - b.x).map((p) => p.f))
    })
  }
  private segment(label: string, list: Field[]): DxfSegment | null {
    // same liczby (wymiary, rzędne) nic nie mówią o ludziach, a zasypałyby podgląd
    const say = list.filter((f) => /\p{L}{2}|\d[ /-]+\d/u.test(f.t) || f.t.replace(/\D/g, '').length >= 9)
    if (!say.length) return null
    let text = '', prev: Field | null = null
    const parts: Part[] = []
    for (const row of this.order(say)) {
      prev = null
      for (const f of row) { text += !text ? '' : prev && f.x - prev.x - prev.w < 3 * f.h && !f.rot ? ' ' : '\n'; parts.push({ f, s: text.length }); text += f.t; prev = f }
    }
    return { label, text, parts }
  }
  private layout() {
    const by = new Map<string, Field[]>()
    for (const f of this.fields) { const k = ANON_BLOCK.test(f.space) && !/^\*(MODEL|PAPER)_SPACE/.test(f.space) ? '*' : f.space; const l = by.get(k); if (l) l.push(f); else by.set(k, [f]) }
    const add = (label: string, k: string) => { const s = this.segment(label, by.get(k) ?? []); if (s) this.segments.push(s); by.delete(k) }
    for (const s of this.spaces) add(s.label, s.block)
    const anon = by.get('*'); by.delete('*')
    for (const k of by.keys()) add(`Blok: ${k}`, k)
    if (anon) { const s = this.segment('Wymiary, tabele i bloki dynamiczne', anon); if (s) this.segments.push(s) }
    // nazwy i dane, których na rysunku nie widać
    const names = new Set<string>(), hidden = new Set<string>(), quiet = new Set<string>(), known = new Set<string>()
    for (let r = 0; r < this.rec.length; r++) {
      const type = this.type(r), noisy = TABLE_NOISE.has(type)
      for (let i = this.rec[r]; i < this.end(r); i++) {
        if (this.cls[i] !== 3 && this.cls[i] !== 4) continue
        const raw = this.val(i)
        if (known.has(raw)) continue
        const dull = noisy && !PATHY.test(raw) && !/[ąćęłńóśźż]/i.test(raw), v = decode(this.pathless(raw), false).t.trim()
        if (!dull) known.add(raw)
        if (/\p{L}{2}/u.test(v) && !FIXED.test(v)) (dull || NOISE.test(v) ? quiet : this.cls[i] === 3 ? names : hidden).add(v)
      }
    }
    const seen = new Set<string>(), flat = (s: Set<string>) => [...s].map((v) => v.replace(/[_$|]+/g, ' ').trim()).filter((v) => { const k = v.toLowerCase(); return v && !seen.has(k) && seen.add(k) }).join('\n')
    const nm = flat(names), hd = flat(hidden)
    this.quiet = flat(quiet)
    if (nm) this.segments.push({ label: 'Nazwy warstw, bloków i stylów', text: nm, weak: true })
    if (hd) this.segments.push({ label: 'Dane niewidoczne na rysunku', text: hd, weak: true })
    const meta = [...new Set(this.meta.map((v) => decode(v, false).t.trim()).filter((v) => /\p{L}{2}/u.test(v) && !/^\.$/.test(v)))]
    if (meta.length) this.segments.push({ label: 'Właściwości rysunku (zostaną usunięte)', text: meta.join('\n') })
  }

  // ---------- podmiana ----------
  /** Dla każdego napisu: które fragmenty zasłonić. Wartość bywa rozbita na dwa napisy obok siebie („JAN” i „KOWALSKI”), wtedy znacznik dostaje każdy z nich. */
  edits(reg: Registry): Map<Field, Edit[]> {
    const out = new Map<Field, Edit[]>(), add = (f: Field, s: number, e: number, x: Span[2]) => { if (e <= s) return; const l = out.get(f); if (l) l.push([s, e, reg.token(x)]); else out.set(f, [[s, e, reg.token(x)]]) }
    const done = new Set<Field>()
    for (const seg of this.segments) if (seg.parts) {
      for (const { f } of seg.parts) done.add(f)
      eachPart(seg, reg.spans(seg.text, true), add)
    }
    for (const f of this.fields) if (!done.has(f)) for (const [s, e, x] of reg.spans(f.t, true)) add(f, s, e, x)
    return out
  }
  /** Zaznaczenia do podglądu: numer napisu -> fragmenty. */
  marks(find: (text: string) => Span[]): Map<number, Span[]> {
    const out = new Map<number, Span[]>()
    for (const seg of this.segments) if (seg.parts) eachPart(seg, find(seg.text), (f, s, e, x) => { if (this.byRec.get(f.rec) !== f || e <= s) return; const l = out.get(f.rec); if (l) l.push([s, e, x]); else out.set(f.rec, [[s, e, x]]) })
    return out
  }
  /** Najstarsze DXF (R12) nie pozwalają na nawiasy w nazwach, więc tam znacznik jest bez nich. */
  private rename(v: string, reg: Registry): string {
    if (FIXED.test(v.trim())) return v
    const d = decode(v, false), sp = reg.spans(d.t.replace(/[_$|]/g, ' '), true, true)
    return patch(v, d, sp.map(([s, e, x]) => [s, e, this.old ? reg.token(x).replace(/[[\]]/g, '') : reg.token(x)]))
  }
  private pathless = (v: string) => (PATHY.test(v) && !/^\{?\\[fPACHSLQTW]/.test(v) ? base(v) : v)

  /** Składa gotowy plik. `cut`: co leży pod prostokątami narysowanymi przez użytkownika. */
  write(reg: Registry, cut: Cut = { ents: new Set(), blank: new Set() }): { data: Uint8Array; n: number } {
    const keep = Uint8Array.from(this.cls), was = new Set(this.gone)
    try { return this.compose(reg, cut) } finally { this.cls.set(keep); this.gone = was } // użytkownik może wrócić do przeglądu i zmienić zdanie
  }
  private compose(reg: Registry, cut: Cut): { data: Uint8Array; n: number } {
    const { src, code, cls } = this
    for (const q = [...cut.ents]; q.length;) {
      const r = q.pop()!, t = this.type(r)
      if (this.gone.has(r)) continue
      this.kill(r)
      if (t === 'POLYLINE' || t === 'INSERT') for (let k = r + 1; k < this.rec.length && /^(?:VERTEX|ATTRIB|SEQEND)$/.test(this.type(k)); k++) { this.kill(k); if (this.type(k) === 'SEQEND') break }
      // blok, którego nikt już nie wstawia, zostałby w pliku razem z treścią: czyścimy go
      const b = /^(?:INSERT|DIMENSION|ACAD_TABLE)$/.test(t) ? this.get(r, 2).toUpperCase() : ''
      if (b && this.uses.get(b)?.every((u) => this.gone.has(u))) q.push(...(this.inside.get(b) ?? []))
    }
    if (cut.ents.size) this.orphans()
    const set = new Map<number, string>(), pad = (c: number) => String(c).padStart(3)
    let n = 0
    for (const f of cut.blank) for (const g of this.fields) if (g.rec === f) for (const i of g.pairs) set.set(i, '')
    for (const [f, ed] of this.edits(reg)) {
      if (cut.blank.has(f.rec) || this.gone.has(f.rec)) continue
      const raw = this.join(f.pairs), parts = chunks(patch(raw, decode(raw, f.rich), ed)), last = f.pairs.at(-1)!
      n += ed.length
      if (f.pairs.length === 1 && code[last] !== 1) { set.set(last, parts.join('')); continue }
      for (const i of f.pairs.slice(0, -1)) cls[i] = 1
      const more = f.pairs.length > 1 ? code[f.pairs[0]] : 3
      set.set(last, f.pairs.length > 1 || this.type(f.rec) === 'MTEXT' ? parts.join('\u0000' + more) : parts.join(''))
    }
    // nazwy: ta sama nazwa musi wszędzie dostać ten sam zamiennik, a dwie różne nie mogą się skleić w jedną
    const names = new Map<string, string>(), taken = new Set<string>()
    const nameFor = (v: string) => {
      const k = v.toLowerCase()
      let w = names.get(k)
      if (w === undefined) {
        w = this.rename(v, reg)
        if (w !== v) { const b = w; for (let q = 2; taken.has(w.toLowerCase()); q++) w = `${b}_${q}`; taken.add(w.toLowerCase()) }
        names.set(k, w)
      }
      return w === v || w.toLowerCase() === k ? v : w
    }
    for (let i = 0; i < this.n; i++) if (cls[i] === 3) { const v = this.val(i); if (!PATHY.test(v)) nameFor(v) }
    for (let i = 0; i < this.n; i++) {
      if (cls[i] < 3) continue
      const v = this.val(i)
      if (cls[i] === 5) { if (v.trim()) set.set(i, /^\{[\dA-F-]{36}\}$/i.test(v.trim()) ? '{00000000-0000-0000-0000-000000000000}' : ''); continue }
      const p = this.pathless(v), w = p !== v ? this.rename(p, reg) : cls[i] === 3 || names.has(v.toLowerCase()) ? nameFor(v) : this.data(v, reg)
      if (w !== v) { set.set(i, w); if (w !== p) n++ }
    }
    for (const r of this.hexLeft(reg).keys()) for (let i = this.rec[r]; i < this.end(r); i++) if (isHex(code[i])) cls[i] = 1
    const out: string[] = []
    let from = 0
    for (let i = 0; i < this.n; i++) {
      const v = set.get(i)
      if (cls[i] !== 1 && v === undefined) continue
      out.push(src.slice(from, this.p[i]))
      if (cls[i] !== 1) {
        const bits = v!.split('\u0000'), codes = [...bits.slice(1).map((b) => +b[0]), code[i]]
        out.push(bits.map((b, k) => pad(codes[k]) + this.eol + (k ? b.slice(1) : b) + this.eol).join(''))
      }
      from = this.p[i + 1]
    }
    out.push(src.slice(from, this.p[this.n]))
    return { data: encode(out.join(''), this.enc), n }
  }
  private data(v: string, reg: Registry): string {
    const d = decode(v, /\{\\|\\[fHC][^;\\]*;/.test(v))
    return patch(v, d, reg.spans(d.t.replace(/_/g, ' '), true, true).map(([s, e, x]) => [s, e, reg.token(x)]))
  }
  /** Obiekty, w których dane siedzą w zapisie binarnym. */
  private hexLeft(reg: Registry): Map<number, Entry> {
    const out = new Map<number, Entry>()
    for (let r = 0; r < this.rec.length; r++) {
      let hex = ''
      for (let i = this.rec[r]; i < this.end(r); i++) if (isHex(this.code[i]) && this.cls[i] !== 1) hex += this.val(i).trim()
      if (hex.length < 8) continue
      const b = Uint8Array.from(hex.match(/../g) ?? [], (x) => parseInt(x, 16))
      const words = (s: string) => (s.match(/[\p{L}\p{N}][\p{L}\p{N} .,@/_-]{3,}/gu) ?? []).join('\n')
      const hit = ['windows-1250', 'utf-8', 'utf-16le'].flatMap((e) => reg.spans(words(new TextDecoder(e).decode(b)).replace(/_/g, ' '), true, true))[0]
      if (hit) out.set(r, hit[2])
    }
    return out
  }

  // ---------- kontrola gotowego pliku ----------
  /** Szuka w całym pliku wartości, które miały zniknąć. */
  left(reg: Registry, blank: (s: string) => string): Span[] {
    const out: Span[] = [], seen = new Set<string>()
    for (const seg of this.segments) if (seg.parts) out.push(...reg.spans(blank(seg.text), true))
    for (const f of this.fields) out.push(...reg.spans(blank(f.t), true))
    for (let i = 0; i < this.n; i++) {
      const c = this.code[i]
      if (isHex(c) || (c >= 10 && c < 100) || (c >= 110 && c < 290) || (c >= 1005 && c < 1100)) continue // liczby i zapis binarny (ten sprawdzamy niżej)
      const v = this.val(i)
      if (seen.has(v)) continue
      seen.add(v)
      if (FIXED.test(v.trim())) continue
      const t = blank(decode(v, false).t)
      out.push(...(this.cls[i] > 2 ? reg.spans(t.replace(/[_$|]/g, ' '), true, true) : reg.spans(t, true)))
    }
    for (const e of this.hexLeft(reg).values()) out.push([0, 0, e])
    return out
  }
}
/** Rozkłada znalezione fragmenty tekstu na napisy, z których ten tekst złożono. */
function eachPart(seg: DxfSegment, spans: Span[], fn: (f: Field, s: number, e: number, x: Span[2]) => void) {
  const ps = seg.parts!
  let k = 0
  for (const [s, e, x] of spans) {
    while (k < ps.length && ps[k].s + ps[k].f.t.length <= s) k++
    for (let j = k; j < ps.length && ps[j].s < e; j++) fn(ps[j].f, Math.max(0, s - ps[j].s), Math.min(ps[j].f.t.length, e - ps[j].s), x)
  }
}

/** Zapis w tym samym kodowaniu, w jakim był oryginał. */
function encode(s: string, enc: string): Uint8Array {
  if (enc === 'utf-8') return new TextEncoder().encode(s)
  const dec = new TextDecoder(enc), map = new Map<number, number>()
  for (let b = 128; b < 256; b++) map.set(dec.decode(new Uint8Array([b])).charCodeAt(0), b)
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); out[i] = c < 128 ? c : map.get(c) ?? 63 }
  return out
}
