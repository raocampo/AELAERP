// ====================================
// PDFs de Activos Fijos: hoja de vida, acta de baja y etiquetas QR
// backend/utils/pdfActivosFijos.js
//
// La hoja de vida y las etiquetas siguen el formato de SVEHCSA (gestión de
// equipos del HCSA): ficha completa del ciclo de vida y etiqueta con QR que
// se lee en la toma física de inventario.
// ====================================

const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const QRCode = require('qrcode');
const { registrarFuentesPdf } = require('./pdfFonts');

const NEGRO = '#111827';
const GRIS = '#4B5563';
const GRIS_CLARO = '#9CA3AF';
const LINEA = '#D1D5DB';
const FONDO = '#F3F4F6';
const ACENTO = '#5B21B6';

const money = (v) => `$${Number(v || 0).toLocaleString('es-EC', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fecha = (d) => (d ? new Date(d).toLocaleDateString('es-EC', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' }) : '—');
const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
const periodo = (p) => (p ? `${MESES[Number(p.slice(5, 7)) - 1]} ${p.slice(0, 4)}` : '');

const ETIQUETA_ESTADO = { ACTIVO: 'Activo', DEPRECIADO: 'Totalmente depreciado', BAJA: 'De baja', VENDIDO: 'Vendido' };
const ETIQUETA_CONDICION = { NUEVO: 'Nuevo', BUENO: 'Bueno', REGULAR: 'Regular', MALO: 'Malo', INSERVIBLE: 'Inservible' };
const ETIQUETA_AJUSTE = { MEJORA: 'Mejora', REVALUACION: 'Revaluación', DETERIORO: 'Deterioro', REVERSION_DETERIORO: 'Reversión de deterioro' };
const ETIQUETA_ESTADO_MT = { PROGRAMADO: 'Programado', EN_PROCESO: 'En proceso', COMPLETADO: 'Completado', CANCELADO: 'Cancelado' };
const ETIQUETA_RESULTADO_MT = { OK: 'OK', OBSERVADO: 'Observado', REPARADO: 'Reparado', FUERA_DE_SERVICIO: 'Fuera de servicio' };
const ETIQUETA_TIPO_MT = { PREVENTIVO: 'Preventivo', CORRECTIVO: 'Correctivo', INSPECCION: 'Inspección' };
const ETIQUETA_RESULTADO_TOMA = { PENDIENTE: 'Pendiente', ENCONTRADO: 'Encontrado', OTRA_UBICACION: 'En otra ubicación', NO_ENCONTRADO: 'No encontrado' };

function logoDesdeConfig(logoUrl) {
  if (!logoUrl) return null;
  if (String(logoUrl).startsWith('data:')) {
    try { return Buffer.from(String(logoUrl).replace(/^data:image\/\w+;base64,/, ''), 'base64'); } catch { return null; }
  }
  const ruta = path.join(__dirname, '..', String(logoUrl).replace(/^\//, ''));
  return fs.existsSync(ruta) ? ruta : null;
}

function nuevoDocumento(res, nombreArchivo, opciones = {}) {
  const doc = new PDFDocument({ size: 'A4', margin: 40, bufferPages: true, ...opciones });
  registrarFuentesPdf(doc);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${nombreArchivo}"`);
  doc.pipe(res);
  return doc;
}

function encabezado(doc, empresa, titulo, subtitulo) {
  const W = doc.page.width - 80;
  const logo = logoDesdeConfig(empresa.logoUrl);
  let x = 40;
  if (logo) {
    try { doc.image(logo, 40, 34, { fit: [70, 45] }); x = 120; } catch { /* logo ilegible: se omite */ }
  }
  doc.font('Helvetica-Bold').fontSize(11).fillColor(NEGRO).text(empresa.razonSocial || '', x, 36, { width: W - (x - 40) });
  doc.font('Helvetica').fontSize(8).fillColor(GRIS)
    .text([empresa.ruc ? `RUC ${empresa.ruc}` : '', empresa.direccion || ''].filter(Boolean).join(' · '), x, doc.y + 1, { width: W - (x - 40) });
  doc.moveTo(40, 86).lineTo(40 + W, 86).strokeColor(ACENTO).lineWidth(1.2).stroke();
  doc.font('Helvetica-Bold').fontSize(13).fillColor(ACENTO).text(titulo, 40, 94, { width: W, align: 'center' });
  if (subtitulo) doc.font('Helvetica').fontSize(8.5).fillColor(GRIS).text(subtitulo, 40, doc.y + 1, { width: W, align: 'center' });
  doc.y += 8;
}

