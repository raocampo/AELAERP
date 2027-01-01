const test = require('node:test');
const assert = require('node:assert/strict');
const { esEnvioPortalSri } = require('../utils/envioPortalSri');

const pedido = (cambios = {}) => ({ method: 'POST', path: '/api/buzon/sri/sync/abc-123/recibir', headers: { origin: 'https://srienlinea.sri.gob.ec' }, ...cambios });

test('acepta solo el envío de claves desde el portal del SRI', () => {
  assert.equal(esEnvioPortalSri(pedido()), true);
  assert.equal(esEnvioPortalSri(pedido({ headers: { origin: 'https://otro.example' } })), false);
  assert.equal(esEnvioPortalSri(pedido({ method: 'GET' })), false);
  assert.equal(esEnvioPortalSri(pedido({ path: '/api/buzon/sri/sync/iniciar' })), false);
  assert.equal(esEnvioPortalSri(pedido({ path: '/api/auth/login' })), false);
});
