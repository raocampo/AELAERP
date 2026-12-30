import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import ErrorBoundary from './components/ErrorBoundary'
import { registrarServiceWorker } from './utils/syncQueue'
import api from './services/api'
import { esErrorDeVersion, recuperarVersion } from './utils/recuperacion'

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

// Muestra el aviso de mantenimiento aun antes de iniciar sesión
api.get('/estado').catch(() => {})

// Registrar Service Worker para capacidades offline (PWA)
registrarServiceWorker()
