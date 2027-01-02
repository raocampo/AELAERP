// Helpers puros de Proformas, compartidos entre backend/routes/proformas.js
// y backend/routes/vendedor.js (Fase 2 — Pedidos del vendedor son proformas
// creadas por un wrapper fino). Extraído de proformas.js sin cambiar lógica.

const { exigirPropio } = require('./referenciasEmpresa');

async function siguienteSecuencial(prisma, empresaId) {
  const last = await prisma.$queryRawUnsafe(
    `SELECT COALESCE(MAX("secuencial"), 0) + 1 AS next FROM proformas WHERE "empresaId" = $1`,
    empresaId
  );
  return parseInt(last[0]?.next || 1, 10);
}

function formatNumero(sec) {
  return `PRF-001-${String(sec).padStart(9, '0')}`;
}

function calcularTotales(detalles) {
  let sub0 = 0, sub5 = 0, sub15 = 0, totalDesc = 0, totalIva = 0;
  for (const d of detalles) {
    const cant   = parseFloat(d.cantidad)       || 0;
    const precio = parseFloat(d.precioUnitario) || 0;
    const desc   = parseFloat(d.descuento)      || 0;
    const iva    = parseInt(d.ivaPorcentaje)    || 0;
    const sub    = cant * precio - desc;
    totalDesc += desc;
    if (iva === 0 || iva === 6 || iva === 7) sub0  += sub;
    if (iva === 5)  sub5  += sub;
    if (iva === 15) sub15 += sub;
    if (iva === 5)  totalIva += sub * 0.05;
    if (iva === 15) totalIva += sub * 0.15;
  }
  return {
    subtotal0:      parseFloat(sub0.toFixed(2)),
    subtotal5:      parseFloat(sub5.toFixed(2)),
    subtotal15:     parseFloat(sub15.toFixed(2)),
    totalDescuento: parseFloat(totalDesc.toFixed(2)),
    totalIva:       parseFloat(totalIva.toFixed(2)),
    importeTotal:   parseFloat((sub0 + sub5 + sub15 + totalIva).toFixed(2)),
  };
}

/**
 * Inserta una proforma en BORRADOR con totales y número calculados.
 * Lo usan POST /api/proformas y el asistente IA (utils/mcpAcciones.js).
 */
async function crearProforma(db, empresaId, usuarioId, datos) {
  const {
    tipoIdentificacion = '07', identificacion = '9999999999999', razonSocial,
    direccion, email, telefono, clienteId, detalles = [], observaciones,
    vigenciaDesde, vigenciaHasta, formaPago, fechaEmision,
  } = datos;
  const totales = calcularTotales(detalles);
  const sec     = await siguienteSecuencial(db, empresaId);
  const numero  = formatNumero(sec);
  const [row] = await db.$queryRawUnsafe(`
    INSERT INTO proformas (
      "empresaId", "numero", "secuencial",
      "tipoIdentificacion", "identificacion", "razonSocial",
      "direccion", "email", "telefono", "clienteId",
      "subtotal0", "subtotal5", "subtotal15",
      "totalDescuento", "totalIva", "importeTotal",
      "detalles", "observaciones",
      "vigenciaDesde", "vigenciaHasta",
      "estado", "creadoPor", "formaPago", "fechaEmision"
    ) VALUES (
      $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,
      $11,$12,$13,$14,$15,$16,$17::jsonb,$18,$19::timestamp,$20::timestamp,$21,$22,$23,$24::timestamp
    ) RETURNING *
  `,
    empresaId, numero, sec,
    tipoIdentificacion, identificacion, razonSocial.trim(),
    direccion || null, email || null, telefono || null, clienteId || null,
    totales.subtotal0, totales.subtotal5, totales.subtotal15,
    totales.totalDescuento, totales.totalIva, totales.importeTotal,
    JSON.stringify(detalles), observaciones || null,
    vigenciaDesde || null, vigenciaHasta || null,
    'BORRADOR', usuarioId, formaPago || null,
    fechaEmision ? new Date(fechaEmision) : new Date(),
  );
  return row;
}

/**
 * Deja la proforma CONVERTIDA apuntando a su factura. Agente Vendedor Fase 4:
 * si el pedido era de un vendedor, la factura hereda el vendedorId
 * (trazabilidad para comisión al cobrar) y se devenga la comisión "al
 * facturar" sobre el subtotal sin IVA. Lo usan POST /:id/marcar-convertida y
 * el asistente IA (facturar una proforma con confirmación).
 */
async function vincularFacturaAProforma(db, { empresaId, proformaId, facturaId, vendedorId }) {
  await exigirPropio(db, 'facturas', facturaId, empresaId, 'Factura no encontrada');
  const [row] = await db.$queryRawUnsafe(
    `UPDATE proformas SET estado = 'CONVERTIDA', "facturaId" = $3, "updatedAt" = NOW()
     WHERE id = $1 AND "empresaId" = $2 RETURNING *`,
    proformaId, empresaId, facturaId || null
  );
  if (vendedorId && facturaId) {
    const factura = await db.facturas.findUnique({
      where: { id: parseInt(facturaId, 10) },
      select: { id: true, importeTotal: true, totalIva: true },
    });
    if (factura) {
      await db.facturas.update({ where: { id: factura.id }, data: { vendedorId } });
      // Carga diferida: comisiones.js no debe pesar sobre los demás usos de este módulo.
      const { devengarComisionFacturacion } = require('./comisiones');
      await devengarComisionFacturacion({
        db, empresaId, vendedorId, facturaId: factura.id,
        subtotalSinIva: Number(factura.importeTotal) - Number(factura.totalIva),
      });
    }
  }
  return row;
}

module.exports = { siguienteSecuencial, formatNumero, calcularTotales, crearProforma, vincularFacturaAProforma };
