// „Worker” to osobny wątek: duży DXF czyta się w tle i nie zacina ekranu.
import { decodeDxf, parseDxf } from './dxf'
const post = self.postMessage as unknown as (m: unknown, t?: Transferable[]) => void
self.onmessage = (e: MessageEvent<ArrayBuffer>) => {
  try {
    const m = parseDxf(decodeDxf(e.data))
    post({ ok: m }, [m.geom.buffer, m.start.buffer, m.count.buffer, m.kind.buffer, m.color.buffer, m.layer.buffer, m.dash.buffer, m.bbox.buffer])
  } catch (err) { post({ error: (err as Error).message }) }
}
