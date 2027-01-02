// Categoriza cualquier combinación {uid, formaPago} que puedan mandar los
// distintos formularios de venta (POS, FormFactura, FormNotaVenta), sin
// tocar sus vocabularios originales (algunos van tal cual al XML del SRI).
function categoriaFormaPago({ uid, formaPago } = {}) {
  const clave = String(uid ?? formaPago ?? '').trim().toLowerCase();
  if (['trf', 'transferencia'].includes(clave)) return 'TRANSFERENCIA';
  if (['16', '19', 'tarjeta débito', 'tarjeta crédito', 'tarjeta'].includes(clave)) return 'TARJETA';
  if (['app', 'app móvil', 'aplicaciones (ahorita/de una)', '17'].includes(clave)) return 'APP';
  if (['chq', 'cheque'].includes(clave)) return 'CHEQUE';
  // Venta a crédito: no entra dinero hoy; se cobra por Cuentas por Cobrar.
  if (['cre', 'crédito', 'credito'].includes(clave)) return 'CREDITO';
  // Compensación de deudas (SRI 15) — p. ej. el valor de un equipo recibido
  // en trade-in (uid 'TI', módulo Equipos). No entra dinero: ni caja ni banco.
  if (['15', 'ti', 'ant', 'anticipo', 'compensación de deudas', 'compensacion'].includes(clave)) return 'COMPENSACION';
  // "Otros con utilización del sistema financiero" (código SRI 20 genérico):
  // NO es efectivo, pero es demasiado ambiguo para exigir una cuenta bancaria
  // concreta — puede ser cheque, transferencia o depósito directo. Se registra
  // como pago no-efectivo pero sin forzar cuenta ni movimiento en Bancos.
  if (['20', 'otros con utilización del sistema financiero'].includes(clave)) return 'OTRO_FINANCIERO';
  return 'EFECTIVO'; // '01', 'efectivo', y cualquier valor no reconocido caen aquí (fail-safe: no exige banco)
}

const REQUIERE_BANCO = new Set(['TRANSFERENCIA', 'TARJETA', 'APP']);

const requiereBanco = (pago) => REQUIERE_BANCO.has(categoriaFormaPago(pago));
const esEfectivo = (pago) => categoriaFormaPago(pago) === 'EFECTIVO';

// Descripción oficial del catálogo SRI de formas de pago (Tabla 24 de la
// Ficha Técnica de comprobantes electrónicos), usada tal cual en el RIDE, que
// debe mostrar "código - DESCRIPCIÓN". Corregido 2026-12-17: antes 16/17/18/19
// estaban corridos (16 decía crédito, 19 prepago) y 01 decía "EFECTIVO".
const FORMA_PAGO_DESC = {
  '01': '01 - SIN UTILIZACIÓN DEL SISTEMA FINANCIERO',
  '15': '15 - COMPENSACIÓN DE DEUDAS',
  '16': '16 - TARJETA DE DÉBITO',
  '17': '17 - DINERO ELECTRÓNICO',
  '18': '18 - TARJETA PREPAGO',
  '19': '19 - TARJETA DE CRÉDITO',
  '20': '20 - OTROS CON UTILIZACIÓN DEL SISTEMA FINANCIERO',
  '21': '21 - ENDOSO DE TÍTULOS',
};

// Etiqueta corta y amigable para el recibo POS (no el RIDE formal) — usa el
// `uid` original del formulario cuando existe (el código SRI por sí solo no
// distingue transferencia de cheque: ambos se guardan como "20"), y si no,
// cae a la descripción oficial o al valor recibido tal cual (las notas de
// venta ya guardan texto plano como "Efectivo"/"Transferencia").
const ETIQUETAS_CORTAS = {
  '01': 'Efectivo', '16': 'Tarjeta débito', '19': 'Tarjeta crédito',
  '17': 'App (Ahorita/De Una)', TRF: 'Transferencia / Depósito', CHQ: 'Cheque',
  APP: 'App (Ahorita/De Una)', CRE: 'Crédito', '15': 'Compensación de deudas', TI: 'Equipo recibido (trade-in)',
};

function etiquetaPago(pago) {
  const clave = String(pago?.uid ?? pago?.formaPago ?? '').trim();
  if (!clave) return 'Efectivo';
  return ETIQUETAS_CORTAS[clave] || FORMA_PAGO_DESC[clave] || clave;
}

module.exports = { categoriaFormaPago, requiereBanco, esEfectivo, FORMA_PAGO_DESC, etiquetaPago };
