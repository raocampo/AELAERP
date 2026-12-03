// ====================================
// Catálogos de la Ficha Técnica de comprobantes electrónicos del SRI
// backend/utils/catalogosSri.js
// ====================================

// Anexo 23 (Tabla 31): en la venta local de materiales de construcción
// (Res. NAC-DGERCGC24-00000013) cada ítem de la factura lleva
// obligatoriamente uno de estos códigos exactos en <codigoAuxiliar>.
// Mismo catálogo en frontend/src/utils/catalogosSri.js.
const CODIGOS_MATERIALES_CONSTRUCCION = new Set([
  'F010101', 'F010201', 'F010202', 'F010203', 'F010204', 'F010205', 'F010301',
  'F010401', 'F010402', 'F010501', 'F010601', 'F010701', 'F010702', 'F010703',
  'F010801', 'F010802', 'F010803', 'F010804',
]);

function esCodigoMaterialConstruccion(codigo) {
  return CODIGOS_MATERIALES_CONSTRUCCION.has(String(codigo || '').trim().toUpperCase());
}

/**
 * Completa `codigoAuxiliar` en los detalles de una factura con el código del
 * Anexo 23 configurado en el producto (buscado por codigoPrincipal). Solo se
 * copian códigos del catálogo: el código auxiliar del producto suele ser un
 * código de barras, que hoy no va al XML y no debe empezar a ir.
 */
async function completarCodigoAuxiliarSri(db, empresaId, detalles = []) {
  const codigos = [...new Set(detalles.map((d) => String(d.codigoPrincipal || '').trim().toUpperCase()).filter(Boolean))];
  if (!codigos.length) return detalles;
  const productos = await db.productos_servicios.findMany({
    where: { empresaId, codigoPrincipal: { in: codigos } },
    select: { codigoPrincipal: true, codigoAuxiliar: true },
  });
  const materiales = new Map(productos
    .filter((p) => esCodigoMaterialConstruccion(p.codigoAuxiliar))
    .map((p) => [String(p.codigoPrincipal).trim().toUpperCase(), String(p.codigoAuxiliar).trim().toUpperCase()]));
  if (!materiales.size) return detalles;
  return detalles.map((d) => {
    const codigo = materiales.get(String(d.codigoPrincipal || '').trim().toUpperCase());
    return codigo ? { ...d, codigoAuxiliar: codigo } : d;
  });
}

module.exports = {
  CODIGOS_MATERIALES_CONSTRUCCION,
  esCodigoMaterialConstruccion,
  completarCodigoAuxiliarSri,
};
