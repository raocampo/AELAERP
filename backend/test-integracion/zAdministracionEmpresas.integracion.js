const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

// La consulta al SRI se sustituye: las pruebas no salen de esta máquina.
const sri = require('../utils/sriContribuyente');
sri.obtenerEmpresaSri = async () => null;

const CLAVE = 'Ficticia-2027';

test('cada administrador gestiona las empresas que le corresponden', async (t) => {
  assert.match(new URL(process.env.DATABASE_URL || '').pathname, /(^|_)(ci|test|integracion)(_|$)/i);
  const app = require('../app');
  const prisma = require('../config/prisma');
  const server = app.listen(0);
  t.after(async () => { await new Promise((ok) => server.close(ok)); await prisma.$disconnect(); });
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const password = await bcrypt.hash(CLAVE, 10);

  const empresa = (n) => prisma.empresas.create({ data: { ruc: `179000000910${n}`, razonSocial: `EMPRESA FICTICIA ${n}`, plan: 'pro' } });
  const usuario = (empresaId, username, rol) => prisma.usuarios.create({ data: { empresaId, username, rol, nombre: username, email: `${username}@ficticio.test`, password } });
  const [uno, dos, tres] = [await empresa(1), await empresa(2), await empresa(3)];
  const principal = await usuario(uno.id, 'perm_principal', 'admin');
  const titular = await usuario(uno.id, 'perm_titular', 'operador');
  // Contador en la empresa 2 y administrador asignado únicamente en la 3.
  const asignado = await usuario(dos.id, 'perm_asignado', 'contador');
  await prisma.usuario_empresas.create({ data: { usuarioId: asignado.id, empresaId: tres.id, rol: 'admin' } });

  const pedir = async (metodo, ruta, token, body) => {
    const r = await fetch(base + ruta, { method: metodo, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { estado: r.status, cuerpo: await r.json().catch(() => null) };
  };
  const sesion = async (login, empresaId) => {
    const { cuerpo } = await pedir('POST', '/auth/login', null, { login, password: CLAVE });
    if (!empresaId) return cuerpo.token;
    return (await pedir('POST', '/auth/cambiar-empresa', cuerpo.token, { empresaId })).cuerpo.token;
  };
  const nuevo = (username, empresaId) => ({ nombre: username, username, email: `${username}@ficticio.test`, password: CLAVE, rol: 'operador', ...(empresaId ? { empresaId } : {}) });

  const deAsignado = await sesion('perm_asignado', tres.id);
  const foto = async () => ({
    empresa: await prisma.empresas.findUnique({ where: { id: uno.id } }),
    usuarios: await prisma.usuarios.findMany({ where: { id: { in: [principal.id, titular.id] } }, orderBy: { id: 'asc' } }),
    total: await prisma.usuarios.count(),
    accesos: await prisma.usuario_empresas.findMany({ where: { empresaId: uno.id } }),
  });

  await t.test('una empresa que no administra responde 403 y queda igual', async () => {
    const antes = await foto();
    const acciones = [
      ['PUT', `/empresas/${uno.id}`, { nombreComercial: 'Otro nombre' }],
      ['GET', `/empresas/${uno.id}/usuarios`],
      ['POST', `/empresas/${uno.id}/usuarios`, { usuarioId: asignado.id, rol: 'admin' }],
      ['DELETE', `/empresas/${uno.id}/usuarios/${titular.id}`],
      ['POST', '/usuarios', nuevo('perm_ajeno', uno.id)],
      ['POST', `/usuarios/${titular.id}/reasignar-empresa`],
    ];
    for (const [metodo, ruta, body] of acciones) {
      assert.equal((await pedir(metodo, ruta, deAsignado, body)).estado, 403, `${metodo} ${ruta}`);
    }
    assert.deepEqual(await foto(), antes);
  });

  await t.test('el administrador asignado gestiona su empresa', async () => {
    assert.equal((await pedir('PUT', `/empresas/${tres.id}`, deAsignado, { nombreComercial: 'Tres' })).estado, 200);
    const creado = await pedir('POST', '/usuarios', deAsignado, nuevo('perm_de_tres'));
    assert.equal(creado.estado, 201);
    assert.equal((await pedir('PUT', `/usuarios/${creado.cuerpo.data.id}`, deAsignado, { nombre: 'Renombrado' })).estado, 200);
    assert.equal((await pedir('GET', `/empresas/${tres.id}/usuarios`, deAsignado)).estado, 200);
    assert.equal((await pedir('POST', `/empresas/${tres.id}/usuarios`, deAsignado, { usuarioId: titular.id, rol: 'operador' })).estado, 201);
    assert.equal((await pedir('DELETE', `/empresas/${tres.id}/usuarios/${titular.id}`, deAsignado)).estado, 200);
  });

  await t.test('quien crea una empresa puede administrarla', async () => {
    const creada = await pedir('POST', '/empresas', deAsignado, { ruc: '1790000009104', razonSocial: 'EMPRESA FICTICIA 4' });
    assert.equal(creada.estado, 201);
    const cuatro = creada.cuerpo.data.id;
    assert.equal((await pedir('PUT', `/empresas/${cuatro}`, deAsignado, { nombreComercial: 'Cuatro' })).estado, 200);
    assert.equal((await pedir('POST', '/usuarios', deAsignado, nuevo('perm_de_cuatro', cuatro))).estado, 201);
    // Con dos empresas administradas puede mover usuarios entre ellas.
    const movible = await prisma.usuarios.findUnique({ where: { username: 'perm_de_cuatro' } });
    assert.equal((await pedir('POST', `/usuarios/${movible.id}/reasignar-empresa`, deAsignado)).estado, 200);
    assert.equal((await prisma.usuarios.findUnique({ where: { id: movible.id } })).empresaId, tres.id);
  });

  await t.test('el administrador principal sigue gestionando todas las empresas', async () => {
    const dePrincipal = await sesion('perm_principal');
    for (const e of [dos, tres]) {
      assert.equal((await pedir('PUT', `/empresas/${e.id}`, dePrincipal, { nombreComercial: 'Revisada' })).estado, 200);
      assert.equal((await pedir('GET', `/empresas/${e.id}/usuarios`, dePrincipal)).estado, 200);
    }
    assert.equal((await pedir('POST', '/usuarios', dePrincipal, nuevo('perm_de_dos', dos.id))).estado, 201);
    assert.equal((await pedir('POST', `/empresas/${dos.id}/usuarios`, dePrincipal, { usuarioId: titular.id, rol: 'operador' })).estado, 201);
    assert.equal((await pedir('DELETE', `/empresas/${dos.id}/usuarios/${titular.id}`, dePrincipal)).estado, 200);
    assert.equal((await pedir('POST', `/usuarios/${asignado.id}/reasignar-empresa`, dePrincipal)).estado, 200);
    const creada = await pedir('POST', '/empresas', dePrincipal, { ruc: '1790000009105', razonSocial: 'EMPRESA FICTICIA 5' });
    assert.equal(creada.estado, 201);
    assert.equal(await prisma.usuario_empresas.count({ where: { usuarioId: principal.id } }), 0);
  });
});
