const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const prisma = require('../config/prisma');
const app = require('../app');
test('sin correo filtra empresa, consumidor final, estado, período y plan sin enviar', async t => {
  assert.match(new URL(process.env.DATABASE_URL).pathname, /^\/aela_test_/);
  const empresas = await Promise.all([0, 1, 2, 3].map(n => prisma.empresas.create({ data: {
    ruc: `179000000088${n}`, razonSocial: `CORREO CI ${n}`, plan: n === 2 || n === 3 ? 'lite' : 'pro',
    ...(n === 3 ? { modulosContratados: ['facturacionHabilitada'] } : {}),
  } })));
  const usuarios = await Promise.all(empresas.map((e, n) => prisma.usuarios.create({ data: { empresaId: e.id, nombre: `Correo CI ${n}`, username: `correo_ci_${n}`, email: `correo${n}@example.invalid`, password: 'sin-uso', rol: 'admin' } })));
  for (const e of empresas) await prisma.configuracion_sistema.create({ data: { empresaId: e.id, tipoSistema: e.plan, facturacionHabilitada: true } });
  let siguiente = 100;
  const crear = (cambios = {}) => {
    const i = siguiente++;
    return prisma.facturas.create({ data: {
      empresaId: empresas[0].id, claveAcceso: String(i).padStart(49, '0'), numeroFactura: `088-001-${String(i).padStart(9, '0')}`,
      secuencial: String(i).padStart(9, '0'), rucEmisor: empresas[0].ruc, razonSocialEmisor: 'CI',
      tipoIdentificacionComprador: '05', identificacionComprador: '1100000001', razonSocialComprador: 'Comprador ficticio',
      emailComprador: 'ficticio@example.invalid', fechaEmision: new Date('2027-01-01Z'), detalles: [], pagos: [], estadoSri: 'AUTORIZADO', ...cambios,
    } });
  };
  await crear({ correoEstado: 'ERROR' });
  await crear({ correoEstado: 'SIN_DESTINATARIO', emailComprador: null });
  await crear({ correoEstado: null });
  await crear({ correoEstado: 'ENVIADO' });
  await crear({ tipoIdentificacionComprador: '07', identificacionComprador: '9999999999999' });
  await crear({ anulada: true });
  await crear({ estadoSri: 'PENDIENTE_FIRMA' });
  await crear({ empresaId: empresas[1].id, correoEstado: 'ERROR' });
  const server = app.listen(0);
  t.after(async () => { server.closeAllConnections(); await new Promise(r => server.close(r)); await prisma.$disconnect(); });
  const pedir = async (consulta = '', n = 0) => {
    const token = jwt.sign({ id: usuarios[n].id, empresaId: empresas[n].id, tenantSlug: null }, process.env.JWT_SECRET);
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api/facturas/sin-correo${consulta}`, { headers: { Authorization: `Bearer ${token}` } });
    return { status: r.status, data: await r.json() };
  };
  const todas = await pedir();
  assert.equal(todas.status, 200, JSON.stringify(todas.data));
  assert.equal(todas.data.total, 3);
  assert.equal(todas.data.pendientes, 2);
  for (const grupo of ['ERROR', 'SIN_DESTINATARIO', 'SIN_REGISTRO']) {
    const r = await pedir(`?grupo=${grupo}`); assert.equal(r.data.total, 1); assert.equal(r.data.data[0].grupo, grupo);
  }
  assert.equal((await pedir('?limit=1&page=2')).data.data.length, 1);
  assert.equal((await pedir('?desde=2027-01-02')).data.total, 0);
  assert.equal((await pedir('?hasta=2027-02-30')).status, 400);
  assert.equal((await pedir('', 2)).status, 403);
  assert.equal((await pedir('', 3)).status, 200);
  await prisma.configuracion_sistema.update({ where: { empresaId: empresas[0].id }, data: { facturacionHabilitada: false } });
  assert.equal((await pedir()).status, 403);
});
