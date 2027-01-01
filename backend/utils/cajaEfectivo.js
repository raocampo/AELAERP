// Efectivo de cobros, pagos y anticipos en la Caja Diaria. Sin el módulo de
// caja, registrarMovimientoCaja no hace nada.
const { registrarMovimientoCaja } = require('./caja');

// Devuelve el efectivo al anular un documento, solo si ese documento había
// movido la caja: los anteriores a este registro no generan contrapartida.
async function devolverEfectivo(tx, { empresaId, usuarioId, origenId, categorias, tipoOriginal, descripcion }) {
  const original = await tx.caja_movimientos.findFirst({
    where: { empresaId, origenId, categoria: { in: categorias }, tipo: tipoOriginal },
    orderBy: { id: 'desc' },
  });
  if (!original) return null;
  return registrarMovimientoCaja({
    tx, empresaId, usuarioId,
    tipo: tipoOriginal === 'INGRESO' ? 'EGRESO' : 'INGRESO',
    monto: Number(original.monto),
    categoria: original.categoria,
    descripcion,
    referencia: original.referencia,
    origenId,
    metadata: { anulaMovimientoId: original.id },
  });
}

module.exports = { devolverEfectivo };
