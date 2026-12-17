const test = require('node:test');
const assert = require('node:assert/strict');
const { categoriaFormaPago, requiereBanco, esEfectivo } = require('../utils/formasPago');
const { validarPagosConBanco, desglosarEfectivoBanco } = require('../utils/pagosVenta');

test('categoriaFormaPago clasifica los 4 vocabularios reales del sistema', () => {
  // POS-factura / FormFactura: uid interno antes de convertir a sriCodigo
  assert.equal(categoriaFormaPago({ uid: 'TRF' }), 'TRANSFERENCIA');
  assert.equal(categoriaFormaPago({ uid: 'CHQ' }), 'CHEQUE');
  assert.equal(categoriaFormaPago({ uid: 'APP' }), 'APP');
  assert.equal(categoriaFormaPago({ uid: '16' }), 'TARJETA');
  assert.equal(categoriaFormaPago({ uid: '19' }), 'TARJETA');
  assert.equal(categoriaFormaPago({ uid: '01' }), 'EFECTIVO');
  // FormFactura uid '20' ("Otros con utilización del sistema financiero"):
  // genérico y ambiguo — no es efectivo pero NO exige cuenta bancaria.
  assert.equal(categoriaFormaPago({ uid: '20' }), 'OTRO_FINANCIERO');
  assert.equal(requiereBanco({ uid: '20' }), false);
  assert.equal(esEfectivo({ uid: '20' }), false);
  // Notas de venta (POS y FormNotaVenta): label humano, sin uid
  assert.equal(categoriaFormaPago({ formaPago: 'Transferencia' }), 'TRANSFERENCIA');
  assert.equal(categoriaFormaPago({ formaPago: 'Cheque' }), 'CHEQUE');
  assert.equal(categoriaFormaPago({ formaPago: 'Tarjeta débito' }), 'TARJETA');
  assert.equal(categoriaFormaPago({ formaPago: 'App Móvil' }), 'APP');
  assert.equal(categoriaFormaPago({ formaPago: 'Efectivo' }), 'EFECTIVO');
  // valor no reconocido: fail-safe a EFECTIVO (no exige banco)
  assert.equal(categoriaFormaPago({ formaPago: 'Contra Entrega' }), 'EFECTIVO');
});

test('la colisión de sriCodigo "20" entre Transferencia y Cheque se resuelve por uid', () => {
  // Ambos comparten formaPago SRI '20' en el payload real que llega al
  // backend — sin el uid serían indistinguibles.
  assert.equal(categoriaFormaPago({ formaPago: '20', uid: 'TRF' }), 'TRANSFERENCIA');
  assert.equal(categoriaFormaPago({ formaPago: '20', uid: 'CHQ' }), 'CHEQUE');
  assert.equal(requiereBanco({ formaPago: '20', uid: 'TRF' }), true);
  assert.equal(requiereBanco({ formaPago: '20', uid: 'CHQ' }), false);
});

test('requiereBanco es true solo para transferencia/tarjeta/app', () => {
  assert.equal(requiereBanco({ uid: 'TRF' }), true);
  assert.equal(requiereBanco({ uid: '19' }), true);
  assert.equal(requiereBanco({ uid: 'APP' }), true);
  assert.equal(requiereBanco({ uid: 'CHQ' }), false);
  assert.equal(requiereBanco({ uid: '01' }), false);
});

test('esEfectivo es true solo para efectivo', () => {
  assert.equal(esEfectivo({ uid: '01' }), true);
  assert.equal(esEfectivo({ formaPago: 'Efectivo' }), true);
  assert.equal(esEfectivo({ uid: 'TRF' }), false);
  assert.equal(esEfectivo({ uid: 'CHQ' }), false);
});

test('validarPagosConBanco no rechaza efectivo, cheque ni "Otros SRI 20" sin bancoId', () => {
  assert.doesNotThrow(() => validarPagosConBanco([
    { formaPago: 'Efectivo', total: 50 },
    { uid: 'CHQ', formaPago: '20', total: 30 },
    { uid: '20', formaPago: '20', total: 20 }, // "Otros con utilización del sistema financiero"
  ]));
});

test('validarPagosConBanco rechaza transferencia/tarjeta/app sin bancoId', () => {
  assert.throws(() => validarPagosConBanco([{ uid: 'TRF', formaPago: '20', total: 100 }]), /cuenta bancaria/);
  assert.throws(() => validarPagosConBanco([{ formaPago: 'Tarjeta débito', total: 100 }]), /cuenta bancaria/);
  assert.throws(() => validarPagosConBanco([{ formaPago: 'App Móvil', total: 100 }]), /cuenta bancaria/);
});

test('validarPagosConBanco pasa cuando la transferencia sí trae bancoId', () => {
  assert.doesNotThrow(() => validarPagosConBanco([{ uid: 'TRF', formaPago: '20', total: 100, bancoId: 3 }]));
});

test('desglosarEfectivoBanco reparte una factura con pagos mixtos (efectivo + transferencia)', () => {
  const factura = {
    importeTotal: 100,
    pagos: [
      { formaPago: '01', uid: '01', total: 30 },
      { formaPago: '20', uid: 'TRF', total: 70, bancoId: 3 },
    ],
  };
  const r = desglosarEfectivoBanco(factura);
  assert.equal(r.efectivo, 30);
  assert.equal(r.banco, 70);
});

test('desglosarEfectivoBanco cae al pago único cuando pagos es null (nota de venta simple)', () => {
  const notaEfectivo = { total: 50, formaPago: 'Efectivo', pagos: null };
  assert.deepEqual(desglosarEfectivoBanco(notaEfectivo), { efectivo: 50, banco: 0 });

  const notaTransferencia = { total: 80, formaPago: 'Transferencia', pagos: null };
  assert.deepEqual(desglosarEfectivoBanco(notaTransferencia), { efectivo: 0, banco: 80 });
});

test('FORMA_PAGO_DESC sigue la Tabla 24 oficial del SRI (texto del RIDE)', () => {
  const { FORMA_PAGO_DESC, etiquetaPago } = require('../utils/formasPago');
  assert.deepEqual(Object.keys(FORMA_PAGO_DESC).sort(), ['01', '15', '16', '17', '18', '19', '20', '21']);
  assert.match(FORMA_PAGO_DESC['01'], /SIN UTILIZACIÓN DEL SISTEMA FINANCIERO/);
  assert.match(FORMA_PAGO_DESC['16'], /TARJETA DE DÉBITO/);
  assert.match(FORMA_PAGO_DESC['17'], /DINERO ELECTRÓNICO/);
  assert.match(FORMA_PAGO_DESC['18'], /TARJETA PREPAGO/);
  assert.match(FORMA_PAGO_DESC['19'], /TARJETA DE CRÉDITO/);
  for (const [cod, txt] of Object.entries(FORMA_PAGO_DESC)) assert.ok(txt.startsWith(cod + ' - '), txt);
  // El recibo POS mantiene sus etiquetas cortas
  assert.equal(etiquetaPago({ uid: '19' }), 'Tarjeta crédito');
  assert.equal(etiquetaPago({ formaPago: '18' }), '18 - TARJETA PREPAGO');
});
