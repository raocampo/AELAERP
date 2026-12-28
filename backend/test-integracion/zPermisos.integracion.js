const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const prisma = require('../config/prisma');
const app = require('../app');

test('permisos de clientes, importación, proformas e impresora con usuarios reales', async (t) => {
  assert.match(new URL(process.env.DATABASE_URL || '').pathname, /(^|_)(ci|test|integracion)(_|$)/i);
  const empresa = await prisma.empresas.create({ data: { ruc: '1790000000021', razonSocial: 'PERMISOS CI' } });
  await prisma.configuracion_sistema.create({ data: { empresaId: empresa.id, tipoSistema: 'pro' } });
  const roles = ['admin', 'supervisor', 'contador', 'facturador', 'cajero', 'vendedor', 'mesero', 'cocina'];
  const tokens = {};
  for (const rol of roles) {
    const u = await prisma.usuarios.create({ data: { nombre: rol, username: `permisos_${rol}`, email: `${rol}@permisos.ci`, password: 'sin-uso', rol, empresaId: empresa.id } });
    tokens[rol] = jwt.sign({ id: u.id, empresaId: empresa.id, rol, tenantSlug: null }, process.env.JWT_SECRET);
  }
  const server = app.listen(0);
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await prisma.$disconnect(); });
  const peticion = async (rol, ruta, body = {}, method = 'POST') => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api${ruta}`, { method, headers: { Authorization: `Bearer ${tokens[rol]}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  for (const rol of ['mesero', 'cocina']) {
    for (const [method, ruta] of [['POST','/clientes'], ['PUT','/clientes/1'], ['POST','/clientes/importar-excel'], ['POST','/facturas/importar/preview'], ['POST','/facturas/importar/xml-preview'], ['POST','/facturas/importar/claves-preview'], ['POST','/proformas'], ['PUT','/proformas/1'], ['POST','/proformas/1/estado'], ['POST','/proformas/1/marcar-convertida'], ['POST','/proformas/1/enviar-email'], ['POST','/proformas/1/anular'], ['PUT','/impresora/config']]) {
      assert.equal((await peticion(rol, ruta, {}, method)).status, 403, `${rol} ${ruta}`);
    }
  }
  for (const rol of roles.slice(0, 6)) {
    const creada = await peticion(rol, '/clientes', { tipoIdentificacion: '06', identificacion: `CI-${rol}`, razonSocial: `Cliente ${rol}` });
    assert.equal(creada.status, 201, JSON.stringify(creada));
    assert.equal((await peticion(rol, `/clientes/${creada.body.data.id}`, { telefono: '0991112233' }, 'PUT')).status, 200);
    const puedeImportar = ['admin','supervisor','contador'].includes(rol);
    for (const ruta of ['/clientes/importar-excel','/facturas/importar/preview']) {
      assert.equal((await peticion(rol,ruta)).status, puedeImportar ? 400 : 403, `${rol} ${ruta}`);
    }
  }
  for (const rol of ['admin','contador']) assert.equal((await peticion(rol,'/impresora/config',{ impresoraAncho: 58 },'PUT')).status, 200);
  assert.equal((await prisma.configuracion_sistema.findUnique({ where: { empresaId: empresa.id } })).impresoraAncho, 58);
  const proforma = await peticion('facturador','/proformas',{ razonSocial:'Cliente CI', detalles:[{ descripcion:'Servicio', cantidad:1, precioUnitario:10, tarifaIva:0 }] });
  assert.equal(proforma.status, 201, JSON.stringify(proforma));
  const [fila] = await prisma.$queryRaw`SELECT id FROM proformas WHERE id=${proforma.body.data.id} AND "empresaId"=${empresa.id}`;
  assert.ok(fila);
  // Un permiso adicional funciona igual en la pantalla y en las escrituras API.
  const extra = await prisma.usuarios.create({ data: { nombre: 'Extra CI', username: 'proformas_extra_ci', email: 'extra@permisos.ci', password: 'sin-uso', rol: 'mesero', empresaId: empresa.id, permisosExtra: ['proformas.gestionar'] } });
  tokens.extra = jwt.sign({ id: extra.id, empresaId: empresa.id, rol: 'mesero', tenantSlug: null }, process.env.JWT_SECRET);
  const datos = { tipoIdentificacion: '06', identificacion: 'CI-EXTRA', razonSocial: 'Cliente extra', detalles: [{ descripcion: 'Servicio extra', cantidad: 1, precioUnitario: 10, ivaPorcentaje: 0 }] };
  const nueva = await peticion('extra', '/proformas', datos);
  assert.equal(nueva.status, 201, JSON.stringify(nueva));
  assert.equal((await peticion('extra', `/proformas/${nueva.body.data.id}`, datos, 'PUT')).status, 200);
  assert.equal((await peticion('extra', `/proformas/${nueva.body.data.id}/estado`, { nuevoEstado: 'ENVIADA' })).status, 200);
  for (const rol of ['extra','facturador','contador','cajero']) {
    if (!tokens[rol]) continue;
    assert.equal((await peticion(rol, `/proformas/${nueva.body.data.id}/anular`)).status, 403);
    if (rol !== 'facturador') assert.equal((await peticion(rol, `/proformas/${nueva.body.data.id}/marcar-convertida`)).status, 403);
  }
  await prisma.usuarios.update({ where: { id: extra.id }, data: { permisosExtra: ['proformas.gestionar', 'proformas.anular'] } });
  assert.equal((await peticion('extra', `/proformas/${nueva.body.data.id}/anular`)).status, 200);
  const otra = await peticion('extra', '/proformas', datos);
  assert.equal(otra.status, 201);
  await prisma.usuarios.update({ where: { id: extra.id }, data: { permisosExtra: ['proformas.gestionar', 'proformas.convertir'] } });
  assert.equal((await peticion('extra', `/proformas/${otra.body.data.id}/marcar-convertida`)).status, 200);
  assert.equal((await peticion('extra', '/facturas', {})).status, 403, 'Convertir no concede permiso para emitir facturas');
  await prisma.usuarios.update({ where: { id: extra.id }, data: { permisosExtra: [] } });
  assert.equal((await peticion('extra', '/proformas', datos)).status, 403);

});
