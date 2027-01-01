const test = require('node:test'), assert = require('node:assert/strict');
const { construirKardex, periodoKardex } = require('../utils/kardexValorizado');
const m = (id, stockAnterior, stockNuevo, costoUnitario = 2) => ({ id, stockAnterior, stockNuevo, costoUnitario, tipo: 'PRUEBA', createdAt: new Date(`2027-01-0${id}T15:00:00Z`) });
test('Kardex acumula costos registrados sin inventar un método de valoración', () => {
  const k = construirKardex([m(1, 0, 10), m(2, 10, 8), m(3, 8, 9)]);
  assert.equal(k.filas[0].valorEntrada, '20.00'); assert.equal(k.filas[1].valorSalida, '4.00'); assert.equal(k.cierre.valor, '18.00'); assert.equal(k.cierre.stock, 9);
});
test('apertura y costos desconocidos quedan sin valorar; se detectan huecos de stock', () => {
  assert.equal(construirKardex([m(1, 5, 10)]).cierre.valor, null);
  assert.equal(construirKardex([m(1, 0, 10, null)]).cierre.valor, null);
  assert.equal(construirKardex([m(1, 0, 10), m(2, 9, 8)]).cierre.valor, null);
});
test('apertura del período usa movimientos anteriores y fecha horaria de Ecuador', () => {
  const p = periodoKardex({ desde: '2027-01-02', hasta: '2027-01-02' });
  assert.equal(p.desde.toISOString(), '2027-01-02T05:00:00.000Z');
  const k = construirKardex([m(1, 0, 10), m(2, 10, 8)], p); assert.equal(k.apertura.valor, '20.00'); assert.equal(k.filas.length, 1); assert.equal(k.cierre.valor, '16.00');
});
