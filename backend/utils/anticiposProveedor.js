// Aplicar el saldo de un anticipo a proveedor como forma de pago de una compra.
class ErrorAnticipoProveedor extends Error {
  constructor(mensaje, status = 409) { super(mensaje); this.status = status; }
}

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const nombre = (texto) => String(texto || '').trim().replace(/\s+/g, ' ').toUpperCase();

/** Los anticipos antiguos no guardan el proveedor: se reconocen por el nombre exacto. */
function esDelProveedor(anticipo, compra) {
  if (anticipo.proveedorId) return anticipo.proveedorId === compra.proveedorId;
  return nombre(anticipo.nombreProveedor) === nombre(compra.razonSocialProveedor);
}

/** Dentro de la transacción del pago: valida y descuenta el saldo. */
async function usarAnticipoProveedor(tx, { empresaId, anticipoId, compra, monto }) {
  const anticipo = anticipoId
    ? await tx.anticipos_proveedor.findFirst({ where: { id: Number(anticipoId), empresaId } })
    : null;
  if (!anticipo) throw new ErrorAnticipoProveedor('Seleccione el anticipo a aplicar', 400);
  if (anticipo.anulado) throw new ErrorAnticipoProveedor(`El anticipo ${anticipo.numero} está anulado`);
  if (!esDelProveedor(anticipo, compra)) throw new ErrorAnticipoProveedor(`El anticipo ${anticipo.numero} es de otro proveedor`);
  // Condicional: dos pagos a la vez no pueden gastar el mismo saldo.
  const hecho = await tx.anticipos_proveedor.updateMany({
    where: { id: anticipo.id, empresaId, anulado: false, saldoPendiente: { gte: r2(monto) } },
    data: { saldoPendiente: { decrement: r2(monto) } },
  });
  if (hecho.count !== 1) {
    throw new ErrorAnticipoProveedor(`El saldo del anticipo ${anticipo.numero} es $${r2(anticipo.saldoPendiente).toFixed(2)}; no alcanza`);
  }
  return anticipo;
}

/** Al anular el pago: el saldo vuelve al anticipo. */
async function devolverAnticipoProveedor(tx, { empresaId, anticipoId, monto }) {
  if (!anticipoId) return;
  await tx.anticipos_proveedor.updateMany({
    where: { id: anticipoId, empresaId, anulado: false },
    data: { saldoPendiente: { increment: r2(monto) } },
  });
}

module.exports = { esDelProveedor, usarAnticipoProveedor, devolverAnticipoProveedor };
