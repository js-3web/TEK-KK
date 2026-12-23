// Wykrywanie danych do ukrycia. Trzy warstwy, bo każda łapie coś innego:
//   1. REGUŁY: wzorce i sumy kontrolne (PESEL, NIP, konto, e-mail, telefon, kwota, numer umowy, adres).
//      Pewne, ale znajdą tylko to, co ma stały format.
//   2. MODEL JĘZYKOWY (nlp.ts): osoby, firmy i miejscowości rozpoznane z kontekstu zdania.
//      Skuteczność ok. 83%, więc zawsze coś może umknąć. Dlatego przegląd przed zapisem jest konieczny.
//   3. PODPOWIEDZI: „Projektant: Jan Nowak”, „imię z listy + wyraz z wielkiej litery”, blok podpisu.
import { FIRST_NAMES, NEVER, STOP_CAP, TRADE } from './lists'
import { isAlpha, isTitle, isUpper, type Nlp, type Tagged, type Tok } from './nlp'

export const CATEGORIES = {
  OSOBA: 'Osoba', FIRMA: 'Firma', URZAD: 'Urząd lub instytucja', MIEJSCOWOSC: 'Miejscowość', MIEJSCE: 'Inne miejsce', ADRES: 'Adres',
  KOD_POCZTOWY: 'Kod pocztowy', PESEL: 'PESEL', NIP: 'NIP', REGON: 'REGON', KRS: 'KRS', DOWOD: 'Dowód osobisty', KONTO: 'Rachunek bankowy',
  EMAIL: 'E-mail', TELEFON: 'Telefon', WWW: 'Strona WWW', KWOTA: 'Kwota', NR_DOKUMENTU: 'Numer umowy, faktury, decyzji', UPRAWNIENIA: 'Numer uprawnień lub izby',
  KSIEGA_WIECZYSTA: 'Księga wieczysta', DZIALKA: 'Działka', DATA: 'Data', INNE: 'Inne',
} as const
export type Cat = keyof typeof CATEGORIES
/** Daty i nazwy urzędów są zwykle potrzebne w analizie i nie są tajne, więc domyślnie zostają widoczne. */
export const OFF_BY_DEFAULT: Cat[] = ['URZAD', 'DATA']
export const NUMERIC = new Set<Cat>(['PESEL', 'NIP', 'REGON', 'KRS', 'KONTO', 'TELEFON', 'DOWOD'])

export type Source = 'regula' | 'model' | 'podpowiedz' | 'slownik' | 'naglowek' | 'skan' | 'odmiana' | 'reczne'
export interface Finding { value: string; cat: Cat; src: Source; hint?: string; conf: number } // conf: 3 pewne, 2 prawdopodobne, 1 niepewne
export interface Lists { never: string[]; always: string[] }

export const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase()
export const digits = (s: string) => s.replace(/\D/g, '')

// ---------- sumy kontrolne: odróżniają prawdziwy numer od przypadkowych cyfr ----------
const sum = (d: string, w: number[]) => w.reduce((a, x, i) => a + x * +d[i], 0)
export const peselOk = (s: string) => { const d = digits(s); return d.length === 11 && (10 - (sum(d, [1, 3, 7, 9, 1, 3, 7, 9, 1, 3]) % 10)) % 10 === +d[10] }
export const nipOk = (s: string) => { const d = digits(s); return d.length === 10 && sum(d, [6, 5, 7, 2, 3, 4, 5, 6, 7]) % 11 === +d[9] }
export const regonOk = (s: string) => {
  const d = digits(s), w = d.length === 9 ? [8, 9, 2, 3, 4, 5, 6, 7] : d.length === 14 ? [2, 4, 8, 5, 0, 9, 7, 3, 6, 1, 2, 4, 8] : null
  return !!w && (sum(d, w) % 11) % 10 === +d[d.length - 1]
}
export const dowodOk = (s: string) => {
  const t = s.replace(/\s/g, '').toUpperCase()
  if (!/^[A-Z]{3}\d{6}$/.test(t)) return false
  const v = [...t].map((c) => (c >= 'A' ? c.charCodeAt(0) - 55 : +c)), w = [7, 3, 1, 9, 7, 3, 1, 7, 3]
  return v.reduce((a, x, i) => a + x * w[i], 0) % 10 === 0
}

// ---------- wzorce ----------
const L = '\\p{L}\\p{N}_' // litera, cyfra albo podkreślnik, także polskie znaki
const B = `(?<![${L}])`, E = `(?![${L}])` // granice wyrazu
const UP = 'A-ZĄĆĘŁŃÓŚŹŻ', LO = 'a-ząćęłńóśźż', CAP = `[${UP}][${LO}${UP}\\-]+`
const NB = `(?<![${L}@.\\/\\-])`, NA = `(?![${L}@\\-])` // to nie jest kawałek dłuższego numeru
/** Litery w dowolnej wielkości, ale tylko w tym fragmencie wzorca. */
const ci = (p: string) => p.replace(/\\.|\p{Ll}/gu, (m) => (m.length > 1 ? m : `[${m}${m.toUpperCase()}]`))
const rx = (p: string, f = '') => new RegExp(p, 'gud' + f)
const DEG = '(?:mgr|inż\\.|dr|hab\\.|arch\\.)'

