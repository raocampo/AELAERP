// ====================================
// Stock por sucursal (Sucursales fase 3, 2026-12-21)
// ====================================
// productos_servicios.stockActual sigue siendo el TOTAL de la empresa.
// La tabla stock_sucursal guarda lo que tiene cada sucursal que NO es la
// principal (la Matriz); la principal tiene el resto:
//
//     stock de la Matriz = total − suma de las demás sucursales
//
// Así el stock que ya existía queda en la Matriz sin migrar datos, los
// movimientos sin sucursal (app móvil, tareas internas, módulo apagado) van
// a la Matriz, y el total nunca se descuadra. La Matriz no se puede cambiar
// ni desactivar (routes/sucursales.js), por eso el «resto» es estable.
//
// La sucursal de cada movimiento sale de la caja física del request
// (cabecera X-Caja-Id → caja → punto de emisión → sucursal), igual que la
// caja diaria de la fase 2, sin que cada ruta tenga que pasarla.
const { cajaFisicaDelRequest } = require('./contextoCaja');

const redondear = (v) => Number(Number(v || 0).toFixed(3));

/**
 * La sucursal principal (Matriz). Empresas anteriores al módulo pueden no
 * tener ninguna marcada: entonces se marca la del establecimiento de la
 * configuración SRI (normalmente 001) o, si no existe, se crea — igual que
 * hace routes/puntosEmision.js. Así la principal nunca es una sucursal nueva.
 * null solo si la empresa no tiene ninguna sucursal y crearSiFalta es false.
 */
async function sucursalPrincipal(tx, empresaId, { crearSiFalta = true } = {}) {
  const select = { id: true, nombre: true };
  const matriz = await tx.sucursales.findFirst({ where: { empresaId, esMatriz: true }, orderBy: { id: 'asc' }, select });
  if (matriz) return matriz;
  const total = await tx.sucursales.count({ where: { empresaId } });
  if (total === 0 && !crearSiFalta) return null;
  const sri = await tx.configuracion_sri.findFirst({ where: { empresaId }, select: { establecimiento: true } });
  const establecimiento = /^\d{3}$/.test(String(sri?.establecimiento || '')) ? sri.establecimiento : '001';
  const propia = await tx.sucursales.findFirst({ where: { empresaId, establecimiento }, select });
  if (propia) return tx.sucursales.update({ where: { id: propia.id }, data: { esMatriz: true }, select });
  try {
    return await tx.sucursales.create({ data: { empresaId, establecimiento, nombre: 'Matriz', esMatriz: true, activo: true }, select });
  } catch (err) {
    // Dos peticiones a la vez: la otra ya la creó.
    if (err.code !== 'P2002') throw err;
    return tx.sucursales.findFirst({ where: { empresaId, establecimiento }, select });
  }
}

/** Sucursal de la caja física del request (X-Caja-Id), o null. */
async function sucursalDeLaCaja(tx, empresaId) {
  const cajaId = cajaFisicaDelRequest();
  if (!cajaId) return null;
  const caja = await tx.cajas.findFirst({
    where: { id: cajaId, empresaId, activo: true },
    select: { puntoEmision: { select: { sucursalId: true } } },
  });
  return caja?.puntoEmision?.sucursalId ?? null;
}

/**
 * Anulaciones y devoluciones vuelven a la sucursal del movimiento original
 * (misma referencia y producto), no a la caja de quien anula.
 */
async function sucursalDelOriginal(tx, { empresaId, productoId, tipo, referencia }) {
  if (!referencia || !/^(ANULACION|DEVOLUCION)_/.test(String(tipo))) return null;
  const original = await tx.movimientos_inventario.findFirst({
    where: {
      empresaId,
      productoId,
      referencia,
      sucursalId: { not: null },
      NOT: [{ tipo: { startsWith: 'ANULACION_' } }, { tipo: { startsWith: 'DEVOLUCION_' } }],
    },
    orderBy: { id: 'desc' },
    select: { sucursalId: true },
  });
  return original?.sucursalId ?? null;
}

/**
 * Decide en qué sucursal ocurre el movimiento y comprueba su stock. No
 * escribe nada: devuelve `aplicar()` para llamarlo después de actualizar el
 * total (así, si falta stock, no queda nada a medias aunque no haya
 * transacción).
 *
 * @param sucursalId  undefined = automática (original / caja del request);
 *                    número = esa sucursal (transferencias, ajustes).
 * @returns null si el módulo está apagado o la empresa no tiene sucursales.
 */
