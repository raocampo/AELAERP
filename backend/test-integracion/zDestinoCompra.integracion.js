const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const prisma = require('../config/prisma');
const app = require('../app');

test('destino de compra: gasto y activo fijo no mueven inventario', async (t) => {
  assert.match(new URL(process.env.DATABASE_URL || '').pathname, /(^|_)(ci|test|integracion)(_|$)/i);
  const empresa = await prisma.empresas.create({ data: { ruc: '1790000007001', razonSocial: 'DESTINO CI', plan: 'pro' } });
  await prisma.configuracion_sistema.create({ data: { empresaId: empresa.id, tipoSistema: 'pro', comprasHabilitadas: true, contabilidadHabilitada: true, inventarioHabilitado: true } });
  const usuario = await prisma.usuarios.create({ data: { empresaId: empresa.id, nombre: 'Destino CI', username: 'destino_ci', email: 'destino@ci.local', password: 'sin-uso', rol: 'admin' } });
  const token = jwt.sign({ id: usuario.id, empresaId: empresa.id, rol: 'admin', tenantSlug: null }, process.env.JWT_SECRET);
  const server = app.listen(0);
  t.after(async () => { server.closeAllConnections(); await new Promise(r => server.close(r)); await prisma.$disconnect(); });
  const pedir = async (ruta, cuerpo) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api${ruta}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo), signal: AbortSignal.timeout(20000) });
    return { status: r.status, ...(await r.json()) };
  };
  const proveedor = await prisma.proveedores.create({ data: { empresaId: empresa.id, tipoIdentificacion: '04', identificacion: '1790000007003', razonSocial: 'PROVEEDOR DESTINO CI' } });
  const producto = await prisma.productos_servicios.create({ data: { empresaId: empresa.id, codigoPrincipal: 'DES-1', nombre: 'Producto destino', precioUnitario: 3, inventariable: true, stockActual: 4 } });
  const stock = async () => Number((await prisma.productos_servicios.findUnique({ where: { id: producto.id } })).stockActual);
  const compra = (numeroFactura, destinoCompra) => ({
    proveedorId: proveedor.id, tipoIdentificacionProveedor: '04', identificacionProveedor: proveedor.identificacion, razonSocialProveedor: proveedor.razonSocial,
    numeroFactura, fechaEmision: '2026-12-10', registrarInventario: true,
    detalles: [{ codigoPrincipal: 'DES-1', descripcion: 'Producto destino', cantidad: 2, precioUnitario: 10, porcentajeIva: 0, inventariable: true, destinoCompra, noDeducible: destinoCompra === 'GASTO' }],
  });

  assert.ok((await pedir('/compras', compra('097-001-000000011', 'OTRO'))).status >= 400);
  const gasto = await pedir('/compras', compra('097-001-000000012', 'GASTO'));
  assert.equal(gasto.status, 201, gasto.mensaje);
  const linea = (await prisma.facturas_compra.findUnique({ where: { id: gasto.data.id } })).detalles[0];
  assert.deepEqual([linea.destinoCompra, linea.noDeducible, linea.inventariable], ['GASTO', true, false]);
  await pedir(`/compras/${gasto.data.id}/registrar-inventario`, { crearSiNoExiste: true });
  assert.equal(await stock(), 4);
  assert.equal((await pedir('/compras', compra('097-001-000000013', 'INVENTARIO'))).status, 201);
  assert.equal(await stock(), 6);
});
