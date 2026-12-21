// Agente de impresión: impresoras de red del local vía un programa que corre
// en un computador del local (utils/agenteImpresion.js, routes/agenteImpresion.js
// y frontend/public/agente-impresion/aela-agente-impresion.cjs).
// La "impresora" es un servidor TCP local que guarda los bytes recibidos.
// BD y sesión simuladas: no se toca ninguna base real.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const net = require('net');
const express = require('express');

function stub(rel, exportsObj) {
  const file = require.resolve(path.join(__dirname, '..', rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports: exportsObj };
}

const cfgs = {}; // empresaId -> configuracion_sistema
stub('config/prisma', {
  configuracion_sistema: {
    findUnique: async ({ where }) => cfgs[where.empresaId] || null,
    update: async ({ where, data }) => Object.assign((cfgs[where.empresaId] ||= {}), data),
  },
});
stub('middleware/auth', {
  proteger: (req, _res, next) => {
    const empresaId = Number(req.headers['x-empresa'] || 1);
    req.usuario = { id: 1, rol: req.headers['x-rol'] || 'admin', empresaId };
    req.empresa = { id: empresaId };
    next();
  },
  autorizarPermiso: () => (req, res, next) => (req.usuario.rol === 'cajero'
    ? res.status(403).json({ ok: false, error: 'Sin permiso' }) : next()),
});

const agente = require('../utils/agenteImpresion');
const { enviarTCP } = require('../utils/impresoraEscPos');
const rutas = require('../routes/agenteImpresion');
const programa = require('../../frontend/public/agente-impresion/aela-agente-impresion.cjs');

const app = express();
app.use(express.json());
app.use((req, _res, next) => { if (req.headers['x-tenant-slug']) req.tenant = { slug: req.headers['x-tenant-slug'] }; next(); });
app.use('/api/agente-impresion', rutas);

let server;
let base;
test.before(async () => {
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});
test.after(() => { agente._interno.reiniciar(); server.close(); });
test.beforeEach(() => { agente._interno.reiniciar(); rutas._interno.reiniciarFallos(); for (const k of Object.keys(cfgs)) delete cfgs[k]; cfgs[1] = {}; });

/** Impresora simulada: servidor TCP que junta los bytes recibidos. */
async function impresoraFalsa() {
  const recibido = [];
  const srv = net.createServer((s) => { s.on('data', (d) => recibido.push(d)); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { puerto: srv.address().port, bytes: () => Buffer.concat(recibido), cerrar: () => new Promise((r) => srv.close(r)) };
}

async function llamar(ruta, { method = 'GET', body, headers = {} } = {}) {
  const r = await fetch(`${base}${ruta}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, body: await r.json() };
}

async function generarClave(headers = {}) {
  const r = await llamar('/agente-impresion/clave', { method: 'POST', headers });
  assert.equal(r.status, 200);
  return r.body.data.clave;
}

test('IP privada vs pública y formato de la clave', () => {
  for (const ip of ['192.168.1.100', '10.0.0.5', '172.16.0.9', '172.31.255.1', '127.0.0.1']) assert.ok(agente.esIpPrivada(ip), ip);
  for (const ip of ['8.8.8.8', '172.32.0.1', '192.169.1.1', 'impresora.local', '']) assert.ok(!agente.esIpPrivada(ip), ip);
  const { token, hash } = agente.generarClave(7, 'mitienda');
  assert.deepEqual(agente.leerClave(token), { empresaId: 7, tenantSlug: 'mitienda' });
  assert.ok(agente.claveValida(token, hash));
  assert.ok(!agente.claveValida(`${token}x`, hash));
  assert.equal(agente.leerClave('aimp.1.-.corta'), null);
});

test('la clave se guarda solo como hash y se muestra una vez; un cajero no puede generarla', async () => {
  const clave = await generarClave();
  assert.match(clave, /^aimp\.1\.-\./);
  assert.equal(cfgs[1].agenteImpresionTokenHash.length, 64);
  assert.ok(!JSON.stringify(cfgs[1]).includes(clave));
  const estado = await llamar('/agente-impresion/estado');
  assert.equal(estado.body.data.configurado, true);
  assert.equal(estado.body.data.conectado, false);
  const cajero = await llamar('/agente-impresion/clave', { method: 'POST', headers: { 'x-rol': 'cajero' } });
  assert.equal(cajero.status, 403);
});

test('clave inválida, revocada o de otro tenant: 401', async () => {
  const clave = await generarClave();
  const malo = programa.crearCliente({ servidor: base, clave: `${clave.slice(0, -3)}abc` });
  await assert.rejects(malo.pedirTrabajos(0), (e) => e.fatal === true);
  // Otro tenant con la misma clave
  const r = await fetch(`${base}/agente-impresion/trabajos?espera=0`, { headers: { Authorization: `Bearer ${clave}`, 'X-Tenant-Slug': 'otro' } });
  assert.equal(r.status, 401);
  // Revocada
  await llamar('/agente-impresion/clave', { method: 'DELETE' });
  await assert.rejects(programa.crearCliente({ servidor: base, clave }).pedirTrabajos(0), (e) => e.fatal === true);
});

test('de punta a punta: el servidor encola, el agente imprime y confirma', async () => {
  const impresora = await impresoraFalsa();
  try {
    const clave = await generarClave();
    const cliente = programa.crearCliente({ servidor: base, clave });
    const opciones = { puertos: programa.rangoPuertos(String(impresora.puerto)) };

    // El agente se conecta (long-poll) y queda "conectado".
    const ronda = cliente.pedirTrabajos(5000);
    await new Promise((r) => setTimeout(r, 50));
    const destino = agente.claveDe(1, null);
    assert.equal(agente.conectado(destino), true);

    // Un equipo cualquiera imprime: enviarTCP ve el agente conectado y lo usa.
    const ticket = Buffer.from('\x1b@AELA prueba\n\x1dV\x00', 'binary');
    const impresion = enviarTCP('127.0.0.1', impresora.puerto, ticket, 8000, destino);

    const trabajos = await ronda;
    assert.equal(trabajos.length, 1);
    assert.equal(trabajos[0].ip, '127.0.0.1');
    assert.equal(await programa.procesarTrabajo(cliente, trabajos[0], opciones), true);
    await impresion; // se resuelve cuando el agente confirma
    assert.deepEqual(impresora.bytes(), ticket);

    const estado = await llamar('/agente-impresion/estado');
    assert.equal(estado.body.data.conectado, true);
    assert.equal(estado.body.data.version, programa.VERSION);
  } finally {
    await impresora.cerrar();
  }
});

test('si la impresora no responde, el error del agente llega a quien imprime', async () => {
  const clave = await generarClave();
  const cliente = programa.crearCliente({ servidor: base, clave });
  const ronda = cliente.pedirTrabajos(5000);
  await new Promise((r) => setTimeout(r, 50));
  const destino = agente.claveDe(1, null);
  // Capturar el resultado desde ya: el rechazo llega mientras el agente reporta.
  const impresion = enviarTCP('192.168.1.250', 9100, Buffer.from('x'), 8000, destino).then(() => null, (e) => e);
  const [trabajo] = await ronda;
  const ok = await programa.procesarTrabajo(cliente, trabajo, {
    enviar: async () => { throw new Error('ECONNREFUSED en 192.168.1.250:9100'); },
  });
  assert.equal(ok, false);
  const error = await impresion;
  assert.match(error?.message || '', /La impresora no recibió el ticket: ECONNREFUSED/);
});

test('el agente rechaza IPs públicas y puertos que no son de impresora', async () => {
  assert.match(programa.validarDestino('8.8.8.8', 9100), /no es de la red local/);
  assert.match(programa.validarDestino('192.168.1.10', 22), /puerto 22 no está permitido/);
  assert.equal(programa.validarDestino('192.168.1.10', 9100), null);
  assert.equal(programa.validarDestino('200.1.2.3', 9100, { permitidas: ['200.1.2.3'], puertos: programa.rangoPuertos() }), null);
});

test('sin agente y con IP privada inalcanzable: el error explica que falta el agente', async () => {
  const srv = net.createServer();
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const puertoCerrado = srv.address().port;
  await new Promise((r) => srv.close(r));
  await assert.rejects(
    enviarTCP('127.0.0.1', puertoCerrado, Buffer.from('x'), 2000, agente.claveDe(1, null)),
    /red del local.*Agente de impresión/s,
  );
});

test('si el agente no recoge el ticket a tiempo, se avisa (no queda colgado)', async () => {
  const destino = agente.claveDe(1, null);
  await assert.rejects(
    agente.encolar(destino, { ip: '192.168.1.5', puerto: 9100, datos: Buffer.from('x') }, 50),
    /no respondió a tiempo/,
  );
  assert.equal(agente.estadoAgente(destino).enCola, 0);
});

test('prueba desde Configuración: 409 si el agente no está conectado', async () => {
  const r = await llamar('/agente-impresion/prueba', { method: 'POST', body: { ip: '192.168.1.5', puerto: 9100 } });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /no está conectado/);
});

test('.exe del agente: toma la clave pegada sola o dentro del comando', () => {
  const clave = 'aimp.12.mi-tienda.ABCDEFGHIJKLMNOPQRSTUV_-12';
  assert.equal(programa.extraerClave(clave), clave);
  assert.equal(programa.extraerClave(`  node aela-agente-impresion.cjs --clave ${clave}  `), clave);
  assert.equal(programa.extraerClave(`"${clave}".`), clave);
  assert.equal(programa.extraerClave('hola'), null);
  assert.equal(programa.extraerClave(''), null);
});

test('.exe del agente: archivo de inicio con Windows en la carpeta Startup', () => {
  const exe = programa.archivoInicioWindows({ appData: 'C:\\Users\\caja\\AppData\\Roaming', exe: 'C:\\AELA\\aela-agente-impresion.exe', esExe: true });
  assert.match(exe.ruta, /Start Menu[\\/]Programs[\\/]Startup[\\/]AELA Agente de impresion\.cmd$/);
  assert.match(exe.contenido, /start "AELA Agente" \/min "C:\\AELA\\aela-agente-impresion\.exe"\r\n$/);
  const node = programa.archivoInicioWindows({ appData: 'C:\\A', exe: 'C:\\node\\node.exe', script: 'C:\\AELA\\agente.cjs', esExe: false });
  assert.match(node.contenido, /"C:\\node\\node\.exe" "C:\\AELA\\agente\.cjs"/);
  assert.equal(programa.archivoInicioWindows({ appData: '' }), null);
});
