// ====================================
// MENÚ DIGITAL (QR) DEL RESTAURANTE — validación de los datos del plato
// ====================================
// El menú público (routes/menuPublico.js) muestra los productos con
// visibleEnMenu=true agrupados por categoriaMenu. La foto se guarda como data
// URL en productos_servicios.imagenMenuUrl: el navegador la comprime antes de
// subirla (frontend/src/utils/imagenMenu.js, ~800 px en JPEG), y aquí se
// rechaza una foto demasiado pesada para que el menú cargue rápido en el
// celular del cliente.

const MAX_FOTO_CARACTERES = 1_500_000; // ≈ 1,1 MB de imagen
const RE_DATA_URL = /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=\s]+$/;

class ErrorMenu extends Error {
  constructor(mensaje) { super(mensaje); this.status = 400; }
}

/** null (sin foto) o la foto validada. Lanza ErrorMenu si no sirve. */
function validarFotoMenu(valor) {
  if (valor === null || valor === undefined) return null;
  const foto = String(valor).trim();
  if (!foto) return null;
  if (/^https:\/\/\S+$/i.test(foto) && foto.length <= 2000) return foto;
  if (!RE_DATA_URL.test(foto.slice(0, 64)) && !RE_DATA_URL.test(foto)) {
    throw new ErrorMenu('La foto debe ser una imagen JPG, PNG o WebP.');
  }
  if (foto.length > MAX_FOTO_CARACTERES) {
    throw new ErrorMenu('La foto es muy pesada (máximo 1 MB). Use una foto más pequeña.');
  }
  return foto;
}

/**
 * Solo los campos del menú que vienen en el pedido, normalizados para
 * prisma.productos_servicios.update. Los que no vienen no se tocan.
 */
function datosMenuDesdeBody(body = {}) {
  const data = {};
  if (body.visibleEnMenu !== undefined) data.visibleEnMenu = Boolean(body.visibleEnMenu);
  if (body.categoriaMenu !== undefined) data.categoriaMenu = String(body.categoriaMenu || '').trim().slice(0, 80) || null;
  if (body.descripcionMenu !== undefined) data.descripcionMenu = String(body.descripcionMenu || '').trim().slice(0, 500) || null;
  if (body.ordenMenu !== undefined) {
    const n = Number.parseInt(body.ordenMenu, 10);
    data.ordenMenu = Number.isFinite(n) ? Math.max(0, Math.min(n, 9999)) : 0;
  }
  if (body.imagenMenuUrl !== undefined) data.imagenMenuUrl = validarFotoMenu(body.imagenMenuUrl);
  if (body.sucursalesMenu !== undefined) data.sucursalesMenu = idsDeSucursal(body.sucursalesMenu);
  return data;
}

// ── Varios locales (2026-12-22) ─────────────────────────────────────────────
// productos_servicios.sucursalesMenu = ids de las sucursales en cuyo menú sale
// el plato; vacío = en todos los locales.

/** Lista de ids positivos sin repetir (acepta números o textos). */
function idsDeSucursal(valor) {
  if (!Array.isArray(valor)) return [];
  const ids = valor.map((v) => Number.parseInt(v, 10)).filter((n) => Number.isInteger(n) && n > 0 && n < 2 ** 31);
  return [...new Set(ids)].sort((a, b) => a - b);
}

/** ¿El plato sale en el menú de este local? Sin local (null) = menú general: todos. */
function platoEnLocal(plato, localId) {
  if (!localId) return true;
  const ids = Array.isArray(plato?.sucursalesMenu) ? plato.sucursalesMenu : [];
  return ids.length === 0 || ids.includes(localId);
}

module.exports = { validarFotoMenu, datosMenuDesdeBody, ErrorMenu, MAX_FOTO_CARACTERES, idsDeSucursal, platoEnLocal };
