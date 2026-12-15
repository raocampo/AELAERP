// ============================================================
// fecha.js — Utilidades de fecha para AELA ERP
//
// PROBLEMA: new Date("2026-05-21") parsea como UTC medianoche.
// En Ecuador (UTC-5) eso se convierte en "2026-05-20 19:00" → muestra el día anterior.
//
// SOLUCIÓN: Para strings de solo fecha (YYYY-MM-DD), construir con
// new Date(y, m-1, d) que usa la hora local del navegador.
// ============================================================

import { format as fnsFormat } from 'date-fns';
import { es } from 'date-fns/locale';

/**
 * Parsea una fecha evitando el desfase UTC.
 * - "2026-05-21"                → new Date(2026, 4, 21) [local midnight]
 * - "2026-05-21T14:30:00.000Z"  → new Date(...) normal [tiene zona incluida]
 * @param {string|Date|null} fecha
 * @returns {Date}
 */
export function parseFechaLocal(fecha) {
  if (!fecha) return new Date();
  if (fecha instanceof Date) return fecha;
  const s = String(fecha).trim();
  // Solo fecha sin hora: YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const [y, m, d] = s.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  // ISO con hora (ej: "2026-06-01T00:00:00.000Z" que devuelve Prisma para DateTime):
  // extraemos solo la parte de fecha y usamos hora local para evitar el desfase UTC→Ecuador.
  const isoDate = /^(\d{4})-(\d{2})-(\d{2})T/.exec(s);
  if (isoDate) {
    return new Date(Number(isoDate[1]), Number(isoDate[2]) - 1, Number(isoDate[3]));
  }
  return new Date(s);
}

/**
 * Formatea una fecha como dd/MM/yyyy evitando desfase UTC.
 * @param {string|Date|null} fecha
 * @param {string} fallback  Texto cuando fecha es inválida
 */
export function formatFechaCorta(fecha, fallback = '—') {
  if (!fecha) return fallback;
  try {
    const d = parseFechaLocal(fecha);
    if (Number.isNaN(d.getTime())) return fallback;
    return fnsFormat(d, 'dd/MM/yyyy');
  } catch {
    return fallback;
  }
}

/**
 * Formatea una fecha como "dd de MMMM de yyyy" en español.
 * Ej: "21 de mayo de 2026"
 */
export function formatFechaLarga(fecha, fallback = '—') {
  if (!fecha) return fallback;
  try {
    const d = parseFechaLocal(fecha);
    if (Number.isNaN(d.getTime())) return fallback;
    return fnsFormat(d, "dd 'de' MMMM 'de' yyyy", { locale: es });
  } catch {
    return fallback;
  }
}

/**
 * Formatea fecha+hora como dd/MM/yyyy HH:mm.
 * Para timestamps ISO completos (con zona incluida) es correcto usar new Date() directamente.
 */
export function formatFechaHora(fecha, fallback = '—') {
  if (!fecha) return fallback;
  try {
    const d = new Date(fecha); // timestamps ISO tienen zona → OK
    if (Number.isNaN(d.getTime())) return fallback;
    return fnsFormat(d, 'dd/MM/yyyy HH:mm');
  } catch {
    return fallback;
  }
}

/**
 * Devuelve hoy ± N días como string YYYY-MM-DD, en hora local del navegador
 * (nunca UTC — ver cabecera del archivo).
 */
export function fechaLocalOffset(diasOffset = 0) {
  const d = new Date();
  d.setDate(d.getDate() + diasOffset);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
}

/**
 * Devuelve la fecha de hoy como string YYYY-MM-DD (hora local).
 */
export function hoyLocal() {
  return fechaLocalOffset(0);
}

/**
 * Último día para anular una factura autorizada en el portal del SRI: día 7
 * del mes siguiente a la emisión, o el lunes siguiente si cae en fin de
 * semana (Res. NAC-DGERCGC25-00000014, reformada por la -00000017). Mismo
 * criterio que backend/utils/anulacionFactura.js — mantener ambos en sync.
 * @returns {string|null} AAAA-MM-DD
 */
export function fechaLimiteAnulacionSri(fechaEmision) {
  const fe = parseFechaLocal(fechaEmision);
  if (Number.isNaN(fe.getTime())) return null;
  const dia = new Date(fe.getFullYear(), fe.getMonth() + 1, 7);
  while (dia.getDay() === 0 || dia.getDay() === 6) dia.setDate(dia.getDate() + 1);
  const p = (n) => String(n).padStart(2, '0');
  return `${dia.getFullYear()}-${p(dia.getMonth() + 1)}-${p(dia.getDate())}`;
}

/** true cuando ya no se puede anular en el SRI: solo queda la nota de crédito. */
export function ventanaLibreAnulacionVencida(fechaEmision, fechaActual = new Date()) {
  const limite = fechaLimiteAnulacionSri(fechaEmision);
  if (!limite) return true;
  const [y, m, d] = limite.split('-').map(Number);
  return new Date(fechaActual) >= new Date(y, m - 1, d + 1);
}

/**
 * Convierte cualquier valor de fecha a string YYYY-MM-DD (hora local).
 * Útil para inputs tipo "date".
 */
export function toInputFecha(fecha, fallback = '') {
  if (!fecha) return fallback;
  try {
    const d = parseFechaLocal(fecha);
    if (Number.isNaN(d.getTime())) return fallback;
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${dd}`;
  } catch {
    return fallback;
  }
}
