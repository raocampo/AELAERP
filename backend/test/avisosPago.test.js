const test = require('node:test');
const assert = require('node:assert/strict');
const { registrarAvisoPago, urlAvisoPago, urlRegresoPago } = require('../utils/avisosPago');

test('un aviso de pago queda pendiente de revisión y no escribe el plan', async () => {
  const solicitud = { id: 4, proveedor: 'payphone', estado: 'pendiente', transactionId: 'TX-ORIGINAL', metadatos: { checkout: true }, tenant: { slug: 'prueba', plan: 'lite' } };
  const master = {
    solicitudes_pago: { findUnique: async () => solicitud, updateMany: async ({ where, data }) => {
      assert.deepEqual(where, { id: 4, proveedor: 'payphone', estado: 'pendiente' });
      assert.equal(data.estado, undefined);
      assert.equal(data.transactionId, undefined);
      solicitud.metadatos = data.metadatos;
      return { count: 1 };
    } },
  };
  const resultado = await registrarAvisoPago(master, { clientTransactionId: 4, transactionStatus: 3, transactionId: 'TX-RECIBIDA' });
  assert.equal(resultado.body.estado, 'pendiente');
  assert.equal(resultado.body.requiereRevision, true);
  assert.equal(solicitud.tenant.plan, 'lite');
  assert.equal(solicitud.transactionId, 'TX-ORIGINAL');
  assert.equal(solicitud.metadatos.avisoPayphone.transactionStatus, 3);
  assert.ok(resultado.notificacion);
  assert.equal((await registrarAvisoPago(master, { clientTransactionID: 4, id: 'TX-RECIBIDA' })).notificacion, null);
});

test('los avisos no modifican solicitudes ya aprobadas ni de otro proveedor', async () => {
  for (const estado of ['pagado', 'rechazado']) {
    const master = { solicitudes_pago: { findUnique: async () => ({ proveedor: 'payphone', estado }) } };
    assert.equal((await registrarAvisoPago(master, { clientTransactionId: 1 })).body.estado, estado);
  }
  assert.equal((await registrarAvisoPago({ solicitudes_pago: { findUnique: async () => ({ proveedor: 'transferencia' }) } }, { clientTransactionId: 1 })).status, 404);
  assert.equal((await registrarAvisoPago({}, { clientTransactionId: '1mal' })).status, 400);
});

test('la dirección del aviso usa la API pública y no el sitio web', (t) => {
  const previo = process.env.API_PUBLIC_URL;
  t.after(() => { if (previo === undefined) delete process.env.API_PUBLIC_URL; else process.env.API_PUBLIC_URL = previo; });
  process.env.API_PUBLIC_URL = 'https://api.example.test/api';
  assert.equal(urlAvisoPago(), 'https://api.example.test/api/suscripcion-pago/payphone-callback');
});


test('el regreso usa una pantalla válida y nunca un destino recibido del navegador', (t) => {
  const previo = process.env.APP_BASE_URL;
  t.after(() => { if (previo === undefined) delete process.env.APP_BASE_URL; else process.env.APP_BASE_URL = previo; });
  process.env.APP_BASE_URL = 'https://app.example.test';
  const destino = new URL(urlRegresoPago('empresa-ci'));
  assert.equal(destino.pathname, '/suscripcion');assert.equal(destino.searchParams.get('avisoPago'), 'revision');
  assert.equal(new URL(urlRegresoPago(null, false)).searchParams.get('avisoPago'), 'no-registrado');
});
