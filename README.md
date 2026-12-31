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
- **Wagi z budżetów**: przycisk w zakładce „Zaawansowanie”, dla osoby, która edytuje harmonogram i widzi kwoty. Waga to udział zadania w budżecie zakresu, w skali do 100. Budżet przypisany do grupy dzieli się na jej zadania według dni, a zadania bez budżetu dostają szacunek z dni albo wagę 0. Przed zapisem widać podgląd, po zapisie wagi można poprawić ręcznie albo przywrócić poprzednie.
- **Ścieżka krytyczna** na Pulpicie: liczona od dziś z zależności między zadaniami. Zależności wczytują się z MS Project (XML) albo z kolumny „Poprzedniki” w Excelu (np. `3ZR+2 dni`), można je też ustawić w oknie zadania. Bez nich aplikacja pokazuje szacunek z samych dat i mówi o tym.
- **Dane projektu i kamienie milowe**: Ustawienia projektu. Dane widzą wszyscy przydzieleni do projektu na Pulpicie, a we wzorach umów działają jako pola, np. `{{inwestycja_dzialki}}`, `{{pozwolenie_numer}}`. Trzy tygodnie przed kamieniem milowym pojawia się alert.
- **Zestawienia faktur**: Faktury, przyciski „Excel” i „PDF”. Plik zawiera to, co widać na liście po ustawieniu filtrów (`src/lib/statements.ts`).
- **Rozliczenie podwykonawców**: Faktury, zakładka „Podwykonawcy”. Umowa z aneksami, faktury po kolei, ile zostało w zł i w % (`src/lib/settle.ts`).
- **Umowy, firmy i ustalenia z plików**: przycisk „Z plików przez Claude” albo pliki wrzucone prosto do rozmowy z Claude. Wpisy czekają na zatwierdzenie.
- **Eksport i import firm**: Umowy i zlecenia, zakładka „Kontrahenci”. Plik ma układ, którego używa program JS-Gwarancje, więc listę przeniesiesz w obie strony. Opis niżej.
- **Anonimizator**: ukrywa dane w PDF, skanach, Wordzie, mailach i rysunkach DXF, zanim trafią do aplikacji i do Claude. Opis niżej.
- **Rozmowy**: komunikator projektu. „Ogólna” jest dla wszystkich z dostępem do modułu, „Nowa rozmowa” dla wybranych osób. Pod plusem są zdjęcia (zmniejszają się same), pliki, notatki i odnośniki do rysunków, spraw czy umów. Kto nie ma dostępu do elementu, zobaczy tylko, że jest tam odnośnik. Z wiadomości zrobisz sprawę lub ustalenie (menu z trzema kropkami).
- **Powiadomienia**: kliknij swoje nazwisko w menu, „Włącz na tym urządzeniu”, potem „Wyślij próbne”. Robi się to osobno na każdym telefonie i komputerze. Na iPhonie najpierw dodaj aplikację do ekranu początkowego (iOS 16.4 lub nowszy).
- **AI**: Asystent AI, Nowe zadanie, potem „Kopiuj polecenie dla Claude” i wklejenie go w projekcie Claude, w którym prowadzone są kontrakty (nie w projekcie budowy aplikacji). Budowa kolejki: [docs/CLAUDE_KOLEJKA.md](docs/CLAUDE_KOLEJKA.md).

## Lista firm w pliku

**Format.** CSV to zwykły tekst: jedna firma w wierszu, pola oddzielone średnikiem. Kolumny: Nazwa, NIP, Adres, Reprezentant, Osoba kontaktowa, E-mail, Telefon, Branża, Uwagi. Import czyta też Excel (.xlsx) z tymi samymi nagłówkami i JSON `{"companies": [...]}` z nazwami pól z tabeli `companies`. Dodatkowe kolumny pomija i wymienia w podglądzie.

**Eksport.** Zaznaczone są podwykonawcy. Inwestor, firmy przykładowe, niezatwierdzone wpisy Claude i firmy z błędnym NIP są odznaczone, z podanym powodem.

**Import** (tylko administrator) działa w dwóch krokach. Najpierw powstaje podgląd, a do bazy trafia tylko to, co zatwierdzisz:

- NIP jest kluczem, bo nazwę każdy pisze inaczej. Program sprawdza cyfrę kontrolną. Błędny NIP nie przechodzi.
- Gdy NIP brakuje w pliku albo w aplikacji, firma jest szukana po nazwie, z ostrzeżeniem. Dwa różne NIP-y to dwie firmy.
- Puste pole w pliku niczego nie kasuje. Puste pole w aplikacji zostanie uzupełnione. Przy różnicy zostaje to, co jest w aplikacji, chyba że zaznaczysz wartość z pliku.
- Zapis udaje się w całości albo wcale. Wszystkie firmy idą do bazy jednym poleceniem, a baza traktuje je jak jedną *transakcję*: jak przelew, który nie może zatrzymać się w połowie. Dlatego import wymaga internetu i nie czeka w kolejce jak inne zmiany.

Kod: `src/lib/firms.ts` (odczyt, dopasowanie, plan zmian), `src/ui/firms.tsx` (okna), `saveAllNow` w `src/lib/store.ts` (zapis).

## Anonimizator

Kolejność pracy: wybierz pliki albo cały folder, odznacz na liście te, które tego nie wymagają, wskaż folder na kopie, „Rozpocznij”, przejrzyj znalezione dane i zasłony na logo, podpisach i pieczątkach, brakujące zasłoń prostokątem, „Zapisz i sprawdź”, pobierz klucz, a potem „Przekaż Claude” albo „Dodaj do Dokumentów”.

**Dlaczego oryginał nie wychodzi z komputera?** Zwykle strona wysyła plik na serwer i tam coś się z nim dzieje. Tu jest odwrotnie: to program przyjeżdża do pliku. Przeglądarka pobiera raz około 25 MB (model języka, czytnik PDF, czytnik skanów) i dalej liczy sama. Kod jest w `src/lib/anon/`:

| Plik | Co robi |
|---|---|
| `detect.ts` | reguły: PESEL, NIP i REGON z sumą kontrolną, konta, kwoty, numery umów, adresy, uprawnienia |
| `nlp.ts` | model języka polskiego: rozpoznaje osoby, firmy i miejscowości z sensu zdania |
| `registry.ts` | pilnuje, żeby „Kowalski” i „Kowalskiemu” dostali ten sam znacznik, np. `[OSOBA_1]` |
| `pdf-read.ts`, `ocr.ts`, `word.ts`, `mail.ts` | odczyt plików, także skanów. Czytnik skanów ma limit czasu na stronę: strona, której nie odczyta, jest w całości zasłaniana, a reszta idzie dalej |
| `ink.ts` | logo, podpisy i pieczątki: szuka na stronie kształtów, które nie są tekstem ani linią tabeli |
| `pdf-write.ts` | nowy PDF: strona jest obrazem z czarnymi polami, więc pod czernią nie ma już tekstu |
| `dxf-file.ts`, `dxf-view.ts` | rysunki DXF: podmienia same wartości, a współrzędne, kolory i układ przepisuje znak w znak |
| `kinds.ts`, `folder.ts` | obsługiwane formaty, wczytanie całego folderu, zapis kopii we wskazanym folderze |
| `batch.ts` | cała paczka oraz kontrola: czyta gotowy plik jeszcze raz. Resztki sama zasłania i wskazuje stronę do obejrzenia, więc plik nie przepada |
| `crew.ts`, `desk.ts` | podział pracy na rdzenie procesora: `crew.ts` rozdaje strony, `desk.ts` to stanowisko, które je czyta, rysuje i zapisuje |

**Klucz** to tabela „znacznik, prawdziwa wartość”. Aplikacja go nie wysyła i nie dokłada do paczki. Bez niego nie odczytasz później, kim jest `[OSOBA_1]`. Przechowuj go z oryginałami.

O czym pamiętać:

