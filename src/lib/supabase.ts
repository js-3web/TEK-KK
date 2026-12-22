import { createClient } from '@supabase/supabase-js'
import { SUPABASE_KEY, SUPABASE_URL } from './config'

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: 'tekkk-sesja' },
})

/** Wywołuje funkcję serwerową „konta” i zwraca czytelny komunikat błędu. */
export async function callAccounts<T = Record<string, unknown>>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('konta', { body })
  if (error) {
    let msg = 'Brak połączenia z serwerem. Spróbuj ponownie'
    const res = (error as { context?: Response }).context
    if (res && typeof res.json === 'function') {
      try { msg = (await res.json()).error ?? msg } catch { /* odpowiedź bez treści */ }
    }
    throw new Error(msg)
  }
  return data as T
}
