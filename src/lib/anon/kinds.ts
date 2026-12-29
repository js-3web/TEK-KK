// Jakie pliki program umie przeczytać, a co powiedzieć o pozostałych.
export type Kind = 'pdf' | 'docx' | 'dxf' | 'eml' | 'txt'
export const extOf = (n: string) => (n.match(/\.([^./\\]+)$/)?.[1] ?? '').toLowerCase()
export const KINDS: Record<string, Kind> = { pdf: 'pdf', docx: 'docx', docm: 'docx', dxf: 'dxf', eml: 'eml', txt: 'txt', md: 'txt' }
const HINT: Record<string, string> = {
  doc: 'stary format Worda. Otwórz go w Wordzie i zapisz jako .docx', odt: 'zapisz go jako .docx', rtf: 'zapisz go jako .docx', msg: 'mail z Outlooka. Zapisz go jako .eml albo wydrukuj do PDF',
  xlsx: 'arkuszy Excela program jeszcze nie obsługuje. Można go wydrukować do PDF', xls: 'arkuszy Excela program jeszcze nie obsługuje. Można go wydrukować do PDF', dwg: 'rysunek DWG. Zamień go na DXF w ODA File Converter (typ wyniku: 2018 ASCII DXF) i dodaj plik .dxf',
  jpg: 'zdjęcie. Zapisz je jako PDF, wtedy program przeczyta z niego tekst', jpeg: 'zdjęcie. Zapisz je jako PDF, wtedy program przeczyta z niego tekst', png: 'zdjęcie. Zapisz je jako PDF, wtedy program przeczyta z niego tekst', zip: 'rozpakuj go i wybierz pliki ze środka',
}
/** Dlaczego programu nie da się użyć do tego pliku. */
export const why = (n: string) => HINT[extOf(n)] ?? 'nieobsługiwany format'

/** Ile wątków naraz. Jeden rdzeń zostaje dla reszty komputera, a każdy wątek zajmuje pamięć, więc na słabszym komputerze jest ich mniej. */
export function threads(cores = navigator.hardwareConcurrency || 2, gb = (navigator as { deviceMemory?: number }).deviceMemory ?? 4) {
  return Math.max(1, Math.min(gb >= 16 ? 8 : gb >= 8 ? 5 : 3, cores - 1))
}
