/**
 * Toma física de inventario.
 * - Al crearla se guarda la existencia de cada producto (foto).
 * - Cada conteo guarda además la existencia de ese momento: la diferencia se
 *   mide contra ella, así lo vendido mientras se cuenta no la distorsiona.
 * - Lo que no se cuenta no se toca.
 * - Al aplicar: ajustes de inventario y, con contabilidad, un asiento al costo.
 */
const { aplicarMovimientoInventario } = require('./inventario');
const { crearAsientoContable } = require('./contabilidad');
const { obtenerConfiguracionSistemaOperativa } = require('./configuracionSistema');
const { stockPorSucursal } = require('./stockSucursal');
const { validarPeriodoAbierto } = require('./activosFijos');
const { diaCalendarioEC } = require('./fechas');

class ErrorToma extends Error {
  constructor(mensaje, status = 400) { super(mensaje); this.status = status; }
}

const r3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;

const diferencia = (item) => (item.contado === null || item.contado === undefined ? null : r3(Number(item.contado) - Number(item.esperado)));

/** Valor al costo de lo que sobra y de lo que falta. */
function valorizar(items) {
  let sobrante = 0;
  let faltante = 0;
  for (const it of items) {
    const dif = diferencia(it);
    if (!dif) continue;
    const valor = r2(Math.abs(dif) * Number(it.costoUnitario || 0));
    if (dif > 0) sobrante += valor; else faltante += valor;
  }
  return { sobrante: r2(sobrante), faltante: r2(faltante) };
}

async function existencias(db, empresaId, sucursalId, productos) {
  if (!sucursalId) return new Map(productos.map((p) => [p.id, r3(p.stockActual)]));
  const { porProducto } = await stockPorSucursal(db, empresaId, productos);
  return new Map(productos.map((p) => [p.id, r3(porProducto.get(p.id)?.get(sucursalId))]));
}

async function crearToma({ db, empresaId, usuarioId, sucursalId = null, observacion = null }) {
  const config = await obtenerConfiguracionSistemaOperativa(empresaId, db);
  if (!config?.inventarioHabilitado) throw new ErrorToma('El módulo de inventario está deshabilitado');
  let sucursal = null;
  if (config.sucursalesHabilitado && await db.sucursales.count({ where: { empresaId } })) {
    sucursal = await db.sucursales.findFirst({ where: { id: Number(sucursalId) || -1, empresaId } });
    if (!sucursal) throw new ErrorToma('Elija la sucursal que va a contar');
  }
  return db.$transaction(async (tx) => {
    // Numeración y «una sola abierta» sin carreras entre dos pedidos a la vez.
    await tx.$queryRaw`SELECT id FROM empresas WHERE id = ${empresaId} FOR UPDATE`;
    if (await tx.tomas_inventario.findFirst({ where: { empresaId, sucursalId: sucursal?.id ?? null, estado: 'ABIERTA' } })) {
      throw new ErrorToma('Ya hay una toma abierta; aplíquela o anúlela primero', 409);
    }
    // Los equipos con serie se controlan unidad por unidad, no por cantidad.
    const productos = await tx.productos_servicios.findMany({ where: { empresaId, activo: true, inventariable: true, controlSerie: false }, orderBy: { nombre: 'asc' } });
    if (!productos.length) throw new ErrorToma('No hay productos con inventario para contar');
    const stock = await existencias(tx, empresaId, sucursal?.id, productos);
    const numero = `TF-${String((await tx.tomas_inventario.count({ where: { empresaId } })) + 1).padStart(5, '0')}`;
    const toma = await tx.tomas_inventario.create({
      data: { empresaId, numero, sucursalId: sucursal?.id ?? null, observacion: String(observacion || '').trim().slice(0, 300) || null, usuarioId },
    });
    await tx.tomas_inventario_items.createMany({
      data: productos.map((p) => ({
        tomaId: toma.id, productoId: p.id, codigo: p.codigoPrincipal, codigoAuxiliar: p.codigoAuxiliar, nombre: p.nombre,
        stockFoto: stock.get(p.id), costoUnitario: p.costoUnitario,
      })),
    });
    return toma;
  }, { timeout: 60000 });
}

// Bloquea la toma mientras dura la transacción y exige que siga abierta.
async function abierta(tx, empresaId, tomaId) {
  const r = await tx.tomas_inventario.updateMany({ where: { id: tomaId, empresaId, estado: 'ABIERTA' }, data: { updatedAt: new Date() } });
  if (!r.count) throw new ErrorToma('La toma no existe o ya se cerró', 409);
  return tx.tomas_inventario.findFirst({ where: { id: tomaId, empresaId } });
}

/**
 * Anota un conteo. `contado` fija la cantidad (null la borra); `sumar` la
 * incrementa (lectura con escáner, varias personas a la vez).
 */
