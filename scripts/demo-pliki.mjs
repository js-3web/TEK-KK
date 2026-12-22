// Tworzy pliki projektu przykładowego (public/demo). Wszystko jest fikcyjne.
// Uruchomienie: node scripts/demo-pliki.mjs   (wymaga przeglądarki dla Playwright)
import { mkdirSync, writeFileSync } from 'node:fs'
import { chromium } from 'playwright'
import PizZip from 'pizzip'
const OUT = 'public/demo/'
mkdirSync(OUT, { recursive: true })

// ---------- geometria hali 72 x 48 m, wspólna dla PDF i DXF ----------
const X = [0, 12, 24, 36, 48, 60, 72], Y = [0, 24, 48]
function hall(rev) {
  const L = [], T = [], F = [], C = [] // linie, teksty, wypełnienia, okręgi
  const line = (layer, ...p) => L.push({ layer, p }), rect = (layer, x, y, w, h) => line(layer, x, y, x + w, y, x + w, y + h, x, y + h, x, y)
  const text = (layer, x, y, h, s, a = 1) => T.push({ layer, x, y, h, s, a })
  X.forEach((x, i) => { line('OSIE', x, -5, x, 52); C.push({ layer: 'OSIE', x, y: -6.5, r: 1.5 }); text('OSIE', x, -7.1, 1.3, String(i + 1)) })
  Y.forEach((y, i) => { line('OSIE', -5, y, 76, y); C.push({ layer: 'OSIE', x: -6.5, y, r: 1.5 }); text('OSIE', -6.5, y - 0.6, 1.3, 'ABC'[i]) })
  for (const x of X) for (const y of Y) { F.push({ layer: 'SŁUPY', p: [x - 0.3, y - 0.3, x + 0.3, y - 0.3, x + 0.3, y + 0.3, x - 0.3, y + 0.3] }); rect('FUNDAMENTY', x - 1.4, y - 1.4, 2.8, 2.8) }
  rect('ŚCIANY', -0.5, -0.5, 73, 49); rect('ŚCIANY', -0.25, -0.25, 72.5, 48.5)
  // część biurowa: w nowej rewizji szersza o 2 m
  const w = rev ? 14 : 12
  line('ŚCIANY', w, 48, w, 30, 0, 30); line('ŚCIANY', w + 0.2, 48, w + 0.2, 29.8, 0, 29.8)
  line('ŚCIANY', w / 2, 30, w / 2, 48); line('ŚCIANY', 0, 39, w, 39)
  text('OPISY', w / 4, 43, 0.8, 'BIURO'); text('OPISY', w * 0.75, 43, 0.8, 'SOCJALNE'); text('OPISY', w / 4, 34, 0.8, 'SZATNIA'); text('OPISY', w * 0.75, 34, 0.8, 'WC')
  text('OPISY', 40, 25.5, 1.6, 'HALA MAGAZYNOWA'); text('OPISY', 40, 22, 1, `posadzka przemysłowa, ok. ${3456 - w * 18} m²`)
  // doki: w nowej rewizji piąty dok i brama
  const docks = rev ? [16, 24, 32, 40, 48] : [16, 24, 32, 40]
  docks.forEach((x, i) => { rect('DOKI', x, -3.2, 3.2, 2.7); line('DOKI', x, -3.2, x + 3.2, -0.5); line('DOKI', x + 3.2, -3.2, x, -0.5); text('DOKI', x + 1.6, 1.2, 0.8, `D${i + 1}`) })
  rect('DOKI', 62, -0.6, 4.5, 0.5); text('DOKI', 64.2, 1.2, 0.8, 'BRAMA 4,5x4,5')
  if (rev) { rect('DOKI', 72, 10, 0.6, 4); text('DOKI', 69.4, 11.6, 0.8, 'WYJŚCIE EW.') } 
  // wpusty i kanalizacja
  for (const x of [18, 30, 42, 54, 66]) { C.push({ layer: 'KANALIZACJA', x, y: 12, r: 0.4 }); C.push({ layer: 'KANALIZACJA', x, y: 36, r: 0.4 }) }
  line('KANALIZACJA', 18, 12, 78, 12); line('KANALIZACJA', 18, 36, 78, 36)
  // wymiary
  for (let i = 0; i < 6; i++) { line('WYMIARY', X[i], 55, X[i + 1], 55); line('WYMIARY', X[i], 54.5, X[i], 55.5); text('WYMIARY', X[i] + 6, 55.4, 0.9, '1200') }
  line('WYMIARY', 72, 54.5, 72, 55.5)
  return { L, T, F, C }
}
const LAYERS = { OSIE: [8, '#9aa2a7', 'CENTER'], SŁUPY: [7, '#111', 'CONTINUOUS'], FUNDAMENTY: [30, '#c06000', 'CONTINUOUS'], ŚCIANY: [7, '#111', 'CONTINUOUS'], DOKI: [5, '#1f4fbf', 'CONTINUOUS'], KANALIZACJA: [3, '#0c8a3c', 'CONTINUOUS'], WYMIARY: [8, '#777', 'CONTINUOUS'], OPISY: [7, '#111', 'CONTINUOUS'] }

