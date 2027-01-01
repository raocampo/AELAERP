const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const prisma = require('../config/prisma');
const app = require('../app');

test('anular una compra exige que no tenga pagos y devuelve las unidades que ingresaron', async (t) => {
  assert.match(new URL(process.env.DATABASE_URL || '').pathname, /(^|_)(ci|test|integracion)(_|$)/i);
  const empresa = await prisma.empresas.create({ data: { ruc: '1790000000980', razonSocial: 'ANULAR COMPRA CI', plan: 'pro' } });
  const usuario = await prisma.usuarios.create({ data: { empresaId: empresa.id, nombre: 'Compras CI', username: 'anular_compra_ci', email: 'anular_compra@ci.local', password: 'sin-uso', rol: 'admin' } });
  await prisma.configuracion_sistema.create({ data: { empresaId: empresa.id, tipoSistema: 'pro', comprasHabilitadas: true, inventarioHabilitado: true } });
  // Entraron 3 paquetes de 12: 36 unidades, y luego cambió el costo vigente.
  const producto = await prisma.productos_servicios.create({ data: { empresaId: empresa.id, codigoPrincipal: 'PAQ-CI', nombre: 'Funda CI', precioUnitario: 2, costoUnitario: 0.9, inventariable: true, stockActual: 40, unidadesPorPaquete: 12 } });
  const compra = await prisma.facturas_compra.create({ data: {
    empresaId: empresa.id, tipoIdentificacionProveedor: '04', identificacionProveedor: '1790000000981',
    razonSocialProveedor: 'PROVEEDOR CI', numeroFactura: '098-001-000000001', fechaEmision: new Date(),
    importeTotal: 30, subtotal0: 30, movimientosInventario: 1, pagos: [],
    detalles: [{ productoId: producto.id, inventariable: true, cantidad: 3, precioUnitario: 10 }],
  } });
  await prisma.movimientos_inventario.create({ data: { empresaId: empresa.id, productoId: producto.id, tipo: 'ENTRADA', cantidad: 36, stockAnterior: 4, stockNuevo: 40, referencia: compra.numeroFactura, metadata: { compraId: compra.id } } });
  const pago = await prisma.pagos_proveedor.create({ data: { empresaId: empresa.id, compraId: compra.id, numero: 'PG-CI-1', monto: 10, metodoPago: 'efectivo' } });

  const token = jwt.sign({ id: usuario.id, empresaId: empresa.id, rol: 'admin', tenantSlug: null }, process.env.JWT_SECRET);
  const server = app.listen(0);
  t.after(async () => { server.closeAllConnections(); await new Promise(r => server.close(r)); await prisma.$disconnect(); });
  const anular = async () => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api/compras/${compra.id}/anular`, { method: 'PATCH', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: '{"motivo":"prueba"}', signal: AbortSignal.timeout(10000) });
    return { status: r.status, body: await r.json() };
  };
  const estado = async () => ({
    compra: await prisma.facturas_compra.findUnique({ where: { id: compra.id } }),
    producto: await prisma.productos_servicios.findUnique({ where: { id: producto.id } }),
  });

  const conPago = await anular();
  assert.equal(conPago.status, 400, JSON.stringify(conPago.body));
  assert.match(conPago.body.mensaje, /pago/i);
  let e = await estado();
  assert.equal(e.compra.anulada, false);
  assert.equal(Number(e.producto.stockActual), 40);

  await prisma.pagos_proveedor.update({ where: { id: pago.id }, data: { anulado: true } });
  const ok = await anular();
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  e = await estado();
  assert.equal(e.compra.anulada, true);
  assert.equal(Number(e.producto.stockActual), 4, 'salen las 36 unidades, no los 3 paquetes');
  assert.equal(Number(e.producto.costoUnitario), 0.9, 'el costo vigente no se sobrescribe');
  assert.equal((await anular()).status, 400, 'no se anula dos veces');
});
