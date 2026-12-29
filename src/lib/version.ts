// Numer wersji nadaje sam GitHub przy każdej publikacji (kolejny numer uruchomienia, patrz vite.config.ts).
// Obok aplikacji leży mały plik wersja.json. Otwarta karta co kilka minut czyta go z serwera i porównuje ze swoim numerem.
import { useEffect, useState } from 'react'

export interface Version { nr: string; czas: string }
declare const __WERSJA__: Version
export const VERSION = __WERSJA__
/** Praca, którą odświeżenie strony by skasowało. Ustawia ją np. anonimizator. */
export const unsaved = { text: '' }
export const versionText = (v: Version) => `Wersja ${v.nr}, ${new Date(v.czas).toLocaleString('pl-PL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}`

/** Nowsza wersja na serwerze albo null. Sprawdza co 3 minuty i po powrocie do karty. Sama niczego nie odświeża. */
export function useNewer(): Version | null {
  const [v, setV] = useState<Version | null>(null)
  useEffect(() => {
    if (!import.meta.env.PROD) return
    const look = async () => {
      if (document.hidden || !navigator.onLine) return
      try {
        const r = await fetch('./wersja.json', { cache: 'no-store' }), x = (await r.json()) as Version
        if (r.ok && x.nr && Date.parse(x.czas) > Date.parse(VERSION.czas)) setV((o) => (o?.nr === x.nr ? o : x))
      } catch { /* brak sieci */ }
    }
    void look()
    const t = setInterval(() => void look(), 180_000), back = () => void look()
    document.addEventListener('visibilitychange', back)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', back) }
  }, [])
  return v
}
