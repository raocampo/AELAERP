// Listas de precios: un descuento general y, opcionalmente, precios fijos por
// producto. El precio fijo se guarda en la misma unidad que el del catálogo
// (con IVA en Negocio Popular, sin IVA en los demás) y se convierte junto con él
// cuando cambia el régimen (utils/regimenSri.js).
const r4 = (n) => Math.round((Number(n) + Number.EPSILON) * 10000) / 10000;

function precioDeLista({ precioBase, descuentoPct = 0, precioFijo = null }) {
  if (precioFijo !== null && precioFijo !== undefined) return r4(precioFijo);
  return r4(Number(precioBase) * (1 - Number(descuentoPct || 0) / 100));
}

function normalizarLista({ nombre, descuentoPct, activo } = {}) {
  const limpio = String(nombre || '').trim();
  const pct = descuentoPct === '' || descuentoPct == null ? 0 : Number(descuentoPct);
  if (!limpio || limpio.length > 80) throw new Error('Escriba un nombre de hasta 80 caracteres.');
  if (!Number.isFinite(pct) || pct < 0 || pct >= 100) throw new Error('El descuento debe estar entre 0 y 99,99 %.');
  return { nombre: limpio, descuentoPct: Math.round(pct * 100) / 100, ...(activo === undefined ? {} : { activo: Boolean(activo) }) };
}

module.exports = { precioDeLista, normalizarLista };
