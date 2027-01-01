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

  const pagada = await pedir('POST', '/compras', compra('098-001-000000001', { metodoPago: 'transferencia', referencia: 'TRF-CI' }));
  assert.equal(pagada.estado, 201, JSON.stringify(pagada));
  const pagos = await prisma.pagos_proveedor.findMany({ where: { empresaId: empresa.id } });
  assert.deepEqual(pagos.map((p) => [p.compraId, Number(p.monto), p.metodoPago]), [[pagada.data.id, 40, 'transferencia']]);
  assert.deepEqual((await pedir('GET', '/cxp/vigentes')).data, []);

  // Sin saldo en el fondo: no queda ni el pago ni la compra.
  const rechazada = await pedir('POST', '/compras', compra('098-001-000000002', { metodoPago: 'caja_chica', cajaChicaId: fondo.id }));
  assert.equal(rechazada.estado, 409, JSON.stringify(rechazada));
  assert.equal(await prisma.facturas_compra.count({ where: { empresaId: empresa.id } }), 1);
});
