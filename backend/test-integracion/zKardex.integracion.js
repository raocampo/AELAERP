const test = require('node:test'), assert = require('node:assert/strict'), jwt = require('jsonwebtoken');
const prisma = require('../config/prisma'), app = require('../app');
test('Kardex XLSX/PDF conserva cantidades y costos registrados sin mezclar empresas', async t => {
  assert.match(new URL(process.env.DATABASE_URL).pathname, /^\/aela_test_/);
  const empresas = await Promise.all([0, 1].map(n => prisma.empresas.create({ data: { ruc: `179000000082${n}`, razonSocial: `KARDEX CI ${n}`, plan: 'pro' } })));
  const usuario = await prisma.usuarios.create({ data: { empresaId: empresas[0].id, nombre: 'Kardex CI', username: 'kardex_ci', email: 'kardex@example.invalid', password: 'sin-uso', rol: 'admin' } });
  await prisma.configuracion_sistema.create({ data: { empresaId: empresas[0].id, tipoSistema: 'pro', inventarioHabilitado: true } });
  const productos = await Promise.all(empresas.map((e, n) => prisma.productos_servicios.create({ data: { empresaId: e.id, codigoPrincipal: `KARDEX${n}`, nombre: 'Producto ficticio', precioUnitario: 3, inventariable: true, stockActual: 9, costoUnitario: 2 } })));
  for (const [i, a, b] of [[1,0,10],[2,10,8],[3,8,9]]) await prisma.movimientos_inventario.create({ data: { empresaId: empresas[0].id, productoId: productos[0].id, tipo: 'PRUEBA', cantidad: b - a, stockAnterior: a, stockNuevo: b, costoUnitario: 2, createdAt: new Date(`2027-01-0${i}T15:00:00Z`) } });
  const server = app.listen(0); t.after(async () => { server.closeAllConnections(); await new Promise(r => server.close(r)); await prisma.$disconnect(); });
  const token = jwt.sign({ id: usuario.id, empresaId: empresas[0].id, tenantSlug: null }, process.env.JWT_SECRET);
  const get = (id, q = '') => fetch(`http://127.0.0.1:${server.address().port}/api/kardex/${id}${q}`, { headers: { Authorization: `Bearer ${token}` } });
  const r = await get(productos[0].id); assert.equal(r.status, 200); const datos = await r.json(); assert.equal(datos.data.cierre.valor, '18.00'); assert.equal(datos.data.filas.length, 3);
  const xlsx = await get(productos[0].id, '?formato=xlsx'); const ExcelJS = require('exceljs'), libro = new ExcelJS.Workbook(); await libro.xlsx.load(await xlsx.arrayBuffer()); assert.equal(libro.worksheets[0].rowCount, 6); assert.equal(libro.worksheets[0].getCell('J6').value, '18.00');
  const pdf = await get(productos[0].id, '?formato=pdf'); assert.equal(pdf.status, 200); assert.ok(Buffer.from(await pdf.arrayBuffer()).subarray(0,5).equals(Buffer.from('%PDF-')));
  assert.equal((await get(productos[1].id)).status, 404); assert.equal((await get(productos[0].id, '?desde=2027-02-30')).status, 400);
  assert.equal((await get(2147483648)).status, 400);
  assert.equal(Number((await prisma.productos_servicios.findUnique({ where: { id: productos[0].id } })).stockActual), 9);
});
