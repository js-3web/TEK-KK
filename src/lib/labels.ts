import type { AlertStatus, ContractStatus, DecisionSource, IssueKind, IssueStatus, LeaveKind, ModuleKey, Perms, Role, ScopeStatus } from './types'

export const ROLES: Record<Role, string> = { prezes: 'Prezes', kierownik_budowy: 'Kierownik budowy', inzynier: 'Inżynier budowy', projektant: 'Projektant' }
export const ROLE_KEYS = Object.keys(ROLES) as Role[]
export const MODULES: Record<ModuleKey, string> = { rysunki: 'Rysunki', sprawy: 'Sprawy', dokumenty: 'Dokumenty', harmonogram: 'Harmonogram i zakres', umowy: 'Umowy i zlecenia', faktury: 'Faktury', ustalenia: 'Ustalenia', ryzyka: 'Alerty i ryzyka', rozmowy: 'Rozmowy' }
export const LEVELS = ['brak', 'podgląd', 'edycja'] as const
/** Punkt wyjścia przy dodawaniu osoby do projektu. Każdej osobie można to potem zmienić osobno. */
export const DEFAULT_PERMS: Record<Role, Perms> = {
  prezes: { rysunki: 1, sprawy: 1, dokumenty: 1, harmonogram: 1, umowy: 1, faktury: 1, ustalenia: 1, ryzyka: 1, rozmowy: 2 },
  kierownik_budowy: { rysunki: 2, sprawy: 2, dokumenty: 1, harmonogram: 1, umowy: 0, faktury: 0, ustalenia: 2, ryzyka: 1, rozmowy: 2 },
  inzynier: { rysunki: 1, sprawy: 2, dokumenty: 1, harmonogram: 1, umowy: 0, faktury: 0, ustalenia: 1, ryzyka: 0, rozmowy: 2 },
  projektant: { rysunki: 2, sprawy: 1, dokumenty: 1, harmonogram: 0, umowy: 0, faktury: 0, ustalenia: 0, ryzyka: 0, rozmowy: 2 },
}
export const ISSUE_KINDS: Record<IssueKind, string> = { uwaga: 'Uwaga', zakres: 'Zakres do pamiętania', zadanie: 'Zadanie', notatka: 'Notatka', ryzyko: 'Ryzyko' }
export const ISSUE_STATUS: Record<IssueStatus, string> = { nowa: 'Nowa', w_toku: 'W toku', do_sprawdzenia: 'Do sprawdzenia', zamknieta: 'Zamknięta' }
export const WEIGHTS: Record<number, string> = { 1: 'Niska', 2: 'Normalna', 3: 'Wysoka', 4: 'Krytyczna' }
export const ALERT_STATUS: Record<AlertStatus, string> = { nowy: 'Nowy', w_toku: 'W toku', odlozony: 'Odłożony', zamkniety: 'Zamknięty' }
export const ALERT_KINDS: Record<string, string> = { zakres: 'Zakres i zapytania', umowa: 'Umowy', termin: 'Terminy', faktura: 'Faktury', sprawa: 'Sprawy' }
export const SCOPE_STATUS: Record<ScopeStatus, string> = { do_policzenia: 'Do policzenia', policzone: 'Policzone', zapytanie: 'Zapytanie wysłane', negocjacje: 'Negocjacje', umowa: 'Umowa', wlasne: 'Siły własne' }
export const CONTRACT_STATUS: Record<ContractStatus, string> = { do_przygotowania: 'Do przygotowania', w_przygotowaniu: 'W przygotowaniu', wyslana: 'Wysłana do podpisu', podpisana: 'Podpisana', zakonczona: 'Zakończona', rozwiazana: 'Rozwiązana' }
export const CONTRACT_KINDS = { umowa: 'Umowa', zlecenie: 'Zlecenie', aneks: 'Aneks' } as const
export const DIRECTIONS = { koszt: 'Kosztowa', przychod: 'Sprzedażowa' } as const
export const DECISION_SOURCES: Record<DecisionSource, string> = { mail: 'E-mail', spotkanie: 'Spotkanie', telefon: 'Telefon', pismo: 'Pismo', zdjecie: 'Zdjęcie', audio: 'Nagranie', dokument: 'Dokument', inne: 'Inne' }
export const DECISION_STATUS = { obowiazuje: 'Obowiązuje', do_potwierdzenia: 'Do potwierdzenia', nieaktualne: 'Nieaktualne' } as const
export const INVOICE_STATUS = { do_sprawdzenia: 'Do sprawdzenia', zgodna: 'Zgodna', rozbieznosc: 'Rozbieżność' } as const
export const LEAVE_KINDS: Record<LeaveKind, string> = { wypoczynkowy: 'Wypoczynkowy', na_zadanie: 'Na żądanie', okolicznosciowy: 'Okolicznościowy', bezplatny: 'Bezpłatny', odbior_nadgodzin: 'Odbiór nadgodzin', inna_nieobecnosc: 'Inna nieobecność' }
export const LEAVE_STATUS = { wniosek: 'Wniosek', zatwierdzony: 'Zatwierdzony', odrzucony: 'Odrzucony' } as const
export const PROJECT_STATUS = { przygotowanie: 'Przygotowanie', w_realizacji: 'W realizacji', zakonczony: 'Zakończony' } as const
export const BRANCHES = ['Ogólnobudowlana', 'Architektura', 'Konstrukcja', 'Żelbet', 'Stal', 'Prefabrykaty', 'Dach', 'Elewacja', 'Posadzki', 'Roboty ziemne', 'Drogi i place', 'Instalacje sanitarne', 'Wentylacja i klimatyzacja', 'Tryskacze', 'Instalacje elektryczne', 'Teletechnika', 'Technologia', 'Inne']
export const DOC_CATEGORIES = ['Umowa', 'Specyfikacja', 'Opis techniczny', 'Decyzje i pozwolenia', 'Badania i opinie', 'Karty materiałowe', 'Protokoły', 'Korespondencja', 'Inne']
export const AI_KINDS = { ustalenia: 'Opracuj ustalenia', umowy_pliki: 'Wpisz umowy z plików', kontrahenci: 'Wpisz kontrahentów z plików', zakres: 'Przygotuj tabelę zakresu', umowa: 'Przygotuj umowę', rewizja: 'Porównaj rewizje', ryzyka: 'Znajdź ryzyka', inne: 'Inne zadanie' } as const
/** Uwaga, po której poznajemy fikcyjne firmy i projekt przykładowy. */
export const DEMO_MARK = 'Dane przykładowe TEK-KK'
