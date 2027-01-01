// Lo que entró al inventario por una compra, según sus propios movimientos:
// así se revierte la cantidad real (unidades, no paquetes) y en su sucursal,
// sin depender de cómo hayan quedado las líneas del documento.
const redondear = (n) => Math.round(n * 1000) / 1000;

async function entradasDeCompra(tx, { empresaId, compraId }) {
  const movimientos = await tx.movimientos_inventario.findMany({
    where: {
      empresaId,
      tipo: 'ENTRADA',
      OR: [
        { metadata: { path: ['compraId'], equals: compraId } },
        { referencia: `BUZON-${compraId}` },
      ],
    },
    select: { productoId: true, sucursalId: true, cantidad: true },
  });

  const grupos = new Map();
  for (const m of movimientos) {
    const clave = `${m.productoId}:${m.sucursalId ?? ''}`;
    const grupo = grupos.get(clave) || { productoId: m.productoId, sucursalId: m.sucursalId, cantidad: 0 };
    grupo.cantidad = redondear(grupo.cantidad + Number(m.cantidad));
    grupos.set(clave, grupo);
  }
  return [...grupos.values()];
}

module.exports = { entradasDeCompra };
