// Cierres con conteo por denominación: diferencias pendientes y cómo cuadrarlas.
const { Prisma } = require('@prisma/client');
const { iniciarArqueo, registrarRecuento } = require('./arqueoCaja');
const { calcularResumenDesdeMovimientos } = require('./caja');

class ErrorArqueo extends Error {
  constructor(mensaje, status = 400) { super(mensaje); this.status = status; }
}
const ultimoConteo = (arqueo) => arqueo.revisiones.at(-1) || arqueo.original;
const conNombre = (arqueo, usuario) => {
  const ultimo = arqueo.revisiones.at(-1) || arqueo.original;
  ultimo.usuarioNombre = usuario?.nombre || usuario?.username || null;
  return arqueo;
};
const validar = (fn) => {
  try { return fn(); } catch (error) { throw new ErrorArqueo(error.message); }
};

/** Datos que guarda un cierre que llega con conteo. */
function datosDeCierre({ detalle, esperado, observacion, usuario }) {
  const arqueo = conNombre(validar(() => iniciarArqueo({ detalle, esperado, observacion, usuarioId: usuario.id })), usuario);
  return { arqueo, montoCierreReal: arqueo.original.total, diferencia: arqueo.original.diferencia };
}

/** Cajas cerradas con conteo cuyo efectivo todavía no coincide con lo esperado. */
async function listarDiferencias(db, empresaId) {
  const cajas = await db.cajas_diarias.findMany({
    where: { empresaId, estado: 'CERRADA', arqueoCierre: { not: Prisma.DbNull } },
    include: { movimientos: { select: { tipo: true, monto: true, esEfectivo: true } } },
    orderBy: [{ fechaOperacion: 'desc' }, { id: 'desc' }],
  });
  return cajas.map((caja) => {
    const resumen = calcularResumenDesdeMovimientos(caja, caja.movimientos);
    return {
      id: caja.id, fechaOperacion: caja.fechaOperacion, nombreCaja: caja.nombreCaja,
      esperado: resumen.totalEsperado, contado: resumen.montoCierreReal,
      diferencia: resumen.diferenciaCierre, arqueoCierre: caja.arqueoCierre,
    };
  }).filter((c) => c.diferencia !== 0);
}

async function cajaPorCuadrar(tx, empresaId, id) {
  // Bloquea la fila: dos cuadres simultáneos no deben pisarse el historial.
  await tx.$queryRaw`SELECT id FROM cajas_diarias WHERE id = ${id} FOR UPDATE`;
  const caja = await tx.cajas_diarias.findFirst({
    where: { id, empresaId },
    include: { movimientos: { select: { tipo: true, monto: true, esEfectivo: true } } },
  });
  if (!caja) throw new ErrorArqueo('Caja no encontrada.', 404);
  if (caja.estado !== 'CERRADA' || !caja.arqueoCierre) throw new ErrorArqueo('Esta caja no tiene un cierre con conteo.', 409);
  const resumen = calcularResumenDesdeMovimientos(caja, caja.movimientos);
  if (resumen.diferenciaCierre === 0) throw new ErrorArqueo('Esta caja ya está cuadrada.', 409);
  return { caja, resumen };
}

async function guardarRevision(tx, caja, esperado, { detalle, observacion, usuario }) {
  const arqueo = conNombre(validar(() => registrarRecuento(caja.arqueoCierre, {
    detalle, esperado, observacion, usuarioId: usuario.id,
  })), usuario);
  const ultimo = ultimoConteo(arqueo);
  return tx.cajas_diarias.update({
    where: { id: caja.id },
    data: { arqueoCierre: arqueo, montoCierreReal: ultimo.total, diferenciaCierre: ultimo.diferencia },
  });
}

async function recontar(db, { empresaId, id, detalle, observacion, usuario }) {
  return db.$transaction(async (tx) => {
    const { caja, resumen } = await cajaPorCuadrar(tx, empresaId, id);
    return guardarRevision(tx, caja, resumen.totalEsperado, { detalle, observacion, usuario });
  });
}

/** Registra en la caja ya cerrada el ingreso o egreso que faltaba. */
async function registrarFaltante(db, { empresaId, id, tipo, monto, motivo, usuario }) {
  if (!['INGRESO', 'EGRESO'].includes(tipo)) throw new ErrorArqueo('Tipo de movimiento inválido.');
  const valor = Math.round(Number(monto) * 100) / 100;
  if (!Number.isFinite(valor) || valor <= 0) throw new ErrorArqueo('El monto debe ser mayor a 0.');
  const texto = String(motivo || '').trim().slice(0, 500);
  if (!texto) throw new ErrorArqueo('Explique el motivo del movimiento.');
  return db.$transaction(async (tx) => {
    const { caja } = await cajaPorCuadrar(tx, empresaId, id);
    const movimiento = await tx.caja_movimientos.create({
      data: { cajaId: caja.id, empresaId, usuarioId: usuario.id, tipo, categoria: 'CUADRE', monto: valor, esEfectivo: true, descripcion: texto },
    });
    const { totalEsperado } = calcularResumenDesdeMovimientos(caja, [...caja.movimientos, movimiento]);
    return guardarRevision(tx, caja, totalEsperado, { detalle: ultimoConteo(caja.arqueoCierre).cantidades, observacion: texto, usuario });
  });
}

module.exports = { ErrorArqueo, datosDeCierre, listarDiferencias, recontar, registrarFaltante };
