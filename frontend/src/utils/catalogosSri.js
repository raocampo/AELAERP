// Catálogos de la Ficha Técnica de comprobantes electrónicos del SRI.

// Anexo 23 (Tabla 31): en la venta local de materiales de construcción
// (Res. NAC-DGERCGC24-00000013) cada ítem lleva obligatoriamente uno de estos
// códigos exactos en <codigoAuxiliar>.
export const CODIGOS_MATERIALES_CONSTRUCCION = [
  { codigo: 'F010101', descripcion: 'Varilla laminada corrugada AS42 de 8 mm, 10 mm y 12 mm de diámetro' },
  { codigo: 'F010201', descripcion: 'Arcilla' },
  { codigo: 'F010202', descripcion: 'Arena' },
  { codigo: 'F010203', descripcion: 'Cal' },
  { codigo: 'F010204', descripcion: 'Caliza' },
  { codigo: 'F010205', descripcion: 'Pétreos' },
  { codigo: 'F010301', descripcion: 'Hormigón premezclado' },
  { codigo: 'F010401', descripcion: 'Cemento y sus derivados' },
  { codigo: 'F010402', descripcion: 'Residuo cemento' },
  { codigo: 'F010501', descripcion: 'Chatarra ferrosa' },
  { codigo: 'F010601', descripcion: 'Morteros' },
  { codigo: 'F010701', descripcion: 'Clinker' },
  { codigo: 'F010702', descripcion: 'Puzolana' },
  { codigo: 'F010703', descripcion: 'Yeso' },
  { codigo: 'F010801', descripcion: 'Adoquín' },
  { codigo: 'F010802', descripcion: 'Bloques' },
  { codigo: 'F010803', descripcion: 'Ladrillos' },
  { codigo: 'F010804', descripcion: 'Productos de hormigón prefabricado' },
];

export function materialConstruccionPorCodigo(codigo) {
  const c = String(codigo || '').trim().toUpperCase();
  return CODIGOS_MATERIALES_CONSTRUCCION.find((m) => m.codigo === c) || null;
}
