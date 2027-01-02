const test = require('node:test');
const assert = require('node:assert/strict');
const { validarItems } = require('../utils/ordenesCompra');

test('líneas de la orden: total redondeado y datos inválidos rechazados', () => {
  assert.equal(validarItems([{ descripcion: ' Tubo ', cantidad: 3, precio: 1.115 }, { descripcion: 'Codo', cantidad: 2 }]).total, 3.35);
  for (const mala of [[], [{ descripcion: '', cantidad: 1 }], [{ descripcion: 'x', cantidad: 0 }], [{ descripcion: 'x', cantidad: 1, precio: -1 }]]) {
    assert.throws(() => validarItems(mala), { name: 'Error', status: 400 });
  }
});
