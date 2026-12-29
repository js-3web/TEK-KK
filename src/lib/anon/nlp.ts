// Model językowy w przeglądarce: rozpoznaje w polskim tekście osoby, firmy
// i miejscowości, a wyrazom przywraca formę podstawową („Kowalskiemu” → „Kowalski”).
//
// To te same wagi, których używa biblioteka spaCy (pl_core_news_md 3.8.0, GPL-3.0),
// przepisane skryptem scripts/model-jezykowy.py. Tu jest tylko kod, który je liczy:
//   1. tekst dzielimy na wyrazy,
//   2. każdy wyraz zamieniamy na 96 liczb (jego skrót, początek, końcówka, kształt),
//   3. cztery warstwy sieci „patrzą” na sąsiednie wyrazy, stąd model zna kontekst,
//   4. na końcu dla każdego wyrazu wybieramy: początek nazwy, środek, koniec albo nic.

export interface Tok { text: string; s: number; e: number; space: boolean; norm?: string }
export interface Ent { a: number; b: number; label: string }
export interface Tagged { propn: (i: number) => boolean; lemma: (i: number) => string }

interface Head {
  seeds: { t: number[]; n: number[] }; moves: string[]; labels: number[]; trees: (string | number)[][]
  symbols: Record<string, number>; norms: Record<string, string>; special: Record<string, [string, string | null][]>
  prefix: string; suffix: string; infix: string; url: string
  sections: Record<string, { o: number; t: string; s: number[] }>
}

