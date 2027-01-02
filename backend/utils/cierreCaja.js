// Cierre de caja: conteo a ciegas, una sola vez. Lo que falta queda como cuenta
// por cobrar del responsable hasta que se registre su pago.
const { calcularResumenDesdeMovimientos, registrarMovimientoCaja } = require('./caja');
const { iniciarArqueo } = require('./arqueoCaja');
const contabilidad = require('./contabilidad');

class ErrorCaja extends Error {
  constructor(mensaje, status = 400) { super(mensaje); this.status = status; }
}
const dosDecimales = (n) => Math.round(Number(n) * 100) / 100;
const SELECT_MOVIMIENTOS = { select: { tipo: true, monto: true, esEfectivo: true } };

/** Mientras la caja está abierta no se informa cuánto debería haber. */
function ocultarEsperado(data) {
  if (data?.resumen && data.caja?.estado !== 'CERRADA') data.resumen.totalEsperado = null;
  return data;
}

function ocultarEsperadoTablero(tablero) {
  if (!tablero) return tablero;
  for (const c of tablero.cajas) if (c.estado !== 'CERRADA') c.resumen.totalEsperado = null;
  if (tablero.totales.abiertas || tablero.cajas.some((c) => c.estado !== 'CERRADA')) tablero.totales.totalEsperado = null;
  return tablero;
}

/** Cierra la caja con el conteo recibido. El conteo no se puede volver a enviar. */
async function cerrarCaja(db, { empresaId, id, detalle, observacion, usuario }) {
  if (detalle === undefined || detalle === null) {
    throw new ErrorCaja('Para cerrar la caja registre el conteo de billetes y monedas.');
  }
  return db.$transaction(async (tx) => {
    // Bloquea la fila: ningún movimiento ni otro cierre entra mientras se calcula.
    await tx.$queryRaw`SELECT id FROM cajas_diarias WHERE id = ${id} FOR UPDATE`;
    const caja = await tx.cajas_diarias.findFirst({ where: { id, empresaId }, include: { movimientos: SELECT_MOVIMIENTOS } });
    if (!caja) throw new ErrorCaja('Caja no encontrada.', 404);
    if (caja.estado === 'CERRADA') throw new ErrorCaja('La caja del día ya fue cerrada');
    const { totalEsperado } = calcularResumenDesdeMovimientos(caja, caja.movimientos);
    let arqueo;
    try {
      arqueo = iniciarArqueo({ detalle, esperado: totalEsperado, observacion, usuarioId: usuario.id });
    } catch (error) { throw new ErrorCaja(error.message); }
    const { total, diferencia } = arqueo.original;
    arqueo.original.usuarioNombre = usuario.nombre || usuario.username || null;
    const cerrada = await tx.cajas_diarias.update({
      where: { id },
      data: {
        estado: 'CERRADA', montoCierreReal: total, diferenciaCierre: diferencia, arqueoCierre: arqueo,
        observacionesCierre: String(observacion || '').trim().slice(0, 2000) || null,
        usuarioCierreId: usuario.id, closedAt: new Date(),
      },
    });
    if (diferencia < 0) {
      // Responde quien abrió la caja; si nadie la abrió, quien la cierra.
      const faltante = await tx.faltantes_caja.create({
        data: { empresaId, cajaId: id, usuarioId: caja.usuarioAperturaId || usuario.id, monto: -diferencia, saldo: -diferencia },
      });
      await contabilidad.crearAsientoFaltanteCaja({ faltante, caja, usuarioId: usuario.id, db: tx });
    }
    return cerrada;
  });
}

