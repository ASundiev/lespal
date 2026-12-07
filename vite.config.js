import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'
import { readFileSync } from 'node:fs'

export default defineConfig(({ mode }) => {
  const pilot = mode === 'pilot';
  return {
    plugins: [
      react(),
      pilot && {
        name: 'lespal-pilot-entry',
        transformIndexHtml: {
          order: 'pre',
          handler: () => readFileSync(new URL('./src/pilot/index.html', import.meta.url), 'utf8'),
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, 'src'),
        '@lespal/auth': path.resolve(__dirname, pilot ? 'src/context/PilotAuthContext.jsx' : 'src/context/AuthContext.jsx'),
        '@lespal/library': path.resolve(__dirname, pilot ? 'src/lib/pilotApi.js' : 'src/lib/supabaseApi.js'),
      },
    },
    base: './',
    build: pilot ? { outDir: 'dist/pilot', manifest: 'assets/pilot-workspace-manifest.json' } : {},
  };
})
