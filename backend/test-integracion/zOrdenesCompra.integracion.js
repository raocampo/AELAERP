const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const prisma = require('../config/prisma');
const app = require('../app');

test('orden de compra: crear, aprobar y ligar la factura, sin mover inventario', async (t) => {
  assert.match(new URL(process.env.DATABASE_URL || '').pathname, /(^|_)(ci|test|integracion)(_|$)/i);
  const empresa = await prisma.empresas.create({ data: { ruc: '1790000008678', razonSocial: 'ORDENES CI', plan: 'pro' } });
  await prisma.configuracion_sistema.create({ data: { empresaId: empresa.id, tipoSistema: 'pro', comprasHabilitadas: true } });
  const usuario = await prisma.usuarios.create({ data: { empresaId: empresa.id, nombre: 'OC', username: 'ordenes_ci', email: 'oc@ordenes.local', password: 'sin-uso', rol: 'admin' } });
  const proveedor = await prisma.proveedores.create({ data: { empresaId: empresa.id, tipoIdentificacion: '04', identificacion: '1790000008999', razonSocial: 'PROVEEDOR OC' } });
  const compra = await prisma.facturas_compra.create({ data: { empresaId: empresa.id, proveedorId: proveedor.id, tipoIdentificacionProveedor: '04', identificacionProveedor: proveedor.identificacion, razonSocialProveedor: 'PROVEEDOR OC', numeroFactura: '001-001-000000001', fechaEmision: new Date(), importeTotal: 20, detalles: [], pagos: [] } });
  const token = jwt.sign({ id: usuario.id, empresaId: empresa.id, rol: 'admin', tenantSlug: null }, process.env.JWT_SECRET);
  const server = app.listen(0);
  t.after(async () => { server.closeAllConnections(); await new Promise((r) => server.close(r)); await prisma.$disconnect(); });
  const pedir = async (metodo, ruta, body) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api/ordenes-compra${ruta}`, { method: metodo, signal: AbortSignal.timeout(20000), headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    const esPdf = r.headers.get('content-type')?.includes('pdf');
    return { status: r.status, cuerpo: esPdf ? Buffer.from(await r.arrayBuffer()) : await r.json() };
  };

  const creada = await pedir('POST', '', { proveedorId: proveedor.id, items: [{ descripcion: 'Producto pedido', cantidad: 2, precio: 10 }] });
  assert.equal(creada.status, 201, creada.cuerpo.mensaje);
  const { id, numero, total } = creada.cuerpo.data;
  assert.deepEqual([numero, Number(total)], ['OC-000001', 20]);
  assert.equal((await pedir('POST', `/${id}/recibir`, { compraId: compra.id })).status, 409);
  assert.equal((await pedir('POST', `/${id}/aprobar`)).status, 200);
  assert.equal((await pedir('PUT', `/${id}`, { proveedorId: proveedor.id, items: [{ descripcion: 'otro', cantidad: 1 }] })).status, 409);
  const pdf = await pedir('GET', `/${id}/pdf`);
  assert.equal(pdf.cuerpo.subarray(0, 4).toString(), '%PDF');
  const recibida = await pedir('POST', `/${id}/recibir`, { compraId: compra.id });
  assert.equal(recibida.cuerpo.data.estado, 'RECIBIDA', recibida.cuerpo.mensaje);
  assert.equal((await pedir('POST', `/${id}/anular`)).status, 409);
  assert.equal(await prisma.movimientos_inventario.count({ where: { empresaId: empresa.id } }), 0);
});
