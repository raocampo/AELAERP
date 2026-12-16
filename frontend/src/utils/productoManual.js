// Líneas manuales de venta (POS, Factura, Nota de Venta) que se guardan como
// producto del catálogo al emitir ("Añadir al catálogo"; el backend lo crea en
// utils/inventario.js). Si la línea no tiene código, se genera uno.

// Código legible a partir de la descripción: hasta 3 palabras (3 letras c/u)
// + sufijo corto para que no choque con otro. Máx. 14 caracteres.
export function codigoProductoManual(descripcion = '', semilla = Date.now()) {
  const base = String(descripcion)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toUpperCase().replace(/[^A-Z0-9 ]/g, ' ')
    .split(/\s+/).filter(Boolean).slice(0, 3)
    .map((p) => p.slice(0, 3)).join('') || 'PROD';
  return `${base.slice(0, 9)}-${Number(semilla).toString(36).toUpperCase().slice(-4)}`;
}

// Completa el código de las líneas marcadas para el catálogo que no lo tienen.
export function completarCodigosManuales(lineas = [], semilla = Date.now()) {
  return lineas.map((l, i) => (l?.crearEnCatalogo && !String(l.codigoPrincipal || '').trim()
    ? { ...l, codigoPrincipal: codigoProductoManual(l.descripcion, semilla + i) }
    : l));
}
