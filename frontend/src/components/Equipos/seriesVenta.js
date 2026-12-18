// Fase 1 del módulo Equipos: IMEI/serie en las pantallas de venta (POS,
// Factura, Nota de venta). Solo funciones, sin JSX.

// ¿La línea vende equipos identificados (producto con control de serie, o
// que ya trae IMEI elegidos)?
// `codigosSerie`: Set de códigos de producto con control de serie (ver
// useCodigosConSerie), para líneas que llegan de una proforma o copia.
export function lineaConSerie(item, codigosSerie = null) {
  if (item?.controlSerie || (Array.isArray(item?.series) && item.series.length > 0)) return true;
  const codigo = String(item?.codigoPrincipal || '').trim().toUpperCase();
  return Boolean(codigo && codigosSerie?.has(codigo));
}

// Campos extra del detalle que se envía al backend.
export function seriesParaEnviar(item) {
  return Array.isArray(item?.series) && item.series.length ? { series: item.series } : {};
}

// Antes de emitir: cada línea con control de serie debe tener un IMEI por
// unidad. Devuelve el mensaje de error o null.
export function errorSeriesCarrito(lineas, moduloActivo, codigosSerie = null) {
  if (!moduloActivo) return null;
  for (const item of lineas || []) {
    if (item?.esPaquete || !lineaConSerie(item, codigosSerie)) continue;
    const series = Array.isArray(item.series) ? item.series : [];
    const cantidad = Number(item.cantidad || 0);
    const nombre = item.descripcion || item.codigoPrincipal || 'producto';
    if (!series.length) return `Elija el IMEI/serie de "${nombre}" (botón IMEI de la línea).`;
    if (series.length !== cantidad) return `"${nombre}": la cantidad (${cantidad}) no coincide con los IMEI/series elegidos (${series.length}).`;
  }
  return null;
}

// Texto corto de una unidad para listas: IMEI 1 / IMEI 2 o la serie.
export function identificadoresUnidad(equipo) {
  const orden = { imei1: 1, imei2: 2, serie: 3 };
  const idents = [...(equipo?.idents || [])].sort((a, b) => (orden[a.tipo] || 9) - (orden[b.tipo] || 9));
  const imeis = idents.filter((i) => String(i.tipo).startsWith('imei')).map((i) => i.valor);
  if (imeis.length) return imeis.join(' / ');
  return idents.map((i) => i.valor).join(' / ') || equipo?.identificadorPrincipal || '';
}
