// ====================================
// utils/anulacionFactura.js — Anulación de facturas autorizadas por el SRI
// ====================================
// Norma: Resolución NAC-DGERCGC25-00000014 (R.O. 3er Supl. 70, 30-jun-2025),
// reformada por la NAC-DGERCGC25-00000017 (R.O. 3er Supl. 92, 30-jul-2025):
//
// - Art. 2: un comprobante de venta electrónico se anula EN LÍNEA (portal del
//   SRI o Facturador SRI) o MEDIANTE NOTA DE CRÉDITO. El SRI no ofrece un
//   servicio web de anulación: la anulación en línea la hace el emisor en el
//   portal; AELA solo puede registrarla y pedir su confirmación.
// - Art. 3: en línea, hasta el día 7 del mes siguiente al de la emisión; si
//   cae en día de descanso o feriado, hasta el siguiente día hábil (aquí se
//   extiende por sábados y domingos; los feriados no se conocen). Después,
//   solo con nota de crédito. Las facturas a "consumidor final" no se anulan
//   ni admiten nota de crédito (desde el 01-ene-2026).
// - Art. 4: las facturas NO requieren aceptación del receptor (sí las notas
//   de crédito, de débito y las retenciones: 5 días hábiles).
//
// La nota de crédito NO anula la factura ante el SRI: la factura sigue
// vigente y la nota de crédito es otro comprobante que la compensa. Por eso
// una factura "anulada con nota de crédito" se sigue declarando como venta
// (F104/ATS) y la nota de crédito se declara en el mes en que se emitió.
//
// Modos de anulación guardados en facturas.anulacionModo:
const MODOS_ANULACION = {
  NO_AUTORIZADA: 'NO_AUTORIZADA', // nunca autorizada: solo se anula en AELA
  NOTA_CREDITO: 'NOTA_CREDITO',   // vigente en el SRI, compensada con NC
  SRI_PENDIENTE: 'SRI_PENDIENTE', // el usuario debe anularla en el portal del SRI
  SRI: 'SRI',                     // anulada en el portal del SRI (confirmado)
};

const MS_DIA = 86400000;
const OFFSET_EC = 5 * 3600000; // Ecuador continental: UTC-5, sin horario de verano

// Fecha (año, mes 0-11, día) de la emisión en Ecuador.
function fechaEmisionEC(fechaEmision) {
  if (typeof fechaEmision === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(fechaEmision)) {
    const [y, m, d] = fechaEmision.split('-').map(Number);
    return { y, m: m - 1, d };
  }
  const t = new Date(fechaEmision).getTime();
  if (Number.isNaN(t)) return null;
  const ec = new Date(t - OFFSET_EC);
  return { y: ec.getUTCFullYear(), m: ec.getUTCMonth(), d: ec.getUTCDate() };
}

/**
 * Último día para anular en línea en el SRI: día 7 del mes siguiente, o el
 * lunes siguiente si cae en sábado o domingo.
 * @returns {{ fecha: string, limite: Date } | null} fecha AAAA-MM-DD y el
 *   instante (exclusivo) en que vence: 00:00 de Ecuador del día siguiente.
 */
function fechaLimiteAnulacionSri(fechaEmision) {
  const fe = fechaEmisionEC(fechaEmision);
  if (!fe) return null;
  let dia = new Date(Date.UTC(fe.y, fe.m + 1, 7));
  while ([0, 6].includes(dia.getUTCDay())) dia = new Date(dia.getTime() + MS_DIA);
  return {
    fecha: dia.toISOString().slice(0, 10),
    limite: new Date(dia.getTime() + MS_DIA + OFFSET_EC),
  };
}

/** true cuando ya no se puede anular en línea: solo queda la nota de crédito. */
function requiereNCAutomaticaPorVentana(fechaEmision, fechaActual = new Date()) {
  const l = fechaLimiteAnulacionSri(fechaEmision);
  if (!l) return true;
  return new Date(fechaActual).getTime() >= l.limite.getTime();
}

module.exports = { MODOS_ANULACION, fechaLimiteAnulacionSri, requiereNCAutomaticaPorVentana };
