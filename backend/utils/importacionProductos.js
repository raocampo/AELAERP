const XLSX = require('xlsx');
const { XMLParser } = require('fast-xml-parser');
const sri = require('./sri');
const { aplicarMovimientoInventario } = require('./inventario');
const { esErrorConectividad } = require('./colaSRI');

const XML_OPTIONS = {
  ignoreAttributes: false,
  trimValues: true,
  parseTagValue: false,
  cdataPropName: '__cdata',
};

const HEADERS = {
  codigoPrincipal: ['codigoprincipal', 'codigo', 'sku', 'item', 'codigoitem', 'codigoproducto'],
  codigoAuxiliar: ['codigoauxiliar', 'codigobarras', 'barras', 'barcode', 'barra', 'auxiliar'],
  nombre: ['nombre', 'descripcion', 'producto', 'detalle', 'nombreproducto'],
  precioUnitario: ['precioventa', 'preciodeventa', 'preciounitario', 'precio', 'pvp', 'venta'],
  costoUnitario: ['costounitario', 'costocompra', 'costo', 'preciocompra', 'preciodecompra'],
  tarifaIva: ['iva', 'tarifaiva', 'impuesto', 'porcentajeiva'],
  unidadMedida: ['unidadmedida', 'unidad', 'uom'],
  inventariable: ['inventariable', 'manejastock', 'controlastock', 'stock'],
  stockActual: ['stockactual', 'stock', 'existencia', 'cantidad'],
  stockMinimo: ['stockminimo', 'minimo', 'stockmin'],
  activo: ['activo', 'estado'],
  infoAdicional: ['infoadicional', 'observacion', 'observaciones', 'notas'],
};

