// Odczyt i zapis Worda (.docx). Plik .docx to zwykły ZIP z plikami XML w środku: treść, nagłówki,
// przypisy, komentarze, obrazy, metadane. Podmieniamy tylko tekst między znacznikami, reszta pliku
// zostaje bez zmian, dzięki temu układ i formatowanie są takie jak w oryginale.
import PizZip from 'pizzip'
import type { Registry } from './registry'

/** weak: nazwy techniczne, w których szukamy tylko regułami (model językowy widziałby tam same firmy). */
export interface Segment { label: string; text: string; page?: number; ocr?: boolean; weak?: boolean }
/** pics: ile obrazów wygląda na logo, podpis albo pieczątkę. */
export interface Read { segments: Segment[]; warnings: string[]; pics: number }

const LABELS: [RegExp, string][] = [
  [/^word\/document\.xml$/, 'Treść'], [/^word\/header\d*\.xml$/, 'Nagłówek'], [/^word\/footer\d*\.xml$/, 'Stopka'], [/^word\/(foot|end)notes\.xml$/, 'Przypisy'],
  [/^word\/comments.*\.xml$/, 'Komentarze'], [/^word\/(charts|diagrams)\/.*\.xml$/, 'Wykresy i SmartArt'], [/^customXml\//, 'Dane dokumentu'],
]
const SKIP = /^word\/(styles|fontTable|settings|webSettings|numbering|theme\/.*|stylesWithEffects)\.xml$/ // technika Worda, bez treści
const isText = (n: string) => (n.startsWith('word/') && n.endsWith('.xml') && !SKIP.test(n)) || /^customXml\/item\d+\.xml$/.test(n)
const META = /^docProps\/(core|app|custom)\.xml$/
const SAFE_META = new Set(['TotalTime', 'Pages', 'Words', 'Characters', 'Application', 'DocSecurity', 'Lines', 'Paragraphs', 'ScaleCrop', 'LinksUpToDate', 'CharactersWithSpaces', 'SharedDoc', 'HyperlinksChanged', 'AppVersion', 'revision', 'created', 'modified'])
const LINK = /HYPERLINK|INCLUDE|mailto:|https?:\/\//i

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const dec = (s: string) => s.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (m, h, d, n) => (h ? String.fromCodePoint(parseInt(h, 16)) : d ? String.fromCodePoint(+d) : NAMED[n] ?? m))
const enc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const u8 = new TextEncoder()
const read = (zip: PizZip, n: string) => {
  const b = zip.file(n)!.asUint8Array()
  return new TextDecoder(b[0] === 0xff && b[1] === 0xfe ? 'utf-16le' : b[0] === 0xfe && b[1] === 0xff ? 'utf-16be' : 'utf-8').decode(b)
}
export function openZip(buf: ArrayBuffer): PizZip {
  const b = new Uint8Array(buf)
  if (b[0] === 0xd0 && b[1] === 0xcf) throw new Error('Dokument jest zabezpieczony hasłem albo zapisany w starym formacie. Otwórz go w Wordzie i zapisz jako .docx bez hasła')
  return new PizZip(buf)
}

/** Fragment tekstu w pliku XML: gdzie leży (a, b) i co zawiera. Tabulator i nowy wiersz to fragmenty stałe. */
interface Piece { a: number; b: number; text: string; fixed?: boolean; tag?: number }
interface Attr { a: number; b: number; name: string; value: string; el: string }
interface Parsed { groups: Piece[][]; attrs: Attr[]; dels: [number, number][]; svg: [number, number][] }

