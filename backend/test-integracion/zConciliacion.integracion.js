const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const prisma = require('../config/prisma');
const app = require('../app');

test('conciliación: extracto, marcado, cierre exacto, bloqueo y reapertura', async (t) => {
  assert.match(new URL(process.env.DATABASE_URL || '').pathname, /(^|_)(ci|test|integracion)(_|$)/i);
  const empresa = await prisma.empresas.create({ data: { ruc: '1790000004660', razonSocial: 'CONCILIA CI', plan: 'pro' } });
  await prisma.configuracion_sistema.create({ data: { empresaId: empresa.id, tipoSistema: 'pro', bancosHabilitado: true } });
  const usuario = await prisma.usuarios.create({ data: { empresaId: empresa.id, nombre: 'Concilia CI', username: 'concilia_ci', email: 'concilia@ci.local', password: 'sin-uso', rol: 'admin' } });
  const banco = await prisma.bancos.create({ data: { empresaId: empresa.id, nombre: 'Cta CI', banco: 'Banco CI', numeroCuenta: '9', saldoInicial: 500 } });
  const mov = (fecha, debe, haber) => prisma.movimientos_bancarios.create({ data: { empresaId: empresa.id, bancoId: banco.id, fecha: new Date(`${fecha}T00:00:00Z`), tipo: debe ? 'DEPOSITO' : 'RETIRO', concepto: 'CI', debe, haber } });
  const cobro = await mov('2026-11-05', 100, 0);
  const pago = await mov('2026-11-10', 0, 30);
  const transito = await mov('2026-11-30', 40, 0);
  const token = jwt.sign({ id: usuario.id, empresaId: empresa.id, rol: 'admin', tenantSlug: null }, process.env.JWT_SECRET);
  const server = app.listen(0);
  t.after(async () => { server.closeAllConnections(); await new Promise((r) => server.close(r)); await prisma.$disconnect(); });
  const pedir = async (ruta, method = 'GET', cuerpo, crudo) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api${ruta}`, { method, headers: { Authorization: `Bearer ${token}`, ...(crudo ? {} : { 'Content-Type': 'application/json' }) }, body: crudo || (cuerpo ? JSON.stringify(cuerpo) : undefined), signal: AbortSignal.timeout(30000) });
    return { status: r.status, ...(await r.json()) };
  };
  const base = `/conciliaciones/${banco.id}`;
  const form = new FormData();
  form.set('hasta', '2026-11-30');
  form.set('archivo', new Blob(['Fecha,Concepto,Valor\n05/11/2026,Deposito,100.00\n11/11/2026,Pago,-30.00\n']), 'extracto.csv');
  const leido = await pedir(`${base}/extracto`, 'POST', null, form);
  assert.equal(leido.status, 200, leido.mensaje);
  assert.deepEqual(leido.data.propuestas.map((p) => p.movimientoId), [cobro.id, pago.id]);

  await pedir(`/bancos/${banco.id}/movimientos/conciliar-lote`, 'PATCH', { ids: [cobro.id, pago.id], conciliado: true });
  const vista = await pedir(`${base}?hasta=2026-11-30`);
  assert.deepEqual([vista.data.saldoLibro, vista.data.ingresosPendientes, vista.data.saldoEsperado], [610, 40, 570]);
  assert.equal((await pedir(`${base}/cerrar`, 'POST', { hasta: '2026-11-30', saldoExtracto: 569 })).status, 400);
  assert.equal((await pedir(`${base}/cerrar`, 'POST', { hasta: '2026-11-30', saldoExtracto: 570 })).status, 201);
  assert.equal((await pedir(`${base}/cerrar`, 'POST', { hasta: '2026-11-30', saldoExtracto: 570 })).status, 409);

  assert.equal((await pedir(`/bancos/movimientos/${cobro.id}/conciliar`, 'PATCH', { conciliado: false })).status, 409);
  assert.equal((await pedir(`/bancos/movimientos/${cobro.id}`, 'DELETE')).status, 409);
  assert.equal((await pedir(`/bancos/${banco.id}/movimientos/conciliar-lote`, 'PATCH', { ids: [pago.id], conciliado: false })).data.count, 0);
  assert.deepEqual((await pedir(`${base}?hasta=2026-12-31`)).data.movimientos.map((m) => m.id), [transito.id]);

  assert.equal((await pedir(`${base}/reabrir`, 'POST')).status, 200);
  assert.equal((await pedir(`/bancos/movimientos/${cobro.id}/conciliar`, 'PATCH', { conciliado: false })).status, 200);
});
