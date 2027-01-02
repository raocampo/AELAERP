const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const prisma = require('../config/prisma');
const app = require('../app');
const { diaCalendarioEC } = require('../utils/fechas');

test('tablero de cartera: saldos con abonos, sin las ventas de contado ni las de otra empresa', async (t) => {
  assert.match(new URL(process.env.DATABASE_URL || '').pathname, /(^|_)(ci|test|integracion)(_|$)/i);
  const empresa = await prisma.empresas.create({ data: { ruc: '1790000004678', razonSocial: 'TABLERO CI', plan: 'pro' } });
  await prisma.configuracion_sistema.create({ data: { empresaId: empresa.id, tipoSistema: 'pro', contabilidadHabilitada: true } });
  const usuario = await prisma.usuarios.create({ data: { empresaId: empresa.id, nombre: 'Tablero CI', username: 'tablero_ci', email: 'tablero@ci.local', password: 'sin-uso', rol: 'admin' } });
  const hoy = diaCalendarioEC();
  const factura = (n, total, pagos) => prisma.facturas.create({ data: {
    empresaId: empresa.id, numeroFactura: `096-001-00000000${n}`, secuencial: `00000000${n}`, rucEmisor: empresa.ruc, razonSocialEmisor: empresa.razonSocial, claveAcceso: String(n).repeat(49), fechaEmision: new Date('2026-01-10T00:00:00Z'),
    tipoIdentificacionComprador: '05', identificacionComprador: '1100000002', razonSocialComprador: 'DEUDOR CI', importeTotal: total,
    estadoSri: 'AUTORIZADO', emisorId: usuario.id, detalles: [], pagos,
  } });
  const credito = await factura(1, 100, [{ formaPago: '20', uid: 'CRE', total: 100, plazo: 30, unidadTiempo: 'dias' }]);
  await factura(2, 50, [{ formaPago: '01', total: 50 }]);
  await prisma.cobros_cliente.create({ data: { empresaId: empresa.id, facturaId: credito.id, numero: 'C-1', monto: 25, metodoPago: 'efectivo', fecha: new Date(`${hoy}T12:00:00Z`) } });
  const token = jwt.sign({ id: usuario.id, empresaId: empresa.id, rol: 'admin', tenantSlug: null }, process.env.JWT_SECRET);
  const server = app.listen(0);
  t.after(async () => { server.closeAllConnections(); await new Promise((r) => server.close(r)); await prisma.$disconnect(); });
  const r = await fetch(`http://127.0.0.1:${server.address().port}/api/cxc/reporte/tablero`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20000) });
  const cuerpo = await r.json();
  assert.equal(r.status, 200, cuerpo.mensaje);
  assert.deepEqual([cuerpo.data.total, cuerpo.data.vencido, cuerpo.data.sinPlazo, cuerpo.data.cobradoMes], [75, 75, 0, 25]);
});
