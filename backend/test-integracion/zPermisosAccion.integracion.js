const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const prisma = require('../config/prisma');
const app = require('../app');

test('permisos por acción en modo de prueba: no bloquea y deja constancia', async (t) => {
  assert.match(new URL(process.env.DATABASE_URL || '').pathname, /(^|_)(ci|test|integracion)(_|$)/i);
  const empresa = await prisma.empresas.create({ data: { ruc: '1790000005678', razonSocial: 'PERMISOS CI', plan: 'pro' } });
  await prisma.configuracion_sistema.create({ data: { empresaId: empresa.id, tipoSistema: 'pro', contabilidadHabilitada: true } });
  const crear = (rol) => prisma.usuarios.create({ data: { empresaId: empresa.id, nombre: rol, username: `accion_modo_${rol}`, email: `${rol}@accion-modo.local`, password: 'sin-uso', rol } });
  const admin = await crear('admin');
  const facturador = await crear('facturador');
  const server = app.listen(0);
  t.after(async () => { server.closeAllConnections(); await new Promise((r) => server.close(r)); await prisma.$disconnect(); });
  const pedir = (u, metodo, ruta, body) => fetch(`http://127.0.0.1:${server.address().port}${ruta}`, {
    method: metodo, signal: AbortSignal.timeout(20000),
    headers: { Authorization: `Bearer ${jwt.sign({ id: u.id, empresaId: empresa.id, rol: u.rol, tenantSlug: null }, process.env.JWT_SECRET)}`, 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.9, 198.51.100.7' },
    body: body && JSON.stringify(body),
  });

  const guardado = await pedir(admin, 'PUT', `/api/usuarios/${facturador.id}`, { permisosAccion: { productos: ['crear'] } });
  assert.equal(guardado.status, 200, await guardado.text());
  assert.equal((await pedir(facturador, 'GET', '/api/productos')).status, 200);
  assert.equal((await pedir(facturador, 'GET', '/api/productos')).status, 200);
  await new Promise((r) => setTimeout(r, 400));
  const filas = await prisma.auditoria.findMany({ where: { empresaId: empresa.id, accion: 'SE_HABRIA_DENEGADO' } });
  assert.deepEqual(filas.map((f) => [f.usuarioId, f.tabla, f.datosNuevos.permiso]), [[facturador.id, 'productos', 'ver']]);
  // La IP es la que añade el proxy, no la que escribe el cliente.
  assert.equal(filas[0].ip, '198.51.100.7');
});
