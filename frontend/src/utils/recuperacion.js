// Tras publicar una versión, una pestaña abierta puede pedir archivos que ya no
// existen. Aquí se reconoce ese fallo y se recarga con la versión nueva.
const ERROR_DE_VERSION = /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Loading chunk|ChunkLoadError|is not a valid JavaScript MIME type|Unable to preload CSS/i;
const CLAVE = '_aela_chunk_reload_at';
const ESPERA_MS = 60_000; // no recargar en bucle si el fallo persiste

export function esErrorDeVersion(error) {
  return error?.name === 'ChunkLoadError' || ERROR_DE_VERSION.test(error?.message || '');
}

// Borra solo los archivos del programa: se conservan la sesión, las ventas sin
// conexión y el registro de notificaciones del service worker.
export async function recargarLimpio() {
  try {
    const nombres = await caches.keys();
    await Promise.all(nombres.filter((n) => n.startsWith('aela-app')).map((n) => caches.delete(n)));
  } catch { /* sin Cache API */ }
  window.location.reload();
}

/** Recarga sola una vez. Devuelve false si no corresponde (sin conexión o ya se intentó). */
export function recuperarVersion() {
  if (navigator.onLine === false) return false;
  try {
    if (Date.now() - Number(sessionStorage.getItem(CLAVE) || 0) < ESPERA_MS) return false;
    sessionStorage.setItem(CLAVE, String(Date.now()));
  } catch {
    return false; // sin almacenamiento no hay forma de evitar el bucle
  }
  recargarLimpio();
  return true;
}