- Model myli się mniej więcej co szóstą nazwę (skuteczność 83% według autorów). Reguły i kontrola łapią większość reszty, ale przegląd przed zapisem jest konieczny.
- **Logo, podpisy i pieczątki** program rozpoznaje po kształcie i miejscu, nie po treści. Rysuje stronę, wymazuje z niej przeczytane wyrazy i linie tabel, a to, co zostało, ocenia: czy leży przy nazwisku albo słowie „podpis”, w nagłówku, w tabliczce rysunkowej, czy powtarza się na wielu stronach. Zasłonę zdejmujesz kliknięciem, także na wszystkich stronach naraz. Zwykłe zdjęcia i szkice zostają widoczne. Potrafi się pomylić w obie strony: blada, szara pieczątka może zostać, a mały szkic zniknąć.
- W Wordzie znikają obrazy z nagłówka i stopki oraz małe obrazy z treści. Większe zostają, a program o nich uprzedza.
- **Czas.** Przed startem program zagląda do każdego PDF i liczy strony oraz skany. Skan trwa kilkadziesiąt razy dłużej niż strona z tekstem, bo trzeba go przeczytać z obrazu. Po zaczernieniu program czyta skan drugi raz, ale tylko wiersze, których za pierwszym razem nie był pewny. Po każdej paczce szacunek dopasowuje się do szybkości Twojego komputera.
- **Rdzenie.** Procesor ma kilka rdzeni, a zwykły program w przeglądarce używa jednego. Dlatego anonimizator uruchamia kilka wątków („Web Worker”): na komputerze z czterema rdzeniami trzy, żeby jeden został dla reszty. Każdy bierze następne strony z kolejki, a o tym, co ukryć, decyduje wątek główny, gdy zna już nazwiska z całej paczki. Pomiar na czterech rdzeniach: 1775 stron (opisy, 100 rysunków A1, 25 skanów) to 2,5 minuty analizy i 2,5 minuty zapisu z kontrolą. Karta musi zostać otwarta.
- Duże arkusze program czyta kawałkami: pas z tabliczką przy prawej krawędzi dokładnie, resztę szybciej, jako pojedyncze napisy, a osobno napisy pionowe.
- To pseudonimizacja (art. 4 pkt 5 RODO), a nie anonimizacja. Dla Ciebie, bo masz klucz i oryginały, pliki nadal zawierają dane osobowe (motyw 26 RODO) i obowiązki z RODO nie znikają. Jak patrzeć na odbiorcę bez klucza, wyjaśnia wyrok TSUE C-413/23 P z 4 września 2025 r.
- **Rysunki.** DWG zamień na DXF w ODA File Converter (typ wyniku: 2018 ASCII DXF). DXF to zwykły tekst: na przemian numer („kod”) i wartość, np. `8` i nazwa warstwy, `1` i treść napisu. Dane siedzą w nim nie tylko w napisach, ale też w atrybutach tabliczki, nazwach warstw, bloków i arkuszy, we właściwościach pliku, ścieżkach do podkładów i w danych dopisanych przez nakładki. Program czyści wszystkie te miejsca, a miniaturę, wklejone tabele Excela i obiekty nakładek usuwa w całości.
- Rysunek po zmianie ma tę samą geometrię i układ, ale nazwy warstw i bloków z nazwiskiem lub firmą dostają znaczniki. W DXF logo i podpis narysowane kreskami zasłoń prostokątem ręcznie: to, co pod nim leży, znika z pliku. Kreska musi leżeć w nim w całości. Obrazy, podkłady PDF i odnośniki do innych rysunków to osobne pliki, ich treści DXF nie zawiera.
- Nie obsługuje .doc, .xlsx, .msg i samych zdjęć. Taki plik wydrukuj do PDF albo zapisz jako .docx lub .eml.
- Kopie trafiają do folderu, który wskażesz, w nowym podfolderze `anonimizacja_<data>`, więc oryginałów nic nie nadpisze. Potrafią to Chrome i Edge na komputerze. W innych przeglądarkach pobierasz paczkę ZIP. Strona zna tylko nazwę folderu, pełnej ścieżki przeglądarka jej nie podaje.
- „Nowa paczka” i zamknięcie karty kasują wszystko z pamięci przeglądarki. Słowniki zostają na urządzeniu.

**Licencje.** Model języka jest na licencji GNU GPL 3.0, dlatego obok niego leży jej treść i opis zmian (`public/anonimizator/model/`). Dopóki kod jest jawny, to nie przeszkadza. Gdybyś chciał sprzedawać aplikację z zamkniętym kodem, najpierw zapytaj prawnika albo wymień model. PDFium i Tesseract mają licencje, które na to pozwalają.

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
- **Stara wersja po aktualizacji**: numer wersji jest na dole menu (w telefonie na dole „Więcej”). Gdy na serwerze jest nowsza, aplikacja pokaże pasek „Odśwież”. Numer rośnie o jeden przy każdej publikacji: to licznik uruchomień procesu „Publikacja” na GitHubie, który `vite.config.ts` wpisuje do aplikacji i do pliku `wersja.json`. Aplikacja co kilka minut porównuje jedno z drugim.

## Dla programisty

```bash
npm install
npm run dev            # praca na komputerze
npm test               # rachunki, faktury KSeF, DXF, harmonogram, lista firm, anonimizator
npm run build          # wersja do publikacji w folderze dist
npx supabase start     # lokalna kopia serwera (wymaga Dockera)
npm run test:serwer    # testy uprawnień, wyłącznie na lokalnej kopii
```

Każda zmiana w gałęzi `main` publikuje się sama (`.github/workflows/pages.yml`).
Zmiana układu bazy to nowy plik w `supabase/migrations/`, starych nie poprawiamy.
