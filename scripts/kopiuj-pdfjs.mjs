// Kopiuje dodatki bibliotek (czcionki, tablice znaków, silniki PDF i OCR) do folderu public,
// żeby aplikacja nie musiała pobierać ich z obcych serwerów.
import { cpSync, readFileSync, readdirSync, rmSync } from 'node:fs'
rmSync('public/pdfjs', { recursive: true, force: true })
for (const d of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) cpSync(`node_modules/pdfjs-dist/${d}`, `public/pdfjs/${d}`, { recursive: true })

// Anonimizator: numer wersji jest w nazwie, bo przeglądarka trzyma te pliki w pamięci na stałe (public/sw.js).
const ver = (p) => JSON.parse(readFileSync(`node_modules/${p}/package.json`, 'utf8')).version
const dir = 'public/anonimizator/'
for (const f of readdirSync(dir)) if (f !== 'model') rmSync(dir + f, { recursive: true, force: true })
cpSync('node_modules/@embedpdf/pdfium/dist/pdfium.wasm', `${dir}pdfium-${ver('@embedpdf/pdfium')}.wasm`)
const ocr = `${dir}ocr-${ver('tesseract.js')}/`
cpSync('node_modules/tesseract.js/dist/worker.min.js', ocr + 'worker.min.js')
for (const v of ['', '-simd', '-relaxedsimd']) cpSync(`node_modules/tesseract.js-core/tesseract-core${v}-lstm.wasm.js`, `${ocr}tesseract-core${v}-lstm.wasm.js`)
cpSync('node_modules/@tesseract.js-data/pol/4.0.0_best_int/pol.traineddata.gz', ocr + 'pol.traineddata.gz')
// licencje dołączamy do kopiowanych programów, bo tego wymagają ich autorzy
for (const [from, to] of [['@embedpdf/pdfium/LICENSE', 'embedpdf'], ['@embedpdf/pdfium/LICENSE.pdfium', 'pdfium'], ['tesseract.js/LICENSE.md', 'tesseract.js'], ['tesseract.js-core/LICENSE', 'tesseract-core']]) cpSync(`node_modules/${from}`, `${dir}licencje/${to}.txt`)
