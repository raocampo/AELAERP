const test = require('node:test');
const assert = require('node:assert/strict');
const lector = require('../utils/lectorRemoto');

test('crea la sesión y el celular envía códigos por el token', () => {
  const s = lector.crearSesion('t1:1', { etiqueta: 'Caja 1' });
  assert.equal(lector.obtenerPorId(s.id, 't1:1'), s);
  assert.equal(lector.obtenerPorId(s.id, 't1:2'), null, 'otro usuario no ve la sesión');
  assert.equal(lector.obtenerPorToken(s.token), s);
  assert.equal(lector.obtenerPorToken('no-existe'), null);

  const r1 = lector.agregarCodigo(s, ' 7861234567890 ');
  const r2 = lector.agregarCodigo(s, 'AF-00001');
  assert.equal(r1.codigo, '7861234567890');
  assert.deepEqual(lector.codigosDesde(s, 0).map((c) => c.codigo), ['7861234567890', 'AF-00001']);
  assert.deepEqual(lector.codigosDesde(s, r1.n).map((c) => c.codigo), ['AF-00001']);
  assert.equal(lector.codigosDesde(s, r2.n).length, 0);
  assert.equal(lector.celularConectado(s), true);
  lector.cerrarSesion(s.id, 't1:1');
});

test('rechaza códigos vacíos, muy largos o con caracteres de control', () => {
  assert.equal(lector.normalizarCodigo(''), null);
  assert.equal(lector.normalizarCodigo('   '), null);
  assert.equal(lector.normalizarCodigo('x'.repeat(65)), null);
  assert.equal(lector.normalizarCodigo({}), null);
  assert.equal(lector.normalizarCodigo('ABC\n'), 'ABC');
  assert.equal(lector.normalizarCodigo(123), '123');
});

test('un usuario tiene como máximo 3 sesiones; se descarta la más antigua', () => {
  const max = lector._interno.MAX_SESIONES_POR_DUENO;
  const creadas = [];
  for (let i = 0; i <= max; i += 1) creadas.push(lector.crearSesion('t1:9'));
  assert.equal(lector.obtenerPorId(creadas[0].id, 't1:9'), null);
  assert.equal(lector.obtenerPorToken(creadas[0].token), null);
  assert.ok(lector.obtenerPorId(creadas[max].id, 't1:9'));
  creadas.forEach((s) => lector.cerrarSesion(s.id, 't1:9'));
});

test('la sesión vencida deja de funcionar', () => {
  const s = lector.crearSesion('t1:3');
  s.expira = Date.now() - 1;
  assert.equal(lector.obtenerPorToken(s.token), null);
  assert.equal(lector.obtenerPorId(s.id, 't1:3'), null);
});

test('solo conserva los últimos códigos', () => {
  const s = lector.crearSesion('t1:4');
  for (let i = 0; i < lector._interno.MAX_CODIGOS + 10; i += 1) lector.agregarCodigo(s, `C${i}`);
  assert.equal(s.codigos.length, lector._interno.MAX_CODIGOS);
  assert.equal(s.codigos[0].codigo, 'C10');
  lector.cerrarSesion(s.id, 't1:4');
});

test('la espera larga responde apenas llega un código', async () => {
  const s = lector.crearSesion('t1:5');
  const { promesa } = lector.esperarCambios(s, 0, 5000);
  const inicio = Date.now();
  setTimeout(() => lector.agregarCodigo(s, '123'), 30);
  const datos = await promesa;
  assert.ok(Date.now() - inicio < 2000);
  assert.deepEqual(datos.codigos.map((c) => c.codigo), ['123']);

  // Si ya hay códigos pendientes, responde de inmediato.
  const inmediato = await lector.esperarCambios(s, 0, 5000).promesa;
  assert.equal(inmediato.codigos.length, 1);

  // Al cerrar la sesión, la espera termina con activa = false.
  const espera = lector.esperarCambios(s, s.secuencia, 5000).promesa;
  lector.cerrarSesion(s.id, 't1:5');
  assert.equal((await espera).activa, false);
});

test('la espera vence sin códigos nuevos', async () => {
  const s = lector.crearSesion('t1:6');
  const datos = await lector.esperarCambios(s, 0, 40).promesa;
  assert.equal(datos.codigos.length, 0);
  assert.equal(datos.activa, true);
  lector.cerrarSesion(s.id, 't1:6');
});
