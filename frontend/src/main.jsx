import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './styles/tablasMoviles.css'
import App from './App.jsx'
import ErrorBoundary from './components/ErrorBoundary'
import { registrarServiceWorker } from './utils/syncQueue'
import api from './services/api'
import { mostrarAviso } from './utils/mantenimiento'
import { esErrorDeVersion, recuperarVersion } from './utils/recuperacion'
import { vigilarErrores } from './utils/reporteErrores'

// Registro central de errores del navegador: antes de dibujar la aplicación.
vigilarErrores()

// Auto-recuperación si falla la carga de un módulo fuera de las pantallas
// (tras publicar una versión nueva).
window.addEventListener('unhandledrejection', (event) => {
  if (esErrorDeVersion(event.reason)) recuperarVersion();
});

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)

// Muestra el mantenimiento o un aviso aun antes de iniciar sesión, y también
// a quien ya tiene el sistema abierto (se vuelve a consultar cada 5 minutos).
const consultarEstado = () => api.get('/estado')
  .then(({ data }) => mostrarAviso(data?.aviso))
  .catch(() => {})
consultarEstado()
setInterval(consultarEstado, 5 * 60 * 1000)

// Registrar Service Worker para capacidades offline (PWA)
registrarServiceWorker()
