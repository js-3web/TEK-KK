import type { DxfModel } from './dxf'
/** Czyta plik DXF w tle, w osobnym wątku. */
export function parseInWorker(buf: ArrayBuffer): Promise<DxfModel> {
  return new Promise((ok, bad) => {
    const w = new Worker(new URL('./dxf.worker.ts', import.meta.url), { type: 'module' })
    w.onmessage = (e: MessageEvent<{ ok?: DxfModel; error?: string }>) => { w.terminate(); if (e.data.ok) ok(e.data.ok); else bad(new Error(e.data.error)) }
    w.onerror = () => { w.terminate(); bad(new Error('Nie udało się odczytać pliku DXF')) }
    w.postMessage(buf, [buf])
  })
}
