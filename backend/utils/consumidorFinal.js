// Tope de venta a consumidor final: aplica a facturas y notas de venta.
// Sobre este valor hay que identificar al comprador.
const LIMITE_CONSUMIDOR_FINAL = 50;
const IDENTIFICACION_CONSUMIDOR_FINAL = '9999999999999';

const esConsumidorFinal = (tipo, identificacion) =>
  tipo === '07' || String(identificacion || '').trim() === IDENTIFICACION_CONSUMIDOR_FINAL;

const superaTope = (tipo, identificacion, total) =>
  esConsumidorFinal(tipo, identificacion) && Math.round(Number(total) * 100) > LIMITE_CONSUMIDOR_FINAL * 100;

const mensajeTope = (total) =>
  `El total ($${Number(total).toFixed(2)}) supera los $${LIMITE_CONSUMIDOR_FINAL.toFixed(2)} permitidos a consumidor final. Ingrese la cédula o el RUC del cliente.`;

/** Total con IVA y propina de las líneas de una factura. */
const totalFactura = (detalles, propina = 0) => detalles.reduce((acc, d) => {
  const base = (parseFloat(d.cantidad) || 0) * (parseFloat(d.precioUnitario) || 0)
    - Math.max(0, parseFloat(d.descuento) || 0);
  return acc + base * (1 + (parseFloat(d.ivaPorcentaje) || 0) / 100);
}, parseFloat(propina) || 0);

module.exports = { LIMITE_CONSUMIDOR_FINAL, esConsumidorFinal, superaTope, mensajeTope, totalFactura };
