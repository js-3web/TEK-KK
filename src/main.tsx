import '@fontsource-variable/figtree'
import './styles.css'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { Component, type ReactNode } from 'react'

/** Gdy ekran się wysypie, pokazujemy komunikat zamiast białej strony. */
class Guard extends Component<{ children: ReactNode }, { err: Error | null }> {
  state = { err: null as Error | null }
  static getDerivedStateFromError(err: Error) { return { err } }
  render() {
    if (!this.state.err) return this.props.children
    // po aktualizacji aplikacji stare pliki znikają z serwera, wystarczy odświeżyć
    if (/dynamically imported module|Importing a module|module script/i.test(this.state.err.message) && navigator.onLine && !sessionStorage.getItem('tekkk-odswiezono')) { sessionStorage.setItem('tekkk-odswiezono', '1'); location.reload(); return null }
    return <div className="login"><div className="card stack"><h1 style={{ fontSize: 20 }}>Coś poszło nie tak</h1><p>Twoje dane są bezpieczne. Odśwież stronę.</p><p className="small muted">{this.state.err.message}</p><button className="btn pri" onClick={() => { location.hash = '/'; location.reload() }}>Odśwież</button></div></div>
  }
}
createRoot(document.getElementById('root')!).render(<Guard><App /></Guard>)
if ('serviceWorker' in navigator && import.meta.env.PROD) window.addEventListener('load', () => { sessionStorage.removeItem('tekkk-odswiezono'); 
  void navigator.serviceWorker.register('./sw.js').then(() => navigator.serviceWorker.ready).then(async (r) => r.active?.postMessage(await (await fetch('./precache.json')).json())).catch(() => {})
})
