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

export interface Look { ocr?: boolean; rules?: boolean; rows?: boolean; low?: string[] }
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
const LOW = new RegExp(`(?<![${L}])[${LO}]{3,}(?![${L}])`, 'gu')
/** Wyrazy, które w tekście występują pisane małą literą. „Belka” obok „belka” to raczej nie nazwisko. */
export const lowWords = (text: string) => [...new Set(text.match(LOW) ?? [])]
/** Litery w dowolnej wielkości, ale tylko w tym fragmencie wzorca. */
const ci = (p: string) => p.replace(/\\.|\p{Ll}/gu, (m) => (m.length > 1 ? m : `[${m}${m.toUpperCase()}]`))
const rx = (p: string, f = '') => new RegExp(p, 'gud' + f)
const DEG = '(?:mgr|in[żz]\\.|dr|hab\\.|arch\\.)'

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
  // 12/WPOKK/2014, WP-OIA/OKK/UpB/12/2008: architekci. UAN-7342/17/92, GP-KZ-7342/12/94, St-245/88: wydane przed 1995 r., każdy urząd pisał po swojemu
  ['UPRAWNIENIA', rx(`(?<![${L}/.\\-])(?=[${L}/.\\-]*\\d)(?:[${L}.\\-]+\\/)+(?:[A-Z]{0,3}OKK|UpB|OIA|OIIB|P[OW]O[A-Z]{1,2}|PWB[A-Z]{1,3}|ZO[A-Z]{2})(?:\\/[${L}.\\-]+)+(?![${L}/])`), 0],
  ['UPRAWNIENIA', rx(`(?<![${L}/.\\-])(?!(?:PN|BN|EN|ISO|DIN|ZN|AT|ETA|KNR|KNNR|ITB|D)[.\\-])(?:[A-Z]{2,4}|St|Wa|Kr|Gd|Lo)[.\\-](?:[IVX]{1,4}[.\\-])?(?:[A-Z]{1,3}[.\\-])?\\d{2,4}(?:[\\-/]\\d{1,4}){1,3}(?<=\\/(?:19)?[6-9]\\d)(?![${L}/\\-])`), 0],
  ['UPRAWNIENIA', rx(`(?:${ci('izb')}[${L}]*|IARP|OIA|${ci('człon')}[${L}]*|${ci('upr')}[${L}]*)[^\\n]{0,40}?${B}((?:DS|KP|LB|LO|LU|MA|MP|MZ|OP|PK|PL|PD|PO|SL|SW|WM|WP|ZP)-\\d{4})${E}`), 1],
  ['NR_DOKUMENTU', rx(`(?<!Dz\\. U\\. )(?<!Dz\\.U\\. )(?<!art\\. )${B}(?:nr|Nr|NR|numer|Numer|No|sygn(?:\\.|atura)?(?:\\s+akt)?|znak(?:\\s+sprawy)?)\\.?\\s*:?\\s*((?=[${L}/.\\-]*\\d)[A-Za-z0-9ĄĆĘŁŃÓŚŹŻąćęłńóśźż][${L}/.\\-]*[${L}])`), 1],
  ['KWOTA', rx(`(?<![${L},.])\\d{1,3}(?:[ \\u00a0\\u202f.]\\d{3})*(?:,\\d{1,2})?\\s?(?:zł|PLN|złotych|złote|zl|EUR|euro|€|USD)${E}|(?<![${L},.])\\d+(?:,\\d{1,2})?\\s?(?:zł|PLN|złotych|złote|EUR|euro|€|USD)${E}|(?<![${L},.])\\d{1,3}(?:[ \\u00a0\\u202f.]\\d{3})+,\\d{2}(?!\\d)`, 'i'), 0],
  ['KWOTA', rx('słownie\\s*:?\\s*([^\\n)\\]]{3,160}(?:\\/100|złotych|złote|zł|groszy|PLN))', 'i'), 1],
  ['FIRMA', rx(`(?:${B}Firm[aąęy]\\s+)?${B}((?:[${UP}„"][${L}\\-&.„”"]*\\s+){1,4}(?:[Ss][pP]\\.?\\s*[zZ2]\\s*[oO0]\\s*[.,]?\\s*[oO0]\\.?|S\\.\\s?A\\.?|[Ss]p\\.\\s*j\\.|[Ss]p\\.\\s*k\\.|Spółka z ograniczoną odpowiedzialnością|Spółka Akcyjna|Spółka Jawna|Spółka komandytowa))`), 1],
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
const DRAWING_NO = /(?<![\p{L}])(?:rys(?:un\p{L}*)?|ark(?:usz\p{L}*)?|poz(?:ycj\p{L}*)?|tab(?:el\p{L}*)?|str(?:on\p{L}*)?|detal\p{L}*|przekr\p{L}*|rewizj\p{L}*|rew|norm\p{L}*)\.?\s*$/iu
const PHONE_KW = /(tel|telefon|kom|tel\.\s*kom|fax|faks|mobile|phone)\.?\s*:?\s*$/iu
const ADDRESS = rx(`(?<![${L}.])(?:ul\\.|ulica|ulicy|al\\.|aleja|alei|os\\.|osiedle|osiedlu|pl\\.|plac|placu)\\s+((?:\\d+\\s+)?[${UP}0-9][${L}.\\-]*(?:\\s+[${UP}IVX][${L}.\\-]*){0,3}(?:\\s+\\d+[A-Za-z]?(?:\\s*\\/\\s*\\d+[A-Za-z]?)?(?:\\s*(?:m\\.|lok\\.)\\s*\\d+)?)?)`)
const POSTAL_CITY = rx(`${B}\\d{2}-\\d{3}\\s+(${CAP}(?:[ \\-]${CAP}){0,2})`)
const TITLE_PERSON = rx(`${B}(?:Pan|Pani|Pana|Panu|Panem|Panią|Panowie|Państwo|mgr|in[żz]\\.|dr|prof\\.|adw\\.|adwokat|r\\.\\s?pr\\.|radca prawny|notariusz|architekt|arch\\.|tech\\.)\\s+(?:${DEG}\\s+)*(${CAP}(?:[ \\t]+${CAP}){0,2})`)
const ROLE_PERSON = rx(`(?:Projektant|Projektowa[łl]|Sprawdzaj[ąa]cy|Sprawdzi[łl]|Sporz[ąa]dzi[łl]|Opracowa[łl]|Opracowa[łl]a|Autor|Inwestor|Kierownik budowy|Kierownik robót|Inspektor nadzoru|Pe[łl]nomocnik|Zleceniodawca|Zleceniobiorca|W[łl]a[śs]ciciel|Wnioskodawca|Asystent projektanta|Asystent|Rzeczoznawca|Projektowa[łl]a|Sprawdzi[łl]a|Rysowa[łl]|Rysowa[łl]a|Kre[śs]li[łl]|Kre[śs]li[łl]a|Weryfikowa[łl]|Weryfikowa[łl]a|Zatwierdzi[łl]|Zatwierdzi[łl]a|Podpis|Imi[ęe] i nazwisko|Spraw[ęe] prowadzi|Spraw[ęe] prowadz[ąa]c[ya]|Sporz[ąa]dzi[łl]a|Podpisa[łl]|Podpisa[łl]a|Z upowa[żz]nienia|z up\\.|Z up\\.|Otrzymuje|Otrzymuj[ąa]|Do wiadomo[śs]ci|Strona post[ęe]powania)\\s*:?\\s*(?:\\d+[.)]\\s*)?(?:${DEG}\\s+)*(${CAP}(?:[ \\t]+${CAP}){1,2})`)
const ROLES = ROLE_PERSON.source.slice(0, ROLE_PERSON.source.indexOf('\\s*:?'))
const INI = `(?:[${UP}]\\.[ \\t]?){1,2}[${UP}][${LO}${UP}]{2,}(?:-[${UP}][${LO}${UP}]{2,})?` // „J. Kowalski”, „J.KOWALSKI”
const NAMED_INITIAL = rx(`(?:${ROLES}\\s*:?\\s*(?:\\d+[.)]\\s*)?|${B}(?:Pan|Pani|Pana|Panu|Panem|Panią)\\s+|${B}${DEG}\\s*)(?:${DEG}\\s*)*(${INI})`)
const RESIDENT = rx(`${B}(?:zam\\.|zamieszkał[aye]?|zamieszkali|z siedzibą)\\s+(?:w|we)\\s+(${CAP}(?:[ \\-]${CAP}){0,2})`)
const SIGN_KW = rx(`z\\s+up\\.|z\\s+upoważnienia|up\\.\\s|podpisano|podpis[${L}]*|z\\s+poważaniem|pozdrawiam|starost[${L}]*|wójt[${L}]*|burmistrz[${L}]*|prezydent[${L}]*|naczelnik[${L}]*|kierownik[${L}]*|dyrektor[${L}]*|inspektor[${L}]*|zastępca|sekretarz[${L}]*|główny specjalista|specjalista|podinspektor|referent|\\/-\\/|\\/podpis|sprawę prowadzi[${L}]*`, 'i')
const SIGN_NAME = rx(`^[ \\t/\\-–—(>]*(?:(?:mgr|in[żz]\\.?|dr|hab\\.|arch\\.|prof\\.)\\s+)*(${CAP}(?:[ \\t]+${CAP}){1,2})[ \\t/)\\-–—.\\r]*$`, 'm')
const INITIAL_SIGN = rx(`^[ \\t>]*(?:${DEG}\\s*)*(${INI})[ \\t.\\r]*$`, 'm')
/** Ścieżka z komputera albo serwera zdradza nazwy folderów: klientów, projektów, użytkownika. */
export const PATH = /(?<![\p{L}\p{N}])(?:[A-Za-z]:|\\\\[^\\/\s:*?"<>|]+)[\\/](?:[^\\/:*?"<>|\r\n]+[\\/])*(?:[^\\/:*?"<>|\r\n]*?\.[A-Za-z\d]{2,5}(?![\p{L}\p{N}])|[^\\/:*?"<>|\s]*)/gu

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
/** Oznaczenia techniczne, które model bierze za firmy: „HEB 200”, „C30/37”, „S235JR”, „YKY 5x16”, „L=4610”. Bez nich rysunek i specyfikacja są bezużyteczne. */
const TECH = /^(?:HE[ABM]|IPE|IPN|INP|UPN|UPE|UNP|RHS|SHS|CHS|EPS|XPS|PIR|PUR|PVC|PEHD|HDPE|PEX|YA?KY|YDY\p{L}*|NYM|RAL|X0|[\p{L}Ø]{1,4}=\S+|(?:HE[ABM]?|IPE|IPN|UPN|UPE|[BCDLMRSXØ]|DN|PN|RE?I?|EI|X[ACDFMS]|fi)\d[\d.,/x×]*\p{Lu}{0,3}\d?|\d[\d.,/x×*]*)$/u
const SOFT = new Set<Cat>(['OSOBA', 'FIRMA', 'MIEJSCOWOSC', 'MIEJSCE', 'ADRES']) // kategorie „zgadywane”
const EDGE = /^[.,;:()[\]„”"'\-–/]+|[.,;:()[\]„”"'\-–/]+$/g
const cut = (s: string, set: string) => { let a = 0, b = s.length; while (a < b && set.includes(s[a])) a++; while (b > a && set.includes(s[b - 1])) b--; return s.slice(a, b) }
/** Forma prawna na końcu nazwy: „Budex Sp. z o.o.” i „Budex” to ta sama firma. */
export const LEGAL = /(?<![\p{L}\p{N}_])(sp\.?\s*[z2]\s*[o0]\s*[.,]?\s*[o0]\.?|s\.\s*a\.?|sp\.?\s*[jk]\.?|sp\.?|spółka.*)$/iu
const LEGAL_ONLY = /^\s*(?:sp\.|s\.|spółka)/i
const bare = (s: string) => cut(norm(s), ' .,;:()')
export const upFirst = (s: string) => s.slice(0, 1).toUpperCase() + s.slice(1)
const titled = (s: string) => s.toLowerCase().replace(/\p{L}+/gu, upFirst)
const WORD = /[\p{L}\p{N}]/u
/** Druga część podwójnego nazwiska: „-Kot” w „Wiśniewska-Kot”. Pierwsza bywa znana, a druga nie, i wtedy zostałaby widoczna. */
export const SECOND = /^-\p{Lu}\p{Ll}+(?![\p{L}\p{N}])/u
const NAMED = new Set<Cat>(['OSOBA', 'FIRMA', 'MIEJSCOWOSC', 'MIEJSCE'])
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

// ---------- TEKST PISANY WIELKIMI LITERAMI ----------
// Tabliczki rysunkowe pisze się wersalikami, a wzorce i model rozpoznają nazwisko po wielkiej literze NA POCZĄTKU wyrazu.
// Dlatego szukamy w kopii „MGR INŻ. JAN KOWALSKI” -> „mgr inż. Jan Kowalski”. Długość się nie zmienia, więc wartość bierzemy z oryginału.
const SMALL = new Set('w we z ze i lub oraz do na dla od po pod przy nad nr ul al os pl dz ark obr gm pow woj m st lok mgr inż inz arch hab dr upr spr rys tel kom fax faks e-mail mail sp o j k budowy robót nadzoru projektanta nazwisko prowadzi obręb działka działki działek numer ewidencyjny ewid produkcyjny magazynowy usługowy biurowy przemysłowy mieszkalny socjalny jednorodzinny wielorodzinny gospodarczy techniczny'.split(' '))
const ROLE_UP = /^(?:Projekt(?:ant|owa[łl])|Sprawdz|Opracowa[łl]|Rysowa[łl]|Kre[śs]li[łl]|Weryfikowa[łl]|Zatwierdzi[łl]|Sporz[ąa]dzi[łl]|Autor|Inwestor|Kierownik|Inspektor|Pe[łl]nomocnik|Asystent|Rzeczoznawca|Podpis|Zamawiaj[ąa]c|Wykonawc|W[łl]a[śs]ciciel|Wnioskodawca|Zlecenio)/
const LETTERS = new RegExp(`(?<![\\p{L}\\p{N}/])\\p{Lu}+(?:-\\p{Lu}{2,})*(?![\\p{L}\\p{N}/]|-\\d)`, 'gu')
export function decaps(text: string, lemma: (w: string) => string = (w) => w): string {
  return text.split('\n').map((line) => {
    const up = line.match(/\p{Lu}/gu)?.length ?? 0, low = line.match(/\p{Ll}/gu)?.length ?? 0
    if (up < 4) return line
    const mixed = low > up * 0.15 // „SPRAWDZIŁ: J. Kowalski”: zmieniamy tylko samą rolę i tytuł
    const ws = [...line.matchAll(LETTERS)], name = (k: number) => !!ws[k] && FIRST_NAMES.has(upFirst(ws[k][0].toLowerCase()))
    let out = '', last = 0
    ws.forEach((m, k) => {
      const w = m[0], l = w.toLowerCase(), t = titled(w), gap = line.slice(last, m.index)
      const person = name(k) || name(k - 1) || name(k + 1) || /(?:^|[^\p{L}])(?:mgr|in[żz]\.?|arch\.|dr|\p{Lu}\.)\s*$/u.test(out + gap)
      const street = /(?:^|[^\p{L}])(?:ul|al|os|ulica|aleja|osiedle)\.?\s+$/iu.test(out + gap) // „UL. PRZEMYSŁOWA”: tu „przemysłowa” to nazwa ulicy
      const trade = isTrade(l) || isTrade(lemma(l).toLowerCase()) || likeTrade(l)
      const v = l.length !== w.length ? w
        : ROLE_UP.test(t) ? t
        : mixed ? (/^(?:mgr|in[żz]|arch|dr|upr|ul|budowy|robót|nadzoru|projektanta)$/.test(l) ? l : w)
        : street && w.length > 2 ? t
        : SMALL.has(l) || (l.length > 4 && SMALL.has(lemma(l).toLowerCase())) ? (l.length === 1 && /^\.\s?\p{Lu}{3,}/u.test(line.slice(m.index + 1)) ? w : l) // „J. KOWALSKI” to inicjał, „SP. J.” nie
        : name(k) ? t
        : (w.length < 4 && !person) || isPlanSymbol(w) ? w
        : trade && !person && !STOP_CAP.has(t) ? l : t
      out += gap + v; last = m.index + w.length
    })
    return out + line.slice(last)
  }).join('\n')
}

const FIRM_HEAD = rx(`${B}(?:Pracowni[aąęi]|Biur[oa]|Zakład[uey]?|Przedsiębiorstw[oa]|Firm[aąęy]|Studio|Atelier|P\\.?\\s?P\\.?\\s?H\\.?\\s?U\\.?|P\\.?\\s?H\\.?\\s?U\\.?|P\\.?\\s?U\\.?\\s?H\\.?|F\\.?\\s?H\\.?\\s?U\\.?)(?=[ \\t])`)
/** Wyrazy opisujące rodzaj działalności, a nie nazwę. */
const GENERIC = /^(?:projekt|in[żz]ynier|architekt|konstrukc|budow|us[łl]ug|techn|produkc|handl|instalac|nadz[oó]r|obs[łl]ug|wielobran[żz]|geodez|geolog|geotech|drog|elektr|sanit|wykonaw|og[óo]ln|pomiar|kosztor|doradz|rzeczoznaw|inwesty|energet|przemys[łl]|remont|transport|klient|zarz[ąa]d|kadr|rachun|g[łl][óo]wn|asysten|imi[ęe]|nazwisk|numer|(?:i|oraz|w|z|dla|s\.?c)\.?$)/iu
const ONLY_NAME = rx(`^[ \\t]*(?:${DEG}\\s+)*(${CAP}(?:[ \\t]+${CAP}){1,2})[ \\t]*$`)
/** Wiersz, po którym w tabeli stoi nazwisko: funkcja albo sam tytuł zawodowy. */
const HOLDER = /^\s*(?:(?:g[łl][óo]wny\s+)?projektant\p{L}*|projektowa[łl]a?|sprawdzaj[ąa]c\p{L}*|sprawdzi[łl]a?|opracowa[łl]a?|opracowuj[ąa]c\p{L}*|asystent\p{L}*(?:\s+projektanta)?|rysowa[łl]a?|kre[śs]li[łl]a?|weryfik\p{L}*|zatwierdzi[łl]a?|autor\p{L}*|kierownik\s+\p{L}+|inspektor\s+\p{L}+|(?:(?:mgr|in[żz]|dr|hab|arch|tech|bud)\.?\s*)+)\s*:?\s*$/iu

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
  hasFirstName = (words: string[]) => words.map((w) => cut(w, '.,;:()')).some((w) => FIRST_NAMES.has(w) || (w.length > 2 && FIRST_NAMES.has(titled(w))) || (w.length > 2 && FIRST_NAMES.has(upFirst(this.lemma(w)))))

  /** ocr: tekst ze skanu. rules: bez modelu językowego, dla nazw technicznych (warstwy, bloki), w których model widzi firmy na każdym kroku.
   *  rows: każdy wiersz to osobny napis (rysunek), więc nazwa firmy nie przechodzi z wiersza do wiersza.
   *  low: wyrazy pisane w całym dokumencie małą literą, gdy tekst jest tylko jego kawałkiem. */
  detect(orig: string, { ocr = false, rules = false, rows = false, low }: Look = {}): Finding[] {
    const text = ocr ? orig : decaps(orig, this.lemma)
    const found: Finding[] = [], spans: [number, number][] = [], sure = new Set<string>()
    const free = (s: number, e: number) => !spans.some(([a, b]) => e > a && s < b)
    const add: Add = (cat, s, e, src, conf = 3, hint) => {
      // Wartość ma się zaczynać i kończyć razem z wyrazem, bo rejestr szuka całych wyrazów i urwanej by nie znalazł.
      while (s > 0 && WORD.test(text[s]) && WORD.test(text[s - 1])) s--
      while (e < text.length && WORD.test(text[e - 1]) && WORD.test(text[e])) e++
      if (cat === 'OSOBA') e += SECOND.exec(text.slice(e, e + 40))?.[0].length ?? 0
      const num = cat === 'NR_DOKUMENTU' || cat === 'KWOTA'
      const val = num ? cut(orig.slice(s, e), ' \t\n,;:()').replace(/\.+$/, '') : cut(orig.slice(s, e), ' \t\n,;:.()')
      if (val.length < 2 || (/^\d+$/.test(val) && val.length < 5 && cat !== 'KWOTA')) return // „12” podmienione wszędzie zniszczyłoby dokument
      const seen = text.slice(s, e), caps = seen !== orig.slice(s, e)
      if (caps && src === 'model' && conf > 1 && !(cat === 'OSOBA' && this.hasFirstName(seen.split(/\s+/))) && !(cat === 'MIEJSCOWOSC' && (/(?:^|\s)(?:we?|m\.|gm\.|lokalizacja\s*:?|adres[^:\n]*:|miejscowość\s*:?)\s+$/i.test(text.slice(Math.max(0, s - 40), s)) || /^\s*,\s*(?:ul|al|os|pl)\./.test(text.slice(e, e + 6))))
        && !(cat === 'FIRMA' && /^(?:pracownia|biuro|zakład|przedsiębiorstwo|firma|studio|grupa|zespół|p\.?p?\.?h\.?u)\s/i.test(seen) && !/(?:ow[aey]|n[aey]|projekt\p{L}*|budow\p{L}*)$/iu.test(seen))) conf = 1 // wersaliki: model zgaduje częściej
      if (caps && !hint && NAMED.has(cat)) hint = this.lemma(cut(seen, ' \t\n,;:.()'))
      spans.push([s, e]); found.push({ value: val, cat, src, conf, hint })
    }
    if (ocr) this.scan(text, free, add)
    for (const m of text.matchAll(PATH)) add('INNE', m.index, m.index + m[0].length, 'regula')
    for (const m of text.matchAll(OCR_PHONE_KW)) this.phone(m, free, add, 'regula')

    for (const [cat, re, g] of RULES) for (const m of text.matchAll(re)) {
      if (!m.indices![g]) continue
      const [s0, e] = at(m, g)
      let s = s0
      if (cat === 'FIRMA') { // „Budowa Hali „Stalbet” S.A.”: nazwa zaczyna się od cudzysłowu, a wyrazy branżowe przed nią zostają
        const nl = m[g].lastIndexOf('\n')
        // Nazwa bywa złamana na dwa wiersze, ale poprzedni wiersz to czasem coś innego: koniec strony lub zdania, osoba („Jan Nowak”) albo nowy zaczyna się od „Wykonawca”.
        const before = m[g].slice(0, Math.max(0, nl)), head = before.trimEnd().split('\n').at(-1)!.trim(), who = head.split(/\s+/)
        if (nl >= 0 && !LEGAL_ONLY.test(m[g].slice(nl)) && (rows || /\n\s*$/.test(before) || /[.:;]$/.test(head) || ROLE_UP.test(m[g].slice(nl).trim().split(/\s/)[0]) || (who.length > 1 && this.hasFirstName(who.slice(0, 1))))) s += nl + 1
        const q = text.slice(s, e).search(/[„"][\p{L}\p{N}]/u)
        if (q > 0) s += q
        else for (let w = /^(\S+)\s+(?=\S+\s+\S)/.exec(text.slice(s, e)); w && (ROLE_UP.test(w[1]) || STOP_CAP.has(cut(w[1], '.,:')) && this.isTradeTerm(w[1])); w = /^(\S+)\s+(?=\S+\s+\S)/.exec(text.slice(s, e))) s += w[0].length
      }
      const nl = cat === 'FIRMA' ? text.slice(s, e).lastIndexOf('\n') : -1
      if (!free(s, e) && nl > 0 && !LEGAL_ONLY.test(text.slice(s + nl))) s += nl + 1 // w poprzednim wierszu są inne dane
      if (!free(s, e)) continue
      if (cat === 'NR_DOKUMENTU' && (!(/[/-]|\p{L}/u.test(m[g]) || m[g].length >= 5) || DRAWING_NO.test(text.slice(Math.max(0, m.index - 16), m.index)))) continue // „rys. nr K-01” to nie dane
      add(cat, s, e, 'regula')
    }
    this.firms(text, free, add)
    for (const m of text.matchAll(/(?<!\p{L})(PESEL|NIP|REGON|KRS)\d{9,14}(?!\p{L})/gu)) if (free(m.index, m.index + m[0].length)) add(m[1] as Cat, m.index, m.index + m[0].length, 'regula') // sklejone z numerem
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
      for (const m of text.matchAll(re)) {
        let [s, e] = at(m)
        if (rows && cat === 'ADRES') { // na rysunku „os. 12” to oś, a następny wiersz to już inny napis
          const nl = text.slice(s, e).indexOf('\n')
          if (nl >= 0) e = s + nl
          if (!/\p{L}{3}/u.test(text.slice(s, e)) || /^os\.\s+\d+\s/i.test(m[0])) continue
        }
        if (free(s, e)) add(cat, s, e, src)
      }

    for (const m of text.matchAll(NAMED_INITIAL)) { const [s, e] = at(m); if (free(s, e)) add('OSOBA', s, e, 'podpowiedz', 3) }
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
    this.tablePeople(text, free, add)
    if (this.nlp) this.model(this.nlp, text, free, add, rules, low)
    this.signatures(text, free, add)

    const small = text.toLowerCase()
    for (const v of this.always) if (small.includes(v.toLowerCase())) found.push({ value: v, cat: 'INNE', src: 'slownik', conf: 3 })
    return found.filter((f) => {
      if (this.isNever(f.value)) return false
      if (!SOFT.has(f.cat) || (f.src !== 'model' && f.src !== 'podpowiedz')) return true
      return sure.has(f.value) || !this.isTradeTerm(f.value) && !f.value.split(/\s+/).every((x) => { const w = cut(x, '.,;:()'); return isPlanSymbol(w) || TECH.test(w) || this.isTradeTerm(w) })
    })
  }

  /** „Pracownia Projektowa KONSTRUKTOR”, „Zakład Usług Budowlanych ARKA”: rodzaj działalności, a po nim nazwa własna. Bez nazwy („biuro projektowe”) to nie firma. */
  private firms(text: string, free: (s: number, e: number) => boolean, add: Add) {
    for (const m of text.matchAll(FIRM_HEAD)) {
      const s = m.index, rest = text.slice(s + m[0].length).split(/[\n,;:()|\d]|(?<=\p{Ll}{3})\.(?:\s|$)/u, 1)[0], ws = [...rest.matchAll(/[„"”]?[^\s„"”]+[„"”]?/g)]
      let end = -1
      for (const [i, x] of ws.slice(0, 9).entries()) {
        const w = x[0].replace(EDGE, ''), t = titled(w), next = ws[i + 1]?.[0] ?? ''
        if (GENERIC.test(w) || STOP_CAP.has(t) || (w !== w.toUpperCase() && this.isTradeTerm(w))) continue // „DREWBUD” przypomina „drewno”, ale wersaliki w zwykłym zdaniu to nazwa
        if (!/^\p{Lu}/u.test(w) || (FIRST_NAMES.has(t) && /^\p{Lu}/u.test(next))) break // dalej zwykłe zdanie albo imię i nazwisko właściciela, które ma własny znacznik
        end = x.index + x[0].length
      }
      if (end > 0 && free(s, s + m[0].length + end)) add('FIRMA', s, s + m[0].length + end, 'podpowiedz', 2)
    }
  }
  /** Tabela podpisów: w jednym wierszu funkcja albo tytuł, w następnym samo imię i nazwisko, często spoza polskiej listy imion. */
  private tablePeople(text: string, free: (s: number, e: number) => boolean, add: Add) {
    const lines = text.split('\n')
    let at0 = 0, a = '', b = ''
    for (const line of lines) {
      const m = ONLY_NAME.exec(line)
      if (m && (HOLDER.test(a) || HOLDER.test(b)) && !m[1].split(/\s+/).some((w) => { const t = titled(cut(w, '.')); return STOP_CAP.has(t) || GENERIC.test(t) || this.isTradeTerm(t) }) && !INSTITUTION.test(m[1])) {
        const [s, e] = at(m).map((x) => x + at0)
        if (free(s, e)) add('OSOBA', s, e, 'podpowiedz', 2)
      }
      if (line.trim()) { a = b; b = line }
      at0 += line.length + 1
    }
  }

  private phone(m: RegExpMatchArray, free: (s: number, e: number) => boolean, add: Add, src: Source) {
    const s = at(m)[0], [first, ...rest] = m[1].split('\n'), n = digits(fixOcr(first)).replace(/^(?:00)?48(?=\d{9})/, '').length
    // Numer bywa złamany na dwa wiersze, ale zwykle w następnym jest już coś innego, np. „1. Opis”.
    let c = rest.length && (n >= 9 || (n >= 7 && n + digits(fixOcr(rest.join(''))).length !== 9)) ? first : m[1]
    if (/[\p{L}\p{N}]/u.test(m.input!.slice(s + c.length, s + c.length + 1))) c = c.replace(/\S*$/, '') // początek następnego wyrazu, np. „O” z „Opis”
    c = c.replace(/[\s\-./(]+$/, '')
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

  private model(nlp: Nlp, text: string, free: (s: number, e: number) => boolean, add: Add, rules = false, all?: string[]) {
    const low = new Set(all ?? lowWords(text))
    for (let start = 0; start < text.length;) { // długi tekst dzielimy na części po ok. 20 tys. znaków, na końcu akapitu
      let end = Math.min(text.length, start + 20000)
      if (end < text.length) { const c = text.lastIndexOf('\n', end - 1); if (c >= start + 5000) end = c }
      const toks = nlp.tokenize(text.slice(start, end)), tag = nlp.tag(toks)
      if (!rules) for (const x of nlp.ents(toks)) {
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
      if (p.length === 1 && (STOP_NER.has(titled(val)) || ROLE_UP.test(titled(val)))) continue // „SKALA”, „PROJEKTOWAŁ”
      if (val.replace(/[^\p{L}\p{N}]/gu, '').length < 3) continue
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
