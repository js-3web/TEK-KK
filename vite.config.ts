import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// base './' = adresy względne: aplikacja działa niezależnie od nazwy repozytorium
// lista plików programu dla trybu bez zasięgu (czyta ją public/sw.js)
const precache = { name: 'precache', generateBundle(_: unknown, bundle: Record<string, unknown>) { (this as unknown as { emitFile: (f: object) => void }).emitFile({ type: 'asset', fileName: 'precache.json', source: JSON.stringify(Object.keys(bundle).filter((f) => f.startsWith('assets/')).map((f) => './' + f)) }) } }

export default defineConfig({
  base: './',
  plugins: [react(), precache],
  worker: { format: 'es' },
  build: { target: ['es2022', 'safari16'], chunkSizeWarningLimit: 900 },
  test: { environment: 'node' },
})
