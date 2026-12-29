// ====================================
// Ventas a crédito. El SRI no tiene un código de forma de pago «crédito»: se
// declara con la forma de pago (20) más <plazo> y <unidadTiempo>. Aquí se
// valida la venta y se arman los campos que salen impresos en el comprobante.
// ====================================
const { categoriaFormaPago } = require('./formasPago');

const UNIDADES = ['dias', 'meses', 'años'];
const CONDICIONES_MAX = 300; // límite de un <campoAdicional>

const esPagoCredito = (pago) => categoriaFormaPago(pago) === 'CREDITO';

const errorCredito = (mensaje) => Object.assign(new Error(mensaje), { status: 400 });

/** Fecha de vencimiento ('AAAA-MM-DD') a partir de la de emisión y el plazo. */
function fechaVencimiento(fechaEmision, plazo, unidadTiempo) {
  const [a, m, d] = String(fechaEmision).slice(0, 10).split('-').map(Number);
  if (unidadTiempo === 'dias') return new Date(Date.UTC(a, m - 1, d + plazo)).toISOString().slice(0, 10);
  const meses = unidadTiempo === 'años' ? plazo * 12 : plazo;
  // 31 de enero + 1 mes = último día de febrero, no 3 de marzo.
  const ultimoDia = new Date(Date.UTC(a, m - 1 + meses + 1, 0)).getUTCDate();
  return new Date(Date.UTC(a, m - 1 + meses, Math.min(d, ultimoDia))).toISOString().slice(0, 10);
}

const formatoFecha = (iso) => iso.split('-').reverse().join('/');

/**
 * Valida una venta a crédito y devuelve sus <campoAdicional>.
 * Sin pagos a crédito devuelve [] y la factura queda igual que siempre.
 */
function camposCredito({ pagos, identificacionComprador, tipoIdentificacionComprador, condiciones, fechaEmision }) {
  const lista = Array.isArray(pagos) ? pagos : [];
  const credito = lista.find(esPagoCredito);
  if (!credito) return [];

  if (lista.length > 1) {
    throw errorCredito('Una venta a crédito va como única forma de pago. Registre los abonos en Cuentas por Cobrar.');
  }
  if (tipoIdentificacionComprador === '07' || /^9{13}$/.test(String(identificacionComprador || ''))) {
    throw errorCredito('No se puede vender a crédito a Consumidor Final: identifique al cliente.');
  }
  const plazo = Number(credito.plazo);
  const unidad = credito.unidadTiempo || 'dias';
  if (!Number.isInteger(plazo) || plazo <= 0 || plazo > 3650 || !UNIDADES.includes(unidad)) {
    throw errorCredito('Indique el plazo del crédito (un número entero mayor a cero, en días, meses o años).');
  }
  const texto = String(condiciones || '').replace(/\s+/g, ' ').trim();
  if (texto.length > CONDICIONES_MAX) {
    throw errorCredito(`Las condiciones de crédito admiten hasta ${CONDICIONES_MAX} caracteres.`);
  }

  return [
    { nombre: 'Forma de venta', valor: `Crédito a ${plazo} ${unidad}` },
    { nombre: 'Fecha de vencimiento', valor: formatoFecha(fechaVencimiento(fechaEmision, plazo, unidad)) },
    ...(texto ? [{ nombre: 'Condiciones de crédito', valor: texto }] : []),
  ];
}

/** Plazo y vencimiento de una factura guardada, o null si no fue a crédito. */
function datosCredito(factura) {
  const pago = (Array.isArray(factura?.pagos) ? factura.pagos : []).find(esPagoCredito);
  if (!pago || !factura.fechaEmision) return null;
  const plazo = Number(pago.plazo) || 0;
  const unidadTiempo = pago.unidadTiempo || 'dias';
  const emision = new Date(factura.fechaEmision).toISOString().slice(0, 10);
  return { plazo, unidadTiempo, vence: fechaVencimiento(emision, plazo, unidadTiempo) };
}

module.exports = { esPagoCredito, camposCredito, datosCredito, fechaVencimiento, CONDICIONES_MAX };
