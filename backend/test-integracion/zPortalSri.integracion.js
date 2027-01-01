const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const prisma = require('../config/prisma');
const app = require('../app');

test('las claves enviadas desde el portal del SRI llegan al Buzón', async (t) => {
  assert.match(new URL(process.env.DATABASE_URL || '').pathname, /(^|_)(ci|test|integracion)(_|$)/i);
  const empresa = await prisma.empresas.create({ data: { ruc: '1790000000990', razonSocial: 'PORTAL SRI CI', plan: 'pro' } });
  const usuario = await prisma.usuarios.create({ data: { empresaId: empresa.id, nombre: 'Buzon CI', username: 'portal_sri_ci', email: 'portal_sri@ci.local', password: 'sin-uso', rol: 'admin' } });
  await prisma.configuracion_sistema.create({ data: { empresaId: empresa.id, tipoSistema: 'pro', comprasHabilitadas: true, buzonSriHabilitado: true } });
  const token = jwt.sign({ id: usuario.id, empresaId: empresa.id, rol: 'admin', tenantSlug: null }, process.env.JWT_SECRET);
  const server = app.listen(0);
  const entorno = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production'; // solo así se restringen los orígenes
  t.after(async () => { process.env.NODE_ENV = entorno; server.closeAllConnections(); await new Promise(r => server.close(r)); await prisma.$disconnect(); });
  const url = (ruta) => `http://127.0.0.1:${server.address().port}/api/buzon/sri/sync/${ruta}`;

  const inicio = await fetch(url('iniciar'), { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
  assert.equal(inicio.status, 200);
  const { tokenId } = await inicio.json();
  const clave = '0101202701179000000099000110010010000000011234567813';
  const enviar = (origin) => fetch(url(`${tokenId}/recibir`), {
    method: 'POST', headers: { Origin: origin },
    body: new URLSearchParams({ payload: JSON.stringify({ claves: [clave.slice(0, 49)] }) }),
  });

  assert.equal((await enviar('https://otro.example')).status, 500, 'otros sitios siguen rechazados');
  assert.equal((await enviar('https://srienlinea.sri.gob.ec')).status, 200);
  let estado;
  for (let i = 0; i < 50; i++) {
    estado = await (await fetch(url(`${tokenId}/estado`))).json();
    if (estado.status !== 'procesando') break;
    await new Promise(r => setTimeout(r, 100));
  }
  assert.equal(estado.status, 'done', JSON.stringify(estado));
  assert.equal(estado.result.resultados.length, 1);
});
