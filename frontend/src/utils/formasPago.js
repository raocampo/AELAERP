// Espejo de backend/utils/formasPago.js — solo se usa para decidir cuándo
// mostrar el selector de banco en la UI; la validación real vive en el backend.
export function categoriaFormaPago({ uid, formaPago } = {}) {
  const clave = String(uid ?? formaPago ?? '').trim().toLowerCase();
  if (['trf', 'transferencia'].includes(clave)) return 'TRANSFERENCIA';
  if (['16', '19', 'tarjeta débito', 'tarjeta crédito', 'tarjeta'].includes(clave)) return 'TARJETA';
  if (['app', 'app móvil', 'aplicaciones (ahorita/de una)', '17'].includes(clave)) return 'APP';
  if (['chq', 'cheque'].includes(clave)) return 'CHEQUE';
  if (['cre', 'crédito', 'credito'].includes(clave)) return 'CREDITO';
  if (['15', 'ti', 'ant', 'anticipo', 'compensación de deudas', 'compensacion'].includes(clave)) return 'COMPENSACION';
  // "Otros con utilización del sistema financiero" (SRI 20 genérico): no es
  // efectivo pero es ambiguo — no se fuerza cuenta bancaria ni movimiento en
  // Bancos (puede ser cheque, transferencia o depósito directo).
  if (['20', 'otros con utilización del sistema financiero'].includes(clave)) return 'OTRO_FINANCIERO';
  return 'EFECTIVO';
}

const REQUIERE_BANCO = new Set(['TRANSFERENCIA', 'TARJETA', 'APP']);

export const requiereBanco = (pago) => REQUIERE_BANCO.has(categoriaFormaPago(pago));
export const esEfectivo = (pago) => categoriaFormaPago(pago) === 'EFECTIVO';

// Nombre legible de una forma de pago guardada en la factura (código SRI o
// uid interno), para no mostrar «01» o «20» al usuario.
const NOMBRES_POR_UID = { TRF: 'Transferencia', CHQ: 'Cheque', APP: 'App móvil (De Una, Ahorita…)', TI: 'Saldo a favor (compensación)', ANT: 'Anticipo (compensación)', CRE: 'Crédito' };
const NOMBRES_POR_CODIGO = {
  '01': 'Efectivo',
  15: 'Compensación de deudas',
  16: 'Tarjeta de débito',
  17: 'Dinero electrónico / app móvil',
  18: 'Tarjeta prepago',
  19: 'Tarjeta de crédito',
  20: 'Otros con utilización del sistema financiero',
  21: 'Endoso de títulos',
};
export function nombreFormaPago({ uid, formaPago } = {}) {
  const porUid = NOMBRES_POR_UID[String(uid ?? '').toUpperCase()];
  if (porUid) return porUid;
  const codigo = String(formaPago ?? uid ?? '').trim();
  const porCodigo = NOMBRES_POR_CODIGO[codigo] || NOMBRES_POR_CODIGO[codigo.padStart(2, '0')];
  return porCodigo || codigo || 'Sin especificar';
}
