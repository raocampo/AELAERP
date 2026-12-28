const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { conPdfTemporal } = require('../utils/archivoTemporal');

test('el temporal se elimina también cuando falla el render o el envío', async () => {
  let archivo;
  await assert.rejects(conPdfTemporal(async ruta => {
    archivo = ruta;
    await fs.writeFile(ruta, 'PDF PRUEBA');
    throw new Error('envío cancelado');
  }), /envío cancelado/);
  await assert.rejects(fs.access(archivo), { code: 'ENOENT' });
});