const RULES: [Cat, RegExp, number][] = [
  ['EMAIL', rx(`[${L}.+\\-]+@[${L}\\-]+(?:\\.[${L}\\-]+)+`), 0],
  ['WWW', rx('(?:https?:\\/\\/|www\\.)[^\\s<>"\')\\]]+', 'i'), 0],
  ['WWW', rx(`(?<![${L}@.\\-])[${L}\\-]+(?:\\.[${L}\\-]+)*\\.(?:pl|com|eu|net|org|info|biz|de|uk|io)(?![${L}]|\\.[${L}])`, 'i'), 0],
  ['KSIEGA_WIECZYSTA', rx(`${B}[A-Z]{2}\\d[A-Z]\\/\\d{8}\\/\\d${E}`), 0],
  ['KONTO', rx(`${NB}(?:PL\\s?)?\\d{2}(?:[ \\u00a0]?\\d{4}){6}${NA}`), 0],
  ['DZIALKA', rx(`(?:dz\\.|działk[a-zęą]*|działc[a-zęą]*)\\s*(?:ewid(?:encyjn[a-zęąy]*|\\.)?\\s*)?(?:nr|numer|o\\s+nr|o\\s+numerze)?\\.?\\s*(\\d+(?:\\/\\d+)?(?:\\s*(?:,|i|oraz)\\s*\\d+(?:\\/\\d+)?)*)`, 'i'), 1],
  ['MIEJSCE', rx(`obręb(?:ie|u)?\\s+(?:ewidencyjn[${L}]*\\s+)?(?:nr\\s+)?((?:\\d+\\s+)?${CAP}(?:[ \\-]${CAP})?(?:\\s+\\d+)?)`), 1],
  // KUP/0123/POOK/05 albo KUP/BO/0123/06: rejestry uprawnień i członków izby są jawne, więc z numeru widać, kto to
  ['UPRAWNIENIA', rx(`${B}[A-Z]{3}\\/(?:\\d{3,5}\\/[A-Z]{3,6}|[A-Z]{2}\\/\\d{3,5})\\/\\d{2,4}${E}`), 0],
  ['UPRAWNIENIA', rx(`${B}(?:upr\\.|uprawnie[ńn]\\p{L}*)(?:\\s+[\\p{L}.\\-]{1,24}){0,10}?\\s*(?:nr|numer)\\.?\\s*(?:ewid\\.)?\\s*:?\\s*((?=[${L}/.\\-]*\\d)[${L}][${L}/.\\-]*[${L}])`, 'i'), 1],
  ['UPRAWNIENIA', rx(`${B}(?:${ci('upr')}\\.|${ci('uprawnie')}[ńn]\\p{L}*)(?:\\s+[${LO}.\\-]{2,20}){0,5}?\\s*((?=[^\\s]*\\d)[${UP}][${L}.\\-]*[/\\-][${L}/.\\-]*[${L}])`), 1],
  ['NR_DOKUMENTU', rx(`(?<!Dz\\. U\\. )(?<!Dz\\.U\\. )(?<!art\\. )${B}(?:nr|Nr|NR|numer|Numer|No|sygn(?:\\.|atura)?(?:\\s+akt)?|znak(?:\\s+sprawy)?)\\.?\\s*:?\\s*((?=[${L}/.\\-]*\\d)[A-Za-z0-9ĄĆĘŁŃÓŚŹŻąćęłńóśźż][${L}/.\\-]*[${L}])`), 1],
  ['KWOTA', rx(`(?<![${L},.])\\d{1,3}(?:[ \\u00a0\\u202f.]\\d{3})*(?:,\\d{1,2})?\\s?(?:zł|PLN|złotych|złote|zl|EUR|euro|€|USD)${E}|(?<![${L},.])\\d+(?:,\\d{1,2})?\\s?(?:zł|PLN|złotych|złote|EUR|euro|€|USD)${E}|(?<![${L},.])\\d{1,3}(?:[ \\u00a0\\u202f.]\\d{3})+,\\d{2}(?!\\d)`, 'i'), 0],
  ['KWOTA', rx('słownie\\s*:?\\s*([^\\n)\\]]{3,160}(?:\\/100|złotych|złote|zł|groszy|PLN))', 'i'), 1],
  ['FIRMA', rx(`(?:${B}Firm[aąęy]\\s+)?((?:[${UP}„"][${L}\\-&.„”"]*\\s+){1,4}(?:[Ss]p\\.?\\s*[z2]\\s*[oO0]\\.?\\s*[oO0]\\.?|S\\.\\s?A\\.?|[Ss]p\\.\\s*j\\.|[Ss]p\\.\\s*k\\.|Spółka z ograniczoną odpowiedzialnością|Spółka Akcyjna|Spółka Jawna|Spółka komandytowa))`), 1],
  ['KOD_POCZTOWY', rx(`${NB}\\d{2}-\\d{3}${NA}`), 0],
  ['DATA', rx(`${B}\\d{1,2}[./\\-]\\d{1,2}[./\\-]\\d{4}${E}|${B}\\d{4}-\\d{2}-\\d{2}${E}|${B}\\d{1,2}\\s+(?:stycznia|lutego|marca|kwietnia|maja|czerwca|lipca|sierpnia|września|października|listopada|grudnia)\\s+\\d{4}${E}`, 'i'), 0],
]
// Numery: wierzymy sumie kontrolnej albo słowu tuż przed numerem (bo w numerze bywa literówka).
const ID_RULES: [Cat, RegExp, (s: string) => boolean, string][] = [
  ['PESEL', rx(`${NB}\\d{11}${NA}`), peselOk, 'PESEL'],
  ['NIP', rx(`${NB}(?:PL\\s?)?(?:\\d{3}-?\\d{3}-?\\d{2}-?\\d{2}|\\d{3}-\\d{2}-\\d{2}-\\d{3})${NA}`), nipOk, 'NIP'],
  ['REGON', rx(`${NB}\\d{9}(?:\\d{5})?${NA}`), regonOk, 'REGON'],
  ['KRS', rx(`${NB}\\d{10}${NA}`), () => false, 'KRS'],
  ['DOWOD', rx(`${B}[A-Z]{3}\\s?\\d{6}${E}`), dowodOk, `dow[oó]d[${L}]*|legitymując[${L}]*`],
]
const KW = ID_RULES.map(([, , , k]) => new RegExp(`(?:${k})\\s*(?:nr|numer)?\\s*[:.]?\\s*$`, 'iu'))
const PHONE = rx(`${NB}(?:(?:\\+|00)48[\\s\\-]?)?(?:\\d{3}[\\s\\-]?\\d{3}[\\s\\-]?\\d{3}|\\(?\\d{2}\\)?[\\s\\-]?\\d{3}[\\s\\-]?\\d{2}[\\s\\-]?\\d{2})${NA}`)
const PHONE_KW = /(tel|telefon|kom|tel\.\s*kom|fax|faks|mobile|phone)\.?\s*:?\s*$/iu
const ADDRESS = rx(`(?<![${L}.])(?:ul\\.|ulica|ulicy|al\\.|aleja|alei|os\\.|osiedle|osiedlu|pl\\.|plac|placu)\\s+((?:\\d+\\s+)?[${UP}0-9][${L}.\\-]*(?:\\s+[${UP}IVX][${L}.\\-]*){0,3}(?:\\s+\\d+[A-Za-z]?(?:\\s*\\/\\s*\\d+[A-Za-z]?)?(?:\\s*(?:m\\.|lok\\.)\\s*\\d+)?)?)`)
const POSTAL_CITY = rx(`${B}\\d{2}-\\d{3}\\s+(${CAP}(?:[ \\-]${CAP}){0,2})`)
const TITLE_PERSON = rx(`${B}(?:Pan|Pani|Pana|Panu|Panem|Panią|Panowie|Państwo|mgr|inż\\.|dr|prof\\.|adw\\.|adwokat|r\\.\\s?pr\\.|radca prawny|notariusz|architekt|arch\\.|tech\\.)\\s+(?:${DEG}\\s+)*(${CAP}(?:[ \\t]+${CAP}){0,2})`)
const ROLE_PERSON = rx(`(?:Projektant|Projektował|Sprawdzający|Sprawdził|Sporządził|Opracował|Opracowała|Autor|Inwestor|Kierownik budowy|Kierownik robót|Inspektor nadzoru|Pełnomocnik|Zleceniodawca|Zleceniobiorca|Właściciel|Wnioskodawca|Asystent projektanta|Rzeczoznawca|Podpis|Imię i nazwisko|Sprawę prowadzi|Sprawę prowadząc[ya]|Sporządziła|Podpisał|Podpisała|Z upoważnienia|z up\\.|Z up\\.|Otrzymuje|Otrzymują|Do wiadomości|Strona postępowania)\\s*:?\\s*(?:\\d+[.)]\\s*)?(?:${DEG}\\s+)*(${CAP}(?:[ \\t]+${CAP}){1,2})`)
const RESIDENT = rx(`${B}(?:zam\\.|zamieszkał[aye]?|zamieszkali|z siedzibą)\\s+(?:w|we)\\s+(${CAP}(?:[ \\-]${CAP}){0,2})`)
const SIGN_KW = rx(`z\\s+up\\.|z\\s+upoważnienia|up\\.\\s|podpisano|podpis[${L}]*|z\\s+poważaniem|pozdrawiam|starost[${L}]*|wójt[${L}]*|burmistrz[${L}]*|prezydent[${L}]*|naczelnik[${L}]*|kierownik[${L}]*|dyrektor[${L}]*|inspektor[${L}]*|zastępca|sekretarz[${L}]*|główny specjalista|specjalista|podinspektor|referent|\\/-\\/|\\/podpis|sprawę prowadzi[${L}]*`, 'i')
const SIGN_NAME = rx(`^[ \\t/\\-–—(>]*(?:(?:mgr|inż\\.?|dr|hab\\.|arch\\.|prof\\.)\\s+)*(${CAP}(?:[ \\t]+${CAP}){1,2})[ \\t/)\\-–—.\\r]*$`, 'm')
const INITIAL_SIGN = rx(`^[ \\t>]*([${UP}]\\.[ \\t]?[${UP}][${LO}]{2,}(?:-[${UP}][${LO}]{2,})?)[ \\t.\\r]*$`, 'm')

