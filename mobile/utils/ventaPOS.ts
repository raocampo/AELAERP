/**
 * Aviso «venta cerrada» (2026-12-22). Al emitir con éxito, el cobro
 * (pos/checkout) avisa y el POS (pos/index) vacía el carrito y vuelve a
 * Consumidor final. Antes el carrito quedaba lleno: al tocar «POS» después de
 * cobrar aparecía la misma venta y se podía facturar dos veces.
 */
const oyentes = new Set<() => void>();

export function alCerrarVenta(fn: () => void): () => void {
  oyentes.add(fn);
  return () => { oyentes.delete(fn); };
}

export function avisarVentaCerrada() {
  oyentes.forEach((fn) => fn());
}
