const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const prisma = require('../config/prisma');
const app = require('../app');
const { aplicarCambioRegimen } = require('../utils/regimenSri');

test('listas de precios: asignación, resolución, aislamiento y cambio de régimen', async (t) => {
  assert.match(new URL(process.env.DATABASE_URL || '').pathname, /(^|_)(ci|test|integracion)(_|$)/i);
  const empresa = await prisma.empresas.create({ data: { ruc: '1790000004636', razonSocial: 'LISTAS CI', plan: 'pro' } });
  const otra = await prisma.empresas.create({ data: { ruc: '1790000004644', razonSocial: 'OTRA CI', plan: 'pro' } });
  await prisma.configuracion_sistema.create({ data: { empresaId: empresa.id, tipoSistema: 'pro', facturacionHabilitada: true } });
  const usuario = await prisma.usuarios.create({ data: { empresaId: empresa.id, nombre: 'Listas CI', username: 'listas_ci', email: 'listas@ci.local', password: 'sin-uso', rol: 'admin' } });
  const a = await prisma.productos_servicios.create({ data: { empresaId: empresa.id, codigoPrincipal: 'LP-A', nombre: 'Fijo', precioUnitario: 10, tarifaIva: 15 } });
  await prisma.productos_servicios.create({ data: { empresaId: empresa.id, codigoPrincipal: 'LP-B', nombre: 'Con descuento', precioUnitario: 20, tarifaIva: 15 } });
  const ajeno = await prisma.productos_servicios.create({ data: { empresaId: otra.id, codigoPrincipal: 'LP-C', nombre: 'Ajeno', precioUnitario: 1 } });
  const cliente = await prisma.clientes.create({ data: { empresaId: empresa.id, tipoIdentificacion: '05', identificacion: '1100000001', razonSocial: 'MAYORISTA' } });
  const token = jwt.sign({ id: usuario.id, empresaId: empresa.id, rol: 'admin', tenantSlug: null }, process.env.JWT_SECRET);
  const server = app.listen(0);
  t.after(async () => { server.closeAllConnections(); await new Promise((r) => server.close(r)); await prisma.$disconnect(); });
  const pedir = async (ruta, method = 'GET', cuerpo) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api/listas-precios${ruta}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined, signal: AbortSignal.timeout(20000) });
    return { status: r.status, ...(await r.json()) };
  };
  const resolver = () => pedir('/resolver', 'POST', { identificacion: '1100000001', codigos: ['LP-A', 'LP-B'] });

  const lista = await pedir('', 'POST', { nombre: 'Mayorista', descuentoPct: 10 });
  assert.equal(lista.status, 201, lista.mensaje);
  assert.equal((await pedir('', 'POST', { nombre: 'Mayorista' })).status, 400);
  assert.equal((await pedir(`/${lista.data.id}/precios/${a.id}`, 'PUT', { precio: 8 })).status, 200);
  assert.equal((await pedir(`/${lista.data.id}/precios/${ajeno.id}`, 'PUT', { precio: 8 })).status, 404);
  assert.equal((await pedir(`/${lista.data.id}/precios/${a.id}`, 'PUT', { precio: -1 })).status, 400);
  assert.equal((await resolver()).data, null);
  assert.equal((await pedir(`/clientes/${cliente.id}`, 'PUT', { listaPrecioId: lista.data.id })).status, 200);
  assert.deepEqual((await resolver()).data.precios, { 'LP-A': 8, 'LP-B': 18 });

  // Al pasar a Negocio Popular el precio fijo queda con IVA, igual que el catálogo.
  await aplicarCambioRegimen({ db: prisma, empresaId: empresa.id, eraPopular: false, ahoraPopular: true });
  assert.deepEqual((await resolver()).data.precios, { 'LP-A': 9.2, 'LP-B': 20.7 });
  await aplicarCambioRegimen({ db: prisma, empresaId: empresa.id, eraPopular: true, ahoraPopular: false });
  assert.deepEqual((await resolver()).data.precios, { 'LP-A': 8, 'LP-B': 18 });

  assert.equal((await pedir(`/${lista.data.id}`, 'PUT', { nombre: 'Mayorista', descuentoPct: 10, activo: false })).status, 200);
  assert.equal((await resolver()).data, null);
});
