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

// ── Varios locales (2026-12-22) ─────────────────────────────────────────────
const { idsDeSucursal, platoEnLocal } = require('../utils/menuDigital');
const routerMenu = require('../routes/menuPublico');

test('idsDeSucursal normaliza la lista y platoEnLocal trata vacío como «todos»', () => {
  assert.deepEqual(idsDeSucursal(['3', 1, 3, -2, 'x', 0]), [1, 3]);
  assert.deepEqual(idsDeSucursal('1,2'), []);
  assert.equal(datosMenuDesdeBody({ sucursalesMenu: [2, '2'] }).sucursalesMenu.length, 1);
  assert.equal(platoEnLocal({ sucursalesMenu: [] }, 5), true);
  assert.equal(platoEnLocal({ sucursalesMenu: [1, 2] }, 2), true);
  assert.equal(platoEnLocal({ sucursalesMenu: [1] }, 2), false);
  assert.equal(platoEnLocal({ sucursalesMenu: [1] }, null), true);
});

function dbMenu({ sucursalesHabilitado = true } = {}) {
  const productos = [
    { id: 1, nombre: 'Seco de pollo', precioUnitario: 6.087, tarifaIva: 15, categoriaMenu: 'Platos', sucursalesMenu: [] },
    { id: 2, nombre: 'Ceviche', precioUnitario: 8, tarifaIva: 0, categoriaMenu: 'Platos', sucursalesMenu: [10] },
    { id: 3, nombre: 'Cuy asado', precioUnitario: 20, tarifaIva: 0, categoriaMenu: 'Platos', sucursalesMenu: [20] },
  ];
  return {
    configuracion_sistema: { findUnique: async () => ({ restauranteHabilitado: true, sucursalesHabilitado }) },
    empresas: { findUnique: async () => ({ id: 1 }), findFirst: async () => ({ id: 1, razonSocial: 'REST S.A.', nombreComercial: 'El Fogón' }) },
    configuracion_sri: { findFirst: async () => null },
    productos_servicios: { findMany: async () => productos },
    restaurante_mesas: { findFirst: async ({ where }) => (where.id === 7 ? { id: 7, nombre: 'Mesa 1', sucursalId: 20 } : null) },
    sucursales: {
      findFirst: async ({ where }) => ({ 10: { id: 10, nombre: 'Costa', direccion: 'Malecón 1' }, 20: { id: 20, nombre: 'Sierra', direccion: null } })[where.id] || null,
    },
  };
}

async function pedirMenu(query, db) {
  const capa = routerMenu.stack.find((l) => l.route?.path === '/:empresaId' && l.route.methods.get);
  let cuerpo;
  const res = { set() { return this; }, status() { return this; }, json(c) { cuerpo = c; return this; } };
  await capa.route.stack[0].handle({ params: { empresaId: '1' }, query, prisma: db }, res);
  return cuerpo;
}

const nombres = (r) => r.data.categorias.flatMap((c) => c.items.map((i) => i.nombre)).sort();

test('menú público por local: ?local muestra los platos de ese local y los de «todos»', async () => {
  const r = await pedirMenu({ local: '10' }, dbMenu());
  assert.deepEqual(nombres(r), ['Ceviche', 'Seco de pollo']);
  assert.deepEqual(r.data.restaurante.local, { id: 10, nombre: 'Costa', direccion: 'Malecón 1' });
});

test('menú público: el QR de una mesa abre el menú de su local', async () => {
  const r = await pedirMenu({ mesa: '7' }, dbMenu());
  assert.deepEqual(nombres(r), ['Cuy asado', 'Seco de pollo']);
  assert.equal(r.data.restaurante.local.nombre, 'Sierra');
  assert.deepEqual(r.data.mesa, { id: 7, nombre: 'Mesa 1' });
});

test('menú público: sin local, local inválido o sin módulo de sucursales → menú general completo', async () => {
  assert.equal(nombres(await pedirMenu({}, dbMenu())).length, 3);
  const invalido = await pedirMenu({ local: '99' }, dbMenu());
  assert.equal(nombres(invalido).length, 3);
  assert.equal(invalido.data.restaurante.local, null);
  assert.equal(nombres(await pedirMenu({ local: '10' }, dbMenu({ sucursalesHabilitado: false }))).length, 3);
});
