const test = require('node:test');
const assert = require('node:assert/strict');
const errores = require('../utils/erroresNavegador');

test('enmascara correos, identificaciones, claves y tokens', () => {
  const t = errores.limpiarTexto('Fallo de ana@ejemplo.ec RUC 1790012345001 password=hola123 Bearer abc.def https://x.ec/a?token=zzz eyJhbGci.eyJzdWIi.firma');
  assert.doesNotMatch(t, /ana@|1790012345001|hola123|abc\.def|zzz|eyJ/);
  assert.match(t, /\[correo\].*\[número\].*\[oculto\]/);
});

test('la ruta no conserva identificadores ni códigos de enlaces', () => {
  assert.equal(errores.limpiarRuta('/facturas/123?x=1'), '/facturas');
  assert.equal(errores.limpiarRuta('/estado-orden/AB12CD34'), '/estado-orden');
  assert.equal(errores.limpiarRuta('/Juan-Perez/direccion'), '/otro');
});

test('de la pila quedan solo archivo, línea y columna', () => {
  const pila = errores.limpiarPila('TypeError: dato de Juan\n    at guardar (https://x.ec/assets/index-a1.js?v=2:10:5)\nf@https://x.ec/assets/b.js:3:4');
  assert.equal(pila, 'index-a1.js:10:5\nb.js:3:4');
});

test('agrupa repetidos, limita el tamaño y descarta lo vacío', () => {
  errores._reiniciar();
  errores.registrar({ mensaje: 'x', tipo: 'inventado', ruta: '/a' }, { tenant: 'demo' });
  errores.registrar({ mensaje: 'x', tipo: 'inventado', ruta: '/a' });
  assert.equal(errores.registrar({ mensaje: 42 }), null);
  assert.equal(errores.resumen().length, 1);
  assert.deepEqual([errores.resumen()[0].veces, errores.resumen()[0].tipo, errores.resumen()[0].tenant], [2, 'error', null]);
  for (let i = 0; i < 260; i++) errores.registrar({ mensaje: 'Error', pila: `/index-bundle.js:${i}:1` });
  assert.equal(errores.resumen().length, 200);
});

test('la ruta pública registra sin sesión, limita por IP y no acepta cuerpos grandes', async (t) => {
  process.env.JWT_SECRET ||= 'pruebas';
  const app = require('../app');
  errores._reiniciar();
  const server = app.listen(0);
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/api/errores-cliente`;
  const enviar = (cuerpo) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) });

  const ok = await enviar({ tipo: 'pantalla', mensaje: 'Error provocado', ruta: '/pos' });
  assert.equal(ok.status, 204);
  assert.equal(ok.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(ok.headers.get('cross-origin-resource-policy'), 'cross-origin');
  assert.match(ok.headers.get('strict-transport-security'), /max-age=31536000$/);
  assert.equal(ok.headers.get('x-powered-by'), null);
  assert.equal(errores.resumen()[0].mensaje, 'Error');
  assert.equal((await enviar({ mensaje: 'x'.repeat(20000) })).status, 413);
  for (let i = 0; i < 30; i++) await enviar({ mensaje: 'repetido' });
  assert.equal((await enviar({ mensaje: 'repetido' })).status, 429);
});

test('descarta mensajes con nombres y direcciones aun sin etiquetas sensibles', () => {
  errores._reiniciar();
  errores.registrar({ mensaje: 'Juan Pérez vive en Av Siempre Viva', ruta: '/Juan-Perez', pila: 'Error: Juan Pérez\n at JuanPerez (/index-a1.js:3:4)' });
  assert.doesNotMatch(JSON.stringify(errores.resumen()), /Juan|Pérez|Siempre|Viva/);
});
