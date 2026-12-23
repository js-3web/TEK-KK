# TEK-KK: zarządzanie kontraktem

Aplikacja internetowa dla kierownika kontraktu: rysunki z rewizjami, uwagi z lokalizacją, zakres i harmonogram, umowy, faktury, ustalenia, rozmowy, ryzyka, urlopy i zaliczki. Działa w przeglądarce na komputerze, tablecie i telefonie, także bez zasięgu.

**W tym repozytorium jest tylko kod. Dokumenty, umowy i konta są na serwerze danych, za logowaniem. Nie wgrywaj tu żadnych plików z budowy, bo repozytorium jest publiczne.**

## Z czego to się składa

Wyobraź sobie biuro budowy:

| Część | Odpowiednik | Gdzie jest |
|---|---|---|
| **Strona** (React, TypeScript) | biurko: to, co widzisz i klikasz | GitHub Pages, folder `src/` |
| **Baza danych** (PostgreSQL w Supabase) | segregatory z wpisami | Supabase, układ w `supabase/migrations/` |
| **Magazyn plików** (Supabase Storage) | szafa na rysunki i skany | Supabase, zasobnik `tek-kk` |
| **Funkcje serwerowe** | sekretariat, który robi rzeczy niedostępne dla gości, np. zakłada konta | `supabase/functions/` |

Kiedy dodajesz uwagę, strona zapisuje ją najpierw na Twoim urządzeniu (dlatego działa od razu i bez zasięgu), potem wysyła do bazy, a baza powiadamia wszystkie otwarte przeglądarki. To właśnie synchronizacja na żywo.

**Dlaczego publiczny kod jest bezpieczny?** W kodzie jest adres serwera i klucz *publiczny*. Ten klucz pozwala tylko zapukać do drzwi. O tym, kto co zobaczy, decyduje sama baza: każda tabela ma zasady (RLS, *row level security*), które sprawdzają konto przy każdym zapytaniu. Osoba bez dostępu do umów nie dostanie ich z serwera, nawet gdyby zmieniła kod strony u siebie.

## Codzienne użycie

- **Pierwsze konto**: przy pierwszym otwarciu aplikacja prosi o kod startowy i zakłada konto administratora. Kod działa raz.
- **Kolejne osoby**: Administracja, Nowy użytkownik. Aplikacja poda hasło startowe do przekazania. Przy pierwszym logowaniu osoba ustawi własne.
- **Uprawnienia**: Ustawienia projektu, Ludzie i uprawnienia. Dla każdego modułu: brak, podgląd albo edycja. Dostęp do pojedynczego dokumentu ustawiasz przy dokumencie.
- **Instalacja na telefonie**: w menu przeglądarki wybierz „Dodaj do ekranu głównego”.
- **Raport ze spraw**: Sprawy, ustaw filtr (firma, osoba, termin), „Raport”, odznacz zbędne, „Utwórz raport”. PDF albo Word, karty ze zdjęciami lub tabela (`src/lib/report.ts`).
- **Zaawansowanie**: Harmonogram i zakres, zakładka „Zaawansowanie”. Wpisujesz procent wykonania i ewentualnie wagę. Bez wpisanej wagi liczy się liczba dni roboczych zadania, a waga grupy dzieli się na zadania w środku. Ponowne wczytanie harmonogramu nie kasuje wag ani wpisanego wykonania (`src/lib/progress.ts`).
- **Ścieżka krytyczna** na Pulpicie: liczona od dziś z zależności między zadaniami. Zależności wczytują się z MS Project (XML) albo z kolumny „Poprzedniki” w Excelu (np. `3ZR+2 dni`), można je też ustawić w oknie zadania. Bez nich aplikacja pokazuje szacunek z samych dat i mówi o tym.
- **Dane projektu i kamienie milowe**: Ustawienia projektu. Dane widzą wszyscy przydzieleni do projektu na Pulpicie, a we wzorach umów działają jako pola, np. `{{inwestycja_dzialki}}`, `{{pozwolenie_numer}}`. Trzy tygodnie przed kamieniem milowym pojawia się alert.
- **Zestawienia faktur**: Faktury, przyciski „Excel” i „PDF”. Plik zawiera to, co widać na liście po ustawieniu filtrów (`src/lib/statements.ts`).
- **Rozliczenie podwykonawców**: Faktury, zakładka „Podwykonawcy”. Umowa z aneksami, faktury po kolei, ile zostało w zł i w % (`src/lib/settle.ts`).
- **Umowy, firmy i ustalenia z plików**: przycisk „Z plików przez Claude” albo pliki wrzucone prosto do rozmowy z Claude. Wpisy czekają na zatwierdzenie.
- **Rozmowy**: komunikator projektu. „Ogólna” jest dla wszystkich z dostępem do modułu, „Nowa rozmowa” dla wybranych osób. Pod plusem są zdjęcia (zmniejszają się same), pliki, notatki i odnośniki do rysunków, spraw czy umów. Kto nie ma dostępu do elementu, zobaczy tylko, że jest tam odnośnik. Z wiadomości zrobisz sprawę lub ustalenie (menu z trzema kropkami).
- **Powiadomienia**: kliknij swoje nazwisko w menu, „Włącz na tym urządzeniu”, potem „Wyślij próbne”. Robi się to osobno na każdym telefonie i komputerze. Na iPhonie najpierw dodaj aplikację do ekranu początkowego (iOS 16.4 lub nowszy).
- **AI**: Asystent AI, Nowe zadanie, potem „Kopiuj polecenie dla Claude”. Szczegóły w [docs/CLAUDE_KOLEJKA.md](docs/CLAUDE_KOLEJKA.md).