function pieDePagina(doc, texto) {
  const rango = doc.bufferedPageRange();
  for (let i = rango.start; i < rango.start + rango.count; i++) {
    doc.switchToPage(i);
    // Sin margen inferior mientras se escribe el pie: si no, PDFKit
    // considera que el texto se sale de la página y agrega una en blanco.
    doc.page.margins.bottom = 0;
    const y = doc.page.height - 30;
    doc.font('Helvetica').fontSize(7).fillColor(GRIS_CLARO)
      .text(`${texto} · Página ${i + 1} de ${rango.count} · Generado ${new Date().toLocaleString('es-EC', { timeZone: 'America/Guayaquil' })}`,
        40, y, { width: doc.page.width - 80, align: 'center', lineBreak: false });
  }
}

function asegurarEspacio(doc, alto) {
  if (doc.y + alto > doc.page.height - 50) doc.addPage();
}

function tituloSeccion(doc, texto) {
  asegurarEspacio(doc, 40);
  doc.moveDown(0.5);
  const y = doc.y;
  doc.rect(40, y, doc.page.width - 80, 16).fill(FONDO);
  doc.font('Helvetica-Bold').fontSize(9.5).fillColor(ACENTO).text(texto.toUpperCase(), 46, y + 4, { lineBreak: false });
  doc.y = y + 22;
}

// Pares etiqueta/valor en dos columnas.
function datosEnColumnas(doc, pares) {
  const W = doc.page.width - 80;
  const colW = W / 2;
  for (let i = 0; i < pares.length; i += 2) {
    asegurarEspacio(doc, 16);
    const y = doc.y;
    let alto = 0;
    [pares[i], pares[i + 1]].forEach((par, j) => {
      if (!par) return;
      const x = 40 + j * colW;
      doc.font('Helvetica-Bold').fontSize(7.5).fillColor(GRIS).text(par[0], x, y, { width: 105 });
      doc.font('Helvetica').fontSize(8.5).fillColor(NEGRO).text(par[1] == null || par[1] === '' ? '—' : String(par[1]), x + 108, y, { width: colW - 114 });
      alto = Math.max(alto, doc.y - y);
    });
    doc.y = y + Math.max(alto, 11) + 3;
  }
}

// Tabla simple con encabezado; columnas [{ titulo, ancho, alinear }].
function tabla(doc, columnas, filas, { vacio = 'Sin registros' } = {}) {
  const W = doc.page.width - 80;
  const total = columnas.reduce((s, c) => s + c.ancho, 0);
  const anchos = columnas.map((c) => (c.ancho / total) * W);
  const dibujarEncabezado = () => {
    const y = doc.y;
    doc.rect(40, y, W, 14).fill('#EDE9FE');
    let x = 40;
    columnas.forEach((c, i) => {
      doc.font('Helvetica-Bold').fontSize(7.5).fillColor(NEGRO).text(c.titulo, x + 3, y + 3.5, { width: anchos[i] - 6, align: c.alinear || 'left', lineBreak: false });
      x += anchos[i];
    });
    doc.y = y + 16;
  };
  asegurarEspacio(doc, 30);
  dibujarEncabezado();
  if (!filas.length) {
    doc.font('Helvetica').fontSize(8).fillColor(GRIS).text(vacio, 43, doc.y);
    doc.moveDown(0.4);
    return;
  }
  for (const fila of filas) {
    const altos = fila.map((v, i) => doc.font('Helvetica').fontSize(8).heightOfString(String(v ?? ''), { width: anchos[i] - 6 }));
    const alto = Math.max(...altos, 9) + 4;
    if (doc.y + alto > doc.page.height - 50) { doc.addPage(); dibujarEncabezado(); }
    const y = doc.y;
    let x = 40;
    fila.forEach((v, i) => {
      doc.font('Helvetica').fontSize(8).fillColor(NEGRO).text(String(v ?? ''), x + 3, y + 2, { width: anchos[i] - 6, align: columnas[i].alinear || 'left' });
      x += anchos[i];
    });
    doc.moveTo(40, y + alto).lineTo(40 + W, y + alto).strokeColor(LINEA).lineWidth(0.4).stroke();
    doc.y = y + alto + 1;
  }
}

