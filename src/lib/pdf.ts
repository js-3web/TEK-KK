// Wersja „legacy” biblioteki pdf.js działa też na starszych iPadach i telefonach.
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
const base = new URL('pdfjs/', document.baseURI).href

export async function openPdf(file: Blob) {
  return pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    cMapUrl: base + 'cmaps/', cMapPacked: true, standardFontDataUrl: base + 'standard_fonts/', wasmUrl: base + 'wasm/', iccUrl: base + 'iccs/',
  }).promise
}
export type PdfDoc = Awaited<ReturnType<typeof openPdf>>
