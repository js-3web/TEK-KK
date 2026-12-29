// Wbudowane słowniki anonimizatora. Własne słowa dodaje się na ekranie, nie tutaj.
const words = (s: string) => new Set(s.split(/\s+/).filter(Boolean))

/** Popularne imiona: „imię z listy + wyraz z wielkiej litery” to prawie na pewno osoba. */
export const FIRST_NAMES = words(`
Ada Adam Adela Adrian Adrianna Agata Agnieszka Aleksander Aleksandra Alicja Alina Amelia Anastazja Andrzej Aneta Angelika Aniela Anita Anna Antoni
Antonina Arkadiusz Artur Barbara Bartłomiej Bartosz Beata Benedykt Bernadeta Bogdan Bogumiła Bogusław Bogusława Bolesław Bożena Bronisław Bronisława
Cecylia Celina Czesław Czesława Damian Daniel Daniela Danuta Dariusz Dawid Dominik Dominika Dorota Edward Edyta Elżbieta Emil Emilia Eryk Ewa Ewelina
Fabian Filip Franciszek Franciszka Gabriel Gabriela Genowefa Grażyna Grzegorz Halina Hanna Helena Henryk Henryka Hieronim Hubert Ignacy Igor Ilona
Irena Ireneusz Iwona Iza Izabela Jacek Jadwiga Jakub Jan Janina Janusz Jarosław Jerzy Joanna Jolanta Józef Józefa Julia Julian Julianna Juliusz
Justyna Kacper Kamil Kamila Karol Karolina Katarzyna Kazimiera Kazimierz Klaudia Konrad Kornelia Krystian Krystyna Krzysztof Ksawery Leon Leszek Lena
Lidia Liliana Lucyna Ludwik Łucja Łukasz Maciej Magdalena Maja Maksymilian Małgorzata Marcel Marcin Marek Maria Marian Marianna Mariola Mariusz Marta
Martyna Marzena Mateusz Michalina Michał Mieczysław Mieczysława Mikołaj Milena Mirosław Mirosława Monika Nadia Natalia Natan Nikola Nikodem Norbert
Olaf Oliwer Oliwia Olga Oskar Patrycja Patryk Paula Paulina Paweł Piotr Przemysław Rafał Regina Remigiusz Renata Robert Roman Romana Rozalia Róża
Ryszard Ryszarda Sabina Sandra Sebastian Seweryn Sławomir Sławomira Stanisław Stanisława Stefan Stefania Sylwester Sylwia Szymon Tadeusz Tamara Teresa
Tomasz Tymon Tymoteusz Urszula Wacław Waldemar Walenty Wanda Weronika Wiesław Wiesława Wiktor Wiktoria Wincenty Wiola Wioletta Witold Władysław
Władysława Włodzimierz Wojciech Zbigniew Zdzisław Zdzisława Zenon Zenona Zofia Zuzanna Zygmunt Albert Alfred Alojzy Ambroży Anatol Apolonia Aurelia
Bernard Błażej Borys Cezary Dagmara Diana Dobromir Edmund Eugeniusz Eugenia Feliks Florian Gerard Gustaw Hilary Ida Irmina Iga Jagoda Jowita Józefina
Klara Kinga Krzesimir Lech Leokadia Leonard Leopold Lucjan Ludmiła Marzanna Melania Mirela Nina Oktawia Oktawian Otylia Radosław Radomir Roksana
Rudolf Sara Stella Teodor Teodora Tobiasz Walentyna Wit Zenobia Ziemowit Żaneta Bożydar Brygida Elwira Felicja Joachim Kalina Kryspin Lubomir Maurycy
Miron Paulin Wawrzyniec Zyta
Oleh Oleg Oleksandr Oleksandra Ołeksandr Serhii Serhij Sergiej Siergiej Andrii Andrij Andriy Andrej Andrei Dmytro Dmitrij Dmitry Volodymyr Wołodymyr Vladimir Yurii Jurij Yuri
Ihor Mykola Mykoła Vitalii Witalij Vasyl Wasyl Ivan Iwan Petro Pavlo Pawło Roman Ruslan Rusłan Taras Bohdan Maksym Anatolii Anatolij Oleksii Oleksij Viktor Viktoriia Iryna Olena
Oksana Nataliia Natalija Svitlana Switłana Tetiana Tetjana Yuliia Julija Kateryna Kateryna Liudmyla Halyna Mariia Marija Anastasiia Yevhen Jewhen Yevheniia Valentyn Valentyna
Hans Klaus Jürgen Wolfgang Peter Thomas Michael Andreas Stefan Christian Martin Frank Markus Matthias Uwe Heinz John James William David Richard Mark Paul George Kevin Brian
Pierre Jean Michel Philippe Laurent Marco Giovanni Giuseppe Luca Paolo Carlos José Miguel Juan Antonio Petr Pavel Jiří Tomáš Milan Zoran Goran Nguyen
`)