const TAG = /<(?:!--[\s\S]*?-->|!\[CDATA\[[\s\S]*?\]\]>|\?[\s\S]*?\?>|![^>]*>|(\/?)([^\s>/]+)((?:\s+[^\s=>/]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>)/g
const ATTR = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
const local = (n: string) => n.slice(n.indexOf(':') + 1)

/** Czyta XML znacznik po znaczniku. Word dzieli jeden wyraz na kawałki („Kowal” + „ski”), więc tekst zbieramy akapitami. */
function parse(xml: string, everyText: boolean): Parsed {
  const out: Parsed = { groups: [], attrs: [], dels: [], svg: [] }
  const stack: { name: string; end: number; start: number; group?: Piece[] }[] = []
  const charts = xml.includes('<c:chartSpace')
  let delFrom = -1, instr: Piece[] = [] // kod pola (np. odnośnika) też bywa podzielony na kawałki
  const flush = () => { if (instr.length && LINK.test(instr.map((x) => x.text).join(''))) out.groups.push(instr); instr = [] }
  const group = () => { for (let i = stack.length - 1; i >= 0; i--) if (stack[i].group) return stack[i].group!; return null }
  for (const m of xml.matchAll(TAG)) {
    if (!m[2]) continue
    const name = m[2], loc = local(name), start = m.index, end = start + m[0].length
    if (m[1]) { // znacznik zamykający
      const top = stack.pop()
      if (!top || top.name !== name) throw new Error('Uszkodzony plik Worda')
      if (top.group?.length) out.groups.push(top.group)
      if (delFrom >= 0 && stack.length === delFrom) { out.dels.push([top.start, end]); delFrom = -1 }
      if (loc === 'ext' && /svgBlip/.test(xml.slice(top.end, start))) out.svg.push([top.start, end])
      if (delFrom >= 0 || top.end > start) continue
      const inner = () => dec(xml.slice(top.end, start))
      if (xml.slice(top.end, start).includes('<')) continue
      if (loc === 't' || (loc === 'v' && charts)) (group() ?? (out.groups[out.groups.push([]) - 1])).push({ a: top.end, b: start, text: inner(), tag: top.start })
      else if (loc === 'instrText') instr.push({ a: top.end, b: start, text: inner() })
      else if (everyText && top.end !== start) out.groups.push([{ a: top.end, b: start, text: inner() }])
      continue
    }
    const attrsAt = start + m[0].indexOf(m[3], name.length + 1)
    if (m[3] && delFrom < 0) for (const x of m[3].matchAll(ATTR)) {
      const v = x[2] ?? x[3] ?? '', a = attrsAt + x.index + x[0].length - 1 - v.length
      out.attrs.push({ a, b: a + v.length, name: x[1], value: dec(v), el: loc })
    }
    if (delFrom < 0 && (name === 'w:del' || name === 'w:moveFrom')) { if (m[4]) out.dels.push([start, end]); else delFrom = stack.length }
    if (loc === 'fldChar') flush()
    if (m[4]) { if (delFrom < 0 && /^(tab|br|cr|noBreakHyphen)$/.test(loc) && !stack.some((s) => local(s.name) === 'tabs')) group()?.push({ a: end, b: end, text: loc === 'tab' ? '\t' : loc === 'noBreakHyphen' ? '-' : '\n', fixed: true }) }
    else stack.push({ name, start, end, group: loc === 'p' ? [] : undefined })
  }
  flush()
  return out
}
const isPerson = (n: string) => /(^|:)(author|initials|userId)$/.test(n)
/** Atrybuty, w których Word trzyma tekst wpisany przez człowieka: opis obrazka, pole z odnośnikiem, tytuł kontrolki. */
const isHuman = (x: Attr) => (/^(docPr|cNvPr)$/.test(x.el) && /^(descr|title|name)$/.test(x.name)) || (x.el === 'fldSimple' && x.name === 'w:instr' && LINK.test(x.value)) || (/^(alias|tag)$/.test(x.el) && x.name === 'w:val')

const RELS = /<Relationship\s[^>]*>/g
const rel = (tag: string, name: string) => dec(tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`))?.slice(1).find((x) => x !== undefined) ?? '')
const names = (zip: PizZip) => Object.keys(zip.files).filter((n) => !zip.files[n].dir)
const links = (xml: string) => (xml.match(RELS) ?? []).filter((t) => rel(t, 'TargetMode') === 'External').map((t) => rel(t, 'Target'))
const lines = (p: Parsed) => p.groups.map((g) => g.map((x) => x.text).join(''))

export function readDocx(buf: ArrayBuffer): Read {
  const zip = openZip(buf), all = names(zip), by = new Map<string, string[]>(), warnings: string[] = []
  if (!all.includes('word/document.xml')) throw new Error('To nie jest dokument Worda')
  const put = (l: string, t: string[]) => { const x = t.filter((s) => s.trim()); if (x.length) by.set(l, [...(by.get(l) ?? []), ...x]) }
  let changes = false
  for (const n of all.filter(isText)) {
    const p = parse(read(zip, n), n.startsWith('customXml/')), label = LABELS.find(([r]) => r.test(n))?.[1] ?? 'Inne elementy'
    changes ||= p.dels.length > 0
    put(label, lines(p))
    put('Opisy obrazów i pól', p.attrs.filter((x) => isHuman(x) && !/^(Obraz|Picture|Grafika|Image|Rysunek|Text Box|Pole tekstowe|Rectangle|Prostokąt) ?\d*$/.test(x.value)).map((x) => x.value))
    put('Autorzy zmian i komentarzy (zostaną usunięci)', [...new Set(p.attrs.filter((x) => isPerson(x.name)).map((x) => x.value))])
  }
  for (const n of all.filter((x) => x.startsWith('word/') && x.endsWith('.rels'))) put('Odnośniki', links(read(zip, n)))
  for (const n of all.filter((x) => META.test(x))) put('Metadane (zostaną usunięte)', parse(read(zip, n), true).groups.map((g) => g[0].text).filter((t) => /\p{L}{3}/u.test(t) && !/^(Microsoft|Normal|en-US|pl-PL)/.test(t)))
  const media = all.filter((n) => n.startsWith('word/media/')).length, emb = all.filter((n) => /^word\/(embeddings|activeX)\//.test(n)).length, alt = all.filter(isForeign).length
  if (changes) warnings.push('Dokument ma śledzone zmiany. Usunięty tekst nie trafi do kopii.')
  const pics = idPics(zip).size
  if (media > pics) warnings.push(`Dokument zawiera obrazy większe niż logo albo podpis (${media - pics}). Program ich nie czyta, więc sprawdź w Wordzie, czy nie ma na nich danych, albo zaznacz przy zapisie „Usuń też wszystkie pozostałe obrazy”.`)
  if (emb) warnings.push(`Osadzone obiekty, np. arkusz Excela (${emb}), zostaną usunięte. Zostanie tylko ich obrazek.`)
  if (alt) warnings.push(`Wklejone w całości inne dokumenty (${alt}) zostaną usunięte, bo program nie umie ich przeczytać.`)
  return { segments: [...by].map(([label, t]) => ({ label, text: t.join('\n') })), warnings, pics }
}
/** Obrazy, które zwykle są logo, podpisem albo pieczątką: wszystkie z nagłówka i stopki oraz małe obrazy z treści. */
function idPics(zip: PizZip): Set<string> {
  const out = new Set<string>()
  for (const f of names(zip)) {
    const m = /^word\/(document|header\d*|footer\d*)\.xml$/.exec(f), rels = `word/_rels/${m?.[1]}.xml.rels`
    if (!m || !zip.files[rels]) continue
    const at = new Map((read(zip, rels).match(RELS) ?? []).filter((t) => /media\//.test(rel(t, 'Target'))).map((t) => [rel(t, 'Id'), rel(t, 'Target').replace(/^\//, '').replace(/^(?!word\/)/, 'word/')]))
    if (m[1] !== 'document') { for (const p of at.values()) out.add(p); continue }
    for (const [box] of read(zip, f).matchAll(/<w:(drawing|pict|object)[\s>][\s\S]*?<\/w:\1>/g)) {
      const e = /<wp:extent\s[^>]*>/.exec(box)?.[0], css = (n: string) => { const q = new RegExp(`[";\\s]${n}:([\\d.]+)(pt|in|cm|mm)?`).exec(box); return q ? +q[1] * ({ in: 72, cm: 28.35, mm: 2.835 }[q[2] ?? ''] ?? 1) : Infinity }
      const w = e ? +rel(e, 'cx') / 12700 : css('width'), h = e ? +rel(e, 'cy') / 12700 : css('height')
      if (w <= 300 && h <= 200 && w * h <= 25_000) for (const [, id] of box.matchAll(/\br:(?:embed|id|link)="([^"]+)"/g)) if (at.has(id)) out.add(at.get(id)!)
    }
  }
  return out
}
/** Pliki w środku .docx, których nie umiemy przeczytać, więc nie mogą przejść do wyniku. */
const isForeign = (n: string) => n.startsWith('word/') && !/\.(xml|rels|png|jpe?g|gif|bmp|tiff?|emf|wmf|svg|wdp|odttf|fntdata)$/i.test(n) && !/^word\/(embeddings|activeX)\//.test(n)

const GREY_PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR42mO4DwAA2wDasQe7KwAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))

