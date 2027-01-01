// ============================================================
//  Utilidades puras del modo sin conexión (2026-12-21).
//  Sin IndexedDB ni red: se prueban en offlineUtils.test.js.
// ============================================================

/** Texto en minúsculas y sin tildes, para buscar "Jose" y encontrar "José". */
export function normalizarTexto(texto) {
  return String(texto ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Busca en un catálogo guardado (proveedores, productos) igual que el
 * servidor: todas las palabras deben aparecer en alguno de los campos.
 * Los códigos exactos van primero.
 */
export function filtrarCatalogo(lista, q, campos, max = 20) {
  const palabras = normalizarTexto(q).split(/\s+/).filter(Boolean);
  if (!Array.isArray(lista) || palabras.length === 0) return [];
  const qExacto = normalizarTexto(q);
  const resultado = [];
  for (const item of lista) {
    const valores = campos.map((c) => normalizarTexto(item?.[c]));
    if (!palabras.every((p) => valores.some((v) => v.includes(p)))) continue;
    resultado.push({ item, exacto: valores.some((v) => v === qExacto) });
  }
  resultado.sort((a, b) => Number(b.exacto) - Number(a.exacto));
  return resultado.slice(0, max).map((r) => r.item);
}

/**
 * ¿El error de axios es por falta de conexión (y no una respuesta del
 * servidor)? El service worker responde 503 "Offline" cuando no hay red.
 */
export function esErrorDeRed(error, online = typeof navigator !== 'undefined' ? navigator.onLine : true) {
  if (!online) return true;
  if (!error) return false;
  if (!error.response) return error.code !== 'ERR_CANCELED';
  return error.response.status === 503 && typeof error.response.data === 'string' && /offline/i.test(error.response.data);
}

/**
 * Al sincronizar: ¿el error del servidor es definitivo (no sirve reintentar)?
 * 4xx sí (datos inválidos, caja cerrada…), salvo 401 (sesión vencida: se
 * reintenta al volver a iniciar sesión), 408 y 429. 5xx no: se reintenta.
 */
export function errorDefinitivo(status) {
  return status >= 400 && status < 500 && ![401, 402, 408, 429].includes(status);
}

/** Mensaje legible de una respuesta de error del servidor. */
export function mensajeDeRespuesta(data, status) {
  if (data && typeof data === 'object') {
    const m = data.mensaje || data.error || data.message;
    if (m) return String(m).slice(0, 300);
  }
  return `El servidor respondió ${status}`;
}

/**
 * Cabeceras para reenviar una operación encolada: la sesión ACTUAL (el token
 * guardado al encolar puede haber vencido mientras no había internet), pero
 * la empresa (X-Tenant-Slug) y la caja (X-Caja-Id) de cuando se registró.
 */
export function cabecerasParaReenvio(original = {}, actuales = {}) {
  return {
    ...original,
    ...(actuales.Authorization ? { Authorization: actuales.Authorization } : {}),
  };
}

/** Clave de caché por empresa, para no mezclar catálogos al cambiar de empresa. */
export function claveCacheEmpresa(nombre, storage = globalThis.localStorage) {
  let empresaId = '';
  try { empresaId = JSON.parse(storage?.getItem('aela_empresa') || 'null')?.id ?? ''; } catch { /* sin empresa */ }
  const slug = storage?.getItem('aela_tenant_slug') || '';
  return `${slug}:${empresaId}:${nombre}`;
}
