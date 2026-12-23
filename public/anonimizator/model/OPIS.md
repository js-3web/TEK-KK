# Model językowy anonimizatora

`pl-md-3.8.0.bin` to przerobiona wersja modelu **pl_core_news_md 3.8.0** (autor: Explosion, <https://github.com/explosion/spacy-models/releases/tag/pl_core_news_md-3.8.0>), udostępnianego na licencji **GNU GPL 3.0**. Ten plik jest na tej samej licencji, jej treść jest w `LICENCJA-GPL-3.0.txt`.

Dane, na których model uczono: UD Polish PDB 2.8 (GPL 3.0), Narodowy Korpus Języka Polskiego (GPL 3.0), wektory fastText firmy Explosion (CC0).

**Co zmieniono (12.2026):** zostały tylko części potrzebne do rozpoznawania nazw własnych, części mowy i form podstawowych. Usunięto analizę składni. Wagi zapisano w 16 bitach, a wektory słów w 8 bitach. Uczenia nie powtarzano.

**Jak odtworzyć plik:** pobierz oryginalny model spod adresu wyżej i uruchom `scripts/model-jezykowy.py` z tego repozytorium. Kod, który czyta model w przeglądarce, to `src/lib/anon/nlp.ts`.

Skuteczność rozpoznawania nazw podana przez autorów: ok. 83% (F1).
