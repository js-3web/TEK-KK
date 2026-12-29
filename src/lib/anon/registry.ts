// Rejestr znalezisk całej paczki dokumentów. Decyzja dotyczy WARTOŚCI, nie pojedynczego miejsca:
// odznaczona „Warszawa” zostaje widoczna we wszystkich plikach, dodany „Nowak” znika ze wszystkich.
// Ta sama osoba ma wszędzie ten sam znacznik, np. [OSOBA_3], więc Claude nadal rozumie, kto jest kim.
// To pseudonimizacja (art. 4 pkt 5 RODO): z kluczem dane da się odtworzyć, dlatego klucz zostaje u Ciebie.
import { CATEGORIES, LEGAL, NUMERIC, OFF_BY_DEFAULT, SECOND, digits, norm, prefixLen, type Cat, type Finding, type Source } from './detect'

export type Mode = 'max' | 'balanced' | 'min'
/** Od jakiej pewności (1-3) trafienie jest domyślnie ukrywane: [zwykłe, osoby]. */
const THR: Record<Mode, [number, number]> = { max: [1, 1], balanced: [2, 2], min: [3, 2] }
const PROPER = new Set<Cat>(['OSOBA', 'FIRMA', 'MIEJSCOWOSC', 'MIEJSCE', 'URZAD'])
const NAMES = new Set<Cat>(['OSOBA', 'FIRMA', 'MIEJSCOWOSC', 'MIEJSCE'])
const EDGE = ' \t\n,;:„”"\'«»()[]{}–-'

export interface Entry {
  key: string; value: string; cat: Cat; group: string; src: Source; on: boolean; conf: number
  user: boolean | null // decyzja człowieka; null = decyduje tryb i kategoria
  count: number; docs: Set<string>; no: number // kolejność znalezienia
  pat: string; words: string[]; lb: boolean; rb: boolean; upper: boolean; exact: boolean // przygotowany wzorzec do szukania
}
export type Span = [number, number, Entry]

/** Odmiana tego samego wyrazu? Wspólny początek i podobna długość, wyraz po wyrazie. */
export function similar(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((x, i) => {
    const y = b[i]
    return x === y || (Math.abs(x.length - y.length) <= 3 && prefixLen(x, y) >= Math.max(4, Math.min(x.length, y.length) - 2))
  })
}

/** Mała litera bez zmiany długości tekstu, żeby pozycje znaków się nie przesunęły. */
const lower = (s: string) => { const l = s.toLowerCase(); return l.length === s.length ? l : [...s].map((c) => (c.toLowerCase().length === c.length ? c.toLowerCase() : c)).join('') }
/** Początek wartości, po którym szukamy jej w spisie: do trzech znaków, ale tylko do pierwszego odstępu lub kreski. */
const start = (s: string, i: number) => { let n = 1; while (n < 3 && i + n < s.length && !/[\s-]/.test(s[i + n - 1]) && !/[\s-]/.test(s[i + n])) n++; return s.slice(i, i + n) }
const WS = /\s/, WORD = /[\p{L}\p{N}]/u

/** Sprowadza tekst do prostej postaci: skleja wyraz przeniesiony do nowego wiersza („Kowal-/ski”),
 *  usuwa niewidoczne znaki i rozkłada ligatury. `at` mówi, z którego miejsca oryginału pochodzi każdy znak. */
const ODD = /(?<=\p{L})[-\u00ad\u2010\u0002]\s*\n\s*(?=\p{Ll})|[\u00ad\u200b-\u200f\u2060\ufeff]|\P{M}\p{M}+|[\ufb00-\ufb06]/gu
export function fold(text: string): { t: string; at: Int32Array | null } {
  let t = '', last = 0
  const at: number[] = []
  const keep = (a: number, b: number) => { t += text.slice(a, b); for (let i = a; i < b; i++) at.push(i) }
  for (const m of text.matchAll(ODD)) {
    const c = m[0], out = /^[\ufb00-\ufb06]/.test(c) ? c.normalize('NFKC') : /\p{M}/u.test(c) ? c.normalize('NFC') : ''
    if (out === c) continue
    keep(last, m.index); t += out
    for (let i = 0; i < out.length; i++) at.push(m.index)
    last = m.index + c.length
  }
  if (!last) return { t: text, at: null }
  keep(last, text.length); at.push(text.length)
  return { t, at: Int32Array.from(at) }
}

