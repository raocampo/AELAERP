const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const prisma = require('../config/prisma');
const app = require('../app');

test('una compra registrada como ya pagada no queda por pagar y, si el pago falla, no se guarda', async (t) => {
  assert.match(new URL(process.env.DATABASE_URL || '').pathname, /(^|_)(ci|test|integracion)(_|$)/i);
  const empresa = await prisma.empresas.create({ data: { ruc: '1790000000995', razonSocial: 'COMPRA PAGADA CI', plan: 'pro' } });
  const usuario = await prisma.usuarios.create({ data: { empresaId: empresa.id, nombre: 'Compra CI', username: 'compra_pagada_ci', email: 'compra_pagada@ci.local', password: 'sin-uso', rol: 'admin' } });
  await prisma.configuracion_sistema.create({ data: { empresaId: empresa.id, tipoSistema: 'pro', comprasHabilitadas: true, contabilidadHabilitada: true } });
  const fondo = await prisma.cajas_chicas.create({ data: { empresaId: empresa.id, codigo: 'CCH-CI', nombre: 'Fondo CI', montoFondo: 0, estado: 'ACTIVO' } });

  const token = jwt.sign({ id: usuario.id, empresaId: empresa.id, rol: 'admin', tenantSlug: null }, process.env.JWT_SECRET);
  const server = app.listen(0);
  t.after(async () => { server.closeAllConnections(); await new Promise(r => server.close(r)); await prisma.$disconnect(); });
  const pedir = async (metodo, ruta, cuerpo) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api${ruta}`, { method: metodo, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: cuerpo && JSON.stringify(cuerpo), signal: AbortSignal.timeout(20000) });
    return { estado: r.status, ...(await r.json()) };
  };
  const compra = (numeroFactura, pago) => ({
    tipoIdentificacionProveedor: '04', identificacionProveedor: '1790000000996', razonSocialProveedor: 'PROVEEDOR PAGADO CI',
    numeroFactura, fechaEmision: '2027-01-01', pago,
    detalles: [{ descripcion: 'Servicio CI', cantidad: 1, precioUnitario: 40, porcentajeIva: 0 }],
  });

  const pagada = await pedir('POST', '/compras', compra('098-001-000000001', { metodoPago: 'app', referencia: 'APP-CI' }));
  assert.equal(pagada.estado, 201, JSON.stringify(pagada));
  const pagos = await prisma.pagos_proveedor.findMany({ where: { empresaId: empresa.id } });
  assert.deepEqual(pagos.map((p) => [p.compraId, Number(p.monto), p.metodoPago]), [[pagada.data.id, 40, 'app']]);
  assert.deepEqual((await pedir('GET', '/cxp/vigentes')).data, []);

  // Sin saldo en el fondo: no queda ni el pago ni la compra.
  const rechazada = await pedir('POST', '/compras', compra('098-001-000000002', { metodoPago: 'caja_chica', cajaChicaId: fondo.id }));
  assert.equal(rechazada.estado, 409, JSON.stringify(rechazada));
  assert.equal(await prisma.facturas_compra.count({ where: { empresaId: empresa.id } }), 1);
});

test('varias compras por pagar se pagan juntas, o ninguna', async (t) => {
  const empresa = await prisma.empresas.create({ data: { ruc: '1790000000997', razonSocial: 'PAGO VARIAS CI', plan: 'pro' } });
  const usuario = await prisma.usuarios.create({ data: { empresaId: empresa.id, nombre: 'Varias CI', username: 'pago_varias_ci', email: 'pago_varias@ci.local', password: 'sin-uso', rol: 'admin' } });
  await prisma.configuracion_sistema.create({ data: { empresaId: empresa.id, tipoSistema: 'pro', comprasHabilitadas: true, contabilidadHabilitada: true } });
  const ids = [];
  for (const n of [1, 2]) {
    ids.push((await prisma.facturas_compra.create({ data: {
      empresaId: empresa.id, tipoIdentificacionProveedor: '04', identificacionProveedor: '1790000000998',
      razonSocialProveedor: 'PROVEEDOR VARIAS CI', numeroFactura: `096-001-00000000${n}`, fechaEmision: new Date('2026-12-15'),
      importeTotal: 10 * n, subtotal0: 10 * n, pagos: [], detalles: [], origenRegistro: 'BUZON_SRI',
    } })).id);
  }
  const token = jwt.sign({ id: usuario.id, empresaId: empresa.id, rol: 'admin', tenantSlug: null }, process.env.JWT_SECRET);
  const server = app.listen(0);
  t.after(async () => { server.closeAllConnections(); await new Promise(r => server.close(r)); await prisma.$disconnect(); });
  const pagar = async (cuerpo) => (await fetch(`http://127.0.0.1:${server.address().port}/api/cxp/pagos/varios`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo), signal: AbortSignal.timeout(20000) })).status;
  const pagos = () => prisma.pagos_proveedor.findMany({ where: { empresaId: empresa.id }, orderBy: { compraId: 'asc' } });

  assert.equal(await pagar({ compraIds: [...ids, 99999999], metodoPago: 'transferencia' }), 404);
  assert.equal((await pagos()).length, 0);
  assert.equal(await pagar({ compraIds: ids, metodoPago: 'transferencia' }), 201);
  assert.deepEqual((await pagos()).map((p) => [Number(p.monto), p.fecha.toISOString().slice(0, 10)]), [[10, '2026-12-15'], [20, '2026-12-15']]);
  assert.equal((await prisma.pagos_proveedor.count({ where: { empresaId: empresa.id, metodoPago: 'app' } })), 0);
  // Ya no tienen saldo: repetir no duplica pagos.
  assert.equal(await pagar({ compraIds: ids, metodoPago: 'transferencia' }), 409);
  assert.equal((await pagos()).length, 2);
});