// Symbole terenów z planu miejscowego (A12P, 3KDWu, 1TE/TK) to nie firmy. Skrótowce (PKP, ZUS) nadal ukrywamy.
const PC = '(?:MN|MW|MU|RM|RU|ZL|ZP|ZD|ZC|ZN|ZE|WS|KDW|KDG|KDZ|KDL|KDD|KDS|KDA|KD|KK|KS|KP|TE|TK|TC|TW|TG|TO|EE|IT|US|UP|UH|UO|UZ|UK|PU|PG|P|U|R|E|W|K|G|T|O|N)'
const PLAN = new RegExp(`^\\d{0,3}[A-Z]?\\d{0,3}${PC}[a-z]?\\d{0,2}(?:[/.,]${PC}[a-z]?)*$`)
export const isPlanSymbol = (w: string) => PLAN.test(w) && (/\d/.test(w) || /^KD[WGZLDSA]?[a-z]?$/.test(w))

// Skany: program odczytujący obraz myli O z 0, l z 1, a „@” czyta jako „©” albo „(a)”.
const OD = '[\\dOoIl|]'
const fixOcr = (s: string) => s.replace(/[Oo]/g, '0').replace(/[Il|]/g, '1')
const nDigits = (s: string) => s.replace(/\D/g, '').length
const OCR_PHONE_KW = rx(`(?:${B}${ci('tel')}|${B}${ci('tel')}\\.?\\s*\\/\\s*${ci('fax')}|${B}${ci('telefon')}[${L}]*(?:\\s+[${L}]+)?|${B}${ci('fax')}|${B}${ci('faks')}|${B}${ci('kom')}|${B}${ci('tel')}\\.\\s*${ci('kom')}|${B}${ci('mobile')}|${B}${ci('nr')}\\s+${ci('tel')})\\.?\\s*[:.]?\\s*((?:\\+|00)?\\s?(?:\\(?${OD}{2}\\)?)[\\d\\sOoIl|\\-./()]{6,20})`)
const OCR_PHONE = rx(`${B}(?:(?:\\+|00)\\s?48[\\s\\-]?)?(?:${OD}{3}[\\s\\-.]{1,2}${OD}{3}[\\s\\-.]{1,2}${OD}{3}|\\(?${OD}{2}\\)?[\\s\\-.]{1,2}${OD}{3}[\\s\\-.]{1,2}${OD}{2}[\\s\\-.]{1,2}${OD}{2})${E}`)
const OCR_EMAIL = rx(`[${L}.\\-]*[${L}](?:\\s?(?:@|©|®|\\(a\\)|\\(at\\)|&|Q|\\[at\\])\\s?|\\s@|@\\s)[${L}\\-]+(?:\\s?\\.\\s?[${L}\\-]+)*\\s?\\.\\s?(?:pl|com|eu|net|org|info|biz|de)${E}`, 'i')
const OCR_DIGITS = rx(`${B}(?:PL\\s?)?${OD}(?:[\\s\\-]?${OD}){8,13}${E}`)

