const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const prisma = require('../config/prisma');
const app = require('../app');

test('toma física: conteo a ciegas, venta durante el conteo, ajuste con asiento y una sola vez', async (t) => {
  assert.match(new URL(process.env.DATABASE_URL || '').pathname, /(^|_)(ci|test|integracion)(_|$)/i);
  const empresa = await prisma.empresas.create({ data: { ruc: '1790000004652', razonSocial: 'TOMA CI', plan: 'pro' } });
  await prisma.configuracion_sistema.create({ data: { empresaId: empresa.id, tipoSistema: 'pro', inventarioHabilitado: true, contabilidadHabilitada: true } });
  const usuario = await prisma.usuarios.create({ data: { empresaId: empresa.id, nombre: 'Toma CI', username: 'toma_ci', email: 'toma@ci.local', password: 'sin-uso', rol: 'admin' } });
  const cuenta = (codigo, nombre, tipo) => prisma.plan_cuentas.create({ data: { empresaId: empresa.id, codigo, nombre, tipo, nivel: 4, naturaleza: tipo === 'INGRESO' ? 'CREDITO' : 'DEBITO', aceptaMovimiento: true } });
  const inventario = await cuenta('1.1.04.001', 'Inventario', 'ACTIVO');
  const gasto = await cuenta('5.2.01.001', 'Faltantes de inventario', 'GASTO');
  const ingreso = await cuenta('4.3.01.001', 'Sobrantes de inventario', 'INGRESO');
  const producto = (codigo, stock, costo) => prisma.productos_servicios.create({ data: { empresaId: empresa.id, codigoPrincipal: codigo, nombre: codigo, precioUnitario: 10, costoUnitario: costo, inventariable: true, stockActual: stock } });
  const a = await producto('TF-A', 10, 2);
  const b = await producto('TF-B', 4, 3);
  const c = await producto('TF-C', 7, 1);
  const token = jwt.sign({ id: usuario.id, empresaId: empresa.id, rol: 'admin', tenantSlug: null }, process.env.JWT_SECRET);
  const server = app.listen(0);
  t.after(async () => { server.closeAllConnections(); await new Promise((r) => server.close(r)); await prisma.$disconnect(); });
  const pedir = async (ruta, method = 'GET', cuerpo) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api/inventario/tomas${ruta}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined, signal: AbortSignal.timeout(30000) });
    return { status: r.status, ...(await r.json()) };
  };
  const stock = async (p) => Number((await prisma.productos_servicios.findUnique({ where: { id: p.id } })).stockActual);

  const creada = await pedir('', 'POST', {});
  assert.equal(creada.status, 201, creada.mensaje);
  const ruta = `/${creada.data.id}`;
  assert.equal((await pedir('', 'POST', {})).status, 409);
  assert.equal((await pedir(`${ruta}/aplicar`, 'POST', {})).status, 400, 'sin conteos no se aplica');

  const ciego = (await pedir(ruta)).data.items[0];
  assert.equal(ciego.esperado, undefined);
  assert.equal(ciego.stockFoto, undefined);

  // Se venden 2 de A antes de contarlo: se cuentan 7 contra 8, falta 1.
  await prisma.productos_servicios.update({ where: { id: a.id }, data: { stockActual: 8 } });
  assert.equal((await pedir(`${ruta}/conteo`, 'PUT', { codigo: 'TF-A', contado: 7 })).status, 200);
  await pedir(`${ruta}/conteo`, 'PUT', { codigo: 'TF-B', sumar: 3 });
  assert.equal((await pedir(`${ruta}/conteo`, 'PUT', { codigo: 'TF-B', sumar: 2 })).data.contado, 5);
  assert.equal((await pedir(`${ruta}/conteo`, 'PUT', { codigo: 'TF-B', contado: -1 })).status, 400);
  assert.deepEqual((await pedir(`${ruta}?revision=1`)).data.valores, { sobrante: 3, faltante: 2 });

  assert.equal((await pedir(`${ruta}/aplicar`, 'POST', { inventarioId: inventario.id, faltanteId: gasto.id })).status, 400, 'falta la cuenta del sobrante');
  assert.equal(await stock(a), 8, 'un rechazo no mueve el inventario');

  const cuentas = { inventarioId: inventario.id, faltanteId: gasto.id, sobranteId: ingreso.id };
  const dobles = await Promise.all([pedir(`${ruta}/aplicar`, 'POST', cuentas), pedir(`${ruta}/aplicar`, 'POST', cuentas)]);
  assert.deepEqual(dobles.map((r) => r.status).sort(), [200, 409]);
  assert.deepEqual([await stock(a), await stock(b), await stock(c)], [7, 5, 7]);
  const asientos = await prisma.asientos_contables.findMany({ where: { empresaId: empresa.id, tipo: 'TOMA_FISICA' }, include: { detalles: true } });
  assert.equal(asientos.length, 1);
  const saldo = (cuentaId) => asientos[0].detalles.filter((d) => d.cuentaId === cuentaId).reduce((s, d) => s + Number(d.debe) - Number(d.haber), 0);
  assert.deepEqual([saldo(inventario.id), saldo(gasto.id), saldo(ingreso.id)], [1, 2, -3]);
  assert.equal((await pedir(`${ruta}/conteo`, 'PUT', { codigo: 'TF-C', contado: 1 })).status, 409);
  assert.equal((await pedir(`${ruta}/anular`, 'POST')).status, 409);
});
