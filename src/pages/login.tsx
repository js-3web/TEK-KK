import { useEffect, useState } from 'react'
import { callAccounts, supabase } from '../lib/supabase'
import { F, Txt } from '../ui/ui'

const polish = (m: string) => (/invalid login/i.test(m) ? 'Zły e-mail lub hasło' : /banned/i.test(m) ? 'To konto jest zablokowane. Skontaktuj się z administratorem' : /rate limit|too many/i.test(m) ? 'Za dużo prób. Odczekaj chwilę' : /fetch|network|load failed/i.test(m) ? 'Brak połączenia z serwerem' : m)
const Frame = ({ children }: { children: React.ReactNode }) => <div className="login"><div className="card stack"><img src="./logo-bin.svg" alt="Bin Biuro Inżynierskie" style={{ alignSelf: 'flex-start', marginBottom: 6 }} />{children}</div></div>

function useSubmit(fn: () => Promise<void>) {
  const [busy, setBusy] = useState(false), [err, setErr] = useState('')
  return { busy, err, submit: async (e: React.FormEvent) => { e.preventDefault(); setBusy(true); setErr(''); try { await fn() } catch (x) { setErr(polish((x as Error).message)) } finally { setBusy(false) } } }
}
export function LoginPage() {
  const [ready, setReady] = useState(true), [setup, setSetup] = useState(false)
  useEffect(() => { callAccounts<{ ready: boolean }>({ action: 'stan' }).then((r) => setReady(r.ready), () => {}) }, [])
  return !ready || setup ? <FirstAdmin onBack={ready ? () => setSetup(false) : undefined} /> : <SignIn />
}
function SignIn() {
  const [email, setEmail] = useState(''), [password, setPassword] = useState(''), [help, setHelp] = useState(false)
  const f = useSubmit(async () => { sessionStorage.setItem('tekkk-logowanie', '1'); const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password }); if (error) { sessionStorage.removeItem('tekkk-logowanie'); throw error } })
  return <Frame><h1 style={{ fontSize: 21 }}>Zarządzanie kontraktem</h1><form className="stack" onSubmit={(e) => void f.submit(e)}>
    <F l="E-mail"><Txt type="email" name="email" autoComplete="username" required v={email} set={setEmail} /></F><F l="Hasło"><Txt type="password" name="password" autoComplete="current-password" required v={password} set={setPassword} /></F>
    {f.err && <div className="note crit" role="alert">{f.err}</div>}<button className="btn pri" disabled={f.busy}>{f.busy ? 'Loguję…' : 'Zaloguj'}</button></form>
    <button className="btn ghost sm" onClick={() => setHelp(!help)}>Nie pamiętam hasła</button>{help && <p className="small muted">Nowe hasło nada Ci administrator w module Administracja.</p>}</Frame>
}
const checkPw = (a: string, b: string) => { if (a.length < 10) throw new Error('Hasło musi mieć co najmniej 10 znaków'); if (a !== b) throw new Error('Hasła są różne') }
function FirstAdmin({ onBack }: { onBack?: () => void }) {
  const [v, setV] = useState({ code: '', full_name: '', email: '', a: '', b: '' }), set = (p: Partial<typeof v>) => setV((x) => ({ ...x, ...p }))
  const f = useSubmit(async () => {
    checkPw(v.a, v.b)
    await callAccounts({ action: 'pierwszy_admin', code: v.code.trim(), email: v.email.trim().toLowerCase(), password: v.a, full_name: v.full_name.trim() })
    sessionStorage.setItem('tekkk-logowanie', '1')
    const { error } = await supabase.auth.signInWithPassword({ email: v.email.trim(), password: v.a }); if (error) throw error
  })
  return <Frame><h1 style={{ fontSize: 21 }}>Konto administratora</h1><p className="muted">To pierwsze uruchomienie. Utwórz swoje konto, kod startowy działa tylko raz.</p><form className="stack" onSubmit={(e) => void f.submit(e)}>
    <F l="Kod startowy"><Txt required autoComplete="off" v={v.code} set={(code) => set({ code })} /></F><F l="Imię i nazwisko"><Txt required autoComplete="name" v={v.full_name} set={(full_name) => set({ full_name })} /></F><F l="E-mail"><Txt type="email" required autoComplete="username" v={v.email} set={(email) => set({ email })} /></F><F l="Hasło" hint="min. 10 znaków"><Txt type="password" required autoComplete="new-password" v={v.a} set={(a) => set({ a })} /></F><F l="Powtórz hasło"><Txt type="password" required autoComplete="new-password" v={v.b} set={(b) => set({ b })} /></F>
    {f.err && <div className="note crit" role="alert">{f.err}</div>}<button className="btn pri" disabled={f.busy}>{f.busy ? 'Tworzę konto…' : 'Utwórz konto'}</button>{onBack && <button type="button" className="btn ghost" onClick={onBack}>Wróć</button>}</form></Frame>
}
export function PasswordForm({ onDone, first }: { onDone: () => void; first?: boolean }) {
  const [a, setA] = useState(''), [b, setB] = useState('')
  const f = useSubmit(async () => { checkPw(a, b); const { error } = await supabase.auth.updateUser({ password: a }); if (error) throw new Error(/different from the old/i.test(error.message) ? 'Nowe hasło musi być inne niż dotychczasowe' : error.message); const r = await supabase.rpc('password_changed'); if (r.error) throw r.error; onDone() })
  return <form className="stack" onSubmit={(e) => void f.submit(e)}>{first && <p className="muted">Hasło startowe znał administrator. Ustaw własne, zanim zaczniesz.</p>}<F l="Nowe hasło" hint="min. 10 znaków"><Txt type="password" required autoComplete="new-password" v={a} set={setA} /></F><F l="Powtórz hasło"><Txt type="password" required autoComplete="new-password" v={b} set={setB} /></F>{f.err && <div className="note crit" role="alert">{f.err}</div>}<button className="btn pri" disabled={f.busy}>Ustaw hasło</button></form>
}
export const FirstPassword = ({ onDone }: { onDone: () => void }) => <Frame><h1 style={{ fontSize: 21 }}>Ustaw własne hasło</h1><PasswordForm first onDone={onDone} /><button className="btn ghost sm" onClick={() => void supabase.auth.signOut({ scope: 'local' })}>Wyloguj</button></Frame>
