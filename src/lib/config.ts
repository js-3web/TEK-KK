// Adres bazy i klucz PUBLICZNY. Ten klucz może być jawny: sam nie daje
// dostępu do danych, bo o każdym wierszu decydują reguły RLS na serwerze.
export const SUPABASE_URL: string = import.meta.env.VITE_SUPABASE_URL ?? 'https://jwdifhibywgizoiuwidt.supabase.co'
export const SUPABASE_KEY: string = import.meta.env.VITE_SUPABASE_KEY ?? 'sb_publishable_QeAAqEh7niW7whBGMTcusQ_sYi90iCw'
export const BUCKET = 'tek-kk'
export const APP_VERSION = '1.0.0'
