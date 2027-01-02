function pendientesIniciales({ empresa, sri, productos, documentos }) {
  const lista = [];
  const agregar = (codigo, texto, enlace) => lista.push({ codigo, texto, enlace });
  if (!sri?.ruc || !sri?.dirMatriz) agregar('datos', 'Complete los datos del emisor y su dirección.', '/configuracion-sri');
  if (!productos) agregar('productos', 'Registre el primer producto o servicio.', '/productos');
  if (!sri?.negocioPopular) {
    if (!sri?.certificadoP12 && !sri?.certificadoP12Data) agregar('firma', 'Configure el certificado de firma para emitir comprobantes electrónicos.', '/configuracion-sri');
    if (sri?.ambiente !== 2) agregar('pruebas', 'El emisor está en ambiente de pruebas; sus comprobantes no tienen validez tributaria.', '/configuracion-sri');
  }
  if (!documentos) agregar('documento', `Aún no registra ${sri?.negocioPopular ? 'una nota de venta' : 'una factura autorizada'} en ${empresa.razonSocial}.`, sri?.negocioPopular ? '/notas-venta' : '/facturas');
  return lista;
}
async function consultarPrimerosPasos(db, empresa) {
  const [sri, productos] = await Promise.all([
    db.configuracion_sri.findFirst({ where: { empresaId: empresa.id, activo: true }, select: { ruc: true, dirMatriz: true, negocioPopular: true, certificadoP12: true, certificadoP12Data: true, ambiente: true } }),
    db.productos_servicios.count({ where: { empresaId: empresa.id, activo: true } }),
  ]);
  const documentos = sri?.negocioPopular
    ? await db.notas_venta.count({ where: { empresaId: empresa.id, anulada: false } })
    : await db.facturas.count({ where: { empresaId: empresa.id, anulada: false, estadoSri: 'AUTORIZADO' } });
  return pendientesIniciales({ empresa, sri, productos, documentos });
}
module.exports = { pendientesIniciales, consultarPrimerosPasos };
