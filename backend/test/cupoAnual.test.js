const test = require('node:test');
const assert = require('node:assert/strict');
const { cupoDe, consultarCupo } = require('../utils/cupoAnual');

test('solo Lite sin módulos contratados tiene cupo anual', () => {
  assert.equal(cupoDe({ plan: 'lite' }), 100);
  assert.equal(cupoDe({ plan: 'lite', factAnualesMax: 100 }), 100);
  for (const plan of ['medium', 'pro', 'full']) assert.equal(cupoDe({ plan, factAnualesMax: 1000 }), null, plan);
  assert.equal(cupoDe({ plan: 'lite', modulosContratados: ['facturacionHabilitada'] }), null);
});

test('el cupo suma facturas y notas de venta', async () => {
  const db = {
    facturas: { count: async ({ where }) => { assert.deepEqual(where.estadoSri, { not: 'HISTORICO' }); return 60; } },
    notas_venta: { count: async () => 40 },
  };
  assert.deepEqual(await consultarCupo(db, { id: 1, plan: 'lite' }), { limite: 100, usadas: 100 });
  assert.equal(await consultarCupo(db, { id: 1, plan: 'pro' }), null);
});

test('informa lo que le queda a un plan Lite', async () => {
  const { consultarUsoPlan } = require('../utils/cupoAnual');
  const db = {
    facturas: { count: async () => 60 },
    notas_venta: { count: async () => 50 },
    productos_servicios: { count: async () => 150 },
  };
  assert.deepEqual(await consultarUsoPlan(db, { id: 1, plan: 'lite' }), {
    comprobantes: { limite: 100, usadas: 110, restantes: 0 },
    productos: { limite: 200, usadas: 150, restantes: 50 },
  });
  assert.deepEqual(await consultarUsoPlan(db, { id: 1, plan: 'medium' }), { comprobantes: null, productos: null });
});
