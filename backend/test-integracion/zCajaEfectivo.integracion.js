const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const prisma = require('../config/prisma');
const app = require('../app');

test('el efectivo de cobros, pagos y anticipos pasa por la caja y vuelve al anular', async (t) => {
  assert.match(new URL(process.env.DATABASE_URL || '').pathname, /(^|_)(ci|test|integracion)(_|$)/i);
  const empresa = await prisma.empresas.create({ data: { ruc: '1790000000970', razonSocial: 'CAJA CI', plan: 'pro' } });
  const usuario = await prisma.usuarios.create({ data: { empresaId: empresa.id, nombre: 'Caja CI', username: 'caja_efectivo_ci', email: 'caja_efectivo@ci.local', password: 'sin-uso', rol: 'admin' } });
  await prisma.configuracion_sistema.create({ data: { empresaId: empresa.id, tipoSistema: 'pro', comprasHabilitadas: true, cajaDiariaHabilitada: true } });
  const compra = await prisma.facturas_compra.create({ data: {
    empresaId: empresa.id, tipoIdentificacionProveedor: '04', identificacionProveedor: '1790000000971',
    razonSocialProveedor: 'PROVEEDOR CAJA CI', numeroFactura: '097-001-000000001', fechaEmision: new Date(),
    importeTotal: 100, subtotal0: 100, pagos: [], detalles: [],
  } });

  const deContado = await prisma.facturas_compra.create({ data: {
    empresaId: empresa.id, tipoIdentificacionProveedor: '04', identificacionProveedor: '1790000000971',
    razonSocialProveedor: 'PROVEEDOR CAJA CI', numeroFactura: '097-001-000000003', fechaEmision: new Date(),
    importeTotal: 50, subtotal0: 50, pagos: [], detalles: [], egresoCajaRegistrado: true,
  } });
  const token = jwt.sign({ id: usuario.id, empresaId: empresa.id, rol: 'admin', tenantSlug: null }, process.env.JWT_SECRET);
  const server = app.listen(0);
  t.after(async () => { server.closeAllConnections(); await new Promise(r => server.close(r)); await prisma.$disconnect(); });
  const pedir = async (metodo, ruta, cuerpo) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api${ruta}`, { method: metodo, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: metodo === 'GET' ? undefined : JSON.stringify(cuerpo || {}), signal: AbortSignal.timeout(10000) });
    const body = await r.json();
    assert.ok(r.status < 300, `${metodo} ${ruta}: ${r.status} ${JSON.stringify(body)}`);
    return body.data;
  };
  // Efectivo neto en caja según sus movimientos.
  const enCaja = async () => (await prisma.caja_movimientos.findMany({ where: { empresaId: empresa.id } }))
    .reduce((s, m) => s + (m.tipo === 'INGRESO' ? 1 : -1) * Number(m.monto), 0);

  // La compra pagada con caja no queda como deuda ni se puede pagar otra vez.
  const vigentes = await pedir('GET', '/cxp/vigentes');
  assert.deepEqual(vigentes.map((c) => c.id), [compra.id]);
  assert.ok((await pedir('GET', '/cxp/canceladas')).some((c) => c.id === deContado.id && c.saldoPendiente === 0));
  const repetido = await fetch(`http://127.0.0.1:${server.address().port}/api/cxp/pagos`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ compraId: deContado.id, monto: 50, metodoPago: 'efectivo' }) });
  assert.equal(repetido.status, 409);

  await pedir('POST', '/cxp/pagos', { compraId: compra.id, monto: 10, metodoPago: 'efectivo' });
  assert.equal(await enCaja(), 0, 'sin marcar la casilla el dinero no sale de la caja');
  const pago = await pedir('POST', '/cxp/pagos', { compraId: compra.id, monto: 30, metodoPago: 'efectivo', saleDeCaja: true });
  assert.equal(await enCaja(), -30);
  await pedir('PATCH', `/cxp/pagos/${pago.id}/anular`);
  assert.equal(await enCaja(), 0);

  const cliente = await pedir('POST', '/anticipos/clientes', { nombreCliente: 'CLIENTE CAJA CI', monto: 25, metodoPago: 'efectivo' });
  assert.equal(await enCaja(), 25);
  await pedir('PATCH', `/anticipos/clientes/${cliente.id}/anular`);
  assert.equal(await enCaja(), 0);

  const proveedor = await pedir('POST', '/anticipos/proveedores', { nombreProveedor: 'PROVEEDOR CAJA CI', monto: 15, metodoPago: 'efectivo', saleDeCaja: true });
  assert.equal(await enCaja(), -15);
  await pedir('PATCH', `/anticipos/proveedores/${proveedor.id}/anular`);
  assert.equal(await enCaja(), 0);

  const factura = await prisma.facturas.create({ data: {
    empresaId: empresa.id, emisorId: usuario.id, claveAcceso: '9'.repeat(49), numeroFactura: '097-001-000000002', secuencial: '000000002', rucEmisor: '1790000000970', razonSocialEmisor: 'CAJA CI', fechaEmision: new Date(),
    tipoIdentificacionComprador: '05', identificacionComprador: '1100000000', razonSocialComprador: 'CLIENTE CAJA CI',
    subtotal0: 40, importeTotal: 40, detalles: [], pagos: [{ formaPago: '20', plazo: 30, total: 40 }], estadoSri: 'AUTORIZADO',
  } });
  const cobro = await pedir('POST', '/cxc/cobros', { facturaId: factura.id, monto: 40, metodoPago: 'efectivo' });
  assert.equal(await enCaja(), 40);
  await pedir('PATCH', `/cxc/cobros/${cobro.id}/anular`);
  assert.equal(await enCaja(), 0);
});
