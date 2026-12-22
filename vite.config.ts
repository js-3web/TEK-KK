import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// base './' = adresy względne: aplikacja działa niezależnie od nazwy repozytorium
export default defineConfig({
  base: './',
  plugins: [react()],
  worker: { format: 'es' },
  build: { target: ['es2022', 'safari16'], chunkSizeWarningLimit: 900 },
  test: { environment: 'node' },
})
