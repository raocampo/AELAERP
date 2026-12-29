const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { PrismaClient } = require('@prisma/client-master');
const app = require('../app');

test('el aviso de pago registra revisión sin activar suscripciones en PostgreSQL', async (t) => {
  const url = new URL(process.env.DATABASE_URL || '');
  assert.match(url.pathname, /(^|_)(ci|test|integracion)(_|$)/i);
  execFileSync(process.execPath, ['scripts/migrateMaster.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, DATABASE_MASTER_URL: url.toString() }, stdio: 'pipe' });
  url.searchParams.set('schema', 'aela_master');
  const master = new PrismaClient({ datasources: { db: { url: url.toString() } } });
  const previo = process.env.DATABASE_MASTER_URL;
  process.env.DATABASE_MASTER_URL = url.toString();
  t.after(async () => { await master.$disconnect(); if (previo === undefined) delete process.env.DATABASE_MASTER_URL; else process.env.DATABASE_MASTER_URL = previo; });
  t.mock.method(require('../utils/email'), 'enviarAlertaSoporte', async () => true);
  const tenant = await master.tenants.create({ data: { slug: 'pago-ci', plan: 'lite', estado: 'activo', dbName: 'prueba', dbPass: 'sin-uso' } });
  const solicitud = await master.solicitudes_pago.create({ data: { tenantId: tenant.id, plan: 'pro', periodo: 'mensual', monto: 59, proveedor: 'payphone', transactionId: 'TX-ORIGINAL' } });
  const server = app.listen(0);
  try {
    const base = `http://127.0.0.1:${server.address().port}/api/suscripcion-pago/payphone-callback`;
    for (const aviso of [{ clientTransactionId: solicitud.id, transactionStatus: 3, transactionId: 'TX-AVISO' }, { ClientTransactionId: solicitud.id, StatusCode: 3, TransactionStatus: 'Approved' }]) {
      const r = await fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(aviso) });
      assert.equal(r.status, 200);
      assert.equal((await r.json()).requiereRevision, true);
    }
    const estado = await master.solicitudes_pago.findUnique({ where: { id: solicitud.id } });
    assert.equal(estado.estado, 'pendiente');
    assert.equal(estado.transactionId, 'TX-ORIGINAL');
    assert.equal((await master.tenants.findUnique({ where: { id: tenant.id } })).plan, 'lite');
    assert.equal(await master.suscripciones.count({ where: { tenantId: tenant.id } }), 0);
    const regreso = await fetch(`${base}?clientTransactionID=${solicitud.id}&id=TX-AVISO`, { redirect: 'manual' });
    assert.equal(regreso.status, 303);
    const destino = new URL(regreso.headers.get('location'));
    assert.equal(destino.pathname, '/suscripcion');assert.equal(destino.searchParams.get('avisoPago'), 'revision');assert.equal(destino.searchParams.get('tenant'), tenant.slug);
    const invalido = await fetch(`${base}?clientTransactionID=0&returnUrl=https://otro.test`, { redirect: 'manual' });
    assert.equal(invalido.status,303);const fallo=new URL(invalido.headers.get('location'));assert.equal(fallo.origin,destino.origin);assert.equal(fallo.searchParams.get('avisoPago'),'no-registrado');
    assert.equal((await master.tenants.findUnique({where:{id:tenant.id}})).plan,'lite');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    const interno = require('../config/prismaMaster').getPrismaMaster();
    if (interno) await interno.$disconnect();
  }
});