const SPACE = /^[\t-\r\x1c-\x20\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+$/
const isSpaceCode = (c: number) => (c >= 9 && c <= 13) || (c >= 28 && c <= 32) || c === 0x85 || c === 0xa0 || c === 0x1680 || (c >= 0x2000 && c <= 0x200a) || c === 0x2028 || c === 0x2029 || c === 0x202f || c === 0x205f || c === 0x3000
export const isSpaceTok = (t: string) => SPACE.test(t)
export const isAlpha = (t: string) => /^\p{L}+$/u.test(t)
export const isUpper = (t: string) => t !== t.toLowerCase() && t === t.toUpperCase()
/** Jak „istitle” w Pythonie: każdy człon zaczyna się wielką literą, reszta jest mała. */
export function isTitle(t: string): boolean {
  let prev = false, any = false
  for (const c of t) {
    const up = c !== c.toLowerCase(), lo = c !== c.toUpperCase()
    if (up) { if (prev) return false; prev = any = true } else if (lo) { if (!prev) return false; any = true } else prev = false
  }
  return any
}
function shape(t: string): string {
  if (t.length >= 100) return 'LONG'
  let out = '', last = '', seq = 0
  for (const c of t) {
    const k = /\p{L}/u.test(c) ? (/\p{Lu}/u.test(c) ? 'X' : 'x') : /[\p{Nd}²³¹⁰-⁹₀-₉]/u.test(c) ? 'd' : c
    if (k === last) seq++
    else { seq = 0; last = k }
    if (seq < 4) out += k
  }
  return out
}

// ---------- skróty (hash): zamiana wyrazu na liczbę 64-bitową, tak samo jak w spaCy ----------
const M64 = (1n << 64n) - 1n, MM = 0xc6a4a7935bd1e995n, enc = new TextEncoder()
function murmur64(str: string): bigint {
  const b = enc.encode(str), n = b.length
  let h = 1n ^ ((BigInt(n) * MM) & M64), i = 0
  for (; i + 8 <= n; i += 8) {
    let k = 0n
    for (let j = 7; j >= 0; j--) k = (k << 8n) | BigInt(b[i + j])
    k = (k * MM) & M64; k ^= k >> 47n; k = (k * MM) & M64
    h = ((h ^ k) * MM) & M64
  }
  if (i < n) {
    let k = 0n
    for (let j = n - 1; j >= i; j--) k = (k << 8n) | BigInt(b[j])
    h = ((h ^ k) * MM) & M64
  }
  h ^= h >> 47n; h = (h * MM) & M64
  return h ^ (h >> 47n)
}
const fmix = (x: bigint) => { x ^= x >> 33n; x = (x * 0xff51afd7ed558ccdn) & M64; x ^= x >> 33n; x = (x * 0xc4ceb9fe1a85ec53n) & M64; return x ^ (x >> 33n) }
/** Cztery numery wierszy w tabeli cech (każda cecha to suma czterech wierszy). */
function buckets(id: bigint, seed: number, rows: number): number[] {
  const s = BigInt(seed)
  let h1 = (id * 0x87c37b91114253d5n) & M64
  h1 = ((h1 << 31n) | (h1 >> 33n)) & M64
  h1 = (h1 * 0x4cf5ad432745937fn) & M64
  h1 ^= s ^ 8n
  let h2 = s ^ 8n
  h1 = (h1 + h2) & M64; h2 = (h2 + h1) & M64
  h1 = fmix(h1); h2 = fmix(h2)
  h1 = (h1 + h2) & M64; h2 = (h2 + h1) & M64
  return [h1 & 0xffffffffn, h1 >> 32n, h2 & 0xffffffffn, h2 >> 32n].map((x) => Number(x) % rows)
}

// ---------- rachunki na macierzach ----------
/** Suma iloczynów wiersza W i wektora x. */
function dot(W: Float32Array, wo: number, x: Float32Array, xo: number, n: number): number {
  let a = 0, b = 0, c = 0, d = 0
  for (let i = 0; i < n; i += 4) {
    a += W[wo + i] * x[xo + i]
    b += W[wo + i + 1] * x[xo + i + 1]
    c += W[wo + i + 2] * x[xo + i + 2]
    d += W[wo + i + 3] * x[xo + i + 3]
  }
  return a + b + c + d
}
// Najcięższe mnożenia robi krótki program WebAssembly (źródło: scripts/mnozenie.wat).
const MUL = 'AGFzbQEAAAABDgJgAXsBfWAFf39/f38AAwMCAAEFAwEAAQcNAgNtZW0CAANtdWwAAQqpBQIZACAA/R8AIAD9HwGSIAD9HwIgAP0fA5KSC4wFAgZ/CnsgA0ECdCEHIAEgB2ohBQJAA0AgAkEESQ0BIAAgB2ohCCAIIAdqIQkgCSAHaiEK/QwAAAAAAAAAAAAAAAAAAAAAIQ39DAAAAAAAAAAAAAAAAAAAAAAhDv0MAAAAAAAAAAAAAAAAAAAAACEP/QwAAAAAAAAAAAAAAAAAAAAAIRD9DAAAAAAAAAAAAAAAAAAAAAAhEf0MAAAAAAAAAAAAAAAAAAAAACES/QwAAAAAAAAAAAAAAAAAAAAAIRP9DAAAAAAAAAAAAAAAAAAAAAAhFCABIQYDQCAG/QAEACELIAb9AAQQIQwgDSAA/QAEACAL/eYB/eQBIQ0gDiAA/QAEECAM/eYB/eQBIQ4gAEEgaiEAIA8gCP0ABAAgC/3mAf3kASEPIBAgCP0ABBAgDP3mAf3kASEQIAhBIGohCCARIAn9AAQAIAv95gH95AEhESASIAn9AAQQIAz95gH95AEhEiAJQSBqIQkgEyAK/QAEACAL/eYB/eQBIRMgFCAK/QAEECAM/eYB/eQBIRQgCkEgaiEKIAZBIGohBiAGIAVJDQALIAQgDSAO/eQBEAA4AgAgBCAPIBD95AEQADgCBCAEIBEgEv3kARAAOAIIIAQgEyAU/eQBEAA4AgwgCiEAIARBEGohBCACQQRrIQIMAAsLAkADQCACRQ0B/QwAAAAAAAAAAAAAAAAAAAAAIQ39DAAAAAAAAAAAAAAAAAAAAAAhDiABIQYDQCANIAD9AAQAIAb9AAQA/eYB/eQBIQ0gDiAA/QAEECAG/QAEEP3mAf3kASEOIABBIGohACAGQSBqIQYgBiAFSQ0ACyAEIA0gDv3kARAAOAIAIARBBGohBCACQQFrIQIMAAsLCw=='
class Wasm {
  private mem: WebAssembly.Memory; private mul: (w: number, x: number, rows: number, n: number, out: number) => void
  private top = 0
  private at: number
  x = new Float32Array(0); out = new Float32Array(0)
  constructor() {
    const i = new WebAssembly.Instance(new WebAssembly.Module(Uint8Array.from(atob(MUL), (c) => c.charCodeAt(0))))
    this.mem = i.exports.mem as WebAssembly.Memory; this.mul = i.exports.mul as Wasm['mul']
    this.at = this.alloc(new Float32Array(1024 + 4096))
  }
  /** Wkłada liczby do pamięci programu i zwraca ich adres. */
  alloc(a: Float32Array): number {
    const p = this.top; this.top += a.byteLength
    const need = this.top - this.mem.buffer.byteLength
    if (need > 0) this.mem.grow(Math.ceil(need / 65536))
    new Float32Array(this.mem.buffer, p, a.length).set(a)
    this.x = new Float32Array(this.mem.buffer, this.at ?? 0, 1024); this.out = new Float32Array(this.mem.buffer, (this.at ?? 0) + 4096, 4096)
    return p
  }
  run(w: number, rows: number, n: number) { this.mul(w, this.at, rows, n, this.at + 4096) }
}
interface Layer { W: number; b: Float32Array; G: Float32Array; n: Float32Array; nI: number }
const D = 96
/** Jedna warstwa: trzy warianty sumy ważonej, bierzemy największy (maxout), potem wyrównanie skali. */
function maxoutNorm(k: Wasm, l: Layer, x: Float32Array, xo: number, out: Float32Array, oo: number, add: boolean, tmp: Float32Array) {
  k.x.set(x.subarray(xo, xo + l.nI))
  k.run(l.W, D * 3, l.nI)
  const y3 = k.out, b = l.b
  let sum = 0
  for (let i = 0, j = 0; i < D; i++, j += 3) { const m = Math.max(y3[j] + b[j], y3[j + 1] + b[j + 1], y3[j + 2] + b[j + 2]); tmp[i] = m; sum += m }
  const mu = sum / D
  let v = 0
  for (let i = 0; i < D; i++) { const d = tmp[i] - mu; v += d * d }
  const inv = 1 / Math.sqrt(v / D + 1e-8)
  for (let i = 0; i < D; i++) { const y = (tmp[i] - mu) * inv * l.G[i] + l.n[i]; out[oo + i] = add ? out[oo + i] + y : y }
}

interface Emb { E: Float32Array[]; rows: number[]; seeds: number[]; V: Int8Array; vs: Float32Array; layers: Layer[]; cache: Map<string, Float32Array> }

export class Nlp {
  private h: Head
  private k = new Wasm()
  private sec: (name: string) => Float32Array
  private t: Emb; private n: Emb
  private keys: Uint32Array; private vrows: Uint16Array; private propnLab: Uint8Array
  private ids = new Map<string, bigint>()
  private re: { prefix: RegExp; suffix: RegExp; infix: RegExp; url: RegExp }
  private split = new Map<string, Tok[]>()
  private merge = new Map<string, string>(); private mergeMax = 1

  constructor(buf: ArrayBuffer) {
    const dv = new DataView(buf), len = dv.getUint32(4, true)
    this.h = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, len))) as Head
    const base = 8 + len, S = this.h.sections
    const half = new Float32Array(65536) // tabela: liczba 16-bitowa -> zwykła
    for (let i = 0; i < 65536; i++) { const s = i & 0x8000 ? -1 : 1, e = (i >> 10) & 31, f = i & 1023; half[i] = e === 0 ? s * f * 2 ** -24 : e === 31 ? NaN : s * (1 + f / 1024) * 2 ** (e - 15) }
    const size = (k: string) => S[k].s.reduce((a, b) => a * b, 1)
    this.sec = (k) => {
      if (S[k].t === 'float32') return new Float32Array(buf, base + S[k].o, size(k))
      const src = new Uint16Array(buf, base + S[k].o, size(k)), out = new Float32Array(src.length)
      for (let i = 0; i < src.length; i++) out[i] = half[src[i]]
      return out
    }
    const emb = (p: 't' | 'n'): Emb => {
      const seeds = this.h.seeds[p]
      return {
        seeds, E: seeds.map((_, i) => this.sec(`${p}.e${i}`)), rows: seeds.map((_, i) => S[`${p}.e${i}`].s[0]), cache: new Map(),
        V: new Int8Array(buf, base + S[p + '.v'].o, size(p + '.v')), vs: this.sec(p + '.vs'),
        layers: [0, 1, 2, 3, 4].map((i) => ({ W: this.k.alloc(this.sec(`${p}.w${i}`)), b: this.sec(`${p}.b${i}`), G: this.sec(`${p}.g${i}`), n: this.sec(`${p}.n${i}`), nI: S[`${p}.w${i}`].s[2] })),
      }
    }
    this.t = emb('t'); this.n = emb('n')
    this.keys = new Uint32Array(buf, base + S.keys.o, size('keys')); this.vrows = new Uint16Array(buf, base + S.rows.o, size('rows'))
    this.propnLab = new Uint8Array(buf, base + S.propn.o, size('propn'))
    this.posW = this.k.alloc(this.sec('pos.W')); this.lemW = this.k.alloc(this.sec('lem.W'))
    this.heads = { posb: this.sec('pos.b'), lemb: this.sec('lem.b'), projW: this.sec('proj.W'), projb: this.sec('proj.b'), upW: this.sec('up.W'), upb: this.sec('up.b'), affW: this.sec('aff.W'), affb: this.sec('aff.b'), pad: this.sec('aff.pad') }
    this.re = { prefix: new RegExp(this.h.prefix, 'u'), suffix: new RegExp(this.h.suffix, 'u'), infix: new RegExp(this.h.infix, 'gu'), url: new RegExp(this.h.url, 'u') }
    for (const k of Object.keys(this.h.special)) { // emotikony i skróty rozbite na części składamy z powrotem
      if (SPACE.test(k) || !(this.re.prefix.test(k) || this.re.suffix.test(k) || k.search(this.re.infix) >= 0)) continue
      const p = this.affixes(k, false).map((t) => t.text)
      if (p.length > 1) { this.merge.set(p.join('\u0001'), k); this.mergeMax = Math.max(this.mergeMax, p.length) }
    }
  }
  private posW: number; private lemW: number
  private heads: Record<'posb' | 'lemb' | 'projW' | 'projb' | 'upW' | 'upb' | 'affW' | 'affb' | 'pad', Float32Array>

  // ---------- podział na wyrazy (reguły spaCy dla języka polskiego) ----------
  private isSpecial(s: string, on: boolean) { return on && Object.hasOwn(this.h.special, s) }
  /** Rozdziela jeden ciąg bez spacji, np. „(Kowalski),” → „(” „Kowalski” „)” „,”. */
  private affixes(str: string, sp: boolean): Tok[] {
    const one = (text: string, norm?: string | null): Tok => ({ text, s: 0, e: 0, space: false, ...(norm ? { norm } : {}) })
    const special = (s: string) => this.h.special[s].map(([o, n]) => one(o, n))
    if (this.isSpecial(str, sp)) return special(str)
    if (SPACE.test(str)) return [one(str)]
    const pre: string[] = [], suf: string[] = []
    let s = str, last = 0
    while (s && s.length !== last) {
      if (this.isSpecial(s, sp)) break
      last = s.length
      const p = this.re.prefix.exec(s)?.[0].length ?? 0
      if (p && s.length > p && this.isSpecial(s.slice(p), sp)) { pre.push(s.slice(0, p)); s = s.slice(p); break }
      const rest = s.slice(p), q = rest ? (this.re.suffix.exec(rest)?.[0].length ?? 0) : 0
      if (q && s.length > q && this.isSpecial(s.slice(0, -q), sp)) { suf.push(s.slice(-q)); s = s.slice(0, -q); break }
      if (p && q && p + q <= s.length) { pre.push(s.slice(0, p)); suf.push(s.slice(-q)); s = s.slice(p, s.length - q) }
      else if (p) { pre.push(s.slice(0, p)); s = s.slice(p) }
      else if (q) { suf.push(s.slice(-q)); s = s.slice(0, -q) }
    }
    const out = pre.map((x) => one(x))
    if (s) {
      if (this.isSpecial(s, sp)) out.push(...special(s))
      else if (this.re.url.test(s)) out.push(one(s))
      else {
        let start = 0
        for (const m of s.matchAll(this.re.infix)) {
          const a = m.index, b = a + m[0].length
          if (a === 0) continue
          if (a !== start) out.push(one(s.slice(start, a)))
          if (a !== b) out.push(one(m[0]))
          start = b
        }
        if (start < s.length) out.push(one(s.slice(start)))
      }
    }
    for (let i = suf.length - 1; i >= 0; i--) out.push(one(suf[i]))
    return out
  }
  tokenize(text: string): Tok[] {
    const out: Tok[] = []
    if (!text) return out
    const span = (a: number, b: number) => {
      const str = text.slice(a, b)
      let parts = this.split.get(str)
      if (!parts) { parts = this.affixes(str, true); if (this.split.size > 60000) this.split.clear(); this.split.set(str, parts) }
      let p = a
      for (const t of parts) { out.push({ ...t, s: p, e: p + t.text.length }); p += t.text.length }
    }
    let start = 0, ws = isSpaceCode(text.charCodeAt(0))
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i)
      if (isSpaceCode(c) !== ws) {
        if (start < i) span(start, i)
        if (c === 32) { out[out.length - 1].space = true; start = i + 1 } else start = i
        ws = !ws
      }
    }
    if (start < text.length) { span(start, text.length); out[out.length - 1].space = text.endsWith(' ') && !ws }
    return this.mergeSpecial(text, out)
  }
  private mergeSpecial(text: string, toks: Tok[]): Tok[] {
    const found: [number, number][] = []
    for (let i = 0; i < toks.length; i++) {
      if (/[\p{L}\p{N}]/u.test(toks[i].text[0]) && toks[i].text.length > 1) continue
      let k = toks[i].text
      for (let n = 2; n <= this.mergeMax && i + n <= toks.length; n++) { k += '\u0001' + toks[i + n - 1].text; if (this.merge.has(k)) found.push([i, i + n]) }
    }
    if (!found.length) return toks
    found.sort((a, b) => b[1] - b[0] - (a[1] - a[0]) || a[0] - b[0])
    const seen = new Set<number>(), use = new Map<number, number>()
    for (const [a, b] of found) { if (!seen.has(a) && !seen.has(b - 1)) use.set(a, b); for (let i = a; i < b; i++) seen.add(i) }
    const out: Tok[] = []
    for (let i = 0; i < toks.length; i++) {
      const b = use.get(i), str = b ? text.slice(toks[i].s, toks[b - 1].e) : ''
      if (!b || !Object.hasOwn(this.h.special, str)) { out.push(toks[i]); continue }
      let p = toks[i].s
      const parts = this.h.special[str]
      parts.forEach(([o, n], j) => { out.push({ text: o, s: p, e: p + o.length, space: j === parts.length - 1 ? toks[b - 1].space : false, ...(n ? { norm: n } : {}) }); p += o.length })
      i = b - 1
    }
    return out
  }

  // ---------- wyrazy -> liczby ----------
  private id(s: string): bigint {
    let v = this.ids.get(s)
    if (v === undefined) { v = !s ? 0n : Object.hasOwn(this.h.symbols, s) ? BigInt(this.h.symbols[s]) : murmur64(s); if (this.ids.size > 200000) this.ids.clear(); this.ids.set(s, v) }
    return v
  }
  private row(id: bigint): number {
    const k = Number(id & 0xffffffffn)
    let lo = 0, hi = this.keys.length - 1
    while (lo <= hi) { const m = (lo + hi) >> 1, x = this.keys[m]; if (x === k) return this.vrows[m]; if (x < k) lo = m + 1; else hi = m - 1 }
    return -1
  }
  /** Pierwsza warstwa zależy tylko od samego wyrazu, więc jej wynik zapamiętujemy. */
  private embed(m: Emb, t: Tok, tmp: Float32Array): Float32Array {
    const key = t.text + (t.space ? '\u0001' : '\u0002') + (t.norm ?? '')
    const hit = m.cache.get(key)
    if (hit) return hit
    const cp = [...t.text], norm = t.norm ?? this.h.norms[t.text] ?? t.text.toLowerCase()
    const feats = [this.id(norm), this.id(cp[0]), this.id(cp.slice(-3).join('')), this.id(shape(t.text)), t.space ? 1n : 0n, SPACE.test(t.text) ? 1n : 0n]
    const x = new Float32Array((m.seeds.length + 1) * D)
    m.seeds.forEach((seed, c) => { for (const r of buckets(feats[c], seed, m.rows[c])) for (let i = 0; i < D; i++) x[c * D + i] += m.E[c][r * D + i] })
    const r = this.row(this.id(t.text))
    if (r >= 0) for (let i = 0, o = m.seeds.length * D; i < D; i++) x[o + i] = m.V[r * D + i] * m.vs[r]
    const out = new Float32Array(D)
    maxoutNorm(this.k, m.layers[0], x, 0, out, 0, false, tmp)
    if (m.cache.size > 60000) m.cache.clear()
    m.cache.set(key, out)
    return out
  }
  /** Zwraca po 96 liczb na wyraz, z uwzględnieniem sąsiadów. */
  private encode(m: Emb, toks: Tok[]): Float32Array {
    const P = 5, n = toks.length + 2 * P, tmp = new Float32Array(D) // zapas zerowych wierszy na brzegach, jak w oryginale (4 + 1 na okno)
    let X = new Float32Array(n * D)
    toks.forEach((t, i) => X.set(this.embed(m, t, tmp), (i + P) * D))
    for (let l = 1; l <= 4; l++) {
      const Y = X.slice()
      for (let i = 1; i < n - 1; i++) maxoutNorm(this.k, m.layers[l], X, (i - 1) * D, Y, i * D, true, tmp)
      X = Y
    }
    return X.subarray(P * D, (P + toks.length) * D)
  }

  // ---------- część mowy i forma podstawowa (liczone dopiero, gdy ktoś o nie zapyta) ----------
  tag(toks: Tok[]): Tagged {
    let X: Float32Array | null = null
    const best = (W: number, b: Float32Array, i: number) => {
      X ??= this.encode(this.t, toks)
      this.k.x.set(X.subarray(i * D, (i + 1) * D))
      this.k.run(W, b.length, D)
      let k = 0, top = -Infinity
      for (let c = 0; c < b.length; c++) { const v = this.k.out[c] + b[c]; if (v > top) { top = v; k = c } }
      return k
    }
    const p = new Map<number, boolean>(), l = new Map<number, string>()
    return {
      propn: (i) => { if (!p.has(i)) p.set(i, !SPACE.test(toks[i].text) && this.propnLab[best(this.posW, this.heads.posb, i)] === 1); return p.get(i)! },
      lemma: (i) => { if (!l.has(i)) { const out: string[] = []; l.set(i, this.edit(this.h.labels[best(this.lemW, this.heads.lemb, i)], toks[i].text, out) ? out.join('') : toks[i].text) } return l.get(i)! },
    }
  }
  private edit(id: number, form: string, out: string[]): boolean {
    const t = this.h.trees[id]
    if (t.length === 2) { if (form !== t[0]) return false; out.push(t[1] as string); return true }
    const [pl, sl, pt, st] = t as number[]
    if (pl + sl > form.length) return false
    if (pt >= 0 && !this.edit(pt, form.slice(0, pl), out)) return false
    out.push(form.slice(pl, form.length - sl))
    return st < 0 || this.edit(st, form.slice(form.length - sl), out)
  }
  lemmaOf(text: string): string {
    const toks = this.tokenize(text), t = this.tag(toks)
    return toks.map((x, i) => { const l = t.lemma(i); return isTitle(x.text) ? l.slice(0, 1).toUpperCase() + l.slice(1) : l }).join(' ')
  }

  // ---------- nazwy własne ----------
  ents(toks: Tok[]): Ent[] {
    const out: Ent[] = [], T = toks.length
    if (!T) return out
    const X = this.encode(this.n, toks), H = 64, O = 128, h = this.heads
    const V = new Float32Array(T * H)
    for (let t = 0; t < T; t++) for (let i = 0; i < H; i++) V[t * H + i] = dot(h.projW, i * D, X, t * D, D) + h.projb[i]
    const cache = new Map<number, Float32Array>()
    const feat = (t: number, f: number) => {
      let r = cache.get(t * 3 + f)
      if (!r) { r = new Float32Array(O); for (let k = 0; k < O; k++) r[k] = dot(h.affW, (f * O + k) * H, V, t * H, H); cache.set(t * 3 + f, r) }
      return r
    }
    const un = new Float32Array(O), hid = new Float32Array(H), moves = this.h.moves.map((m) => [m[0], m.slice(2)])
    let open = '', start = -1
    for (let b = 0; b < T; b++) {
      const ids = [b, open ? start : -1, open ? b - 1 : -1], sp = SPACE.test(toks[b].text), last = b === T - 1
      un.set(h.affb)
      ids.forEach((t, f) => { const r = t >= 0 ? feat(t, f) : h.pad.subarray(f * O, (f + 1) * O); for (let k = 0; k < O; k++) un[k] += r[k] })
      for (let k = 0; k < H; k++) hid[k] = Math.max(un[2 * k], un[2 * k + 1])
      let top = -Infinity, act = -1
      moves.forEach(([m, lab], c) => {
        const ok = m === 'B' ? !open && !last && !sp && !!lab : m === 'I' ? open === lab && !!open && !last : m === 'L' ? open === lab && !!open : m === 'U' ? !open && !sp && !!lab : m === 'O' ? !open : false
        if (!ok) return
        const v = dot(h.upW, c * H, hid, 0, H) + h.upb[c]
        if (v > top) { top = v; act = c }
      })
      const [m, lab] = moves[act]
      if (m === 'B') { open = lab; start = b } else if (m === 'L') { out.push({ a: start, b: b + 1, label: lab }); open = '' } else if (m === 'U') out.push({ a: b, b: b + 1, label: lab })
      cache.delete((b - 1) * 3)
    }
    return out
  }
}