function normalizarTexto(valor) {
  return String(valor || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toLowerCase();
}

function limpiarTexto(valor) {
  // Excel permite celdas de texto "envuelto" (Alt+Enter) que se ven como una
  // sola línea pero guardan un salto de línea real en el valor de la celda.
  // Sin normalizar esto, el nombre importado queda con \r\n embebido — el
  // SRI rechaza cualquier <descripcion> con salto de línea (error 35,
  // "ARCHIVO NO CUMPLE ESTRUCTURA XML") recién al facturar ese producto, no
  // al importarlo.
  return String(valor || '').replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim();
}

// ─── Clasificación best-effort: ¿esta línea de compra es mercadería para la
// reventa (inventario) o un servicio/gasto operativo? ──────────────────────
// Se usa SOLO como respaldo cuando el ítem no coincide con ningún producto ya
// existente en el catálogo de la empresa — el catálogo real (producto.inventariable)
// siempre tiene prioridad sobre esta heurística por texto (ver comprasInventario.js
// y utils/buzon.js). Sin esto, el parser de XML del SRI asumía TODO como
// inventariable por defecto, así que una factura de arriendo, internet o
// honorarios terminaba generando un asiento contra "Inventario Mercaderías".
const PALABRAS_CLAVE_GASTO = [
  'arriendo', 'alquiler', 'servicio basico', 'servicios basicos', 'agua potable',
  'energia electrica', 'planilla electrica', 'internet', 'telefonia', 'telefono',
  'celular', 'honorarios', 'asesoria', 'consultoria', 'auditoria', 'seguro',
  'comision', 'transporte', 'flete', 'mantenimiento', 'reparacion', 'publicidad',
  'marketing', 'capacitacion', 'curso', 'seminario', 'software', 'licencia',
  'suscripcion', 'combustible', 'gasolina', 'diesel', 'viatico', 'hospedaje',
  'alimentacion', 'impuesto', 'tasa', 'patente', 'permiso', 'limpieza',
  'seguridad', 'guardiania', 'notari', 'legalizacion', 'courier', 'envio',
  'encomienda', 'suministro de oficina', 'utiles de oficina', 'papeleria',
];

function normalizarDescripcionCompra(valor) {
  return String(valor || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

function pareceGastoOServicio(descripcion) {
  const texto = normalizarDescripcionCompra(descripcion);
  return PALABRAS_CLAVE_GASTO.some((clave) => texto.includes(clave));
}

function limpiarCodigo(valor) {
  return limpiarTexto(valor).toUpperCase();
}

function toNumber(valor, fallback = 0) {
  if (valor === null || valor === undefined || valor === '') return fallback;
  const normalizado = String(valor).replace(/,/g, '.').replace(/[^\d.-]/g, '');
  const numero = Number(normalizado);
  return Number.isFinite(numero) ? numero : fallback;
}

function toBoolean(valor, fallback = false) {
  if (typeof valor === 'boolean') return valor;
  const texto = normalizarTexto(valor);
  if (!texto) return fallback;
  if (['1', 'si', 'true', 'activo', 'yes', 'x'].includes(texto)) return true;
  if (['0', 'no', 'false', 'inactivo'].includes(texto)) return false;
  return fallback;
}

// Redondea un valor de tarifa IVA (de Excel o del campo <tarifa> de un XML)
// al valor real más cercano de la tabla vigente en Ecuador: 0/5/12/14/15.
// ANTES solo conocía 0/5/15 — cualquier tarifa 12% o 14% (ej. compras
// anteriores a abr-2024, cuando 12% era la tarifa general vigente) se
// "normalizaba" incorrectamente a 15%, inflando el IVA de compras
// históricas reales. Confirmado en producción: una compra real de
// 2023-02-01 con <tarifa>12</tarifa> explícito en el XML terminaba
// guardada como 15% en vez de 12%.
function normalizarTarifaIva(valor) {
  const numero = Math.round(toNumber(valor, 0));
  if (numero <= 0) return 0;
  if (numero <= 5) return 5;
  if (numero <= 13) return 12;
  if (numero === 14) return 14;
  return 15;
}

function obtenerValorFila(fila, aliases = []) {
  const entries = Object.entries(fila || {});
  for (const [key, value] of entries) {
    const normalizado = normalizarTexto(key);
    if (aliases.includes(normalizado)) return value;
  }
  return undefined;
}

function generarCodigoDesdeTexto(texto, index = 0) {
  const base = limpiarTexto(texto)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toUpperCase()
    .slice(0, 24);
  return base || `IMP-${String(index + 1).padStart(3, '0')}`;
}

// Detecta un c\u00f3digo pegado/tipeado como texto que qued\u00f3 en notaci\u00f3n
// cient\u00edfica (ej. "7.80223E+12") \u2014 t\u00edpicamente un barcode copiado desde una
// celda de Excel sin formato de Texto. A diferencia del import de Excel
// (leerFilasDesdeExcel), ac\u00e1 ya no hay un valor num\u00e9rico crudo de respaldo
// disponible \u2014 el texto ya lleg\u00f3 truncado \u2014 as\u00ed que solo se puede detectar y
// evitar guardarlo, no reconstruirlo.
const RE_NOTACION_CIENTIFICA = /^-?\d+(\.\d+)?[eE][+-]?\d+$/;

function pareceNotacionCientifica(valor) {
  return typeof valor === 'string' && RE_NOTACION_CIENTIFICA.test(valor.trim());
}

function mapearFilaProducto(fila, index = 0) {
  const codigoPrincipal = limpiarCodigo(
    obtenerValorFila(fila, HEADERS.codigoPrincipal)
    || obtenerValorFila(fila, HEADERS.codigoAuxiliar)
    || generarCodigoDesdeTexto(obtenerValorFila(fila, HEADERS.nombre), index)
  );
  const nombre = limpiarTexto(obtenerValorFila(fila, HEADERS.nombre));

  if (!codigoPrincipal || !nombre) return null;

  return {
    codigoPrincipal,
    codigoAuxiliar: limpiarTexto(obtenerValorFila(fila, HEADERS.codigoAuxiliar)) || null,
    nombre,
    precioUnitario: toNumber(obtenerValorFila(fila, HEADERS.precioUnitario), 0),
    costoUnitario: toNumber(obtenerValorFila(fila, HEADERS.costoUnitario), 0),
    tarifaIva: normalizarTarifaIva(obtenerValorFila(fila, HEADERS.tarifaIva)),
    unidadMedida: limpiarTexto(obtenerValorFila(fila, HEADERS.unidadMedida)) || 'UND',
    inventariable: toBoolean(obtenerValorFila(fila, HEADERS.inventariable), false),
    stockActual: toNumber(obtenerValorFila(fila, HEADERS.stockActual), 0),
    stockMinimo: toNumber(obtenerValorFila(fila, HEADERS.stockMinimo), 0),
    activo: toBoolean(obtenerValorFila(fila, HEADERS.activo), true),
    infoAdicional: limpiarTexto(obtenerValorFila(fila, HEADERS.infoAdicional)) || null,
  };
}

function crearPlantillaProductosXlsx() {
  const filas = [
    {
      codigoPrincipal: 'P001',
      codigoAuxiliar: '7501234567890',
      nombre: 'Paracetamol 500 mg',
      precioVenta: 2.5,
      costoUnitario: 1.8,
      iva: 0,
      unidad: 'UND',
      inventariable: 'SI',
      stockActual: 25,
      stockMinimo: 5,
      activo: 'SI',
      infoAdicional: 'Ejemplo importado desde plantilla AELA',
    },
    {
      codigoPrincipal: 'SERV001',
      codigoAuxiliar: '',
      nombre: 'Consulta general',
      precioVenta: 20,
      costoUnitario: 0,
      iva: 15,
      unidad: 'UND',
      inventariable: 'NO',
      stockActual: 0,
      stockMinimo: 0,
      activo: 'SI',
      infoAdicional: 'Servicio',
    },
  ];

  const ws = XLSX.utils.json_to_sheet(filas);
  ws['!cols'] = [
    { wch: 18 }, { wch: 18 }, { wch: 32 }, { wch: 14 }, { wch: 14 }, { wch: 10 },
    { wch: 12 }, { wch: 14 }, { wch: 12 }, { wch: 12 }, { wch: 10 }, { wch: 32 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Productos');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

// Mismos encabezados que crearPlantillaProductosXlsx() — el archivo exportado
// se puede editar y volver a subir directo por Importación sin tocar columnas.
function crearExportacionProductosXlsx(productos = []) {
  const filas = productos.map((p) => ({
    codigoPrincipal: p.codigoPrincipal,
    codigoAuxiliar: p.codigoAuxiliar || '',
    nombre: p.nombre,
    precioVenta: Number(p.precioUnitario || 0),
    costoUnitario: Number(p.costoUnitario || 0),
    iva: Number(p.tarifaIva || 0),
    unidad: p.unidadMedida || 'UND',
    inventariable: p.inventariable ? 'SI' : 'NO',
    stockActual: Number(p.stockActual || 0),
    stockMinimo: Number(p.stockMinimo || 0),
    activo: p.activo ? 'SI' : 'NO',
    infoAdicional: p.infoAdicional || '',
  }));

  const ws = XLSX.utils.json_to_sheet(filas);
  ws['!cols'] = [
    { wch: 18 }, { wch: 18 }, { wch: 32 }, { wch: 14 }, { wch: 14 }, { wch: 10 },
    { wch: 12 }, { wch: 14 }, { wch: 12 }, { wch: 12 }, { wch: 10 }, { wch: 32 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Productos');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

// Excel formatea la celda para mostrarla (ej. redondea el precio a 2
// decimales, o muestra un código de barras largo en notación científica
// "7.80223E+12"), pero el valor guardado internamente conserva precisión
// completa. Usar el texto formateado (raw:false) como fuente pierde esa
// precisión en dos frentes reales:
//   - Precios: el archivo trae el precio sin IVA calculado por fórmula (ej.
//     0.4347826086956522, resultado de desglosar un PVP de 0.50 al 15%) —
//     si se guarda el "0.43" que Excel muestra, el IVA hacia adelante ya no
//     cierra (0.43 × 1.15 = 0.49, nunca vuelve a 0.50 en el POS).
//   - Códigos: un EAN-13 sin formato de Texto se muestra truncado en
//     notación científica y se pierden los últimos dígitos.
// Por eso se prefiere siempre el valor numérico crudo cuando la celda es un
// número real — el redondeo final a la precisión que corresponda (4
// decimales en precio/costo, ver schema.prisma) lo aplica la columna
// Decimal de la base de datos al guardar. Las celdas de texto (nombre,
// "SI"/"NO", códigos sin formato numérico) no se tocan: raw:true y
// raw:false devuelven lo mismo para ellas.
function leerFilasDesdeExcel(buffer) {
  const wb = XLSX.read(buffer, { type: 'buffer' });
  const hoja = wb.SheetNames[0];
  if (!hoja) return [];

  const sheet = wb.Sheets[hoja];
  const filasFormateadas = XLSX.utils.sheet_to_json(sheet, { defval: '', raw: false });
  const filasCrudas = XLSX.utils.sheet_to_json(sheet, { defval: '', raw: true });

  return filasFormateadas.map((fila, index) => {
    const filaCruda = filasCrudas[index] || {};
    const combinada = { ...fila };
    for (const key of Object.keys(combinada)) {
      const crudo = filaCruda[key];
      if (typeof crudo === 'number' && Number.isFinite(crudo)) {
        combinada[key] = crudo;
      }
    }
    return combinada;
  });
}

function ensureArray(valor) {
  if (!valor) return [];
  return Array.isArray(valor) ? valor : [valor];
}

function extraerXmlPrincipal(xmlString) {
  const xml = String(xmlString || '').trim();
  const cdataMatch = xml.match(/<comprobante><!\[CDATA\[([\s\S]*?)\]\]><\/comprobante>/i);
  if (cdataMatch?.[1]) return cdataMatch[1];

  const parser = new XMLParser(XML_OPTIONS);
  try {
    const parsed = parser.parse(xml);
    const comprobante = parsed?.autorizacion?.comprobante?.__cdata
      || parsed?.autorizacion?.comprobante
      || parsed?.respuestaAutorizacionComprobante?.autorizaciones?.autorizacion?.comprobante?.__cdata
      || parsed?.respuestaAutorizacionComprobante?.autorizaciones?.autorizacion?.comprobante;
    return typeof comprobante === 'string' && comprobante.trim() ? comprobante : xml;
  } catch {
    return xml;
  }
}

// Código de porcentaje IVA del SRI (tabla 17, ficha técnica v2.26) — MISMA
// tabla ya verificada en utils/sri.js (IVA_CODIGO, usada para generar el XML
// saliente): 0%→'0', 5%→'5', 12%→'2', 15%→'4', No Objeto→'6', Exento→'7'.
// Se agregan acá los códigos históricos '1' (12%, previo a 2%) y '3' (14%,
// vigente 2016-2019) que solo pueden aparecer en XMLs recibidos antiguos —
// sri.js no los necesita porque nunca los genera hacia afuera.
// Esta función ANTES tenía una tabla propia, distinta e incorrecta (código
// '4' lo trataba como "No objeto" en vez de 15%, sin código para Exento, y
// "15%(servicios)"/"5%(bienes)" en códigos '6'/'7'/'8' que no corresponden a
// ningún IVA real) — cualquier detalle 5%, 12%, No Objeto o Exento de una
// compra importada por XML (Buzón SRI) quedaba mal clasificado.
// '8' = 8%: tarifa reducida de feriados turísticos (restaurantes/hoteles). Antes
// no existía y normalizarTarifaIva(8) la redondeaba a 12%.
const CODIGO_A_TARIFA = { '0': 0, '1': 12, '2': 12, '3': 14, '4': 15, '5': 5, '6': 6, '7': 7, '8': 8 };

// Devuelve la tarifa IVA del detalle usando el mismo sentinel numérico que
// el resto del sistema: 0/5/12/15 para tarifas reales, 6 para No Objeto de
// IVA y 7 para Exento de IVA (igual que productos_servicios.tarifaIva y
// utils/sri.js IVA_CODIGO).
function extraerTarifaIvaDetalle(impuesto) {
  if (!impuesto) return 0;
  const codigo = String(impuesto.codigoPorcentaje || impuesto.porcentajeCodigo || '').trim();
  // No Objeto (6) y Exento (7) no son un "% de tarifa" — el campo <tarifa>
  // del XML puede venir en 0 para ambos, así que el código manda primero.
  if (codigo === '6') return 6;
  if (codigo === '7') return 7;
  if (codigo === '8') return 8;

  const tarifa = toNumber(impuesto.tarifa, NaN);
  if (Number.isFinite(tarifa)) return Math.round(tarifa) === 8 ? 8 : normalizarTarifaIva(tarifa);

  return CODIGO_A_TARIFA[codigo] ?? 0;
}

// Un <detalle> puede traer varios <impuesto>: IVA (codigo 2), ICE (codigo 3)
// e IRBPNR — botellas plásticas (codigo 5). Antes se tomaba SIEMPRE el
// primero como si fuera el IVA: en facturas de bebidas (Tesalia, Pepsi, etc.)
// el primero es el ICE con <tarifa>10.00</tarifa>, que normalizarTarifaIva
// redondeaba a "12%" — las líneas salían con IVA 12% inexistente y la compra
// quedaba sin IVA 15%, sin ICE y sin IRBPNR (total menor al real).
function impuestosDelDetalle(detalle) {
  return ensureArray(detalle?.impuestos?.impuesto).filter(Boolean);
}

function obtenerImpuestoDetalle(detalle) {
  const impuestos = impuestosDelDetalle(detalle);
  const iva = impuestos.find((i) => String(i.codigo ?? '').trim() === '2');
  if (iva) return iva;
  // XMLs sin <codigo> (muy antiguos/manuales): se mantiene el criterio previo.
  // Si todos traen código y ninguno es IVA, la línea no tiene IVA.
  const sinCodigo = impuestos.find((i) => String(i.codigo ?? '').trim() === '');
  return sinCodigo || null;
}

// Suma el <valor> de los impuestos del detalle con ese código SRI (3=ICE, 5=IRBPNR)
function valorImpuestoDetalle(detalle, codigo) {
  return impuestosDelDetalle(detalle)
    .filter((i) => String(i.codigo ?? '').trim() === codigo)
    .reduce((s, i) => s + toNumber(i.valor, 0), 0);
}

function parsearProductosDesdeXmlFactura(xmlString, margenUtilidad = 0) {
  const parser = new XMLParser(XML_OPTIONS);
  const xmlPrincipal = extraerXmlPrincipal(xmlString);
  const parsed = parser.parse(xmlPrincipal);
  const factura = parsed?.factura || parsed?.notaCredito || parsed?.liquidacionCompra || parsed;
  const detalles = ensureArray(factura?.detalles?.detalle);
  const margen = Number(margenUtilidad) || 0;

  return detalles.map((detalle, index) => {
    const impuesto = obtenerImpuestoDetalle(detalle);
    // costoUnitario = precio del proveedor (lo que pagamos al proveedor)
    const costoUnitario = toNumber(detalle.precioUnitario, 0);
    // precioUnitario (precio de venta al cliente) = costo * (1 + margen/100), 0 si no hay margen
    const precioUnitario = margen > 0
      ? Number((costoUnitario * (1 + margen / 100)).toFixed(4))
      : 0;
    return {
      codigoPrincipal: limpiarCodigo(detalle.codigoPrincipal || generarCodigoDesdeTexto(detalle.descripcion, index)),
      codigoAuxiliar: limpiarTexto(detalle.codigoAuxiliar || '') || null,
      nombre: limpiarTexto(detalle.descripcion || `ITEM ${index + 1}`),
      precioUnitario,                           // precio de venta calculado con margen
      costoUnitario,                            // precio de compra (del XML proveedor)
      tarifaIva: extraerTarifaIvaDetalle(impuesto),
      unidadMedida: limpiarTexto(detalle.unidadMedida || 'UND') || 'UND',
      inventariable: true,
      stockActual: toNumber(detalle.cantidad, 0),
      stockMinimo: 0,
      activo: true,
      infoAdicional: 'Importado desde XML de compra',
    };
  }).filter((item) => item.codigoPrincipal && item.nombre);
}

function detectarTipoIdentificacion(identificacion) {
  const limpio = limpiarTexto(identificacion).replace(/\D/g, '');
  if (limpio.length === 13) return '04';
  if (limpio.length === 10) return '05';
  return '06';
}

function parsearFechaDocumento(valor) {
  const texto = limpiarTexto(valor);
  if (!texto) return null;

  const match = texto.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (match) {
    const [, dd, mm, yyyy] = match;
    return new Date(`${yyyy}-${mm}-${dd}T00:00:00`);
  }

  const date = new Date(texto);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatearNumeroComprobante(estab, ptoEmi, secuencial) {
  if (!estab || !ptoEmi || !secuencial) return '';
  return `${String(estab).padStart(3, '0')}-${String(ptoEmi).padStart(3, '0')}-${String(secuencial).padStart(9, '0')}`;
}

function extraerAutorizacion(xmlString) {
  const parser = new XMLParser(XML_OPTIONS);
  try {
    const parsed = parser.parse(String(xmlString || '').trim());
    const autorizacion = parsed?.autorizacion
      || ensureArray(parsed?.respuestaAutorizacionComprobante?.autorizaciones?.autorizacion)[0]
      || null;

    return {
      numeroAutorizacion: limpiarTexto(autorizacion?.numeroAutorizacion || ''),
      fechaAutorizacion: limpiarTexto(autorizacion?.fechaAutorizacion || ''),
      ambiente: limpiarTexto(autorizacion?.ambiente || ''),
      estado: limpiarTexto(autorizacion?.estado || ''),
    };
  } catch {
    return {
      numeroAutorizacion: '',
      fechaAutorizacion: '',
      ambiente: '',
      estado: '',
    };
  }
}

function parsearFacturaCompraDesdeXml(xmlString) {
  const parser = new XMLParser(XML_OPTIONS);
  const autorizacion = extraerAutorizacion(xmlString);
  const xmlPrincipal = extraerXmlPrincipal(xmlString);
  const parsed = parser.parse(xmlPrincipal);
  const factura = parsed?.factura || parsed?.liquidacionCompra || parsed;
  const infoTrib = factura?.infoTributaria || factura?.infoTrib || {};
  const infoFactura = factura?.infoFactura || factura?.infoLiquidacionCompra || {};
  const detallesXml = ensureArray(factura?.detalles?.detalle);

  const detalles = detallesXml.map((detalle, index) => {
    const impuesto = obtenerImpuestoDetalle(detalle);
    const cantidad = toNumber(detalle.cantidad, 0);
    const precioUnitario = toNumber(detalle.precioUnitario, 0);
    const descuento = toNumber(detalle.descuento, 0);
    const precioTotalSinImpuesto = toNumber(detalle.precioTotalSinImpuesto, (cantidad * precioUnitario) - descuento);
    const porcentajeIva = extraerTarifaIvaDetalle(impuesto);
    // No Objeto (6) y Exento (7) son sentinels, no un % real — nunca generan
    // IVA aunque porcentajeIva > 0.
    const esTarifaReal = porcentajeIva > 0 && porcentajeIva !== 6 && porcentajeIva !== 7;
    // IVA real del XML (su base incluye el ICE, por eso no es subtotal × %)
    const valorIva = esTarifaReal ? toNumber(impuesto?.valor, precioTotalSinImpuesto * (porcentajeIva / 100)) : 0;
    const valorIce = valorImpuestoDetalle(detalle, '3');
    const valorIrbpnr = valorImpuestoDetalle(detalle, '5');
    const totalLinea = precioTotalSinImpuesto + valorIva + valorIce + valorIrbpnr;

    return {
      codigoPrincipal: limpiarCodigo(detalle.codigoPrincipal || generarCodigoDesdeTexto(detalle.descripcion, index)),
      codigoAuxiliar: limpiarTexto(detalle.codigoAuxiliar || '') || null,
      descripcion: limpiarTexto(detalle.descripcion || `ITEM ${index + 1}`),
      cantidad,
      precioUnitario,
      porcentajeIva,
      descuento,
      subtotal: Number(precioTotalSinImpuesto.toFixed(2)),
      totalIva: Number(valorIva.toFixed(2)),
      ...(valorIce > 0 ? { valorIce: Number(valorIce.toFixed(2)) } : {}),
      ...(valorIrbpnr > 0 ? { valorIrbpnr: Number(valorIrbpnr.toFixed(2)) } : {}),
      total: Number(totalLinea.toFixed(2)),
      // Best-effort: si la descripción es claramente un servicio/gasto (arriendo,
      // internet, honorarios, etc.) no se marca inventariable. El llamador (ver
      // utils/buzon.js) todavía puede sobreescribir esto con el dato real del
      // catálogo si el ítem coincide con un producto ya existente.
      inventariable: !pareceGastoOServicio(detalle.descripcion),
    };
  }).filter((item) => item.descripcion && item.cantidad > 0);

  // Mismo criterio de clasificación por tarifa/sentinel ya usado en
  // routes/compras.js (importación manual por Excel y creación con
  // detalle) — No Objeto y Exento primero (no son un % real), luego 5/12/15,
  // el resto a 0%.
  const totales = detalles.reduce((acc, item) => {
    const subtotal = toNumber(item.subtotal, 0);
    const descuento = toNumber(item.descuento, 0);
    const pct = item.porcentajeIva;
    const esTarifaReal = pct > 0 && pct !== 6 && pct !== 7;
    const iva = esTarifaReal ? toNumber(item.totalIva, subtotal * (pct / 100)) : 0;
    const ice = toNumber(item.valorIce, 0);
    const irbpnr = toNumber(item.valorIrbpnr, 0);

    if (pct === 6)          acc.subtotalNoObjeto += subtotal;
    else if (pct === 7)     acc.subtotalExento += subtotal;
    else if (pct === 5)     acc.subtotal5  += subtotal;
    else if (pct === 8)     acc.subtotal8 += subtotal;
    else if (pct === 12 || pct === 14) acc.subtotal12 += subtotal; // otras tarifas gravadas
    else if (pct > 0)       acc.subtotal15 += subtotal;
    else                    acc.subtotal0  += subtotal;

    acc.totalDescuento += descuento;
    acc.totalIva += iva;
    acc.valorIce += ice;
    acc.valorIrbpnr += irbpnr;
    return acc;
  }, {
    valorIce: 0,
    valorIrbpnr: 0,
    subtotal0: 0,
    subtotal5: 0,
    subtotal8: 0,
    subtotal12: 0,
    subtotal15: 0,
    subtotalNoObjeto: 0,
    subtotalExento: 0,
    totalDescuento: 0,
    totalIva: 0,
  });

  // Totales oficiales de la cabecera (<totalConImpuestos>): son los que el SRI
  // cruza en el ATS. La suma por línea puede diferir 1-2 centavos por
  // redondeo del emisor; si la cabecera trae el impuesto, manda la cabecera.
  const totalesCabecera = ensureArray(infoFactura?.totalConImpuestos?.totalImpuesto).filter(Boolean);
  const sumaCabecera = (codigo) => {
    const items = totalesCabecera.filter((i) => String(i.codigo ?? '').trim() === codigo);
    return items.length ? items.reduce((acc, i) => acc + toNumber(i.valor, 0), 0) : null;
  };
  const clavesBase = { 0: 'subtotal0', 5: 'subtotal5', 6: 'subtotalNoObjeto', 7: 'subtotalExento', 8: 'subtotal8', 12: 'subtotal12', 14: 'subtotal12', 15: 'subtotal15' };
  const basesCabecera = {};
  for (const impuesto of totalesCabecera) {
    if (String(impuesto.codigo) !== '2') continue;
    const base = toNumber(impuesto.baseImponible, NaN);
    if (!Number.isFinite(base)) continue;
    const clave = clavesBase[extraerTarifaIvaDetalle(impuesto)];
    basesCabecera[clave] = (basesCabecera[clave] || 0) + base;
  }
  const ivaCabecera = sumaCabecera('2');
  const iceCabecera = sumaCabecera('3');
  const irbpnrCabecera = sumaCabecera('5');
  if (ivaCabecera !== null) totales.totalIva = ivaCabecera;
  if (iceCabecera !== null) totales.valorIce = iceCabecera;
  if (irbpnrCabecera !== null) totales.valorIrbpnr = irbpnrCabecera;

  // Con ICE, la base del IVA puede incluir ese impuesto.
  if (!totales.valorIce) Object.assign(totales, basesCabecera);
  totales.totalDescuento = toNumber(infoFactura.totalDescuento, totales.totalDescuento);
  const baseTotal = [...new Set(Object.values(clavesBase))]
    .reduce((suma, clave) => suma + totales[clave], 0);
  totales.importeTotal = toNumber(infoFactura.importeTotal,
    toNumber(infoFactura.totalSinImpuestos, baseTotal) + totales.totalIva +
    totales.valorIce + totales.valorIrbpnr + toNumber(infoFactura.propina, 0));

  const pagos = ensureArray(infoFactura?.pagos?.pago).map((pago) => ({
    formaPago: limpiarTexto(pago.formaPago || pago.codigo || '20') || '20',
    total: Number(toNumber(pago.total, 0).toFixed(2)),
    plazo: pago.plazo ? toNumber(pago.plazo, 0) : null,
    unidadTiempo: limpiarTexto(pago.unidadTiempo || '') || null,
  })).filter((pago) => pago.total > 0);

  return {
    proveedor: {
      tipoIdentificacionProveedor: detectarTipoIdentificacion(infoTrib.ruc || infoFactura.identificacionProveedor || ''),
      identificacionProveedor: limpiarTexto(infoTrib.ruc || infoFactura.identificacionProveedor || ''),
      razonSocialProveedor: limpiarTexto(infoTrib.razonSocial || infoFactura.razonSocialProveedor || ''),
      nombreComercialProveedor: limpiarTexto(infoTrib.nombreComercial || '') || null,
      direccionProveedor: limpiarTexto(infoFactura.dirEstablecimiento || infoTrib.dirMatriz || '') || null,
    },
    comprobante: {
      numeroFactura: formatearNumeroComprobante(infoTrib.estab, infoTrib.ptoEmi, infoTrib.secuencial),
      numeroAutorizacion: autorizacion.numeroAutorizacion || null,
      claveAcceso: limpiarTexto(infoTrib.claveAcceso || '') || null,
      fechaEmision: parsearFechaDocumento(infoFactura.fechaEmision),
      ambiente: autorizacion.ambiente || null,
      estado: autorizacion.estado || null,
    },
    detalles,
    pagos: pagos.length > 0 ? pagos : [{ formaPago: '20', total: Number(totales.importeTotal.toFixed(2)) }],
    totales: {
      subtotal0: Number(totales.subtotal0.toFixed(2)),
      subtotal5: Number(totales.subtotal5.toFixed(2)),
      subtotal8: Number((totales.subtotal8 || 0).toFixed(2)),
      subtotal12: Number(totales.subtotal12.toFixed(2)),
      subtotal15: Number(totales.subtotal15.toFixed(2)),
      subtotalNoObjeto: Number(totales.subtotalNoObjeto.toFixed(2)),
      subtotalExento: Number(totales.subtotalExento.toFixed(2)),
      totalDescuento: Number(totales.totalDescuento.toFixed(2)),
      totalIva: Number(totales.totalIva.toFixed(2)),
      valorIce: Number(totales.valorIce.toFixed(2)),
      valorIrbpnr: Number(totales.valorIrbpnr.toFixed(2)),
      importeTotal: Number(totales.importeTotal.toFixed(2)),
    },
    xmlOrigen: xmlPrincipal,
  };
}

const esperar = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// El WS de autorización del SRI falla de forma intermitente con una
// redirección HTTP (302 a una IP cruda) o HTML en vez de SOAP — problema de
// SU infraestructura, no del comprobante (ver soapRequest en utils/sri.js).
// Reproducido en vivo 2026-09-29: la misma clave real dio 302 en un intento
// y respondió bien 30s después. Antes, un solo fallo transitorio en el
// ambiente de producción hacía caer directo al de pruebas (que NUNCA va a
// encontrar un comprobante real) y el usuario veía "no encontrado" — cuando
// en realidad el SRI solo tuvo un tropiezo momentáneo.
//
// Subido de 1 a 2 reintentos el 2026-09-30: un lote real (26 claves) volvió
// a fallar masivo (21/26) el mismo día que se desplegó el fix de 1
// reintento — sondeando el WS real en vivo (sin pasar por nuestro código)
// se confirmó que el 302 es intermitente pero MÁS frecuente/sostenido de lo
// que un solo reintento a 1.5s alcanza a cubrir (7 sondeos en 30s, 1 de
// ellos ya en 302 pese a que la mayoría respondía sano) — exactamente el
// caso ya anticipado en la sesión anterior ("si el usuario sigue viendo
// fallos masivos, subir a 2 reintentos"). Solo para errores clasificados
// como conectividad (esErrorConectividad, mismo criterio que ya usa la cola
// de envío de facturas) — un rechazo real del SRI nunca entra a este loop.
const REINTENTOS_SRI_MS = [1500, 3000];

async function _autorizarConReintento(clave, ambiente) {
  let ultimoError;
  for (let intento = 0; intento <= REINTENTOS_SRI_MS.length; intento++) {
    try {
      return await sri.autorizarComprobanteSRI(clave, ambiente);
    } catch (err) {
      if (!esErrorConectividad(err)) throw err;
      ultimoError = err;
      if (intento < REINTENTOS_SRI_MS.length) await esperar(REINTENTOS_SRI_MS[intento]);
    }
  }
  throw ultimoError;
}

async function obtenerXmlDesdeAutorizacion(claveAcceso) {
  const clave = limpiarTexto(claveAcceso);
  if (!clave) throw new Error('La autorización o clave de acceso es requerida');

  const ambientes = [2, 1]; // 2=producción primero, 1=pruebas como fallback
  let ultimoError  = null;
  let sriMensajes  = [];
  let sriEstado    = null;

  for (const ambiente of ambientes) {
    try {
      const respuesta = await _autorizarConReintento(clave, ambiente);

      if (respuesta?.xmlAutorizado) {
        return {
          ambiente,
          numeroAutorizacion: respuesta.numeroAutorizacion || clave,
          xml: respuesta.xmlAutorizado,
        };
      }

      // SRI respondió pero sin XML — guardar contexto para el error
      if (respuesta?.estado) sriEstado = respuesta.estado;
      if (respuesta?.mensajes?.length) sriMensajes = respuesta.mensajes;
    } catch (err) {
      ultimoError = err;
    }
  }

  // sriMensajes es un array de objetos { identificador, mensaje, tipo, informacionAdicional }
  // (ver sri.js autorizarComprobanteSRI) — no strings. Extraer el texto legible antes de unir.
  // informacionAdicional suele traer la razón real (ej. "fecha de emisión fuera del rango
  // permitido" para documentos antiguos) cuando "mensaje" es un código genérico.
  const textosMensajes = sriMensajes
    .map((m) => {
      if (typeof m === 'string') return m;
      const base = m?.mensaje || m?.identificador || '';
      return m?.informacionAdicional ? `${base} (${m.informacionAdicional})` : base;
    })
    .filter(Boolean);

  // Construir mensaje de error con el máximo contexto posible
  let detalle = '';
  if (textosMensajes.length > 0) {
    detalle = ` — ${textosMensajes.join('; ')}`;
  } else if (sriEstado && sriEstado !== 'NO_AUTORIZADO') {
    detalle = ` — estado SRI: ${sriEstado}`;
  } else if (ultimoError) {
    detalle = ` — ${ultimoError.message}`;
  }

  const error = new Error(
    textosMensajes.length > 0
      ? `SRI: ${textosMensajes.join('; ')}`
      : `Comprobante no encontrado en el SRI${detalle}. Verifique que la clave sea correcta y que el portal esté disponible.`
  );
  // sriEstado === null significa que NINGÚN ambiente devolvió una respuesta
  // real (ni encontrado ni "no autorizado") — el SRI nunca contestó de
  // verdad, así que es un problema de conectividad, no un comprobante
  // inexistente. Si sriEstado tiene algo (aunque sea 'NO_AUTORIZADO'), el
  // SRI SÍ respondió — el mensaje puede mencionar "SRI"/"disponible" de
  // pura casualidad y no debe disparar el aviso de servicio caído (antes se
  // detectaba con una regex sobre el texto del mensaje, que confundía
  // ambos casos — ver GET /buzon/consultar).
  error.esProblemaConectividadSri = !sriEstado && !!ultimoError && esErrorConectividad(ultimoError);
  throw error;
}

function normalizarNombreComparacion(nombre) {
  return String(nombre || '').trim().toUpperCase().replace(/\s+/g, ' ');
}

// Cuando el mismo código aparece en varias filas del archivo con nombres
// DISTINTOS (ej. varias tarjetas prepago sin barcode real, todas anotadas
// con el mismo código placeholder), son productos distintos que el usuario
// no quiere perder — se les asigna un código único (`${codigo}-2`,
// `${codigo}-3`, ...) conservando el original en la primera aparición. Si
// el nombre se repite igual, se asume que es el mismo producto duplicado
// en el archivo y se deja tal cual (gana la última fila, igual que antes).
// Muta `productos` en el lugar; devuelve el detalle de lo renombrado para
// que quede visible en el resumen de la importación.
function desambiguarCodigosDuplicados(productos) {
  const codigosUsados = new Set(productos.map((p) => p?.codigoPrincipal).filter(Boolean));
  const gruposPorCodigo = new Map();
  productos.forEach((item, index) => {
    if (!item?.codigoPrincipal) return;
    const grupo = gruposPorCodigo.get(item.codigoPrincipal) || [];
    grupo.push(index);
    gruposPorCodigo.set(item.codigoPrincipal, grupo);
  });

  const desambiguados = [];

  for (const [codigo, indices] of gruposPorCodigo) {
    if (indices.length <= 1) continue;

    const nombresDistintos = new Set(indices.map((i) => normalizarNombreComparacion(productos[i].nombre)));
    if (nombresDistintos.size <= 1) continue;

    indices.slice(1).forEach((index) => {
      let sufijo = 2;
      let nuevoCodigo = `${codigo}-${sufijo}`;
      while (codigosUsados.has(nuevoCodigo)) {
        sufijo += 1;
        nuevoCodigo = `${codigo}-${sufijo}`;
      }
      codigosUsados.add(nuevoCodigo);
      desambiguados.push({ codigoOriginal: codigo, codigoNuevo: nuevoCodigo, nombre: productos[index].nombre });
      productos[index] = { ...productos[index], codigoPrincipal: nuevoCodigo };
    });
  }

  return desambiguados;
}

async function importarProductos({
  tx,
  empresaId,
  usuarioId = null,
  productos = [],
  registrarEntradaInventario = false,
  origen = 'manual',
}) {
  const codigosDesambiguados = desambiguarCodigosDuplicados(productos);

  const resumen = {
    creados: 0,
    actualizados: 0,
    omitidos: 0,
    movimientos: 0,
    codigosDesambiguados,
    items: [],
  };

  for (const item of productos) {
    if (!item?.codigoPrincipal || !item?.nombre) {
      resumen.omitidos += 1;
      continue;
    }

    const existente = await tx.productos_servicios.findFirst({
      where: { empresaId, codigoPrincipal: item.codigoPrincipal },
    });

    const dataBase = {
      empresaId,
      codigoPrincipal: item.codigoPrincipal,
      codigoAuxiliar: item.codigoAuxiliar || null,
      nombre: item.nombre,
      precioUnitario: Number(item.precioUnitario || 0),
      costoUnitario: Number(item.costoUnitario || 0),
      tarifaIva: Number(item.tarifaIva || 0),
      unidadMedida: item.unidadMedida || 'UND',
      inventariable: Boolean(item.inventariable),
      stockMinimo: Number(item.stockMinimo || 0),
      activo: item.activo !== false,
      infoAdicional: item.infoAdicional || null,
    };

    let producto;
    const stockObjetivo = Number(item.stockActual || 0);

    if (existente) {
      producto = await tx.productos_servicios.update({
        where: { id: existente.id },
        data: {
          ...dataBase,
          ...(!registrarEntradaInventario ? { stockActual: stockObjetivo } : {}),
        },
      });
      resumen.actualizados += 1;
    } else {
      producto = await tx.productos_servicios.create({
        data: {
          ...dataBase,
          stockActual: registrarEntradaInventario ? 0 : stockObjetivo,
        },
      });
      resumen.creados += 1;
    }

    if (registrarEntradaInventario && dataBase.inventariable && stockObjetivo !== 0) {
      const stockAnterior = existente ? Number(existente.stockActual || 0) : 0;
      const delta = Number((stockObjetivo - stockAnterior).toFixed(3));

      if (delta !== 0) {
        const tipo = delta > 0 ? 'ENTRADA' : 'AJUSTE_NEGATIVO';
        const movimientoResultado = await aplicarMovimientoInventario({
          tx,
          empresaId,
          productoId: producto.id,
          usuarioId,
          tipo,
          deltaCantidad: delta,
          referencia: `IMPORT-${origen.toUpperCase()}`,
          observacion: `Importación de producto desde ${origen}`,
          metadata: { origen },
          costoUnitario: dataBase.costoUnitario,
        });

        if (movimientoResultado?.movimiento) {
          resumen.movimientos += 1;
        } else {
          producto = await tx.productos_servicios.update({
            where: { id: producto.id },
            data: { stockActual: stockObjetivo },
          });
        }
      }
    }

    resumen.items.push({
      id: producto.id,
      codigoPrincipal: producto.codigoPrincipal,
      nombre: producto.nombre,
      inventariable: producto.inventariable,
      stockActual: producto.stockActual,
      costoUnitario: producto.costoUnitario,
      precioUnitario: producto.precioUnitario,
    });
  }

  return resumen;
}

module.exports = {
  crearPlantillaProductosXlsx,
  crearExportacionProductosXlsx,
  leerFilasDesdeExcel,
  mapearFilaProducto,
  desambiguarCodigosDuplicados,
  parsearProductosDesdeXmlFactura,
  parsearFacturaCompraDesdeXml,
  obtenerXmlDesdeAutorizacion,
  importarProductos,
  pareceGastoOServicio,
  pareceNotacionCientifica,
  generarCodigoDesdeTexto,
};
