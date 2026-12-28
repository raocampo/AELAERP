// ====================================
// PARSEO DE FACTURAS DE VENTA EMITIDAS DESDE SU XML AUTORIZADO
// backend/utils/importarFacturasVentaXML.js
//
// Para clientes con contabilidad atrasada que ya tienen a mano los XML de
// sus facturas emitidas (descargados de srienlinea.sri.gob.ec) — evita
// re-teclear cada factura en la plantilla Excel de "Importar Históricas".
// Acepta el <factura> autorizado directamente (mismo formato que genera
// utils/sri.js al firmar), sin el wrapper <autorizacion> de la respuesta
// SOAP del SRI (ya viene solo el comprobante).
// ====================================

const { XMLParser } = require('fast-xml-parser');

const XML_OPTIONS = { ignoreAttributes: false, trimValues: true, parseTagValue: false };

function ensureArray(v) {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
}
function toNum(v, fallback = 0) {
  if (v === undefined || v === null || v === '') return fallback;
  const n = parseFloat(String(v).replace(',', '.'));
  return isNaN(n) ? fallback : n;
}
function limpiar(v) { return v === undefined || v === null ? '' : String(v).trim(); }

function parsearFechaDDMMAAAA(s) {
  const m = String(s || '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (!m) return null;
  return new Date(Date.UTC(+m[3], +m[2] - 1, +m[1], 12));
}

// Deriva la tarifa real (0/5/12/14/15) del valor de IVA sobre la base,
// en vez de confiar en el catálogo de códigos codigoPorcentaje del SRI
// (que cambió varias veces — 2=12%, luego 4=15%, etc.) — más robusto.
function inferirTarifa(baseImponible, valor) {
  if (baseImponible <= 0) return 0;
  const pct = Math.round((valor / baseImponible) * 100);
  if ([0, 5, 8, 12, 14, 15].includes(pct)) return pct;
  // tolerancia de redondeo
  return [0, 5, 8, 12, 14, 15].reduce((mejor, cand) => Math.abs(cand - pct) < Math.abs(mejor - pct) ? cand : mejor, 15);
}

// El portal del SRI entrega el XML dentro del sobre de autorización:
// <autorizacion><estado/><numeroAutorizacion/><fechaAutorizacion/>
//   <comprobante><![CDATA[<factura>…</factura>]]></comprobante></autorizacion>
// (2026-12-19) Se acepta tanto el sobre como el <factura> solo. Devuelve el
// XML del comprobante y los datos de autorización del sobre (si los hay).
function desenvolverAutorizacion(xmlString) {
  const xml = String(xmlString || '').replace(/^\uFEFF/, '').trim();
  if (!/<(?:\w+:)?autorizacion[\s>]/i.test(xml)) return { xml, numeroAutorizacion: null, fechaAutorizacion: null, estado: null };
  const tag = (nombre) => {
    const m = xml.match(new RegExp(`<(?:\\w+:)?${nombre}>([^<]*)</(?:\\w+:)?${nombre}>`, 'i'));
    return m ? m[1].trim() : null;
  };
  let interno = null;
  const cdata = xml.match(/<(?:\w+:)?comprobante[^>]*>\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*<\/(?:\w+:)?comprobante>/i);
  if (cdata) {
    interno = cdata[1].trim();
  } else {
    const escapado = xml.match(/<(?:\w+:)?comprobante[^>]*>([\s\S]*?)<\/(?:\w+:)?comprobante>/i);
    if (escapado) {
      interno = escapado[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').trim();
    }
  }
  const fechaTxt = tag('fechaAutorizacion');
  const fecha = fechaTxt ? new Date(fechaTxt) : null;
  return {
    xml: interno || xml,
    numeroAutorizacion: tag('numeroAutorizacion'),
    fechaAutorizacion: fecha && !Number.isNaN(fecha.getTime()) ? fecha : null,
    estado: tag('estado'),
  };
}

/**
 * Parsea un <factura> XML autorizado y devuelve los datos necesarios para
 * crear el registro en `facturas` (mismo shape que usa el importador
 * histórico por Excel — ver routes/facturas.js "/importar/ejecutar").
 */
function parsearFacturaXML(xmlString) {
  const sobre = desenvolverAutorizacion(xmlString);
  if (sobre.estado && sobre.estado.toUpperCase() !== 'AUTORIZADO') {
    throw new Error(`El comprobante no está autorizado (estado: ${sobre.estado})`);
  }
  const parser = new XMLParser(XML_OPTIONS);
  const parsed = parser.parse(sobre.xml);
  const doc = parsed?.factura;
  if (!doc) {
    const raiz = Object.keys(parsed || {}).find((k) => k !== '?xml');
    if (['notaCredito', 'comprobanteRetencion', 'notaDebito', 'guiaRemision', 'liquidacionCompra'].includes(raiz)) {
      throw new Error(`Es un comprobante de otro tipo (${raiz}), no una factura de venta`);
    }
    throw new Error('No es un XML de <factura> válido');
  }

  const infoTrib = doc.infoTributaria || {};
  const infoFac  = doc.infoFactura || {};

  const claveAcceso = limpiar(infoTrib.claveAcceso);
  if (!/^\d{49}$/.test(claveAcceso)) throw new Error(`claveAcceso inválida: "${claveAcceso}"`);

  const fechaEmision = parsearFechaDDMMAAAA(infoFac.fechaEmision);
  if (!fechaEmision) throw new Error(`fechaEmision inválida: "${infoFac.fechaEmision}"`);

  let subtotal0 = 0, subtotal5 = 0, subtotal8 = 0, subtotal15 = 0, subtotalNoObjetoIva = 0, totalIva = 0;
  const impuestos = ensureArray(infoFac?.totalConImpuestos?.totalImpuesto);
  for (const imp of impuestos) {
    const base  = toNum(imp.baseImponible);
    const valor = toNum(imp.valor);
    // <codigo> es el TIPO de impuesto (siempre '2' para IVA, sea cual sea la
    // tarifa) — la tarifa/categoría real vive en <codigoPorcentaje>
    // (0/5/2/4/6/7, ver IVA_CODIGO más abajo). Comparar contra `codigo` en
    // vez de `codigoPorcentaje` hacía que este check nunca fuera cierto —
    // cualquier línea No Objeto/Exento (valor=0) caía en inferirTarifa(base,0)
    // = 0%, mezclándose silenciosamente con subtotal0.
    const codigoPorcentaje = limpiar(imp.codigoPorcentaje);
    if (codigoPorcentaje === '6' || codigoPorcentaje === '7') { subtotalNoObjetoIva += base; continue; }
    const tarifa = inferirTarifa(base, valor);
    if (codigoPorcentaje === '8') subtotal8 += base;
    else if (tarifa === 5) subtotal5 += base;
    else if (tarifa === 0) subtotal0 += base;
    else subtotal15 += base; // 12/14/15 histórico — mismo criterio que el importador Excel
    totalIva += valor;
  }

  const detalles = ensureArray(doc?.detalles?.detalle).map((d) => {
    const impDet = ensureArray(d?.impuestos?.impuesto)[0] || {};
    const base = toNum(impDet.baseImponible, toNum(d.precioTotalSinImpuesto));
    const valorIva = toNum(impDet.valor);
    const codPct = limpiar(impDet.codigoPorcentaje);
    return {
      codigoPrincipal: limpiar(d.codigoPrincipal) || null,
      descripcion: limpiar(d.descripcion) || 'Ítem',
      cantidad: toNum(d.cantidad, 1),
      precioUnitario: toNum(d.precioUnitario),
      descuento: toNum(d.descuento),
      // Mismos sentinels 6/7 que el resto del sistema (ver utils/sri.js
      // IVA_CODIGO) — sin esto, un detalle No Objeto/Exento (valor=0) se
      // indistinguía de uno real a 0% de IVA.
      ivaPorcentaje: ['6', '7', '8'].includes(codPct) ? Number(codPct) : inferirTarifa(base, valorIva),
    };
  });

  return {
    claveAcceso,
    numeroFactura: `${limpiar(infoTrib.estab)}-${limpiar(infoTrib.ptoEmi)}-${limpiar(infoTrib.secuencial)}`,
    secuencial: limpiar(infoTrib.secuencial),
    rucEmisor: limpiar(infoTrib.ruc),
    razonSocialEmisor: limpiar(infoTrib.razonSocial),
    tipoIdentificacionComprador: limpiar(infoFac.tipoIdentificacionComprador) || '07',
    identificacionComprador: limpiar(infoFac.identificacionComprador) || '9999999999999',
    razonSocialComprador: limpiar(infoFac.razonSocialComprador) || 'CONSUMIDOR FINAL',
    emailComprador: limpiar(infoFac?.email) || null,
    fechaEmision,
    subtotal0: round2(subtotal0),
    subtotal5: round2(subtotal5),
    subtotal8: round2(subtotal8),
    subtotal15: round2(subtotal15),
    subtotalNoObjetoIva: round2(subtotalNoObjetoIva),
    totalDescuento: round2(toNum(infoFac.totalDescuento)),
    totalIva: round2(totalIva),
    propina: round2(toNum(infoFac.propina)),
    importeTotal: round2(toNum(infoFac.importeTotal)),
    detalles,
    pagos: ensureArray(infoFac?.pagos?.pago).map((p) => ({ formaPago: limpiar(p.formaPago), total: toNum(p.total) })),
    numeroAutorizacion: sobre.numeroAutorizacion || claveAcceso,
    fechaAutorizacion: sobre.fechaAutorizacion,
  };
}

function round2(n) { return Math.round((Number(n) || 0) * 100) / 100; }

module.exports = { parsearFacturaXML, desenvolverAutorizacion };
