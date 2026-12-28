// ============================================================
// AELA — Utilidad ESC/POS para impresoras térmicas de red
// Protocolo: TCP directo al puerto 9100 (estándar ESC/POS)
// Compatibilidad: Epson, Star, Bixolon, SNBC, Sewoo y genéricas
// ============================================================
const net = require('net');
const agenteImpresion = require('./agenteImpresion');

// ── Constantes ESC/POS ───────────────────────────────────────
const ESC = 0x1B;
const GS  = 0x1D;
const LF  = 0x0A;

const CMD = {
  INIT:          Buffer.from([ESC, 0x40]),
  ALIGN_LEFT:    Buffer.from([ESC, 0x61, 0x00]),
  ALIGN_CENTER:  Buffer.from([ESC, 0x61, 0x01]),
  ALIGN_RIGHT:   Buffer.from([ESC, 0x61, 0x02]),
  BOLD_ON:       Buffer.from([ESC, 0x45, 0x01]),
  BOLD_OFF:      Buffer.from([ESC, 0x45, 0x00]),
  DOUBLE_ON:     Buffer.from([GS,  0x21, 0x11]),
  DOUBLE_OFF:    Buffer.from([GS,  0x21, 0x00]),
  DOUBLE_H_ON:   Buffer.from([GS,  0x21, 0x01]),
  // FS . (salir del modo chino de las genéricas) + ESC t 0 (página PC437)
  CODEPAGE_437:  Buffer.from([0x1C, 0x2E, ESC, 0x74, 0x00]),
  FEED_1:        Buffer.from([ESC, 0x64, 0x01]),
  FEED_3:        Buffer.from([ESC, 0x64, 0x03]),
  CUT_FULL:      Buffer.from([GS,  0x56, 0x41, 0x03]),
  // Pulso cajón de dinero (pin 2, t1=50ms, t2=250ms)
  OPEN_DRAWER:   Buffer.from([ESC, 0x70, 0x00, 0x19, 0xFA]),
};

// ── Texto para la impresora ──────────────────────────────────
// Las térmicas no entienden UTF-8: imprimen "├│" en vez de "ó". Se envía
// ESC t 0 (página PC437, la de fábrica en casi todas) y cada letra con su
// byte en esa página. á é í ó ú ü ñ Ñ É ¡ ¿ tienen el MISMO byte en PC437 y
// PC850, así que salen bien aunque la impresora ignore ESC t. Á Í Ó Ú no
// existen en PC437: se imprimen sin tilde.
const BYTES_PC437 = {
  'á': 0xA0, 'é': 0x82, 'í': 0xA1, 'ó': 0xA2, 'ú': 0xA3, 'ü': 0x81,
  'ñ': 0xA4, 'Ñ': 0xA5, 'É': 0x90, 'Ü': 0x9A, '¡': 0xAD, '¿': 0xA8, '°': 0xF8,
};

/** Bytes del texto para la impresora (sin UTF-8). */
function codificarTexto(texto = '') {
  const bytes = [];
  for (const ch of String(texto ?? '').replace(/[\u00A0\u2007\u202F]/g, ' ')) {
    const code = ch.codePointAt(0);
    if (code === 0x0A || (code >= 0x20 && code < 0x7F)) { bytes.push(code); continue; }
    if (BYTES_PC437[ch] !== undefined) { bytes.push(BYTES_PC437[ch]); continue; }
    if (ch === '“' || ch === '”') { bytes.push(0x22); continue; }
    if (ch === '‘' || ch === '’') { bytes.push(0x27); continue; }
    if (ch === '–' || ch === '—') { bytes.push(0x2D); continue; }
    // Á → A, ç → c…; lo demás (emojis, otros alfabetos) → nada.
    const base = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (base && base.codePointAt(0) < 0x7F && base.codePointAt(0) >= 0x20) bytes.push(...Buffer.from(base, 'ascii'));
  }
  return Buffer.from(bytes);
}

function linea(texto = '') {
  return Buffer.concat([codificarTexto(texto), Buffer.from([LF])]);
}

function separador(chars) {
  return linea('-'.repeat(chars));
}

/** Línea con texto a izquierda y valor a derecha, columna fija */
function lineaCol(lbl, val, chars) {
  const espacio = chars - lbl.length - val.length;
  if (espacio <= 0) return linea(`${lbl} ${val}`.substring(0, chars));
  return linea(lbl + ' '.repeat(espacio) + val);
}

