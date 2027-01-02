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
const CLASES = new Set(['Error', 'TypeError', 'ReferenceError', 'SyntaxError', 'RangeError', 'URIError', 'EvalError', 'ChunkLoadError']);
const MODULOS = new Set(['login', 'dashboard', 'facturas', 'clientes', 'proveedores', 'productos', 'pos', 'inventario', 'compras', 'caja', 'contabilidad', 'configuracion', 'estado-orden', 'notas-venta', 'notas-credito', 'cxc', 'cxp']);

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
    mensaje: tipo === 'csp' && /^CSP [a-z-]{1,30}$/.test(mensaje) ? mensaje : (CLASES.has(error?.name) ? error.name : 'Error'),
    pila: sinConsulta(pila).split('\n').flatMap(linea => {
      const frame = linea.match(/\/assets\/([a-zA-Z_-][a-zA-Z0-9_-]{0,70}\.js):(\d{1,7}):(\d{1,7})\)?$/);
      return frame ? [`/${frame[1]}:${frame[2]}:${frame[3]}`] : [];
    }).slice(0, 8).join('\n'),
    ruta: MODULOS.has(pathname.split('/')[1]) ? `/${pathname.split('/')[1]}` : '/otro',
  };
}

export function reportarError(tipo, error) {
  try {
    const reporte = prepararReporte(tipo, error, window.location);
    if (!reporte || enviados.size >= MAX_POR_CARGA) return;
    const firma = `${reporte.tipo} ${reporte.mensaje} ${reporte.ruta} ${reporte.pila}`;
    if (enviados.has(firma)) return;
    enviados.add(firma);
    fetch(`${API_URL}/errores-cliente`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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
    reportarError('csp', `CSP ${e.effectiveDirective}`);
  });
}
