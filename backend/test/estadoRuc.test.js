const test = require('node:test');
const assert = require('node:assert/strict');
const { estadoDesdeSri, estadoRucDe, exigirRucHabilitado } = require('../utils/estadoRuc');
const { sincronizarRegimenConfig } = require('../utils/regimenSri');

const RUC = '1790000000001';

test('el estado se toma solo si el SRI lo informa para ese RUC', () => {
  assert.equal(estadoDesdeSri({ numeroRuc: RUC, estadoContribuyenteRuc: 'suspendido' }, RUC), 'SUSPENDIDO');
  for (const datos of [null, { numeroRuc: RUC }, { numeroRuc: '1', estadoContribuyenteRuc: 'ACTIVO' }, { numeroRuc: RUC, estadoContribuyenteRuc: 'OTRO' }]) {
    assert.equal(estadoDesdeSri(datos, RUC), null);
  }
});

test('sin verificar no bloquea; suspendido bloquea solo al RUC consultado', () => {
  assert.equal(estadoRucDe({ ruc: RUC }), null);
  assert.doesNotThrow(() => exigirRucHabilitado({ ruc: RUC }));
  assert.throws(() => exigirRucHabilitado({ ruc: RUC, estadoRucSri: 'SUSPENDIDO', estadoRucDe: RUC }), /SUSPENDIDO/);
  assert.equal(estadoRucDe({ ruc: '1790000000002', estadoRucSri: 'SUSPENDIDO', estadoRucDe: RUC }), null);
});

test('una falla del SRI no cambia el estado guardado', async () => {
  const guardado = [];
  const db = { configuracion_sri: { update: async ({ data }) => { guardado.push(data); } } };
  const config = { id: 1, empresaId: 1, ruc: RUC, contribuyenteRimpe: true };
  for (const consultar of [async () => null, async () => ({ numeroRuc: RUC })]) {
    assert.equal((await sincronizarRegimenConfig({ db, config, consultar })).estado, 'sri_no_disponible');
  }
  assert.deepEqual(guardado, []);
  const r = await sincronizarRegimenConfig({ db, config, consultar: async () => ({ numeroRuc: RUC, estadoContribuyenteRuc: 'SUSPENDIDO' }) });
  assert.equal(r.estado, 'sin_regimen');
  assert.equal(guardado[0].estadoRucSri, 'SUSPENDIDO');
});
