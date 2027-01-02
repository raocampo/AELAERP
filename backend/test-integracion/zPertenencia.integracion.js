const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const jwt = require('jsonwebtoken');
const prisma = require('../config/prisma');
const referencias = require('../utils/referenciasEmpresa');
const app = require('../app');

test('registros enlazados desde una petición: pertenencia a la empresa activa', { timeout: 90000 }, async (t) => {
  const url = new URL(process.env.DATABASE_URL);
  assert.match(url.pathname, /(^|_)(ci|test|integracion)(_|$)/i);
  delete process.env.REFERENCIAS_EMPRESA;
  execFileSync(process.execPath, ['scripts/migrateMaster.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, DATABASE_MASTER_URL: url.toString() }, stdio: 'pipe' });
  const urlMaster = new URL(url); urlMaster.searchParams.set('schema', 'aela_master');
  process.env.DATABASE_MASTER_URL = urlMaster.toString();
  const master = require('../config/prismaMaster').getPrismaMaster();

  const nueva = (ruc, razonSocial) => prisma.empresas.create({ data: { ruc, razonSocial, plan: 'pro' } });
  const propia = await nueva('1790000000971', 'PERTENENCIA UNO');
  const ajena = await nueva('1790000000972', 'PERTENENCIA DOS');
  // La API externa trabaja sobre la primera empresa de la base.
  const externa = await prisma.empresas.findFirst();
  const usuario = await prisma.usuarios.create({ data: { empresaId: propia.id, nombre: 'Pertenencia', username: 'pertenencia_ci', email: 'pertenencia@ci.local', password: 'x', rol: 'admin' } });

  const datos = async (empresa, sufijo) => {
    const empresaId = empresa.id;
    return {
      cliente: await prisma.clientes.create({ data: { empresaId, tipoIdentificacion: '06', identificacion: `PERT-${sufijo}`, razonSocial: `CLIENTE ${sufijo}` } }),
      proveedor: await prisma.proveedores.create({ data: { empresaId, tipoIdentificacion: '06', identificacion: `PERT-P-${sufijo}`, razonSocial: `PROVEEDOR ${sufijo}` } }),
      departamento: await prisma.departamentos.create({ data: { empresaId, nombre: `DEPARTAMENTO ${sufijo}` } }),
      cuenta: await prisma.plan_cuentas.create({ data: { empresaId, codigo: `9.9.${sufijo}`, nombre: `CUENTA ${sufijo}`, tipo: 'ACTIVO', naturaleza: 'DEUDORA', nivel: 3 } }),
      banco: await prisma.bancos.create({ data: { empresaId, nombre: `BANCO ${sufijo}`, banco: 'Prueba', numeroCuenta: `PERT-${sufijo}` } }),
      factura: await prisma.facturas.create({ data: { empresaId, rucEmisor: empresa.ruc, razonSocialEmisor: empresa.razonSocial, detalles: [], pagos: [], numeroFactura: `097-097-00000097${sufijo}`, secuencial: `00000097${sufijo}`, establecimiento: '097', puntoEmision: '097', fechaEmision: new Date(), tipoIdentificacionComprador: '06', identificacionComprador: 'PERT', razonSocialComprador: 'Cliente de prueba', claveAcceso: `97${sufijo}`.padStart(49, '0'), importeTotal: 10, totalIva: 0 } }),
    };
  };
  const mia = await datos(propia, '1');
  const otra = await datos(ajena, '2');
  const deExterna = await datos(externa, '3');

  const tenant = await master.tenants.create({ data: { slug: 'pertenencia-ci', plan: 'pro', estado: 'activo', dbName: url.pathname.slice(1), dbHost: url.hostname, dbPort: Number(url.port || 5432), dbUser: decodeURIComponent(url.username), dbPass: decodeURIComponent(url.password), brandConfig: { apiKey: 'ext-pertenencia-sin-valor-real' } } });
  const server = app.listen(0);
  t.after(async () => {
    delete process.env.REFERENCIAS_EMPRESA;
    server.closeAllConnections(); await new Promise((r) => server.close(r));
    await require('../config/prismaTenant').removeTenantFromPool(tenant.slug);
    await master.$disconnect(); await prisma.$disconnect();
  });
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const token = jwt.sign({ id: usuario.id, empresaId: propia.id, rol: 'admin', tenantSlug: null }, process.env.JWT_SECRET);
  const pedir = async (ruta, body, { method = body ? 'POST' : 'GET', headers = { Authorization: `Bearer ${token}` } } = {}) => {
    const r = await fetch(base + ruta, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(12000) });
    const texto = await r.text(); let json; try { json = JSON.parse(texto); } catch { /* no es JSON */ }
    return { status: r.status, json, texto };
  };

  // ── Rutas que bloquean siempre ─────────────────────────────────────────────
  const proforma = async (id) => prisma.$executeRawUnsafe(`INSERT INTO proformas ("empresaId", numero, "razonSocial", "clienteId", secuencial) VALUES ($1, $2, 'x', NULL, $3)`, propia.id, `PRF-PERT-${id}`, id);
  await proforma(1);
  const [{ id: proformaId }] = await prisma.$queryRawUnsafe(`SELECT id FROM proformas WHERE "empresaId" = $1`, propia.id);
  const facturaAntes = await prisma.facturas.findUnique({ where: { id: otra.factura.id } });
  let r = await pedir(`/proformas/${proformaId}/marcar-convertida`, { facturaId: otra.factura.id });
  assert.equal(r.status, 404, r.texto);
  assert.deepEqual(await prisma.facturas.findUnique({ where: { id: otra.factura.id } }), facturaAntes);
  r = await pedir(`/proformas/${proformaId}/marcar-convertida`, { facturaId: mia.factura.id });
  assert.equal(r.status, 200, r.texto);

  const cargo = await pedir('/talento-humano/cargos', { nombre: 'Cargo propio', departamentoId: mia.departamento.id });
  assert.equal(cargo.status, 201, cargo.texto);
  for (const [ruta, body, method] of [
    ['/talento-humano/cargos', { nombre: 'Cargo', departamentoId: otra.departamento.id }],
    [`/talento-humano/cargos/${cargo.json.data.id}`, { departamentoId: otra.departamento.id }, 'PUT'],
    ['/bancos', { nombre: 'n', banco: 'b', numeroCuenta: 'PERT-N', cuentaContableId: otra.cuenta.id }],
    [`/bancos/${mia.banco.id}`, { cuentaContableId: otra.cuenta.id }, 'PUT'],
    ['/anticipos/clientes', { nombreCliente: 'x', monto: 1, metodoPago: 'transferencia', clienteId: otra.cliente.id }],
    [`/bancos/${mia.banco.id}/cheques`, { numero: '1', beneficiario: 'x', monto: 1, proveedorId: otra.proveedor.id }],
  ]) {
    r = await pedir(ruta, body, method ? { method } : {});
    assert.equal(r.status, 404, `${ruta}: ${r.texto}`);
    assert.doesNotMatch(r.texto, /DOS|2\b.*CUENTA|DEPARTAMENTO 2|CUENTA 2/);
  }
  assert.equal(await prisma.anticipos_cliente.count({ where: { empresaId: propia.id } }), 0);
  assert.equal(await prisma.cheques.count({ where: { empresaId: propia.id } }), 0);
  for (const [ruta, body] of [
    ['/bancos', { nombre: 'n', banco: 'b', numeroCuenta: 'PERT-OK', cuentaContableId: mia.cuenta.id }],
    ['/anticipos/clientes', { nombreCliente: 'x', monto: 1, metodoPago: 'transferencia', clienteId: mia.cliente.id }],
    [`/bancos/${mia.banco.id}/cheques`, { numero: '2', beneficiario: 'x', monto: 1, proveedorId: mia.proveedor.id }],
  ]) {
    r = await pedir(ruta, body);
    assert.equal(r.status, 201, `${ruta}: ${r.texto}`);
  }

  // ── Comprobación común ─────────────────────────────────────────────────────
  referencias._interno.reiniciar();
  const cheque = { numero: '3', banco: 'x', monto: 1, fecha: '2027-01-01', clienteId: otra.cliente.id };
  r = await pedir('/cxc/cheques', cheque);
  assert.equal(r.status, 201, `en modo aviso no cambia la respuesta: ${r.texto}`);
  assert.deepEqual(referencias.resumen().map((a) => [a.campo, a.ids, a.bloqueado]), [['clienteId', [otra.cliente.id], false]]);
  assert.doesNotMatch(JSON.stringify(referencias.resumen()), /CLIENTE|PERT/);
  process.env.REFERENCIAS_EMPRESA = 'bloqueo';
  r = await pedir('/cxc/cheques', { ...cheque, numero: '4' });
  assert.equal(r.status, 404, r.texto);
  r = await pedir('/cxc/cheques', { ...cheque, numero: '5', clienteId: mia.cliente.id });
  assert.equal(r.status, 201, r.texto);
  delete process.env.REFERENCIAS_EMPRESA;

  // ── API externa ────────────────────────────────────────────────────────────
  const clave = { headers: { 'X-API-Key': 'ext-pertenencia-sin-valor-real' } };
  r = await pedir('/ext/v1/bancos', undefined, clave);
  assert.equal(r.status, 200, r.texto);
  const propios = await prisma.bancos.findMany({ where: { empresaId: externa.id, activo: true }, orderBy: { id: 'asc' } });
  assert.deepEqual(r.json.data.map((b) => b.id), propios.map((b) => b.id));
  assert.deepEqual(Object.keys(r.json).sort(), ['bancoPorDefecto', 'data', 'success']);
  const pago = { facturaId: deExterna.factura.id, monto: 4, metodoPago: 'transferencia', bancoId: deExterna.banco.id, idPagoExterno: 'PERT-PAGO-1' };
  r = await pedir('/ext/v1/pagos', pago, clave);
  assert.equal(r.status, 201, r.texto);
  assert.equal(r.json.data.bancoId, deExterna.banco.id);
  r = await pedir('/ext/v1/pagos', pago, clave);
  assert.equal(r.status, 200, `reenviar el mismo pago no lo duplica: ${r.texto}`);
  assert.equal(await prisma.cobros_cliente.count({ where: { facturaId: deExterna.factura.id } }), 1);
  const ajeno = externa.id === ajena.id ? mia.banco : otra.banco;
  r = await pedir('/ext/v1/pagos', { ...pago, bancoId: ajeno.id, idPagoExterno: 'PERT-PAGO-2' }, clave);
  assert.equal(r.status, 400, r.texto);
});
