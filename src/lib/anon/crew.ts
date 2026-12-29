// Rozdziela pracę między stanowiska (desk.ts). Komputer ma kilka rdzeni, a jeden wątek programu używa tylko jednego:
// zamiast czytać plik po pliku, dajemy kilku wątkom po kilka stron i składamy wyniki po kolei.
import { doJob, type Desk, type Job, type JobArgs, type JobResult } from './desk'
import type { Ocr } from './pdf-read'

/** Czyje to zadanie. rank: numer pliku w paczce, wcześniejsze pliki mają pierwszeństwo. key i data: plik do otwarcia. */
export interface Who { rank: number; key?: string; data?: ArrayBuffer; signal?: AbortSignal; once?: boolean }
export interface Crew { size: number; ask<M extends Job>(who: Who, m: M, ...a: JobArgs<M>): Promise<JobResult<M>>; rest(): void }
const stopped = () => new Error('Przerwano')

/** Bez dodatkowych wątków: wszystko na jednym stanowisku. Tak działają testy. */
export class Solo implements Crew {
  size: number; private desk: Desk
  constructor(desk: Desk, size = 1) { this.desk = desk; this.size = size }
  ask<M extends Job>(w: Who, m: M, ...a: JobArgs<M>) { return doJob(this.desk, m, w.key ?? '', w.data, m === 'scan' || m === 'again' ? [...a, w.signal] : a, w.once) as Promise<JobResult<M>> }
  rest() { this.desk.clear() }
}

interface Task { who: Who; m: Job; a: unknown[]; ok: (r: unknown) => void; bad: (e: Error) => void; tries: number; undo: () => void }
interface Hand { w: Worker; task: Task | null; keys: string[] }
/** Wiadomości między wątkami: zadanie, wynik oraz prośba stanowiska o przeczytanie obrazu (czytniki skanów są wspólne). */
export type ToHand = { boot: unknown } | { job: Job; key: string; data?: ArrayBuffer; a: unknown[]; once?: boolean } | { read: number; lines?: Awaited<ReturnType<Ocr>>; err?: string }
export type FromHand = { done: unknown } | { fail: string } | { read: number; args: [Uint8Array, number, number, 'strona' | 'rozrzucone'] }
const HUGE = 8e7 // plik ponad 80 MB otwieramy najwyżej w dwóch wątkach, bo każdy trzyma własną kopię

export class Team implements Crew {
  size: number
  private hands: Hand[] = []; private queue: Task[] = []; private make: () => Worker; private boot: unknown; private ocr?: Ocr
  constructor(size: number, make: () => Worker, boot: unknown, ocr?: Ocr) { this.size = size; this.make = make; this.boot = boot; this.ocr = ocr }
  ask<M extends Job>(who: Who, m: M, ...a: JobArgs<M>): Promise<JobResult<M>> {
    return new Promise((ok, bad) => {
      if (who.signal?.aborted && (m === 'scan' || m === 'again')) return bad(stopped())
      const drop = () => { const i = this.queue.indexOf(t); if (i >= 0 && (m === 'scan' || m === 'again')) { this.queue.splice(i, 1); bad(stopped()) } }
      const t: Task = { who, m, a, ok: ok as (r: unknown) => void, bad, tries: 0, undo: () => who.signal?.removeEventListener('abort', drop) }
      who.signal?.addEventListener('abort', drop)
      this.queue.push(t); this.pump()
    })
  }
  /** Praca skończona: zamykamy wątki, żeby oddać pamięć. */
  rest() { for (const h of this.hands) if (!h.task) h.w.terminate(); this.hands = this.hands.filter((h) => h.task) }

  private pump(): void {
    for (const [n, h] of [...this.hands, null].entries()) {
      if (!this.queue.length) return
      if (h ? h.task : this.hands.length >= this.size) continue
      const can = (t: Task) => !((t.who.data?.byteLength ?? 0) > HUGE && n > 1 && t.who.key), first = Math.min(...this.queue.filter(can).map((t) => t.who.rank)), mine = this.queue.filter((t) => can(t) && t.who.rank === first)
      const t = mine.find((x) => h?.keys.includes(x.who.key ?? '')) ?? mine[0]
      if (!t) continue
      this.queue.splice(this.queue.indexOf(t), 1)
      this.give(h ?? this.hire(), t)
      if (!h) return this.pump()
    }
  }
  private hire(): Hand {
    const h: Hand = { w: this.make(), task: null, keys: [] }
    h.w.onmessage = (e: MessageEvent<FromHand>) => {
      const x = e.data
      if ('read' in x) {
        const back = (m: ToHand) => h.w.postMessage(m)
        this.ocr!(...x.args, h.task?.who.signal).then((lines) => back({ read: x.read, lines }), (er: Error) => back({ read: x.read, err: er.message }))
      } else if ('done' in x) this.end(h, (t) => t.ok(x.done))
      else if (/abort|memory|unreachable|out of bounds|Za mało pamięci/i.test(x.fail)) this.lost(h, x.fail)
      else this.end(h, (t) => t.bad(new Error(x.fail)))
    }
    h.w.onerror = (e) => { e.preventDefault(); this.lost(h, 'Zabrakło pamięci albo wątek przerwał pracę') }
    h.w.postMessage({ boot: this.boot } satisfies ToHand)
    this.hands.push(h)
    return h
  }
  private give(h: Hand, t: Task) {
    const { key = '', data, once } = t.who, have = h.keys.includes(key)
    h.task = t
    h.w.postMessage({ job: t.m, key, data: have || !key ? undefined : data, a: t.a, once } satisfies ToHand)
    if (key && !once) h.keys = [...h.keys.filter((k) => k !== key), key].slice(-2) // tak samo liczy stanowisko
  }
  private end(h: Hand, say: (t: Task) => void) { const t = h.task; h.task = null; if (t) { t.undo(); say(t) } this.pump() }
  /** Wątek padł (zwykle z braku pamięci). Zastępuje go nowy, a zadanie dostaje drugą szansę. */
  private lost(h: Hand, why: string) {
    const t = h.task
    h.w.terminate(); this.hands = this.hands.filter((x) => x !== h); h.task = null
    if (t && !t.tries && t.m !== 'scan' && t.m !== 'again') { t.tries++; this.queue.unshift(t) } else if (t) { t.undo(); t.bad(new Error(why)) }
    this.pump()
  }
}
