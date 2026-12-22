// Menú digital del restaurante (2026-12-22): datos del plato y precio al
// consumidor con IVA en el menú público.
const test = require('node:test');
const assert = require('node:assert/strict');
const { validarFotoMenu, datosMenuDesdeBody, MAX_FOTO_CARACTERES } = require('../utils/menuDigital');
const { _interno: { precioConIva } } = require('../routes/menuPublico');

const FOTO = `data:image/jpeg;base64,${'A'.repeat(2000)}`;

test('validarFotoMenu acepta JPG/PNG/WebP en data URL o https, y vacío como «sin foto»', () => {
  assert.equal(validarFotoMenu(FOTO), FOTO);
  assert.equal(validarFotoMenu('data:image/png;base64,iVBORw0KGgo='), 'data:image/png;base64,iVBORw0KGgo=');
  assert.equal(validarFotoMenu('https://cdn.ejemplo.com/plato.jpg'), 'https://cdn.ejemplo.com/plato.jpg');
  assert.equal(validarFotoMenu(''), null);
  assert.equal(validarFotoMenu(null), null);
});

test('validarFotoMenu rechaza otros formatos y fotos de más de 1 MB', () => {
  assert.throws(() => validarFotoMenu('data:text/html;base64,PHNjcmlwdD4='), (e) => e.status === 400 && /JPG, PNG o WebP/.test(e.message));
  assert.throws(() => validarFotoMenu('javascript:alert(1)'), (e) => e.status === 400);
  assert.throws(() => validarFotoMenu('http://sin-https.com/a.jpg'), (e) => e.status === 400);
  const pesada = `data:image/jpeg;base64,${'A'.repeat(MAX_FOTO_CARACTERES)}`;
  assert.throws(() => validarFotoMenu(pesada), (e) => e.status === 400 && /muy pesada/.test(e.message));
});

test('datosMenuDesdeBody solo toma los campos del menú que vienen, normalizados', () => {
  assert.deepEqual(datosMenuDesdeBody({ visibleEnMenu: 1, categoriaMenu: '  Bebidas  ', ordenMenu: '3', nombre: 'NO SE TOCA' }), {
    visibleEnMenu: true, categoriaMenu: 'Bebidas', ordenMenu: 3,
  });
  assert.deepEqual(datosMenuDesdeBody({ categoriaMenu: '', descripcionMenu: '   ', imagenMenuUrl: null }), {
    categoriaMenu: null, descripcionMenu: null, imagenMenuUrl: null,
  });
  assert.equal(datosMenuDesdeBody({ ordenMenu: -5 }).ordenMenu, 0);
  assert.equal(datosMenuDesdeBody({ ordenMenu: 'x' }).ordenMenu, 0);
  assert.equal(datosMenuDesdeBody({ categoriaMenu: 'x'.repeat(120) }).categoriaMenu.length, 80);
  assert.deepEqual(datosMenuDesdeBody({}), {});
});

test('menú público: el precio al consumidor incluye el IVA del producto', () => {
  assert.equal(precioConIva('8.6957', 15), 10);
  assert.equal(precioConIva(2.5, 0), 2.5);
  assert.equal(precioConIva(null, 15), 0);
});
