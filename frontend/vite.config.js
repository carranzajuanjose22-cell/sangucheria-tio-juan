import { defineConfig } from 'vite'
import path from 'path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  plugins: [
    { name: 'public-menu-entry', configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        if (/^\/carta(?:\/[-a-z0-9]+)?\/?(?:\?.*)?$/.test(req.url || '')) req.url = '/menu.html';
        next();
      });
    } },
    react(),
    tailwindcss(),
  ],
  build: { rollupOptions: { input: { app: path.resolve(__dirname, 'index.html'), menu: path.resolve(__dirname, 'menu.html') } } },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    proxy: {
      '/menu-data': { target: 'http://localhost:3000', changeOrigin: true },
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
  assetsInclude: ['**/*.svg', '**/*.csv'],
})