/** Faltantes sin pagar y sobrantes registrados. Nunca se compensan entre sí. */
async function listarPendientes(db, empresaId) {
  const faltantes = await db.faltantes_caja.findMany({
    where: { empresaId, saldo: { gt: 0 } },
    include: { pagos: { orderBy: { id: 'asc' } } },
    orderBy: { id: 'desc' },
  });
  const sobrantes = await db.cajas_diarias.findMany({
    where: { empresaId, estado: 'CERRADA', diferenciaCierre: { gt: 0 } },
    select: { id: true, fechaOperacion: true, nombreCaja: true, diferenciaCierre: true },
    orderBy: [{ fechaOperacion: 'desc' }, { id: 'desc' }],
    take: 30,
  });
  const cajas = await db.cajas_diarias.findMany({
    where: { empresaId, id: { in: faltantes.map((f) => f.cajaId) } },
    select: { id: true, fechaOperacion: true, nombreCaja: true },
  });
  const usuarios = await db.usuarios.findMany({
    where: { empresaId, id: { in: faltantes.map((f) => f.usuarioId) } },
    select: { id: true, nombre: true, username: true },
  });
  return {
    faltantes: faltantes.map((f) => {
      const caja = cajas.find((c) => c.id === f.cajaId);
      const usuario = usuarios.find((u) => u.id === f.usuarioId);
      return {
        id: f.id, cajaId: f.cajaId, fechaOperacion: caja?.fechaOperacion, nombreCaja: caja?.nombreCaja,
        responsable: usuario?.nombre || usuario?.username || 'Sin usuario',
        monto: Number(f.monto), saldo: Number(f.saldo),
        pagos: f.pagos.map((p) => ({ id: p.id, forma: p.forma, monto: Number(p.monto), respaldo: p.respaldo, createdAt: p.createdAt })),
      };
    }),
    sobrantes: sobrantes.map((s) => ({ ...s, monto: Number(s.diferenciaCierre), diferenciaCierre: undefined })),
  };
}

const FORMAS = { EFECTIVO: 'efectivo', ROL: 'descuento en rol' };

/** Registra el pago de un faltante: en efectivo a la caja de hoy o por rol, siempre con respaldo. */
async function pagarFaltante(db, { empresaId, id, forma, monto, respaldo, usuario }) {
  if (!FORMAS[forma]) throw new ErrorCaja('Indique si paga en efectivo o por descuento en rol.');
  const valor = dosDecimales(monto);
  if (!Number.isFinite(valor) || valor <= 0) throw new ErrorCaja('El monto debe ser mayor a 0.');
  const texto = String(respaldo || '').trim().slice(0, 500);
  if (!texto) throw new ErrorCaja('Indique el respaldo del pago (recibo, rol o autorización).');
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM faltantes_caja WHERE id = ${id} FOR UPDATE`;
    const faltante = await tx.faltantes_caja.findFirst({ where: { id, empresaId } });
    if (!faltante) throw new ErrorCaja('Faltante no encontrado.', 404);
    const saldo = Number(faltante.saldo);
    if (valor > saldo + 0.001) throw new ErrorCaja(`El pago supera el saldo pendiente ($${saldo.toFixed(2)}).`);
    const pago = await tx.faltantes_caja_pagos.create({
      data: { faltanteId: id, empresaId, forma, monto: valor, respaldo: texto, usuarioId: usuario.id },
    });
    if (forma === 'EFECTIVO') {
      const movimiento = await registrarMovimientoCaja({
        tx, empresaId, usuarioId: usuario.id, tipo: 'INGRESO', categoria: 'FALTANTE_CAJA', monto: valor,
        descripcion: `Pago de faltante de caja: ${texto}`, origenId: pago.id,
      });
      if (!movimiento) throw new ErrorCaja('No se pudo registrar el ingreso en caja.', 409);
    }
    await contabilidad.crearAsientoPagoFaltanteCaja({ pago, usuarioId: usuario.id, db: tx });
    return tx.faltantes_caja.update({ where: { id }, data: { saldo: dosDecimales(saldo - valor) } });
  });
}

module.exports = { ErrorCaja, ocultarEsperado, ocultarEsperadoTablero, cerrarCaja, listarPendientes, pagarFaltante };
