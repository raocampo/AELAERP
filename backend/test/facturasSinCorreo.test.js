const test = require('node:test');
const assert = require('node:assert/strict');
const { filtroSinCorreo, grupoFactura } = require('../utils/facturasSinCorreo');
const { permiteOperacionDiaria, rangoCivil } = require('../utils/operacionDiaria');
test('operación avanzada excluye Lite y acepta combos sin tocar cupos', () => {
  assert.equal(permiteOperacionDiaria({ plan: 'lite' }), false);
  assert.equal(permiteOperacionDiaria({ plan: 'medium' }), true);
  assert.equal(permiteOperacionDiaria({ plan: 'pro' }), true);
  assert.equal(permiteOperacionDiaria({ plan: 'lite', modulosContratados: ['facturacionHabilitada'] }), true);
  assert.equal(permiteOperacionDiaria({ plan: 'inventado', modulosContratados: ['facturacionHabilitada'] }), false);
});
test('valida períodos y paginación antes de consultar', () => {
  for (const q of [{ page: '1.2' }, { limit: 999 }, { grupo: 'ENVIADO' }, { desde: '2027-02-30' }, { desde: '2027-02-01', hasta: '2027-01-01' }]) assert.throws(() => filtroSinCorreo(7, q));
  assert.deepEqual(rangoCivil({ desde: '2027-01-01', hasta: '2027-01-01' }), { gte: new Date('2027-01-01Z'), lt: new Date('2027-01-02Z') });
});
test('separa fallos, destinatario y registros históricos', () => {
  assert.equal(grupoFactura({ correoEstado: 'ERROR' }), 'ERROR');
  assert.equal(grupoFactura({ correoEstado: null, emailComprador: null }), 'SIN_DESTINATARIO');
  assert.equal(grupoFactura({ correoEstado: null, emailComprador: 'demo@example.invalid' }), 'SIN_REGISTRO');
});
