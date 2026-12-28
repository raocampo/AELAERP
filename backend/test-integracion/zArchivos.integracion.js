const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const prisma = require('../config/prisma');
const app = require('../app');

test('descarga de nota de débito con sesión y empresa real en PostgreSQL', async (t) => {
  assert.match(new URL(process.env.DATABASE_URL || '').pathname, /(^|_)(ci|test|integracion)(_|$)/i);
  t.after(() => prisma.$disconnect());
  const empresas = await Promise.all([1, 2].map((n) => prisma.empresas.create({ data: { ruc: `179000000001${n}`, razonSocial: `DOCUMENTOS CI ${n}` } })));
  const usuario = await prisma.usuarios.create({ data: { nombre: 'Documentos CI', username: 'documentos_ci', email: 'documentos@ci.local', password: 'prueba', rol: 'admin', empresaId: empresas[0].id } });
  for (const e of empresas) await prisma.configuracion_sri.create({ data: { empresaId: e.id, ruc: e.ruc, razonSocial: e.razonSocial, dirMatriz: 'Quito', ambiente: 1 } });
  const notas = await Promise.all(empresas.map((e, i) => prisma.notas_debito.create({ data: {
    empresaId: e.id, rucEmisor: e.ruc, claveAcceso: String(i + 4).repeat(49), numero: `001-001-00000000${i + 1}`, secuencial: `00000000${i + 1}`,
    numeroDocSustento: '001-001-000000001', fechaEmisionDocSustento: new Date(), fechaEmision: new Date(),
    tipoIdentificacionComprador: '07', identificacionComprador: '9999999999999', razonSocialComprador: `CLIENTE CI ${i}`, motivos: [{ razon: 'Servicio CI', valor: 10 }], totalSinImpuestos: 10, totalIva: 1.5, valorTotal: 11.5,
  } })));
  const token = jwt.sign({ id: usuario.id, empresaId: empresas[0].id, rol: 'admin', tenantSlug: null }, process.env.JWT_SECRET);
  const server = app.listen(0);
  try {
    const base = `http://127.0.0.1:${server.address().port}/api/notas-debito`;
    const propia = await fetch(`${base}/${notas[0].id}/pdf`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(propia.status, 200, await (propia.status !== 200 ? propia.text() : Promise.resolve('')));
    assert.match(propia.headers.get('content-type'), /application\/pdf/);
    assert.equal(Buffer.from(await propia.arrayBuffer()).subarray(0, 4).toString(), '%PDF');
    const ajena = await fetch(`${base}/${notas[1].id}/pdf`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(ajena.status, 404);
    const retirada = await fetch(`http://127.0.0.1:${server.address().port}/api/facturas/configuracion/mover-cert?to=prueba`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(retirada.status, 404);
  } finally { await new Promise((resolve) => server.close(resolve)); }
});
