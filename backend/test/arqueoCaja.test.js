const test = require('node:test'), assert = require('node:assert/strict');
const { contarArqueo, prepararArqueo, iniciarArqueo, registrarRecuento } = require('../utils/arqueoCaja');
test('cuenta billetes y monedas en centavos, distinguiendo ambas piezas de un dólar', () => {
  assert.equal(contarArqueo({ billete10: 1, billete1: 1, moneda50: 1 }).centavos, 1150);
  assert.equal(contarArqueo({ billete1: 1, moneda1: 1, moneda1centavo: 3 }).centavos, 203);
  for (const d of [{ moneda50: -1 }, { billete10: 1.5 }, { billete10: '1' }, { inventado: 1 }, []]) assert.throws(() => contarArqueo(d));
});
test('cualquier centavo de diferencia exige observación y actor', () => {
  assert.throws(() => prepararArqueo({ detalle: { billete10: 1 }, esperado: 10.01, usuarioId: 1 }));
  const resultado = prepararArqueo({ detalle: { billete10: 1 }, esperado: 10.01, usuarioId: 1, observacion: 'Revisar movimiento ficticio' });
  assert.equal(resultado.diferencia, -0.01); assert.equal(resultado.estado, 'CERRADA_DIFERENCIA');
});
test('un recuento no borra ni cambia el conteo original', () => {
  const original = iniciarArqueo({ detalle: { billete10: 1 }, esperado: 11, usuarioId: 1, observacion: 'Falta una moneda' });
  const copia = JSON.stringify(original);
  const nuevo = registrarRecuento(original, { detalle: { billete10: 1, moneda1: 1 }, esperado: 11, usuarioId: 2, observacion: 'Moneda encontrada' });
  assert.equal(JSON.stringify(original), copia); assert.deepEqual(nuevo.original, original.original); assert.equal(nuevo.revisiones[0].diferencia, 0);
});