/**
 * Hoja de vida del activo: datos, ficha técnica, valores, depreciación por
 * año, ajustes, traslados, mantenimientos, tomas físicas y baja.
 */
function enviarHojaVidaPdf({ empresa, activo, foto }, res) {
  const doc = nuevoDocumento(res, `Hoja-de-vida-${activo.codigo}.pdf`);
  encabezado(doc, empresa, 'HOJA DE VIDA DEL ACTIVO FIJO', `${activo.codigo} · ${activo.nombre}`);

  const W = doc.page.width - 80;
  const yInicio = doc.y;
  let anchoDatos = W;
  if (foto) {
    try {
      doc.image(foto, 40 + W - 130, yInicio, { fit: [130, 100], align: 'center', valign: 'center' });
      anchoDatos = W - 140;
    } catch { /* imagen ilegible: se omite */ }
  }
  const pares = [
    ['Código', activo.codigo], ['Categoría', activo.categoria?.nombre],
    ['Estado', ETIQUETA_ESTADO[activo.estado] || activo.estado], ['Condición física', ETIQUETA_CONDICION[activo.condicion] || activo.condicion],
    ['Marca', activo.marca], ['Modelo', activo.modelo],
    ['Serie', activo.serie], ['Ubicación', activo.ubicacion],
    ['Responsable', activo.responsable], ['Proveedor', activo.proveedorNombre],
    ['Factura', activo.numeroFactura], ['Fecha de adquisición', fecha(activo.fechaAdquisicion)],
    ['Garantía hasta', activo.garantiaHasta ? fecha(activo.garantiaHasta) : '—'],
    ['Mantenimiento cada', activo.frecuenciaMantenimientoMeses ? `${activo.frecuenciaMantenimientoMeses} meses` : '—'],
  ];
  // Datos generales en una columna de etiqueta/valor junto a la foto.
  doc.y = yInicio;
  for (let i = 0; i < pares.length; i += 2) {
    const y = doc.y;
    let alto = 0;
    [pares[i], pares[i + 1]].forEach((par, j) => {
      if (!par) return;
      const colW = anchoDatos / 2;
      const x = 40 + j * colW;
      doc.font('Helvetica-Bold').fontSize(7.5).fillColor(GRIS).text(par[0], x, y, { width: 85 });
      doc.font('Helvetica').fontSize(8.5).fillColor(NEGRO).text(par[1] == null || par[1] === '' ? '—' : String(par[1]), x + 88, y, { width: colW - 92 });
      alto = Math.max(alto, doc.y - y);
    });
    doc.y = y + Math.max(alto, 11) + 3;
  }
  doc.y = Math.max(doc.y, yInicio + (foto ? 104 : 0));
  if (activo.descripcion) {
    doc.font('Helvetica-Bold').fontSize(7.5).fillColor(GRIS).text('Descripción', 40, doc.y + 2);
    doc.font('Helvetica').fontSize(8.5).fillColor(NEGRO).text(activo.descripcion, 40, doc.y + 1, { width: W });
  }

  const campos = Array.isArray(activo.categoria?.camposFicha) ? activo.categoria.camposFicha : [];
  const especificaciones = activo.especificaciones || {};
  const paresFicha = campos.filter((c) => especificaciones[c.clave] != null).map((c) => [
    c.etiqueta, c.tipo === 'fecha' ? fecha(especificaciones[c.clave]) : especificaciones[c.clave],
  ]);
  if (paresFicha.length) {
    tituloSeccion(doc, 'Ficha técnica');
    datosEnColumnas(doc, paresFicha);
  }

  tituloSeccion(doc, 'Valores contables');
  datosEnColumnas(doc, [
    ['Costo de adquisición', money(activo.costoAdquisicion)], ['Costo actual (con ajustes)', money(activo.costoTotal)],
    ['Depreciación acumulada', money(activo.depreciacionAcumulada)], ['Deterioro acumulado', money(activo.deterioroAcumulado)],
    ['Valor residual', money(activo.valorResidual)], ['Valor en libros', money(activo.valorLibros)],
    ['Vida útil', activo.vidaUtilMeses ? `${activo.vidaUtilMeses} meses` : 'No se deprecia'], ['Inicio de depreciación', fecha(activo.fechaInicioDepreciacion)],
  ]);

  const deps = (activo.depreciaciones || []).filter((d) => !d.anulada);
  if (deps.length || activo.depreciacionAcumuladaInicial > 0) {
    tituloSeccion(doc, 'Depreciación por año');
    const porAnio = new Map();
    for (const d of deps) {
      const anio = d.periodo.slice(0, 4);
      const g = porAnio.get(anio) || { meses: 0, valor: 0, acumulada: 0, libros: 0 };
      g.meses += 1;
      g.valor += Number(d.valor);
      g.acumulada = Number(d.acumulada);
      g.libros = Number(d.valorLibros);
      porAnio.set(anio, g);
    }
    const filas = [];
    if (activo.depreciacionAcumuladaInicial > 0) filas.push(['Saldo inicial', '—', money(activo.depreciacionAcumuladaInicial), money(activo.depreciacionAcumuladaInicial), '—']);
    [...porAnio.entries()].forEach(([anio, g]) => filas.push([anio, g.meses, money(g.valor), money(g.acumulada), money(g.libros)]));
    tabla(doc, [
      { titulo: 'Año', ancho: 2 }, { titulo: 'Meses', ancho: 1, alinear: 'right' }, { titulo: 'Depreciación', ancho: 2, alinear: 'right' },
      { titulo: 'Acumulada', ancho: 2, alinear: 'right' }, { titulo: 'Valor en libros', ancho: 2, alinear: 'right' },
    ], filas);
  }

  const ajustes = (activo.ajustes || []).filter((a) => !a.anulado);
  if (ajustes.length) {
    tituloSeccion(doc, 'Ajustes de valor');
    tabla(doc, [
      { titulo: 'Fecha', ancho: 1.3 }, { titulo: 'Tipo', ancho: 1.6 }, { titulo: 'Valor', ancho: 1.3, alinear: 'right' },
      { titulo: 'Libros después', ancho: 1.5, alinear: 'right' }, { titulo: 'Detalle', ancho: 3.3 },
    ], ajustes.map((a) => [fecha(a.fecha), ETIQUETA_AJUSTE[a.tipo] || a.tipo, money(a.valor), money(a.valorLibrosDespues), a.descripcion || '']));
  }

  tituloSeccion(doc, 'Mantenimientos');
  tabla(doc, [
    { titulo: 'N°', ancho: 1.2 }, { titulo: 'Tipo', ancho: 1.2 }, { titulo: 'Fecha', ancho: 1.2 }, { titulo: 'Estado', ancho: 1.2 },
    { titulo: 'Trabajo / descripción', ancho: 3.4 }, { titulo: 'Resultado', ancho: 1.3 }, { titulo: 'Costo', ancho: 1, alinear: 'right' },
  ], (activo.mantenimientos || []).map((m) => [
    m.numero, ETIQUETA_TIPO_MT[m.tipo] || m.tipo, fecha(m.fechaRealizada || m.fechaProgramada),
    ETIQUETA_ESTADO_MT[m.estado] || m.estado, m.trabajoRealizado || m.descripcion, ETIQUETA_RESULTADO_MT[m.resultado] || '', money(m.costo),
  ]), { vacio: 'Sin mantenimientos registrados' });
  if (activo.proximoMantenimiento) {
    doc.font('Helvetica').fontSize(8).fillColor(GRIS).text(`Próximo mantenimiento preventivo: ${fecha(activo.proximoMantenimiento)}`, 40, doc.y + 2);
  }

  tituloSeccion(doc, 'Traslados y custodia');
  tabla(doc, [
    { titulo: 'Fecha', ancho: 1.2 }, { titulo: 'Ubicación', ancho: 3 }, { titulo: 'Responsable', ancho: 3 }, { titulo: 'Motivo', ancho: 2.8 },
  ], (activo.movimientos || []).map((m) => [
    fecha(m.fecha), `${m.ubicacionAnterior || '—'} → ${m.ubicacionNueva || '—'}`, `${m.responsableAnterior || '—'} → ${m.responsableNuevo || '—'}`, m.motivo || '',
  ]), { vacio: 'Sin traslados registrados' });

  if ((activo.tomas || []).length) {
    tituloSeccion(doc, 'Tomas físicas de inventario');
    tabla(doc, [
      { titulo: 'Toma', ancho: 1.3 }, { titulo: 'Fecha', ancho: 1.2 }, { titulo: 'Resultado', ancho: 1.8 },
      { titulo: 'Ubicación encontrada', ancho: 2.5 }, { titulo: 'Condición', ancho: 1.2 }, { titulo: 'Observación', ancho: 2.5 },
    ], activo.tomas.map((t) => [
      t.numero, fecha(t.fecha), ETIQUETA_RESULTADO_TOMA[t.resultado] || t.resultado, t.ubicacionEncontrada || '—',
      ETIQUETA_CONDICION[t.condicion] || '—', t.observacion || '',
    ]));
  }

  if (!['ACTIVO', 'DEPRECIADO'].includes(activo.estado)) {
    tituloSeccion(doc, activo.estado === 'VENDIDO' ? 'Venta' : 'Baja');
    datosEnColumnas(doc, [
      ['Fecha', fecha(activo.fechaBaja)], ['Asiento', activo.asientoBajaNumero || '—'],
      ['Motivo', activo.motivoBaja], ['Valor de venta', activo.valorVenta != null ? money(activo.valorVenta) : '—'],
    ]);
  }

  pieDePagina(doc, `Hoja de vida ${activo.codigo}`);
  doc.end();
}

