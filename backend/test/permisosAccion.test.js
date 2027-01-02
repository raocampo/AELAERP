const test = require('node:test');
const assert = require('node:assert/strict');
const p = require('../utils/permisosAccion');

test('acción de cada petición', () => {
  const a = (m, r) => p.accionDePeticion(m, r);
  assert.deepEqual([a('GET', '/api/facturas?x=1'), a('GET', '/api/facturas/3/pdf'), a('POST', '/api/facturas'), a('PUT', '/api/productos/3'),
    a('POST', '/api/facturas/3/anular'), a('DELETE', '/api/productos/3'), a('POST', '/api/ordenes-compra/3/aprobar'), a('POST', '/api/compras/3/reprocesar')],
  ['ver', 'exportar', 'crear', 'editar', 'anular', 'anular', 'aprobar', 'editar']);
});

test('solo se denegaría lo configurado, y nunca al administrador', () => {
  const usuario = { rol: 'facturador', permisosAccion: p.normalizarPermisosAccion({ facturas: ['ver', 'crear', 'otra'], inventado: ['ver'] }) };
  assert.deepEqual(usuario.permisosAccion, { facturas: ['ver', 'crear'] });
  assert.equal(p.seDenegaria(usuario, 'POST', '/api/facturas'), null);
  assert.equal(p.seDenegaria(usuario, 'DELETE', '/api/productos/1'), null);
  assert.deepEqual(p.seDenegaria(usuario, 'POST', '/api/facturas/1/anular'), { modulo: 'facturas', accion: 'anular' });
  assert.equal(p.seDenegaria({ ...usuario, rol: 'admin' }, 'POST', '/api/facturas/1/anular'), null);
  assert.equal(p.normalizarPermisosAccion({}), null);
});

test('un aviso por clave cada hora', () => {
  assert.equal(p.yaRegistrado('x', 1e7), false);
  assert.equal(p.yaRegistrado('x', 1e7 + 1000), true);
  assert.equal(p.yaRegistrado('x', 1e7 + 3600001), false);
});
