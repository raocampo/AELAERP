const test = require('node:test');
const assert = require('node:assert/strict');
const { cobradaAlEmitir } = require('../utils/cuentasPorCobrar');

const pagada = (...pagos) => cobradaAlEmitir({ pagos, origenRegistro: 'MANUAL' });

test('efectivo, tarjeta, aplicación y cheque se dan por pagados', () => {
  for (const uid of ['01', '16', '19', 'APP', 'CHQ']) assert.equal(pagada({ uid }), true, uid);
});

test('forma 20 y transferencia solo se dan por pagadas con cuenta bancaria', () => {
  for (const pago of [{ uid: '20', formaPago: '20' }, { formaPago: '20' }, { uid: 'TRF', formaPago: '20' }]) {
    assert.equal(pagada(pago), false);
    assert.equal(pagada({ ...pago, bancoId: 3 }), true);
  }
});

test('si una parte queda sin respaldo, la factura sigue por cobrar', () => {
  assert.equal(pagada({ uid: '01' }, { uid: '20', formaPago: '20' }), false);
});
