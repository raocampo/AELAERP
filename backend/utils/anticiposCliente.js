// ====================================
// utils/anticiposCliente.js — AELA
// Alta y anulación de anticipos de clientes, compartidas por el módulo
// Anticipos (routes/anticipos.js) y por el taller (anticipo cobrado al recibir
// el equipo, routes/servicioTecnico.js, 2026-12-20).
//
// El anticipo genera su asiento (Caja o Bancos / Anticipos de clientes). Al
// facturarle al cliente se aplica como compensación (forma de pago SRI 15,
// utils/equiposTradeIn.js → prepararCompensacionTradeIn) y baja su saldo.
// ====================================
const contab = require('./contabilidad');
const { registrarMovimientoCaja } = require('./caja');

const METODOS_ANTICIPO = ['efectivo', 'transferencia', 'cheque', 'tarjeta', 'app'];

class ErrorAnticipo extends Error {
  constructor(mensaje, status = 400) {
    super(mensaje);
    this.status = status;
  }
}

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * Crea el anticipo con su número ANT-CLI y su asiento.
 * `registrarEnCaja`: el efectivo entra a la caja del día (tipo INGRESO) para
 * que el cuadre lo espere. El módulo Anticipos no lo hacía y se mantiene así;
 * el taller sí, porque el anticipo se cobra en el mostrador.
 */
async function crearAnticipoCliente(tx, {
  empresaId, clienteId = null, nombreCliente, monto, fecha = new Date(), metodoPago = 'efectivo',
  referencia = null, observaciones = null, usuarioId = null, ordenServicioId = null, registrarEnCaja = false, bancoId = null,
}) {
  if (!String(nombreCliente || '').trim()) throw new ErrorAnticipo('El nombre del cliente es requerido');
  const montoNum = r2(monto);
  if (!(montoNum > 0)) throw new ErrorAnticipo('El monto debe ser mayor a cero');
  if (!METODOS_ANTICIPO.includes(metodoPago)) throw new ErrorAnticipo('Método de pago inválido');
  const fechaDate = fecha ? new Date(fecha) : new Date();
  if (Number.isNaN(fechaDate.getTime())) throw new ErrorAnticipo('Fecha no válida');
  // Cuenta bancaria donde entró el dinero (transferencia, tarjeta, cheque):
  // su cuenta contable y un movimiento en el Libro de Bancos (2026-12-20).
  let banco = null;
  if (metodoPago !== 'efectivo' && bancoId) {
    banco = await tx.bancos.findFirst({ where: { id: Number(bancoId), empresaId }, select: { id: true } });
    if (!banco) throw new ErrorAnticipo('Cuenta bancaria no encontrada');
  }

  const numero = await contab.siguienteNumeroGenerico({
    modelo: 'anticipos_cliente', prefijo: 'ANT-CLI', empresaId, fecha: fechaDate, tx,
  });
  const anticipo = await tx.anticipos_cliente.create({
    data: {
      empresaId,
      clienteId: clienteId ? Number(clienteId) : null,
      nombreCliente: String(nombreCliente).trim().slice(0, 300),
      numero,
      fecha: fechaDate,
      monto: montoNum,
      saldoPendiente: montoNum,
      metodoPago,
      referencia: String(referencia || '').trim().slice(0, 100) || null,
      observaciones: String(observaciones || '').trim() || null,
      usuarioId,
      ordenServicioId: ordenServicioId ? Number(ordenServicioId) : null,
      bancoId: banco?.id || null,
    },
  });
  await contab.crearAsientoAnticipoCliente({ anticipoId: anticipo.id, usuarioId, fecha: fechaDate, db: tx });
  if (registrarEnCaja && metodoPago === 'efectivo') {
    await registrarMovimientoCaja({
      tx, empresaId, usuarioId, fecha: fechaDate, tipo: 'INGRESO', categoria: 'ANTICIPO', monto: montoNum,
      descripcion: `Anticipo ${numero} — ${anticipo.nombreCliente}`, referencia: numero, origenId: anticipo.id,
      metadata: { anticipoId: anticipo.id, ordenServicioId: anticipo.ordenServicioId },
    });
  }
  return anticipo;
}

/**
 * Anula el anticipo (asiento reverso, saldo en 0). Solo si no se aplicó
 * nada: el reverso es por el monto completo, así que con una parte ya usada
 * en una factura descuadraría la contabilidad (primero se anula la factura).
 * `registrarEnCaja`: devuelve el efectivo (EGRESO) en la caja del día.
 */
async function anularAnticipoCliente(tx, { empresaId, anticipoId, motivo = null, usuarioId = null, registrarEnCaja = false }) {
  const anticipo = await tx.anticipos_cliente.findFirst({ where: { id: Number(anticipoId), empresaId } });
  if (!anticipo) throw new ErrorAnticipo('Anticipo no encontrado', 404);
  if (anticipo.anulado) throw new ErrorAnticipo('El anticipo ya está anulado', 409);
  const usado = r2(Number(anticipo.monto) - Number(anticipo.saldoPendiente));
  if (usado > 0.009) {
    throw new ErrorAnticipo(`Del anticipo ${anticipo.numero} ya se aplicaron $${usado.toFixed(2)} en ventas. Anule primero ese comprobante para devolver el saldo.`, 409);
  }
  // Condicional: si otra caja lo aplicó en este instante, no se anula.
  const r = await tx.anticipos_cliente.updateMany({
    where: { id: anticipo.id, empresaId, anulado: false, saldoPendiente: anticipo.saldoPendiente },
    data: { anulado: true, saldoPendiente: 0, motivoAnulacion: String(motivo || '').trim().slice(0, 500) || null },
  });
  if (r.count !== 1) throw new ErrorAnticipo('El anticipo cambió mientras se anulaba. Intente de nuevo.', 409);
  await contab.crearAsientoReversoAnticipoCliente({ anticipoId: anticipo.id, usuarioId, db: tx });
  if (registrarEnCaja && anticipo.metodoPago === 'efectivo') {
    await registrarMovimientoCaja({
      tx, empresaId, usuarioId, tipo: 'EGRESO', categoria: 'ANTICIPO', monto: r2(anticipo.monto),
      descripcion: `Devolución del anticipo ${anticipo.numero} — ${anticipo.nombreCliente}`, referencia: anticipo.numero,
      origenId: anticipo.id, metadata: { anticipoId: anticipo.id, ordenServicioId: anticipo.ordenServicioId },
    });
  }
  return anticipo;
}

/** Resumen para mostrar en la orden: anticipos, total recibido y saldo. */
function resumenAnticipos(anticipos = []) {
  const vigentes = anticipos.filter((a) => !a.anulado);
  return {
    lista: anticipos.map((a) => ({
      id: a.id, numero: a.numero, fecha: a.fecha, monto: r2(a.monto), saldo: r2(a.saldoPendiente),
      metodoPago: a.metodoPago, referencia: a.referencia, anulado: a.anulado,
    })),
    total: r2(vigentes.reduce((s, a) => s + Number(a.monto), 0)),
    saldo: r2(vigentes.reduce((s, a) => s + Number(a.saldoPendiente), 0)),
  };
}

module.exports = {
  METODOS_ANTICIPO, ErrorAnticipo, crearAnticipoCliente, anularAnticipoCliente, resumenAnticipos,
};
