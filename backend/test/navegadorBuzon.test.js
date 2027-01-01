const test = require('node:test');
const assert = require('node:assert/strict');
const { _cargarSparticuz } = require('../utils/sriScraper');

// Sin esto el Buzón SRI se queda sin navegador en el servidor.
test('el navegador del servidor expone su ruta y sus argumentos', () => {
  const chromium = _cargarSparticuz();
  assert.equal(typeof chromium.executablePath, 'function');
  assert.ok(Array.isArray(chromium.args) && chromium.args.length > 0);
});
