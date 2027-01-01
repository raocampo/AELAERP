// ====================================
// Registro de un cobro de cliente sobre una factura (parcial o total).
// Lo usan POST /api/cxc/cobros y el asistente IA (utils/mcpAcciones.js),
// así ambos validan el saldo, numeran, generan el asiento contable y
// devengan la comisión del vendedor exactamente igual.
// ====================================
const { crearAsientoCobroCliente, siguienteNumeroGenerico, round2 } = require('./contabilidad');
const { motivoSinCobro } = require('./cuentasPorCobrar');
const { devengarComisionCobro } = require('./comisiones');
const { registrarMovimientoCaja } = require('./caja');

const METODOS_COBRO = ['efectivo', 'transferencia', 'cheque', 'tarjeta', 'app'];

const errorConEstado = (mensaje, status) => Object.assign(new Error(mensaje), { status });

const saldoConNC = (importeTotal, cobrado, notaCredito) => round2(Number(importeTotal) - (Number(cobrado) || 0) - (Number(notaCredito) || 0));

/** Valida lo que no depende de la factura. Lanza Error con .status. */
async function validarDatosCobro(db, { empresaId, facturaId, monto, metodoPago, bancoId }) {
  if (!facturaId) throw errorConEstado('Factura requerida', 400);
  const montoNum = round2(monto);
  if (!(montoNum > 0)) throw errorConEstado('El monto debe ser mayor a cero', 400);
  if (!METODOS_COBRO.includes(String(metodoPago))) {
    throw errorConEstado(`metodoPago debe ser uno de: ${METODOS_COBRO.join(', ')}`, 400);
  }
  // Transferencia/tarjeta entran a una cuenta bancaria concreta: sin banco
  // no hay dónde registrar el ingreso en Libro de Bancos (mismo criterio
  // que POS/Factura, ver utils/pagosVenta.js). El cheque puede quedar en
  // cartera sin banco hasta depositarse.
  if (['transferencia', 'tarjeta', 'app'].includes(String(metodoPago)) && !bancoId) {
    throw errorConEstado('Seleccione la cuenta bancaria donde ingresó el cobro', 400);
  }
  if (bancoId && !(await db.bancos.findFirst({ where: { id: bancoId, empresaId }, select: { id: true } }))) {
    throw errorConEstado('Cuenta bancaria no encontrada', 400);
  }
  return montoNum;
}

/** Saldo pendiente actual de una factura (cobros + notas de crédito). */
async function saldoFactura(db, empresaId, facturaId, importeTotal) {
  const [agregados, agregadoNC] = await Promise.all([
    db.cobros_cliente.aggregate({ where: { empresaId, facturaId, anulado: false }, _sum: { monto: true } }),
    db.notas_credito.aggregate({ where: { empresaId, facturaId, estadoSri: 'AUTORIZADO', anulada: false }, _sum: { importeTotal: true } }),
  ]);
  return saldoConNC(importeTotal, agregados._sum.monto, agregadoNC._sum.importeTotal);
}

/**
 * Registra el cobro dentro de una transacción con la factura bloqueada.
 * datos: { empresaId, usuarioId, facturaId, monto, metodoPago, fecha, bancoId, chequeId, referencia, observaciones }
 */
async function registrarCobroFactura(db, datos) {
  const { empresaId, usuarioId, facturaId, metodoPago, fecha, bancoId, chequeId, referencia, observaciones } = datos;
  const montoNum = await validarDatosCobro(db, datos);

  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM facturas WHERE id = ${facturaId} FOR UPDATE`;

    const factura = await tx.facturas.findFirst({ where: { id: facturaId, empresaId } });
    if (!factura) throw errorConEstado('Factura no encontrada', 404);
    if (factura.anulada) throw errorConEstado('La factura está anulada', 400);
    if (factura.estadoSri !== 'AUTORIZADO') throw errorConEstado('La factura no está autorizada por el SRI', 400);

    const sinCobro = await motivoSinCobro(tx, factura);
    if (sinCobro) throw errorConEstado(sinCobro, 409);

    const saldoPendiente = await saldoFactura(tx, empresaId, facturaId, factura.importeTotal);
    if (montoNum > saldoPendiente + 0.01) {
      throw errorConEstado(`El monto excede el saldo pendiente (${saldoPendiente.toFixed(2)})`, 409);
    }

    const numero = await siguienteNumeroGenerico({ modelo: 'cobros_cliente', prefijo: 'REC', empresaId, fecha: fecha || new Date(), tx });

    const nuevo = await tx.cobros_cliente.create({
      data: {
        empresaId, facturaId, clienteId: factura.clienteId || null,
        numero, fecha: fecha ? new Date(fecha) : new Date(), monto: montoNum, metodoPago,
        bancoId: metodoPago === 'efectivo' ? null : (bancoId || null),
        chequeId: chequeId || null,
        referencia: referencia || null, observaciones: observaciones || null,
        usuarioId: usuarioId || null,
      },
    });

    await crearAsientoCobroCliente({ cobroId: nuevo.id, usuarioId, fecha: nuevo.fecha, db: tx });

    if (metodoPago === 'efectivo') {
      await registrarMovimientoCaja({
        tx, empresaId, usuarioId, fecha: nuevo.fecha, tipo: 'INGRESO', categoria: 'COBRO_CLIENTE',
        monto: montoNum, descripcion: `Cobro ${numero} — factura ${factura.numeroFactura}`,
        referencia: numero, origenId: nuevo.id, metadata: { cobroId: nuevo.id },
      });
    }

    // Agente Vendedor Fase 4: si la factura es de un pedido de vendedor,
    // devenga la comisión "al cobrar" (proporcional, sin IVA).
    if (factura.vendedorId) {
      await devengarComisionCobro({
        db: tx, empresaId, vendedorId: factura.vendedorId, facturaId: factura.id, cobroId: nuevo.id,
        montoCobro: montoNum, importeTotalFactura: factura.importeTotal, totalIvaFactura: factura.totalIva,
        fecha: nuevo.fecha,
      });
    }

    return nuevo;
  });
}

module.exports = { METODOS_COBRO, validarDatosCobro, saldoFactura, registrarCobroFactura };