const push = <T,>(m: Map<string, T[]>, k: string, v: T) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]) }
export class Registry {
  entries = new Map<string, Entry>()
  catOn: Record<Cat, boolean>
  mode: Mode = 'balanced'
  private tokens = new Map<string, string>()
  // Spisy pomocnicze: przy tysiącach nazwisk porównywanie każdego z każdym trwałoby minuty, więc porównujemy tylko te, które zaczynają się tak samo.
  private byWord = new Map<string, Entry[]>(); private bySurname = new Map<string, string[]>()
  private counter = new Map<string, number>()
  private groupConf = new Map<string, number>()
  private index: ({ m: Map<string, Entry[]>; first: Set<string> } | null)[] = [null, null]
  private lemma: (v: string) => string
  constructor(lemma: (v: string) => string = (v) => v) {
    this.lemma = lemma
    this.catOn = Object.fromEntries((Object.keys(CATEGORIES) as Cat[]).map((c) => [c, !OFF_BY_DEFAULT.includes(c)])) as Record<Cat, boolean>
  }
  private dirty() { this.index = [null, null] }

  // ---------- grupy: jedna osoba albo firma = jeden znacznik ----------
  private groupKey(value: string, cat: Cat, hint?: string): string {
    if (NUMERIC.has(cat)) return cat + ':' + digits(value)
    if (cat === 'FIRMA') return cat + ':' + norm(value.replace(LEGAL, '')).replace(/^[ .,]+|[ .,]+$/g, '')
    if (NAMES.has(cat)) return cat + ':' + norm(hint || this.lemma(value))
    return cat + ':' + norm(value)
  }
  /** Samo „Kowalski” dołącza do „Jan Kowalski” (i odwrotnie). */
  private linkSurname(group: string): string {
    const w = group.slice(group.indexOf(':') + 1).split(' ')
    for (const g of this.bySurname.get(w.at(-1)!) ?? []) {
      if (g === group) continue
      const o = g.slice(6).split(' ')
      if ((w.length === 1 && o.length > 1 && o.at(-1) === w[0]) || (w.length > 1 && o.length === 1 && w.at(-1) === o[0])) return g
    }
    return group
  }
  /** Polska odmiana: „Osielsko” i „Osielsku”, „Nowak” i „Nowakiem” dostają ten sam znacznik. */
  private similarGroup(words: string[], cat: Cat): string | null {
    // „similar” wymaga tego samego początku (co najmniej 4 litery albo cały wyraz), więc wystarczą wartości z tym samym pierwszym lub ostatnim wyrazem
    const near = [...new Set([words[0], words.at(-1)!].flatMap((x) => this.byWord.get(x.slice(0, 4)) ?? []))].sort((a, b) => a.no - b.no)
    // „J. Kowalski” to „Jan Kowalski”, o ile w paczce jest tylko jeden Kowalski na J
    if (cat === 'OSOBA' && words.length > 1) {
      const ini = (a: string[], b: string[]) => a[0].endsWith('.') && !b[0].endsWith('.') && a[0][0] === b[0][0] && similar(a.slice(-1), b.slice(-1))
      const g = new Set(near.filter((e) => e.cat === cat && e.words.length > 1 && (ini(words, e.words) || ini(e.words, words))).map((e) => e.group))
      if (g.size === 1) return [...g][0]
    }
    for (const e of near) {
      if (e.cat !== cat) continue
      if (similar(words, e.words)) return e.group
      if (cat === 'OSOBA' && (words.length === 1) !== (e.words.length === 1) && similar(words.slice(-1), e.words.slice(-1))) return e.group
    }
    return null
  }
  private ensureToken(group: string, cat: Cat) {
    if (this.tokens.has(group)) return
    const n = (this.counter.get(cat) ?? 0) + 1
    this.counter.set(cat, n); this.tokens.set(group, `[${cat}_${n}]`)
    if (group.startsWith('OSOBA:')) push(this.bySurname, group.slice(6).split(' ').at(-1)!, group)
  }
  token = (e: Entry) => this.tokens.get(e.group)!

