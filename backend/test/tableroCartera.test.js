const test = require('node:test');
const assert = require('node:assert/strict');
const { resumirCartera } = require('../utils/tableroCartera');

test('separa vencido, por vencer y sin plazo contra el vencimiento', () => {
  const f = (saldo, vence, identificacion = 'A') => ({ saldo, vence, identificacion, cliente: identificacion });
  const r = resumirCartera([
    f(10, '2026-12-31'), f(20, '2026-11-01'), f(5, '2026-09-01', 'B'), f(7, '2027-01-01'), f(8, '2027-01-09'), f(3, null, 'B'), f(0, '2020-01-01'),
  ], '2027-01-01');
  assert.deepEqual([r.total, r.vencido, r.porVencer, r.sinPlazo], [53, 35, 15, 3]);
  assert.deepEqual(r.tramos, { vencido: { d1_30: 10, d31_60: 0, d61_90: 20, d91_mas: 5 }, porVencer: { semana: 7, despues: 8 } });
  assert.deepEqual(r.clientes.map((c) => [c.identificacion, c.vencido, c.total, c.facturas]), [['A', 30, 45, 4], ['B', 5, 8, 2]]);
});
