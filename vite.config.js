import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'

export default defineConfig(({ mode }) => {
  const pilot = mode === 'pilot';
  return {
    plugins: [
      react(),
      {
        name: 'lespal-local-fonts',
        transformIndexHtml(html) {
          if (pilot) return html.replace(/^\s*<link [^\n]*fonts\.googleapis\.com[^\n]*>\n|^\s*<link [^\n]*fonts\.gstatic\.com[^\n]*>\n/gm, '\n');
          return html;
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
    build: pilot ? { outDir: 'dist/pilot' } : {},
  };
})