function truncar(str, max) {
  return (str || '').substring(0, max);
}

/** Parte un texto en renglones de `ancho` sin cortar palabras (si se puede). */
function partirTexto(texto, ancho, maxLineas = 99) {
  const palabras = String(texto || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const lineas = [];
  let actual = '';
  for (let p of palabras) {
    while (p.length > ancho) {
      if (actual) { lineas.push(actual); actual = ''; }
      lineas.push(p.slice(0, ancho));
      p = p.slice(ancho);
    }
    if (!p) continue;
    if (!actual) actual = p;
    else if (actual.length + 1 + p.length <= ancho) actual += ` ${p}`;
    else { lineas.push(actual); actual = p; }
  }
  if (actual) lineas.push(actual);
  if (lineas.length > maxLineas) {
    const cortadas = lineas.slice(0, maxLineas);
    cortadas[maxLineas - 1] = `${cortadas[maxLineas - 1].slice(0, ancho - 3)}...`;
    return cortadas;
  }
  return lineas;
}

const ZONA_ECUADOR = 'America/Guayaquil';
const dos = (n) => String(n).padStart(2, '0');

/**
 * Fecha de emisión dd/mm/aaaa. La fecha de emisión se guarda como día (a la
 * medianoche UTC): se toma tal cual, sin pasarla a la hora de Ecuador (que la
 * movería al día anterior). Antes salía "Tue Dec 22".
 */
function fechaTicket(valor) {
  const d = valor ? new Date(valor) : new Date();
  if (Number.isNaN(d.getTime())) return String(valor || '');
  if (!valor) return fechaHoraEcuador(d).fecha;
  return `${dos(d.getUTCDate())}/${dos(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
}

/**
 * Fecha y hora en Ecuador, 24 horas. El servidor está en UTC: sin la zona la
 * prueba imprimía 10:05 p. m. a las 17:05 (y el "p. m." con un espacio que la
 * impresora no conoce).
 */
function fechaHoraEcuador(fecha = new Date()) {
  const partes = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: ZONA_ECUADOR, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(fecha).map((p) => [p.type, p.value]));
  return {
    fecha: `${partes.day}/${partes.month}/${partes.year}`,
    hora: `${partes.hour}:${partes.minute}`,
    horaSegundos: `${partes.hour}:${partes.minute}:${partes.second}`,
  };
}

// Formas de pago del SRI (tabla 24 de la ficha técnica), con nombre corto.
const FORMAS_PAGO_SRI = {
  '01': 'Efectivo',
  '15': 'Compensacion de deudas',
  '16': 'Tarjeta de débito',
  '17': 'Dinero electrónico',
  '18': 'Tarjeta prepago',
  '19': 'Tarjeta de crédito',
  '20': 'Transferencia / otros',
  '21': 'Endoso de títulos',
};

function nombreFormaPago(valor) {
  const v = String(valor || '').trim();
  return FORMAS_PAGO_SRI[v] || v || 'Efectivo';
}

/** [{ nombre, total }] de los pagos del documento (factura o nota de venta). */
function pagosDelDocumento(doc, total) {
  let lista = doc.pagos;
  try { if (typeof lista === 'string') lista = JSON.parse(lista); } catch { lista = null; }
  if (Array.isArray(lista) && lista.length) {
    return lista.map((p) => ({
      nombre: nombreFormaPago(p?.formaPago),
      total: Number(p?.total ?? p?.monto ?? (lista.length === 1 ? total : 0)) || 0,
    }));
  }
  if (doc.formaPago) return [{ nombre: nombreFormaPago(doc.formaPago), total }];
  return [];
}

const num = (v) => Number(v || 0) || 0;
const dinero = (v) => `$${num(v).toFixed(2)}`;

// ── Generador de recibo ───────────────────────────────────────
/**
 * Recibo POS en la térmica (ESC/POS). Es el recibo completo: datos del
 * emisor y del establecimiento, cliente, detalle, subtotales por tarifa,
 * forma de pago y, en facturas, clave de acceso y enlace de descarga.
 *
 * @param {object} doc  - nota_venta o factura (con `tipo`)
 * @param {object} emp  - razonSocial, nombreComercial, ruc, direccion,
 *                        telefono, ambiente, enlacePublico
 * @param {number} ancho - 58 o 80 (mm) → 32 o 42 caracteres por línea
 * @param {boolean} abrirCajon
 * @returns {Buffer}
 */
function generarRecibo(doc, emp, ancho = 80, abrirCajon = false) {
  const chars = ancho === 58 ? 32 : 42;
  const sep   = separador(chars);
  const parts = [];
  const add = (...items) => items.forEach((i) => parts.push(i));
  const esFactura = doc.tipo === 'factura';

  // ── Encabezado empresa ──
  add(CMD.INIT, CMD.CODEPAGE_437);
  if (abrirCajon) add(CMD.OPEN_DRAWER); // abrir cajón ANTES de imprimir
  add(CMD.ALIGN_CENTER);
  const nombre = emp.nombreComercial || emp.razonSocial || '';
  add(CMD.BOLD_ON, CMD.DOUBLE_ON);
  partirTexto(nombre, Math.floor(chars / 2), 2).forEach((l) => add(linea(l)));
  add(CMD.DOUBLE_OFF, CMD.BOLD_OFF);
  if (emp.nombreComercial && emp.razonSocial && emp.razonSocial !== emp.nombreComercial) {
    partirTexto(emp.razonSocial, chars, 2).forEach((l) => add(linea(l)));
  }
  add(linea(`RUC: ${emp.ruc || ''}`));
  const direccion = emp.direccion || emp.dirMatriz;
  if (direccion) partirTexto(direccion, chars, 3).forEach((l) => add(linea(l)));
  if (emp.telefono) add(linea(`Tel: ${emp.telefono}`));

  // ── Tipo y número de documento ──
  add(sep, CMD.BOLD_ON);
  add(linea(esFactura ? 'FACTURA ELECTRÓNICA' : 'NOTA DE VENTA'));
  add(linea(`No. ${doc.numeroFactura || doc.numeroNota || '---'}`));
  add(CMD.BOLD_OFF);
  if (esFactura && Number(emp.ambiente) !== 2) add(linea('Ambiente: PRUEBAS'));
  add(sep);

  // ── Fecha y cliente ──
  add(CMD.ALIGN_LEFT);
  const hora = doc.createdAt ? `  Hora: ${fechaHoraEcuador(new Date(doc.createdAt)).hora}` : '';
  add(linea(`Fecha: ${fechaTicket(doc.fechaEmision)}${hora}`));
  const cliente = doc.razonSocialComprador || doc.razonSocial || 'CONSUMIDOR FINAL';
  const idCliente = doc.identificacionComprador || doc.identificacion || '9999999999999';
  partirTexto(`Cliente: ${cliente}`, chars, 2).forEach((l) => add(linea(l)));
  add(linea(`RUC/CI: ${idCliente}`));
  add(sep);

  // ── Detalle: descripción completa y debajo cantidad x precio = total ──
  const detalles = (() => {
    try { return typeof doc.detalles === 'string' ? JSON.parse(doc.detalles) : (doc.detalles || []); }
    catch { return []; }
  })();

  add(lineaCol('DESCRIPCIÓN', 'TOTAL', chars));
  add(sep);
  for (const item of detalles) {
    const cant = num(item.cantidad || 1);
    const precio = num(item.precioUnitario);
    const desc = Math.max(0, num(item.descuento));
    const totalLinea = cant * precio - desc;
    partirTexto(item.descripcion || item.nombre || '', chars, 3).forEach((l) => add(linea(l)));
    const cantTxt = Number.isInteger(cant) ? String(cant) : cant.toFixed(2);
    add(lineaCol(`  ${cantTxt} x ${dinero(precio)}`, dinero(totalLinea), chars));
    if (desc > 0) add(linea(`  Descuento: -${dinero(desc)}`));
    // IMEI/serie, garantía y condición de equipos (módulo Equipos).
    const adicionales = Array.isArray(item.detallesAdicionales) ? item.detallesAdicionales.slice(0, 3) : [];
    for (const ad of adicionales) {
      if (!ad || !ad.nombre || !ad.valor) continue;
      partirTexto(`  ${ad.nombre}: ${ad.valor}`, chars, 2).forEach((l) => add(linea(l)));
    }
  }
  add(sep);

  // ── Totales ──
  const total = num(doc.importeTotal ?? doc.total);
  if (esFactura) {
    const filas = [
      ['Subtotal 15%:', doc.subtotal15], ['Subtotal 12%:', doc.subtotal12],
      ['Subtotal 8%:', doc.subtotal8], ['Subtotal 5%:', doc.subtotal5], ['Subtotal 0%:', doc.subtotal0],
      ['No objeto de IVA:', doc.subtotalNoObjetoIva],
    ].filter(([, v]) => num(v) > 0);
    filas.forEach(([lbl, v]) => add(lineaCol(lbl, dinero(v), chars)));
    if (num(doc.totalDescuento) > 0) add(lineaCol('Descuento:', `-${dinero(doc.totalDescuento)}`, chars));
    if (num(doc.totalIva) > 0) add(lineaCol('IVA:', dinero(doc.totalIva), chars));
    if (num(doc.propina) > 0) add(lineaCol('Propina:', dinero(doc.propina), chars));
  } else {
    if (num(doc.subtotal) > 0 && num(doc.subtotal) !== total) add(lineaCol('Subtotal:', dinero(doc.subtotal), chars));
    if (num(doc.descuento) > 0) add(lineaCol('Descuento:', `-${dinero(doc.descuento)}`, chars));
  }
  add(CMD.BOLD_ON, CMD.DOUBLE_H_ON);
  add(lineaCol('TOTAL:', dinero(total), chars));
  add(CMD.DOUBLE_OFF, CMD.BOLD_OFF);

  const pagos = pagosDelDocumento(doc, total);
  if (pagos.length) {
    add(linea('Forma de pago:'));
    pagos.forEach((p) => add(lineaCol(`  ${p.nombre}`, dinero(p.total), chars)));
  }

  // ── Pie ──
  if (esFactura) {
    add(sep);
    if (doc.claveAcceso) {
      add(linea('Clave de acceso:'));
      partirTexto(doc.claveAcceso, chars).forEach((l) => add(linea(l)));
    }
    if (doc.numeroAutorizacion && doc.estadoSri === 'AUTORIZADO') {
      add(linea('Autorizada por el SRI'));
    }
    if (emp.enlacePublico) {
      add(linea('Descargue su factura en:'));
      partirTexto(emp.enlacePublico, chars).forEach((l) => add(linea(l)));
    }
  }
  add(CMD.ALIGN_CENTER, sep, CMD.FEED_1);
  add(linea('¡Gracias por su compra!'));
  if (esFactura) {
    partirTexto('Representación impresa de comprobante electrónico', chars).forEach((l) => add(linea(l)));
  }
  add(CMD.FEED_3, CMD.CUT_FULL);

  return Buffer.concat(parts);
}

// ── Etiquetas de producto con código de barras ─────────────────
/**
 * Genera el bloque ESC/POS de un código de barras Code128 nativo (comando
 * GS k, subset B — soporta ASCII completo). La impresora lo rasteriza ella
 * misma; no requiere generar ni enviar una imagen.
 * @param {string} data - valor a codificar (codigoAuxiliar o codigoPrincipal del producto)
 * @param {object} opciones - { alturaPx, anchoModulo (2-6), mostrarTexto }
 */
function generarBarcode128(data, { alturaPx = 80, anchoModulo = 2, mostrarTexto = true } = {}) {
  const texto = String(data || '').trim();
  if (!texto) return Buffer.alloc(0);

  // Subset B de Code128 vía selector "{B" — soporta letras, números y símbolos ASCII.
  const datos = Buffer.concat([Buffer.from([0x7B, 0x42]), Buffer.from(texto, 'ascii')]);

  return Buffer.concat([
    Buffer.from([GS, 0x68, Math.max(1, Math.min(255, alturaPx))]),  // GS h n — altura del barcode
    Buffer.from([GS, 0x77, Math.max(2, Math.min(6, anchoModulo))]), // GS w n — ancho de módulo
    Buffer.from([GS, 0x48, mostrarTexto ? 0x02 : 0x00]),            // GS H n — HRI (texto legible) debajo
    Buffer.from([GS, 0x6B, 0x49, datos.length]),                    // GS k m n — Code128 (m=73), n bytes de datos
    datos,
  ]);
}

/**
 * Genera el ticket de etiqueta de un producto (nombre + precio + barcode),
 * repetido `copias` veces con corte de papel entre cada una.
 * @param {object} producto - { codigoPrincipal, codigoAuxiliar, nombre, precioUnitario }
 * @param {object} opciones - { ancho: 58|80, copias }
 */
function generarEtiquetaProducto(producto, { ancho = 58, copias = 1 } = {}) {
  const chars  = ancho === 58 ? 32 : 42;
  const codigo = producto.codigoAuxiliar || producto.codigoPrincipal;
  const parts  = [];

  for (let i = 0; i < Math.max(1, copias); i++) {
    parts.push(
      CMD.INIT,
      CMD.CODEPAGE_437,
      CMD.ALIGN_CENTER,
      CMD.BOLD_ON,
      linea(truncar(producto.nombre || '', chars)),
      CMD.BOLD_OFF,
      linea(`$${Number(producto.precioUnitario || 0).toFixed(2)}`),
      generarBarcode128(codigo, { alturaPx: ancho === 58 ? 50 : 70, anchoModulo: 2 }),
      CMD.FEED_3,
      CMD.CUT_FULL,
    );
  }

  return Buffer.concat(parts);
}

// ── Ticket de cocina (módulo Mesas y Comandas) ─────────────────
/**
 * Genera el ticket de comanda para cocina: solo mesa, ítems y notas — SIN
 * precios ni totales (no es un documento de venta, es una orden de
 * preparación). Letra grande para que se lea de lejos en la cocina.
 * @param {object} mesa - { nombre }
 * @param {Array} items - [{ descripcion, cantidad, nota }] — ya filtrados a
 *   solo los ítems nuevos que se están enviando en este envío
 * @param {object} opciones - { ancho: 58|80, numeroComensales, mesero }
 */
function generarTicketCocina(mesa, items, { ancho = 80, numeroComensales, mesero } = {}) {
  const chars = ancho === 58 ? 32 : 42;
  const sep   = separador(chars);
  const parts = [];
  const add = (...i) => i.forEach(x => parts.push(x));

  add(CMD.INIT, CMD.CODEPAGE_437);
  add(CMD.ALIGN_CENTER, CMD.BOLD_ON, CMD.DOUBLE_ON);
  add(linea('COCINA'));
  add(CMD.DOUBLE_OFF);
  add(linea(truncar(mesa?.nombre || 'Mesa', chars)));
  add(CMD.BOLD_OFF);
  add(linea((({ fecha, hora }) => `${fecha} ${hora}`)(fechaHoraEcuador())));
  if (numeroComensales) add(linea(`Comensales: ${numeroComensales}`));
  if (mesero) add(linea(`Mesero: ${truncar(mesero, chars - 8)}`));
  add(sep);

  add(CMD.ALIGN_LEFT);
  for (const item of items) {
    add(CMD.BOLD_ON, CMD.DOUBLE_ON);
    add(linea(`${Number(item.cantidad || 1)}x ${truncar(item.descripcion || '', chars - 6)}`));
    add(CMD.DOUBLE_OFF, CMD.BOLD_OFF);
    if (item.nota) add(linea(`  * ${truncar(item.nota, chars - 4)}`));
  }

  add(sep);
  add(CMD.ALIGN_CENTER);
  add(CMD.FEED_3);
  add(CMD.CUT_FULL);

  return Buffer.concat(parts);
}

// ── Envío TCP ─────────────────────────────────────────────────
/**
 * Envía un buffer ESC/POS a la impresora.
 *
 * Si la empresa tiene el Agente de impresión conectado (un computador del
 * local, ver utils/agenteImpresion.js), el ticket va por el agente: es el
 * único camino para impresoras con IP privada, porque este servidor está en
 * la nube. Si no hay agente, se envía directo por TCP como siempre.
 *
 * @param {string} ip
 * @param {number} puerto  (default 9100)
 * @param {Buffer} buffer
 * @param {number} timeoutMs
 * @param {string} [destino]  clave del agente de la empresa (agenteImpresion.claveDeRequest)
 */
async function enviarTCP(ip, puerto = 9100, buffer, timeoutMs = 8000, destino = null) {
  if (destino && agenteImpresion.conectado(destino)) {
    await agenteImpresion.encolar(destino, { ip, puerto, datos: buffer });
    return;
  }
  try {
    await enviarTCPDirecto(ip, puerto, buffer, timeoutMs);
  } catch (err) {
    if (agenteImpresion.esIpPrivada(ip)) {
      throw new Error(
        `La impresora ${ip} está en la red del local y el servidor de AELA (en internet) no puede llegar a ella. `
        + 'Instale el Agente de impresión en un computador del local: Configuración → Impresión → Agente de impresión.',
      );
    }
    throw err;
  }
}

function enviarTCPDirecto(ip, puerto = 9100, buffer, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const client = net.createConnection({ host: ip, port: puerto });

    client.setTimeout(timeoutMs);

    client.on('connect', () => {
      client.write(buffer, () => {
        // Esperar un poco para que la impresora procese antes de cerrar
        setTimeout(() => { client.end(); resolve(); }, 300);
      });
    });

    client.on('timeout', () => {
      client.destroy();
      reject(new Error(`Timeout al conectar con la impresora ${ip}:${puerto}`));
    });

    client.on('error', (err) => {
      client.destroy();
      reject(new Error(`Error de red: ${err.message}`));
    });
  });
}

// ── Comandos "puros" (generan el buffer sin enviarlo) ──────────
// Reutilizados tanto por el envío TCP (modo red) como por los endpoints que
// devuelven los bytes crudos para WebUSB (modo usb, ver routes/impresora.js).

/** Buffer para abrir el cajón de dinero (sin imprimir nada). */
function generarComandoCajon() {
  return Buffer.concat([CMD.INIT, CMD.OPEN_DRAWER, CMD.FEED_1]);
}

/** Ticket corto de prueba — confirma que la impresora recibe y corta bien. */
function generarTicketPrueba(ancho = 80) {
  const chars = ancho === 58 ? 32 : 42;
  return Buffer.concat([
    CMD.INIT,
    CMD.CODEPAGE_437,
    CMD.ALIGN_CENTER,
    CMD.BOLD_ON,
    linea('AELA ERP'),
    CMD.BOLD_OFF,
    linea('Prueba de impresión'),
    separador(chars),
    linea((({ fecha, horaSegundos }) => `${fecha} ${horaSegundos}`)(fechaHoraEcuador())),
    CMD.FEED_3,
    CMD.CUT_FULL,
  ]);
}

// ── API pública ───────────────────────────────────────────────
/**
 * Imprime un recibo en la impresora de red.
 */
async function imprimirRecibo(doc, emp, config) {
  const { ip, puerto = 9100, ancho = 80, cajaDinero = false, destino = null } = config;
  if (!ip) throw new Error('IP de impresora no configurada');
  const buf = generarRecibo(doc, emp, ancho, cajaDinero);
  await enviarTCP(ip, puerto, buf, 8000, destino);
}

/**
 * Abre el cajón de dinero (sin imprimir recibo).
 */
async function abrirCajon(ip, puerto = 9100, destino = null) {
  if (!ip) throw new Error('IP de impresora no configurada');
  await enviarTCP(ip, puerto, generarComandoCajon(), 8000, destino);
}

/**
 * Prueba de conexión (envía init + feed, no imprime texto).
 */
async function probarConexion(ip, puerto = 9100, destino = null) {
  if (!ip) throw new Error('Ingrese la IP de la impresora');
  const buf = Buffer.concat([CMD.INIT, CMD.FEED_1]);
  await enviarTCP(ip, puerto, buf, 5000, destino);
}

/**
 * Envía un buffer ESC/POS ya armado a la impresora (uso genérico —
 * etiquetas de producto, o cualquier ticket que no sea un recibo de venta).
 */
async function imprimirBuffer(ip, puerto = 9100, buffer, destino = null) {
  if (!ip) throw new Error('IP de impresora no configurada');
  await enviarTCP(ip, puerto, buffer, 8000, destino);
}

module.exports = {
  imprimirRecibo, abrirCajon, probarConexion, generarRecibo,
  generarBarcode128, generarEtiquetaProducto, imprimirBuffer,
  generarComandoCajon, generarTicketPrueba, generarTicketCocina, enviarTCP,
  _interno: { codificarTexto, partirTexto, fechaTicket, fechaHoraEcuador, nombreFormaPago },
};
