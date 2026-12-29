const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

// Sustituye un módulo antes de que las rutas lo carguen.
function simular(ruta, exports) {
  const id = require.resolve(ruta);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

const creados = [];
const tabla = (nombre) => ({
  findFirst: async () => null,
  create: async ({ data }) => { creados.push(nombre); return { id: 1, ...data }; },
});
const pasar = (req, res, next) => { req.empresa = { id: 1 }; next(); };

simular('../config/prisma', { proveedores: tabla('proveedores'), clientes: tabla('clientes'), empresas: tabla('empresas') });
simular('../middleware/auth', { proteger: pasar, autorizarPermiso: () => pasar });
simular('../middleware/modulos', { requiereModulo: () => pasar });
simular('../utils/directorioGlobal', { upsertDirectorio: () => {} });
simular('../utils/sriContribuyente', {
  consultarCatastroLocal: async () => ({ tipoIdentificacion: '04', razonSocial: 'EMPRESA DE PRUEBA', nombreComercial: null }),
  consultarContribuyenteSri: async () => null,
  verificarExistenciaContribuyenteSri: async () => null,
  parsearContribuyenteSri: () => null,
});

async function consultar(router, query) {
  const app = express();
  app.use(router);
  const servidor = app.listen(0);
  try {
    const res = await fetch(`http://127.0.0.1:${servidor.address().port}/sri/1790000000001${query}`);
    return await res.json();
  } finally {
    servidor.close();
  }
}

for (const nombre of ['proveedores', 'clientes']) {
  const router = require(`../routes/${nombre}`);

  test(`${nombre}: ?guardar=0 devuelve los datos sin crear el registro`, async () => {
    creados.length = 0;
    const cuerpo = await consultar(router, '?guardar=0');
    assert.equal(cuerpo.data.razonSocial, 'EMPRESA DE PRUEBA');
    assert.equal(cuerpo.data.id, null);
    assert.deepEqual(creados, []);
  });

  test(`${nombre}: sin el parámetro sigue guardando (ventas, compras, POS y app)`, async () => {
    creados.length = 0;
    const cuerpo = await consultar(router, '');
    assert.equal(cuerpo.data.id, 1);
    assert.deepEqual(creados, [nombre]);
  });
}
