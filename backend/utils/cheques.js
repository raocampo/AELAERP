// ====================================
// Control de cheques emitidos por número y cuenta bancaria.
// Estados guardados: PENDIENTE (emitido), ENTREGADO, COBRADO (pagado),
// PROTESTADO y ANULADO. «Posfechado» no se guarda: es un cheque sin cobrar
// cuya fecha de cobro todavía no llega.
// ====================================

const ESTADOS_CHEQUE = ['PENDIENTE', 'ENTREGADO', 'COBRADO', 'PROTESTADO', 'ANULADO'];
const TRANSICIONES = {
  PENDIENTE: ['ENTREGADO', 'COBRADO', 'PROTESTADO', 'ANULADO'],
  ENTREGADO: ['COBRADO', 'PROTESTADO', 'ANULADO'],
  COBRADO: [],
  PROTESTADO: [],
  ANULADO: [],
};
// El banco no paga estos: hay que devolver el dinero al saldo del libro.
const ESTADOS_SIN_PAGO = ['ANULADO', 'PROTESTADO'];
const ETIQUETAS = {
  EMITIDO: 'Emitido', ENTREGADO: 'Entregado', POSFECHADO: 'Posfechado',
  PAGADO: 'Pagado', PROTESTADO: 'Protestado', ANULADO: 'Anulado',
};

const isoDia = (v) => (v ? new Date(v).toISOString().slice(0, 10) : '');
const errorCheque = (mensaje, status = 409) => Object.assign(new Error(mensaje), { status });

function estadoVisible(cheque, hoy) {
  const { estado } = cheque;
  if (estado === 'PENDIENTE' || estado === 'ENTREGADO') {
    if (isoDia(cheque.fechaVencimiento || cheque.fecha) > hoy) return 'POSFECHADO';
    return estado === 'PENDIENTE' ? 'EMITIDO' : 'ENTREGADO';
  }
  return estado === 'COBRADO' ? 'PAGADO' : estado;
}

/** Números saltados entre el primero y el último registrados de una cuenta. */
function numerosFaltantes(numeros, maximo = 50) {
  const usados = [...new Set(numeros.filter((n) => /^\d{1,12}$/.test(n)).map(Number))].sort((a, b) => a - b);
  const ancho = Math.max(0, ...numeros.filter((n) => /^0\d+$/.test(n)).map((n) => n.length));
  const faltan = [];
  for (let i = 1; i < usados.length && faltan.length < maximo; i++) {
    // Un salto muy grande es otra chequera, no cheques perdidos.
    if (usados[i] - usados[i - 1] > maximo) continue;
    for (let n = usados[i - 1] + 1; n < usados[i] && faltan.length < maximo; n++) {
      faltan.push(String(n).padStart(ancho, '0'));
    }
  }
  return faltan;
}

// Un cheque emitido desde Bancos tiene su propio movimiento «Cheque #…»; los
// que nacen de un pago o comprobante no, y siguen la suerte de ese documento.
async function nacioDeUnPago(tx, chequeId) {
  const propios = await tx.movimientos_bancarios.count({ where: { chequeId, concepto: { startsWith: 'Cheque #' } } });
  return propios === 0;
}

/**
 * Anota en el control un cheque usado en un pago o comprobante de egreso.
 * Si el número ya existe se reutiliza (un cheque puede pagar varias compras);
 * no se admite uno anulado, protestado o de otro proveedor.
 */
async function registrarChequeEmitido(tx, {
  empresaId, bancoId, numero, beneficiario, fecha, fechaCobro = null, monto,
  concepto = null, proveedorId = null, usuarioId = null, acumular = false,
}) {
  const num = String(numero || '').trim();
  if (!num) return null;
  if (num.length > 30) throw errorCheque('El número de cheque admite hasta 30 caracteres', 400);
  const cuenta = await tx.bancos.findFirst({ where: { id: bancoId, empresaId }, select: { id: true } });
  if (!cuenta) throw errorCheque('Cuenta bancaria no encontrada', 404);

  const existente = await tx.cheques.findFirst({ where: { bancoId, empresaId, numero: num } });
  if (existente) {
    if (ESTADOS_SIN_PAGO.includes(existente.estado)) {
      throw errorCheque(`El cheque ${num} figura como ${existente.estado.toLowerCase()} en el control de cheques`);
    }
    if (proveedorId && existente.proveedorId && existente.proveedorId !== proveedorId) {
      throw errorCheque(`El cheque ${num} ya está registrado a nombre de ${existente.beneficiario}`);
    }
    if (await nacioDeUnPago(tx, existente.id)) {
      const total = acumular ? Number(existente.monto) + Number(monto) : Number(monto);
      return tx.cheques.update({ where: { id: existente.id }, data: { monto: Math.round(total * 100) / 100 } });
    }
    return existente;
  }

  return tx.cheques.create({
    data: {
      bancoId, empresaId, numero: num,
      beneficiario: String(beneficiario || 'Sin beneficiario').trim().slice(0, 300),
      fecha: new Date(fecha || Date.now()),
      fechaVencimiento: fechaCobro ? new Date(fechaCobro) : null,
      monto: Number(monto),
      concepto: concepto ? String(concepto).slice(0, 300) : null,
      estado: 'PENDIENTE', proveedorId, usuarioId,
    },
  });
}

/** Al anular un pago a proveedor: el cheque que nació de él se ajusta o anula. */
async function liberarChequeDePago(tx, pago) {
  if (!pago.chequeId || !(await nacioDeUnPago(tx, pago.chequeId))) return;
  const otros = await tx.pagos_proveedor.count({ where: { chequeId: pago.chequeId, anulado: false, id: { not: pago.id } } });
  await tx.cheques.update({
    where: { id: pago.chequeId },
    data: otros ? { monto: { decrement: pago.monto } } : { estado: 'ANULADO' },
  });
}

/** Líneas de «Detalle de pagos» de un comprobante que son cheques con número. */
const chequesDeComprobante = (pagos) => (pagos || [])
  .filter((p) => String(p.tipoPago || '').toUpperCase() === 'CHEQUE' && String(p.referencia || '').trim())
  .map((p) => ({ numero: String(p.referencia).trim(), monto: Number(p.valor || 0) }));

/** Retira los cheques nacidos de un comprobante (al anularlo o corregirlo). */
async function retirarChequesDeComprobante(tx, { empresaId, bancoId, numeros, borrar = false }) {
  if (!bancoId || !numeros.length) return;
  const cheques = await tx.cheques.findMany({ where: { empresaId, bancoId, numero: { in: numeros }, estado: { in: ['PENDIENTE', 'ENTREGADO'] } } });
  for (const cheque of cheques) {
    if (!(await nacioDeUnPago(tx, cheque.id))) continue;
    if (await tx.pagos_proveedor.count({ where: { chequeId: cheque.id, anulado: false } })) continue;
    if (borrar) {
      // Corrección de un número mal digitado: ese cheque nunca se usó.
      await tx.movimientos_bancarios.updateMany({ where: { chequeId: cheque.id }, data: { chequeId: null } });
      await tx.cheques.delete({ where: { id: cheque.id } });
    } else {
      await tx.cheques.update({ where: { id: cheque.id }, data: { estado: 'ANULADO' } });
    }
  }
}

module.exports = {
  ESTADOS_CHEQUE, TRANSICIONES, ESTADOS_SIN_PAGO, ETIQUETAS,
  estadoVisible, numerosFaltantes, errorCheque,
  registrarChequeEmitido, liberarChequeDePago, chequesDeComprobante, retirarChequesDeComprobante,
};
