// Dwa sposoby przygotowania plików. Decydują tylko o tym, które kategorie są ukrywane na starcie.
import { OFF_BY_DEFAULT, type Cat } from './detect'

export type Preset = 'analiza' | 'ewidencja'
/** Do wpisania umowy albo faktury do ewidencji potrzebne są firma, NIP, numer i kwoty, więc te zostają widoczne. */
export const EVIDENCE_OFF: Cat[] = ['FIRMA', 'NIP', 'REGON', 'KRS', 'KWOTA', 'NR_DOKUMENTU', 'DATA', 'URZAD']
export const presetCats = (p: Preset) => Object.fromEntries(EVIDENCE_OFF.map((c) => [c, p === 'analiza' && !OFF_BY_DEFAULT.includes(c)])) as Partial<Record<Cat, boolean>>
