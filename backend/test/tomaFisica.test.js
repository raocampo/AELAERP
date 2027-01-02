const test = require('node:test');
const assert = require('node:assert/strict');
const { diferencia, valorizar } = require('../utils/tomaFisica');

test('lo no contado no tiene diferencia; cero sí es un conteo', () => {
  assert.equal(diferencia({ contado: null, esperado: null }), null);
  assert.equal(diferencia({ contado: 0, esperado: 3 }), -3);
  assert.equal(diferencia({ contado: '2.5', esperado: '2' }), 0.5);
});

test('sobrantes y faltantes se valoran por separado al costo', () => {
  assert.deepEqual(valorizar([
    { contado: 8, esperado: 10, costoUnitario: 1.25 },
    { contado: 5, esperado: 4, costoUnitario: 3 },
    { contado: null, esperado: null, costoUnitario: 100 },
  ]), { sobrante: 3, faltante: 2.5 });
});
