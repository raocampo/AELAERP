const test = require('node:test'), assert = require('node:assert/strict'), jwt = require('jsonwebtoken');
const prisma = require('../config/prisma'), app = require('../app');
const { avisarControl } = require('../utils/controlTributario');
test('control fiscal por empresa, solo lectura, exportación y aviso nuevo a las doce horas', async t => {
  assert.match(new URL(process.env.DATABASE_URL).pathname, /^\/aela_test_/);
  const empresas = await Promise.all([0, 1].map(n => prisma.empresas.create({ data: { ruc: `179000000087${n}`, razonSocial: `CONTROL CI ${n}`, plan: 'pro' } })));
  const usuario = await prisma.usuarios.create({ data: { empresaId: empresas[0].id, nombre: 'Control CI', username: 'control_ci', email: 'control@example.invalid', password: 'sin-uso', rol: 'admin' } });
  await prisma.configuracion_sistema.create({ data: { empresaId: empresas[0].id, tipoSistema: 'pro', tributarioHabilitado: true } });
  const crear = (n, mas = {}) => prisma.facturas.create({ data: {
    empresaId: empresas[0].id, claveAcceso: String(8700 + n).padStart(49, '0'), numeroFactura: `087-001-${String(n).padStart(9, '0')}`, establecimiento: '087', puntoEmision: '001', secuencial: String(n).padStart(9, '0'),
    rucEmisor: empresas[0].ruc, razonSocialEmisor: 'Ficticia', tipoIdentificacionComprador: '05', identificacionComprador: '1100000001', razonSocialComprador: 'Cliente ficticio',
    fechaEmision: new Date('2027-01-01Z'), subtotal0: 10, importeTotal: 10, totalIva: 0, detalles: [{ codigoPrincipal: 'CI', descripcion: 'Ficticio', cantidad: 1, precioUnitario: 10, ivaPorcentaje: 0 }], pagos: [{ formaPago: '01', total: 10 }], estadoSri: 'AUTORIZADO', ...mas,
  } });
  await crear(1);
  await crear(2, { anulada: true });
  await crear(4, { estadoSri: 'PENDIENTE_FIRMA', createdAt: new Date(Date.now() - 13 * 3600000) });
  await crear(5, { estadoSri: 'HISTORICO' });
  await crear(9, { empresaId: empresas[1].id });
  const antes = JSON.stringify(await prisma.facturas.findMany({ orderBy: { id: 'asc' } }));
  const server = app.listen(0);
  t.after(async () => { server.closeAllConnections(); await new Promise(r => server.close(r)); await prisma.$disconnect(); });
  const token = jwt.sign({ id: usuario.id, empresaId: empresas[0].id, tenantSlug: null }, process.env.JWT_SECRET);
  const get = query => fetch(`http://127.0.0.1:${server.address().port}/api/control-tributario${query}`, { headers: { Authorization: `Bearer ${token}` } });
  const r = await get('?desde=2027-01-01&hasta=2027-01-01'); assert.equal(r.status, 200);
  const resultado = await r.json(); assert.ok(resultado.data.hallazgos.some(h => h.codigo === 'ATASCADO')); assert.equal(resultado.data.hallazgos.filter(h => h.codigo === 'SECUENCIA').length, 1);
  assert.ok(resultado.data.hallazgos.every(h => !h.numero.includes('000000009')));
  const excel = await get('?formato=xlsx'); assert.equal(excel.status, 200); assert.match(excel.headers.get('content-type'), /spreadsheetml/);
  assert.equal(JSON.stringify(await prisma.facturas.findMany({ orderBy: { id: 'asc' } })), antes, 'el control no escribe comprobantes');
  assert.equal(await avisarControl(prisma, empresas[0].id), 1);
  assert.equal(await avisarControl(prisma, empresas[0].id), 0);
  assert.equal((await get('?desde=2027-02-30')).status, 400);
  await prisma.empresas.update({ where: { id: empresas[0].id }, data: { plan: 'lite' } });
  assert.equal((await get('')).status, 403);
});
