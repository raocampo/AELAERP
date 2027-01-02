// Anticipos de clientes aplicados como forma de pago de una nota de venta.
// La línea queda en notas_venta.pagos con su anticipoId: de ahí se devuelve el
// saldo al anular o editar. No mueve caja ni bancos (el dinero ya entró).
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

class ErrorAnticipoNota extends Error {
  constructor(mensaje, status = 409) { super(mensaje); this.status = status; this.esValidacion = true; }
}

const lineasAnticipo = (pagos) => (Array.isArray(pagos) ? pagos : []).filter((p) => p?.anticipoId);
const pagosConDinero = (pagos) => (Array.isArray(pagos) ? pagos : []).filter((p) => !p?.anticipoId);
const totalAnticipos = (pagos) => r2(lineasAnticipo(pagos).reduce((s, p) => s + Number(p.total || 0), 0));

/** Dentro de la transacción de la nota: valida y descuenta cada anticipo. */
async function usarAnticiposNota(tx, { empresaId, pagos, identificacion }) {
  const vistos = new Set();
  for (const linea of lineasAnticipo(pagos)) {
    const id = parseInt(linea.anticipoId, 10);
    const monto = r2(linea.total);
    if (!id || vistos.has(id)) throw new ErrorAnticipoNota('Revise los anticipos aplicados', 400);
    vistos.add(id);
    if (!(monto > 0)) throw new ErrorAnticipoNota('El valor del anticipo aplicado debe ser mayor a cero', 400);
    const anticipo = await tx.anticipos_cliente.findFirst({ where: { id, empresaId } });
    if (!anticipo || anticipo.anulado || anticipo.metodoPago === 'tradein') throw new ErrorAnticipoNota('El anticipo no está disponible');
    const cliente = anticipo.clienteId
      ? await tx.clientes.findFirst({ where: { id: anticipo.clienteId, empresaId }, select: { identificacion: true } })
      : null;
    if (!cliente || String(cliente.identificacion) !== String(identificacion || '').trim()) {
      throw new ErrorAnticipoNota(`El anticipo ${anticipo.numero} es de otro cliente`);
    }
    const hecho = await tx.anticipos_cliente.updateMany({
      where: { id, empresaId, anulado: false, saldoPendiente: { gte: monto } },
      data: { saldoPendiente: { decrement: monto } },
    });
    if (hecho.count !== 1) {
      throw new ErrorAnticipoNota(`El saldo del anticipo ${anticipo.numero} es $${r2(anticipo.saldoPendiente).toFixed(2)}; no alcanza para $${monto.toFixed(2)}`);
    }
  }
}

async function devolverAnticiposNota(tx, { empresaId, pagos }) {
  for (const linea of lineasAnticipo(pagos)) {
    await tx.anticipos_cliente.updateMany({
      where: { id: parseInt(linea.anticipoId, 10), empresaId, anulado: false },
      data: { saldoPendiente: { increment: r2(linea.total) } },
    });
  }
}

module.exports = { ErrorAnticipoNota, lineasAnticipo, pagosConDinero, totalAnticipos, usarAnticiposNota, devolverAnticiposNota };