  add(f: Finding, doc?: string, on?: boolean): Entry | null {
    let a = 0, b = f.value.length
    while (a < b && EDGE.includes(f.value[a])) a++
    while (b > a && EDGE.includes(f.value[b - 1])) b--
    const value = f.value.slice(a, b)
    if (value.length < 2) return null
    const key = norm(value)
    let e = this.entries.get(key)
    if (!e) {
      const words = (f.cat === 'OSOBA' ? key.replace(/(?<=(?<!\p{L})\p{L}\.)(?=\p{L}{2})/gu, ' ') : key).split(' ')
      let group = this.groupKey(value, f.cat, f.hint)
      if (f.cat === 'OSOBA') group = this.linkSurname(group)
      if (!this.tokens.has(group) && NAMES.has(f.cat)) group = this.similarGroup(words, f.cat) ?? group
      this.ensureToken(group, f.cat)
      e = {
        key, value, cat: f.cat, group, src: f.src, conf: f.conf, on: true, user: null, count: 0, docs: new Set(), no: this.entries.size,
        pat: value.length < 4 ? value.replace(/\s+/g, ' ') : lower(value).replace(/\s+/g, ' '), words, lb: WORD.test(value[0]), rb: WORD.test(value.at(-1)!), exact: value.length < 4,
        upper: false,
      }
      this.entries.set(key, e)
      for (const x of new Set([words[0].slice(0, 4), words.at(-1)!.slice(0, 4)])) push(this.byWord, x, e)
    } else e.conf = Math.max(e.conf, f.conf)
    if (f.src === 'reczne' && on) e.src = 'reczne'
    // „Mróz” (nazwisko) szukamy tylko z wielkiej litery, żeby nie zasłaniać zwykłego słowa „mróz”
    e.upper = PROPER.has(e.cat) && e.src !== 'reczne' && e.src !== 'slownik' && e.words.length === 1 && /^\p{Lu}/u.test(e.value)
    if (on !== undefined) e.user = on
    if (doc) e.docs.add(doc)
    this.bump(e); e.on = this.byDefault(e); this.dirty()
    return e
  }

  /** Dołącza inną formę znanej osoby albo firmy („Kowalskiemu”, „Budexu”): ten sam znacznik, prawdopodobne trafienie. */
  attach(value: string, to: Entry, doc?: string) {
    const e = this.add({ value, cat: to.cat, src: 'odmiana', conf: 2 }, doc)
    if (!e || e.group === to.group || e.conf > 2) return
    e.cat = to.cat; e.group = to.group; this.bump(e); e.on = this.byDefault(e); this.dirty()
  }

  // ---------- pewność i tryb ----------
  private bump(e: Entry) { this.groupConf.set(e.group, Math.max(this.groupConf.get(e.group) ?? 1, e.conf)) }
  /** Samo nazwisko znanej skądinąd osoby jest co najmniej prawdopodobne: lepiej je ukryć niż ujawnić. */
  effConf = (e: Entry) => Math.max(e.conf, Math.min(this.groupConf.get(e.group) ?? 1, 2))
  private byDefault(e: Entry): boolean {
    if (e.user !== null) return e.user
    return this.catOn[e.cat] && this.effConf(e) >= THR[this.mode][e.cat === 'OSOBA' ? 1 : 0]
  }
  refresh() { for (const e of this.entries.values()) e.on = this.byDefault(e); this.dirty() }
  setMode(m: Mode) { this.mode = m; this.refresh() }
  setUser(key: string, on: boolean) { const e = this.entries.get(key); if (e) { e.user = e.on = on; this.dirty() } }
  setCategory(key: string, cat: Cat) {
    const e = this.entries.get(key)
    if (!e) return
    e.cat = cat; e.group = cat + ':' + key; e.upper = e.upper && PROPER.has(cat)
    this.ensureToken(e.group, cat); this.bump(e); e.on = this.byDefault(e); this.dirty()
  }
  /** Przełączenie całej kategorii kasuje pojedyncze decyzje w tej kategorii. */
  setCatOn(cat: Cat, on: boolean) {
    this.catOn[cat] = on
    for (const e of this.entries.values()) if (e.cat === cat) e.user = null
    this.refresh()
  }

