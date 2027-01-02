const test = require('node:test');
const assert = require('node:assert/strict');
const { parsearContribuyenteSri } = require('../utils/sriContribuyente');

const base = { numeroRuc: '9999999999001', razonSocial: 'PRUEBA', regimen: 'RIMPE', categoria: 'NEGOCIO POPULAR' };

test('un "NO" del SRI no marca contribuyente especial ni agente de retención', () => {
  const r = parsearContribuyenteSri({ ...base, contribuyenteEspecial: 'NO', agenteRetencion: 'NO' }, base.numeroRuc);
  assert.equal(r.contribuyenteEspecial, null);
  assert.equal(r.agenteRetencion, null);
});

test('un "SI" o un número de resolución se conservan', () => {
  const r = parsearContribuyenteSri({ ...base, contribuyenteEspecial: 'SI', agenteRetencion: '1' }, base.numeroRuc);
  assert.equal(r.contribuyenteEspecial, 'SI');
  assert.equal(r.agenteRetencion, '1');
});
