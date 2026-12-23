# TEK-KK: zarządzanie kontraktem

Aplikacja internetowa dla kierownika kontraktu: rysunki z rewizjami, uwagi z lokalizacją, zakres i harmonogram, umowy, faktury, ustalenia, ryzyka, urlopy i zaliczki. Działa w przeglądarce na komputerze, tablecie i telefonie, także bez zasięgu.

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
- **Rozliczenie podwykonawców**: Faktury, zakładka „Podwykonawcy”. Umowa z aneksami, faktury po kolei, ile zostało w zł i w % (`src/lib/settle.ts`).
- **Umowy, firmy i ustalenia z plików**: przycisk „Z plików przez Claude” albo pliki wrzucone prosto do rozmowy z Claude. Wpisy czekają na zatwierdzenie.
- **AI**: Asystent AI, Nowe zadanie, potem „Kopiuj polecenie dla Claude”. Szczegóły w [docs/CLAUDE_KOLEJKA.md](docs/CLAUDE_KOLEJKA.md).

## Ograniczenia, o których warto wiedzieć

- Darmowy Supabase: 1 GB na pliki, 500 MB na bazę, jeden plik do 50 MB, brak automatycznych kopii. Projekt nieużywany przez 7 dni zasypia i trzeba go obudzić w panelu. Raz w tygodniu pobierz kopię: Administracja, Kopia danych.
- DWG przeglądarka nie odczyta. Zapisz rysunek jako DXF albo PDF. Podgląd DXF pokazuje przestrzeń modelu, bez arkuszy i odnośników (xref).
- Nagrania można dołączyć do ustalenia, ale aplikacja sama ich nie przepisuje.
- Rola i terminy „ile dni przed startem” to wartości przykładowe. Ustaw własne w Ustawieniach projektu.

## Gdy coś nie działa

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