async function contar({ db, empresaId, usuarioId, tomaId, itemId, codigo, contado, sumar }) {
  return db.$transaction(async (tx) => {
    const toma = await abierta(tx, empresaId, tomaId);
    const texto = String(codigo || '').trim();
    const item = await tx.tomas_inventario_items.findFirst({
      where: { tomaId: toma.id, ...(itemId ? { id: itemId } : { OR: [{ codigo: texto }, { codigoAuxiliar: texto }] }) },
    });
    if (!item) throw new ErrorToma('Ese producto no está en la toma', 404);
    let nuevo = null;
    if (sumar !== undefined) nuevo = r3(Number(item.contado || 0) + Number(sumar));
    else if (contado !== null && contado !== '') nuevo = r3(contado);
    const sinValor = sumar === undefined && (contado === null || contado === '');
    if (!sinValor && (!Number.isFinite(nuevo) || nuevo < 0 || nuevo >= 1e9)) throw new ErrorToma('Cantidad no válida');
    let esperado = null;
    if (!sinValor) {
      const producto = await tx.productos_servicios.findFirst({ where: { id: item.productoId, empresaId } });
      esperado = (await existencias(tx, empresaId, toma.sucursalId, [producto])).get(producto.id);
    }
    return tx.tomas_inventario_items.update({
      where: { id: item.id },
      data: { contado: nuevo, esperado, contadoPorId: sinValor ? null : usuarioId, contadoEn: sinValor ? null : new Date() },
    });
  });
}

async function aplicarToma({ db, empresaId, usuarioId, tomaId, cuentas = {} }) {
  const config = await obtenerConfiguracionSistemaOperativa(empresaId, db);
  return db.$transaction(async (tx) => {
    const toma = await abierta(tx, empresaId, tomaId);
    const contados = await tx.tomas_inventario_items.findMany({ where: { tomaId: toma.id, contado: { not: null } } });
    if (!contados.length) throw new ErrorToma('Todavía no se ha contado ningún producto');
    // El ajuste se valora al costo vigente.
    const productos = await tx.productos_servicios.findMany({ where: { empresaId, id: { in: contados.map((i) => i.productoId) } }, select: { id: true, costoUnitario: true } });
    const costo = new Map(productos.map((p) => [p.id, p.costoUnitario]));
    const items = contados.map((i) => ({ ...i, costoUnitario: costo.get(i.productoId) ?? i.costoUnitario }));
    const { sobrante, faltante } = valorizar(items);

    const detalles = [];
    if (config.contabilidadHabilitada && (sobrante > 0 || faltante > 0)) {
      const cuenta = async (id, nombre) => {
        const fila = Number(id) > 0 ? await tx.plan_cuentas.findFirst({ where: { id: Number(id), empresaId, activo: true, aceptaMovimiento: true } }) : null;
        if (!fila) throw new ErrorToma(`Seleccione la cuenta de ${nombre}`);
        return fila.id;
      };
      const inventario = await cuenta(cuentas.inventarioId, 'inventario');
      if (faltante > 0) {
        detalles.push({ cuentaId: await cuenta(cuentas.faltanteId, 'faltantes'), descripcion: `Faltante ${toma.numero}`, debe: faltante, haber: 0 },
          { cuentaId: inventario, descripcion: `Faltante ${toma.numero}`, debe: 0, haber: faltante });
      }
      if (sobrante > 0) {
        detalles.push({ cuentaId: inventario, descripcion: `Sobrante ${toma.numero}`, debe: sobrante, haber: 0 },
          { cuentaId: await cuenta(cuentas.sobranteId, 'sobrantes'), descripcion: `Sobrante ${toma.numero}`, debe: 0, haber: sobrante });
      }
    }

    let ajustados = 0;
    for (const it of items) {
      const dif = diferencia(it);
      await tx.tomas_inventario_items.update({ where: { id: it.id }, data: { costoUnitario: it.costoUnitario } });
      if (!dif) continue;
      await aplicarMovimientoInventario({
        tx, empresaId, productoId: it.productoId, usuarioId, tipo: dif > 0 ? 'AJUSTE_POSITIVO' : 'AJUSTE_NEGATIVO',
        deltaCantidad: dif, referencia: toma.numero, observacion: `Toma física ${toma.numero}`,
        metadata: { tomaInventarioId: toma.id }, ...(toma.sucursalId ? { sucursalId: toma.sucursalId } : {}),
      });
      ajustados += 1;
    }

    let asiento = null;
    if (detalles.length) {
      const fecha = new Date(`${diaCalendarioEC()}T00:00:00.000Z`);
      await validarPeriodoAbierto(tx, empresaId, fecha);
      asiento = await crearAsientoContable({
        empresaId, fecha, tipo: 'TOMA_FISICA', referencia: toma.numero, usuarioId, tx,
        descripcion: `Ajuste por toma física ${toma.numero}`, detalles,
      });
    }
    await tx.tomas_inventario.update({
      where: { id: toma.id },
      data: { estado: 'APLICADA', aplicadaPorId: usuarioId, aplicadaEn: new Date(), asientoId: asiento?.id ?? null, totalSobrante: sobrante, totalFaltante: faltante },
    });
    return { ajustados, sobrante, faltante, asiento: asiento?.numero ?? null };
  }, { timeout: 120000 });
}

async function anularToma({ db, empresaId, tomaId }) {
  const r = await db.tomas_inventario.updateMany({ where: { id: tomaId, empresaId, estado: 'ABIERTA' }, data: { estado: 'ANULADA' } });
  if (!r.count) throw new ErrorToma('Solo se puede anular una toma abierta', 409);
}

module.exports = { ErrorToma, diferencia, valorizar, crearToma, contar, aplicarToma, anularToma };