function dxf(g) {
  const o = [], w = (...a) => o.push(...a.map(String)), k = 100 // rysunek w centymetrach
  w(0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, 'AC1021', 9, '$INSUNITS', 70, 5, 0, 'ENDSEC', 0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'LTYPE', 70, 1, 0, 'LTYPE', 2, 'CENTER', 70, 0, 3, 'os', 72, 65, 73, 4, 40, 200, 49, 125, 49, -25, 49, 25, 49, -25, 0, 'ENDTAB', 0, 'TABLE', 2, 'LAYER', 70, 8)
  for (const [n, [c, , lt]] of Object.entries(LAYERS)) w(0, 'LAYER', 2, n, 70, 0, 62, c, 6, lt)
  w(0, 'ENDTAB', 0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES')
  for (const { layer, p } of g.L) { w(0, 'LWPOLYLINE', 8, layer, 90, p.length / 2, 70, 0); for (let i = 0; i < p.length; i += 2) w(10, p[i] * k, 20, p[i + 1] * k) }
  for (const { layer, p } of g.F) w(0, 'SOLID', 8, layer, 10, p[0] * k, 20, p[1] * k, 11, p[2] * k, 21, p[3] * k, 12, p[6] * k, 22, p[7] * k, 13, p[4] * k, 23, p[5] * k)
  for (const c of g.C) w(0, 'CIRCLE', 8, c.layer, 10, c.x * k, 20, c.y * k, 40, c.r * k)
  for (const t of g.T) w(0, 'TEXT', 8, t.layer, 10, t.x * k, 20, t.y * k, 40, t.h * k, 1, t.s, 72, t.a, 11, t.x * k, 21, t.y * k)
  w(0, 'ENDSEC', 0, 'EOF')
  return o.join('\r\n')
}
function svg(g, rev) {
  const s = 3.9, x = (v) => (v * s + 45).toFixed(2), y = (v) => (260 - v * s).toFixed(2), pts = (p) => p.reduce((a, v, i) => a + (i % 2 ? y(v) + ' ' : x(v) + ','), '')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 297" width="420mm" height="297mm" font-family="Arial">
  <rect x="5" y="5" width="410" height="287" fill="none" stroke="#111" stroke-width=".5"/>
  ${g.L.map((l) => `<polyline points="${pts(l.p)}" fill="none" stroke="${LAYERS[l.layer][1]}" stroke-width="${l.layer === 'ŚCIANY' ? 0.5 : 0.22}" ${l.layer === 'OSIE' ? 'stroke-dasharray="5 1 1 1"' : ''}/>`).join('')}
  ${g.F.map((l) => `<polygon points="${pts(l.p)}" fill="#111"/>`).join('')}${g.C.map((c) => `<circle cx="${x(c.x)}" cy="${y(c.y)}" r="${c.r * s}" fill="none" stroke="${LAYERS[c.layer][1]}" stroke-width=".25"/>`).join('')}
  ${g.T.map((t) => `<text x="${x(t.x)}" y="${y(t.y)}" font-size="${t.h * s * 1.35}" text-anchor="middle" fill="${LAYERS[t.layer][1]}">${t.s}</text>`).join('')}
  <g transform="translate(345,220)"><rect width="65" height="67" fill="#fff" stroke="#111" stroke-width=".4"/><text x="3" y="8" font-size="4.2" font-weight="700">HALA MAGAZYNOWA „PRZYKŁAD”</text><text x="3" y="15" font-size="3.4">Rzut parteru, skala poglądowa</text><text x="3" y="25" font-size="8" font-weight="700">A-101</text><text x="40" y="25" font-size="8" font-weight="700">rew. ${rev ? 'B' : 'A'}</text><text x="3" y="34" font-size="3">DANE FIKCYJNE, plik przykładowy</text>${rev ? '<text x="3" y="42" font-size="3">B: dodano dok D5, poszerzono biura o 2 m,</text><text x="3" y="46" font-size="3">dodano wyjście ewakuacyjne w osi 7</text>' : ''}</g></svg>`
}
writeFileSync(OUT + 'K-201_rzut-fundamentow_rew00.dxf', dxf(hall(0)))
writeFileSync(OUT + 'K-201_rzut-fundamentow_rew01.dxf', dxf(hall(1)))

// ---------- PDF ----------
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] })
const pg = await b.newPage()
for (const r of [0, 1]) { await pg.setContent(`<style>@page{size:420mm 297mm;margin:0}body{margin:0}svg{display:block}</style>${svg(hall(r), r)}`); await pg.pdf({ path: `${OUT}A-101_Rzut-parteru_rev${r ? 'B' : 'A'}.pdf`, width: '420mm', height: '297mm', pageRanges: '1' }) }
const css = '<style>@page{size:A4;margin:22mm}body{font:11pt/1.55 Arial;color:#222}h1{font-size:18pt}h2{font-size:13pt;margin-top:22pt}.b{break-before:page}small{color:#777}</style>'
await pg.setContent(`${css}<h1>Specyfikacja wykonania hali magazynowej</h1><small>Dokument przykładowy, dane fikcyjne. Nie jest wzorem do stosowania w rzeczywistej umowie.</small>
<h2>1. Przedmiot</h2><p>Hala magazynowa o wymiarach 72 x 48 m z częścią biurowo-socjalną, dokami przeładunkowymi oraz placem manewrowym.</p><h2>2. Konstrukcja</h2><p>Słupy prefabrykowane żelbetowe, dźwigary stalowe. Siatka słupów 12 x 24 m. Fundamenty: stopy prefabrykowane lub monolityczne.</p><h2>3. Dach</h2><p>Blacha trapezowa, izolacja z wełny mineralnej, membrana. Świetliki i klapy dymowe według projektu branżowego. Podkonstrukcja pod urządzenia dachowe po stronie generalnego wykonawcy.</p>
<h2 class="b">4. Posadzka</h2><p>Posadzka przemysłowa zbrojona włóknem stalowym, dylatacje nacinane według projektu wykonawcy posadzki. Naprawa dylatacji po 6 miesiącach użytkowania wchodzi w zakres generalnego wykonawcy.</p><h2>5. Doki</h2><p>Doki z rampą hydrauliczną, bramą segmentową i fartuchem. Odboje stalowe przy każdej bramie. Zasilanie i sterowanie doków w zakresie branży elektrycznej.</p><h2>6. Instalacje</h2><p>Instalacja tryskaczowa z pompownią i zbiornikiem. Oświetlenie LED. Przejścia instalacyjne przez ściany oddzielenia uszczelnia wykonawca przejścia, a dokumentację zbiera generalny wykonawca.</p>
<h2 class="b">7. Odbiory i dokumenty</h2><p>Wykonawca przekaże dokumentację powykonawczą w wersji papierowej i elektronicznej, instrukcje eksploatacji oraz karty materiałowe. Szkolenie użytkownika z obsługi doków i pompowni w zakresie dostawcy.</p>`)
await pg.pdf({ path: OUT + 'Specyfikacja-hali.pdf', format: 'A4', preferCSSPageSize: true })
await pg.setContent(`${css}<h1>Umowa z inwestorem (przykład)</h1><small>Dokument przykładowy, dane fikcyjne.</small><p>Ten plik pokazuje działanie uprawnień: widzi go tylko administrator i prezes. W prawdziwym projekcie wgrasz tu podpisaną umowę.</p>`)
await pg.pdf({ path: OUT + 'Umowa-z-inwestorem.pdf', format: 'A4', preferCSSPageSize: true })
await b.close()

// ---------- przykładowy wzór umowy ----------
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
const par = (s, o = '') => `<w:p><w:pPr>${o.includes('c') ? '<w:jc w:val="center"/>' : ''}<w:spacing w:after="140"/></w:pPr><w:r><w:rPr>${o.includes('b') ? '<w:b/>' : ''}<w:sz w:val="${o.includes('h') ? 30 : 22}"/></w:rPr><w:t xml:space="preserve">${esc(s)}</w:t></w:r></w:p>`
const body = [
  par('UMOWA NR {{numer_umowy}}', 'cbh'), par('PRZYKŁAD UKŁADU PÓL. To nie jest wzór prawny, zastąp go własnym wzorem firmowym.', 'cb'),
  par('zawarta dnia {{data_umowy}} pomiędzy:'), par('{{zamawiajacy_nazwa}}, {{zamawiajacy_adres}}, NIP {{zamawiajacy_nip}}, reprezentowaną przez {{zamawiajacy_reprezentant}},'), par('a'), par('{{wykonawca_nazwa}}, {{wykonawca_adres}}, NIP {{wykonawca_nip}}, reprezentowaną przez {{wykonawca_reprezentant}}.'),
  par('1. Przedmiot', 'b'), par('{{przedmiot}}, inwestycja: {{inwestycja_nazwa}}, {{inwestycja_adres}}.'), par('2. Terminy', 'b'), par('Rozpoczęcie: {{data_rozpoczecia}}, zakończenie: {{data_zakonczenia}}.'),
  par('3. Wynagrodzenie', 'b'), par('{{wartosc_netto}} netto (słownie: {{wartosc_netto_slownie}}), VAT {{stawka_vat}}, razem {{wartosc_brutto}} brutto (słownie: {{wartosc_brutto_slownie}}). Termin płatności: {{termin_platnosci_dni}} dni. Kaucja: {{kaucja_procent}}%.'),
  par('4. Osoba prowadząca ze strony wykonawcy', 'b'), par('{{kierownik_robot_wykonawcy}}'),
].join('')
const z = new PizZip()
z.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
z.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
z.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1200" w:right="1200" w:bottom="1200" w:left="1200" w:header="600" w:footer="600" w:gutter="0"/></w:sectPr></w:body></w:document>`)
writeFileSync(OUT + 'wzor-umowy.docx', z.generate({ type: 'nodebuffer', compression: 'DEFLATE' }))
