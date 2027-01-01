// Envía al servidor los errores del navegador (POST /api/errores-cliente) para
// enterarse sin que un cliente tenga que avisar. No manda datos de formularios,
// de la sesión ni consultas de las direcciones; el servidor además recorta y
// enmascara. Nunca debe provocar otro error.
import { esErrorDeVersion } from './recuperacion';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5600/api';
const MAX_POR_CARGA = 10;
const enviados = new Set();

// Ruido que no es de AELA: extensiones del navegador y avisos sin detalle.
const RUIDO = /(chrome|moz|safari-web)-extension:|^Script error\.?$|ResizeObserver loop/i;

const sinConsulta = (texto) => String(texto || '').replace(/[?#][^\s:)'"]*/g, '');

export function prepararReporte(tipo, error, { pathname = '' } = {}) {
  const mensaje = typeof error === 'string' ? error : `${error?.name || 'Error'}: ${error?.message || 'sin mensaje'}`;
  const pila = typeof error?.stack === 'string' ? error.stack : '';
  if (RUIDO.test(error?.message ?? mensaje) || RUIDO.test(pila)) return null;
  // Las respuestas HTTP con error ya quedan en el servidor; y una versión nueva
  // publicada no es un fallo.
  if (error?.isAxiosError || (tipo !== 'csp' && esErrorDeVersion(error))) return null;
  return {
    tipo,
    mensaje: sinConsulta(mensaje).slice(0, 300),
    pila: sinConsulta(pila).slice(0, 2000),
    ruta: pathname.slice(0, 200),
  };
}

export function reportarError(tipo, error) {
  try {
    const reporte = prepararReporte(tipo, error, window.location);
    if (!reporte || enviados.size >= MAX_POR_CARGA) return;
    const firma = `${reporte.tipo} ${reporte.mensaje}`;
    if (enviados.has(firma)) return;
    enviados.add(firma);
    const slug = window.localStorage.getItem('aela_tenant_slug');
    fetch(`${API_URL}/errores-cliente`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(slug ? { 'X-Tenant-Slug': slug } : {}) },
      body: JSON.stringify(reporte),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Sin red o sin almacenamiento: no hay nada que hacer.
  }
}

export function vigilarErrores() {
  window.addEventListener('error', (e) => {
    if (e.error || e.message) reportarError('error', e.error || e.message);
  });
  window.addEventListener('unhandledrejection', (e) => reportarError('promesa', e.reason || 'Promesa rechazada'));
  // La CSP está en modo "solo informe": así se ve qué habría bloqueado.
  document.addEventListener('securitypolicyviolation', (e) => {
    let origen = e.blockedURI || 'en línea';
    try { origen = new URL(origen).origin; } catch { /* 'inline', 'eval', 'data'… */ }
    reportarError('csp', `CSP ${e.effectiveDirective}: ${origen}`);
  });
}