  // ---------- szukanie wartości w tekście ----------
  private lookup(onlyOn: boolean) {
    const k = onlyOn ? 1 : 0
    if (!this.index[k]) {
      const m = new Map<string, Entry[]>(), first = new Set<string>()
      for (const e of [...this.entries.values()].filter((x) => x.on || !onlyOn).sort((a, b) => b.value.length - a.value.length)) {
        const c = start(e.pat.toLowerCase(), 0), l = m.get(c)
        if (l) l.push(e); else m.set(c, [e])
        first.add(c[0])
      }
      this.index[k] = { m, first }
    }
    return this.index[k]!
  }
  /** Koniec dopasowania albo -1. Odstęp pasuje do dowolnych odstępów, bo w PDF nazwisko bywa złamane do nowego wiersza. */
  private match(e: Entry, src: string, i: number): number {
    const p = e.pat
    for (let k = 0; k < p.length; k++) {
      if (p[k] === ' ') { if (!WS.test(src[i] ?? '')) return -1; while (i < src.length && WS.test(src[i])) i++; continue }
      if (src[i] !== p[k]) return -1
      i++
      if (p[k] === '-' && src[i] === '\n' && k + 1 < p.length) while (WS.test(src[i] ?? '')) i++
    }
    return i
  }
  /** Wszystkie wystąpienia znanych wartości, najdłuższe mają pierwszeństwo.
   *  onlyOn: tylko wartości do ukrycia. anyCase: bez wymogu wielkiej litery (nazwy plików, kontrola wyniku). */
  spans(text: string, onlyOn = false, anyCase = false): Span[] {
    const { m: idx, first } = this.lookup(onlyOn), out: Span[] = []
    if (!idx.size) return out
    const { t, at } = fold(text), low = lower(t)
    let end = 0 // koniec poprzedniego trafienia
    for (let i = 0; i < t.length; i++) {
      if (!first.has(low[i])) continue
      const inWord = i > 0 && WORD.test(t[i - 1])
      if (inWord && WORD.test(t[i])) continue // środek wyrazu: żadna wartość się tu nie zaczyna
      // spis ma klucze z trzech, dwóch albo jednego znaku (krótsze, gdy dalej jest odstęp lub kreska), najdłuższe wartości mają pierwszeństwo
      const k3 = start(low, i), lists = [idx.get(k3), k3.length > 2 ? idx.get(k3.slice(0, 2)) : undefined, k3.length > 1 ? idx.get(k3[0]) : undefined].filter((x) => !!x), list = lists.length > 1 ? lists.flat().sort((a, b) => b.value.length - a.value.length) : lists[0]
      if (!list) continue
      for (const e of list) {
        if ((e.lb && inWord) || (e.upper && !anyCase && t[i] === low[i])) continue
        const j = this.match(e, e.exact ? t : low, i)
        if (j < 0 || (e.rb && j < t.length && WORD.test(t[j]))) continue
        let a = i, b = j
        if (e.cat === 'OSOBA') { // podwójne nazwisko znika całe, nawet gdy znamy tylko jego połowę
          b += SECOND.exec(t.slice(j, j + 40))?.[0].length ?? 0
          a -= /(?<![\p{L}\p{N}])\p{Lu}\p{Ll}+-$/u.exec(t.slice(Math.max(end, i - 40), i))?.[0].length ?? 0
        }
        out.push(at ? [at[a], at[b], e] : [a, b, e])
        end = b; i = b - 1
        break
      }
    }
    return out
  }
  replace(text: string, anyCase = false): { text: string; n: number } {
    const sp = this.spans(text, true, anyCase)
    let out = '', last = 0
    for (const [s, e, x] of sp) { out += text.slice(last, s) + this.token(x); last = e }
    return { text: out + text.slice(last), n: sp.length }
  }
}
