const test = require('node:test'), assert = require('node:assert/strict'), jwt = require('jsonwebtoken');
const prisma = require('../config/prisma'), app = require('../app');
test('resumen de clientes cuenta toda la empresa aunque haya búsqueda y paginación', async t => {
  assert.match(new URL(process.env.DATABASE_URL).pathname, /^\/aela_test_/);
  const empresas = await Promise.all([0, 1].map(n => prisma.empresas.create({ data: { ruc: `179000000086${n}`, razonSocial: `CLIENTES CI ${n}`, plan: 'lite' } })));
  const usuario = await prisma.usuarios.create({ data: { empresaId: empresas[0].id, nombre: 'Clientes CI', username: 'clientes_resumen_ci', email: 'clientes@example.invalid', password: 'sin-uso', rol: 'admin' } });
  await prisma.clientes.createMany({ data: Array.from({ length: 61 }, (_, n) => ({ empresaId: empresas[0].id, tipoIdentificacion: '06', identificacion: `CI-${n}`, razonSocial: `Cliente ficticio ${String(n).padStart(3, '0')}`, activo: n < 58, email: n % 2 === 0 ? 'prueba@example.invalid' : '   ' })) });
  await prisma.clientes.create({ data: { empresaId: empresas[1].id, tipoIdentificacion: '06', identificacion: 'OTRO', razonSocial: 'Otra empresa', activo: true } });
  const server = app.listen(0); t.after(async () => { server.closeAllConnections(); await new Promise(r => server.close(r)); await prisma.$disconnect(); });
  const token = jwt.sign({ id: usuario.id, empresaId: empresas[0].id, tenantSlug: null }, process.env.JWT_SECRET);
  const get = async query => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api/clientes${query}`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(r.status, 200); return r.json();
  };
  const primera = await get('?page=1&limit=50'); assert.equal(primera.data.length, 50); assert.equal(primera.total, 61);
  assert.deepEqual(primera.resumen, { total: 61, activos: 58, conContacto: 31 });
  const segunda = await get('?page=2&limit=50'); assert.equal(segunda.data.length, 11); assert.deepEqual(segunda.resumen, primera.resumen);
  const busqueda = await get('?q=Cliente%20ficticio%20060&limit=50'); assert.equal(busqueda.total, 1); assert.deepEqual(busqueda.resumen, primera.resumen);
});
