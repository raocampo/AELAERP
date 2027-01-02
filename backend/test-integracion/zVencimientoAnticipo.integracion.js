const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const prisma = require('../config/prisma');
const app = require('../app');

test('compras: vencimiento, y anticipo aplicado como pago con su saldo', async (t) => {
  assert.match(new URL(process.env.DATABASE_URL || '').pathname, /(^|_)(ci|test|integracion)(_|$)/i);
  const empresa = await prisma.empresas.create({ data: { ruc: '1790000004520', razonSocial: 'VENCE CI', plan: 'pro' } });
  await prisma.configuracion_sistema.create({ data: { empresaId: empresa.id, tipoSistema: 'pro', contabilidadHabilitada: true } });
  const usuario = await prisma.usuarios.create({ data: { empresaId: empresa.id, nombre: 'Vence CI', username: 'vence_ci', email: 'vence@ci.local', password: 'sin-uso', rol: 'admin' } });
  const token = jwt.sign({ id: usuario.id, empresaId: empresa.id, rol: 'admin', tenantSlug: null }, process.env.JWT_SECRET);
  const server = app.listen(0);
  t.after(async () => { server.closeAllConnections(); await new Promise(r => server.close(r)); await prisma.$disconnect(); });
  const pedir = async (ruta, method = 'GET', cuerpo) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api${ruta}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: cuerpo && JSON.stringify(cuerpo), signal: AbortSignal.timeout(15000) });
    return { status: r.status, ...(await r.json()) };
  };

  const proveedor = await prisma.proveedores.create({ data: { empresaId: empresa.id, tipoIdentificacion: '04', identificacion: '1790000004529', razonSocial: 'Proveedor Vence CI' } });
  const compra = await prisma.facturas_compra.create({ data: { empresaId: empresa.id, proveedorId: proveedor.id, tipoIdentificacionProveedor: '04', identificacionProveedor: proveedor.identificacion, razonSocialProveedor: proveedor.razonSocial, numeroFactura: '099-001-000000452', fechaEmision: new Date('2026-01-10Z'), importeTotal: 100, subtotal0: 100, pagos: [], detalles: [] } });

  assert.equal((await pedir(`/cxp/compras/${compra.id}/vencimiento`, 'PATCH', { condicionPago: 'CREDITO', fechaVencimiento: '2026-01-01' })).status, 400);
  assert.equal((await pedir(`/cxp/compras/${compra.id}/vencimiento`, 'PATCH', { condicionPago: 'CREDITO', fechaVencimiento: '2099-01-01' })).status, 200);
  const antiguedad = (await pedir('/cxp/reporte/antiguedad')).data;
  assert.equal(antiguedad.totales.por_vencer, 100);

  // El anticipo se enlaza con el proveedor por su nombre.
  const alta = await pedir('/anticipos/proveedores', 'POST', { nombreProveedor: 'proveedor vence ci', monto: 60, metodoPago: 'transferencia' });
  assert.equal(alta.status, 201);
  const anticipoId = alta.data.id;
  assert.equal(alta.data.proveedorId, proveedor.id);
  const ajeno = await prisma.anticipos_proveedor.create({ data: { empresaId: empresa.id, nombreProveedor: 'Otro', numero: 'ANT-PRV-OTRO', monto: 50, saldoPendiente: 50 } });

  const pagar = (monto, id = anticipoId) => pedir('/cxp/pagos', 'POST', { compraId: compra.id, monto, metodoPago: 'anticipo', anticipoId: id });
  assert.equal((await pagar(70)).status, 409);
  assert.equal((await pagar(10, ajeno.id)).status, 409);
  const dos = await Promise.all([pagar(40), pagar(40)]);
  assert.deepEqual(dos.map((r) => r.status).sort(), [201, 409]);
  const pago = dos.find((r) => r.status === 201).data;
  const saldo = async () => Number((await prisma.anticipos_proveedor.findUnique({ where: { id: anticipoId } })).saldoPendiente);
  assert.equal(await saldo(), 20);

  const asiento = await prisma.asientos_contables.findFirst({ where: { empresaId: empresa.id, tipo: 'PAGO' }, include: { detalles: { include: { cuenta: true } } } });
  assert.equal(asiento.detalles.find((d) => Number(d.haber) > 0).cuenta.codigo, '1.1.04.002');

  // Un anticipo ya usado no se anula.
  assert.equal((await pedir(`/anticipos/proveedores/${anticipoId}/anular`, 'PATCH', {})).status, 409);
  const anulaciones = await Promise.all([0, 1].map(() => pedir(`/cxp/pagos/${pago.id}/anular`, 'PATCH', { motivo: 'prueba' })));
  assert.equal(anulaciones.filter((r) => r.status === 200).length, 1);
  assert.equal(await saldo(), 60);
  assert.ok((await pedir(`/cxp/pagos/${pago.id}/anular`, 'PATCH', {})).status >= 400);
  assert.equal(await saldo(), 60);
});
