const test = require('node:test'), assert = require('node:assert/strict');
const { contarArqueo, prepararArqueo } = require('../utils/arqueoCaja');
test('cuenta billetes y monedas en centavos, distinguiendo ambas piezas de un dólar', () => {
  assert.equal(contarArqueo({ billete10: 1, billete1: 1, moneda50: 1 }).centavos, 1150);
  assert.equal(contarArqueo({ billete1: 1, moneda1: 1, moneda1centavo: 3 }).centavos, 203);
  for (const d of [{ moneda50: -1 }, { billete10: 1.5 }, { billete10: '1' }, { inventado: 1 }, []]) assert.throws(() => contarArqueo(d));
});
test('la diferencia se calcula en centavos y no exige explicación al contar a ciegas', () => {
  const resultado = prepararArqueo({ detalle: { billete10: 1 }, esperado: 10.01, usuarioId: 1 });
  assert.equal(resultado.diferencia, -0.01); assert.equal(resultado.estado, 'CERRADA_DIFERENCIA');
});
