import { FileSpreadsheet, FileText, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { saveStatement, type Statement, type StFormat } from '../lib/statement'
import { toast } from './ui'

/** Zestawienie z tego, co widać na ekranie: Excel do liczenia, PDF do wysłania. */
export function ExportButtons({ make, disabled }: { make: () => Statement; disabled?: boolean }) {
  const [busy, setBusy] = useState<StFormat | ''>('')
  const run = async (f: StFormat) => { setBusy(f); try { await saveStatement(make(), f) } catch (e) { toast(`Nie udało się utworzyć pliku: ${(e as Error).message}`, true) } finally { setBusy('') } }
  const btn = (f: StFormat, l: string, I: typeof FileText) => <button className="btn" disabled={disabled || !!busy} title={`Pobierz zestawienie (${l}) z tego, co widać na liście`} onClick={() => void run(f)}>{busy === f ? <RefreshCw className="spin" /> : <I />}{l}</button>
  return <span className="row" role="group" aria-label="Pobierz zestawienie">{btn('xlsx', 'Excel', FileSpreadsheet)}{btn('pdf', 'PDF', FileText)}</span>
}
