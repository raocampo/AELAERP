// Condición (contado o crédito) y vencimiento de una compra. Las compras sin
// estos datos siguen contando la antigüedad desde la emisión.
const { diaCalendarioEC } = require('./fechas');

const DIA_MS = 24 * 60 * 60 * 1000;
const aDia = (valor) => new Date(`${new Date(valor).toISOString().slice(0, 10)}T00:00:00.000Z`);

class ErrorVencimiento extends Error {
  constructor(mensaje) { super(mensaje); this.status = 400; }
}

/** Vencimiento que sale del plazo declarado en las formas de pago, o null. */
function vencimientoPorPlazo(pagos, fechaEmision) {
  const emision = aDia(fechaEmision || diaCalendarioEC());
  let mayor = null;
  for (const pago of Array.isArray(pagos) ? pagos : []) {
    const plazo = Math.floor(Number(pago?.plazo) || 0);
    if (!(plazo > 0) || plazo > 3650) continue;
    const vence = new Date(emision);
    if (/^mes/i.test(String(pago.unidadTiempo || ''))) vence.setUTCMonth(vence.getUTCMonth() + plazo);
    else vence.setTime(vence.getTime() + plazo * DIA_MS);
    if (!mayor || vence > mayor) mayor = vence;
  }
  return mayor;
}

/** Devuelve { condicionPago, fechaVencimiento } listo para guardar. */
function resolverVencimiento({ condicionPago, fechaVencimiento, pagos, fechaEmision } = {}) {
  const condicion = String(condicionPago || '').trim().toUpperCase();
  const propuesto = vencimientoPorPlazo(pagos, fechaEmision);
  if (condicion === 'CONTADO') return { condicionPago: 'CONTADO', fechaVencimiento: null };
  if (condicion && condicion !== 'CREDITO') throw new ErrorVencimiento('Condición de pago no válida.');

  let fecha = propuesto;
  if (fechaVencimiento) {
    if (!/^\d{4}-\d{2}-\d{2}/.test(String(fechaVencimiento)) || Number.isNaN(new Date(fechaVencimiento).getTime())) {
      throw new ErrorVencimiento('Fecha de vencimiento no válida.');
    }
    fecha = aDia(fechaVencimiento);
  }
  if (!condicion && !fecha) return { condicionPago: null, fechaVencimiento: null };
  if (!fecha) throw new ErrorVencimiento('Indique la fecha de vencimiento de la compra a crédito.');
  if (fecha < aDia(fechaEmision || diaCalendarioEC())) {
    throw new ErrorVencimiento('El vencimiento no puede ser anterior a la fecha de la compra.');
  }
  return { condicionPago: 'CREDITO', fechaVencimiento: fecha };
}

/**
 * Días transcurridos desde que la deuda venció (negativo: aún por vencer).
 * Sin vencimiento se cuenta desde la emisión, como antes.
 */
function diasVencidos({ fechaVencimiento, fechaEmision }, hoy = diaCalendarioEC()) {
  return Math.floor((aDia(hoy) - aDia(fechaVencimiento || fechaEmision)) / DIA_MS);
}

function rangoAntiguedad(compra, dias) {
  if (compra.fechaVencimiento && dias <= 0) return 'por_vencer';
  return dias <= 30 ? 'd0_30' : dias <= 60 ? 'd31_60' : dias <= 90 ? 'd61_90' : 'd91_mas';
}

module.exports = { ErrorVencimiento, vencimientoPorPlazo, resolverVencimiento, diasVencidos, rangoAntiguedad };
