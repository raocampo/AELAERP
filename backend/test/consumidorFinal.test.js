const test = require('node:test');
const assert = require('node:assert/strict');
const { superaTope, totalFactura } = require('../utils/consumidorFinal');

test('consumidor final: 50,00 pasa y 50,01 no', () => {
  assert.equal(superaTope('07', '9999999999999', 50), false);
  assert.equal(superaTope('07', '9999999999999', 50.01), true);
  assert.equal(superaTope('05', '9999999999999', 60), true);
  assert.equal(superaTope('05', '1100000000', 500), false);
});

test('el total de la factura incluye IVA, descuento y propina', () => {
  assert.equal(totalFactura([{ cantidad: 2, precioUnitario: 25, descuento: 5, ivaPorcentaje: 15 }], 1).toFixed(2), '52.75');
  // 43,48 + 15 % = 50,002: en centavos sigue siendo 50,00
  assert.equal(superaTope('07', '9999999999999', totalFactura([{ cantidad: 1, precioUnitario: 43.48, ivaPorcentaje: 15 }])), false);
});