/** Wyrazy branżowe (forma podstawowa). „Piasek średni” na początku wiersza tabeli to nie nazwisko. */
export const TRADE = words(`
piasek piaszczysty piaskowiec żwir żwirowy pospółka glina gliniasty pył pylasty ił ilasty mułek namuł torf gytia kurzawka rumosz otoczak humus gleba
próchnica próchniczny nasyp nasypowy grunt rodzimy organiczny mineralny less margiel kreda wapień skała zwietrzelina iłołupek łupek granit bazalt
kamień gruz drobny średni gruby drobnoziarnisty średnioziarnisty gruboziarnisty różnoziarnisty zaglinony zailony niekontrolowany kontrolowany
antropogeniczny luźny średniozagęszczony zagęszczony bardzo zwarty półzwarty twardoplastyczny plastyczny miękkoplastyczny płynny mokry wilgotny suchy
nawodniony zwięzły niespoisty spoisty warstwa geotechniczny geologiczny hydrogeologiczny woda gruntowy zwierciadło sączenie napięty swobodny
ustabilizowany otwór odwiert sonda sondowanie wiercenie próbka badanie dokumentacja opinia przekrój profil strop spąg miąższość cpt cptu dpl dpm dph
dpsh spt wst sdmt dmt kategoria stopień plastyczności zagęszczenia edometryczny moduł eurokod eurocode norma pn en iso pn-en pn-b ps pd pr po pπ gp gπ
g gz gpz πp πz π i nn t sa fsa msa csa gr fgr mgr cgr si clsi sasi grsi sicl sacl cl or co bo fundament ława stopa płyta stropodach dach wieniec
nadproże słup belka rygiel podciąg ściana ścianka żelbet żelbetowy beton betonowy stal stalowy drewno drewniany cegła ceramiczny bloczek pustak murowy
murowany zbrojenie pręt strzemię otulina izolacja hydroizolacja termoizolacja styropian wełna papa membrana obciążenie śnieg wiatr ciężar nośność
ugięcie moment siła ścinanie zginanie ściskanie rozciąganie projekt budowlany wykonawczy techniczny opis rysunek zestawienie obliczenia specyfikacja
przedmiar kosztorys konstrukcja konstrukcyjny architektura architektoniczny instalacja sanitarny elektryczny branża budynek obiekt hala parter piętro
kondygnacja poddasze piwnica garaż klatka schodowy schody szyb inwestycja inwestor wykonawca zamawiający projektant kierownik inspektor budowa robota
warstwowy trapezowy posadzka posadzkowy strunobetonowy prefabrykowany
północ południe wschód zachód północny południowy wschodni zachodni pzt pab pw pb pt stwiorb mpzp wz dbpg
`)

/** Wyrazy z wielkiej litery, które w pismach i dokumentacji nie są nazwiskami. */
export const STOP_CAP = words(`
Zamawiający Wykonawca Inwestor Strony Strona Umowa Umowy Projekt Projektu Pan Pani Data Dnia Ulica Gmina Powiat Województwo Sp Spółka Załącznik
Rysunek Temat Nr Inż Mgr Dr Prof Uprawnienia Branża Konstrukcja Konstrukcyjna Architektura Faza Skala Arkusz Podpis Biuro Urząd Starosta Wójt
Burmistrz Prezydent Miasta Miasto Sąd Rejonowy Okręgowy Wydział Rzeczpospolita Polska Budowlane Prawo Kodeks Ustawa Rozporządzenie Specyfikacja Opis
Techniczny Kierownik Budowy Robót Inspektor Nadzoru Sprawdzający Projektant Tel Telefon Email Faks Fax Szanowny Szanowna Szanowni Pozdrawiam Dzień
Dobry osoby Główny Główna Specjalista Dyrektor Dyrektora Zastępca Dział Działu Wydziału Zespół Projektowy Projektowe Projektowa Starostwo Powiatowe
Uwagi Uwaga Roboty Warunki Wykonawczy Budowlany Budowlanego Opracował Opracowała Sprawdził Zatwierdził Kierownika Referat Referent Sekretarz Naczelnik
Inspektora Dokumentacja Ekspertyza Opinia Oświadczenie Zestawienie Obliczenia Tabela Rys Poz Pozycja Część Tom Stadium Obiekt Adres
Mail Skan Notatka Notatki Oferta Protokół Pismo Aneks Harmonogram Kosztorys Zamówienie Wezwanie Raport Odpowiedź Zapytanie Faktura Załączniki
`)

/** Nazwy, których nigdy nie ukrywamy. */
export const NEVER = ['Prawo budowlane', 'Eurokod', 'Polska', 'Rzeczpospolita Polska', 'Rzeczypospolitej Polskiej', 'Dz. U.', 'Dziennik Ustaw', 'Kodeks cywilny', 'Skarb Państwa', 'Autodesk', 'AutoCAD', 'Revit', 'Tekla', 'Robot Structural Analysis', 'Microsoft', 'Excel', 'Polska Norma', 'Warunki Techniczne', 'KNR', 'KNNR', 'STWiORB', 'BIOZ', 'MPZP', 'PZT', 'Kopia Mapy', 'IARP', 'PIIB']
