// Recibo térmico ESC/POS (2026-12-22): tildes en la página PC437, hora de
// Ecuador, fecha de emisión sin "Tue Dec 22", forma de pago con nombre,
// descripción completa, clave de acceso y enlace.
const test = require('node:test');
const assert = require('node:assert');
const {
  generarRecibo, generarTicketPrueba, _interno,
} = require('../utils/impresoraEscPos');

const { codificarTexto, partirTexto, fechaTicket, fechaHoraEcuador, nombreFormaPago } = _interno;

test('codificarTexto: tildes y ñ en PC437, sin UTF-8', () => {
  assert.deepStrictEqual([...codificarTexto('ó')], [0xA2]);
  assert.deepStrictEqual([...codificarTexto('ñÑ¡¿é')], [0xA4, 0xA5, 0xAD, 0xA8, 0x82]);
  // Mayúsculas que no existen en PC437 salen sin tilde.
  assert.strictEqual(codificarTexto('ELECTRÓNICA').toString('ascii'), 'ELECTRONICA');
  // Espacio angosto de "p. m." y emojis no ensucian el ticket.
  assert.strictEqual(codificarTexto('10\u202Fp.\u00A0m. 🍲').toString('ascii'), '10 p. m. ');
});

test('partirTexto: renglones sin cortar palabras y con límite', () => {
  assert.deepStrictEqual(partirTexto('MEMORIA MICRO SD HIKVISION 128G CLASE 10', 22), ['MEMORIA MICRO SD', 'HIKVISION 128G CLASE', '10']);
  const dos = partirTexto('uno dos tres cuatro cinco seis', 10, 2);
  assert.strictEqual(dos.length, 2);
  assert.ok(dos[1].endsWith('...'));
  assert.deepStrictEqual(partirTexto('2212202601099999999900110010010000000020492660512', 42).map((l) => l.length), [42, 7]);
});

test('fechas: emisión como día y hora en Ecuador (servidor en UTC)', () => {
  assert.strictEqual(fechaTicket(new Date('2026-12-22T00:00:00Z')), '22/12/2026');
  assert.strictEqual(fechaTicket('2026-12-22'), '22/12/2026');
  const r = fechaHoraEcuador(new Date('2026-12-22T22:05:23Z'));
  assert.strictEqual(r.fecha, '22/12/2026');
  assert.strictEqual(r.horaSegundos, '17:05:23');
});

test('formas de pago del SRI con nombre', () => {
  assert.strictEqual(nombreFormaPago('01'), 'Efectivo');
  assert.strictEqual(nombreFormaPago('19'), 'Tarjeta de crédito');
  assert.strictEqual(nombreFormaPago('Transferencia'), 'Transferencia');
});

const factura = {
  tipo: 'factura',
  numeroFactura: '001-001-000000002',
  fechaEmision: new Date('2026-12-22T00:00:00Z'),
  createdAt: new Date('2026-12-22T22:05:00Z'),
  razonSocialComprador: 'CONSUMIDOR FINAL',
  identificacionComprador: '9999999999999',
  detalles: [{ descripcion: 'MEMORIA MICRO SD HIKVISION 128G CLASE 10', cantidad: 2, precioUnitario: 15.41, descuento: 0 }],
  subtotal15: '30.82', totalIva: '4.62', importeTotal: '35.44',
  pagos: [{ formaPago: '01', total: 35.44 }],
  claveAcceso: '2212202601099999999900110010010000000020492660512',
  estadoSri: 'PENDIENTE_FIRMA',
};
const emp = {
  nombreComercial: 'Comercial Ejemplo', razonSocial: 'EMPRESA DE PRUEBA S.A.',
  ruc: '0999999999001', direccion: 'Av. Principal y Sucre', ambiente: 1,
  enlacePublico: 'https://aela.example.com/comprobante?factura=001-001-000000002',
};
const texto = (buf) => buf.toString('latin1');

test('recibo de factura completo y sin afirmar autorización', () => {
  const t = texto(generarRecibo(factura, emp, 80));
  assert.ok(t.includes('Fecha: 22/12/2026  Hora: 17:05'));
  assert.ok(!t.includes('Tue'));
  assert.ok(t.includes('MEMORIA MICRO SD HIKVISION 128G CLASE 10'), 'descripción completa');
  assert.ok(t.includes('2 x $15.41'));
  assert.ok(t.includes('Subtotal 15%:'));
  assert.ok(t.includes('Efectivo') && !/Forma pago:\s+01/.test(t));
  assert.ok(t.includes('Ambiente: PRUEBAS'));
  assert.ok(t.includes('Clave de acceso:'));
  assert.ok(t.includes('Descargue su factura en:'));
  assert.ok(t.includes('Av. Principal y Sucre'));
  assert.ok(!t.includes('autorizad') && !t.includes('Autorizada'), 'pendiente: no dice que está autorizada');
  // Página de códigos PC437 al inicio y sin bytes UTF-8 de "ó" (C3 B3).
  assert.ok(generarRecibo(factura, emp, 80).includes(Buffer.from([0x1B, 0x74, 0x00])));
  assert.ok(!generarRecibo(factura, emp, 80).includes(Buffer.from([0xC3, 0xB3])));
});

test('recibo autorizado y nota de venta', () => {
  const t = texto(generarRecibo({ ...factura, estadoSri: 'AUTORIZADO', numeroAutorizacion: factura.claveAcceso }, { ...emp, ambiente: 2 }, 58));
  assert.ok(t.includes('Autorizada por el SRI'));
  assert.ok(!t.includes('PRUEBAS'));
  const nv = texto(generarRecibo({
    tipo: 'nota_venta', numeroNota: '001-001-000000010', fechaEmision: '2026-12-22',
    razonSocial: 'CONSUMIDOR FINAL', identificacion: '9999999999999',
    detalles: [{ descripcion: 'Seco de pollo', cantidad: 1, precioUnitario: 5 }],
    subtotal: '5.00', total: '5.00', formaPago: 'Transferencia',
  }, emp, 80));
  assert.ok(nv.includes('NOTA DE VENTA'));
  assert.ok(nv.includes('Transferencia'));
  assert.ok(!nv.includes('Clave de acceso'));
});

test('ticket de prueba con hora de Ecuador en 24 horas', () => {
  const t = texto(generarTicketPrueba(80));
  assert.match(t, /\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}:\d{2}/);
  assert.ok(!/[ap]\.\s?m\./.test(t));
  assert.ok(t.includes('Prueba de impresi\u00A2n'), 'ó en PC437');
});