type Edit = [number, number, string]
const applyEdits = (s: string, ed: Edit[]) => {
  let out = '', last = 0
  for (const [a, b, t] of ed.sort((x, y) => x[0] - y[0] || x[1] - y[1])) { if (a < last) continue; out += s.slice(last, a) + t; last = b }
  return out + s.slice(last)
}

export function writeDocx(buf: ArrayBuffer, reg: Registry, noImages: boolean, noLogo = false): { data: Uint8Array; n: number; issues: string[] } {
  const zip = openZip(buf), issues: string[] = []
  let n = 0
  const rep = (t: string) => { const r = reg.replace(t); n += r.n; return r.n ? r.text : null }
  const drop = new Set(noImages ? names(zip).filter((x) => /\/media\//.test(x)) : noLogo ? idPics(zip) : [])
  for (const f of drop) zip.remove(f)
  const cut = drop.size > 0
  for (const f of names(zip)) {
    if (/^word\/(embeddings|activeX)\//.test(f) && !f.endsWith('.rels') && !f.endsWith('.xml')) { zip.file(f, new Uint8Array(0)); continue }
    if (isForeign(f)) { zip.file(f, new Uint8Array(0)); continue }
    if (f.startsWith('docProps/thumbnail')) { zip.remove(f); continue } // miniatura pierwszej strony pokazywałaby oryginał
    if (!/\.(xml|rels)$/.test(f)) continue
    const xml = read(zip, f)
    let out = xml
    if (f === '[Content_Types].xml') { if (cut && !/Extension="png"/i.test(xml)) out = xml.replace(/(<Types[^>]*>)/, '$1<Default Extension="png" ContentType="image/png"/>') }
    else if (META.test(f)) { // zostawiamy tylko liczniki i daty
      out = stripMeta(xml, f.includes('custom'))
    } else if (f.endsWith('.rels')) {
      out = xml.replace(RELS, (t) => {
        const target = rel(t, 'Target'), type = rel(t, 'Type')
        if (type.endsWith('/thumbnail')) return ''
        if (rel(t, 'TargetMode') === 'External') { const r = rep(target); return r === null ? t : t.replace(/(\sTarget\s*=\s*)("[^"]*"|'[^']*')/, (_m, a) => `${a}"${enc(r)}"`) }
        if (/media\//.test(target) && drop.has(target.replace(/^\//, '').replace(/^(?!word\/)/, f.startsWith('word/glossary/') ? 'word/glossary/' : 'word/'))) return t.replace(/(\sTarget\s*=\s*)("[^"]*"|'[^']*')/, (_m, a) => `${a}"${target.replace(/[^/]+$/, 'pusty.png')}"`)
        return t
      })
    } else if (isText(f)) {
      const p = parse(xml, f.startsWith('customXml/')), ed: Edit[] = p.dels.map(([a, b]) => [a, b, ''])
      if (cut) for (const [a, b] of p.svg) ed.push([a, b, ''])
      const gone = (x: number) => p.dels.some(([a, b]) => x >= a && x < b)
      for (const x of p.attrs) {
        if (isPerson(x.name)) ed.push([x.a, x.b, 'Autor'])
        else if (isHuman(x)) { const r = rep(x.value); if (r !== null) ed.push([x.a, x.b, enc(r)]) }
      }
      for (const g of p.groups) if (!gone(g[0].a)) n += replaceGroup(g, reg, ed, xml)
      out = applyEdits(xml, ed)
    }
    if (out !== xml) zip.file(f, u8.encode(out.replace(/^\ufeff/, '').replace(/^(<\?xml[^>]*encoding=)["']utf-16["']/i, '$1"UTF-8"')))
  }
  if (cut) for (const d of ['word/media/', 'word/glossary/media/']) zip.file(d + 'pusty.png', GREY_PNG)
  return { data: zip.generate({ type: 'uint8array', compression: 'DEFLATE' }), n, issues }
}
/** Metadane zagnieżdżone (np. tytuły w app.xml): wycinamy całe elementy najwyższego poziomu spoza dozwolonej listy. */
function stripMeta(xml: string, all: boolean): string {
  const ed: Edit[] = [], stack: { loc: string; start: number }[] = []
  for (const m of xml.matchAll(TAG)) {
    if (!m[2]) continue
    if (m[1]) { const t = stack.pop()!; if (stack.length === 1 && (all || !SAFE_META.has(t.loc))) ed.push([t.start, m.index + m[0].length, '']) }
    else if (m[4]) { if (stack.length === 1 && (all || !SAFE_META.has(local(m[2])))) ed.push([m.index, m.index + m[0].length, '']) }
    else stack.push({ loc: local(m[2]), start: m.index })
  }
  return applyEdits(xml, ed)
}

function replaceGroup(g: Piece[], reg: Registry, ed: Edit[], xml: string): number {
  const full = g.map((p) => p.text).join(''), hits = reg.spans(full, true)
  if (!hits.length) return 0
  const text = g.map((p) => p.text), starts: number[] = []
  let pos = 0
  for (const p of g) { starts.push(pos); pos += p.text.length }
  for (const [s, e, x] of [...hits].reverse()) { // od końca, żeby wcześniejsze pozycje się nie przesunęły
    let first = true
    g.forEach((p, i) => {
      const a = starts[i], b = a + p.text.length
      if (p.fixed || b <= s || a >= e) return
      const ls = Math.max(s, a) - a, le = Math.min(e, b) - a
      text[i] = text[i].slice(0, ls) + (first ? reg.token(x) : '') + text[i].slice(le)
      first = false
    })
  }
  g.forEach((p, i) => {
    if (p.fixed || text[i] === p.text) return
    ed.push([p.a, p.b, enc(text[i])])
    // spacja na brzegu tekstu bez tego atrybutu zostałaby przez Worda zignorowana
    if (p.tag !== undefined && xml.startsWith('<w:t>', p.tag)) ed.push([p.tag + 4, p.tag + 4, ' xml:space="preserve"'])
  })
  return hits.length
}

/** Tekst gotowego pliku do ponownej kontroli: wszystko, co dałoby się z niego wyczytać. */
export function docxText(data: Uint8Array): string {
  const zip = new PizZip(data), out: string[] = []
  for (const f of names(zip)) {
    if (f.endsWith('.rels')) out.push(...links(read(zip, f)))
    else if (isText(f) || META.test(f)) {
      const p = parse(read(zip, f), META.test(f) || f.startsWith('customXml/'))
      out.push(...lines(p), ...p.attrs.filter((x) => isHuman(x) || isPerson(x.name)).map((x) => x.value))
      if (p.dels.length) out.push(read(zip, f))
    }
  }
  return out.join('\n')
}
