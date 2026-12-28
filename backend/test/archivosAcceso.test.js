const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const app = require('../app');

test('las descargas públicas se limitan a los recursos gráficos', async () => {
  const nombre = `prueba-${randomUUID()}`;
  const rutas = [['certificados', `${nombre}.p12`], ['facturas', `${nombre}.pdf`], ['logos', `${nombre}.png`]];
  for (const [dir, fichero] of rutas) {
    await fs.mkdir(path.join(__dirname, '../uploads', dir), { recursive: true });
    await fs.writeFile(path.join(__dirname, '../uploads', dir, fichero), 'FICHERO DE PRUEBA');
  }
  const server = app.listen(0);
  try {
    for (const [dir, fichero] of rutas) {
      const respuesta = await fetch(`http://127.0.0.1:${server.address().port}/uploads/${dir}/${fichero}`);
      assert.equal(respuesta.status, dir === 'logos' ? 200 : 404);
    }
    assert.equal((await fetch(`http://127.0.0.1:${server.address().port}/api/notas-debito/1/pdf`)).status, 401);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await Promise.all(rutas.map(([dir, fichero]) => fs.rm(path.join(__dirname, '../uploads', dir, fichero), { force: true })));
  }
});