async function prepararMovimientoSucursal({
  tx, empresaId, config, producto, tipo, referencia, delta, stockNuevoTotal, sucursalId,
}) {
  if (!config?.sucursalesHabilitado) return null;
  const principal = await sucursalPrincipal(tx, empresaId, { crearSiFalta: false });
  if (!principal) return null;

  let destino = null;
  if (sucursalId !== undefined && sucursalId !== null) {
    const s = await tx.sucursales.findFirst({ where: { id: Number(sucursalId), empresaId }, select: { id: true } });
    if (!s) throw new Error('Sucursal no encontrada');
    destino = s.id;
  } else {
    destino = (await sucursalDelOriginal(tx, { empresaId, productoId: producto.id, tipo, referencia }))
      ?? (await sucursalDeLaCaja(tx, empresaId));
  }
  destino = destino ?? principal.id;

  const controlar = delta < 0 && !config.permitirStockNegativo;

  if (destino === principal.id) {
    if (controlar) {
      const agg = await tx.stock_sucursal.aggregate({
        where: { productoId: producto.id, sucursalId: { not: principal.id } },
        _sum: { stockActual: true },
      });
      const resto = redondear(stockNuevoTotal - Number(agg._sum.stockActual || 0));
      if (resto < 0) {
        throw new Error(`Stock insuficiente para ${producto.nombre} en ${principal.nombre}. Disponible: ${redondear(resto - delta)}`);
      }
    }
    return { sucursalId: principal.id, aplicar: async () => {} };
  }

  if (controlar) {
    const fila = await tx.stock_sucursal.findUnique({
      where: { productoId_sucursalId: { productoId: producto.id, sucursalId: destino } },
      select: { stockActual: true },
    });
    const disponible = redondear(fila?.stockActual);
    if (redondear(disponible + delta) < 0) {
      const s = await tx.sucursales.findUnique({ where: { id: destino }, select: { nombre: true } });
      throw new Error(`Stock insuficiente para ${producto.nombre} en ${s?.nombre || 'la sucursal'}. Disponible: ${disponible}`);
    }
  }

  return {
    sucursalId: destino,
    aplicar: () => tx.stock_sucursal.upsert({
      where: { productoId_sucursalId: { productoId: producto.id, sucursalId: destino } },
      create: { empresaId, productoId: producto.id, sucursalId: destino, stockActual: delta },
      update: { stockActual: { increment: delta } },
    }),
  };
}

/**
 * Stock de cada sucursal para los productos dados.
 * @returns {Promise<{ sucursales: Array<{id,nombre,establecimiento,esMatriz,activo}>,
 *   porProducto: Map<productoId, Map<sucursalId, number>> }>}
 */
async function stockPorSucursal(tx, empresaId, productos) {
  const principal = await sucursalPrincipal(tx, empresaId);
  const sucursales = await tx.sucursales.findMany({
    where: { empresaId },
    orderBy: [{ esMatriz: 'desc' }, { establecimiento: 'asc' }, { id: 'asc' }],
    select: { id: true, nombre: true, establecimiento: true, esMatriz: true, activo: true },
  });
  const porProducto = new Map();
  if (!principal) return { sucursales, porProducto };
  const filas = await tx.stock_sucursal.findMany({
    where: { empresaId, productoId: { in: productos.map((p) => p.id) } },
    select: { productoId: true, sucursalId: true, stockActual: true },
  });
  for (const p of productos) porProducto.set(p.id, new Map());
  for (const f of filas) {
    if (f.sucursalId === principal.id) continue;
    porProducto.get(f.productoId)?.set(f.sucursalId, redondear(f.stockActual));
  }
  for (const p of productos) {
    const m = porProducto.get(p.id);
    let otras = 0;
    for (const v of m.values()) otras += v;
    m.set(principal.id, redondear(Number(p.stockActual || 0) - otras));
  }
  return { sucursales, porProducto, principalId: principal.id };
}

module.exports = {
  sucursalPrincipal,
  sucursalDeLaCaja,
  sucursalDelOriginal,
  prepararMovimientoSucursal,
  stockPorSucursal,
};