## Jak dochodzi powiadomienie

1. Po zgodzie na powiadomienia przeglądarka dostaje od swojego producenta (Google, Apple, Mozilla, Microsoft) własny adres, taką skrzynkę na listy. Aplikacja zapisuje go w bazie (`push_subscriptions`).
2. Ktoś pisze wiadomość. Baza odkłada ją do kolejki i „puka” do funkcji serwerowej `powiadom`.
3. Funkcja sprawdza, kto ma dostęp i kto nie wyciszył rozmowy, szyfruje treść i wysyła ją na te adresy.
4. Telefon budzi mały program `public/sw.js`, a ten odszyfrowuje treść i pokazuje powiadomienie, także przy zamkniętej aplikacji.

Klucz do podpisywania powiadomień funkcja tworzy sama przy pierwszym użyciu i trzyma go w bazie, w miejscu niedostępnym z aplikacji. W repozytorium go nie ma.

## Ograniczenia, o których warto wiedzieć

- Darmowy Supabase: 1 GB na pliki, 500 MB na bazę, jeden plik do 50 MB, brak automatycznych kopii. Projekt nieużywany przez 7 dni zasypia i trzeba go obudzić w panelu. Raz w tygodniu pobierz kopię: Administracja, Kopia danych.
- DWG przeglądarka nie odczyta. Zapisz rysunek jako DXF albo PDF. Podgląd DXF pokazuje przestrzeń modelu, bez arkuszy i odnośników (xref).
- Administrator widzi wszystkie rozmowy, a Claude czyta je na jego polecenie. Aplikacja mówi o tym każdemu w module Rozmowy.
- Nagrania można dołączyć do ustalenia, ale aplikacja sama ich nie przepisuje.
- Rola i terminy „ile dni przed startem” to wartości przykładowe. Ustaw własne w Ustawieniach projektu.

## Gdy coś nie działa

- **Nie przychodzą powiadomienia**: kliknij swoje nazwisko i „Wyślij próbne”. Jeśli nic się nie pojawi, sprawdź zgodę na powiadomienia dla przeglądarki w ustawieniach telefonu oraz tryb oszczędzania baterii, potem wyłącz je i włącz ponownie.
- **Nie pamiętam hasła administratora**: panel Supabase, projekt TEK-KK, Authentication, Users, wybierz konto i ustaw nowe hasło. Hasło innej osoby zmienisz w Administracji.
- **„Brak połączenia, czeka: 3”**: trzy zmiany są bezpieczne na urządzeniu i wyślą się same, gdy wróci internet. Nie czyść wtedy danych przeglądarki.
- **Stara wersja po aktualizacji**: odśwież stronę.

## Dla programisty

```bash
npm install
npm run dev            # praca na komputerze
npm test               # rachunki, faktury KSeF, DXF, harmonogram
npm run build          # wersja do publikacji w folderze dist
npx supabase start     # lokalna kopia serwera (wymaga Dockera)
npm run test:serwer    # testy uprawnień, wyłącznie na lokalnej kopii
```

Każda zmiana w gałęzi `main` publikuje się sama (`.github/workflows/pages.yml`).
Zmiana układu bazy to nowy plik w `supabase/migrations/`, starych nie poprawiamy.
