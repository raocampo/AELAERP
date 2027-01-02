// Precio de un producto del catálogo para un cliente con lista. El paquete
// conserva su precio propio.
export function precioConLista(lista, producto, esPaquete = false) {
  const base = Number((esPaquete ? producto.precioPaquete : producto.precioUnitario) || 0);
  if (!lista || esPaquete) return base;
  const fijo = lista.fijos?.[producto.codigoPrincipal];
  if (fijo !== undefined) return Number(fijo);
  return Math.round((base * (1 - Number(lista.descuentoPct || 0) / 100) + Number.EPSILON) * 10000) / 10000;
}

// Recalcula las líneas ya agregadas con los precios que resolvió el servidor.
export function aplicarPrecios(lineas, precios, comoTexto = false) {
  return lineas.map((l) => (!l.esPaquete && precios?.[l.codigoPrincipal] !== undefined
    ? { ...l, precioUnitario: comoTexto ? String(precios[l.codigoPrincipal]) : Number(precios[l.codigoPrincipal]) }
    : l));
}
