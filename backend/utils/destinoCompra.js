const DESTINOS = new Set(['INVENTARIO', 'GASTO', 'ACTIVO_FIJO']);
function sugerirDestino(producto) { return producto?.inventariable ? 'INVENTARIO' : 'GASTO'; }
function validarDestino(linea) {
  if (!DESTINOS.has(linea.destinoCompra)) throw new Error('Seleccione inventario, gasto o activo fijo para la línea.');
  if (linea.destinoConfirmado !== true) throw new Error('Confirme el destino sugerido antes de guardar la compra.');
  if (typeof linea.noDeducible !== 'boolean') throw new Error('Indique si la línea es no deducible.');
  return { destinoCompra: linea.destinoCompra, destinoConfirmado: true, noDeducible: linea.noDeducible };
}
module.exports = { sugerirDestino, validarDestino };
