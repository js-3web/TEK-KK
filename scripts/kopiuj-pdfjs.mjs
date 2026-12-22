// Kopiuje dodatki biblioteki PDF (czcionki, tablice znaków) do folderu public,
// żeby aplikacja nie musiała pobierać ich z obcych serwerów.
import { cpSync, rmSync } from 'node:fs'
rmSync('public/pdfjs', { recursive: true, force: true })
for (const d of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) cpSync(`node_modules/pdfjs-dist/${d}`, `public/pdfjs/${d}`, { recursive: true })
