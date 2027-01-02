const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const AdmZip = require('adm-zip');
const prisma = require('../config/prisma');
const app = require('../app');

test('respaldo por empresa: solo los datos propios y sin contraseñas', async (t) => {
  assert.match(new URL(process.env.DATABASE_URL || '').pathname, /(^|_)(ci|test|integracion)(_|$)/i);
  const crear = async (n) => {
    const empresa = await prisma.empresas.create({ data: { ruc: `179000000${n}678`, razonSocial: `RESPALDO ${n}`, plan: 'pro' } });
    await prisma.configuracion_sistema.create({ data: { empresaId: empresa.id, tipoSistema: 'pro' } });
    const usuario = await prisma.usuarios.create({ data: { empresaId: empresa.id, nombre: `R${n}`, username: `respaldo_${n}`, email: `r${n}@respaldo.local`, password: `clave-secreta-${n}`, rol: 'admin' } });
    await prisma.proveedores.create({ data: { empresaId: empresa.id, tipoIdentificacion: '04', identificacion: `179000000${n}999`, razonSocial: `PROVEEDOR-${n}` } });
    return { empresa, usuario };
  };
  const a = await crear(6);
  await crear(7);
  const server = app.listen(0);
  t.after(async () => { server.closeAllConnections(); await new Promise((r) => server.close(r)); await prisma.$disconnect(); });
  const token = jwt.sign({ id: a.usuario.id, empresaId: a.empresa.id, rol: 'admin', tenantSlug: null }, process.env.JWT_SECRET);
  const r = await fetch(`http://127.0.0.1:${server.address().port}/api/respaldo`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(60000) });
  assert.equal(r.status, 200);
  const zip = new AdmZip(Buffer.from(await r.arrayBuffer()));
  const todo = zip.getEntries().map((e) => e.getData().toString('utf8')).join('\n');
  assert.ok(todo.includes('PROVEEDOR-6'));
  assert.ok(!todo.includes('PROVEEDOR-7') && !todo.includes('RESPALDO 7') && !todo.includes('respaldo_7'));
  assert.ok(!todo.includes('clave-secreta'));
  const leeme = JSON.parse(zip.readAsText('LEEME.json'));
  assert.equal(leeme.registrosPorTabla.empresas, 1);
  console.log('tablas no incluidas:', leeme.tablasNoIncluidas.join(', '));
});
