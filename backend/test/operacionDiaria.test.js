const test = require('node:test'), assert = require('node:assert/strict');
const { resumenStock } = require('../utils/stockMinimo');
const { licenciaOperable } = require('../utils/avisosOperacion');
const { pendientesIniciales } = require('../utils/primerosPasos');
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
test('los primeros pasos desaparecen al completar datos, sin exigir firma al negocio popular', () => {
  const completa = { empresa: { razonSocial: 'Ficticia' }, sri: { ruc: '1790000000001', dirMatriz: 'Dirección ficticia', ambiente: 2, certificadoP12Data: 'solo-prueba' }, productos: 1, documentos: 1 };
  assert.deepEqual(pendientesIniciales(completa), []);
  assert.ok(pendientesIniciales({ ...completa, sri: { ...completa.sri, certificadoP12Data: null } }).some(p => p.codigo === 'firma'));
  assert.deepEqual(pendientesIniciales({ ...completa, sri: { ...completa.sri, negocioPopular: true, certificadoP12Data: null, ambiente: 1 } }), []);
});
