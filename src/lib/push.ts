// POWIADOMIENIA NA TELEFONIE I KOMPUTERZE
// Przeglądarka dostaje u swojego producenta (Google, Apple, Mozilla, Microsoft)
// własną „skrzynkę” na powiadomienia. Jej adres zapisujemy w bazie. Gdy ktoś
// napisze wiadomość, serwer wysyła zaszyfrowaną treść na ten adres, a plik
// sw.js budzi się i pokazuje powiadomienie, nawet gdy aplikacja jest zamknięta.
import { deviceName } from './session'
import { supabase } from './supabase'

export type PushState = 'brak' | 'iphone' | 'blokada' | 'wylaczone' | 'wlaczone'
const FLAG = 'tekkk-powiadomienia'
const isApple = () => /iPhone|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

async function current(): Promise<PushSubscription | null> {
  const reg = await navigator.serviceWorker.getRegistration()
  return reg ? reg.pushManager.getSubscription() : null
}
export async function pushState(): Promise<PushState> {
  if (!supported()) return isApple() ? 'iphone' : 'brak' // na iPhonie działa dopiero po dodaniu do ekranu początkowego
  if (Notification.permission === 'denied') return 'blokada'
  return Notification.permission === 'granted' && localStorage.getItem(FLAG) && (await current()) ? 'wlaczone' : 'wylaczone'
}

const bytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
const same = (a: ArrayBuffer | null | undefined, b: Uint8Array) => { const x = a && new Uint8Array(a); return !!x && x.length === b.length && x.every((v, i) => v === b[i]) }

async function subscribe() {
  const { data, error } = await supabase.functions.invoke('powiadom', { body: { action: 'klucz' } })
  if (error || !data?.key) throw new Error('Serwer powiadomień nie odpowiada. Spróbuj ponownie')
  const key = bytes(data.key as string), reg = await Promise.race([navigator.serviceWorker.ready, new Promise<never>((_, no) => setTimeout(() => no(new Error('Odśwież stronę i spróbuj ponownie')), 8000))])
  let sub = await reg.pushManager.getSubscription()
  if (sub && !same(sub.options.applicationServerKey, key)) { await sub.unsubscribe(); sub = null }
  try { sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }) } catch { throw new Error('Przeglądarka nie włączyła powiadomień. Sprawdź jej ustawienia i połączenie') }
  const j = sub.toJSON()
  const r = await supabase.rpc('push_save', { p_endpoint: j.endpoint, p_p256dh: j.keys?.p256dh, p_auth: j.keys?.auth, p_device: deviceName() })
  if (r.error) throw new Error(r.error.message)
}
/** Włącza powiadomienia. Pytanie o zgodę musi paść od razu po dotknięciu przycisku, tego wymaga Safari. */
export async function pushOn() {
  const ok = await Notification.requestPermission()
  if (ok !== 'granted') throw new Error('Bez zgody w przeglądarce powiadomienia nie będą przychodzić')
  await subscribe()
  localStorage.setItem(FLAG, '1')
}
/** Wyłącza je na tym urządzeniu, także przy wylogowaniu, żeby następna osoba nie widziała cudzych wiadomości. */
export async function pushOff() {
  localStorage.removeItem(FLAG)
  if (!supported()) return
  const sub = await current().catch(() => null)
  if (!sub) return
  await supabase.from('push_subscriptions').delete().eq('endpoint', sub.endpoint)
  await sub.unsubscribe().catch(() => {})
}
/** Przy starcie: adres skrzynki czasem się zmienia, więc zapisujemy go od nowa. */
export async function pushSync() {
  if (supported() && localStorage.getItem(FLAG) && Notification.permission === 'granted') await subscribe().catch(() => {})
}
export async function pushTest(): Promise<string> {
  const { data, error } = await supabase.functions.invoke('powiadom', { body: { action: 'proba' } })
  if (error) throw new Error('Serwer powiadomień nie odpowiada. Spróbuj ponownie')
  if (!data.sent) throw new Error('Nie udało się wysłać powiadomienia. Wyłącz je i włącz ponownie')
  return `Wysłano (urządzenia: ${data.sent}). Powiadomienie powinno zaraz się pojawić`
}
/** Usuwa z ekranu powiadomienia z rozmowy, którą właśnie czytam. */
export async function clearNotifications(roomId: string) {
  const reg = await navigator.serviceWorker?.getRegistration().catch(() => undefined)
  for (const n of (await reg?.getNotifications?.({ tag: roomId }).catch(() => [])) ?? []) n.close()
}
