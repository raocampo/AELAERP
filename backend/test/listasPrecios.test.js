const test = require('node:test');
const assert = require('node:assert/strict');
const { precioDeLista, normalizarLista } = require('../utils/listasPrecios');

test('el precio fijo manda sobre el descuento general', () => {
  assert.equal(precioDeLista({ precioBase: 10, descuentoPct: 15 }), 8.5);
  assert.equal(precioDeLista({ precioBase: 10, descuentoPct: 15, precioFijo: 7.25 }), 7.25);
  assert.equal(precioDeLista({ precioBase: '3.3333', descuentoPct: 0 }), 3.3333);
});

test('la lista exige nombre y un descuento menor al 100 %', () => {
  assert.deepEqual(normalizarLista({ nombre: ' Mayorista ', descuentoPct: '' }), { nombre: 'Mayorista', descuentoPct: 0 });
  for (const malo of [{}, { nombre: 'x', descuentoPct: 100 }, { nombre: 'x', descuentoPct: -1 }]) assert.throws(() => normalizarLista(malo));
});
