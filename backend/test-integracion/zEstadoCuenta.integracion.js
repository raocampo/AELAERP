const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const ExcelJS = require('exceljs');
const prisma = require('../config/prisma');
const email = require('../utils/email');
const app = require('../app');

test('estado de cuenta: el archivo cuadra con la pantalla, por empresa, y no envía sin confirmar', async (t) => {
  assert.match(new URL(process.env.DATABASE_URL || '').pathname, /(^|_)(ci|test|integracion)(_|$)/i);
  const enviados = [];
  t.mock.method(email, 'enviarConFallback', async (m) => { enviados.push(m); return { id: 'ci' }; });
  const [empresa, otra] = await Promise.all([0, 1].map((n) => prisma.empresas.create({ data: { ruc: `179000000431${n}`, razonSocial: `CUENTA CI ${n}`, plan: 'pro' } })));
  const server = app.listen(0);
  t.after(async () => { server.closeAllConnections(); await new Promise(r => server.close(r)); await prisma.$disconnect(); });
  const tokenDe = async (e, n) => {
    await prisma.configuracion_sistema.create({ data: { empresaId: e.id, tipoSistema: 'pro', contabilidadHabilitada: true } });
    const u = await prisma.usuarios.create({ data: { empresaId: e.id, nombre: 'Cuenta CI', username: `cuenta_ci_${n}`, email: `cuenta${n}@ci.local`, password: 'sin-uso', rol: 'admin' } });
    return jwt.sign({ id: u.id, empresaId: e.id, rol: 'admin', tenantSlug: null }, process.env.JWT_SECRET);
  };
  const [token, ajeno] = [await tokenDe(empresa, 0), await tokenDe(otra, 1)];
  const pedir = (ruta, opciones = {}, quien = token) => fetch(`http://127.0.0.1:${server.address().port}/api${ruta}`, { ...opciones, headers: { Authorization: `Bearer ${quien}`, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(15000) });

  const cliente = await prisma.clientes.create({ data: { empresaId: empresa.id, tipoIdentificacion: '05', identificacion: '1100000015', razonSocial: 'Cliente CI' } });
  const proveedor = await prisma.proveedores.create({ data: { empresaId: empresa.id, tipoIdentificacion: '04', identificacion: '1790000004319', razonSocial: 'Proveedor CI' } });
  await prisma.facturas.create({ data: {
    empresaId: empresa.id, clienteId: cliente.id, claveAcceso: '4310'.padEnd(49, '7'), numeroFactura: '099-001-000000001', establecimiento: '099', puntoEmision: '001', secuencial: '000000001',
    rucEmisor: empresa.ruc, razonSocialEmisor: 'CI', tipoIdentificacionComprador: '05', identificacionComprador: cliente.identificacion, razonSocialComprador: cliente.razonSocial,
    fechaEmision: new Date('2026-12-01Z'), subtotal0: 100, importeTotal: 100, totalIva: 0, detalles: [], pagos: [{ formaPago: '20', total: 100 }], estadoSri: 'AUTORIZADO',
  } });
  await prisma.facturas_compra.create({ data: { empresaId: empresa.id, proveedorId: proveedor.id, tipoIdentificacionProveedor: '04', identificacionProveedor: proveedor.identificacion, razonSocialProveedor: proveedor.razonSocial, numeroFactura: '099-001-000000002', fechaEmision: new Date('2026-12-01Z'), importeTotal: 40, subtotal0: 40, pagos: [], detalles: [] } });

  for (const [modulo, campo, id, lista, saldo] of [['cxc', 'clienteId', cliente.id, 'facturas', '100.00'], ['cxp', 'proveedorId', proveedor.id, 'compras', '40.00']]) {
    const pantalla = (await (await pedir(`/${modulo}/reporte/estado-cuenta?${campo}=${id}`)).json()).data;
    assert.equal(pantalla[lista].reduce((s, d) => s + d.saldoPendiente, 0).toFixed(2), saldo);
    const excel = await pedir(`/${modulo}/reporte/estado-cuenta/exportar?${campo}=${id}&formato=xlsx`);
    assert.equal(excel.status, 200);
    const libro = new ExcelJS.Workbook(); await libro.xlsx.load(Buffer.from(await excel.arrayBuffer()));
    const hoja = libro.getWorksheet('Documentos');
    assert.equal(hoja.getRow(hoja.rowCount).getCell(6).value, saldo);
    const pdf = await pedir(`/${modulo}/reporte/estado-cuenta/exportar?${campo}=${id}&formato=pdf`);
    assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
    assert.equal((await pedir(`/${modulo}/reporte/estado-cuenta/exportar?${campo}=${id}`, {}, ajeno)).status, 404);
  }

  const enviar = (cuerpo, quien) => pedir('/cxc/reporte/estado-cuenta/enviar', { method: 'POST', body: JSON.stringify(cuerpo) }, quien);
  assert.equal((await enviar({ clienteId: cliente.id, email: 'a@example.invalid' })).status, 400);
  assert.equal((await enviar({ clienteId: cliente.id, email: 'a@example.invalid, b@example.invalid', confirmado: true })).status, 400);
  assert.equal((await enviar({ clienteId: cliente.id, email: 'a@example.invalid', confirmado: true }, ajeno)).status, 404);
  assert.equal(enviados.length, 0);
  assert.equal((await enviar({ clienteId: cliente.id, email: 'a@example.invalid', confirmado: true })).status, 200);
  assert.equal(enviados.length, 1);
  assert.equal(enviados[0].to, 'a@example.invalid');

  await prisma.empresas.update({ where: { id: empresa.id }, data: { plan: 'lite' } });
  assert.equal((await pedir(`/cxc/reporte/estado-cuenta/exportar?clienteId=${cliente.id}`)).status, 403);
});
