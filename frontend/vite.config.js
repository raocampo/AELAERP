import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'node:fs'
import path from 'node:path'
import { paginaEstadoOrden } from './vistaPreviaEnlaces.js'

// WhatsApp y las redes leen las etiquetas og: del HTML sin ejecutar React,
// así que la consulta de la orden de servicio (/estado-orden/...) necesita su
// propio HTML: mismo bundle, distinto título e imagen. vercel.json lo sirve
// para esas rutas.
function vistaPreviaEstadoOrden() {
  return {
    name: 'aela-vista-previa-estado-orden',
    apply: 'build',
    writeBundle(opciones) {
      const dir = opciones.dir || 'dist';
      const index = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
      fs.writeFileSync(path.join(dir, 'estado-orden.html'), paginaEstadoOrden(index));
    },
  };
}

export default defineConfig({
  plugins: [react(), vistaPreviaEstadoOrden()],
  // Las pruebas comparan la web con utilidades .ts de la app (mobile/). Sin esto,
  // Vite lee mobile/tsconfig.json, que hereda de Expo y no está instalado en CI.
  esbuild: { tsconfigRaw: '{}' },
  server: {
    port: 5174,
    proxy: {
      '/api': {
        target: 'http://localhost:5600',
        changeOrigin: true,
      },
    },
  },
  test: {
    environment: 'node',
    globals: true,
    include: ['src/**/*.test.js'],
  },
})
