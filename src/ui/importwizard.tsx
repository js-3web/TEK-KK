// Kreator importu: plik, dopasowanie kolumn, podgląd, zapis.
import { useState } from 'react'
import { guessColumns, readTable, toText, type Cell, type FieldDef } from '../lib/importers'
import { Drop, FormModal, toast } from './ui'

export function ImportWizard({ title, fields, hint, accept = '.xlsx,.csv', onFile, summary, onRows, onClose, children }: {
  title: string; fields: FieldDef[]; hint: string; accept?: string
  /** pozwala obsłużyć inny format (np. XML z MS Project); zwraca true, gdy plik przejęto */
  onFile?: (f: File) => Promise<boolean>
  summary?: (rows: Record<string, Cell>[]) => string
  /** zwraca true, gdy pokazuje następny krok i okna nie trzeba zamykać */
  onRows: (rows: Record<string, Cell>[]) => boolean | void; onClose: () => void; children?: React.ReactNode
}) {
  const [table, setTable] = useState<Cell[][] | null>(null)
  const [head, setHead] = useState(0)
  const [map, setMap] = useState<Record<string, number>>({})
  const load = async (f: File) => {
    try {
      if (onFile && (await onFile(f))) return
      const t = await readTable(f)
      if (!t.length) throw new Error('Plik jest pusty')
      const g = guessColumns(t, fields)
      setTable(t); setHead(g.header); setMap(g.map)
    } catch (e) { toast((e as Error).message, true) }
  }
  const cols = table ? Math.max(...table.map((r) => r.length)) : 0
  const missing = fields.filter((f) => f.required && map[f.key] === undefined)
  const need = fields.filter((f) => f.required && map[f.key] !== undefined)
  const rows = table ? table.slice(head + 1).map((r) => Object.fromEntries(fields.filter((f) => map[f.key] !== undefined).map((f) => [f.key, r[map[f.key]] ?? null]))).filter((r) => need.every((f) => toText(r[f.key]))) : []
  return (
    <FormModal title={title} w={920} onClose={onClose} disabled={!rows.length || missing.length > 0} save={rows.length ? `Wczytaj ${rows.length} pozycji` : 'Wczytaj'} onSave={() => { if (!onRows(rows)) onClose() }}>
      {!table ? <div className="stack"><Drop accept={accept} multiple={false} onFiles={(f) => void load(f[0])}><b>Przeciągnij plik albo dotknij, żeby wybrać</b><div className="small">{hint}</div></Drop>{children}</div> : (
        <div className="stack">
          <p>Sprawdź, czy dobrze rozpoznałem kolumny. Czego nie ma w pliku, zostaw puste.</p>
          <div className="fg c3 keep">
            <label className="f"><span>Wiersz z nagłówkami</span><select className="in" value={head} onChange={(e) => { const h = Number(e.target.value); setHead(h); setMap(guessColumns([table[h]], fields).map) }}>{table.slice(0, 15).map((r, i) => <option key={i} value={i}>{i + 1}: {r.map(toText).filter(Boolean).slice(0, 3).join(', ').slice(0, 50)}</option>)}</select></label>
            {fields.map((f) => <label className="f" key={f.key}><span>{f.label}{f.required ? ' *' : ''}</span><select className="in" value={map[f.key] ?? ''} onChange={(e) => setMap((m) => { const n = { ...m }; if (e.target.value === '') delete n[f.key]; else n[f.key] = Number(e.target.value); return n })}><option value="">(brak)</option>{Array.from({ length: cols }, (_, c) => <option key={c} value={c}>{toText(table[head]?.[c]) || `Kolumna ${c + 1}`}</option>)}</select></label>)}
          </div>
          {missing.length > 0 && <div className="note warn">Wskaż kolumnę: {missing.map((m) => m.label).join(', ')}</div>}
          {rows.length > 0 && <><div className="tw card"><table><thead><tr>{fields.filter((f) => map[f.key] !== undefined).map((f) => <th key={f.key}>{f.label}</th>)}</tr></thead><tbody>{rows.slice(0, 6).map((r, i) => <tr key={i}>{fields.filter((f) => map[f.key] !== undefined).map((f) => <td key={f.key} className="small">{toText(r[f.key]).slice(0, 60)}</td>)}</tr>)}</tbody></table></div>
            <p className="small muted">Podgląd pierwszych {Math.min(6, rows.length)} z {rows.length} pozycji. {summary?.(rows)}</p></>}
          {children}
        </div>
      )}
    </FormModal>
  )
}
