const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const prisma = require('../config/prisma');
const app = require('../app');

// El estado suspendido se simula escribiéndolo en la base: no se consulta al SRI.
test('RUC suspendido: no emite ningún comprobante y sigue pudiendo consultar', async (t) => {
  assert.match(new URL(process.env.DATABASE_URL || '').pathname, /(^|_)(ci|test|integracion)(_|$)/i);
  const ruc = '1790000000991';
  const empresa = await prisma.empresas.create({ data: { ruc, razonSocial: 'RUC CI', plan: 'pro' } });
  await prisma.configuracion_sistema.create({ data: { empresaId: empresa.id, tipoSistema: 'pro', facturacionHabilitada: true, retencionesHabilitadas: true, liquidacionesHabilitadas: true } });
  const config = await prisma.configuracion_sri.create({ data: { empresaId: empresa.id, ruc, razonSocial: empresa.razonSocial, dirMatriz: 'Loja', establecimiento: '096', puntoEmision: '001', activo: true, estadoRucSri: 'SUSPENDIDO', estadoRucDe: ruc } });
  const usuario = await prisma.usuarios.create({ data: { empresaId: empresa.id, nombre: 'RUC CI', username: 'ruc_ci', email: 'ruc@ci.local', password: 'sin-uso', rol: 'admin' } });
  const token = jwt.sign({ id: usuario.id, empresaId: empresa.id, rol: 'admin', tenantSlug: null }, process.env.JWT_SECRET);
  const server = app.listen(0);
  t.after(async () => { server.closeAllConnections(); await new Promise((r) => server.close(r)); await prisma.$disconnect(); });
  const pedir = async (metodo, ruta, cuerpo) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api${ruta}`, { method: metodo, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: metodo === 'GET' ? undefined : JSON.stringify(cuerpo || {}), signal: AbortSignal.timeout(20000) });
    return { estado: r.status, cuerpo: await r.text() };
  };
  const nota = {
    tipoIdentificacion: '07', identificacion: '9999999999999', razonSocial: 'CONSUMIDOR FINAL',
    detalles: [{ descripcion: 'Servicio', cantidad: 1, precioUnitario: 3 }], formaPago: 'Efectivo', pagos: [{ formaPago: 'Efectivo', total: 3 }],
  };
  for (const ruta of ['/facturas', '/notas-venta', '/facturas/notas-credito', '/notas-debito', '/retenciones', '/liquidaciones-compra', '/guias-remision']) {
    const r = await pedir('POST', ruta, nota);
    assert.match(r.cuerpo, /SUSPENDIDO/, `${ruta} → ${r.estado} ${r.cuerpo}`);
    assert.ok(r.estado === 400 || r.estado === 403, `${ruta} → ${r.estado}`);
  }
  assert.equal(await prisma.notas_venta.count({ where: { empresaId: empresa.id } }), 0);
  assert.equal((await pedir('GET', '/notas-venta')).estado, 200);
  assert.equal((await pedir('GET', '/facturas')).estado, 200);

  // No verificado: avisa en pantalla, pero no bloquea.
  await prisma.configuracion_sri.update({ where: { id: config.id }, data: { estadoRucSri: null } });
  assert.equal((await pedir('POST', '/notas-venta', nota)).estado, 201);
});
