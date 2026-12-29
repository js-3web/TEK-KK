import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// base './' = adresy względne: aplikacja działa niezależnie od nazwy repozytorium
// lista plików programu dla trybu bez zasięgu (czyta ją public/sw.js)
const precache = { name: 'precache', generateBundle(_: unknown, bundle: Record<string, unknown>) { (this as unknown as { emitFile: (f: object) => void }).emitFile({ type: 'asset', fileName: 'precache.json', source: JSON.stringify(Object.keys(bundle).filter((f) => f.startsWith('assets/')).map((f) => './' + f)) }) } }

// numer wersji: kolejny numer publikacji na GitHubie, a na komputerze programisty „robocza”
const wersja = { nr: process.env.GITHUB_RUN_NUMBER ?? 'robocza', czas: new Date().toISOString() }
const version = { name: 'wersja', generateBundle() { (this as unknown as { emitFile: (f: object) => void }).emitFile({ type: 'asset', fileName: 'wersja.json', source: JSON.stringify(wersja) }) } }

export default defineConfig({
  define: { __WERSJA__: JSON.stringify(wersja) },
  base: './',
  plugins: [react(), precache, version],
  worker: { format: 'es' },
  build: { target: ['es2022', 'safari16'], chunkSizeWarningLimit: 900 },
  test: { environment: 'node' },
})