/** Acta de baja o venta del activo, con valores y firmas. */
function enviarActaBajaPdf({ empresa, activo }, res) {
  const doc = nuevoDocumento(res, `Acta-baja-${activo.codigo}.pdf`);
  const esVenta = activo.estado === 'VENDIDO';
  encabezado(doc, empresa, esVenta ? 'ACTA DE VENTA DE ACTIVO FIJO' : 'ACTA DE BAJA DE ACTIVO FIJO', `${activo.codigo} · Fecha: ${fecha(activo.fechaBaja)}`);
  const W = doc.page.width - 80;
  doc.font('Helvetica').fontSize(9.5).fillColor(NEGRO).text(
    `Se deja constancia de que en la fecha indicada se ${esVenta ? 'vendió' : 'dio de baja'} el bien detallado a continuación, `
    + `por el siguiente motivo: ${activo.motivoBaja || 'sin detalle'}. El registro contable consta en el asiento ${activo.asientoBajaNumero || '—'}.`,
    40, doc.y + 4, { width: W, align: 'justify' },
  );
  tituloSeccion(doc, 'Datos del bien');
  datosEnColumnas(doc, [
    ['Código', activo.codigo], ['Descripción', activo.nombre],
    ['Categoría', activo.categoria?.nombre], ['Serie', activo.serie],
    ['Marca / modelo', [activo.marca, activo.modelo].filter(Boolean).join(' / ')], ['Ubicación', activo.ubicacion],
    ['Responsable', activo.responsable], ['Fecha de adquisición', fecha(activo.fechaAdquisicion)],
  ]);
  tituloSeccion(doc, 'Valores a la fecha de baja');
  const costo = Number(activo.costoTotal ?? activo.costoAdquisicion);
  const acum = Number(activo.depreciacionAcumulada || 0);
  const det = Number(activo.deterioroAcumulado || 0);
  const libros = Math.round((costo - acum - det) * 100) / 100;
  const venta = Number(activo.valorVenta || 0);
  const resultado = Math.round((venta - libros) * 100) / 100;
  datosEnColumnas(doc, [
    ['Costo', money(costo)], ['Depreciación acumulada', money(acum)],
    ['Deterioro acumulado', money(det)], ['Valor en libros', money(libros)],
    ['Valor de venta', esVenta ? money(venta) : '—'], [resultado >= 0 ? 'Ganancia' : 'Pérdida', money(Math.abs(resultado))],
  ]);

  doc.y = Math.max(doc.y + 70, doc.page.height - 190);
  const ancho = (W - 40) / 3;
  ['RESPONSABLE DEL BIEN', 'CONTADOR(A)', 'AUTORIZA'].forEach((rol, i) => {
    const x = 40 + i * (ancho + 20);
    const y = doc.y;
    doc.moveTo(x, y).lineTo(x + ancho, y).strokeColor(NEGRO).lineWidth(0.8).stroke();
    doc.font('Helvetica-Bold').fontSize(8).fillColor(NEGRO).text(rol, x, y + 5, { width: ancho, align: 'center' });
    doc.font('Helvetica').fontSize(8).fillColor(GRIS).text(i === 0 ? (activo.responsable || '') : '', x, y + 16, { width: ancho, align: 'center' });
    doc.text('C.I.: ________________', x, y + 28, { width: ancho, align: 'center' });
    doc.y = y;
  });
  pieDePagina(doc, `Acta ${esVenta ? 'de venta' : 'de baja'} ${activo.codigo}`);
  doc.end();
}