export const INSTITUTION = new RegExp(`^(?:Urz[ąę]d[${L}]*|Starost[${L}]*|Gmin[aynieę]${E}|Miast[aoue]${E}|Powiat[${L}]*|Wojewod[${L}]*|Wojew[óo]dzt[${L}]*|Marsza[łl][${L}]*|Minist[${L}]*|S[ąa]d[${L}]*|Prokurat[${L}]*|Wydzia[łl][${L}]*|Generaln[${L}]*|Regionaln[${L}]*|Wojew[óo]dzk[${L}]*|Powiatow[${L}]*|Pa[ńn]stwow[${L}]*|Inspektorat[${L}]*|Inspekcj[${L}]*|Komend[${L}]*|Rad[ayzie]${E}|Zarz[ąa]d[${L}]*|Samorz[ąa]dow[${L}]*|Krajow[${L}]*|Dyrekcj[${L}]*|Kolegium|Izb[ayi]${E}|Policj[${L}]*|Stra[żz][${L}]*|Skarb[${L}]*|Wody Polskie|Las[ya] Pa[ńn]stwow[${L}]*|Agencj[${L}]*|Narodow[${L}]*|Sanepid|Biuro Rady|Biuro Planowania|Pracowni[aę] Urbanistyczn[${L}]*|Miejsk[${L}]*|Gminn[${L}]*|Konserwator[${L}]*)`, 'u')
const INST_PLACE = new RegExp(`(?:${B}w|${B}we|Gminy|Gmina|Gminie|Miasta|Miasto|Miasta i Gminy|Powiatu|Województwa)\\s+(${CAP}(?:[ \\-]${CAP}){0,2})\\s*$`, 'du')
const FILE_LIKE = /[\p{L}\p{N}_-]+\.(?:dotm|dotx|docx|doc|pdf|xlsx|xls|dwg|dxf|jpg|png|txt|rtf|odt|msg|eml|zip)/iu
const STOP_NER = new Set([...STOP_CAP, 'KRS', 'NIP', 'REGON', 'PESEL', 'Tel', 'Fax', 'E-mail', 'Email', 'Ul', 'Nr', 'Sp', 'Sp.', 'Dz', 'Faktura', 'VAT'])
const NER_MAP: Record<string, Cat> = { persName: 'OSOBA', orgName: 'FIRMA', placeName: 'MIEJSCOWOSC', geogName: 'MIEJSCE', date: 'DATA' }
const SOFT = new Set<Cat>(['OSOBA', 'FIRMA', 'MIEJSCOWOSC', 'MIEJSCE', 'ADRES']) // kategorie „zgadywane”
const EDGE = /^[.,;:()[\]„”"'\-–/]+|[.,;:()[\]„”"'\-–/]+$/g
const cut = (s: string, set: string) => { let a = 0, b = s.length; while (a < b && set.includes(s[a])) a++; while (b > a && set.includes(s[b - 1])) b--; return s.slice(a, b) }
/** Forma prawna na końcu nazwy: „Budex Sp. z o.o.” i „Budex” to ta sama firma. */
export const LEGAL = /(?<![\p{L}\p{N}_])(sp\.?\s*z\s*o\.?\s*o\.?|s\.\s*a\.?|sp\.?\s*[jk]\.?|sp\.?|spółka.*)$/iu
const bare = (s: string) => cut(norm(s), ' .,;:()')
export const upFirst = (s: string) => s.slice(0, 1).toUpperCase() + s.slice(1)
const titled = (s: string) => s.toLowerCase().replace(/\p{L}+/gu, upFirst)
export const prefixLen = (a: string, b: string) => { let k = 0; while (k < a.length && k < b.length && a[k] === b[k]) k++; return k }

const isTrade = (w: string) => TRADE.has(w)
/** Odmiana wyrazu branżowego: „piaskiem” ma wspólny rdzeń z „piasek”. */
const tradeStem = new Map<string, boolean>()
/** „Kamiński” i „Gliński” zaczynają się jak „kamień” i „glina”, ale końcówka mówi, że to nazwisko. */
const SURNAME_END = /(?:sk|ck|dzk)(?:i|a|iego|iej|iemu|im|ą|ich|imi)$|icz(?:a|owi|em|u|ów|owie)?$/
/** Po „Pan” stoi nazwisko („Pan Belka”), chyba że to funkcja („Pan Inspektor”). */
const POST = /^(?:inwestor|wykonawc|zamawiaj|projektan|kierowni|inspekt|dyrekt|prezes|burmistrz|starost|wójt|architek|notariusz|mecenas|radc|sędzi|geodet|inżynier|właścic|pełnomoc)/i
function likeTrade(w: string): boolean {
  let r = tradeStem.get(w)
  if (r === undefined) { r = w.length >= 4 && !SURNAME_END.test(w) && [...TRADE].some((t) => Math.abs(w.length - t.length) <= 3 && prefixLen(w, t) >= Math.max(4, t.length - 2)); tradeStem.set(w, r) }
  return r
}

/** Początek i koniec wybranej grupy wzorca. */
const at = (m: RegExpMatchArray, g = 1) => m.indices![g] as [number, number]
type Add = (cat: Cat, s: number, e: number, src: Source, conf?: number, hint?: string) => void

export class Detector {
  private never = new Set<string>()
  private always: string[] = []
  private lemmas = new Map<string, string>()
  private nlp: Nlp | null
  constructor(nlp: Nlp | null, lists: Lists = { never: [], always: [] }) { this.nlp = nlp; this.setLists(lists) }
  setLists(l: Lists) { this.never = new Set([...NEVER, ...l.never].map(bare)); this.always = l.always.filter((x) => x.trim().length > 1) }

  /** Forma podstawowa frazy („Kowalskiemu” -> „Kowalski”), żeby połączyć odmiany w jedną osobę. */
  lemma = (v: string): string => {
    if (!this.nlp) return v
    let r = this.lemmas.get(v)
    if (r === undefined) { r = this.nlp.lemmaOf(v); this.lemmas.set(v, r) }
    return r
  }
  /** Czy fraza składa się wyłącznie z wyrazów branżowych? „Gliny Pylaste” tak, „Jan Piasek” nie. */
  isTradeTerm(value: string): boolean {
    const w = value.split(/\s+/).map((x) => x.replace(EDGE, '').toLowerCase()).filter(Boolean)
    if (!w.length) return false
    const lem = this.lemma(value).split(/\s+/).map((x) => x.replace(EDGE, '').toLowerCase())
    return w.every((x, i) => isTrade(x) || (lem.length === w.length && isTrade(lem[i])) || /^\d+$/.test(x) || likeTrade(x))
  }
  isNever = (v: string) => [v, this.lemma(v), v.replace(LEGAL, '')].some((x) => this.never.has(bare(x)))
  hasFirstName = (words: string[]) => words.map((w) => cut(w, '.,;:()')).some((w) => FIRST_NAMES.has(w) || (w.length > 2 && FIRST_NAMES.has(upFirst(this.lemma(w)))))

  detect(text: string, ocr = false): Finding[] {
    const found: Finding[] = [], spans: [number, number][] = [], sure = new Set<string>()
    const free = (s: number, e: number) => !spans.some(([a, b]) => e > a && s < b)
    const add: Add = (cat, s, e, src, conf = 3, hint) => {
      const num = cat === 'NR_DOKUMENTU' || cat === 'KWOTA'
      const val = num ? cut(text.slice(s, e), ' \t\n,;:()').replace(/\.+$/, '') : cut(text.slice(s, e), ' \t\n,;:.()')
      if (val.length < 2 || (/^\d+$/.test(val) && val.length < 5 && cat !== 'KWOTA')) return // „12” podmienione wszędzie zniszczyłoby dokument
      spans.push([s, e]); found.push({ value: val, cat, src, conf, hint })
    }
    if (ocr) this.scan(text, free, add)
    for (const m of text.matchAll(OCR_PHONE_KW)) this.phone(m, free, add, 'regula')

    for (const [cat, re, g] of RULES) for (const m of text.matchAll(re)) {
      if (!m.indices![g]) continue
      const [s, e] = at(m, g)
      if (!free(s, e)) continue
      if (cat === 'NR_DOKUMENTU' && !(/[/-]|\p{L}/u.test(m[g]) || m[g].length >= 5)) continue // „rys. nr 3” to nie dane
      add(cat, s, e, 'regula')
    }
    ID_RULES.forEach(([cat, re, ok], k) => {
      for (const m of text.matchAll(re)) {
        const s = m.index, e = s + m[0].length
        if (free(s, e) && (ok(m[0]) || KW[k].test(text.slice(Math.max(0, s - 25), s)))) add(cat, s, e, 'regula')
      }
    })
    for (const m of text.matchAll(PHONE)) {
      const s = m.index, e = s + m[0].length
      if (!free(s, e) || ![9, 11, 13].includes(digits(m[0]).length)) continue
      if (PHONE_KW.test(text.slice(Math.max(0, s - 20), s)) || /[\s-]/.test(m[0].trim()) || /^(\+|00)/.test(m[0])) add('TELEFON', s, e, 'regula')
    }
    for (const [cat, re, src] of [['ADRES', ADDRESS, 'regula'], ['MIEJSCOWOSC', POSTAL_CITY, 'regula'], ['MIEJSCOWOSC', RESIDENT, 'podpowiedz']] as [Cat, RegExp, Source][])
      for (const m of text.matchAll(re)) { const [s, e] = at(m); if (free(s, e)) add(cat, s, e, src) }

    for (const re of [ROLE_PERSON, TITLE_PERSON]) for (const m of text.matchAll(re)) {
      const [s, e0] = at(m), words = m[1].split(/\s+/)
      const stop = (w: string) => STOP_CAP.has(cut(w, '.'))
      while (words.length && stop(words[words.length - 1])) words.pop() // „Jan Kowalski Projektant” -> „Jan Kowalski”
      if (!words.length || stop(words[0])) continue
      const v = words.join(' '), e = text.startsWith(v, s) ? s + v.length : e0
      if (!free(s, e)) continue
      if (/^Pa[nń]/.test(m[0]) && !POST.test(words[0])) sure.add(v)
      add('OSOBA', s, e, 'podpowiedz', this.hasFirstName(words) ? 3 : 2)
    }
    if (this.nlp) this.model(this.nlp, text, free, add)
    this.signatures(text, free, add)

    const low = text.toLowerCase()
    for (const v of this.always) if (low.includes(v.toLowerCase())) found.push({ value: v, cat: 'INNE', src: 'slownik', conf: 3 })
    return found.filter((f) => {
      if (this.isNever(f.value)) return false
      if (!SOFT.has(f.cat) || (f.src !== 'model' && f.src !== 'podpowiedz')) return true
      return sure.has(f.value) || !this.isTradeTerm(f.value) && !f.value.split(/\s+/).every((w) => isPlanSymbol(cut(w, '.,;:()')))
    })
  }

  private phone(m: RegExpMatchArray, free: (s: number, e: number) => boolean, add: Add, src: Source) {
    const s = at(m)[0], c = m[1].replace(/[ \-./(]+$/, '')
    if (nDigits(c) >= 7 && free(s, s + c.length)) add('TELEFON', s, s + c.length, src)
  }

  /** Dodatkowe reguły dla tekstu ze skanu, odporne na pomyłki odczytu. */
  private scan(text: string, free: (s: number, e: number) => boolean, add: Add) {
    for (const m of text.matchAll(OCR_PHONE_KW)) this.phone(m, free, add, 'skan')
    for (const m of text.matchAll(OCR_PHONE)) if (nDigits(m[0]) >= 7 && free(m.index, m.index + m[0].length)) add('TELEFON', m.index, m.index + m[0].length, 'skan', 2)
    for (const m of text.matchAll(OCR_EMAIL)) if (free(m.index, m.index + m[0].length)) add('EMAIL', m.index, m.index + m[0].length, 'skan')
    ID_RULES.forEach(([cat, , ok], k) => {
      if (cat === 'DOWOD') return
      for (const m of text.matchAll(OCR_DIGITS)) {
        const s = m.index, d = digits(fixOcr(m[0]))
        if (nDigits(m[0]) < 6 || ![9, 10, 11, 14].includes(d.length) || !free(s, s + m[0].length)) continue
        if (ok(d) || KW[k].test(text.slice(Math.max(0, s - 20), s))) add(cat, s, s + m[0].length, 'skan')
      }
    })
  }

  private model(nlp: Nlp, text: string, free: (s: number, e: number) => boolean, add: Add) {
    const low = new Set(text.match(new RegExp(`(?<![${L}])[${LO}]{3,}(?![${L}])`, 'gu')) ?? []) // wyrazy pisane małą literą
    for (let start = 0; start < text.length;) { // długi tekst dzielimy na części po ok. 20 tys. znaków, na końcu akapitu
      let end = Math.min(text.length, start + 20000)
      if (end < text.length) { const c = text.lastIndexOf('\n', end - 1); if (c >= start + 5000) end = c }
      const toks = nlp.tokenize(text.slice(start, end)), tag = nlp.tag(toks)
      for (const x of nlp.ents(toks)) {
        const cat = NER_MAP[x.label]
        if (!cat) continue
        if (cat === 'DATA') { const s = toks[x.a].s + start, e = toks[x.b - 1].e + start; if (text.slice(s, e).trim().length >= 3 && free(s, e)) add(cat, s, e, 'model') }
        else this.entity(text, toks, tag, x.a, x.b, cat, start, low, free, add)
      }
      const isFirst = (i: number) => FIRST_NAMES.has(toks[i].text) || FIRST_NAMES.has(upFirst(tag.lemma(i)))
      for (let i = 0; i < toks.length; i++) {
        if (!isTitle(toks[i].text) || !isFirst(i)) continue
        for (const j of [i + 1, i - 1]) {
          const u = toks[j]?.text
          if (!u || !isTitle(u) || u.length <= 2 || STOP_CAP.has(u) || FIRST_NAMES.has(u) || isTrade(u.toLowerCase()) || INSTITUTION.test(u) || (j === i - 1 && j === 0)) continue
          const s = toks[Math.min(i, j)].s + start, e = toks[Math.max(i, j)].e + start
          if (free(s, e)) add('OSOBA', s, e, 'podpowiedz', tag.propn(j) ? 3 : 2)
          break
        }
      }
      start = end
    }
  }

  /** Nazwa znaleziona przez model. Pewność oceniamy z prostych, sprawdzalnych sygnałów (część mowy, imię z listy, początek wiersza). */
  private entity(text: string, toks: Tok[], tag: Tagged, a: number, b: number, cat: Cat, off: number, low: Set<string>, free: (s: number, e: number) => boolean, add: Add) {
    const pieces: number[][] = [[]]
    for (let i = a; i < b; i++) { if (/[\n\r]/.test(toks[i].text)) pieces.push([]); else pieces[pieces.length - 1].push(i) }
    const parts = pieces.filter((p) => p.length), broken = parts.length > 1
    for (let p of parts) {
      while (p.length && !/^\p{Lu}/u.test(toks[p[0]].text)) p = p.slice(1)
      while (p.length && !/[\p{L}\p{N}]$/u.test(toks[p[p.length - 1]].text)) p = p.slice(0, -1)
      if (!p.length) continue
      const s = toks[p[0]].s + off, e = toks[p[p.length - 1]].e + off, val = text.slice(s, e).trim()
      if (val.length < 3 || STOP_NER.has(val) || !free(s, e) || FILE_LIKE.test(val)) continue
      if (cat !== 'FIRMA' && /\d/.test(val)) continue // numer uprawnień to nie osoba
      const words = p.filter((i) => isAlpha(toks[i].text))
      if (!words.length) continue
      const propn = words.filter((i) => tag.propn(i) || (cat === 'FIRMA' && isUpper(toks[i].text) && toks[i].text.length >= 3))
      const single = words.length === 1, first = words.some((i) => FIRST_NAMES.has(toks[i].text) || FIRST_NAMES.has(upFirst(tag.lemma(i))))
      const lineStart = s === 0 || /(?:^|\n|[.!?:;]\s*)[ \t\-–•*\d.)]*$/.test(text.slice(Math.max(0, s - 6), s))
      const lower = single && low.has(toks[words[0]].text.toLowerCase())
      let c = cat, conf = 2
      if (cat === 'OSOBA') conf = first ? (single ? 2 : 3) : (propn.length === words.length && !single) || (single && propn.length && !lineStart && !lower) ? 2 : 1
      else if (cat !== 'FIRMA') conf = propn.length && !lower ? 2 : 1
      else if (INSTITUTION.test(val)) {
        c = 'URZAD'
        const pm = INST_PLACE.exec(val) // „Starostwo Powiatowe w Testowie”: urząd widoczny, miejscowość osobno
        if (pm) add('MIEJSCOWOSC', s + at(pm)[0], s + at(pm)[1], 'model', 2)
      } else conf = propn.length * 2 >= words.length ? 2 : 1
      if (broken) conf = Math.max(1, conf - 1)
      const hint = c === 'OSOBA' || c === 'MIEJSCOWOSC' ? p.map((i) => (isTitle(toks[i].text) ? upFirst(tag.lemma(i)) : tag.lemma(i))).join(' ') : undefined
      add(c, s, e, 'model', conf, hint)
    }
  }

  private signatures(text: string, free: (s: number, e: number) => boolean, add: Add) {
    for (const m of text.matchAll(SIGN_KW)) { // dwa wiersze przed słowem i cztery po nim
      let lo = m.index, hi = m.index + m[0].length
      for (let k = 0; k < 2 && lo > 0; k++) lo = lo > 1 ? text.lastIndexOf('\n', lo - 2) : 0
      for (let k = 0; k < 4 && hi < text.length; k++) { const n = text.indexOf('\n', hi + 1); hi = n < 0 ? text.length : n }
      lo = Math.max(0, lo)
      for (const x of text.slice(lo, hi).matchAll(SIGN_NAME)) {
        const [s, e] = at(x), words = x[1].split(/\s+/)
        if (words.some((w) => STOP_CAP.has(titled(cut(w, '.'))) || isTrade(cut(w, '.').toLowerCase())) || INSTITUTION.test(x[1])) continue
        if (free(lo + s, lo + e)) add('OSOBA', lo + s, lo + e, 'podpowiedz', this.hasFirstName(words) ? 2 : 1)
      }
    }
    for (const m of text.matchAll(INITIAL_SIGN)) { // samotne „J. Kowalski” obok pustego wiersza
      const prev = text.slice(0, m.index).split('\n').at(-2) ?? '', next = text.slice(m.index + m[0].length).split('\n', 2)[1] ?? ''
      if (prev.trim() && next.trim() && !next.trim().startsWith('--')) continue
      const [s, e] = at(m), sn = m[1].split('.').at(-1)!.trim()
      if (!STOP_CAP.has(titled(sn)) && !isTrade(sn.toLowerCase()) && free(s, e)) add('OSOBA', s, e, 'podpowiedz', 2)
    }
  }
}

const HIGH: Cat[] = ['PESEL', 'NIP', 'REGON', 'KONTO', 'EMAIL', 'DOWOD', 'KSIEGA_WIECZYSTA']
/** Druga linia obrony: szuka w gotowym wyniku danych wysokiego ryzyka, których nikt nie oznaczył. */
export function scanMissed(text: string): { cat: Cat; value: string }[] {
  const out: { cat: Cat; value: string }[] = []
  for (const [cat, re, g] of RULES) if (HIGH.includes(cat)) for (const m of text.matchAll(re)) out.push({ cat, value: m[g] })
  for (const [cat, re, ok] of ID_RULES) if (HIGH.includes(cat)) for (const m of text.matchAll(re)) if (ok(m[0])) out.push({ cat, value: m[0] })
  for (const m of text.matchAll(PHONE)) if (/[\s-]/.test(m[0].trim()) || m[0].startsWith('+')) out.push({ cat: 'TELEFON', value: m[0] })
  return out
}
