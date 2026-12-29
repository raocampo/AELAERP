const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { mantenimiento } = require('../utils/mantenimiento');

test('en mantenimiento solo pasan las rutas libres y las empresas permitidas', async (t) => {
  const previo = { ...process.env };
  t.after(() => { process.env = previo; });
  const app = express();
  app.use((req, _res, next) => { if (req.headers['x-prueba']) req.tenant = { slug: req.headers['x-prueba'] }; next(); });
  app.use(mantenimiento);
  app.use((_req, res) => res.json({ ok: true }));
  const server = app.listen(0);
  t.after(() => server.close());
  const pedir = async (ruta, slug) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}${ruta}`, { headers: slug ? { 'x-prueba': slug } : {} });
    return { status: r.status, cuerpo: await r.json() };
  };

  delete process.env.MANTENIMIENTO;
  assert.equal((await pedir('/api/facturas')).status, 200);

  process.env.MANTENIMIENTO = '1';
  process.env.MANTENIMIENTO_PERMITIDOS = 'empresa-pruebas';
  const bloqueada = await pedir('/api/facturas', 'cliente');
  assert.equal(bloqueada.status, 503);
  assert.equal(bloqueada.cuerpo.codigo, 'MANTENIMIENTO');
  assert.equal((await pedir('/api/estado')).status, 503);
  assert.equal((await pedir('/api/facturas', 'empresa-pruebas')).status, 200);
  assert.equal((await pedir('/api/health')).status, 200);
  assert.equal((await pedir('/api/super-admin/tenants')).status, 200);
});
