const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const bcrypt = require('bcryptjs');
const { execFileSync } = require('node:child_process');

const CLAVE = 'Ficticia-2027';
const CLAVE_PANEL = 'clave-ficticia-del-panel';
const DIA = 24 * 60 * 60 * 1000;

// Sin red: el SRI y el correo se sustituyen.
require('../utils/sriContribuyente').obtenerEmpresaSri = async () => null;
const correos = [];
require('../utils/email').enviarConFallback = async (m) => { correos.push(m); return true; };

test('el plan se activa una sola vez y llega a las empresas', async (t) => {
  const url = new URL(process.env.DATABASE_URL || '');
  assert.match(url.pathname, /(^|_)(ci|test|integracion)(_|$)/i);
  execFileSync(process.execPath, ['scripts/migrateMaster.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, DATABASE_MASTER_URL: url.toString() }, stdio: 'pipe' });
  const urlMaster = new URL(url);
  urlMaster.searchParams.set('schema', 'aela_master');
  process.env.DATABASE_MASTER_URL = urlMaster.toString();
  process.env.SUPER_ADMIN_KEY = CLAVE_PANEL;

  const app = require('../app');
  const prisma = require('../config/prisma');
  const master = require('../config/prismaMaster').getPrismaMaster();
  const server = app.listen(0);
  t.after(async () => {
    await new Promise((ok) => server.close(ok));
    await master.$disconnect();
    await prisma.$disconnect();
  });
  const base = `http://127.0.0.1:${server.address().port}/api`;

  const pedir = async (metodo, ruta, { token, body, slug } = {}) => {
    const r = await fetch(base + ruta, {
      method: metodo,
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }), ...(slug && { 'X-Tenant-Slug': slug }) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { estado: r.status, cuerpo: await r.json().catch(() => null) };
  };
  const panel = (metodo, ruta, body) => pedir(metodo, `/super-admin${ruta}`, { token: CLAVE_PANEL, body });

  // El tenant usa la misma base desechable como base propia.
  const slug = 'plan-ci';
  const tenant = await master.tenants.create({ data: {
    slug, plan: 'lite', estado: 'activo', dbName: url.pathname.slice(1), dbHost: url.hostname, dbPort: Number(url.port || 5432),
    dbUser: decodeURIComponent(url.username), dbPass: decodeURIComponent(url.password), emailContacto: 'cliente@ficticio.test',
  } });
  const empresa = await prisma.empresas.create({ data: { ruc: '1790000009201', razonSocial: 'EMPRESA PLAN CI', plan: 'lite', factAnualesMax: 100, maxUsuarios: 3 } });
  await prisma.configuracion_sistema.create({ data: { empresaId: empresa.id, tipoSistema: 'lite', contabilidadHabilitada: false, bancosHabilitado: false } });
  await prisma.usuarios.create({ data: { empresaId: empresa.id, username: 'plan_admin', rol: 'admin', nombre: 'plan_admin', email: 'plan_admin@ficticio.test', password: await bcrypt.hash(CLAVE, 10) } });
  const token = (await pedir('POST', '/auth/login', { slug, body: { login: 'plan_admin', password: CLAVE } })).cuerpo.token;
  const usuario = { token, slug };

  const enEmpresa = async () => {
    const [e, c] = await Promise.all([
      prisma.empresas.findUnique({ where: { id: empresa.id } }),
      prisma.configuracion_sistema.findUnique({ where: { empresaId: empresa.id } }),
    ]);
    return { plan: e.plan, cupo: e.factAnualesMax, tipo: c.tipoSistema, contabilidad: c.contabilidadHabilitada };
  };
  const enTenant = () => master.tenants.findUnique({ where: { id: tenant.id } });
  const solicitar = (extra = {}) => pedir('POST', '/suscripcion-pago/transferencia', { ...usuario, body: { plan: 'pro', periodo: 'mensual', referencia: 'REF-1', ...extra } });

  await t.test('el monto lo pone el servidor y avisa al propietario sin cambiar el plan', async () => {
    const r = await solicitar({ monto: 1, medio: 'efectivo' });
    assert.equal(r.estado, 201);
    assert.equal(r.cuerpo.data.monto, 59);
    const s = await master.solicitudes_pago.findUnique({ where: { id: r.cuerpo.data.id } });
    assert.equal(Number(s.monto), 59);
    assert.equal(s.metadatos.medio, 'efectivo');
    assert.equal(s.estado, 'revision');
    assert.equal((await enEmpresa()).plan, 'lite');
    assert.ok(correos.some((c) => c.to === 'ventas@corpsimtelec.com' && /59/.test(c.text)));
    assert.equal((await solicitar({ plan: 'inexistente' })).estado, 400);
  });

  await t.test('dos aprobaciones a la vez activan una sola vez', async () => {
    const s = await master.solicitudes_pago.findFirst({ where: { tenantId: tenant.id } });
    const [a, b] = await Promise.all([
      panel('POST', `/pagos/${s.id}/aprobar`),
      pedir('POST', `/suscripcion-pago/admin/aprobar/${s.id}`, { token: CLAVE_PANEL }),
    ]);
    assert.deepEqual([a.estado, b.estado], [200, 200]);
    assert.equal(await master.suscripciones.count({ where: { tenantId: tenant.id } }), 1);
    assert.equal((await enTenant()).plan, 'pro');
    assert.deepEqual(await enEmpresa(), { plan: 'pro', cupo: null, tipo: 'pro', contabilidad: true });
    assert.equal((await pedir('GET', '/contabilidad/plan-cuentas', usuario)).estado, 200);
    assert.equal(await prisma.notificaciones.count({ where: { empresaId: empresa.id, tipo: 'PLAN' } }), 1);
    assert.equal(correos.filter((c) => c.to === 'cliente@ficticio.test').length, 1);
  });

  await t.test('una solicitud rechazada no se activa', async () => {
    const s = await master.solicitudes_pago.create({ data: { tenantId: tenant.id, plan: 'pro', periodo: 'anual', monto: 590, proveedor: 'transferencia', estado: 'rechazado' } });
    assert.equal((await panel('POST', `/pagos/${s.id}/aprobar`)).estado, 409);
    assert.equal(await master.suscripciones.count({ where: { tenantId: tenant.id } }), 1);
  });

  await t.test('renovar el mismo plan suma al vencimiento y no baja a nadie', async () => {
    const antes = (await enTenant()).fechaVencimiento;
    const r = await solicitar({ referencia: 'REF-2' });
    await panel('POST', `/pagos/${r.cuerpo.data.id}/aprobar`);
    const despues = (await enTenant()).fechaVencimiento;
    const dias = (despues - antes) / DIA;
    assert.ok(dias >= 28 && dias <= 31, `sumó ${dias} días`);
    assert.equal((await enEmpresa()).plan, 'pro');
  });

  await t.test('las pantallas de la empresa no cambian el plan', async () => {
    assert.equal((await panel('PUT', `/tenants/${tenant.id}`, { plan: 'medium' })).estado, 200);
    assert.equal((await enEmpresa()).plan, 'medium');
    assert.equal((await pedir('PUT', `/empresas/${empresa.id}`, { ...usuario, body: { plan: 'pro', nombreComercial: 'Guardado', modulosHabilitados: { tipoSistema: 'pro' } } })).estado, 200);
    assert.equal((await pedir('PUT', '/configuracion-sistema', { ...usuario, body: { tipoSistema: 'pro', contabilidadHabilitada: true, cajaNombre: 'Caja Uno' } })).estado, 200);
    const e = await enEmpresa();
    assert.equal(e.plan, 'medium');
    assert.equal(e.tipo, 'medium');
    assert.equal(e.contabilidad, false);
    const creada = await pedir('POST', '/empresas', { ...usuario, body: { ruc: '1790000009202', razonSocial: 'SEGUNDA PLAN CI', plan: 'pro' } });
    assert.equal(creada.estado, 201);
    assert.equal(creada.cuerpo.data.plan, 'medium');
  });

  await t.test('guardar otros datos del tenant no toca las empresas', async () => {
    await prisma.empresas.update({ where: { id: empresa.id }, data: { plan: 'pro' } });
    assert.equal((await panel('PUT', `/tenants/${tenant.id}`, { plan: 'medium', nombreContacto: 'Contacto' })).estado, 200);
    assert.equal((await enEmpresa()).plan, 'pro');
    assert.equal((await panel('POST', `/tenants/${tenant.id}/aplicar-plan`)).estado, 200);
    assert.equal((await enEmpresa()).plan, 'medium');
  });

  await t.test('la suscripción manual también llega a las empresas', async () => {
    const r = await panel('POST', `/tenants/${tenant.id}/suscripciones`, { plan: 'pro', periodo: 'anual', monto: 590, fechaFin: '2028-01-31' });
    assert.equal(r.estado, 201);
    assert.equal((await enEmpresa()).plan, 'pro');
  });

  await t.test('las empresas sin tenant cambian de plan desde el panel', async () => {
    const propia = await prisma.empresas.create({ data: { ruc: '1790000009203', razonSocial: 'PRINCIPAL PLAN CI', plan: 'lite' } });
    assert.ok((await panel('GET', '/empresas-principal')).cuerpo.data.some((e) => e.id === propia.id));
    assert.equal((await panel('PUT', `/empresas-principal/${propia.id}/plan`, { plan: 'pro' })).estado, 200);
    assert.equal((await prisma.empresas.findUnique({ where: { id: propia.id } })).plan, 'pro');
    assert.equal((await pedir('PUT', `/super-admin/empresas-principal/${propia.id}/plan`, { body: { plan: 'lite' } })).estado, 401);
  });
});
