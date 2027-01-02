const test = require('node:test');
const assert = require('node:assert/strict');
const { resolverVencimiento, diasVencidos, rangoAntiguedad } = require('../utils/vencimientoCompra');

const dia = (f) => f && f.toISOString().slice(0, 10);

test('sin datos ni plazo la compra queda como antes', () => {
  assert.deepEqual(resolverVencimiento({ fechaEmision: '2027-01-10', pagos: [{ plazo: null }] }), { condicionPago: null, fechaVencimiento: null });
});

test('el plazo del XML propone el vencimiento, en días o meses', () => {
  const dias = resolverVencimiento({ fechaEmision: '2027-01-10', pagos: [{ plazo: 30, unidadTiempo: 'dias' }] });
  assert.equal(dias.condicionPago, 'CREDITO');
  assert.equal(dia(dias.fechaVencimiento), '2027-02-09');
  assert.equal(dia(resolverVencimiento({ fechaEmision: '2027-01-10', pagos: [{ plazo: 2, unidadTiempo: 'meses' }] }).fechaVencimiento), '2027-03-10');
});

test('contado no lleva vencimiento y la fecha escrita manda sobre el plazo', () => {
  assert.equal(resolverVencimiento({ condicionPago: 'contado', pagos: [{ plazo: 30 }], fechaEmision: '2027-01-10' }).fechaVencimiento, null);
  assert.equal(dia(resolverVencimiento({ condicionPago: 'CREDITO', fechaVencimiento: '2027-01-20', pagos: [{ plazo: 30 }], fechaEmision: '2027-01-10' }).fechaVencimiento), '2027-01-20');
});

test('rechaza crédito sin fecha y vencimientos anteriores a la compra', () => {
  assert.throws(() => resolverVencimiento({ condicionPago: 'CREDITO', fechaEmision: '2027-01-10' }), /fecha de vencimiento/);
  assert.throws(() => resolverVencimiento({ condicionPago: 'CREDITO', fechaVencimiento: '2027-01-01', fechaEmision: '2027-01-10' }), /anterior/);
});

test('la antigüedad cuenta desde el vencimiento cuando existe', () => {
  const conPlazo = { fechaEmision: '2027-01-01', fechaVencimiento: '2027-03-01' };
  assert.equal(rangoAntiguedad(conPlazo, diasVencidos(conPlazo, '2027-02-15')), 'por_vencer');
  assert.equal(diasVencidos(conPlazo, '2027-03-11'), 10);
  const sinPlazo = { fechaEmision: '2027-01-01' };
  assert.equal(rangoAntiguedad(sinPlazo, diasVencidos(sinPlazo, '2027-02-15')), 'd31_60');
});
