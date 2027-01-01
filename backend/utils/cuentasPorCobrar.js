// ====================================
// Qué facturas quedan realmente por cobrar. Una venta pagada al emitirse
// (efectivo, tarjeta, transferencia con cuenta...) ya movió caja o bancos y no genera un
// cobro aparte, así que no es deuda del cliente.
//
// Siguen por cobrar: las de crédito o con plazo, las de forma 20 o transferencia
// sin cuenta bancaria, las que no nacieron en AELA
// (API externa, importadas, buzón), las del agente vendedor (cobra en ruta),
// las que no guardan forma de pago y las que ya tienen abonos registrados.
// ====================================
const { categoriaFormaPago } = require('./formasPago');

const CAMPOS_COBRO = { pagos: true, origenRegistro: true, vendedorId: true };

function cobradaAlEmitir({ pagos, origenRegistro, vendedorId } = {}) {
  if (origenRegistro && origenRegistro !== 'MANUAL') return false;
  if (vendedorId) return false;
  if (!Array.isArray(pagos) || pagos.length === 0) return false;
  return pagos.every(pagoRecibido);
}

// La forma 20 ("otros con sistema financiero") y la transferencia solo prueban
// el pago si dicen en qué cuenta entró el dinero: sin ella suelen ser ventas
// que se cobran después, y es preferible mostrarlas a perder una deuda.
function pagoRecibido(pago) {
  const categoria = categoriaFormaPago(pago);
  if (categoria === 'CREDITO' || Number(pago.plazo) > 0) return false;
  if (categoria === 'OTRO_FINANCIERO' || categoria === 'TRANSFERENCIA') return Boolean(pago.bancoId);
  return true;
}

// La compensación (anticipo o trade-in) crea su cobro sola: no cuenta como abono.
async function idsConAbonos(db, empresaId, facturaIds) {
  if (facturaIds.length === 0) return new Set();
  const filas = await db.cobros_cliente.findMany({
    where: { empresaId, facturaId: { in: facturaIds }, anulado: false, metodoPago: { not: 'compensacion' } },
    select: { facturaId: true },
  });
  return new Set(filas.map((f) => f.facturaId));
}

/** Recibe facturas leídas con CAMPOS_COBRO y deja las que se cobran por CxC. */
async function soloPorCobrar(db, empresaId, facturas) {
  const conAbonos = await idsConAbonos(db, empresaId, facturas.filter(cobradaAlEmitir).map((f) => f.id));
  return facturas.filter((f) => !cobradaAlEmitir(f) || conAbonos.has(f.id));
}

/** Mensaje para rechazar un cobro sobre una venta ya pagada, o null. */
async function motivoSinCobro(db, factura) {
  const [queda] = await soloPorCobrar(db, factura.empresaId, [factura]);
  return queda ? null : `La factura ${factura.numeroFactura} se pagó al emitirse: no tiene saldo por cobrar.`;
}

module.exports = { CAMPOS_COBRO, cobradaAlEmitir, soloPorCobrar, motivoSinCobro };
