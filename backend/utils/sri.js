// ====================================
// UTILIDADES SRI - FACTURACIÓN ELECTRÓNICA ECUADOR
// backend/utils/sri.js
//
// Funciones puras para:
//   - Generar clave de acceso (49 dígitos + módulo 11)
//   - Generar XML de Factura y Nota de Crédito (xmlbuilder2)
//   - Firmar XML con XAdES-BES (node-forge + P12)
//   - Enviar y autorizar comprobantes vía SOAP
//   - Generar RIDE (PDF pdfkit) con QR de la clave de acceso
// ====================================

const { create } = require('xmlbuilder2');
const forge      = require('node-forge');
const QRCode     = require('qrcode');
const https      = require('https');
const PDFDocument = require('pdfkit');
const { registrarFuentesPdf } = require('./pdfFonts');
const { FORMA_PAGO_DESC, etiquetaPago } = require('./formasPago');
const { validarIvaFactura } = require('./ivaFactura');
const { esCodigoMaterialConstruccion } = require('./catalogosSri');
const fs         = require('fs');
const path       = require('path');
const bwipjs     = require('bwip-js');

// ─── Sanitización de texto libre para XML ──────────────────────────────────
// El XSD del SRI valida los campos de texto (descripcion, razonSocial,
// direccion, motivo, etc.) contra el patrón `[^\n]*` — no admite saltos de
// línea. Un salto de línea embebido (típico de nombres de producto
// importados desde Excel con celdas de texto envuelto, Alt+Enter) produce
// un rechazo "ARCHIVO NO CUMPLE ESTRUCTURA XML" recién al llegar al SRI,
// no antes. Se normaliza cualquier texto libre antes de insertarlo en el
// XML para que un dato sucio nunca vuelva a tumbar un comprobante.
function t(valor) {
  if (valor === null || valor === undefined) return valor;
  return String(valor).replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim();
}

// ─── Constantes SRI ─────────────────────────────────────────────────────────

const SRI_URLS = {
  1: { // Pruebas
    recepcion:    'https://celcer.sri.gob.ec/comprobantes-electronicos-ws/RecepcionComprobantesOffline',
    autorizacion: 'https://celcer.sri.gob.ec/comprobantes-electronicos-ws/AutorizacionComprobantesOffline',
  },
  2: { // Producción
    recepcion:    'https://cel.sri.gob.ec/comprobantes-electronicos-ws/RecepcionComprobantesOffline',
    autorizacion: 'https://cel.sri.gob.ec/comprobantes-electronicos-ws/AutorizacionComprobantesOffline',
  },
};

// Tipos de comprobante SRI
const TIPO_COMPROBANTE = {
  FACTURA:             '01',
  LIQUIDACION_COMPRA:  '03',
  NOTA_CREDITO:        '04',
  NOTA_DEBITO:         '05',
  GUIA_REMISION:       '06',
  COMPROBANTE_RETENCION: '07',
};

// Formas de pago SRI (tabla 24 del ficha técnica v2.26)
const FORMAS_PAGO = {
  'Efectivo':                     '01',
  'Cheque':                       '20', // Otros con utilización del sistema financiero
  'Débito bancario':              '16',
  'Tarjeta de crédito':           '19',
  'Tarjeta de débito':            '16',
  'Dinero electrónico':           '17',
  'Tarjeta prepago':              '18',
  'Transferencia':                '20',
  'App Móvil (Ahorita/De Una)':   '17', // dinero electrónico / transferencia móvil
  'Otro':                         '20',
};

// Conjunto de códigos SRI válidos (tabla 24) para lookup directo
const VALID_SRI_FORMA_PAGO = new Set(['01','15','16','17','18','19','20','21']);

/**
 * Resuelve el logo de la configuración SRI para uso en PDFKit.
 * Soporta data URIs base64 (nuevo formato) y rutas de archivo (legado).
 * @returns {{ logoData: Buffer|string|null, tienelogo: boolean }}
 */