/** Contenido del QR: URL de la ficha en AELA (si se conoce) o el código. */
function contenidoQr(codigo, baseUrl) {
  if (!baseUrl) return codigo;
  return `${String(baseUrl).replace(/\/+$/, '')}/activos-fijos?codigo=${encodeURIComponent(codigo)}`;
}

/**
 * Hoja A4 de etiquetas (3 × 8 de 63,5 × 33,9 mm aprox.) con QR, código,
 * nombre y ubicación.
 */
async function enviarEtiquetasPdf({ empresa, activos, baseUrl }, res) {
  const doc = nuevoDocumento(res, 'Etiquetas-activos-fijos.pdf', { margin: 0, bufferPages: false });
  const mm = 72 / 25.4;
  const columnas = 3;
  const filasPorHoja = 8;
  const margenX = 7.2 * mm;
  const margenY = 12.9 * mm;
  const ancho = 63.5 * mm;
  const alto = 33.9 * mm;
  const separacionX = 2.5 * mm;
  const qrs = await Promise.all(activos.map((a) => QRCode.toBuffer(contenidoQr(a.codigo, baseUrl), { margin: 0, width: 220, errorCorrectionLevel: 'M' })));
  activos.forEach((a, i) => {
    const posHoja = i % (columnas * filasPorHoja);
    if (i > 0 && posHoja === 0) doc.addPage({ size: 'A4', margin: 0 });
    const col = posHoja % columnas;
    const fila = Math.floor(posHoja / columnas);
    const x = margenX + col * (ancho + separacionX);
    const y = margenY + fila * alto;
    doc.roundedRect(x + 1, y + 1, ancho - 2, alto - 2, 4).strokeColor(LINEA).lineWidth(0.5).stroke();
    const qrLado = alto - 10;
    doc.image(qrs[i], x + 5, y + 5, { width: qrLado, height: qrLado });
    const tx = x + qrLado + 10;
    const tw = ancho - qrLado - 15;
    doc.font('Helvetica').fontSize(5.5).fillColor(GRIS).text((empresa.razonSocial || '').toUpperCase(), tx, y + 6, { width: tw, height: 7, lineBreak: false, ellipsis: true });
    doc.font('Helvetica-Bold').fontSize(10.5).fillColor(NEGRO).text(a.codigo, tx, y + 14, { width: tw, lineBreak: false });
    doc.font('Helvetica').fontSize(7).fillColor(NEGRO).text(a.nombre, tx, y + 28, { width: tw, height: 18, ellipsis: true });
    if (a.ubicacion) doc.font('Helvetica').fontSize(6).fillColor(GRIS).text(a.ubicacion, tx, y + alto - 14, { width: tw, height: 8, lineBreak: false, ellipsis: true });
  });
  doc.end();
}

module.exports = {
  enviarHojaVidaPdf, enviarActaBajaPdf, enviarEtiquetasPdf, contenidoQr,
  // Piezas comunes para otros documentos PDF (p. ej. bajas de inventario).
  pdfBase: { nuevoDocumento, encabezado, pieDePagina, tituloSeccion, datosEnColumnas, tabla, asegurarEspacio, money, fecha, NEGRO, GRIS },
};
