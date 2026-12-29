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
  delete process.env.AVISO_SISTEMA;
  assert.equal((await pedir('/api/estado')).cuerpo.aviso, null);
  process.env.AVISO_SISTEMA = '  Corte a las 13:00  ';
  assert.equal((await pedir('/api/estado')).cuerpo.aviso, 'Corte a las 13:00');

  process.env.MANTENIMIENTO = '1';
  process.env.MANTENIMIENTO_PERMITIDOS = 'empresa-pruebas';
  const bloqueada = await pedir('/api/facturas', 'cliente');
  assert.equal(bloqueada.status, 503);
  assert.equal(bloqueada.cuerpo.codigo, 'MANTENIMIENTO');
  assert.equal((await pedir('/api/estado')).status, 503);
  assert.equal((await pedir('/api/facturas', 'empresa-pruebas')).status, 200);
  assert.equal((await pedir('/api/health')).status, 200);
  assert.equal((await pedir('/api/super-admin/tenants')).status, 200);
  // La API externa sigue recibiendo; MCP se cierra aunque la principal esté permitida.
  assert.equal((await pedir('/api/ext/v1/facturas')).status, 200);
  process.env.MANTENIMIENTO_PERMITIDOS = 'principal';
  assert.equal((await pedir('/api/mcp')).status, 503);
});

test('dentro de una base permitida solo entran los RUC indicados', async (t) => {
  const previo = { ...process.env };
  t.after(() => { process.env = previo; });
  const jwt = require('jsonwebtoken');
  const { proteger } = require('../middleware/auth');
  process.env.JWT_SECRET = 'secreto-de-prueba';
  const entrar = async (ruc) => {
    const res = { codigo: 200, setHeader() {}, set() { return this; }, status(c) { this.codigo = c; return this; }, json(c) { this.cuerpo = c; return this; } };
    let paso = false;
    await proteger({
      headers: { authorization: `Bearer ${jwt.sign({ id: 1, empresaId: 7 }, process.env.JWT_SECRET)}` },
      prisma: {
        usuarios: { findUnique: async () => ({ id: 1, rol: 'admin', empresaId: 7, activo: true }) },
        empresas: { findUnique: async () => ({ id: 7, ruc }) },
      },
    }, res, () => { paso = true; });
    return { paso, res };
  };

  process.env.MANTENIMIENTO = '1';
  process.env.MANTENIMIENTO_RUCS = '1103568240001, 1103817084001';
  assert.equal((await entrar('1103817084001')).paso, true);
  const otra = await entrar('1103590533001');
  assert.equal(otra.paso, false);
  assert.equal(otra.res.codigo, 503);
  assert.equal(otra.res.cuerpo.codigo, 'MANTENIMIENTO');

  delete process.env.MANTENIMIENTO;
  assert.equal((await entrar('1103590533001')).paso, true);
});
