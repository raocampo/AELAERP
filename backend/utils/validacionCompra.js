// Límites de facturas_compra en schema.prisma. Se validan antes de abrir la
// transacción para no exponer errores de Prisma ni recortar datos fiscales.
const CAMPOS_TEXTO_COMPRA = {
  tipoIdentificacionProveedor: { max: 2, etiqueta: 'Tipo de identificación del proveedor' },
  identificacionProveedor: { max: 20, etiqueta: 'Identificación del proveedor' },
  razonSocialProveedor: { max: 300, etiqueta: 'Razón social del proveedor' },
  nombreComercialProveedor: { max: 300, etiqueta: 'Nombre comercial del proveedor' },
  direccionProveedor: { max: 300, etiqueta: 'Dirección del proveedor' },
  numeroFactura: { max: 17, etiqueta: 'Número del comprobante' },
  numeroAutorizacion: { max: 49, etiqueta: 'Número de autorización' },
  claveAcceso: { max: 49, etiqueta: 'Clave de acceso' },
  origenRegistro: { max: 30, etiqueta: 'Origen del registro' },
  tipoGasto: { max: 30, etiqueta: 'Tipo de gasto' },
  categoriaGastoPersonal: { max: 30, etiqueta: 'Categoría de gasto personal' },
  numeroDim: { max: 30, etiqueta: 'Número DIM/DAU' },
  paisOrigenProveedor: { max: 2, etiqueta: 'País de origen del proveedor' },
  condicionPago: { max: 10, etiqueta: 'Condición de pago' },
};

function validarTextosCompra(datos) {
  for (const [campo, { max, etiqueta }] of Object.entries(CAMPOS_TEXTO_COMPRA)) {
    const valor = String(datos[campo] || '').trim();
    if ([...valor].length > max) {
      return {
        campo,
        mensaje: `${etiqueta}: admite hasta ${max} caracteres.` +
          (campo === 'numeroFactura' ? ' Use el formato 001-001-000000001 (secuencial de hasta 9 dígitos).' : ''),
      };
    }
  }
  return null;
}

function mensajeLongitudCompra(error) {
  const campo = error.meta?.column_name;
  const definicion = Object.hasOwn(CAMPOS_TEXTO_COMPRA, campo) ? CAMPOS_TEXTO_COMPRA[campo] : null;
  return definicion
    ? `${definicion.etiqueta}: admite hasta ${definicion.max} caracteres.`
    : 'Un dato del comprobante supera el tamaño permitido en la base de datos. Revise el número del comprobante, la autorización y los datos del proveedor. Si los datos son correctos, contacte a soporte para revisar el esquema de la empresa.';
}

module.exports = { validarTextosCompra, mensajeLongitudCompra };
