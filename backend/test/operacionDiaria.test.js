const test = require('node:test'), assert = require('node:assert/strict');
const { resumenStock } = require('../utils/stockMinimo');
const { licenciaOperable } = require('../utils/avisosOperacion');
test('la firma de stock no depende del orden ni del nombre; cambia con cantidades', () => {
  const productos = [{ id: 1, stockActual: -1, stockMinimo: 0 }, { id: 2, stockActual: 2, stockMinimo: 3 }];
  const a = resumenStock(productos), b = resumenStock([...productos].reverse());
  assert.equal(a.firma, b.firma); assert.equal(a.negativos, 1);
  assert.notEqual(a.firma, resumenStock([{ ...productos[0], stockActual: 0 }, productos[1]]).firma);
});
test('los avisos omiten licencias vencidas o pruebas sin fecha confirmada', () => {
  const ahora = new Date('2027-01-01T12:00Z');
  assert.equal(licenciaOperable({ esTrial: true }, ahora), false);
  assert.equal(licenciaOperable({ esTrial: true, trialExpiresAt: '2026-12-31T12:00Z' }, ahora), false);
  assert.equal(licenciaOperable({ fechaVencimiento: '2027-01-02T12:00Z' }, ahora), true);
});