function _resolverLogo(logoUrl) {
  if (!logoUrl) return { logoData: null, tienelogo: false };
  // Nuevo formato: data URI base64
  if (logoUrl.startsWith('data:')) {
    try {
      const b64 = logoUrl.replace(/^data:image\/\w+;base64,/, '');
      return { logoData: Buffer.from(b64, 'base64'), tienelogo: true };
    } catch { return { logoData: null, tienelogo: false }; }
  }
  // Formato legado: ruta de archivo (/uploads/logos/...)
  const logoPath = path.join(__dirname, '..', logoUrl.replace(/^\//, ''));
  const existe   = fs.existsSync(logoPath);
  return { logoData: existe ? logoPath : null, tienelogo: existe };
}

/**
 * Resuelve el código SRI de forma de pago.
 * Acepta el código directamente ('01','19', etc.) o el nombre en español.
 */
function resolverFormaPago(formaPago) {
  if (VALID_SRI_FORMA_PAGO.has(String(formaPago))) return String(formaPago);
  return FORMAS_PAGO[formaPago] || '01';
}

// IVA codigoPorcentaje SRI (tabla 17 - ficha técnica v2.26)
const IVA_CODIGO = {
  0:  '0',   // 0%
  8:  '8',   // IVA diferenciado turístico
  5:  '5',   // 5%  (Ley Bienestar Social 2024)
  12: '2',   // 12% (tarifa legacy)
  15: '4',   // 15% (tarifa vigente desde abr 2024)
  6:  '6',   // No objeto de IVA — antes con clave string 'noObjeto', nunca
  7:  '7',   // Exento de IVA — se buscaban siempre con IVA_CODIGO[ivaPct]
             // (numérico), así que esas dos claves quedaban inalcanzables y
             // cualquier detalle No Objeto/Exento caía al '0' por defecto.
};

const IVA_TARIFA = {
  0:  0.00,
  5:  0.05,
  8:  0.08,
  12: 0.12,
  15: 0.15,
};

// ─── Parseo de Nota de Crédito RECIBIDA (docs_recibidos_otros.xmlAutorizado) ────
// Extrae bases/IVA por tarifa y la referencia al documento original (codDocModificado
// + numDocModificado "EEE-PPP-SSSSSSSSS") para poder reportar la NC en el ATS
// (detalleCompras, tipoComprobante '04') y restarla del crédito fiscal de IVA.
// Estructura confirmada contra XMLs autorizados reales (esquema notaCredito
// v1.0.0/1.1.0 del SRI) y contra el XSD oficial (docModificado/numDocModificado).
function parsearNotaCreditoRecibidaXml(xmlAutorizado) {
  const vacio = {
    estab: '001', ptoEmi: '001', secuencial: '000000001', claveAcceso: '',
    codDocModificado: '01', numDocModificado: '',
    baseNoObjeto: 0, baseExenta: 0, base0: 0, base5: 0, base12: 0, base15: 0, baseGravada: 0,
    iva: 0,
  };
  if (!xmlAutorizado) return vacio;

  const bloqueTrib = xmlAutorizado.match(/<infoTributaria>[\s\S]*?<\/infoTributaria>/);
  const bloqueInfo = xmlAutorizado.match(/<infoNotaCredito>[\s\S]*?<\/infoNotaCredito>/);
  const uno = (bloque, tag) => {
    if (!bloque) return '';
    const m = bloque[0].match(new RegExp(`<${tag}>([^<]*)<\\/${tag}>`));
    return m ? m[1].trim() : '';
  };

  const estab      = uno(bloqueTrib, 'estab');
  const ptoEmi     = uno(bloqueTrib, 'ptoEmi');
  const secuencial = uno(bloqueTrib, 'secuencial');

  // codigoPorcentaje: 0=0%, 5=5%, 2=12%, 4=15%, 6=no objeto, 7=exenta (misma
  // tabla que IVA_CODIGO más arriba, en sentido inverso). No objeto y exenta
  // son categorías legales distintas del SRI, aunque ambas queden sin IVA.
  let baseNoObjeto = 0, baseExenta = 0, base0 = 0, base5 = 0, base8 = 0, base12 = 0, base15 = 0, iva = 0;
  const bloques = xmlAutorizado.match(/<totalImpuesto>[\s\S]*?<\/totalImpuesto>/g) || [];
  bloques.forEach((b) => {
    if (!/<codigo>2<\/codigo>/.test(b)) return; // solo IVA, ignorar ICE (código 3)
    const pct   = (b.match(/<codigoPorcentaje>(\d+)<\/codigoPorcentaje>/) || [])[1] || '0';
    const base  = parseFloat((b.match(/<baseImponible>([\d.]+)<\/baseImponible>/) || [])[1] || 0);
    const valor = parseFloat((b.match(/<valor>([\d.]+)<\/valor>/) || [])[1] || 0);
    if (pct === '6') baseNoObjeto += base;
    else if (pct === '7') baseExenta += base;
    else if (pct === '0') base0 += base;
    else if (pct === '5') base5 += base;
    else if (pct === '8') base8 += base;
    else if (pct === '2') base12 += base;
    else base15 += base; // '4' (vigente) o cualquier otro código de tarifa >0%
    iva += valor;
  });

  return {
    estab:      estab.padStart(3, '0') || '001',
    ptoEmi:     ptoEmi.padStart(3, '0') || '001',
    secuencial: secuencial.padStart(9, '0') || '000000001',
    claveAcceso: uno(bloqueTrib, 'claveAcceso'),
    codDocModificado: uno(bloqueInfo, 'codDocModificado') || '01',
    numDocModificado: uno(bloqueInfo, 'numDocModificado'),
    baseNoObjeto: parseFloat(baseNoObjeto.toFixed(2)),
    baseExenta:   parseFloat(baseExenta.toFixed(2)),
    base0:        parseFloat(base0.toFixed(2)),
    base5:        parseFloat(base5.toFixed(2)),
    base8:        parseFloat(base8.toFixed(2)),
    base12:       parseFloat(base12.toFixed(2)),
    base15:       parseFloat(base15.toFixed(2)),
    baseGravada:  parseFloat((base5 + base8 + base12 + base15).toFixed(2)),
    iva:          parseFloat(iva.toFixed(2)),
  };
}

// ─── 1. CLAVE DE ACCESO ──────────────────────────────────────────────────────

/**
 * Calcula el dígito verificador de la clave de acceso usando módulo 11.
 * @param {string} clave48 - Clave de 48 dígitos (sin dígito verificador)
 * @returns {string} dígito verificador ('0'-'9' o '1' si resultado es 11)
 */
function calcularDigitoVerificador(clave48) {
  const factores = [2, 3, 4, 5, 6, 7];
  let suma = 0;
  let f = 0;
  for (let i = clave48.length - 1; i >= 0; i--) {
    suma += parseInt(clave48[i]) * factores[f % 6];
    f++;
  }
  const residuo = suma % 11;
  if (residuo === 0) return '0';
  if (residuo === 1) return '1';
  return String(11 - residuo);
}

/**
 * Genera la clave de acceso de 49 dígitos según el SRI Ecuador.
 * Estructura: ddMMaaaa (8) + tipoCod (2) + ruc (13) + ambiente (1)
 *           + estab (3) + ptoEmi (3) + secuencial (9) + codNumerico (8)
 *           + tipoEmision (1) + dígito verificador (1) = 49 chars
 */
function generarClaveAcceso({ fecha, tipoCod, ruc, ambiente, estab, ptoEmi, secuencial, codNumerico }) {
  const d = new Date(fecha);
  const dd   = String(d.getDate()).padStart(2, '0');
  const MM   = String(d.getMonth() + 1).padStart(2, '0');
  const aaaa = String(d.getFullYear());

  const cn = codNumerico
    ? String(codNumerico).padStart(8, '0')
    : String(Math.floor(Math.random() * 99999999) + 1).padStart(8, '0');

  const clave48 =
    `${dd}${MM}${aaaa}` +       // 8
    `${tipoCod}` +              // 2
    `${ruc}` +                  // 13
    `${ambiente}` +             // 1
    `${String(estab).padStart(3, '0')}` +    // 3
    `${String(ptoEmi).padStart(3, '0')}` +   // 3
    `${String(secuencial).padStart(9, '0')}` + // 9
    `${cn}` +                   // 8
    `1`;                        // 1 (tipo emisión normal)

  const dv = calcularDigitoVerificador(clave48);
  return clave48 + dv; // 49 chars
}

/**
 * Precio unitario para el RIDE: mínimo 2 decimales y hasta 6 (máximo del
 * XSD del SRI) cuando el precio realmente los tiene — con 2 fijos, 109 x
 * 1.055046 se imprimía como 1.06 y la línea no cuadraba a la vista.
 */
function fmtPrecioUnitario(valor) {
  const s = (Number(valor) || 0).toFixed(6).replace(/0+$/, '');
  const dec = (s.split('.')[1] || '').length;
  return dec >= 2 ? s : (Number(valor) || 0).toFixed(2);
}

/**
 * Formatea el número de factura: "001-001-000000001"
 */
function formatearNumeroFactura(estab, ptoEmi, secuencial) {
  return `${String(estab).padStart(3, '0')}-${String(ptoEmi).padStart(3, '0')}-${String(secuencial).padStart(9, '0')}`;
}

// ─── 2. GENERACIÓN XML ───────────────────────────────────────────────────────

// RUC del proveedor del sistema de facturación electrónica (CorpSimtelec,
// dueño de AELA) — Res. SRI NAC-DGERCGC26-00000027 (27-jul-2026), Anexo 26
// de la Ficha Técnica de Comprobantes Electrónicos Offline v2.34: todo
// comprobante electrónico debe incluir en su información adicional el RUC
// del proveedor del sistema/servicio de facturación electrónica usado por
// el emisor. Es el mismo para todos los tenants (todos usan AELA).
//
// Nombre de campo CONFIRMADO contra el texto oficial del Anexo 26 (antes
// era una etiqueta propia sin verificar, ver memoria persistente): el
// atributo "nombre" del <campoAdicional> debe ser exactamente "RUC
// Proveedor" (sin "Sistema").
const RUC_PROVEEDOR_SISTEMA = '1103568240001';

// Agrega el bloque <infoAdicional> con los campos propios del comprobante
// más el RUC del proveedor de sistema (obligatorio en todos, incluso si no
// hay ningún otro campo adicional que informar).
//
// Gran contribuyente (Anexo 24 de la Ficha Técnica, desde v2.28): los
// comprobantes de venta, notas de crédito y notas de débito llevan
// <campoAdicional nombre="Gran Contribuyente">número de resolución de
// designación</campoAdicional>. Solo esos tipos pasan `config`; retención y
// guía de remisión no lo requieren.
function _campoGranContribuyente(config) {
  const resolucion = String(config?.granContribuyente || '').trim();
  return resolucion ? [{ nombre: 'Gran Contribuyente', valor: resolucion }] : [];
}

// Línea "Gran Contribuyente: <resolución>" en el RIDE de NC, ND y liquidación
// (la factura la incluye en su recuadro de Información Adicional).
function _textoGranContribuyenteRide(doc, config, x, y, color) {
  const [campo] = _campoGranContribuyente(config);
  if (!campo) return y;
  doc.fontSize(6.5).font('Helvetica-Bold').fillColor(color)
    .text(`${campo.nombre}: ${campo.valor}`, x, y, { lineBreak: false });
  return y + 10;
}

// <detallesAdicionales> de un ítem (Ficha Técnica, tabla 12 ítem 8: máximo
// tres <detAdicional nombre valor/> de hasta 300 caracteres). Lo usa la venta
// de equipos con IMEI/serie (RCVRCD Art. 19 num. 2: los bienes identificados
// con número de serie deben consignarlo en la factura). Sin datos → [] y el
// XML queda exactamente igual que antes.
function _detallesAdicionalesValidos(lista) {
  if (!Array.isArray(lista)) return [];
  return lista
    .map((d) => ({ nombre: t(d?.nombre), valor: t(d?.valor) }))
    .filter((d) => d.nombre && d.valor)
    .slice(0, 3)
    .map((d) => ({ nombre: d.nombre.slice(0, 300), valor: d.valor.slice(0, 300) }));
}

// Campos extra de <infoAdicional> pedidos por el llamador (p. ej. la
// "Garantia" de la venta de equipos). Máx. 300 caracteres por campo.
function _camposAdicionalesExtra(lista) {
  if (!Array.isArray(lista)) return [];
  return lista
    .map((c) => ({ nombre: t(c?.nombre), valor: t(c?.valor) }))
    .filter((c) => c.nombre && c.valor)
    .map((c) => ({ nombre: c.nombre.slice(0, 300), valor: c.valor.slice(0, 300) }));
}

function _agregarInfoAdicional(root, camposAd = [], config = null) {
  const campos = [..._campoGranContribuyente(config), ...camposAd, { nombre: 'RUC Proveedor', valor: RUC_PROVEEDOR_SISTEMA }];
  const infoAd = root.ele('infoAdicional');
  campos.forEach(c => infoAd.ele('campoAdicional', { nombre: c.nombre }).txt(c.valor));
}

/**
 * Genera el XML de una Factura según el esquema SRI versión 1.1.0
 */
function generarXMLFactura(data, config) {
  validarIvaFactura(data.detalles, data.fechaEmision);
  const {
    claveAcceso,
    secuencial,
    fechaEmision,
    tipoIdentificacionComprador,
    identificacionComprador,
    razonSocialComprador,
    direccionComprador,
    emailComprador,
    telefonoComprador,
    detalles,        // [{codigoPrincipal, descripcion, cantidad, precioUnitario, descuento, ivaPorcentaje}]
    pagos,           // [{formaPago, total, plazo, unidadTiempo}]
    propina,
    observaciones,
    placaVehiculo,   // Sector transporte comercial (Anexo 25) — ver config.sectorTransporte
  } = data;

  // Res. NAC-DGERCGC26-00000024, Anexo 25 Ficha Técnica v2.34: operadoras de
  // transporte terrestre comercial y sus socios/accionistas deben incluir
  // <placa> (a nivel de comprobante) y <codigoAuxiliar> (por cada ítem).
  const CODIGO_AUXILIAR_TRANSPORTE = config.sectorTransporte === 'SOCIO' ? 'H492002' : 'H492001';

  const d = new Date(fechaEmision);
  const fechaStr = `${String(d.getDate()).padStart(2,'0')}/${String(d.getMonth()+1).padStart(2,'0')}/${d.getFullYear()}`;

  // Calcular totales por tipo de IVA
  let subtotal0    = 0;
  let subtotal5    = 0;
  let subtotal8    = 0;
  let subtotal12   = 0;
  let subtotal15   = 0;
  let subtotalNoObjeto = 0; // código SRI 6
  let subtotalExento   = 0; // código SRI 7
  let totalDesc    = 0;
  let totalIva     = 0;

  const detallesXML = detalles.map(det => {
    const cant    = parseFloat(det.cantidad) || 0;
    const precio  = parseFloat(det.precioUnitario) || 0;
    const desc    = Math.max(0, parseFloat(det.descuento) || 0);
    const ivaPct  = parseInt(det.ivaPorcentaje) || 0; // 0, 5, 12, 15, 6 (NoObjeto), 7 (Exento)

    // Calcular con precisión completa para evitar drift al acumular con precios de 4+ decimales.
    // El XML del SRI pide precioTotalSinImpuesto e ivaValor en 2 decimales por línea,
    // pero la acumulación debe hacerse en alta precisión y redondear solo al final.
    const subtotalLineaFull = (cant * precio) - desc;
    const ivaLineaFull      = subtotalLineaFull * (IVA_TARIFA[ivaPct] ?? 0);

    totalDesc += desc;
    if (ivaPct === 0)                 subtotal0    += subtotalLineaFull;
    if (ivaPct === 5)                 subtotal5    += subtotalLineaFull;
    if (ivaPct === 8)                 subtotal8    += subtotalLineaFull;
    if (ivaPct === 12)                subtotal12   += subtotalLineaFull;
    if (ivaPct === 15)                subtotal15   += subtotalLineaFull;
    if (ivaPct === 6)                 subtotalNoObjeto += subtotalLineaFull;
    if (ivaPct === 7)                 subtotalExento   += subtotalLineaFull;
    totalIva  += ivaLineaFull;

    // No Objeto (6) y Exento (7) tienen tarifa display 0.00
    const tarifaDisplay = (ivaPct === 6 || ivaPct === 7) ? '0.00' : ivaPct.toFixed(2);

    return {
      codigoPrincipal: det.codigoPrincipal || 'SRV001',
      // Anexo 23: solo códigos del catálogo de materiales de construcción.
      codigoAuxiliar:  esCodigoMaterialConstruccion(det.codigoAuxiliar) ? String(det.codigoAuxiliar).trim().toUpperCase() : null,
      descripcion:     det.descripcion,
      cantidad:        cant.toFixed(2),
      precioUnitario:  precio.toFixed(6),
      descuento:       desc.toFixed(2),
      precioTotalSinImpuesto: subtotalLineaFull.toFixed(2),
      ivaCodigo:       '2',  // 2 = IVA
      ivaCodPct:       IVA_CODIGO[ivaPct] || '0',
      ivaTarifa:       tarifaDisplay,
      ivaBaseImponible: subtotalLineaFull.toFixed(2),
      ivaValor:        ivaLineaFull.toFixed(2),
      detallesAdicionales: _detallesAdicionalesValidos(det.detallesAdicionales),
    };
  });

  subtotal0    = parseFloat(subtotal0.toFixed(2));
  subtotal5    = parseFloat(subtotal5.toFixed(2));
  subtotal8    = parseFloat(subtotal8.toFixed(2));
  subtotal12   = parseFloat(subtotal12.toFixed(2));
  subtotal15   = parseFloat(subtotal15.toFixed(2));
  subtotalNoObjeto = parseFloat(subtotalNoObjeto.toFixed(2));
  subtotalExento   = parseFloat(subtotalExento.toFixed(2));
  totalDesc    = parseFloat(totalDesc.toFixed(2));
  totalIva     = parseFloat(totalIva.toFixed(2));
  const totalSinImpuestos = parseFloat((subtotal0 + subtotal5 + subtotal8 + subtotal12 + subtotal15 + subtotalNoObjeto + subtotalExento).toFixed(2));
  const importeTotal      = parseFloat((totalSinImpuestos + totalIva + parseFloat(propina || 0)).toFixed(2));

  // Construir XML con xmlbuilder2
  const root = create({ version: '1.0', encoding: 'UTF-8' })
    .ele('factura', { id: 'comprobante', version: '1.1.0' });

  // infoTributaria
  const infoTrib = root.ele('infoTributaria');
  infoTrib.ele('ambiente').txt(String(config.ambiente));
  infoTrib.ele('tipoEmision').txt('1');
  infoTrib.ele('razonSocial').txt(t(config.razonSocial));
  if (config.nombreComercial) infoTrib.ele('nombreComercial').txt(t(config.nombreComercial));
  infoTrib.ele('ruc').txt(config.ruc);
  infoTrib.ele('claveAcceso').txt(claveAcceso);
  infoTrib.ele('codDoc').txt(TIPO_COMPROBANTE.FACTURA);
  infoTrib.ele('estab').txt(String(config.establecimiento).padStart(3, '0'));
  infoTrib.ele('ptoEmi').txt(String(config.puntoEmision).padStart(3, '0'));
  infoTrib.ele('secuencial').txt(String(secuencial).padStart(9, '0'));
  infoTrib.ele('dirMatriz').txt(t(config.dirMatriz));
  if (config.contribuyenteRimpe) {
    infoTrib.ele('contribuyenteRimpe').txt(config.negocioPopular
      ? 'CONTRIBUYENTE NEGOCIO POPULAR - RÉGIMEN RIMPE'
      : 'CONTRIBUYENTE RÉGIMEN RIMPE');
  }

  // infoFactura
  const infoFact = root.ele('infoFactura');
  infoFact.ele('fechaEmision').txt(fechaStr);
  infoFact.ele('dirEstablecimiento').txt(t(config.dirEstablecimiento || config.dirMatriz));
  if (config.contribuyenteEspecial) infoFact.ele('contribuyenteEspecial').txt(t(config.contribuyenteEspecial));
  infoFact.ele('obligadoContabilidad').txt(config.obligadoContabilidad ? 'SI' : 'NO');
  infoFact.ele('tipoIdentificacionComprador').txt(tipoIdentificacionComprador);
  if (tipoIdentificacionComprador === '07') {
    infoFact.ele('guiaRemision').txt('000-000-000000000');
  }
  infoFact.ele('razonSocialComprador').txt(t(razonSocialComprador));
  infoFact.ele('identificacionComprador').txt(identificacionComprador);
  if (direccionComprador) infoFact.ele('direccionComprador').txt(t(direccionComprador));
  infoFact.ele('totalSinImpuestos').txt(totalSinImpuestos.toFixed(2));
  infoFact.ele('totalDescuento').txt(totalDesc.toFixed(2));

  // totalConImpuestos
  const totImpuestos = infoFact.ele('totalConImpuestos');
  if (subtotal0 > 0 || (subtotal5 === 0 && subtotal8 === 0 && subtotal12 === 0 && subtotal15 === 0)) {
    const ti0 = totImpuestos.ele('totalImpuesto');
    ti0.ele('codigo').txt('2');
    ti0.ele('codigoPorcentaje').txt('0');
    ti0.ele('baseImponible').txt(subtotal0.toFixed(2));
    ti0.ele('valor').txt('0.00');
  }
  if (subtotal5 > 0) {
    const ti5 = totImpuestos.ele('totalImpuesto');
    ti5.ele('codigo').txt('2');
    ti5.ele('codigoPorcentaje').txt('5');
    ti5.ele('baseImponible').txt(subtotal5.toFixed(2));
    ti5.ele('valor').txt((subtotal5 * 0.05).toFixed(2));
  }
  if (subtotal8 > 0) {
    const ti8 = totImpuestos.ele('totalImpuesto');
    ti8.ele('codigo').txt('2');
    ti8.ele('codigoPorcentaje').txt('8');
    ti8.ele('baseImponible').txt(subtotal8.toFixed(2));
    ti8.ele('valor').txt((subtotal8 * 0.08).toFixed(2));
  }
  if (subtotal12 > 0) {
    const ti12 = totImpuestos.ele('totalImpuesto');
    ti12.ele('codigo').txt('2');
    ti12.ele('codigoPorcentaje').txt('2');
    ti12.ele('baseImponible').txt(subtotal12.toFixed(2));
    ti12.ele('valor').txt((subtotal12 * 0.12).toFixed(2));
  }
  if (subtotal15 > 0) {
    const ti15 = totImpuestos.ele('totalImpuesto');
    ti15.ele('codigo').txt('2');
    ti15.ele('codigoPorcentaje').txt('4');
    ti15.ele('baseImponible').txt(subtotal15.toFixed(2));
    ti15.ele('valor').txt((subtotal15 * 0.15).toFixed(2));
  }
  // Código 6 (No objeto) y 7 (Exento) también entran en totalSinImpuestos —
  // sin su propio bloque aquí, la suma de baseImponible de totalConImpuestos
  // no cuadraba con totalSinImpuestos para cualquier factura con un detalle
  // No Objeto/Exento (nunca ocurrió en producción hasta ahora, pero el
  // formulario ya ofrece esas 2 tarifas desde antes).
  if (subtotalNoObjeto > 0) {
    const tiNo = totImpuestos.ele('totalImpuesto');
    tiNo.ele('codigo').txt('2');
    tiNo.ele('codigoPorcentaje').txt('6');
    tiNo.ele('baseImponible').txt(subtotalNoObjeto.toFixed(2));
    tiNo.ele('valor').txt('0.00');
  }
  if (subtotalExento > 0) {
    const tiEx = totImpuestos.ele('totalImpuesto');
    tiEx.ele('codigo').txt('2');
    tiEx.ele('codigoPorcentaje').txt('7');
    tiEx.ele('baseImponible').txt(subtotalExento.toFixed(2));
    tiEx.ele('valor').txt('0.00');
  }

  infoFact.ele('propina').txt(parseFloat(propina || 0).toFixed(2));
  infoFact.ele('importeTotal').txt(importeTotal.toFixed(2));
  infoFact.ele('moneda').txt('DOLAR');

  // Placa del vehículo — solo transporte comercial (Anexo 25)
  if (config.sectorTransporte && placaVehiculo) {
    infoFact.ele('placa').txt(String(placaVehiculo).toUpperCase().replace(/\s+/g, ''));
  }

  // pagos
  const pagosEle = infoFact.ele('pagos');
  (pagos && pagos.length > 0 ? pagos : [{ formaPago: 'Efectivo', total: importeTotal }]).forEach(p => {
    const pagoEle = pagosEle.ele('pago');
    pagoEle.ele('formaPago').txt(resolverFormaPago(p.formaPago));
    pagoEle.ele('total').txt(parseFloat(p.total).toFixed(2));
    pagoEle.ele('plazo').txt(String(p.plazo || 0));
    pagoEle.ele('unidadTiempo').txt(p.unidadTiempo || 'dias');
  });

  // detalles
  const detallesEle = root.ele('detalles');
  detallesXML.forEach(det => {
    const detEle = detallesEle.ele('detalle');
    detEle.ele('codigoPrincipal').txt(t(det.codigoPrincipal));
    if (config.sectorTransporte) {
      detEle.ele('codigoAuxiliar').txt(CODIGO_AUXILIAR_TRANSPORTE);
    } else if (det.codigoAuxiliar) {
      detEle.ele('codigoAuxiliar').txt(det.codigoAuxiliar);
    }
    detEle.ele('descripcion').txt(t(det.descripcion));
    detEle.ele('cantidad').txt(det.cantidad);
    detEle.ele('precioUnitario').txt(det.precioUnitario);
    detEle.ele('descuento').txt(det.descuento);
    detEle.ele('precioTotalSinImpuesto').txt(det.precioTotalSinImpuesto);
    // XSD factura v1.1.0: <detallesAdicionales> va entre
    // <precioTotalSinImpuesto> y <impuestos>; solo si hay datos.
    if (det.detallesAdicionales && det.detallesAdicionales.length) {
      const adEle = detEle.ele('detallesAdicionales');
      det.detallesAdicionales.forEach((d) => adEle.ele('detAdicional', { nombre: d.nombre, valor: d.valor }));
    }
    const impEle = detEle.ele('impuestos').ele('impuesto');
    impEle.ele('codigo').txt(det.ivaCodigo);
    impEle.ele('codigoPorcentaje').txt(det.ivaCodPct);
    impEle.ele('tarifa').txt(det.ivaTarifa);
    impEle.ele('baseImponible').txt(det.ivaBaseImponible);
    impEle.ele('valor').txt(det.ivaValor);
  });

  // infoAdicional — datos del comprador + vendedor + observaciones + RUC proveedor
  {
    const camposAd = [];
    if (emailComprador)         camposAd.push({ nombre: 'Correo',      valor: emailComprador });
    if (telefonoComprador)      camposAd.push({ nombre: 'Telefono',    valor: telefonoComprador });
    if (direccionComprador)     camposAd.push({ nombre: 'Direccion',   valor: direccionComprador });
    if (data.vendedor)          camposAd.push({ nombre: 'Vendedor',    valor: data.vendedor });
    if (observaciones)          camposAd.push({ nombre: 'Observacion', valor: observaciones });
    // Extras (p. ej. "Garantia" en la venta de equipos). Ficha 9.11: máximo
    // 15 <campoAdicional> en total, contando Gran Contribuyente y RUC Proveedor.
    const maxExtras = Math.max(0, 15 - 1 - _campoGranContribuyente(config).length - camposAd.length);
    camposAd.push(..._camposAdicionalesExtra(data.camposAdicionales).slice(0, maxExtras));
    _agregarInfoAdicional(root, camposAd, config);
  }

  return {
    xml: root.end({ prettyPrint: true }),
    totales: {
      subtotal0, subtotal5, subtotal8, subtotal12, subtotal15,
      // Combinado (No Objeto + Exento) porque el XSD del ATS (detalleVentasType)
      // solo tiene un campo baseNoGraIva para ventas, sin equivalente a
      // baseImpExe (ese existe solo en compras) — verificado contra el XSD
      // oficial. facturas.subtotalNoObjetoIva guarda ambos juntos a propósito.
      subtotalNoObjetoIva: parseFloat((subtotalNoObjeto + subtotalExento).toFixed(2)),
      totalDescuento: totalDesc, totalIva, importeTotal, propina: parseFloat(propina || 0),
    },
  };
}

/**
 * Genera el XML de una Nota de Crédito según el esquema SRI versión 1.1.0
 */
function generarXMLNotaCredito(data, config) {
  const {
    claveAcceso,
    secuencial,
    fechaEmision,
    tipoIdentificacionComprador,
    identificacionComprador,
    razonSocialComprador,
    numeroFacturaAfectada,
    fechaEmisionDocSustento,
    motivoModificacion,
    detalles,
  } = data;

  const d = new Date(fechaEmision);
  const fechaStr = `${String(d.getDate()).padStart(2,'0')}/${String(d.getMonth()+1).padStart(2,'0')}/${d.getFullYear()}`;
  const dSust = new Date(fechaEmisionDocSustento);
  const fechaSustStr = `${String(dSust.getDate()).padStart(2,'0')}/${String(dSust.getMonth()+1).padStart(2,'0')}/${dSust.getFullYear()}`;

  let totalSinImpuestos = 0;
  let totalIva = 0;
  const subtotalesPorTasa = new Map(); // ivaPct -> { sub, iva }

  const detallesXML = detalles.map(det => {
    const cant   = parseFloat(det.cantidad) || 0;
    const precio = parseFloat(det.precioUnitario) || 0;
    const ivaPct = parseInt(det.ivaPorcentaje) || 0;
    const sub    = parseFloat((cant * precio).toFixed(2));
    const iva    = parseFloat((sub * (IVA_TARIFA[ivaPct] ?? 0)).toFixed(2));
    totalSinImpuestos += sub;
    totalIva += iva;
    const acum = subtotalesPorTasa.get(ivaPct) || { sub: 0, iva: 0 };
    subtotalesPorTasa.set(ivaPct, { sub: acum.sub + sub, iva: acum.iva + iva });
    return { descripcion: det.descripcion, cantidad: cant, precio, sub, ivaPct, iva, adicionales: _detallesAdicionalesValidos(det.detallesAdicionales) };
  });

  totalSinImpuestos = parseFloat(totalSinImpuestos.toFixed(2));
  totalIva          = parseFloat(totalIva.toFixed(2));
  const importeTotal = parseFloat((totalSinImpuestos + totalIva).toFixed(2));

  const root = create({ version: '1.0', encoding: 'UTF-8' })
    .ele('notaCredito', { id: 'comprobante', version: '1.1.0' });

  const infoTrib = root.ele('infoTributaria');
  infoTrib.ele('ambiente').txt(String(config.ambiente));
  infoTrib.ele('tipoEmision').txt('1');
  infoTrib.ele('razonSocial').txt(t(config.razonSocial));
  if (config.nombreComercial) infoTrib.ele('nombreComercial').txt(t(config.nombreComercial));
  infoTrib.ele('ruc').txt(config.ruc);
  infoTrib.ele('claveAcceso').txt(claveAcceso);
  infoTrib.ele('codDoc').txt(TIPO_COMPROBANTE.NOTA_CREDITO);
  infoTrib.ele('estab').txt(String(config.establecimiento).padStart(3, '0'));
  infoTrib.ele('ptoEmi').txt(String(config.puntoEmision).padStart(3, '0'));
  infoTrib.ele('secuencial').txt(String(secuencial).padStart(9, '0'));
  infoTrib.ele('dirMatriz').txt(t(config.dirMatriz));
  if (config.contribuyenteRimpe) {
    infoTrib.ele('contribuyenteRimpe').txt(config.negocioPopular
      ? 'CONTRIBUYENTE NEGOCIO POPULAR - RÉGIMEN RIMPE'
      : 'CONTRIBUYENTE RÉGIMEN RIMPE');
  }

  const infoNC = root.ele('infoNotaCredito');
  infoNC.ele('fechaEmision').txt(fechaStr);
  infoNC.ele('dirEstablecimiento').txt(t(config.dirEstablecimiento || config.dirMatriz));
  infoNC.ele('tipoIdentificacionComprador').txt(tipoIdentificacionComprador);
  infoNC.ele('razonSocialComprador').txt(t(razonSocialComprador));
  infoNC.ele('identificacionComprador').txt(identificacionComprador);
  infoNC.ele('obligadoContabilidad').txt(config.obligadoContabilidad ? 'SI' : 'NO');
  infoNC.ele('codDocModificado').txt(TIPO_COMPROBANTE.FACTURA);
  infoNC.ele('numDocModificado').txt(numeroFacturaAfectada);
  infoNC.ele('fechaEmisionDocSustento').txt(fechaSustStr);
  infoNC.ele('totalSinImpuestos').txt(totalSinImpuestos.toFixed(2));

  const totImp = infoNC.ele('valorModificacion');
  totImp.txt(importeTotal.toFixed(2));
  infoNC.ele('moneda').txt('DOLAR');

  const totImpuestos = infoNC.ele('totalConImpuestos');
  subtotalesPorTasa.forEach((val, ivaPct) => {
    const ti = totImpuestos.ele('totalImpuesto');
    ti.ele('codigo').txt('2');
    ti.ele('codigoPorcentaje').txt(IVA_CODIGO[ivaPct] || '0');
    ti.ele('baseImponible').txt(parseFloat(val.sub.toFixed(2)).toFixed(2));
    ti.ele('valor').txt(parseFloat(val.iva.toFixed(2)).toFixed(2));
  });

  infoNC.ele('motivo').txt(t(motivoModificacion));

  const detallesEle = root.ele('detalles');
  detallesXML.forEach(det => {
    const detEle = detallesEle.ele('detalle');
    detEle.ele('codigoInterno').txt('SRV001');
    detEle.ele('descripcion').txt(t(det.descripcion));
    detEle.ele('cantidad').txt(det.cantidad.toFixed(2));
    detEle.ele('precioUnitario').txt(det.precio.toFixed(6));
    detEle.ele('descuento').txt('0.00');
    detEle.ele('precioTotalSinImpuesto').txt(det.sub.toFixed(2));
    // XSD notaCredito v1.1.0: <detallesAdicionales> antes de <impuestos> (IMEI
    // de los equipos devueltos). Sin datos, el XML queda igual que antes.
    if (det.adicionales.length) {
      const adEle = detEle.ele('detallesAdicionales');
      det.adicionales.forEach((d) => adEle.ele('detAdicional', { nombre: d.nombre, valor: d.valor }));
    }
    const impEle = detEle.ele('impuestos').ele('impuesto');
    impEle.ele('codigo').txt('2');
    impEle.ele('codigoPorcentaje').txt(IVA_CODIGO[det.ivaPct] || '0');
    impEle.ele('tarifa').txt(String(det.ivaPct));
    impEle.ele('baseImponible').txt(det.sub.toFixed(2));
    impEle.ele('valor').txt(det.iva.toFixed(2));
  });

  // infoAdicional — RUC proveedor (obligatorio, Res. NAC-DGERCGC26-00000027)
  // y leyenda de gran contribuyente (Anexo 24) si aplica.
  _agregarInfoAdicional(root, [], config);

  return {
    xml: root.end({ prettyPrint: true }),
    totales: { totalSinImpuestos, totalIva, importeTotal },
  };
}

// ─── 2b. NOTA DE DÉBITO (tipo 05) ────────────────────────────────────────────

/**
 * Genera el XML de Nota de Débito según la ficha técnica SRI v1.0.0.
 *
 * @param {Object} data - Datos de la nota de débito
 * @param {Object} config - Configuración del emisor
 */
function generarXMLNotaDebito(data, config) {
  const {
    claveAcceso,
    secuencial,
    fechaEmision,
    tipoIdentificacionComprador,
    identificacionComprador,
    razonSocialComprador,
    numeroDocSustento,           // número del comprobante al que aplica el débito
    codDocSustento,              // código tipo comprobante sustento (01 = factura)
    fechaEmisionDocSustento,
    motivos = [],                // [{ razon, valor }]
  } = data;

  if (!motivos.length) throw new Error('La nota de débito debe tener al menos un motivo.');

  const d = new Date(fechaEmision);
  const fechaStr = `${String(d.getDate()).padStart(2,'0')}/${String(d.getMonth()+1).padStart(2,'0')}/${d.getFullYear()}`;
  const dSust = new Date(fechaEmisionDocSustento);
  const fechaSustStr = `${String(dSust.getDate()).padStart(2,'0')}/${String(dSust.getMonth()+1).padStart(2,'0')}/${dSust.getFullYear()}`;

  // Calcular totales
  const totalSinImpuestos = parseFloat(
    motivos.reduce((acc, m) => acc + parseFloat(m.valor || 0), 0).toFixed(2)
  );
  const ivaRate = parseFloat(data.ivaPorcentaje || 15);
  const totalIva = parseFloat((totalSinImpuestos * (IVA_TARIFA[ivaRate] ?? 0)).toFixed(2));
  const valorTotal = parseFloat((totalSinImpuestos + totalIva).toFixed(2));

  const root = create({ version: '1.0', encoding: 'UTF-8' })
    .ele('notaDebito', { id: 'comprobante', version: '1.0.0' });

  // infoTributaria
  const infoTrib = root.ele('infoTributaria');
  infoTrib.ele('ambiente').txt(String(config.ambiente));
  infoTrib.ele('tipoEmision').txt('1');
  infoTrib.ele('razonSocial').txt(t(config.razonSocial));
  if (config.nombreComercial) infoTrib.ele('nombreComercial').txt(t(config.nombreComercial));
  infoTrib.ele('ruc').txt(config.ruc);
  infoTrib.ele('claveAcceso').txt(claveAcceso);
  infoTrib.ele('codDoc').txt(TIPO_COMPROBANTE.NOTA_DEBITO);
  infoTrib.ele('estab').txt(String(config.establecimiento).padStart(3, '0'));
  infoTrib.ele('ptoEmi').txt(String(config.puntoEmision).padStart(3, '0'));
  infoTrib.ele('secuencial').txt(String(secuencial).padStart(9, '0'));
  infoTrib.ele('dirMatriz').txt(t(config.dirMatriz));
  if (config.contribuyenteRimpe) {
    infoTrib.ele('contribuyenteRimpe').txt(config.negocioPopular
      ? 'CONTRIBUYENTE NEGOCIO POPULAR - RÉGIMEN RIMPE'
      : 'CONTRIBUYENTE RÉGIMEN RIMPE');
  }

  // infoNotaDebito
  const infoND = root.ele('infoNotaDebito');
  infoND.ele('fechaEmision').txt(fechaStr);
  infoND.ele('dirEstablecimiento').txt(t(config.dirEstablecimiento || config.dirMatriz));
  if (config.contribuyenteEspecial) infoND.ele('contribuyenteEspecial').txt(t(config.contribuyenteEspecial));
  infoND.ele('obligadoContabilidad').txt(config.obligadoContabilidad ? 'SI' : 'NO');
  infoND.ele('tipoIdentificacionComprador').txt(tipoIdentificacionComprador);
  infoND.ele('razonSocialComprador').txt(t(razonSocialComprador));
  infoND.ele('identificacionComprador').txt(identificacionComprador);
  infoND.ele('codDocModificado').txt(codDocSustento || TIPO_COMPROBANTE.FACTURA);
  infoND.ele('numDocModificado').txt(numeroDocSustento);
  infoND.ele('fechaEmisionDocSustento').txt(fechaSustStr);
  infoND.ele('totalSinImpuestos').txt(totalSinImpuestos.toFixed(2));

  // impuestos
  const impuestos = infoND.ele('impuestos');
  const imp = impuestos.ele('impuesto');
  imp.ele('codigo').txt('2');
  imp.ele('codigoPorcentaje').txt(IVA_CODIGO[ivaRate] || '4');
  imp.ele('tarifa').txt(String(ivaRate));
  imp.ele('baseImponible').txt(totalSinImpuestos.toFixed(2));
  imp.ele('valor').txt(totalIva.toFixed(2));

  infoND.ele('valorTotal').txt(valorTotal.toFixed(2));
  infoND.ele('moneda').txt('DOLAR');

  // pagos — obligatorio en nota de débito (SRI XSD)
  const pagosND = infoND.ele('pagos');
  const pagoND  = pagosND.ele('pago');
  pagoND.ele('formaPago').txt(resolverFormaPago(data.formaPago || 'Efectivo'));
  pagoND.ele('total').txt(valorTotal.toFixed(2));
  pagoND.ele('plazo').txt('0');
  pagoND.ele('unidadTiempo').txt('dias');

  // motivos
  const motivosEle = root.ele('motivos');
  motivos.forEach((m) => {
    const mEle = motivosEle.ele('motivo');
    mEle.ele('razon').txt(t(m.razon));
    mEle.ele('valor').txt(parseFloat(m.valor).toFixed(2));
  });

  // infoAdicional — RUC proveedor (obligatorio, Res. NAC-DGERCGC26-00000027)
  // y leyenda de gran contribuyente (Anexo 24) si aplica.
  _agregarInfoAdicional(root, [], config);

  return {
    xml: root.end({ prettyPrint: true }),
    totales: { totalSinImpuestos, totalIva, valorTotal },
  };
}

// ─── 3. FIRMA DIGITAL XAdES-BES ──────────────────────────────────────────────

/**
 * Firma un XML con XAdES-BES usando un certificado P12.
 * Usa C14N inclusivo (xml-crypto) para canonicalizar antes de hashear/firmar,
 * igual que hace el verificador del SRI.
 * @param {string} xmlString - XML sin firma
 * @param {Buffer} p12Buffer - Buffer del archivo .p12
 * @param {string} claveP12  - Contraseña del .p12
 * @returns {string} XML firmado
 */
function firmarXML(xmlString, p12Buffer, claveP12) {
  const { C14nCanonicalization } = require('xml-crypto');
  const { DOMParser }            = require('@xmldom/xmldom');
  const nativeCrypto             = require('crypto');

  // ── 1. Parsear P12 y emparejar clave privada con certificado ──────────────
  const p12Der  = p12Buffer.toString('binary');
  const p12Asn1 = forge.asn1.fromDer(p12Der);
  const p12     = forge.pkcs12.pkcs12FromAsn1(p12Asn1, claveP12);

  const privateKeys = [];
  const certs       = [];
  for (const sc of p12.safeContents) {
    for (const sb of sc.safeBags) {
      if ((sb.type === forge.pki.oids.pkcs8ShroudedKeyBag || sb.type === forge.pki.oids.keyBag) && sb.key) {
        privateKeys.push(sb.key);
      } else if (sb.type === forge.pki.oids.certBag && sb.cert) {
        certs.push(sb.cert);
      }
    }
  }
  if (!privateKeys.length) throw new Error('No se encontró clave privada en el P12');
  if (!certs.length)       throw new Error('No se encontró certificado en el P12');

  // Emparejar clave con cert usando el módulo RSA (n).
  // Si hay múltiples coincidencias (BCE emite pares cifrado+firma), preferir el cert
  // con KeyUsage.digitalSignature=true (el cert de firma, no el de cifrado/autenticación).
  let privateKey  = null;
  let certificate = null;
  const matches = [];
  for (const key of privateKeys) {
    for (const cert of certs) {
      if (cert.publicKey && cert.publicKey.n && key.n && cert.publicKey.n.equals(key.n)) {
        matches.push({ key, cert });
      }
    }
  }
  if (matches.length > 0) {
    // Preferir cert con digitalSignature=true en KeyUsage
    const sigMatch = matches.find(m => {
      const ku = m.cert.getExtension('keyUsage');
      return ku && ku.digitalSignature === true;
    });
    const chosen  = sigMatch || matches[0];
    privateKey    = chosen.key;
    certificate   = chosen.cert;
  }
  // Fallback: usar el primer end-entity cert (no CA) y primera clave
  if (!privateKey) {
    privateKey  = privateKeys[0];
    certificate = certs.find(c => !c.getExtension('basicConstraints')?.cA) || certs[0];
  }

  // Validar vigencia antes de firmar
  const now = new Date();
  if (now < certificate.validity.notBefore || now > certificate.validity.notAfter) {
    const expired = now > certificate.validity.notAfter;
    throw new Error(
      `Certificado digital ${expired ? 'VENCIDO' : 'aún no válido'}: ` +
      `válido desde ${certificate.validity.notBefore.toISOString().slice(0, 10)} ` +
      `hasta ${certificate.validity.notAfter.toISOString().slice(0, 10)}`
    );
  }
  const certCN = certificate.subject.getField('CN');
  console.log(`[SRI] Firmando: CN="${certCN?.value || '?'}", serial=${certificate.serialNumber}, válido hasta ${certificate.validity.notAfter.toISOString().slice(0, 10)}`);

  // ── 2. Datos del certificado de firma ─────────────────────────────────────
  const certDer    = forge.asn1.toDer(forge.pki.certificateToAsn1(certificate)).getBytes();
  const certB64    = forge.util.encode64(certDer);
  const certDigest = nativeCrypto.createHash('sha1')
    .update(Buffer.from(certDer, 'binary')).digest('base64');

  // Serial en decimal (el P12 del BCE almacena el serial en hex)
  const serialDecimal = BigInt('0x' + certificate.serialNumber.replace(/\s/g, '')).toString(10);

  // Issuer en RFC 2253: orden inverso del cert, todos los atributos incluidos.
  // OIDs sin shortName conocido usan notación "OID.x.x.x".
  // Los valores se escapan según RFC 2253 (comas, barras, comillas, etc.).
  const escRfc2253 = (v) => String(v)
    .replace(/\\/g, '\\\\').replace(/,/g, '\\,').replace(/\+/g, '\\+')
    .replace(/"/g, '\\"').replace(/</g, '\\<').replace(/>/g, '\\>')
    .replace(/;/g, '\\;').replace(/^([ #])/, '\\$1').replace(/ $/, '\\ ');
  const issuerName = [...certificate.issuer.attributes]
    .reverse()
    .map(a => `${a.shortName || `OID.${a.type}`}=${escRfc2253(a.value)}`)
    .join(',');

  // ── 3. IDs y timestamp ────────────────────────────────────────────────────
  const ts          = Date.now();
  const signatureId = `Signature${ts}`;
  const sigPropsId  = `SignedProperties${ts}`;
  const refKI       = `Certificate${ts}`;
  const refDocId    = `Reference-ID-${ts}`;
  const signingTime = new Date().toISOString();

  const NS_DS   = 'http://www.w3.org/2000/09/xmldsig#';
  const NS_XADES = 'http://uri.etsi.org/01903/v1.3.2#';

  const sha1b64 = (data, enc) => nativeCrypto.createHash('sha1').update(data, enc || 'utf8').digest('base64');

  const c14n      = new C14nCanonicalization();
  const domParser = new DOMParser();

  // ── 4. Digest del elemento raíz (#comprobante) ───────────────────────────
  // Aplicamos la transform enveloped-signature (el XML original aún no tiene <ds:Signature>)
  // seguida de C14N — equivalente a canonicalizar antes de insertar la firma.
  const docParsed = domParser.parseFromString(xmlString);
  const canonDoc  = c14n.process(docParsed.documentElement, {});
  const digestDoc = sha1b64(canonDoc, 'utf8');

  // ── 5a. Digest del <ds:KeyInfo> (referencia #Certificate) ────────────────
  // <ds:Signature> solo declara xmlns:ds; xmlns:xades está en <xades:QualifyingProperties>.
  // Por tanto <ds:KeyInfo> no hereda xmlns:xades → canonical form sin xmlns:xades.
  const keyInfoInner = `<ds:X509Data><ds:X509Certificate>${certB64}</ds:X509Certificate></ds:X509Data>`;
  const tempKIDoc    = domParser.parseFromString(
    `<ds:Signature xmlns:ds="${NS_DS}">` +
    `<ds:KeyInfo Id="${refKI}">${keyInfoInner}</ds:KeyInfo></ds:Signature>`
  );
  const kiNode    = tempKIDoc.getElementsByTagNameNS(NS_DS, 'KeyInfo')[0];
  const canonKI   = c14n.process(kiNode, {});
  const digestKI  = sha1b64(canonKI, 'utf8');

  // ── 5b. SignedProperties ─────────────────────────────────────────────────
  // Incluye SignedDataObjectProperties → DataObjectFormat según ficha técnica SRI.
  const signedPropsInner = [
    `<xades:SignedSignatureProperties>`,
      `<xades:SigningTime>${signingTime}</xades:SigningTime>`,
      `<xades:SigningCertificate>`,
        `<xades:Cert>`,
          `<xades:CertDigest>`,
            `<ds:DigestMethod Algorithm="${NS_DS}sha1"/>`,
            `<ds:DigestValue>${certDigest}</ds:DigestValue>`,
          `</xades:CertDigest>`,
          `<xades:IssuerSerial>`,
            `<ds:X509IssuerName>${issuerName}</ds:X509IssuerName>`,
            `<ds:X509SerialNumber>${serialDecimal}</ds:X509SerialNumber>`,
          `</xades:IssuerSerial>`,
        `</xades:Cert>`,
      `</xades:SigningCertificate>`,
    `</xades:SignedSignatureProperties>`,
    `<xades:SignedDataObjectProperties>`,
      `<xades:DataObjectFormat ObjectReference="#${refDocId}">`,
        `<xades:Description>contenido comprobante</xades:Description>`,
        `<xades:MimeType>text/xml</xades:MimeType>`,
      `</xades:DataObjectFormat>`,
    `</xades:SignedDataObjectProperties>`,
  ].join('');

  // Canonicalizar <xades:SignedProperties> en el contexto que tendrá en el doc final:
  // hereda xmlns:ds del ancestro <ds:Signature xmlns:ds="...">.
  const tempPropsDoc = domParser.parseFromString(
    `<ds:Signature xmlns:ds="${NS_DS}" xmlns:xades="${NS_XADES}">` +
    `<ds:Object><xades:QualifyingProperties Target="#tmp">` +
    `<xades:SignedProperties Id="${sigPropsId}">${signedPropsInner}</xades:SignedProperties>` +
    `</xades:QualifyingProperties></ds:Object></ds:Signature>`
  );
  const spNode     = tempPropsDoc.getElementsByTagNameNS(NS_XADES, 'SignedProperties')[0];
  const canonProps = c14n.process(spNode, {
    ancestorNamespaces: [{ prefix: 'ds', namespaceURI: NS_DS }],
  });
  const digestProps = sha1b64(canonProps, 'utf8');

  const signedPropsXml = `<xades:SignedProperties Id="${sigPropsId}">${signedPropsInner}</xades:SignedProperties>`;

  // ── 6. SignedInfo con 3 referencias (orden ficha técnica SRI) ─────────────
  // 1. #SignedProperties, 2. #Certificate (KeyInfo), 3. #comprobante
  const signedInfoInner = [
    `<ds:CanonicalizationMethod Algorithm="http://www.w3.org/TR/2001/REC-xml-c14n-20010315"/>`,
    `<ds:SignatureMethod Algorithm="${NS_DS}rsa-sha1"/>`,
    `<ds:Reference Id="SignedPropertiesID${ts}" Type="http://uri.etsi.org/01903#SignedProperties" URI="#${sigPropsId}">`,
      `<ds:DigestMethod Algorithm="${NS_DS}sha1"/>`,
      `<ds:DigestValue>${digestProps}</ds:DigestValue>`,
    `</ds:Reference>`,
    `<ds:Reference URI="#${refKI}">`,
      `<ds:DigestMethod Algorithm="${NS_DS}sha1"/>`,
      `<ds:DigestValue>${digestKI}</ds:DigestValue>`,
    `</ds:Reference>`,
    `<ds:Reference Id="${refDocId}" URI="#comprobante">`,
      `<ds:Transforms>`,
        `<ds:Transform Algorithm="${NS_DS}enveloped-signature"/>`,
      `</ds:Transforms>`,
      `<ds:DigestMethod Algorithm="${NS_DS}sha1"/>`,
      `<ds:DigestValue>${digestDoc}</ds:DigestValue>`,
    `</ds:Reference>`,
  ].join('');

  // Canonicalizar <ds:SignedInfo>:
  // Si xmlns:xades está solo en <xades:QualifyingProperties> (no en <ds:Signature>),
  // entonces <ds:SignedInfo> NO hereda xmlns:xades → canonical form sin xmlns:xades.
  const tempSIDoc = domParser.parseFromString(
    `<ds:Signature xmlns:ds="${NS_DS}">` +
    `<ds:SignedInfo>${signedInfoInner}</ds:SignedInfo></ds:Signature>`
  );
  const siNode  = tempSIDoc.getElementsByTagNameNS(NS_DS, 'SignedInfo')[0];
  const canonSI = c14n.process(siNode, {});

  // Firmar el canonical SignedInfo con RSA-SHA1 usando Node.js crypto nativo
  const privKeyPem = forge.pki.privateKeyToPem(privateKey);
  const nativeSign = nativeCrypto.createSign('SHA1');
  nativeSign.update(canonSI, 'utf8');
  const sigB64 = nativeSign.sign(privKeyPem, 'base64');

  const signedInfoXml = `<ds:SignedInfo>${signedInfoInner}</ds:SignedInfo>`;

  // ── 7. Bloque <ds:Signature> completo ─────────────────────────────────────
  // xmlns:xades se declara solo en <xades:QualifyingProperties>, no en <ds:Signature>,
  // para que <ds:SignedInfo> no herede xmlns:xades y el canonical form sea más simple.
  const signatureBlock = [
    `<ds:Signature xmlns:ds="${NS_DS}" Id="${signatureId}">`,
      signedInfoXml,
      `<ds:SignatureValue Id="SignatureValue${ts}">${sigB64}</ds:SignatureValue>`,
      `<ds:KeyInfo Id="${refKI}">`,
        keyInfoInner,
      `</ds:KeyInfo>`,
      `<ds:Object Id="etsi-object">`,
        `<xades:QualifyingProperties xmlns:xades="${NS_XADES}" Target="#${signatureId}">`,
          signedPropsXml,
        `</xades:QualifyingProperties>`,
      `</ds:Object>`,
    `</ds:Signature>`,
  ].join('');

  // ── 8. Insertar firma antes del cierre del elemento raíz ──────────────────
  const xmlFirmado = xmlString
    .replace(/<\/factura>\s*$/, `${signatureBlock}</factura>`)
    .replace(/<\/notaCredito>\s*$/, `${signatureBlock}</notaCredito>`)
    .replace(/<\/notaDebito>\s*$/, `${signatureBlock}</notaDebito>`)
    .replace(/<\/comprobanteRetencion>\s*$/, `${signatureBlock}</comprobanteRetencion>`)
    .replace(/<\/liquidacionCompra>\s*$/, `${signatureBlock}</liquidacionCompra>`)
    .replace(/<\/guiaRemision>\s*$/, `${signatureBlock}</guiaRemision>`);

  return xmlFirmado;
}

// ─── 4. SOAP CON SRI ─────────────────────────────────────────────────────────

/**
 * Hace una petición SOAP al SRI.
 * @param {string} url      - URL del servicio SOAP
 * @param {string} soapBody - Cuerpo de la acción SOAP
 * @param {string} action   - SOAPAction header
 * @returns {Promise<string>} respuesta XML del SRI
 */
function soapRequest(url, soapBody, action, namespace) {
  const ns = namespace || 'http://ec.gob.sri.ws.recepcion';
  const envelope = `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ec="${ns}">
  <soapenv:Header/>
  <soapenv:Body>
    ${soapBody}
  </soapenv:Body>
</soapenv:Envelope>`;

  return enviarPeticionSoap(url, envelope, action);
}

// El SRI a veces responde con una redirección (3xx) desde su endpoint
// SOAP — observado en producción: 302 de cel.sri.gob.ec a una IP cruda
// (https://181.113.227.222) durante incidentes de su infraestructura.
// SEGUIR ese redirect nunca funcionó: una vez devolvía una página HTML,
// otra vez daba error de TLS porque el certificado de esa IP no la
// cubre. Los endpoints oficiales del SRI son estables y están fijados en
// config/sri.js — un 3xx visible desde el WS es siempre malfuncionamiento
// de su infra, nunca una migración real. Se trata como TRANSITORIO
// (err.code 'SRI_REDIRECT' → esErrorConectividad lo reconoce) para que el
// comprobante quede en cola de reintento, no marcado RECHAZADO/ERROR.
function enviarPeticionSoap(url, envelope, action) {
  return new Promise((resolve, reject) => {
    const parsedUrl = new URL(url);
    const options = {
      hostname: parsedUrl.hostname,
      path:     parsedUrl.pathname + (parsedUrl.search || ''),
      method:   'POST',
      headers: {
        'Content-Type':   'text/xml; charset=utf-8',
        'SOAPAction':     action || '',
        'Content-Length': Buffer.byteLength(envelope, 'utf8'),
      },
      timeout: 30000,
    };

    const req = https.request(options, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode)) {
        res.resume(); // descartar el body (página de error/redirect del SRI)
        const destino = res.headers.location ? ` -> ${res.headers.location}` : '';
        console.warn(`[SRI] Respondió con redirección HTTP ${res.statusCode}${destino} — problema temporal de su infraestructura, se reintentará`);
        const err = new Error(`El SRI respondió con una redirección (HTTP ${res.statusCode}${destino}) — problema temporal de su infraestructura`);
        err.code = 'SRI_REDIRECT';
        reject(err);
        return;
      }

      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        // Cualquier status que NO sea 2xx = el SRI no procesó la petición:
        // 500/502/503/504 = su servidor caído o saturado; 4xx = endpoint
        // mal. NADA de esto es un rechazo del contenido del comprobante
        // (los rechazos reales vienen como HTTP 200 + SOAP con
        // <estado>DEVUELTA</estado> y códigos de <mensaje>). Se trata como
        // transitorio → el comprobante queda en cola y se reintenta.
        if (res.statusCode < 200 || res.statusCode >= 300) {
          const err = new Error(`El SRI respondió HTTP ${res.statusCode} — problema temporal de su servicio`);
          err.code = 'SRI_HTTP_NO_OK';
          reject(err);
          return;
        }
        // 200 pero el body es una página HTML en vez de un sobre SOAP —
        // mismo síntoma de infra del SRI caída. También transitorio.
        if (/<!DOCTYPE\s+HTML|<html[\s>]/i.test(data)) {
          const err = new Error('El SRI devolvió una página HTML en vez de una respuesta SOAP (probable mantenimiento o redirección de su infraestructura)');
          err.code = 'SRI_RESPUESTA_NO_SOAP';
          reject(err);
          return;
        }
        resolve(data);
      });
    });

    req.on('error', (err) => {
      // Preservar el código original (ECONNRESET, ETIMEDOUT, etc.) para que
      // esErrorConectividad pueda clasificarlo correctamente como reintentable.
      const wrapped = new Error(`Error de red al contactar el SRI: ${err.message}`);
      wrapped.code = err.code;
      reject(wrapped);
    });
    req.on('timeout', () => {
      req.destroy();
      const tout = new Error('El servicio SRI no respondió a tiempo (timeout 30s)');
      tout.code = 'ETIMEDOUT';
      reject(tout);
    });
    req.write(envelope);
    req.end();
  });
}

/**
 * Envía un comprobante firmado al SRI (RecepcionComprobantesOffline)
 * @param {string} xmlFirmado - XML firmado en base64 (SRI lo espera en base64)
 * @param {number} ambiente   - 1=pruebas, 2=produccion
 * @returns {Promise<{estado: string, comprobantes: Array}>}
 */
async function enviarComprobanteSRI(xmlFirmado, ambiente) {
  const url      = SRI_URLS[ambiente].recepcion;
  const xmlB64   = Buffer.from(xmlFirmado, 'utf8').toString('base64');
  const soapBody = `<ec:validarComprobante>
    <xml>${xmlB64}</xml>
  </ec:validarComprobante>`;

  const respXml = await soapRequest(url, soapBody, '');

  // Parsear respuesta básica (buscamos estado y mensajes)
  const estadoMatch = respXml.match(/<estado>([^<]+)<\/estado>/i);
  const estado      = estadoMatch ? estadoMatch[1] : 'DESCONOCIDO';

  // El SRI devuelve errores estructurados: <identificador>, <mensaje> (texto), <tipo>, <informacionAdicional>
  const mensajes = [];
  const ids   = [...respXml.matchAll(/<identificador>([^<]+)<\/identificador>/gi)].map(m => m[1].trim());
  const txts  = [...respXml.matchAll(/<mensaje>([^<]+)<\/mensaje>/gi)].map(m => m[1].trim());
  const tipos = [...respXml.matchAll(/<tipo>([^<]+)<\/tipo>/gi)].map(m => m[1].trim());
  const infos = [...respXml.matchAll(/<informacionAdicional>([^<]*)<\/informacionAdicional>/gi)].map(m => m[1].trim());

  if (ids.length > 0) {
    ids.forEach((id, i) => mensajes.push({
      identificador:        id,
      mensaje:              txts[i]  || '',
      tipo:                 tipos[i] || null,
      informacionAdicional: infos[i] || null,
    }));
  } else {
    txts.forEach((t, i) => mensajes.push({
      identificador:        null,
      mensaje:              t,
      tipo:                 tipos[i] || null,
      informacionAdicional: null,
    }));
  }

  if (mensajes.length) {
    console.log(`[SRI] Recepción ${estado}:`, JSON.stringify(mensajes));
  }

  return { estado, mensajes, rawXml: respXml };
}

/**
 * Consulta la autorización de un comprobante (AutorizacionComprobantesOffline)
 * @param {string} claveAcceso - Clave de acceso de 49 dígitos
 * @param {number} ambiente    - 1=pruebas, 2=produccion
 * @returns {Promise<{autorizado: boolean, numeroAutorizacion: string, xml: string, mensajes: Array}>}
 */
async function autorizarComprobanteSRI(claveAcceso, ambiente) {
  const url      = SRI_URLS[ambiente].autorizacion;
  const soapBody = `<ec:autorizacionComprobante>
    <claveAccesoComprobante>${claveAcceso}</claveAccesoComprobante>
  </ec:autorizacionComprobante>`;

  const respXml = await soapRequest(url, soapBody, '', 'http://ec.gob.sri.ws.autorizacion');

  const estadoMatch    = respXml.match(/<estado>([^<]+)<\/estado>/i);
  const numAutMatch    = respXml.match(/<numeroAutorizacion>([^<]+)<\/numeroAutorizacion>/i);
  const fechaAutMatch  = respXml.match(/<fechaAutorizacion>([^<]+)<\/fechaAutorizacion>/i);

  const estado           = estadoMatch   ? estadoMatch[1]   : 'NO_AUTORIZADO';
  const numeroAutorizacion = numAutMatch ? numAutMatch[1]   : null;
  const fechaAutorizacion  = fechaAutMatch ? new Date(fechaAutMatch[1]) : null;

  const mensajes = [];
  const authIds   = [...respXml.matchAll(/<identificador>([^<]+)<\/identificador>/gi)].map(m => m[1].trim());
  const authTxts  = [...respXml.matchAll(/<mensaje>([^<]+)<\/mensaje>/gi)].map(m => m[1].trim());
  const authTipos = [...respXml.matchAll(/<tipo>([^<]+)<\/tipo>/gi)].map(m => m[1].trim());
  const authInfos = [...respXml.matchAll(/<informacionAdicional>([^<]*)<\/informacionAdicional>/gi)].map(m => m[1].trim());

  if (authIds.length > 0) {
    authIds.forEach((id, i) => mensajes.push({
      identificador:        id,
      mensaje:              authTxts[i]  || '',
      tipo:                 authTipos[i] || null,
      informacionAdicional: authInfos[i] || null,
    }));
  } else {
    authTxts.forEach((t, i) => mensajes.push({
      identificador:        null,
      mensaje:              t,
      tipo:                 authTipos[i] || null,
      informacionAdicional: null,
    }));
  }

  // El XML autorizado viene embebido en la respuesta dentro de CDATA
  // Toleramos: espacios alrededor de CDATA, prefijos de namespace (ns2:comprobante), etc.
  const xmlAutMatchCdata = respXml.match(
    /<(?:[\w]*:)?comprobante[^>]*>\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*<\/(?:[\w]*:)?comprobante>/i
  );
  let xmlAutorizado = xmlAutMatchCdata ? xmlAutMatchCdata[1].trim() : null;

  // Fallback: el SRI a veces entrega el XML con entidades HTML en vez de CDATA
  if (!xmlAutorizado) {
    const xmlEncMatch = respXml.match(
      /<(?:[\w]*:)?comprobante[^>]*>((?:&lt;|<\?xml)[\s\S]*?)<\/(?:[\w]*:)?comprobante>/i
    );
    if (xmlEncMatch) {
      const decoded = xmlEncMatch[1]
        .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&').replace(/&quot;/g, '"').trim();
      if (decoded.startsWith('<')) xmlAutorizado = decoded;
    }
  }

  return {
    autorizado:       estado === 'AUTORIZADO',
    estado,
    numeroAutorizacion,
    fechaAutorizacion,
    xmlAutorizado,
    mensajes,
    rawXml: respXml,
  };
}

// Enlace público de backup (routes/comprobantesPublicos.js) para imprimir en
// el RIDE y en el recibo POS — el cliente lo usa para volver a descargar su
// factura sin el portal del SRI. `tenantSlug` viene de `req.tenant?.slug`
// (resolverTenant ya lo resolvió en el request actual) — null en despliegues
// monoinstancia (Railway dedicado por cliente), donde no hace falta.
function construirEnlacePublicoFactura({ tenantSlug, numeroFactura }) {
  const base = (process.env.FRONTEND_URL || '').replace(/\/$/, '');
  if (!base || !numeroFactura) return null;
  const ruta = tenantSlug ? `/comprobante/${tenantSlug}` : '/comprobante';
  return `${base}${ruta}?factura=${encodeURIComponent(numeroFactura)}`;
}

// ─── 5. RIDE (PDF de la factura) ─────────────────────────────────────────────

/**
 * Genera el RIDE A4 (Representación Impresa del Documento Electrónico).
 * Layout idéntico al estándar SRI Ecuador (referencia CorpSimtelec/JBG):
 *   - Cabecera: panel izquierdo (logo + emisor) | panel derecho con QR + clave dentro del recuadro
 *   - Sección comprador (3 filas: razón social / identificación+fecha / dirección)
 *   - Tabla de detalles (10 columnas SRI)
 *   - Footer: información adicional + forma de pago (izq) | caja totales SRI completa (der)
 */
async function generarRIDEFactura(factura, configSri, outputPath, opciones = {}) {
  // Sucursales (2026-12-22): «Dir. Sucursal» del establecimiento que emitió
  // el documento, no la única de configuracion_sri.
  if (configSri && factura?.establecimiento) {
    configSri = await require('./establecimientoEmision').configEmision(configSri, {
      empresaId: factura.empresaId, establecimiento: factura.establecimiento, puntoEmision: factura.puntoEmision,
    });
  }
  // Generar código de barras Code128 con la clave de acceso (estándar SRI Ecuador)
  const claveAcceso = factura.claveAcceso || '0'.repeat(49);
  let barcodeBuffer = null;
  try {
    barcodeBuffer = await bwipjs.toBuffer({
      bcid:            'code128',
      text:            claveAcceso,
      scale:           2,
      height:          10,        // mm de altura
      includetext:     false,
      backgroundcolor: 'FFFFFF',
    });
  } catch(e) { /* Si falla, se omite el barcode */ }

  return new Promise((resolve, reject) => {
    const doc    = new PDFDocument({ size: 'A4', margins: { top: 20, bottom: 20, left: 28, right: 28 }, autoFirstPage: true });
    registrarFuentesPdf(doc);
    const stream = fs.createWriteStream(outputPath);
    doc.pipe(stream);

    const ML    = 28;
    const PW    = doc.page.width;   // 595.28
    const PH    = doc.page.height;  // 841.89
    const W     = PW - ML * 2;     // ~539

    const AZUL   = '#1B3A6B';
    const GRIS   = '#555555';
    const NEGRO  = '#000000';
    const BLANCO = '#FFFFFF';
    const BG_ALT = '#F5F8FC';

    const config   = configSri || {};
    const detalles = typeof factura.detalles === 'string' ? JSON.parse(factura.detalles) : (factura.detalles || []);
    const pagos    = typeof factura.pagos    === 'string' ? JSON.parse(factura.pagos)    : (factura.pagos    || []);

    const { logoData, tienelogo } = _resolverLogo(config.logoUrl);

    // ── HEADER ────────────────────────────────────────────────────────────────
    // Panel izquierdo (~44%): logo grande + datos emisor
    // Panel derecho (~56%): sin recuadro exterior, texto + sección clave con barcode
    let y = 20;

    const LP    = Math.floor(W * 0.44);  // ~237
    const GAP   = 8;
    const RP_X  = ML + LP + GAP;
    const RP_W  = W - LP - GAP;         // ~294

    // ── Panel izquierdo ──
    let yL = y;

    if (tienelogo) {
      try {
        doc.image(logoData, ML, yL, { fit: [LP - 4, 85] });
        yL += 90;
      } catch(e) { /* logo corrupto → omitir */ }
    }

    doc.fontSize(8.5).font('Helvetica-Bold').fillColor(NEGRO)
       .text((config.razonSocial || '').toUpperCase(), ML, yL, { width: LP - 4, lineBreak: false });
    yL += 13;

    if (config.nombreComercial) {
      doc.fontSize(7.5).font('Helvetica').fillColor(GRIS)
         .text(config.nombreComercial, ML, yL, { width: LP - 4, lineBreak: false });
      yL += 11;
    }

    doc.fontSize(6.5).font('Helvetica').fillColor(GRIS)
       .text(`Dir. Matriz: ${config.dirMatriz || ''}`, ML, yL, { width: LP - 4 });
    yL = doc.y + 2;

    if (config.dirEstablecimiento) {
      doc.fontSize(6.5).font('Helvetica').fillColor(GRIS)
         .text(`Dir. Sucursal: ${config.dirEstablecimiento}`, ML, yL, { width: LP - 4 });
      yL = doc.y + 2;
    }

    if (config.contribuyenteEspecial) {
      doc.fontSize(6.5).font('Helvetica').fillColor(GRIS)
         .text(`Contrib. Especial Nro: ${config.contribuyenteEspecial}`, ML, yL, { width: LP - 4, lineBreak: false });
      yL += 10;
    }

    doc.fontSize(6.5).font('Helvetica').fillColor(GRIS)
       .text(`Obligado a llevar contabilidad: ${config.obligadoContabilidad ? 'SI' : 'NO'}`, ML, yL, { width: LP - 4, lineBreak: false });
    yL += 10;

    {
      // Leyenda de régimen. En el XML solo existe el campo contribuyenteRimpe
      // (dos textos RIMPE); el régimen general no tiene campo, pero se imprime
      // en el RIDE para que se vea el cambio de categoría del emisor.
      const rimpeLabel = !config.contribuyenteRimpe
        ? 'CONTRIBUYENTE RÉGIMEN GENERAL'
        : config.negocioPopular
          ? 'CONTRIBUYENTE NEGOCIO POPULAR - RÉGIMEN RIMPE'
          : 'CONTRIBUYENTE RÉGIMEN RIMPE';
      doc.fontSize(6.5).font('Helvetica-Bold').fillColor(AZUL)
         .text(rimpeLabel, ML, yL, { width: LP - 4, lineBreak: false });
      yL += 10;
    }

    // ── Panel derecho (sin recuadro exterior) ──
    let yR = y;

    // RUC — grande y centrado para que resalte frente al resto de datos
    doc.fontSize(11).font('Helvetica-Bold').fillColor(NEGRO)
       .text(`R.U.C.: ${config.ruc || ''}`, RP_X, yR, { width: RP_W, align: 'center', lineBreak: false });
    yR += 17;

    // FACTURA (título grande centrado)
    doc.fontSize(14).font('Helvetica-Bold').fillColor(NEGRO)
       .text('FACTURA', RP_X, yR, { width: RP_W, align: 'center', lineBreak: false });
    yR += 20;

    // Número de factura
    doc.fontSize(9).font('Helvetica-Bold').fillColor(NEGRO)
       .text(`No. ${factura.numeroFactura || ''}`, RP_X, yR, { width: RP_W, align: 'center', lineBreak: false });
    yR += 14;

    // Separador
    doc.moveTo(RP_X, yR).lineTo(RP_X + RP_W, yR).lineWidth(0.4).stroke('#CCCCCC');
    yR += 5;

    // Número de autorización
    doc.fontSize(6).font('Helvetica-Bold').fillColor(GRIS)
       .text('NÚMERO DE AUTORIZACIÓN:', RP_X, yR, { lineBreak: false });
    yR += 9;
    doc.fontSize(6).font('Helvetica').fillColor(NEGRO)
       .text(factura.numeroAutorizacion || 'PENDIENTE DE AUTORIZACIÓN', RP_X, yR, { width: RP_W, lineBreak: false });
    yR += 10;

    // Fecha de autorización
    const fAut = factura.fechaAutorizacion
      ? new Date(factura.fechaAutorizacion).toLocaleString('es-EC', { timeZone: 'America/Guayaquil' })
      : '---';
    doc.fontSize(6).font('Helvetica-Bold').fillColor(GRIS)
       .text('FECHA Y HORA DE AUTORIZACIÓN:', RP_X, yR, { lineBreak: false });
    yR += 9;
    doc.fontSize(6).font('Helvetica').fillColor(NEGRO)
       .text(fAut, RP_X, yR, { width: RP_W, lineBreak: false });
    yR += 10;

    // Ambiente | Emisión
    doc.fontSize(6).font('Helvetica-Bold').fillColor(GRIS)
       .text('AMBIENTE:', RP_X, yR, { lineBreak: false });
    doc.fontSize(6).font('Helvetica').fillColor(NEGRO)
       .text(`  ${config.ambiente === 2 ? 'PRODUCCIÓN' : 'PRUEBAS'}`, RP_X + 38, yR, { lineBreak: false });
    doc.fontSize(6).font('Helvetica-Bold').fillColor(GRIS)
       .text('  EMISIÓN:', RP_X + 130, yR, { lineBreak: false });
    doc.fontSize(6).font('Helvetica').fillColor(NEGRO)
       .text('  NORMAL', RP_X + 170, yR, { lineBreak: false });
    yR += 12;

    // Sección CLAVE DE ACCESO (recuadro con barcode Code128 a ancho completo)
    const BC_PAD     = 4;
    const BC_LABEL_H = 11;
    const BC_H       = 32;   // altura del barcode en pt
    const BC_NUM_H   = 11;   // número de 49 dígitos
    const BC_BOX_H   = BC_PAD + BC_LABEL_H + BC_PAD + BC_H + BC_NUM_H + BC_PAD;

    doc.rect(RP_X, yR, RP_W, BC_BOX_H).lineWidth(0.7).stroke('#888888');

    doc.fontSize(6).font('Helvetica-Bold').fillColor(GRIS)
       .text('CLAVE DE ACCESO / N° DE AUTORIZACIÓN', RP_X, yR + BC_PAD, { width: RP_W, align: 'center', lineBreak: false });

    const bcY = yR + BC_PAD + BC_LABEL_H + BC_PAD;

    if (barcodeBuffer) {
      doc.image(barcodeBuffer, RP_X + 2, bcY, { width: RP_W - 4, height: BC_H });
    }

    doc.fontSize(5.5).font('Helvetica').fillColor(GRIS)
       .text(claveAcceso, RP_X + 2, bcY + BC_H + 2, { width: RP_W - 4, align: 'center', lineBreak: false });

    yR += BC_BOX_H + 4;

    // y final de la cabecera
    y = Math.max(yL, yR) + 6;

    // ── DATOS DEL COMPRADOR ──────────────────────────────────────────────────
    // 2 filas: (1) Razón Social full-width, (2) Identificación | Fecha
    const COMP_H  = 40;
    doc.rect(ML, y, W, COMP_H).lineWidth(0.5).stroke('#AAAAAA');

    doc.moveTo(ML, y + 20).lineTo(ML + W, y + 20).lineWidth(0.3).stroke('#CCCCCC');

    const COL_ID_W = W * 0.55;
    doc.moveTo(ML + COL_ID_W, y + 20).lineTo(ML + COL_ID_W, y + COMP_H).lineWidth(0.3).stroke('#CCCCCC');

    // Fila 1: Razón Social
    doc.fontSize(6).font('Helvetica-Bold').fillColor(GRIS)
       .text('RAZÓN SOCIAL / NOMBRES Y APELLIDOS:', ML + 3, y + 3, { lineBreak: false });
    doc.fontSize(8).font('Helvetica').fillColor(NEGRO)
       .text(factura.razonSocialComprador || '', ML + 3, y + 12, { width: W - 6, lineBreak: false });

    // Fila 2: Identificación | Fecha
    const fEm = factura.fechaEmision
      ? new Date(factura.fechaEmision).toLocaleDateString('es-EC')
      : '';

    doc.fontSize(6).font('Helvetica-Bold').fillColor(GRIS)
       .text('RUC / IDENTIFICACIÓN:', ML + 3, y + 23, { lineBreak: false });
    doc.fontSize(7.5).font('Helvetica').fillColor(NEGRO)
       .text(factura.identificacionComprador || '', ML + 3, y + 32, { width: COL_ID_W - 6, lineBreak: false });

    doc.fontSize(6).font('Helvetica-Bold').fillColor(GRIS)
       .text('FECHA DE EMISIÓN:', ML + COL_ID_W + 3, y + 23, { lineBreak: false });
    doc.fontSize(7.5).font('Helvetica').fillColor(NEGRO)
       .text(fEm, ML + COL_ID_W + 3, y + 32, { width: W * 0.45 - 6, lineBreak: false });

    y += COMP_H + 4;

    // ── TABLA DE DETALLES (7 columnas SRI estándar) ─────────────────────────
    // Cod.Principal | Cantidad | Descripción | P.Unitario | Descuento | % IVA | Precio Total
    const COLS = [
      { h: 'Cod.\nPrincipal',  w: 48,  al: 'left'  },
      { h: 'Cantidad',          w: 38,  al: 'right' },
      { h: 'Descripción',       w: 0,   al: 'left'  },  // flex
      { h: 'Precio\nUnitario',  w: 52,  al: 'right' },
      { h: 'Descuento',         w: 42,  al: 'right' },
      { h: '% IVA',             w: 28,  al: 'right' },
      { h: 'Precio\nTotal',     w: 54,  al: 'right' },
    ];
    const fixedW = COLS.filter(c => c.w > 0).reduce((s, c) => s + c.w, 0);
    COLS.find(c => c.w === 0).w = W - fixedW;  // Descripción: ~277

    const TH_H = 22;
    doc.rect(ML, y, W, TH_H).fill(AZUL);
    let cx = ML;
    COLS.forEach(col => {
      doc.fontSize(5.5).font('Helvetica-Bold').fillColor(BLANCO)
         .text(col.h, cx + 2, y + 3, { width: col.w - 4, align: col.al });
      cx += col.w;
    });
    y += TH_H;

    detalles.forEach((det, idx) => {
      const cant     = parseFloat(det.cantidad)       || 0;
      const prec     = parseFloat(det.precioUnitario)  || 0;
      const desc     = Math.max(0, parseFloat(det.descuento) || 0);
      const ivaPct   = parseInt(det.ivaPorcentaje)    || 0;
      const tot      = (cant * prec - desc);
      // IMEI/serie, garantía y condición del equipo (<detallesAdicionales>)
      // debajo de la descripción, igual que en el XML.
      const adicionales = _detallesAdicionalesValidos(det.detallesAdicionales);
      const descTexto = [det.descripcion || '', ...adicionales.map((a) => `${({ Garantia: 'Garantía', Condicion: 'Condición' })[a.nombre] || a.nombre}: ${a.valor}`)].join('\n');

      // Alto dinámico: la Descripción puede tener bastante texto (concepto largo,
      // ej. contratos/planillas) y no debe solaparse con la fila siguiente.
      doc.fontSize(6.5).font('Helvetica');
      const descH = doc.heightOfString(descTexto, { width: COLS[2].w - 4 });
      const ROW_H = Math.max(13, descH + 6);

      if (y + ROW_H > PH - 30) { doc.addPage(); y = 30; }

      doc.rect(ML, y, W, ROW_H).fill(idx % 2 === 0 ? BLANCO : BG_ALT);
      doc.rect(ML, y, W, ROW_H).lineWidth(0.2).stroke('#DDDDDD');

      const vals = [
        { v: det.codigoPrincipal || '', al: 'left',  wrap: false },
        { v: cant.toFixed(2),           al: 'right', wrap: false },
        { v: descTexto,                 al: 'left',  wrap: true  },
        { v: fmtPrecioUnitario(prec),   al: 'right', wrap: false },
        { v: desc.toFixed(2),           al: 'right', wrap: false },
        { v: `${ivaPct}%`,              al: 'right', wrap: false },
        { v: tot.toFixed(2),            al: 'right', wrap: false },
      ];
      cx = ML;
      vals.forEach((v, vi) => {
        doc.fontSize(6.5).font('Helvetica').fillColor(NEGRO)
           .text(v.v, cx + 2, y + 3, { width: COLS[vi].w - 4, align: v.al, lineBreak: v.wrap });
        cx += COLS[vi].w;
      });
      y += ROW_H;
    });

    // ── FOOTER ──────────────────────────────────────────────────────────────
    y += 6;

    const FP_W  = Math.floor(W * 0.52);
    const TOT_X = ML + FP_W + 4;
    const TOT_W = W - FP_W - 4;

    // ── Información Adicional ─────────────────────────────────────────────────
    // Datos del comprador (correo, teléfono, dirección) + vendedor + observaciones
    // opciones.camposAdicionales: RIDE de un XML ajeno (herramientas de la web):
    // se muestran tal cual los <campoAdicional> del comprobante, sin los de AELA.
    const camposXml = Array.isArray(opciones.camposAdicionales) ? opciones.camposAdicionales : null;
    const camposIA = camposXml
      ? camposXml.map((c) => ({ n: c.nombre, v: c.valor }))
      : _campoGranContribuyente(configSri).map((c) => ({ n: c.nombre, v: c.valor }));
    if (!camposXml) {
    if (factura.emailComprador)     camposIA.push({ n: 'Correo',      v: factura.emailComprador });
    if (factura.telefonoComprador)  camposIA.push({ n: 'Teléfono',    v: factura.telefonoComprador });
    if (factura.direccionComprador) camposIA.push({ n: 'Dirección',   v: factura.direccionComprador });
    if (factura.vendedor)           camposIA.push({ n: 'Vendedor',    v: factura.vendedor });
    if (factura.observaciones)      camposIA.push({ n: 'Observación', v: factura.observaciones });
    if (factura.placaVehiculo)      camposIA.push({ n: 'Placa Vehículo', v: factura.placaVehiculo });
    // Campos extra guardados con la factura (p. ej. "Garantia" de equipos).
    const extrasIA = Array.isArray(factura.infoAdicional) ? factura.infoAdicional : [];
    _camposAdicionalesExtra(extrasIA).forEach((c) => camposIA.push({ n: c.nombre === 'Garantia' ? 'Garantía' : c.nombre, v: c.valor }));
    camposIA.push({ n: 'RUC Proveedor', v: RUC_PROVEEDOR_SISTEMA });
    }

    const IA_H    = 12;
    const LABEL_W = FP_W * 0.30;
    const VAL_W   = FP_W - LABEL_W;
    const PG_H    = 13;
    const PG_WS   = [FP_W * 0.65, FP_W * 0.35];

    // Alto dinámico por fila: la Observación (u otro campo) puede traer bastante
    // texto y no debe solaparse con la fila/sección siguiente.
    doc.fontSize(6.5).font('Helvetica');
    const iaRows = camposIA.map((campo) => ({
      ...campo,
      h: Math.max(IA_H, doc.heightOfString(campo.v || '', { width: VAL_W - 6 }) + 4),
    }));
    const iaTotalH = camposIA.length > 0 ? (11 + IA_H + iaRows.reduce((s, r) => s + r.h, 0) + 4) : 0;

    const TR_H      = 13;
    const basesGravadas = [5, 8, 12, 15].filter((t) => Number(factura[`subtotal${t}`] || 0) > 0);
    const TOT_ROWS_N = 9 + Math.max(1, basesGravadas.length); // una fila por base y una de IVA total
    const TOT_BOX_H  = TOT_ROWS_N * TR_H + 4;

    // Alto dinámico por fila (igual patrón que iaRows): la descripción de
    // "Otros con utilización del sistema financiero" no cabe en una sola
    // línea en la columna angosta y antes desbordaba la caja de la fila.
    doc.fontSize(6.5).font('Helvetica');
    const pagoRows = pagos.map((p) => {
      let fpLabel = FORMA_PAGO_DESC[p.formaPago] || p.formaPago || 'Efectivo';
      if (p.uid === 'CRE') fpLabel = `${fpLabel} — CRÉDITO A ${p.plazo || 0} ${String(p.unidadTiempo || 'dias').toUpperCase()}`;
      return {
        fpLabel,
        total: p.total,
        h: Math.max(PG_H, doc.heightOfString(fpLabel, { width: PG_WS[0] - 6 }) + 4),
      };
    });

    const footerLeftH  = iaTotalH + 11 + PG_H + pagoRows.reduce((s, r) => s + r.h, 0);
    const footerNeedH  = Math.max(footerLeftH, TOT_BOX_H);

    // Si el footer (Información Adicional + Forma de pago + Totales) no cabe
    // en lo que queda de la página, se pasa a una nueva en vez de solaparse
    // con el pie de página — así la factura "crece" en A4 en vez de recortar texto.
    if (y + footerNeedH > PH - 30) { doc.addPage(); y = 30; }

    let yLeft = y;

    if (camposIA.length > 0) {
      doc.fontSize(7).font('Helvetica-Bold').fillColor(AZUL)
         .text('INFORMACIÓN ADICIONAL', ML, yLeft, { lineBreak: false });
      yLeft += 11;

      doc.rect(ML, yLeft, FP_W, IA_H).fill(AZUL);
      doc.fontSize(6).font('Helvetica-Bold').fillColor(BLANCO)
         .text('Campo', ML + 3, yLeft + 3, { width: LABEL_W - 6, lineBreak: false });
      doc.fontSize(6).font('Helvetica-Bold').fillColor(BLANCO)
         .text('Valor', ML + LABEL_W + 3, yLeft + 3, { width: VAL_W - 6, lineBreak: false });
      yLeft += IA_H;

      iaRows.forEach((campo, idx) => {
        doc.rect(ML, yLeft, FP_W, campo.h).fill(idx % 2 === 0 ? BLANCO : BG_ALT);
        doc.rect(ML, yLeft, FP_W, campo.h).lineWidth(0.2).stroke('#DDDDDD');
        doc.moveTo(ML + LABEL_W, yLeft).lineTo(ML + LABEL_W, yLeft + campo.h).lineWidth(0.2).stroke('#DDDDDD');
        doc.fontSize(6.5).font('Helvetica-Bold').fillColor(GRIS)
           .text(campo.n, ML + 3, yLeft + 2, { width: LABEL_W - 6, lineBreak: false });
        doc.fontSize(6.5).font('Helvetica').fillColor(NEGRO)
           .text(campo.v, ML + LABEL_W + 3, yLeft + 2, { width: VAL_W - 6 });
        yLeft += campo.h;
      });
      yLeft += 4;
    }

    // Forma de pago
    doc.fontSize(7).font('Helvetica-Bold').fillColor(AZUL)
       .text('Forma de pago', ML, yLeft, { lineBreak: false });
    yLeft += 11;

    doc.rect(ML, yLeft, FP_W, PG_H).fill(AZUL);
    let px = ML;
    ['Forma de pago', 'Valor'].forEach((lbl, i) => {
      doc.fontSize(6.5).font('Helvetica-Bold').fillColor(BLANCO)
         .text(lbl, px + 3, yLeft + 3, { width: PG_WS[i] - 6, align: i === 0 ? 'left' : 'right', lineBreak: false });
      px += PG_WS[i];
    });
    yLeft += PG_H;

    pagoRows.forEach((row, idx) => {
      doc.rect(ML, yLeft, FP_W, row.h).fill(idx % 2 === 0 ? BLANCO : BG_ALT);
      doc.rect(ML, yLeft, FP_W, row.h).lineWidth(0.2).stroke('#DDDDDD');
      doc.fontSize(6.5).font('Helvetica').fillColor(NEGRO)
         .text(row.fpLabel, ML + 3, yLeft + 3, { width: PG_WS[0] - 6, align: 'left' });
      doc.fontSize(6.5).font('Helvetica').fillColor(NEGRO)
         .text(`$${parseFloat(row.total).toFixed(2)}`, ML + PG_WS[0] + 3, yLeft + 3, { width: PG_WS[1] - 6, align: 'right', lineBreak: false });
      yLeft += row.h;
    });

    // ── Caja de totales SRI ───────────────────────────────────────────────────
    const st15    = parseFloat(factura.subtotal15 || 0);
    const st0     = parseFloat(factura.subtotal0  || 0);
    const stNoIva = parseFloat(factura.subtotalNoObjetoIva || 0);
    const totDesc = parseFloat(factura.totalDescuento || 0);
    const iva15   = parseFloat(factura.totalIva || 0);
    const propina = parseFloat(factura.propina  || 0);
    const total   = parseFloat(factura.importeTotal || 0);

    const TOT_ROWS = [
      ...(basesGravadas.length ? basesGravadas : [15]).map((t) => ({ l: `SUBTOTAL IVA ${t}%`, v: Number(factura[`subtotal${t}`] || 0) })),
      { l: 'SUBTOTAL 0%', v: st0 },
      { l: 'SUBTOTAL NO OBJETO DE IVA', v: stNoIva },
      { l: 'SUBTOTAL EXENTO DE IVA', v: 0 },
      { l: 'SUBTOTAL SIN IMPUESTOS', v: st0 + stNoIva + basesGravadas.reduce((a, t) => a + Number(factura[`subtotal${t}`] || 0), 0) },
      { l: 'TOTAL DESCUENTO', v: totDesc },
      { l: 'ICE', v: 0 },
      { l: basesGravadas.length === 1 ? `IVA ${basesGravadas[0]}%` : 'IVA TOTAL', v: iva15 },
      { l: 'PROPINA', v: propina },
      { l: 'VALOR TOTAL', v: total, bold: true },
    ];

    doc.rect(TOT_X, y, TOT_W, TOT_BOX_H).lineWidth(0.5).stroke('#AAAAAA');

    let yT = y + 2;
    TOT_ROWS.forEach((row, ri) => {
      if (ri > 0) {
        doc.moveTo(TOT_X, yT).lineTo(TOT_X + TOT_W, yT).lineWidth(0.2).stroke('#DDDDDD');
      }
      const fn = row.bold ? 'Helvetica-Bold' : 'Helvetica';
      const fc = row.bold ? AZUL : NEGRO;
      const bg = row.bold ? '#EEF3FB' : (ri % 2 === 0 ? BLANCO : BG_ALT);
      doc.rect(TOT_X, yT, TOT_W, TR_H).fill(bg);
      doc.fontSize(6.5).font(fn).fillColor(fc)
         .text(row.l, TOT_X + 3, yT + 3, { width: TOT_W * 0.65 - 3, align: 'left', lineBreak: false });
      doc.fontSize(6.5).font(fn).fillColor(fc)
         .text(`$${row.v.toFixed(2)}`, TOT_X + TOT_W * 0.65, yT + 3, { width: TOT_W * 0.35 - 3, align: 'right', lineBreak: false });
      yT += TR_H;
    });

    // ── PIE DE PÁGINA ──────────────────────────────────────────────────────
    const bottomY = Math.max(yLeft, yT) + 10;
    doc.fontSize(6).font('Helvetica').fillColor('#888888')
       .text(
         'Este documento es una Representación Impresa de un Comprobante Electrónico — SRI Ecuador',
         ML, bottomY, { width: W, align: 'center' }
       );
    // Backup de la factura fuera del portal del SRI (pedido real del
    // cliente): si el caller conoce el enlace público (ver
    // routes/comprobantesPublicos.js), se imprime debajo del aviso legal
    // para que quien reciba el papel/PDF sepa dónde volver a descargarlo.
    if (opciones.enlacePublico) {
      doc.fontSize(6).font('Helvetica-Bold').fillColor('#555555')
         .text(`Descargue su factura en: ${opciones.enlacePublico}`, ML, bottomY + 9, { width: W, align: 'center' });
    }

    doc.end();
    stream.on('finish', () => resolve(outputPath));
    stream.on('error', reject);
  });
}

/**
 * Genera el RIDE de una Nota de Crédito.
 */
async function generarRIDENotaCredito(nc, configSri, outputPath) {
  const qrDataUrl = await QRCode.toDataURL(nc.claveAcceso, { width: 100, margin: 1 });
  const qrBuffer  = Buffer.from(qrDataUrl.replace(/^data:image\/png;base64,/, ''), 'base64');

  return new Promise((resolve, reject) => {
    const doc    = new PDFDocument({ size: 'A4', margin: 40 });
    registrarFuentesPdf(doc);
    const stream = fs.createWriteStream(outputPath);
    doc.pipe(stream);

    const W    = doc.page.width - 80;
    const AZUL = '#1e3a5f';
    const GRIS = '#64748b';
    let y = 40;

    doc.fontSize(11).font('Helvetica-Bold').fillColor(AZUL)
      .text(configSri.razonSocial, 40, y, { width: W, align: 'center' });
    y += 16;
    doc.fontSize(9).font('Helvetica').fillColor(GRIS)
      .text(`RUC: ${configSri.ruc}  |  NOTA DE CRÉDITO No. ${nc.numeroNC}`, 40, y, { width: W, align: 'center' });
    y += 12;
    doc.image(qrBuffer, W - 60 + 40, y, { width: 60, height: 60 });
    doc.fontSize(7).fillColor(GRIS)
      .text(`Clave de acceso: ${nc.claveAcceso}`, 40, y + 5, { width: W - 80 })
      .text(`Autorización: ${nc.numeroAutorizacion || 'PENDIENTE'}`, 40, y + 17, { width: W - 80 })
      .text(`Factura afectada: ${nc.numeroFacturaAfectada}`, 40, y + 29)
      .text(`Motivo: ${nc.motivoModificacion}`, 40, y + 41);
    y += 75;

    const detalles = typeof nc.detalles === 'string' ? JSON.parse(nc.detalles) : nc.detalles;
    doc.rect(40, y, W, 16).fill(AZUL);
    doc.fontSize(7).font('Helvetica-Bold').fillColor('#fff')
      .text('Descripción', 50, y + 4)
      .text('Cantidad', 280, y + 4, { width: 60, align: 'right' })
      .text('P.Unit.', 345, y + 4, { width: 60, align: 'right' })
      .text('Subtotal', 410, y + 4, { width: 70, align: 'right' });
    y += 16;
    detalles.forEach((det, idx) => {
      const cant  = parseFloat(det.cantidad);
      const prec  = parseFloat(det.precioUnitario);
      const sub   = (cant * prec).toFixed(2);
      doc.rect(40, y, W, 14).fill(idx % 2 === 0 ? '#fff' : '#f8fafc');
      doc.fontSize(7).font('Helvetica').fillColor('#000')
        .text(det.descripcion, 50, y + 3)
        .text(cant.toFixed(2), 280, y + 3, { width: 60, align: 'right' })
        .text(fmtPrecioUnitario(prec), 345, y + 3, { width: 60, align: 'right' })
        .text(sub, 410, y + 3, { width: 70, align: 'right' });
      y += 14;
      // IMEI/serie de los equipos devueltos (<detallesAdicionales> del XML).
      const adicionales = _detallesAdicionalesValidos(det.detallesAdicionales);
      if (adicionales.length) {
        const texto = adicionales.map((a) => `${a.nombre}: ${a.valor}`).join('\n');
        doc.fontSize(6.5).font('Helvetica').fillColor(GRIS);
        const alto = doc.heightOfString(texto, { width: 220 }) + 4;
        doc.text(texto, 56, y, { width: 220 });
        y += alto;
      }
    });

    y += 10;
    doc.fontSize(8).font('Helvetica-Bold').fillColor(AZUL)
      .text(`Subtotal: $${parseFloat(nc.totalSinImpuestos).toFixed(2)}`, W - 100 + 40, y, { width: 110, align: 'right' });
    y += 14;
    doc.text(`IVA: $${parseFloat(nc.totalIva).toFixed(2)}`, W - 100 + 40, y, { width: 110, align: 'right' });
    y += 14;
    doc.text(`TOTAL NC: $${parseFloat(nc.importeTotal).toFixed(2)}`, W - 100 + 40, y, { width: 110, align: 'right' });

    y += 24;
    y = _textoGranContribuyenteRide(doc, configSri, 40, y, GRIS);
    doc.fontSize(6.5).font('Helvetica').fillColor(GRIS)
      .text(`RUC Proveedor: ${RUC_PROVEEDOR_SISTEMA}`, 40, y);

    doc.end();
    stream.on('finish', () => resolve(outputPath));
    stream.on('error', reject);
  });
}

/**
 * Genera el RIDE (PDF) de una Nota de Débito.
 */
async function generarRIDENotaDebito(nd, configSri, outputPath) {
  const qrDataUrl = await QRCode.toDataURL(nd.claveAcceso, { width: 100, margin: 1 });
  const qrBuffer  = Buffer.from(qrDataUrl.replace(/^data:image\/png;base64,/, ''), 'base64');

  return new Promise((resolve, reject) => {
    const doc    = new PDFDocument({ size: 'A4', margin: 40 });
    registrarFuentesPdf(doc);
    const stream = fs.createWriteStream(outputPath);
    doc.pipe(stream);

    const W    = doc.page.width - 80;
    const AZUL = '#1e3a5f';
    const GRIS = '#64748b';
    let y = 40;

    doc.fontSize(11).font('Helvetica-Bold').fillColor(AZUL)
      .text(configSri.razonSocial, 40, y, { width: W, align: 'center' });
    y += 16;
    doc.fontSize(9).font('Helvetica').fillColor(GRIS)
      .text(`RUC: ${configSri.ruc}  |  NOTA DE DÉBITO No. ${nd.numero}`, 40, y, { width: W, align: 'center' });
    y += 12;
    doc.image(qrBuffer, W - 60 + 40, y, { width: 60, height: 60 });
    doc.fontSize(7).fillColor(GRIS)
      .text(`Clave de acceso: ${nd.claveAcceso}`, 40, y + 5, { width: W - 80 })
      .text(`Autorización: ${nd.numeroAutorizacion || 'PENDIENTE'}`, 40, y + 17, { width: W - 80 })
      .text(`Doc. sustento: ${nd.numeroDocSustento}`, 40, y + 29)
      .text(`Comprador: ${nd.razonSocialComprador}  |  ${nd.identificacionComprador}`, 40, y + 41);
    y += 75;

    const motivos = typeof nd.motivos === 'string' ? JSON.parse(nd.motivos) : (nd.motivos || []);
    doc.rect(40, y, W, 16).fill(AZUL);
    doc.fontSize(7).font('Helvetica-Bold').fillColor('#fff')
      .text('Razón del débito', 50, y + 4)
      .text('Valor', 410, y + 4, { width: 70, align: 'right' });
    y += 16;
    motivos.forEach((m, idx) => {
      doc.rect(40, y, W, 14).fill(idx % 2 === 0 ? '#fff' : '#f8fafc');
      doc.fontSize(7).font('Helvetica').fillColor('#000')
        .text(m.razon, 50, y + 3, { width: 350 })
        .text(`$${parseFloat(m.valor).toFixed(2)}`, 410, y + 3, { width: 70, align: 'right' });
      y += 14;
    });

    y += 10;
    const totalSin = parseFloat(nd.totalSinImpuestos || 0);
    const totalIva = parseFloat(nd.totalIva || 0);
    const total    = parseFloat(nd.valorTotal || nd.importeTotal || totalSin + totalIva);
    doc.fontSize(8).font('Helvetica-Bold').fillColor(AZUL)
      .text(`Subtotal: $${totalSin.toFixed(2)}`, W - 100 + 40, y, { width: 110, align: 'right' });
    y += 14;
    doc.text(`IVA: $${totalIva.toFixed(2)}`, W - 100 + 40, y, { width: 110, align: 'right' });
    y += 14;
    doc.text(`TOTAL ND: $${total.toFixed(2)}`, W - 100 + 40, y, { width: 110, align: 'right' });

    y += 24;
    y = _textoGranContribuyenteRide(doc, configSri, 40, y, GRIS);
    doc.fontSize(6.5).font('Helvetica').fillColor(GRIS)
      .text(`RUC Proveedor: ${RUC_PROVEEDOR_SISTEMA}`, 40, y);

    doc.end();
    stream.on('finish', () => resolve(outputPath));
    stream.on('error', reject);
  });
}

/**
 * Genera un recibo de pago pequeño para impresoras térmicas POS (~80 mm).
 * No es un comprobante fiscal — es sólo el comprobante interno de caja.
 * @param {object} factura    - Registro de factura
 * @param {object} configSri  - Configuración de la empresa
 * @param {string} outputPath - Ruta de salida del PDF
 * @returns {Promise<string>} ruta del archivo generado
 */
async function generarReciboPOS(factura, configSri, outputPath, opciones = {}) {
  return new Promise((resolve, reject) => {
    // Página del ancho del rollo (80 mm = 227 pt) con 12 pt por lado: el
    // contenido (≈72 mm) queda centrado en la zona que la impresora alcanza.
    // Con 204 pt el navegador lo pegaba a la izquierda y se cortaba el borde.
    const POS_W = 227;
    const ML    = 12;
    const W     = POS_W - ML * 2;

    // Altura generosa; la impresora corta al final del contenido
    const doc    = new PDFDocument({ size: [POS_W, 900], margins: { top: 8, bottom: 8, left: ML, right: ML }, autoFirstPage: true });
    registrarFuentesPdf(doc);
    const stream = fs.createWriteStream(outputPath);
    doc.pipe(stream);

    const config   = configSri || {};
    const detalles = typeof factura.detalles === 'string' ? JSON.parse(factura.detalles) : (factura.detalles || []);
    const pagos    = typeof factura.pagos    === 'string' ? JSON.parse(factura.pagos)    : (factura.pagos    || []);

    let y = 8;

    // Línea separadora punteada
    const linea = () => {
      y += 3;
      doc.moveTo(ML, y).lineTo(ML + W, y).lineWidth(0.5).stroke('#AAAAAA');
      y += 5;
    };

    // ── Encabezado empresa ───────────────────────────────────────────────────
    doc.fontSize(8.5).font('Helvetica-Bold').fillColor('#000000')
       .text((config.razonSocial || '').toUpperCase(), ML, y, { width: W, align: 'center' });
    y += 12;
    if (config.nombreComercial) {
      doc.fontSize(7).font('Helvetica').fillColor('#000000')
         .text(config.nombreComercial, ML, y, { width: W, align: 'center' });
      y += 10;
    }
    doc.fontSize(7).font('Helvetica').fillColor('#000000')
       .text(`RUC: ${config.ruc || ''}`, ML, y, { width: W, align: 'center' });
    y += 10;
    doc.fontSize(6.5).font('Helvetica').fillColor('#000000')
       .text(config.dirMatriz || '', ML, y, { width: W, align: 'center' });
    y += 10;

    linea();

    // ── Datos del comprobante ────────────────────────────────────────────────
    doc.fontSize(8).font('Helvetica-Bold').fillColor('#000000')
       .text(`FACTURA No. ${factura.numeroFactura || ''}`, ML, y, { width: W, align: 'center' });
    y += 12;
    const fEm = factura.fechaEmision
      ? new Date(factura.fechaEmision).toLocaleDateString('es-EC')
      : '';
    doc.fontSize(6.5).font('Helvetica').fillColor('#000000')
       .text(`Fecha: ${fEm}`, ML, y, { width: W, align: 'center' });
    y += 10;
    doc.fontSize(6).font('Helvetica').fillColor('#000000')
       .text(`Ambiente: ${config.ambiente === 2 ? 'PRODUCCIÓN' : 'PRUEBAS'}`, ML, y, { width: W, align: 'center' });
    y += 10;

    linea();

    // ── Cliente ──────────────────────────────────────────────────────────────
    doc.fontSize(6.5).font('Helvetica-Bold').fillColor('#000000').text('CLIENTE:', ML, y);
    y += 10;
    doc.fontSize(6.5).font('Helvetica').fillColor('#000000')
       .text(factura.razonSocialComprador || '', ML, y, { width: W });
    y += 9;
    doc.fontSize(6.5).font('Helvetica').fillColor('#000000')
       .text(`CI/RUC: ${factura.identificacionComprador || ''}`, ML, y, { width: W });
    y += 10;

    linea();

    // ── Tabla de ítems ────────────────────────────────────────────────────────
    const C0 = W * 0.48; // Descripción
    const C1 = W * 0.14; // Cant.
    const C2 = W * 0.18; // P.U.
    const C3 = W * 0.20; // Total

    doc.fontSize(6.5).font('Helvetica-Bold').fillColor('#000000')
       .text('Descripción', ML, y, { width: C0, lineBreak: false });
    doc.text('Cant', ML + C0, y, { width: C1, align: 'right', lineBreak: false });
    doc.text('P.U.',  ML + C0 + C1, y, { width: C2, align: 'right', lineBreak: false });
    doc.text('Total', ML + C0 + C1 + C2, y, { width: C3, align: 'right', lineBreak: false });
    y += 9;
    doc.moveTo(ML, y).lineTo(ML + W, y).lineWidth(0.3).stroke('#AAAAAA');
    y += 4;

    detalles.forEach(det => {
      const cant  = parseFloat(det.cantidad)      || 0;
      const prec  = parseFloat(det.precioUnitario) || 0;
      const desc  = Math.max(0, parseFloat(det.descuento) || 0);
      const tot   = (cant * prec - desc).toFixed(2);
      const descH = doc.heightOfString(det.descripcion || '', { width: C0 });
      const rowH  = Math.max(descH, 9) + 2;

      doc.fontSize(6.5).font('Helvetica').fillColor('#000000')
         .text(det.descripcion || '', ML, y, { width: C0 });
      doc.text(cant.toFixed(2), ML + C0,           y, { width: C1, align: 'right', lineBreak: false });
      doc.text(fmtPrecioUnitario(prec), ML + C0 + C1,      y, { width: C2, align: 'right', lineBreak: false });
      doc.text(tot,             ML + C0 + C1 + C2, y, { width: C3, align: 'right', lineBreak: false });
      y += rowH;
    });

    linea();

    // ── Totales ──────────────────────────────────────────────────────────────
    const st0   = parseFloat(factura.subtotal0       || 0);
    const st15  = parseFloat(factura.subtotal15      || 0);
    const iva15 = parseFloat(factura.totalIva        || 0);
    const tdesc = parseFloat(factura.totalDescuento  || 0);
    const prop  = parseFloat(factura.propina         || 0);
    const total = parseFloat(factura.importeTotal    || 0);

    const fila = (label, val, bold = false) => {
      const fn = bold ? 'Helvetica-Bold' : 'Helvetica';
      const sz = bold ? 8 : 6.5;
      doc.fontSize(sz).font(fn).fillColor('#000000')
         .text(label, ML, y, { width: W * 0.65, lineBreak: false });
      doc.text(`$${val.toFixed(2)}`, ML + W * 0.65, y, { width: W * 0.35, align: 'right', lineBreak: false });
      y += bold ? 12 : 9;
    };

    if (st0  > 0) fila('Subtotal 0%:',   st0);
    const tarifasRecibo = [5, 8, 12, 15].filter((t) => Number(factura[`subtotal${t}`] || 0) > 0);
    tarifasRecibo.forEach((t) => fila(`Subtotal ${t}%:`, Number(factura[`subtotal${t}`])));
    if (iva15 > 0) fila(tarifasRecibo.length === 1 ? `IVA ${tarifasRecibo[0]}%:` : 'IVA total:', iva15);
    if (tdesc > 0) fila('Descuento:',    tdesc);
    if (prop  > 0) fila('Propina:',      prop);
    fila('TOTAL:', total, true);

    linea();

    // ── Forma de pago ─────────────────────────────────────────────────────────
    doc.fontSize(6.5).font('Helvetica-Bold').fillColor('#000000')
       .text('FORMA DE PAGO:', ML, y);
    y += 10;
    pagos.forEach(p => {
      doc.fontSize(6.5).font('Helvetica').fillColor('#000000')
         .text(`${etiquetaPago(p)}:`, ML, y, { width: W * 0.65, lineBreak: false });
      doc.text(`$${parseFloat(p.total).toFixed(2)}`, ML + W * 0.65, y, { width: W * 0.35, align: 'right', lineBreak: false });
      y += 9;
    });

    linea();

    // ── Autorización y clave ──────────────────────────────────────────────────
    // Texto en negro sólido (no gris claro): en impresoras térmicas de 80mm
    // los grises se traman mal y quedan ilegibles — la jerarquía visual se
    // logra con tamaño de letra, no con color, en todo este recibo.
    if (factura.numeroAutorizacion) {
      doc.fontSize(5.5).font('Helvetica').fillColor('#000000')
         .text(`Auth: ${factura.numeroAutorizacion}`, ML, y, { width: W, align: 'center' });
      y += 9;
    }
    doc.fontSize(5).font('Helvetica').fillColor('#000000')
       .text(`Clave: ${factura.claveAcceso || ''}`, ML, y, { width: W, align: 'center' });
    y += 9;

    linea();

    // ── Pie ───────────────────────────────────────────────────────────────────
    doc.fontSize(7).font('Helvetica-Bold').fillColor('#000000')
       .text('¡Gracias por su preferencia!', ML, y, { width: W, align: 'center' });
    y += 11;
    doc.fontSize(5.5).font('Helvetica').fillColor('#000000')
       .text('Representación impresa de comprobante electrónico — SRI Ecuador', ML, y, { width: W, align: 'center' });

    // Backup de la factura fuera del portal del SRI — mismo criterio que el
    // RIDE completo (ver generarRIDEFactura).
    if (opciones.enlacePublico) {
      y += 9;
      doc.fontSize(5.5).font('Helvetica-Bold').fillColor('#000000')
         .text(`Descargue su factura: ${opciones.enlacePublico}`, ML, y, { width: W, align: 'center' });
    }

    doc.end();
    stream.on('finish', () => resolve(outputPath));
    stream.on('error', reject);
  });
}

// ─── 6. COMPROBANTE DE RETENCIÓN (tipo 07) ───────────────────────────────────

/**
 * Catálogo de impuestos para retenciones.
 * codigo 1 = Renta (IR), codigo 2 = IVA, codigo 6 = ISD
 *
 * Tabla reconstruida 2026-07-30 a partir del texto oficial completo de:
 *   - Resolución NAC-DGERCGC24-00000008 (29-feb-2024, derogada) — valores "antes"
 *   - Resolución NAC-DGERCGC26-00000009 (27-feb-2026, vigente desde 01-mar-2026) — valores "despues"
 * Ambos PDFs descargados directamente de sri.gob.ec y leídos completos (no
 * solo resúmenes de terceros). Códigos con `porcentajeAntes`/`porcentajeDespues`
 * cambiaron de valor con la resolución 2026; los que solo tienen `porcentaje`
 * no cambiaron. VIGENCIA_CORTE_RETENCION_RENTA marca la fecha de corte.
 *
 * Al reconstruir la tabla completa se detectó que varios códigos tenían la
 * descripción y/o el porcentaje desalineados del catálogo oficial desde ANTES
 * de esta resolución (algunos posiblemente desde 2024 o antes) — no es algo
 * que cambió en marzo 2026. Se corrigió aquí porque ya se estaba reconstruyendo
 * la tabla completa con fuente verificada; ver docs/pendientes correspondiente
 * para el detalle código por código de qué cambió y por qué.
 */
const VIGENCIA_CORTE_RETENCION_RENTA = '2026-03-01';

// Nota sobre 340/341 (retirados 2026-07-30): la versión anterior de este
// catálogo los usaba para "Relación de dependencia" / "Décimo tercer sueldo",
// pero esos conceptos NO se documentan con un comprobante de retención tipo
// 07 (usan el Comprobante de Retenciones en Relación de Dependencia, un
// formulario/documento anual distinto — Formulario 107 — que AELA no emite
// hoy; la nómina calcula el IR mensual pero nunca genera este tipo 07). El
// código numérico 340 en el catálogo real de comprobantes de retención
// corresponde a "Impuesto único a la exportación de banano" — quedaría mal
// asignado si se dejaba como estaba. Se los quita de aquí para no ofrecer
// una opción que generaría un comprobante SRI semánticamente incorrecto.
const CODIGOS_RETENCION_RENTA = {
  '303':   { descripcion: 'Honorarios profesionales (persona natural, predomina el intelecto, con título)', porcentaje: 10 },
  '303A':  { descripcion: 'Servicios profesionales prestados por sociedades residentes',                    porcentajeAntes: 3,    porcentajeDespues: 5 },
  '304':   { descripcion: 'Servicios donde predomina el intelecto, sin título profesional',                 porcentaje: 10 },
  '304A':  { descripcion: 'Comisiones y demás pagos — predomina el intelecto, sin título profesional',      porcentaje: 10 },
  '304B':  { descripcion: 'Pagos a notarios y registradores de la propiedad/mercantil por su cargo',        porcentaje: 10 },
  '304C':  { descripcion: 'Pagos a deportistas, entrenadores, árbitros, cuerpo técnico',                    porcentajeAntes: 8,    porcentajeDespues: 10 },
  '304D':  { descripcion: 'Pagos a artistas nacionales o extranjeros residentes',                           porcentajeAntes: 8,    porcentajeDespues: 10 },
  '304E':  { descripcion: 'Honorarios y demás pagos por servicios de docencia',                             porcentaje: 10 },
  '307':   { descripcion: 'Servicios donde predomina la mano de obra',                                       porcentajeAntes: 2,    porcentajeDespues: 3 },
  '308':   { descripcion: 'Utilización o aprovechamiento de imagen o renombre (incl. influencers)',          porcentaje: 10 },
  '309':   { descripcion: 'Publicidad y medios de comunicación',                                             porcentajeAntes: 2.75, porcentajeDespues: 3 },
  '310':   { descripcion: 'Transporte privado de pasajeros / público o privado de carga',                    porcentaje: 1 },
  '311':   { descripcion: 'Liquidación de compra (proveedor de nivel cultural o rusticidad, sin RUC)',        porcentajeAntes: 2,    porcentajeDespues: 3 },
  '312':   { descripcion: 'Transferencia de bienes muebles de naturaleza corporal',                          porcentajeAntes: 1.75, porcentajeDespues: 2 },
  '312A':  { descripcion: 'Compra al productor de bienes bioacuáticos, forestales y afines (Art. 27.1 LRTI)', porcentaje: 1 },
  '312C':  { descripcion: 'Compra al comercializador de bienes bioacuáticos, forestales y afines',            porcentaje: 1.75 },
  '314A':  { descripcion: 'Regalías por franquicias (COESCCI) — pago a personas naturales',                  porcentaje: 10 },
  '314B':  { descripcion: 'Cánones, derechos de autor, marcas, patentes (COESCCI) — personas naturales',     porcentaje: 10 },
  '314C':  { descripcion: 'Regalías por franquicias (COESCCI) — pago a sociedades',                          porcentaje: 10 },
  '314D':  { descripcion: 'Cánones, derechos de autor, marcas, patentes (COESCCI) — sociedades',             porcentaje: 10 },
  '319':   { descripcion: 'Arrendamiento mercantil (cuotas, incluida opción de compra)',                     porcentaje: 2 },
  '320':   { descripcion: 'Arrendamiento de bienes inmuebles',                                                porcentaje: 10 },
  '322':   { descripcion: 'Seguros y reaseguros (primas y cesiones)',                                        porcentajeAntes: 1,    porcentajeDespues: 2 },
  '323':   { descripcion: 'Rendimientos financieros pagados a naturales y sociedades (no a IFIs)',           porcentaje: 2 },
  '323A':  { descripcion: 'Rendimientos financieros — depósitos en cuenta corriente',                        porcentaje: 2 },
  '323B1': { descripcion: 'Rendimientos financieros — depósitos en cuenta de ahorros (sociedades)',           porcentaje: 2 },
  '323E':  { descripcion: 'Rendimientos financieros — depósito a plazo fijo, gravados',                      porcentaje: 2 },
  '323E2': { descripcion: 'Rendimientos financieros — depósito a plazo fijo, exentos',                       porcentaje: 0 },
  '323F':  { descripcion: 'Rendimientos financieros — operaciones de reporto (repos)',                       porcentaje: 2 },
  '323G':  { descripcion: 'Inversiones (captaciones) — rendimientos distintos de los pagados a IFIs',        porcentaje: 2 },
  '323H':  { descripcion: 'Rendimientos financieros — obligaciones',                                          porcentaje: 2 },
  '323I':  { descripcion: 'Rendimientos financieros — bonos convertibles en acciones',                       porcentaje: 2 },
  '323M':  { descripcion: 'Rendimientos financieros — inversiones en títulos valores de renta fija, gravados', porcentaje: 2 },
  '323N':  { descripcion: 'Rendimientos financieros — inversiones en títulos valores de renta fija, exentos', porcentaje: 0 },
  '323O':  { descripcion: 'Intereses y rendimientos financieros pagados a bancos y entidades bajo control SB/SEPS', porcentaje: 0 },
  '323P':  { descripcion: 'Intereses pagados por entidades del sector público a sujetos pasivos',            porcentajeAntes: 2, porcentajeDespues: 3 },
  '323Q':  { descripcion: 'Otros intereses y rendimientos financieros gravados',                             porcentajeAntes: 2, porcentajeDespues: 3 },
  '323R':  { descripcion: 'Otros intereses y rendimientos financieros exentos',                              porcentaje: 0 },
  '323S':  { descripcion: 'Pagos del BCE y depósitos centralizados de valores, como intermediarios, a IFIs por cuenta de terceros', porcentaje: 2 },
  '323T':  { descripcion: 'Rendimientos financieros originados en deuda pública ecuatoriana',                porcentaje: 0 },
  '323U':  { descripcion: 'Rendimientos financieros — títulos valores de obligaciones ≥360 días (proyectos públicos APP)', porcentaje: 0 },
  '324A':  { descripcion: 'Intereses en operaciones de crédito entre IFIs y entidades de economía popular y solidaria', porcentajeAntes: 1, porcentajeDespues: 2 },
  '324B':  { descripcion: 'Inversiones entre IFIs y entidades de economía popular y solidaria',               porcentajeAntes: 1, porcentajeDespues: 2 },
  '324C':  { descripcion: 'Pagos del BCE y depósitos centralizados de valores, como intermediarios, a IFIs por cuenta de otras IFIs', porcentajeAntes: 1, porcentajeDespues: 2 },
  '325':   { descripcion: 'Anticipo de dividendos',                                                          porcentaje: 25 },
  '325A':  { descripcion: 'Préstamos a accionistas, beneficiarios o partícipes residentes o establecidos en Ecuador', porcentaje: 25 },
  '3250':  { descripcion: 'Dividendos exentos (no llegan a la franja exenta o por beneficio de otras leyes)', porcentaje: 0 },
  '326':   { descripcion: 'Dividendos distribuidos — impuesto único (Art. 27 LRTI)',                          porcentaje: null, notaPorcentaje: '12% o 14% según destino/jurisdicción del beneficiario' },
  '327':   { descripcion: 'Dividendos distribuidos a personas naturales residentes',                         porcentaje: null, notaPorcentaje: '12% o 14% según destino/jurisdicción del beneficiario' },
  '328':   { descripcion: 'Dividendos distribuidos a sociedades residentes',                                 porcentaje: 0 },
  '329':   { descripcion: 'Dividendos distribuidos a fideicomisos residentes',                                porcentaje: 0 },
  '331':   { descripcion: 'Dividendos en acciones (capitalización de utilidades)',                           porcentaje: 0 },
  '332':   { descripcion: 'Otras compras de bienes y servicios no sujetas a retención (incl. RIMPE Negocio Popular)', porcentaje: 0 },
  '332B':  { descripcion: 'Compra de bienes inmuebles',                                                       porcentaje: 0 },
  '332C':  { descripcion: 'Transporte público de pasajeros',                                                 porcentaje: 0 },
  '332D':  { descripcion: 'Pagos a compañías de aviación o marítimas por transporte de pasajeros/carga internacional', porcentaje: 0 },
  '332E':  { descripcion: 'Valores entregados por cooperativas de transporte a sus socios',                   porcentaje: 0 },
  '332F':  { descripcion: 'Compraventa de divisas distintas al dólar de los Estados Unidos',                  porcentaje: 0 },
  '332G':  { descripcion: 'Pagos con tarjeta de crédito',                                                     porcentaje: 0 },
  '332H':  { descripcion: 'Pago al exterior con tarjeta de crédito reportado por la emisora (solo recap)',   porcentaje: 0 },
  '332I':  { descripcion: 'Pago a través de convenio de débito (clientes de IFIs)',                          porcentaje: 0 },
  '333':   { descripcion: 'Ganancia en enajenación de derechos representativos de capital cotizados en bolsa', porcentaje: 10 },
  '334':   { descripcion: 'Enajenación de derechos representativos de capital NO cotizados en bolsa',        porcentaje: 1 },
  '335':   { descripcion: 'Loterías, rifas, pronósticos deportivos, apuestas y similares',                   porcentaje: 15 },
  '336':   { descripcion: 'Venta de combustibles a comercializadoras',                                        porcentaje: 0.2 }, // 2 por mil
  '337':   { descripcion: 'Venta de combustibles a distribuidores',                                          porcentaje: 0.3 }, // 3 por mil
  '338':   { descripcion: 'Producción y venta local de banano (producido o no por el mismo sujeto pasivo)',  porcentaje: null, notaPorcentaje: '1% a 2% según el precio oficial de sustentación vigente' },
  '343':   { descripcion: 'Otras retenciones aplicables al 1% (incl. RIMPE Emprendedores)',                  porcentaje: 1 },
  '343A':  { descripcion: 'Energía eléctrica',                                                                porcentajeAntes: 1,    porcentajeDespues: 2 },
  '343B':  { descripcion: 'Construcción de obra material inmueble, urbanización, lotización',                porcentajeAntes: 1.75, porcentajeDespues: 2 },
  '343C':  { descripcion: 'Recepción de botellas plásticas no retornables de PET (persona natural, sobre el excedente exento)', porcentajeAntes: 2, porcentajeDespues: 2 },
  '3440':  { descripcion: 'Otras retenciones (regla general — pagos sin porcentaje específico)',              porcentajeAntes: 2.75, porcentajeDespues: 3 },
  '344A':  { descripcion: 'Pago local con tarjeta de crédito/débito (reportado por la emisora)',              porcentaje: 2 },
  '344B':  { descripcion: 'Adquisición de sustancias minerales dentro del territorio nacional',              porcentaje: 2 },
  '346':   { descripcion: 'Otras retenciones aplicables a otros porcentajes',                                 porcentaje: null, notaPorcentaje: 'Varios porcentajes según el caso — verificar con la contadora' },
  '346A':  { descripcion: 'Otras ganancias de capital distintas de enajenación de derechos representativos de capital', porcentaje: null, notaPorcentaje: 'Varios porcentajes según el caso' },
  '346B':  { descripcion: 'Donaciones en dinero — impuesto a las donaciones',                                 porcentaje: null, notaPorcentaje: 'Conforme Art. 36 literal d) de la LRTI' },
  '346C':  { descripcion: 'Retención a cargo del propio sujeto pasivo — producción/comercialización de minerales', porcentaje: null, notaPorcentaje: '0% o 10% según el caso' },
  '346D':  { descripcion: 'Retención a cargo del propio sujeto pasivo — comercialización de productos forestales', porcentaje: null, notaPorcentaje: '0% o 10% según el caso' },
  '350':   { descripcion: 'Otras autorretenciones (Art. 92.1 incisos 1 y 2 RLRTI)',                          porcentaje: null, notaPorcentaje: '1.50% o 1.75% según el caso' },
  '3480':  { descripcion: 'Impuesto a la renta único — operadores de pronósticos deportivos',                 porcentaje: 15 },
  '3481':  { descripcion: 'Autorretenciones — Sociedades Grandes Contribuyentes',                             porcentaje: null, notaPorcentaje: 'Conforme Res. NAC-DGERCGC24-00000003 (12-ene-2024)' },
  '3482':  { descripcion: 'Comisiones a sociedades nacionales/extranjeras residentes con establecimiento permanente', porcentaje: 3 },
};

const CODIGOS_RETENCION_IVA = {
  '721': { descripcion: '30% Ret. IVA — compra bienes',        porcentaje: 30 },
  '723': { descripcion: '70% Ret. IVA — compra servicios',      porcentaje: 70 },
  '725': { descripcion: '100% Ret. IVA — LC y liquidaciones',   porcentaje: 100 },
  '727': { descripcion: '100% Ret. IVA — agente ret. especial', porcentaje: 100 },
  '729': { descripcion: '100% Ret. IVA — presunción crédito',   porcentaje: 100 },
};

/**
 * Genera el XML de un Comprobante de Retención según el esquema SRI versión 1.0.0.
 * @param {object} data   - Datos de la retención
 * @param {object} config - Configuración SRI del emisor
 * @returns {{ xml: string, totales: object }}
 */
function generarXMLRetencion(data, config) {
  const {
    claveAcceso,
    secuencial,
    fechaEmision,
    periodoFiscal,
    tipoIdentificacionProveedor,
    identificacionProveedor,
    razonSocialProveedor,
    tipoDocSustento,
    numeroDocSustento,
    fechaEmisionDocSustento,
    impuestos, // [{codigo, codigoPorcentaje, baseImponible, porcentajeRetener, valorRetenido, codDocSustento, numDocSustento, fechaDocSustento}]
    observaciones,
  } = data;

  const d = new Date(fechaEmision);
  const fechaStr = `${String(d.getDate()).padStart(2,'0')}/${String(d.getMonth()+1).padStart(2,'0')}/${d.getFullYear()}`;

  const dSust = new Date(fechaEmisionDocSustento);
  const fechaSustStr = `${String(dSust.getDate()).padStart(2,'0')}/${String(dSust.getMonth()+1).padStart(2,'0')}/${dSust.getFullYear()}`;

  const totalRetenido = impuestos.reduce((s, i) => s + parseFloat(i.valorRetenido), 0);

  const root = create({ version: '1.0', encoding: 'UTF-8' })
    .ele('comprobanteRetencion', { id: 'comprobante', version: '1.0.0' });

  // infoTributaria
  const infoTrib = root.ele('infoTributaria');
  infoTrib.ele('ambiente').txt(String(config.ambiente));
  infoTrib.ele('tipoEmision').txt('1');
  infoTrib.ele('razonSocial').txt(t(config.razonSocial));
  if (config.nombreComercial) infoTrib.ele('nombreComercial').txt(t(config.nombreComercial));
  infoTrib.ele('ruc').txt(config.ruc);
  infoTrib.ele('claveAcceso').txt(claveAcceso);
  infoTrib.ele('codDoc').txt(TIPO_COMPROBANTE.COMPROBANTE_RETENCION);
  infoTrib.ele('estab').txt(String(config.establecimiento).padStart(3, '0'));
  infoTrib.ele('ptoEmi').txt(String(config.puntoEmision).padStart(3, '0'));
  infoTrib.ele('secuencial').txt(String(secuencial).padStart(9, '0'));
  infoTrib.ele('dirMatriz').txt(t(config.dirMatriz));
  if (config.agenteRetencion) infoTrib.ele('agenteRetencion').txt(t(config.agenteRetencion));
  if (config.contribuyenteRimpe) {
    const rimpeLabel = config.negocioPopular
      ? 'CONTRIBUYENTE NEGOCIO POPULAR - RÉGIMEN RIMPE'
      : 'CONTRIBUYENTE RÉGIMEN RIMPE';
    infoTrib.ele('contribuyenteRimpe').txt(rimpeLabel);
  }

  // infoCompRetencion
  const infoComp = root.ele('infoCompRetencion');
  infoComp.ele('fechaEmision').txt(fechaStr);
  infoComp.ele('dirEstablecimiento').txt(t(config.dirEstablecimiento || config.dirMatriz));
  if (config.contribuyenteEspecial) infoComp.ele('contribuyenteEspecial').txt(t(config.contribuyenteEspecial));
  infoComp.ele('obligadoContabilidad').txt(config.obligadoContabilidad ? 'SI' : 'NO');
  infoComp.ele('tipoIdentificacionSujetoRetenido').txt(tipoIdentificacionProveedor);
  infoComp.ele('razonSocialSujetoRetenido').txt(t(razonSocialProveedor));
  infoComp.ele('identificacionSujetoRetenido').txt(identificacionProveedor);
  infoComp.ele('periodoFiscal').txt(periodoFiscal); // MM/YYYY

  // impuestos
  const impuestosEle = root.ele('impuestos');
  impuestos.forEach(imp => {
    const impEle = impuestosEle.ele('impuesto');
    impEle.ele('codigo').txt(String(imp.codigo));              // 1=Renta, 2=IVA, 6=ISD
    impEle.ele('codigoRetencion').txt(String(imp.codigoPorcentaje));
    impEle.ele('baseImponible').txt(parseFloat(imp.baseImponible).toFixed(2));
    impEle.ele('porcentajeRetener').txt(parseFloat(imp.porcentajeRetener).toFixed(2));
    impEle.ele('valorRetenido').txt(parseFloat(imp.valorRetenido).toFixed(2));
    impEle.ele('codDocSustento').txt(String(tipoDocSustento));
    impEle.ele('numDocSustento').txt(String(numeroDocSustento));
    impEle.ele('fechaEmisionDocSustento').txt(fechaSustStr);
  });

  // infoAdicional
  _agregarInfoAdicional(root, observaciones ? [{ nombre: 'Observacion', valor: observaciones }] : []);

  return {
    xml: root.end({ prettyPrint: true }),
    totales: { totalRetenido: parseFloat(totalRetenido.toFixed(2)) },
  };
}

/**
 * Genera el RIDE A4 de un Comprobante de Retención.
 */
async function generarRIDERetencion(retencion, configSri, outputPath) {
  const claveAcceso = retencion.claveAcceso || '0'.repeat(49);
  let barcodeBuffer = null;
  try {
    barcodeBuffer = await bwipjs.toBuffer({
      bcid:            'code128',
      text:            claveAcceso,
      scale:           2,
      height:          10,
      includetext:     false,
      backgroundcolor: 'FFFFFF',
    });
  } catch(e) { /* omitir si falla */ }

  return new Promise((resolve, reject) => {
    const doc    = new PDFDocument({ size: 'A4', margins: { top: 20, bottom: 20, left: 28, right: 28 }, autoFirstPage: true });
    registrarFuentesPdf(doc);
    const stream = fs.createWriteStream(outputPath);
    doc.pipe(stream);

    const ML    = 28;
    const PW    = doc.page.width;
    const W     = PW - ML * 2;

    const AZUL   = '#1B3A6B';
    const GRIS   = '#555555';
    const NEGRO  = '#000000';
    const BLANCO = '#FFFFFF';
    const BG_ALT = '#F5F8FC';

    const config   = configSri || {};
    const impuestos = typeof retencion.impuestos === 'string'
      ? JSON.parse(retencion.impuestos)
      : (retencion.impuestos || []);

    const { logoData, tienelogo } = _resolverLogo(config.logoUrl);

    let y = 20;

    // ── HEADER: panel izquierdo (logo + emisor) | panel derecho (clave acceso) ──
    const LP   = Math.floor(W * 0.44);
    const GAP  = 8;
    const RP_X = ML + LP + GAP;
    const RP_W = W - LP - GAP;

    let yL = y;
    if (tienelogo) {
      try { doc.image(logoData, ML, yL, { fit: [LP - 4, 85] }); yL += 90; } catch(e) {}
    }

    doc.fontSize(8.5).font('Helvetica-Bold').fillColor(NEGRO)
       .text((config.razonSocial || '').toUpperCase(), ML, yL, { width: LP - 4, lineBreak: false });
    yL += 13;
    if (config.nombreComercial) {
      doc.fontSize(7.5).font('Helvetica').fillColor(GRIS)
         .text(config.nombreComercial, ML, yL, { width: LP - 4, lineBreak: false });
      yL += 11;
    }
    doc.fontSize(6.5).font('Helvetica').fillColor(GRIS)
       .text(`Dir. Matriz: ${config.dirMatriz || ''}`, ML, yL, { width: LP - 4 });
    yL = doc.y + 2;
    if (config.contribuyenteEspecial) {
      doc.fontSize(6.5).font('Helvetica').fillColor(GRIS)
         .text(`Contrib. Especial Nro: ${config.contribuyenteEspecial}`, ML, yL, { width: LP - 4, lineBreak: false });
      yL += 10;
    }
    doc.fontSize(6.5).font('Helvetica').fillColor(GRIS)
       .text(`Obligado a llevar contabilidad: ${config.obligadoContabilidad ? 'SI' : 'NO'}`, ML, yL, { width: LP - 4, lineBreak: false });
    yL += 10;
    if (config.agenteRetencion) {
      doc.fontSize(6.5).font('Helvetica').fillColor(GRIS)
         .text(`Agente de Retención Nro: ${config.agenteRetencion}`, ML, yL, { width: LP - 4, lineBreak: false });
      yL += 10;
    }

    let yR = y;
    doc.fontSize(11).font('Helvetica-Bold').fillColor(NEGRO)
       .text(`R.U.C.: ${config.ruc || ''}`, RP_X, yR, { width: RP_W, align: 'center', lineBreak: false });
    yR += 17;

    doc.fontSize(14).font('Helvetica-Bold').fillColor(NEGRO)
       .text('COMPROBANTE DE RETENCIÓN', RP_X, yR, { width: RP_W, align: 'center', lineBreak: false });
    yR += 20;

    doc.fontSize(9).font('Helvetica-Bold').fillColor(NEGRO)
       .text(`No. ${retencion.numeroRetencion || ''}`, RP_X, yR, { width: RP_W, align: 'center', lineBreak: false });
    yR += 14;

    doc.moveTo(RP_X, yR).lineTo(RP_X + RP_W, yR).lineWidth(0.4).stroke('#CCCCCC');
    yR += 5;

    doc.fontSize(6).font('Helvetica-Bold').fillColor(GRIS)
       .text('NÚMERO DE AUTORIZACIÓN:', RP_X, yR, { lineBreak: false });
    yR += 9;
    doc.fontSize(6).font('Helvetica').fillColor(NEGRO)
       .text(retencion.numeroAutorizacion || 'PENDIENTE DE AUTORIZACIÓN', RP_X, yR, { width: RP_W, lineBreak: false });
    yR += 10;

    const fAut = retencion.fechaAutorizacion
      ? new Date(retencion.fechaAutorizacion).toLocaleString('es-EC', { timeZone: 'America/Guayaquil' })
      : '---';
    doc.fontSize(6).font('Helvetica-Bold').fillColor(GRIS)
       .text('FECHA Y HORA DE AUTORIZACIÓN:', RP_X, yR, { lineBreak: false });
    yR += 9;
    doc.fontSize(6).font('Helvetica').fillColor(NEGRO)
       .text(fAut, RP_X, yR, { width: RP_W, lineBreak: false });
    yR += 10;

    doc.fontSize(6).font('Helvetica-Bold').fillColor(GRIS)
       .text('AMBIENTE:', RP_X, yR, { lineBreak: false });
    doc.fontSize(6).font('Helvetica').fillColor(NEGRO)
       .text(`  ${config.ambiente === 2 ? 'PRODUCCIÓN' : 'PRUEBAS'}`, RP_X + 38, yR, { lineBreak: false });
    yR += 12;

    // Barcode / clave acceso
    const BC_PAD = 4; const BC_LABEL_H = 11; const BC_H = 32; const BC_NUM_H = 11;
    const BC_BOX_H = BC_PAD + BC_LABEL_H + BC_PAD + BC_H + BC_NUM_H + BC_PAD;
    doc.rect(RP_X, yR, RP_W, BC_BOX_H).lineWidth(0.7).stroke('#888888');
    doc.fontSize(6).font('Helvetica-Bold').fillColor(GRIS)
       .text('CLAVE DE ACCESO / N° DE AUTORIZACIÓN', RP_X, yR + BC_PAD, { width: RP_W, align: 'center', lineBreak: false });
    const bcY = yR + BC_PAD + BC_LABEL_H + BC_PAD;
    if (barcodeBuffer) doc.image(barcodeBuffer, RP_X + 2, bcY, { width: RP_W - 4, height: BC_H });
    doc.fontSize(5.5).font('Helvetica').fillColor(GRIS)
       .text(claveAcceso, RP_X + 2, bcY + BC_H + 2, { width: RP_W - 4, align: 'center', lineBreak: false });
    yR += BC_BOX_H + 4;

    y = Math.max(yL, yR) + 6;

    // ── DATOS DEL PROVEEDOR / SUJETO RETENIDO ────────────────────────────────
    const PROV_H = 50;
    doc.rect(ML, y, W, PROV_H).lineWidth(0.5).stroke('#AAAAAA');
    doc.moveTo(ML, y + 20).lineTo(ML + W, y + 20).lineWidth(0.3).stroke('#CCCCCC');
    doc.moveTo(ML, y + 35).lineTo(ML + W, y + 35).lineWidth(0.3).stroke('#CCCCCC');

    // Fila 1: Razón Social
    doc.fontSize(6).font('Helvetica-Bold').fillColor(GRIS)
       .text('RAZÓN SOCIAL / SUJETO RETENIDO:', ML + 3, y + 3, { lineBreak: false });
    doc.fontSize(8).font('Helvetica').fillColor(NEGRO)
       .text(retencion.razonSocialProveedor || '', ML + 3, y + 12, { width: W - 6, lineBreak: false });

    // Fila 2: Identificación | Período Fiscal
    const halfW = W / 2;
    doc.moveTo(ML + halfW, y + 20).lineTo(ML + halfW, y + PROV_H).lineWidth(0.3).stroke('#CCCCCC');
    doc.fontSize(6).font('Helvetica-Bold').fillColor(GRIS)
       .text('RUC / IDENTIFICACIÓN:', ML + 3, y + 23, { lineBreak: false });
    doc.fontSize(7.5).font('Helvetica').fillColor(NEGRO)
       .text(retencion.identificacionProveedor || '', ML + 3, y + 31, { width: halfW - 6, lineBreak: false });

    doc.fontSize(6).font('Helvetica-Bold').fillColor(GRIS)
       .text('PERÍODO FISCAL:', ML + halfW + 3, y + 23, { lineBreak: false });
    doc.fontSize(7.5).font('Helvetica').fillColor(NEGRO)
       .text(retencion.periodoFiscal || '', ML + halfW + 3, y + 31, { width: halfW - 6, lineBreak: false });

    // Fila 3: Fecha Emisión | Documento Sustento
    const thirdW = W / 3;
    doc.moveTo(ML + thirdW, y + 35).lineTo(ML + thirdW, y + PROV_H).lineWidth(0.3).stroke('#CCCCCC');
    doc.moveTo(ML + thirdW * 2, y + 35).lineTo(ML + thirdW * 2, y + PROV_H).lineWidth(0.3).stroke('#CCCCCC');

    const fEm = retencion.fechaEmision
      ? new Date(retencion.fechaEmision).toLocaleDateString('es-EC')
      : '';
    doc.fontSize(6).font('Helvetica-Bold').fillColor(GRIS)
       .text('FECHA DE EMISIÓN:', ML + 3, y + 37, { lineBreak: false });
    doc.fontSize(7).font('Helvetica').fillColor(NEGRO)
       .text(fEm, ML + 3, y + 44, { width: thirdW - 6, lineBreak: false });

    doc.fontSize(6).font('Helvetica-Bold').fillColor(GRIS)
       .text('TIPO DOC. SUSTENTO:', ML + thirdW + 3, y + 37, { lineBreak: false });
    const tiposDoc = { '01':'Factura', '02':'Nota de Venta', '03':'Liquidación de Compra',
                       '04':'Nota de Crédito', '05':'Nota de Débito', '06':'Guía de Remisión', '07':'Comprobante de Retención' };
    doc.fontSize(7).font('Helvetica').fillColor(NEGRO)
       .text(tiposDoc[retencion.tipoDocSustento] || retencion.tipoDocSustento || '', ML + thirdW + 3, y + 44, { width: thirdW - 6, lineBreak: false });

    doc.fontSize(6).font('Helvetica-Bold').fillColor(GRIS)
       .text('Nro. DOC. SUSTENTO:', ML + thirdW * 2 + 3, y + 37, { lineBreak: false });
    doc.fontSize(7).font('Helvetica').fillColor(NEGRO)
       .text(retencion.numeroDocSustento || '', ML + thirdW * 2 + 3, y + 44, { width: thirdW - 6, lineBreak: false });

    y += PROV_H + 6;

    // ── TABLA DE IMPUESTOS RETENIDOS ─────────────────────────────────────────
    const COLS = [
      { h: 'Cód.\nImpuesto', w: 45,  al: 'center' },
      { h: 'Cód.\nPorcentaje', w: 55, al: 'center' },
      { h: 'Concepto de Retención', w: 0, al: 'left' },  // flex
      { h: '% de\nRetención', w: 55,  al: 'right' },
      { h: 'Base\nImponible', w: 70,  al: 'right' },
      { h: 'Valor\nRetenido', w: 70,  al: 'right' },
    ];
    const fixedW = COLS.filter(c => c.w > 0).reduce((s, c) => s + c.w, 0);
    COLS.find(c => c.w === 0).w = W - fixedW;

    const TH_H = 24;
    doc.rect(ML, y, W, TH_H).fill(AZUL);
    let cx = ML;
    COLS.forEach(col => {
      doc.fontSize(5.5).font('Helvetica-Bold').fillColor(BLANCO)
         .text(col.h, cx + 2, y + 4, { width: col.w - 4, align: col.al });
      cx += col.w;
    });
    y += TH_H;

    const TIPO_IMP_DESC = { '1': 'Renta (IR)', '2': 'IVA', '6': 'ISD' };
    let totalRetenidoPDF = 0;

    impuestos.forEach((imp, idx) => {
      const ROW_H = 14;
      const baseImp = parseFloat(imp.baseImponible) || 0;
      const valRet  = parseFloat(imp.valorRetenido)  || 0;
      const pct     = parseFloat(imp.porcentajeRetener) || 0;
      totalRetenidoPDF += valRet;

      // Obtener descripción del código de porcentaje
      let concepto = '';
      if (String(imp.codigo) === '1') {
        concepto = CODIGOS_RETENCION_RENTA[String(imp.codigoPorcentaje)]?.descripcion || `Código ${imp.codigoPorcentaje}`;
      } else if (String(imp.codigo) === '2') {
        concepto = CODIGOS_RETENCION_IVA[String(imp.codigoPorcentaje)]?.descripcion || `Código ${imp.codigoPorcentaje}`;
      } else {
        concepto = `Código ${imp.codigoPorcentaje}`;
      }

      doc.rect(ML, y, W, ROW_H).fill(idx % 2 === 0 ? BLANCO : BG_ALT);
      doc.rect(ML, y, W, ROW_H).lineWidth(0.2).stroke('#DDDDDD');

      const vals = [
        { v: `${imp.codigo} — ${TIPO_IMP_DESC[String(imp.codigo)] || imp.codigo}`, al: 'left' },
        { v: String(imp.codigoPorcentaje), al: 'center' },
        { v: concepto,    al: 'left'  },
        { v: `${pct.toFixed(2)}%`, al: 'right' },
        { v: `$${baseImp.toFixed(2)}`, al: 'right' },
        { v: `$${valRet.toFixed(2)}`,  al: 'right' },
      ];
      cx = ML;
      vals.forEach((v, vi) => {
        doc.fontSize(6.5).font('Helvetica').fillColor(NEGRO)
           .text(v.v, cx + 2, y + 3, { width: COLS[vi].w - 4, align: v.al, lineBreak: false });
        cx += COLS[vi].w;
      });
      y += ROW_H;
    });

    // Fila de total
    y += 2;
    doc.rect(ML, y, W, 16).fill('#EEF3FB');
    doc.rect(ML, y, W, 16).lineWidth(0.5).stroke(AZUL);
    doc.fontSize(8).font('Helvetica-Bold').fillColor(AZUL)
       .text('TOTAL RETENIDO:', ML + 3, y + 4, { width: W - 80, align: 'right', lineBreak: false });
    doc.fontSize(9).font('Helvetica-Bold').fillColor(AZUL)
       .text(`$${totalRetenidoPDF.toFixed(2)}`, ML + W - 75, y + 3, { width: 70, align: 'right', lineBreak: false });
    y += 20;

    // ── PIE ───────────────────────────────────────────────────────────────────
    if (retencion.observaciones) {
      doc.fontSize(7).font('Helvetica-Bold').fillColor(GRIS)
         .text('Observaciones: ', ML, y, { continued: true });
      doc.fontSize(7).font('Helvetica').fillColor(NEGRO)
         .text(retencion.observaciones, { lineBreak: false });
      y += 14;
    }

    doc.fontSize(6.5).font('Helvetica').fillColor(GRIS)
       .text(`RUC Proveedor: ${RUC_PROVEEDOR_SISTEMA}`, ML, y, { lineBreak: false });
    y += 12;

    y += 6;
    doc.fontSize(6).font('Helvetica').fillColor('#888888')
       .text(
         'Este documento es una Representación Impresa de un Comprobante Electrónico — SRI Ecuador',
         ML, y, { width: W, align: 'center' }
       );

    doc.end();
    stream.on('finish', () => resolve(outputPath));
    stream.on('error', reject);
  });
}

// ─── 7. LIQUIDACIÓN DE COMPRA (tipo 03) ──────────────────────────────────────

/**
 * Genera el XML de una Liquidación de Compra según el esquema SRI versión 1.1.0
 * Comprobante tipo 03: compras a personas naturales sin RUC.
 */
function generarXMLLiquidacionCompra(data, config) {
  const {
    claveAcceso,
    secuencial,
    fechaEmision,
    tipoIdentificacionProveedor,
    identificacionProveedor,
    razonSocialProveedor,
    direccionProveedor,
    detalles,
    pagos,
    observaciones,
  } = data;

  const d = new Date(fechaEmision);
  const fechaStr = `${String(d.getDate()).padStart(2,'0')}/${String(d.getMonth()+1).padStart(2,'0')}/${d.getFullYear()}`;

  let subtotal0   = 0;
  let subtotal5   = 0;
  let subtotal8   = 0;
  let subtotal12  = 0;
  let subtotal15  = 0;
  let totalDesc   = 0;
  let totalIva    = 0;

  const detallesXML = detalles.map(det => {
    const cant   = parseFloat(det.cantidad) || 0;
    const precio = parseFloat(det.precioUnitario) || 0;
    const desc   = Math.max(0, parseFloat(det.descuento) || 0);
    const ivaPct = parseInt(det.ivaPorcentaje) || 0;

    const subtotalLinea = parseFloat(((cant * precio) - desc).toFixed(2));
    const ivaLinea      = parseFloat((subtotalLinea * (IVA_TARIFA[ivaPct] ?? 0)).toFixed(2));

    totalDesc += desc;
    if (ivaPct === 0)  subtotal0  += subtotalLinea;
    if (ivaPct === 5)  subtotal5  += subtotalLinea;
    if (ivaPct === 8)  subtotal8  += subtotalLinea;
    if (ivaPct === 12) subtotal12 += subtotalLinea;
    if (ivaPct === 15) subtotal15 += subtotalLinea;
    totalIva  += ivaLinea;

    return {
      codigoPrincipal: det.codigoPrincipal || 'SRV001',
      descripcion:     det.descripcion,
      cantidad:        cant.toFixed(2),
      precioUnitario:  precio.toFixed(6),
      descuento:       desc.toFixed(2),
      precioTotalSinImpuesto: subtotalLinea.toFixed(2),
      ivaCodigo:       '2',
      ivaCodPct:       IVA_CODIGO[ivaPct] || '0',
      ivaTarifa:       (ivaPct).toFixed(2),
      ivaBaseImponible: subtotalLinea.toFixed(2),
      ivaValor:        ivaLinea.toFixed(2),
    };
  });

  subtotal0  = parseFloat(subtotal0.toFixed(2));
  subtotal5  = parseFloat(subtotal5.toFixed(2));
  subtotal8  = parseFloat(subtotal8.toFixed(2));
  subtotal12 = parseFloat(subtotal12.toFixed(2));
  subtotal15 = parseFloat(subtotal15.toFixed(2));
  totalDesc  = parseFloat(totalDesc.toFixed(2));
  totalIva   = parseFloat(totalIva.toFixed(2));
  const totalSinImpuestos = parseFloat((subtotal0 + subtotal5 + subtotal8 + subtotal12 + subtotal15).toFixed(2));
  const importeTotal      = parseFloat((totalSinImpuestos + totalIva).toFixed(2));

  const root = create({ version: '1.0', encoding: 'UTF-8' })
    .ele('liquidacionCompra', { id: 'comprobante', version: '1.1.0' });

  // infoTributaria
  const infoTrib = root.ele('infoTributaria');
  infoTrib.ele('ambiente').txt(String(config.ambiente));
  infoTrib.ele('tipoEmision').txt('1');
  infoTrib.ele('razonSocial').txt(t(config.razonSocial));
  if (config.nombreComercial) infoTrib.ele('nombreComercial').txt(t(config.nombreComercial));
  infoTrib.ele('ruc').txt(config.ruc);
  infoTrib.ele('claveAcceso').txt(claveAcceso);
  infoTrib.ele('codDoc').txt(TIPO_COMPROBANTE.LIQUIDACION_COMPRA);
  infoTrib.ele('estab').txt(String(config.establecimiento).padStart(3, '0'));
  infoTrib.ele('ptoEmi').txt(String(config.puntoEmision).padStart(3, '0'));
  infoTrib.ele('secuencial').txt(String(secuencial).padStart(9, '0'));
  infoTrib.ele('dirMatriz').txt(t(config.dirMatriz));
  if (config.contribuyenteRimpe) {
    infoTrib.ele('contribuyenteRimpe').txt(config.negocioPopular
      ? 'CONTRIBUYENTE NEGOCIO POPULAR - RÉGIMEN RIMPE'
      : 'CONTRIBUYENTE RÉGIMEN RIMPE');
  }

  // infoLiquidacionCompra
  const infoLiq = root.ele('infoLiquidacionCompra');
  infoLiq.ele('fechaEmision').txt(fechaStr);
  infoLiq.ele('dirEstablecimiento').txt(t(config.dirEstablecimiento || config.dirMatriz));
  if (config.contribuyenteEspecial) infoLiq.ele('contribuyenteEspecial').txt(t(config.contribuyenteEspecial));
  infoLiq.ele('obligadoContabilidad').txt(config.obligadoContabilidad ? 'SI' : 'NO');
  infoLiq.ele('tipoIdentificacionProveedor').txt(tipoIdentificacionProveedor);
  infoLiq.ele('razonSocialProveedor').txt(t(razonSocialProveedor));
  infoLiq.ele('identificacionProveedor').txt(identificacionProveedor);
  if (direccionProveedor) infoLiq.ele('direccionProveedor').txt(t(direccionProveedor));
  infoLiq.ele('totalSinImpuestos').txt(totalSinImpuestos.toFixed(2));
  infoLiq.ele('totalDescuento').txt(totalDesc.toFixed(2));

  const totImpuestos = infoLiq.ele('totalConImpuestos');
  if (subtotal0 > 0 || (subtotal5 === 0 && subtotal8 === 0 && subtotal12 === 0 && subtotal15 === 0)) {
    const ti0 = totImpuestos.ele('totalImpuesto');
    ti0.ele('codigo').txt('2');
    ti0.ele('codigoPorcentaje').txt('0');
    ti0.ele('baseImponible').txt(subtotal0.toFixed(2));
    ti0.ele('valor').txt('0.00');
  }
  if (subtotal5 > 0) {
    const ti5 = totImpuestos.ele('totalImpuesto');
    ti5.ele('codigo').txt('2');
    ti5.ele('codigoPorcentaje').txt('5');
    ti5.ele('baseImponible').txt(subtotal5.toFixed(2));
    ti5.ele('valor').txt((subtotal5 * 0.05).toFixed(2));
  }
  if (subtotal8 > 0) {
    const ti8 = totImpuestos.ele('totalImpuesto');
    ti8.ele('codigo').txt('2');
    ti8.ele('codigoPorcentaje').txt('8');
    ti8.ele('baseImponible').txt(subtotal8.toFixed(2));
    ti8.ele('valor').txt((subtotal8 * 0.08).toFixed(2));
  }
  if (subtotal12 > 0) {
    const ti12 = totImpuestos.ele('totalImpuesto');
    ti12.ele('codigo').txt('2');
    ti12.ele('codigoPorcentaje').txt('2');
    ti12.ele('baseImponible').txt(subtotal12.toFixed(2));
    ti12.ele('valor').txt((subtotal12 * 0.12).toFixed(2));
  }
  if (subtotal15 > 0) {
    const ti15 = totImpuestos.ele('totalImpuesto');
    ti15.ele('codigo').txt('2');
    ti15.ele('codigoPorcentaje').txt('4');
    ti15.ele('baseImponible').txt(subtotal15.toFixed(2));
    ti15.ele('valor').txt((subtotal15 * 0.15).toFixed(2));
  }

  infoLiq.ele('importeTotal').txt(importeTotal.toFixed(2));
  infoLiq.ele('moneda').txt('DOLAR');

  const pagosEle = infoLiq.ele('pagos');
  (pagos && pagos.length > 0 ? pagos : [{ formaPago: 'Efectivo', total: importeTotal }]).forEach(p => {
    const pagoEle = pagosEle.ele('pago');
    pagoEle.ele('formaPago').txt(resolverFormaPago(p.formaPago));
    pagoEle.ele('total').txt(parseFloat(p.total).toFixed(2));
    pagoEle.ele('plazo').txt(String(p.plazo || 0));
    pagoEle.ele('unidadTiempo').txt(p.unidadTiempo || 'dias');
  });

  // detalles
  const detallesEle = root.ele('detalles');
  detallesXML.forEach(det => {
    const detEle = detallesEle.ele('detalle');
    detEle.ele('codigoPrincipal').txt(t(det.codigoPrincipal));
    detEle.ele('descripcion').txt(t(det.descripcion));
    detEle.ele('cantidad').txt(det.cantidad);
    detEle.ele('precioUnitario').txt(det.precioUnitario);
    detEle.ele('descuento').txt(det.descuento);
    detEle.ele('precioTotalSinImpuesto').txt(det.precioTotalSinImpuesto);
    const impEle = detEle.ele('impuestos').ele('impuesto');
    impEle.ele('codigo').txt(det.ivaCodigo);
    impEle.ele('codigoPorcentaje').txt(det.ivaCodPct);
    impEle.ele('tarifa').txt(det.ivaTarifa);
    impEle.ele('baseImponible').txt(det.ivaBaseImponible);
    impEle.ele('valor').txt(det.ivaValor);
  });

  // infoAdicional
  {
    const camposAd = [];
    if (direccionProveedor) camposAd.push({ nombre: 'Direccion',   valor: direccionProveedor });
    if (observaciones)      camposAd.push({ nombre: 'Observacion', valor: observaciones });
    _agregarInfoAdicional(root, camposAd, config);
  }

  return {
    xml: root.end({ prettyPrint: true }),
    totales: { subtotal0, subtotal5, subtotal8, subtotal12, subtotal15, totalDescuento: totalDesc, totalIva, importeTotal },
  };
}

/**
 * Genera el RIDE A4 de una Liquidación de Compra.
 */
async function generarRIDELiquidacionCompra(liq, configSri, outputPath) {
  // Sucursales (2026-12-22): «Dir. Sucursal» del establecimiento que emitió
  // el documento, no la única de configuracion_sri.
  if (configSri && liq?.establecimiento) {
    configSri = await require('./establecimientoEmision').configEmision(configSri, {
      empresaId: liq.empresaId, establecimiento: liq.establecimiento, puntoEmision: liq.puntoEmision,
    });
  }
  const claveAcceso = liq.claveAcceso || '0'.repeat(49);
  let barcodeBuffer = null;
  try {
    barcodeBuffer = await bwipjs.toBuffer({
      bcid: 'code128', text: claveAcceso, scale: 2, height: 10,
      includetext: false, backgroundcolor: 'FFFFFF',
    });
  } catch(e) { /* omitir barcode si falla */ }

  return new Promise((resolve, reject) => {
    const doc    = new PDFDocument({ size: 'A4', margins: { top: 20, bottom: 20, left: 28, right: 28 }, autoFirstPage: true });
    registrarFuentesPdf(doc);
    const stream = fs.createWriteStream(outputPath);
    doc.pipe(stream);

    const ML   = 28;
    const PW   = doc.page.width;
    const W    = PW - ML * 2;
    const AZUL  = '#1B3A6B';
    const GRIS  = '#555555';
    const NEGRO = '#000000';
    const BG_ALT = '#F5F8FC';

    const config   = configSri || {};
    const detalles = typeof liq.detalles === 'string' ? JSON.parse(liq.detalles) : (liq.detalles || []);
    const pagos    = typeof liq.pagos    === 'string' ? JSON.parse(liq.pagos)    : (liq.pagos    || []);

    const { logoData, tienelogo } = _resolverLogo(config.logoUrl);

    let y = 20;
    const LP   = Math.floor(W * 0.44);
    const GAP  = 8;
    const RP_X = ML + LP + GAP;
    const RP_W = W - LP - GAP;

    // Panel izquierdo: logo + datos emisor
    let yL = y;
    if (tienelogo) {
      try { doc.image(logoData, ML, yL, { fit: [LP - 4, 85] }); yL += 90; } catch(e) {}
    }
    doc.fontSize(8.5).font('Helvetica-Bold').fillColor(NEGRO)
       .text((config.razonSocial || '').toUpperCase(), ML, yL, { width: LP - 4, lineBreak: false });
    yL += 13;
    if (config.nombreComercial) {
      doc.fontSize(7.5).font('Helvetica').fillColor(GRIS).text(config.nombreComercial, ML, yL, { width: LP - 4, lineBreak: false });
      yL += 11;
    }
    doc.fontSize(6.5).font('Helvetica').fillColor(GRIS).text(`Dir. Matriz: ${config.dirMatriz || ''}`, ML, yL, { width: LP - 4 });
    yL = doc.y + 2;
    if (config.dirEstablecimiento) {
      doc.fontSize(6.5).font('Helvetica').fillColor(GRIS).text(`Dir. Sucursal: ${config.dirEstablecimiento}`, ML, yL, { width: LP - 4 });
      yL = doc.y + 2;
    }
    doc.fontSize(6.5).font('Helvetica').fillColor(GRIS)
       .text(`Obligado a llevar contabilidad: ${config.obligadoContabilidad ? 'SI' : 'NO'}`, ML, yL, { width: LP - 4, lineBreak: false });
    yL += 10;

    // Panel derecho: RUC + título + autorización + barcode
    let yR = y;
    doc.fontSize(11).font('Helvetica-Bold').fillColor(NEGRO)
       .text(`R.U.C.: ${config.ruc || ''}`, RP_X, yR, { width: RP_W, align: 'center', lineBreak: false });
    yR += 17;

    doc.fontSize(12).font('Helvetica-Bold').fillColor(NEGRO)
       .text('LIQUIDACIÓN DE COMPRA', RP_X, yR, { width: RP_W, align: 'center', lineBreak: false });
    yR += 18;

    doc.fontSize(9).font('Helvetica-Bold').fillColor(NEGRO)
       .text(`No. ${liq.numeroLiquidacion || ''}`, RP_X, yR, { width: RP_W, align: 'center', lineBreak: false });
    yR += 14;

    doc.moveTo(RP_X, yR).lineTo(RP_X + RP_W, yR).lineWidth(0.4).stroke('#CCCCCC');
    yR += 5;

    doc.fontSize(6).font('Helvetica-Bold').fillColor(GRIS).text('NÚMERO DE AUTORIZACIÓN:', RP_X, yR, { lineBreak: false });
    yR += 9;
    doc.fontSize(6).font('Helvetica').fillColor(NEGRO)
       .text(liq.numeroAutorizacion || 'PENDIENTE DE AUTORIZACIÓN', RP_X, yR, { width: RP_W, lineBreak: false });
    yR += 10;

    const fAut = liq.fechaAutorizacion ? new Date(liq.fechaAutorizacion).toLocaleString('es-EC', { timeZone: 'America/Guayaquil' }) : '---';
    doc.fontSize(6).font('Helvetica-Bold').fillColor(GRIS).text('FECHA Y HORA DE AUTORIZACIÓN:', RP_X, yR, { lineBreak: false });
    yR += 9;
    doc.fontSize(6).font('Helvetica').fillColor(NEGRO).text(fAut, RP_X, yR, { width: RP_W, lineBreak: false });
    yR += 10;

    doc.fontSize(6).font('Helvetica-Bold').fillColor(GRIS).text('AMBIENTE:', RP_X, yR, { lineBreak: false });
    doc.fontSize(6).font('Helvetica').fillColor(NEGRO)
       .text(`  ${config.ambiente === 2 ? 'PRODUCCIÓN' : 'PRUEBAS'}`, RP_X + 38, yR, { lineBreak: false });
    yR += 12;

    // Barcode
    const BC_PAD = 4; const BC_LABEL_H = 11; const BC_H = 32; const BC_NUM_H = 11;
    const BC_BOX_H = BC_PAD + BC_LABEL_H + BC_PAD + BC_H + BC_NUM_H + BC_PAD;
    doc.rect(RP_X, yR, RP_W, BC_BOX_H).lineWidth(0.7).stroke('#888888');
    doc.fontSize(6).font('Helvetica-Bold').fillColor(GRIS)
       .text('CLAVE DE ACCESO / N° DE AUTORIZACIÓN', RP_X, yR + BC_PAD, { width: RP_W, align: 'center', lineBreak: false });
    const bcY = yR + BC_PAD + BC_LABEL_H + BC_PAD;
    if (barcodeBuffer) doc.image(barcodeBuffer, RP_X + 2, bcY, { width: RP_W - 4, height: BC_H });
    doc.fontSize(5.5).font('Helvetica').fillColor(GRIS)
       .text(claveAcceso, RP_X + 2, bcY + BC_H + 2, { width: RP_W - 4, align: 'center', lineBreak: false });
    yR += BC_BOX_H + 4;

    y = Math.max(yL, yR) + 6;

    // ── DATOS DEL PROVEEDOR ──────────────────────────────────────────────────
    const PROV_H = 40;
    doc.rect(ML, y, W, PROV_H).lineWidth(0.5).stroke('#AAAAAA');
    doc.moveTo(ML, y + 20).lineTo(ML + W, y + 20).lineWidth(0.3).stroke('#CCCCCC');
    const COL_ID_W = W * 0.55;
    doc.moveTo(ML + COL_ID_W, y + 20).lineTo(ML + COL_ID_W, y + PROV_H).lineWidth(0.3).stroke('#CCCCCC');

    doc.fontSize(6).font('Helvetica-Bold').fillColor(GRIS)
       .text('PROVEEDOR (PERSONA NATURAL):', ML + 3, y + 3, { lineBreak: false });
    doc.fontSize(8).font('Helvetica').fillColor(NEGRO)
       .text(liq.razonSocialProveedor || '', ML + 3, y + 12, { width: W - 6, lineBreak: false });

    const fEm = liq.fechaEmision ? new Date(liq.fechaEmision).toLocaleDateString('es-EC') : '';
    doc.fontSize(6).font('Helvetica-Bold').fillColor(GRIS)
       .text('CÉDULA / PASAPORTE:', ML + 3, y + 23, { lineBreak: false });
    doc.fontSize(7.5).font('Helvetica').fillColor(NEGRO)
       .text(liq.identificacionProveedor || '', ML + 3, y + 32, { width: COL_ID_W - 6, lineBreak: false });
    doc.fontSize(6).font('Helvetica-Bold').fillColor(GRIS)
       .text('FECHA DE EMISIÓN:', ML + COL_ID_W + 3, y + 23, { lineBreak: false });
    doc.fontSize(7.5).font('Helvetica').fillColor(NEGRO)
       .text(fEm, ML + COL_ID_W + 3, y + 32, { lineBreak: false });
    y += PROV_H + 8;

    // ── TABLA DE DETALLES ──────────────────────────────────────────────────
    const HDR_H = 16;
    const COLS  = [
      { label: 'Cód.',        w: Math.floor(W * 0.08) },
      { label: 'Descripción', w: Math.floor(W * 0.35) },
      { label: 'Cant.',       w: Math.floor(W * 0.07) },
      { label: 'P. Unit.',    w: Math.floor(W * 0.12) },
      { label: 'Desc.',       w: Math.floor(W * 0.09) },
      { label: 'IVA%',        w: Math.floor(W * 0.07) },
      { label: 'Total',       w: Math.floor(W * 0.12) },
    ];
    const LAST_W = W - COLS.slice(0, -1).reduce((s, c) => s + c.w, 0);
    COLS[COLS.length - 1].w = LAST_W;

    // Encabezado tabla
    doc.rect(ML, y, W, HDR_H).fill(AZUL);
    let cx = ML;
    COLS.forEach(col => {
      doc.fontSize(6.5).font('Helvetica-Bold').fillColor('#FFFFFF')
         .text(col.label, cx + 2, y + 4, { width: col.w - 4, align: 'center', lineBreak: false });
      cx += col.w;
    });
    y += HDR_H;

    const ROW_H = 15;
    detalles.forEach((det, idx) => {
      const cant   = parseFloat(det.cantidad) || 0;
      const precio = parseFloat(det.precioUnitario) || 0;
      const desc   = Math.max(0, parseFloat(det.descuento) || 0);
      const ivaPct = parseInt(det.ivaPorcentaje) || 0;
      const total  = parseFloat(((cant * precio) - desc).toFixed(2));

      if (idx % 2 === 1) doc.rect(ML, y, W, ROW_H).fill(BG_ALT);

      const vals = [
        { v: det.codigoPrincipal || '-',         al: 'center' },
        { v: det.descripcion || '',               al: 'left'   },
        { v: cant.toFixed(2),                     al: 'right'  },
        { v: `$${fmtPrecioUnitario(precio)}`,     al: 'right'  },
        { v: `$${desc.toFixed(2)}`,               al: 'right'  },
        { v: `${ivaPct}%`,                        al: 'center' },
        { v: `$${total.toFixed(2)}`,              al: 'right'  },
      ];
      cx = ML;
      vals.forEach((v, vi) => {
        doc.fontSize(6.5).font('Helvetica').fillColor(NEGRO)
           .text(v.v, cx + 2, y + 4, { width: COLS[vi].w - 4, align: v.al, lineBreak: false });
        cx += COLS[vi].w;
      });
      doc.moveTo(ML, y + ROW_H).lineTo(ML + W, y + ROW_H).lineWidth(0.2).stroke('#DDDDDD');
      y += ROW_H;
    });

    y += 6;

    // ── TOTALES + PAGO ────────────────────────────────────────────────────
    const TOT_X = ML + W - 180;
    const TOT_W = 180;

    const subtotal0  = parseFloat(liq.subtotal0  || 0);
    const subtotal15 = parseFloat(liq.subtotal15 || 0);
    const totalIva   = parseFloat(liq.totalIva   || 0);
    const impTotal   = parseFloat(liq.importeTotal || 0);

    const totRows = [
      { label: 'SUBTOTAL 0%',         val: subtotal0  },
      { label: 'SUBTOTAL 15%',        val: subtotal15 },
      { label: 'IVA 15%',             val: totalIva   },
    ];

    let yTot = y;
    totRows.forEach(row => {
      doc.fontSize(7).font('Helvetica').fillColor(GRIS)
         .text(row.label + ':', TOT_X, yTot, { width: 100, align: 'right', lineBreak: false });
      doc.fontSize(7).font('Helvetica').fillColor(NEGRO)
         .text(`$${row.val.toFixed(2)}`, TOT_X + 105, yTot, { width: 70, align: 'right', lineBreak: false });
      yTot += 13;
    });

    // Total final (resaltado)
    yTot += 2;
    doc.rect(TOT_X - 4, yTot - 2, TOT_W + 4, 18).fill('#EEF3FB');
    doc.fontSize(9).font('Helvetica-Bold').fillColor(AZUL)
       .text('IMPORTE TOTAL:', TOT_X, yTot + 2, { width: 100, align: 'right', lineBreak: false });
    doc.fontSize(9).font('Helvetica-Bold').fillColor(AZUL)
       .text(`$${impTotal.toFixed(2)}`, TOT_X + 105, yTot + 2, { width: 70, align: 'right', lineBreak: false });
    yTot += 22;

    // Forma de pago
    if (pagos && pagos.length > 0) {
      doc.fontSize(6.5).font('Helvetica-Bold').fillColor(GRIS).text('FORMA DE PAGO:', ML, y + 2, { lineBreak: false });
      pagos.forEach((p, pi) => {
        doc.fontSize(6.5).font('Helvetica').fillColor(NEGRO)
           .text(`${p.formaPago}: $${parseFloat(p.total).toFixed(2)}`, ML, y + 14 + pi * 12, { lineBreak: false });
      });
    }

    y = Math.max(yTot, y + 40) + 6;

    // Observaciones
    if (liq.observaciones) {
      doc.fontSize(7).font('Helvetica-Bold').fillColor(GRIS).text('Observaciones: ', ML, y, { continued: true });
      doc.fontSize(7).font('Helvetica').fillColor(NEGRO).text(liq.observaciones, { lineBreak: false });
      y += 14;
    }

    y = _textoGranContribuyenteRide(doc, configSri, ML, y, GRIS);
    doc.fontSize(6.5).font('Helvetica').fillColor(GRIS)
       .text(`RUC Proveedor: ${RUC_PROVEEDOR_SISTEMA}`, ML, y, { lineBreak: false });
    y += 12;

    y += 6;
    doc.fontSize(6).font('Helvetica').fillColor('#888888')
       .text('Este documento es una Representación Impresa de un Comprobante Electrónico — SRI Ecuador', ML, y, { width: W, align: 'center' });

    doc.end();
    stream.on('finish', () => resolve(outputPath));
    stream.on('error', reject);
  });
}

// ─── GUÍA DE REMISIÓN ────────────────────────────────────────────────────────

/**
 * Genera el XML de una Guía de Remisión según esquema SRI v1.0.0 (tipo 06).
 *
 * @param {object} data
 *   claveAcceso, secuencial, fechaIniTransporte, fechaFinTransporte,
 *   dirPartida,
 *   rucTransportista, nombreTransportista, placaVehiculo,
 *   rucDestinatario, nombreDestinatario, dirDestinatario,
 *   motivoTraslado, docAduaneroUnico?,
 *   codDocSustento, numDocSustento, numAutDocSustento, fechaEmisionDocSustento,
 *   detalles: [{ codigoInterno?, descripcion, cantidad }],
 *   observaciones?
 * @param {object} config — configuracion_sri de la empresa
 * @returns {{ xml: string }}
 */
function generarXMLGuiaRemision(data, config) {
  const {
    claveAcceso, secuencial,
    fechaIniTransporte, fechaFinTransporte,
    dirPartida,
    rucTransportista, nombreTransportista, placaVehiculo,
    rucDestinatario,  nombreDestinatario,  dirDestinatario,
    motivoTraslado,   docAduaneroUnico,
    codDocSustento = '01',
    numDocSustento = '001-001-000000000',
    numAutDocSustento = '',
    fechaEmisionDocSustento,
    detalles = [],
    observaciones,
  } = data;

  const fmt = (d) => {
    const dt = d ? new Date(d) : new Date();
    return `${String(dt.getDate()).padStart(2,'0')}/${String(dt.getMonth()+1).padStart(2,'0')}/${dt.getFullYear()}`;
  };

  // Determinar tipo de identificación del transportista (04=RUC 13 dígitos, 05=cédula 10)
  const tipoIdTransportista = String(rucTransportista).replace(/\D/g,'').length === 13 ? '04' : '05';

  const root = create({ version: '1.0', encoding: 'UTF-8' })
    .ele('guiaRemision', { id: 'comprobante', version: '1.0.0' });

  // infoTributaria
  const infoTrib = root.ele('infoTributaria');
  infoTrib.ele('ambiente').txt(String(config.ambiente));
  infoTrib.ele('tipoEmision').txt('1');
  infoTrib.ele('razonSocial').txt(t(config.razonSocial));
  if (config.nombreComercial) infoTrib.ele('nombreComercial').txt(t(config.nombreComercial));
  infoTrib.ele('ruc').txt(config.ruc);
  infoTrib.ele('claveAcceso').txt(claveAcceso);
  infoTrib.ele('codDoc').txt(TIPO_COMPROBANTE.GUIA_REMISION);
  infoTrib.ele('estab').txt(String(config.establecimiento).padStart(3, '0'));
  infoTrib.ele('ptoEmi').txt(String(config.puntoEmision).padStart(3, '0'));
  infoTrib.ele('secuencial').txt(String(secuencial).padStart(9, '0'));
  infoTrib.ele('dirMatriz').txt(t(config.dirMatriz));
  if (config.contribuyenteRimpe) {
    infoTrib.ele('contribuyenteRimpe').txt(config.negocioPopular
      ? 'CONTRIBUYENTE NEGOCIO POPULAR - RÉGIMEN RIMPE'
      : 'CONTRIBUYENTE RÉGIMEN RIMPE');
  }

  // infoGuiaRemision
  const infoGR = root.ele('infoGuiaRemision');
  infoGR.ele('dirPartida').txt(t(dirPartida || config.dirMatriz));
  infoGR.ele('razonSocialTransportista').txt(t(nombreTransportista));
  infoGR.ele('tipoIdentificacionTransportista').txt(tipoIdTransportista);
  infoGR.ele('rucTransportista').txt(rucTransportista);
  infoGR.ele('obligadoContabilidad').txt(config.obligadoContabilidad ? 'SI' : 'NO');
  infoGR.ele('fechaIniTransporte').txt(fmt(fechaIniTransporte));
  infoGR.ele('fechaFinTransporte').txt(fmt(fechaFinTransporte));
  if (placaVehiculo) infoGR.ele('placa').txt(placaVehiculo);

  // destinatarios (mínimo 1)
  const destinatariosEle = root.ele('destinatarios');
  const dest = destinatariosEle.ele('destinatario');
  dest.ele('identificacionDestinatario').txt(rucDestinatario);
  dest.ele('razonSocialDestinatario').txt(t(nombreDestinatario));
  dest.ele('dirDestinatario').txt(t(dirDestinatario));
  dest.ele('motivoTraslado').txt(t(motivoTraslado));
  if (docAduaneroUnico) dest.ele('docAduaneroUnico').txt(docAduaneroUnico);
  dest.ele('codDocSustento').txt(codDocSustento);
  dest.ele('numDocSustento').txt(numDocSustento);
  dest.ele('numAutDocSustento').txt(numAutDocSustento || '');
  dest.ele('fechaEmisionDocSustento').txt(fmt(fechaEmisionDocSustento));

  // detalles del destinatario
  const detallesEle = dest.ele('detalles');
  (detalles.length > 0 ? detalles : [{ descripcion: 'Mercadería', cantidad: 1 }]).forEach(d => {
    const det = detallesEle.ele('detalle');
    if (d.codigoInterno) det.ele('codigoInterno').txt(String(d.codigoInterno));
    det.ele('descripcion').txt(t(d.descripcion || 'Artículo'));
    det.ele('cantidad').txt(parseFloat(d.cantidad || 1).toFixed(2));
  });

  // infoAdicional — observaciones + RUC proveedor
  _agregarInfoAdicional(root, observaciones ? [{ nombre: 'Observacion', valor: observaciones }] : []);

  return { xml: root.end({ prettyPrint: true }) };
}

// ─── Exports ──────────────────────────────────────────────────────────────────

module.exports = {
  construirEnlacePublicoFactura,
  calcularDigitoVerificador,
  generarClaveAcceso,
  formatearNumeroFactura,
  generarXMLFactura,
  generarXMLNotaCredito,
  generarXMLNotaDebito,
  generarXMLRetencion,
  generarXMLLiquidacionCompra,
  generarXMLGuiaRemision,
  firmarXML,
  enviarComprobanteSRI,
  autorizarComprobanteSRI,
  generarRIDEFactura,
  generarRIDENotaCredito,
  generarRIDENotaDebito,
  generarRIDERetencion,
  generarRIDELiquidacionCompra,
  generarReciboPOS,
  TIPO_COMPROBANTE,
  FORMAS_PAGO,
  VALID_SRI_FORMA_PAGO,
  resolverFormaPago,
  CODIGOS_RETENCION_RENTA,
  CODIGOS_RETENCION_IVA,
  VIGENCIA_CORTE_RETENCION_RENTA,
  IVA_CODIGO,
  IVA_TARIFA,
  parsearNotaCreditoRecibidaXml,
};
