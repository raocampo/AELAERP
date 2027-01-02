const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const prisma = require('../config/prisma');
const app = require('../app');

test('cierre con conteo: suma el servidor, avisa la diferencia y se cuadra sin borrar el original', async (t) => {
  assert.match(new URL(process.env.DATABASE_URL || '').pathname, /(^|_)(ci|test|integracion)(_|$)/i);
  const empresa = await prisma.empresas.create({ data: { ruc: '1790000000981', razonSocial: 'ARQUEO CI', plan: 'pro' } });
  const usuario = await prisma.usuarios.create({ data: { empresaId: empresa.id, nombre: 'Arqueo CI', username: 'arqueo_ci', email: 'arqueo@ci.local', password: 'sin-uso', rol: 'admin' } });
  await prisma.configuracion_sistema.create({ data: { empresaId: empresa.id, tipoSistema: 'pro', cajaDiariaHabilitada: true } });
  const token = jwt.sign({ id: usuario.id, empresaId: empresa.id, rol: 'admin', tenantSlug: null }, process.env.JWT_SECRET);
  const server = app.listen(0);
  t.after(async () => { server.closeAllConnections(); await new Promise(r => server.close(r)); await prisma.$disconnect(); });
  const pedir = async (metodo, ruta, cuerpo) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api/caja${ruta}`, { method: metodo, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: metodo === 'GET' ? undefined : JSON.stringify(cuerpo || {}), signal: AbortSignal.timeout(10000) });
    return { status: r.status, ...(await r.json()) };
  };

  assert.equal((await pedir('POST', '/apertura', { montoApertura: 12 })).status, 201);
  // Sin observación no se cierra con diferencia; cantidades inválidas se rechazan.
  assert.equal((await pedir('POST', '/cierre', { arqueo: { billete10: 1, billete1: 1, moneda50: 1 } })).status, 400);
  assert.equal((await pedir('POST', '/cierre', { arqueo: { billete10: -1 }, observacionesCierre: 'x' })).status, 400);
  const cierre = await pedir('POST', '/cierre', { arqueo: { billete10: 1, billete1: 1, moneda50: 1 }, montoCierreReal: 999, observacionesCierre: 'Falta cambio' });
  assert.equal(cierre.status, 200, JSON.stringify(cierre));
  assert.equal(Number(cierre.data.caja.montoCierreReal), 11.5);
  assert.equal(Number(cierre.data.caja.diferenciaCierre), -0.5);
  const id = cierre.data.caja.id;

  let pendientes = (await pedir('GET', '/diferencias')).data;
  assert.deepEqual(pendientes.map(c => [c.id, c.diferencia]), [[id, -0.5]]);
  // No bloquea el día siguiente.
  const manana = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
  assert.equal((await pedir('POST', '/apertura', { montoApertura: 1, fecha: manana })).status, 201);

  assert.equal((await pedir('POST', `/${id}/recuento`, { arqueo: { billete10: 1 } })).status, 400, 'el recuento exige motivo');
  // Se había entregado 0,50 a un proveedor y no se registró.
  const cuadre = await pedir('POST', `/${id}/movimiento-faltante`, { tipo: 'EGRESO', monto: 0.5, motivo: 'Pago no registrado' });
  assert.equal(cuadre.status, 200, JSON.stringify(cuadre));
  assert.equal(Number(cuadre.data.diferenciaCierre), 0);
  assert.equal(cuadre.data.arqueoCierre.original.total, 11.5);
  assert.equal(cuadre.data.arqueoCierre.original.diferencia, -0.5);
  assert.equal(cuadre.data.arqueoCierre.revisiones.length, 1);
  assert.equal(cuadre.data.arqueoCierre.revisiones[0].usuarioNombre, 'Arqueo CI');
  pendientes = (await pedir('GET', '/diferencias')).data;
  assert.deepEqual(pendientes, []);
  assert.equal((await pedir('POST', `/${id}/recuento`, { arqueo: { billete10: 1 }, observacion: 'x' })).status, 409);

  // Lite conserva el cierre con un solo total y no accede a lo nuevo.
  await prisma.empresas.update({ where: { id: empresa.id }, data: { plan: 'lite' } });
  assert.equal((await pedir('GET', '/diferencias')).status, 403);
  assert.equal((await pedir('POST', '/cierre', { fecha: manana, arqueo: { moneda1: 1 } })).status, 403);
  const simple = await pedir('POST', '/cierre', { fecha: manana, montoCierreReal: 0.75 });
  assert.equal(simple.status, 200, JSON.stringify(simple));
  assert.equal(simple.data.caja.arqueoCierre, null);
});
