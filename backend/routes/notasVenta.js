const { conPdfTemporal, enviarArchivoPdf } = require('../utils/archivoTemporal');
// ====================================
// RUTAS: NOTAS DE VENTA — AELA
// Para RIMPE Negocio Popular (no XML electrónico)
// backend/routes/notasVenta.js
// ====================================

const express     = require('express');
const path        = require('path');
const fs          = require('fs');
const os          = require('os');
const router      = express.Router();
const PDFDocument = require('pdfkit');
const { registrarFuentesPdf } = require('../utils/pdfFonts');
const bwipjs      = require('bwip-js');
const prisma  = require('../config/prisma');
const { rangoAnioSoloFecha } = require('../utils/fechas');
const { proteger, autorizarPermiso } = require('../middleware/auth');
const { checkLimiteNotasVenta } = require('../middleware/edition');
const { consultarCupo } = require('../utils/cupoAnual');
const { requiereModulo } = require('../middleware/modulos');
const { registrarAuditoria }   = require('../utils/auditoria');
const { registrarMovimientoCaja } = require('../utils/caja');
const { esEfectivo, requiereBanco } = require('../utils/formasPago');
const { validarPagosConBanco, registrarMovimientosBancariosDeVenta } = require('../utils/pagosVenta');
const { superaTope, mensajeTope } = require('../utils/consumidorFinal');
const { aplicarMovimientosVentaDesdeDetalles } = require('../utils/inventario');
const { Prisma } = require('@prisma/client');
const { ErrorEquipos } = require('../utils/equipos');
const { prepararSeriesVenta, aplicarVentaSeries, revertirVentaSeries } = require('../utils/equiposVenta');
const { enviarDocumentoFiscal } = require('../utils/email');
const { resolverPuntoEmision } = require('../utils/establecimientoEmision');
const { ErrorAnticipoNota, lineasAnticipo, pagosConDinero, usarAnticiposNota, devolverAnticiposNota } = require('../utils/anticiposNota');
const {
  crearAsientoVentaNotaVenta,
  crearAsientoCostoVentaNotaVenta,
  crearAsientoReversoNotaVentaAnulada,
} = require('../utils/contabilidad');

router.use(proteger);
router.use(requiereModulo('facturacionHabilitada'));
router.use(autorizarPermiso('notasVenta.gestionar'));

const DIR_NOTAS = path.join(__dirname, '..', 'uploads', 'notas_venta');
if (!fs.existsSync(DIR_NOTAS)) fs.mkdirSync(DIR_NOTAS, { recursive: true });

// ─── Helper configuración SRI ────────────────────────────────────────────────
async function getConfigSRI(empresaId) {
  return await prisma.configuracion_sri.findFirst({ where: { empresaId, activo: true } });
}

// ─── Helpers de totales y pagos (compartidos entre crear y editar) ──────────
function calcularTotalesDetalle(detalles) {
  let subtotal = 0, totalDescuento = 0;
  detalles.forEach(d => {
    const cant   = parseFloat(d.cantidad)       || 1;
    const precio = parseFloat(d.precioUnitario) || 0;
    const desc   = Math.max(0, parseFloat(d.descuento) || 0);
    subtotal       += cant * precio;
    totalDescuento += desc;
  });
  const total = parseFloat((subtotal - totalDescuento).toFixed(2));
  return {
    subtotal: parseFloat(subtotal.toFixed(2)),
    totalDescuento: parseFloat(totalDescuento.toFixed(2)),
    total,
  };
}

// Pagos mixtos: con 2+ líneas, formaPago pasa a ser un resumen ("Mixto") y el
// detalle real vive en `pagos`. La suma debe cuadrar con el total.
function resolverPagos(pagos, formaPago, total) {
  let pagosFinales = null;
  let formaPagoFinal = formaPago || 'Efectivo';
  const conAnticipo = lineasAnticipo(pagos).length > 0;
  if (!conAnticipo && /^anticipo$/i.test(String(formaPagoFinal))) {
    const err = new Error('Seleccione el anticipo a aplicar');
    err.esValidacion = true;
    throw err;
  }
  if (Array.isArray(pagos) && (pagos.length > 1 || conAnticipo)) {
    const totalPagos = pagos.reduce((acc, p) => acc + (parseFloat(p.total) || 0), 0);
    if (Math.abs(total - totalPagos) > 0.02) {
      const err = new Error(`La suma de las formas de pago ($${totalPagos.toFixed(2)}) no coincide con el total de la nota de venta ($${total.toFixed(2)})`);
      err.esValidacion = true;
      throw err;
    }
    pagosFinales = pagos.map((p) => ({
      formaPago: p.anticipoId ? 'Anticipo' : String(p.formaPago || 'Efectivo'),
      total: parseFloat(p.total) || 0,
      bancoId: p.anticipoId ? null : (p.bancoId || null),
      referencia: p.referencia || null,
      ...(p.anticipoId ? { anticipoId: parseInt(p.anticipoId, 10) } : {}),
    }));
    formaPagoFinal = pagosFinales.length > 1 ? 'Mixto' : pagosFinales[0].formaPago;
  }
  return { pagosFinales, formaPagoFinal };
}

// pagosFinales es null cuando el pago no es mixto (contrato que ya
// consumen el PDF/ticket para decidir si mostrar el desglose) — esta
// variante SIEMPRE devuelve un array de 1+ líneas, para uso interno
// (caja/bancos), sin tocar lo que se persiste en la columna `pagos`.
function pagosParaCajaYBanco(pagosFinales, formaPagoFinal, total, bancoId, referencia) {
  return (pagosFinales && pagosFinales.length)
    ? pagosFinales
    : [{ formaPago: formaPagoFinal, total, bancoId: bancoId || null, referencia: referencia || null }];
}

// Valida los datos comunes del destinatario/detalle — usado por crear y editar.
function validarDatosNota({ tipoIdentificacion, identificacion, razonSocial, detalles }) {
  if (!tipoIdentificacion || !identificacion || !razonSocial) {
    return 'Faltan datos del destinatario';
  }
  if (tipoIdentificacion === '05' && !/^\d{10}$/.test(identificacion)) {
    return `La cédula del destinatario debe tener 10 dígitos (tiene ${identificacion.length}). Si es un RUC, selecciona "RUC" como tipo de identificación.`;
  }
  if (tipoIdentificacion === '04' && !/^\d{13}$/.test(identificacion)) {
    return `El RUC del destinatario debe tener 13 dígitos (tiene ${identificacion.length}). Si es una cédula, selecciona "Cédula" como tipo de identificación.`;
  }
  if (!detalles || detalles.length === 0) {
    return 'Debe incluir al menos un detalle';
  }
  return null;
}

// Elimina los asientos automáticos (venta + costo de venta) de una nota de
// venta, respetando períodos cerrados/bloqueados — mismo patrón que
// POST /facturas/:id/regenerar-asiento. Se usa antes de regenerarlos al
// editar una nota ya contabilizada.
async function eliminarAsientosNotaVenta({ notaVentaId, empresaId, db }) {
  const asientos = await db.asientos_contables.findMany({
    where: {
      empresaId,
      tipo: { in: ['NOTA_VENTA', 'COSTO_VENTA'] },
      referencia: { in: [`NV-${notaVentaId}`, `NV-COSTO-${notaVentaId}`] },
    },
    select: { id: true, cerrado: true, bloqueado: true },
  });
  const bloqueado = asientos.find(a => a.cerrado || a.bloqueado);
  if (bloqueado) {
    const err = new Error('El asiento contable de esta nota está en un período cerrado o bloqueado y no puede modificarse');
    err.esValidacion = true;
    throw err;
  }
  await db.$transaction(async (tx) => {
    for (const a of asientos) {
      await tx.asientos_contables_detalle.deleteMany({ where: { asientoId: a.id } });
      await tx.asientos_contables.delete({ where: { id: a.id } });
    }
  });
}

// Descripción + IMEI/serie, garantía y condición de los equipos vendidos
// (RCVRCD Art. 21 num. 1), una por línea. Sin equipos = la descripción tal cual.
function textoDetalleNota(det) {
  const adicionales = Array.isArray(det?.detallesAdicionales) ? det.detallesAdicionales : [];
  return [det?.descripcion || '', ...adicionales
    .filter((a) => a && a.nombre && a.valor)
    .slice(0, 3)
    .map((a) => `${a.nombre === 'Garantia' ? 'Garantía' : a.nombre === 'Condicion' ? 'Condición' : a.nombre}: ${a.valor}`)]
    .join('\n');
}

function camposExtraNota(nota) {
  return (Array.isArray(nota?.infoAdicional) ? nota.infoAdicional : [])
    .filter((c) => c && c.nombre && c.valor)
    .map((c) => ({ n: c.nombre === 'Garantia' ? 'Garantía' : c.nombre, v: String(c.valor) }));
}

// ─── Helper: RIDE A4 de Nota de Venta (formato SRI RIMPE) ────────────────────
async function generarRIDENotaVenta(nota, configSri, outputPath) {
  return new Promise((resolve, reject) => {
    const doc    = new PDFDocument({ size: 'A4', margins: { top: 20, bottom: 20, left: 28, right: 28 }, autoFirstPage: true });
    registrarFuentesPdf(doc);
    const stream = fs.createWriteStream(outputPath);
    doc.pipe(stream);

    const ML    = 28;
    const PW    = doc.page.width;
    const PH    = doc.page.height;
    const W     = PW - ML * 2;

    const AZUL   = '#1B3A6B';
    const GRIS   = '#555555';
    const NEGRO  = '#000000';
    const BLANCO = '#FFFFFF';
    const BG_ALT = '#F5F8FC';

    const config   = configSri || {};
    const detalles = typeof nota.detalles === 'string' ? JSON.parse(nota.detalles) : (nota.detalles || []);

    const logoPath  = config.logoUrl
      ? path.join(__dirname, '..', config.logoUrl.replace(/^\//, ''))
      : null;
    const tienelogo = logoPath && fs.existsSync(logoPath);

    const fmtM = (v) => `$${Number(v || 0).toFixed(2)}`;
    const fmtF = (v) => v ? new Date(v).toLocaleDateString('es-EC') : '';

    // ── HEADER ────────────────────────────────────────────────────────────────
    let y = 20;
    const LP   = Math.floor(W * 0.44);
    const GAP  = 8;
    const RP_X = ML + LP + GAP;
    const RP_W = W - LP - GAP;

    // Panel izquierdo
    let yL = y;

    if (tienelogo) {
      try { doc.image(logoPath, ML, yL, { fit: [LP - 4, 65] }); yL += 70; } catch (_) {}
    }

    // Nombre comercial o razón social como título principal
    const nombrePrincipal = (config.nombreComercial || config.razonSocial || nota.razonSocialEmisor || '').toUpperCase();
    doc.fontSize(8.5).font('Helvetica-Bold').fillColor(NEGRO)
       .text(nombrePrincipal, ML, yL, { width: LP - 4 });
    yL = doc.y + 2;

    if (config.nombreComercial && config.razonSocial) {
      doc.fontSize(7).font('Helvetica').fillColor(GRIS)
         .text(config.razonSocial, ML, yL, { width: LP - 4 });
      yL = doc.y + 2;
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

    // Etiqueta RIMPE obligatoria (Anexo 22 SRI v2.26)
    const rimpeLabel = config.negocioPopular
      ? 'CONTRIBUYENTE NEGOCIO POPULAR - RÉGIMEN RIMPE'
      : 'CONTRIBUYENTE RÉGIMEN RIMPE';
    doc.fontSize(6.5).font('Helvetica-Bold').fillColor(AZUL)
       .text(rimpeLabel, ML, yL, { width: LP - 4, lineBreak: false });
    yL += 10;

    // Panel derecho — recuadro con borde
    let yR = y;
    doc.rect(RP_X, yR, RP_W, 118).lineWidth(0.7).stroke('#888888');

    // RUC
    yR += 4;
    doc.fontSize(7).font('Helvetica-Bold').fillColor(GRIS)
       .text('R.U.C.:', RP_X + 4, yR, { lineBreak: false });
    doc.fontSize(7).font('Helvetica').fillColor(NEGRO)
       .text(`  ${config.ruc || nota.rucEmisor || ''}`, RP_X + 36, yR, { lineBreak: false });
    yR += 13;

    // Tipo de documento
    doc.fontSize(14).font('Helvetica-Bold').fillColor(NEGRO)
       .text('NOTA DE VENTA', RP_X, yR, { width: RP_W, align: 'center', lineBreak: false });
    yR += 20;

    // Número
    doc.fontSize(9).font('Helvetica-Bold').fillColor(NEGRO)
       .text(`No. ${nota.numeroNota || ''}`, RP_X, yR, { width: RP_W, align: 'center', lineBreak: false });
    yR += 14;

    doc.moveTo(RP_X, yR).lineTo(RP_X + RP_W, yR).lineWidth(0.4).stroke('#CCCCCC');
    yR += 5;

    // Fecha de emisión
    doc.fontSize(6.5).font('Helvetica-Bold').fillColor(GRIS)
       .text('FECHA DE EMISIÓN:', RP_X + 4, yR, { lineBreak: false });
    doc.fontSize(6.5).font('Helvetica').fillColor(NEGRO)
       .text(`  ${fmtF(nota.fechaEmision)}`, RP_X + 90, yR, { lineBreak: false });
    yR += 10;

    // Caja aviso RIMPE (no tiene clave de acceso)
    const avisoY = yR;
    const avisoH = 30;
    doc.rect(RP_X + 4, avisoY, RP_W - 8, avisoH).fill('#FFF8E1').stroke('#FFA000');
    doc.fontSize(6).font('Helvetica-Bold').fillColor('#B45309')
       .text(
         'ESTE DOCUMENTO NO ES VÁLIDO PARA\nCRÉDITO TRIBUTARIO DE IVA',
         RP_X + 6, avisoY + 5,
         { width: RP_W - 12, align: 'center' }
       );
    yR = avisoY + avisoH + 4;

    y = Math.max(yL, yR) + 8;

    // ── DATOS DEL COMPRADOR ───────────────────────────────────────────────────
    const COMP_H = 42;
    doc.rect(ML, y, W, COMP_H).lineWidth(0.5).stroke('#AAAAAA');
    doc.moveTo(ML, y + 20).lineTo(ML + W, y + 20).lineWidth(0.3).stroke('#CCCCCC');

    const COL_ID_W = W * 0.55;
    doc.moveTo(ML + COL_ID_W, y + 20).lineTo(ML + COL_ID_W, y + COMP_H).lineWidth(0.3).stroke('#CCCCCC');

    // Fila 1: Razón Social
    doc.fontSize(6).font('Helvetica-Bold').fillColor(GRIS)
       .text('RAZÓN SOCIAL / NOMBRES Y APELLIDOS:', ML + 3, y + 3, { lineBreak: false });
    doc.fontSize(8).font('Helvetica').fillColor(NEGRO)
       .text(nota.razonSocial || 'CONSUMIDOR FINAL', ML + 3, y + 12, { width: W - 6, lineBreak: false });

    // Fila 2: Identificación | Fecha
    doc.fontSize(6).font('Helvetica-Bold').fillColor(GRIS)
       .text('IDENTIFICACIÓN:', ML + 3, y + 24, { lineBreak: false });
    doc.fontSize(7.5).font('Helvetica').fillColor(NEGRO)
       .text(nota.identificacion || '9999999999999', ML + 3, y + 33, { width: COL_ID_W - 6, lineBreak: false });

    doc.fontSize(6).font('Helvetica-Bold').fillColor(GRIS)
       .text('DIRECCIÓN:', ML + COL_ID_W + 3, y + 24, { lineBreak: false });
    doc.fontSize(7).font('Helvetica').fillColor(NEGRO)
       .text(nota.direccion || '', ML + COL_ID_W + 3, y + 33, { width: W * 0.45 - 6, lineBreak: false });

    y += COMP_H + 4;

    // ── TABLA DE DETALLES ────────────────────────────────────────────────────
    const COLS = [
      { h: 'Cód.',          w: 52,  al: 'left'  },
      { h: 'Cantidad',      w: 42,  al: 'right' },
      { h: 'Descripción',   w: 0,   al: 'left'  },
      { h: 'P. Unitario',   w: 58,  al: 'right' },
      { h: 'Descuento',     w: 48,  al: 'right' },
      { h: 'Total',         w: 60,  al: 'right' },
    ];
    const fixedW = COLS.filter(c => c.w > 0).reduce((s, c) => s + c.w, 0);
    COLS.find(c => c.w === 0).w = W - fixedW;

    const TH_H = 22;
    doc.rect(ML, y, W, TH_H).fill(AZUL);
    let cx = ML;
    COLS.forEach(col => {
      doc.fontSize(6).font('Helvetica-Bold').fillColor(BLANCO)
         .text(col.h, cx + 2, y + 6, { width: col.w - 4, align: col.al, lineBreak: false });
      cx += col.w;
    });
    y += TH_H;

    detalles.forEach((det, idx) => {
      const cant  = parseFloat(det.cantidad)      || 0;
      const prec  = parseFloat(det.precioUnitario) || 0;
      const desc  = Math.max(0, parseFloat(det.descuento) || 0);
      const tot   = cant * prec - desc;
      const descTexto = textoDetalleNota(det);
      doc.fontSize(6.5).font('Helvetica');
      const ROW_H = Math.max(13, doc.heightOfString(descTexto, { width: COLS[2].w - 4 }) + 6);

      if (y + ROW_H > PH - 120) { doc.addPage(); y = 30; }

      doc.rect(ML, y, W, ROW_H).fill(idx % 2 === 0 ? BLANCO : BG_ALT);
      doc.rect(ML, y, W, ROW_H).lineWidth(0.2).stroke('#DDDDDD');

      cx = ML;
      const vals = [
        { v: det.codigoPrincipal || '',    al: 'left'  },
        { v: cant.toFixed(2),              al: 'right' },
        { v: descTexto,                    al: 'left', wrap: true },
        { v: fmtM(prec),                   al: 'right' },
        { v: desc > 0 ? fmtM(desc) : '—', al: 'right' },
        { v: fmtM(tot),                    al: 'right' },
      ];
      vals.forEach((v, vi) => {
        doc.fontSize(6.5).font('Helvetica').fillColor(NEGRO)
           .text(v.v, cx + 2, y + 3, { width: COLS[vi].w - 4, align: v.al, lineBreak: Boolean(v.wrap) });
        cx += COLS[vi].w;
      });
      y += ROW_H;
    });

    y += 6;

    // ── FOOTER: INFO ADICIONAL + TOTALES ─────────────────────────────────────
    const FP_W  = Math.floor(W * 0.52);
    const TOT_X = ML + FP_W + 4;
    const TOT_W = W - FP_W - 4;
    let   yL2   = y;

    // Información adicional
    const camposIA = [];
    if (nota.telefono)      camposIA.push({ n: 'Teléfono',   v: nota.telefono });
    if (nota.email)         camposIA.push({ n: 'Email',      v: nota.email });
    if (nota.observaciones) camposIA.push({ n: 'Observación', v: nota.observaciones });
    camposIA.push(...camposExtraNota(nota));

    if (camposIA.length > 0) {
      doc.fontSize(7).font('Helvetica-Bold').fillColor(AZUL)
         .text('INFORMACIÓN ADICIONAL', ML, yL2, { lineBreak: false });
      yL2 += 11;
      const IA_H    = 12;
      const LABEL_W = FP_W * 0.30;
      const VAL_W   = FP_W - LABEL_W;
      doc.rect(ML, yL2, FP_W, IA_H).fill(AZUL);
      doc.fontSize(6).font('Helvetica-Bold').fillColor(BLANCO)
         .text('Campo', ML + 3, yL2 + 3, { width: LABEL_W - 6, lineBreak: false });
      doc.fontSize(6).font('Helvetica-Bold').fillColor(BLANCO)
         .text('Valor', ML + LABEL_W + 3, yL2 + 3, { width: VAL_W - 6, lineBreak: false });
      yL2 += IA_H;
      camposIA.forEach((c, i) => {
        // Alto dinámico: la garantía puede ocupar varias líneas.
        doc.fontSize(6.5).font('Helvetica');
        const filaH = Math.max(IA_H, doc.heightOfString(c.v || '', { width: VAL_W - 6 }) + 4);
        doc.rect(ML, yL2, FP_W, filaH).fill(i % 2 === 0 ? BLANCO : BG_ALT);
        doc.rect(ML, yL2, FP_W, filaH).lineWidth(0.2).stroke('#DDDDDD');
        doc.fontSize(6.5).font('Helvetica-Bold').fillColor(GRIS)
           .text(c.n, ML + 3, yL2 + 2, { width: LABEL_W - 6, lineBreak: false });
        doc.fontSize(6.5).font('Helvetica').fillColor(NEGRO)
           .text(c.v, ML + LABEL_W + 3, yL2 + 2, { width: VAL_W - 6, lineBreak: filaH > IA_H });
        yL2 += filaH;
      });
      yL2 += 4;
    }

    // Forma de pago
    doc.fontSize(7).font('Helvetica-Bold').fillColor(AZUL)
       .text('Forma de pago', ML, yL2, { lineBreak: false });
    yL2 += 11;
    const PG_H  = 13;
    const PG_WS = [FP_W * 0.65, FP_W * 0.35];
    doc.rect(ML, yL2, FP_W, PG_H).fill(AZUL);
    let px = ML;
    ['Forma de pago', 'Valor'].forEach((lbl, i) => {
      doc.fontSize(6.5).font('Helvetica-Bold').fillColor(BLANCO)
         .text(lbl, px + 3, yL2 + 3, { width: PG_WS[i] - 6, align: i === 0 ? 'left' : 'right', lineBreak: false });
      px += PG_WS[i];
    });
    yL2 += PG_H; // pasa de la fila de encabezado a la primera fila de datos
    // Pagos mixtos: una fila por cada forma de pago registrada; sin
    // `pagos` (caso normal, un solo pago) se dibuja la misma fila única de
    // siempre — mismo alto de fila (PG_H) y mismo número de incrementos de
    // yL2 (uno por fila) que antes, así que el resto del recibo (que sigue
    // con yL2 como cursor) no cambia para el caso de un pago.
    const filasPagoPdf = Array.isArray(nota.pagos) && nota.pagos.length > 0
      ? nota.pagos.map((p) => [p.formaPago || 'Efectivo', fmtM(p.total)])
      : [[nota.formaPago || 'Efectivo', fmtM(nota.total)]];
    filasPagoPdf.forEach((fila, idx) => {
      if (idx > 0) yL2 += PG_H;
      doc.rect(ML, yL2, FP_W, PG_H).fill(BLANCO);
      doc.rect(ML, yL2, FP_W, PG_H).lineWidth(0.2).stroke('#DDDDDD');
      px = ML;
      fila.forEach((pv, i) => {
        doc.fontSize(6.5).font('Helvetica').fillColor(NEGRO)
           .text(pv, px + 3, yL2 + 3, { width: PG_WS[i] - 6, align: i === 0 ? 'left' : 'right', lineBreak: false });
        px += PG_WS[i];
      });
    });
    yL2 += PG_H;

    // Caja de totales
    const subtotal  = parseFloat(nota.subtotal       || 0);
    const totDesc   = parseFloat(nota.totalDescuento || 0);
    const total     = parseFloat(nota.total          || 0);

    const TOT_ROWS = [
      { l: 'SUBTOTAL SIN IMPUESTOS', v: subtotal, bold: false },
      { l: 'DESCUENTO',              v: totDesc,  bold: false },
      { l: 'VALOR TOTAL',            v: total,    bold: true  },
    ];
    const TR_H      = 14;
    const TOT_BOX_H = TOT_ROWS.length * TR_H + 4;
    doc.rect(TOT_X, y, TOT_W, TOT_BOX_H).lineWidth(0.5).stroke('#AAAAAA');

    let yT = y + 2;
    TOT_ROWS.forEach((row, ri) => {
      if (ri > 0) doc.moveTo(TOT_X, yT).lineTo(TOT_X + TOT_W, yT).lineWidth(0.2).stroke('#DDDDDD');
      const fn = row.bold ? 'Helvetica-Bold' : 'Helvetica';
      const fc = row.bold ? AZUL : NEGRO;
      const bg = row.bold ? '#EEF3FB' : (ri % 2 === 0 ? BLANCO : BG_ALT);
      doc.rect(TOT_X, yT, TOT_W, TR_H).fill(bg);
      doc.fontSize(6.5).font(fn).fillColor(fc)
         .text(row.l, TOT_X + 3, yT + 4, { width: TOT_W * 0.65 - 3, align: 'left', lineBreak: false });
      doc.fontSize(6.5).font(fn).fillColor(fc)
         .text(fmtM(row.v), TOT_X + TOT_W * 0.65, yT + 4, { width: TOT_W * 0.35 - 3, align: 'right', lineBreak: false });
      yT += TR_H;
    });

    // ── Pie de página ────────────────────────────────────────────────────────
    const bottomY = Math.max(yL2, yT) + 12;
    doc.fontSize(6).font('Helvetica-Bold').fillColor(AZUL)
       .text(rimpeLabel, ML, bottomY, { width: W, align: 'center', lineBreak: false });
    doc.fontSize(5.5).font('Helvetica').fillColor(GRIS)
       .text(
         'Este documento no es comprobante electrónico ni válido para crédito tributario de IVA — Régimen RIMPE',
         ML, bottomY + 9, { width: W, align: 'center' }
       );

    // Marca de agua ANULADA
    if (nota.anulada) {
      doc.save();
      doc.fontSize(60).font('Helvetica-Bold').fillColor('#FF0000').opacity(0.18)
         .text('ANULADA', 80, PH / 2 - 80, { width: W, align: 'center', rotate: -35 });
      doc.restore();
    }

    doc.end();
    stream.on('finish', () => resolve(outputPath));
    stream.on('error',  reject);
  });
}

// ─── Helper: Recibo POS 80mm de Nota de Venta ────────────────────────────────
async function generarReciboNotaVenta(nota, configSri, outputPath) {
  return new Promise((resolve, reject) => {
    // Página del ancho del rollo (80 mm = 227 pt) con 12 pt por lado: el
    // contenido (≈72 mm) queda centrado en la zona que la impresora alcanza.
    // Con 204 pt el navegador lo pegaba a la izquierda y se cortaba el borde.
    const POS_W = 227;
    const ML    = 12;
    const W     = POS_W - ML * 2;

    const doc    = new PDFDocument({ size: [POS_W, 900], margins: { top: 8, bottom: 8, left: ML, right: ML }, autoFirstPage: true });
    registrarFuentesPdf(doc);
    const stream = fs.createWriteStream(outputPath);
    doc.pipe(stream);

    const config   = configSri || {};
    const detalles = typeof nota.detalles === 'string' ? JSON.parse(nota.detalles) : (nota.detalles || []);

    let y = 8;

    const linea = () => {
      y += 3;
      doc.moveTo(ML, y).lineTo(ML + W, y).lineWidth(0.5).stroke('#AAAAAA');
      y += 5;
    };

    // Encabezado empresa
    const nombrePOS = (config.nombreComercial || config.razonSocial || nota.razonSocialEmisor || '').toUpperCase();
    doc.fontSize(8.5).font('Helvetica-Bold').fillColor('#000000')
       .text(nombrePOS, ML, y, { width: W, align: 'center' });
    y += 12;

    if (config.nombreComercial && config.razonSocial) {
      doc.fontSize(7).font('Helvetica').fillColor('#333333')
         .text(config.razonSocial, ML, y, { width: W, align: 'center' });
      y += 10;
    }

    doc.fontSize(7).font('Helvetica').fillColor('#333333')
       .text(`RUC: ${config.ruc || nota.rucEmisor || ''}`, ML, y, { width: W, align: 'center' });
    y += 10;

    if (config.dirMatriz) {
      doc.fontSize(6.5).font('Helvetica').fillColor('#555555')
         .text(config.dirMatriz, ML, y, { width: W, align: 'center' });
      y += 10;
    }

    linea();

    // Tipo y número
    doc.fontSize(8).font('Helvetica-Bold').fillColor('#000000')
       .text('NOTA DE VENTA', ML, y, { width: W, align: 'center' });
    y += 12;
    doc.fontSize(7).font('Helvetica-Bold').fillColor('#000000')
       .text(`No. ${nota.numeroNota || ''}`, ML, y, { width: W, align: 'center' });
    y += 10;
    const fEm = nota.fechaEmision ? new Date(nota.fechaEmision).toLocaleDateString('es-EC') : '';
    doc.fontSize(6.5).font('Helvetica').fillColor('#555555')
       .text(`Fecha: ${fEm}`, ML, y, { width: W, align: 'center' });
    y += 10;

    linea();

    // Cliente
    doc.fontSize(6.5).font('Helvetica-Bold').fillColor('#000000').text('CLIENTE:', ML, y);
    y += 10;
    doc.fontSize(6.5).font('Helvetica').fillColor('#333333')
       .text(nota.razonSocial || 'CONSUMIDOR FINAL', ML, y, { width: W });
    y += 9;
    doc.fontSize(6.5).font('Helvetica').fillColor('#333333')
       .text(`CI/RUC: ${nota.identificacion || '9999999999999'}`, ML, y, { width: W });
    y += 10;

    linea();

    // Tabla de ítems
    const C0 = W * 0.48;
    const C1 = W * 0.14;
    const C2 = W * 0.18;
    const C3 = W * 0.20;

    doc.fontSize(6.5).font('Helvetica-Bold').fillColor('#000000')
       .text('Descripción', ML, y, { width: C0, lineBreak: false });
    doc.text('Cant', ML + C0, y, { width: C1, align: 'right', lineBreak: false });
    doc.text('P.U.',  ML + C0 + C1, y, { width: C2, align: 'right', lineBreak: false });
    doc.text('Total', ML + C0 + C1 + C2, y, { width: C3, align: 'right', lineBreak: false });
    y += 9;
    doc.moveTo(ML, y).lineTo(ML + W, y).lineWidth(0.3).stroke('#AAAAAA');
    y += 4;

    detalles.forEach(det => {
      const cant  = parseFloat(det.cantidad)       || 0;
      const prec  = parseFloat(det.precioUnitario) || 0;
      const desc  = Math.max(0, parseFloat(det.descuento) || 0);
      const tot   = (cant * prec - desc).toFixed(2);
      const descTexto = textoDetalleNota(det);
      doc.fontSize(6.5).font('Helvetica');
      const descH = doc.heightOfString(descTexto, { width: C0 });
      const rowH  = Math.max(descH, 9) + 2;

      doc.fontSize(6.5).font('Helvetica').fillColor('#000000')
         .text(descTexto, ML, y, { width: C0 });
      doc.text(cant.toFixed(2), ML + C0,           y, { width: C1, align: 'right', lineBreak: false });
      doc.text(prec.toFixed(2), ML + C0 + C1,      y, { width: C2, align: 'right', lineBreak: false });
      doc.text(tot,             ML + C0 + C1 + C2, y, { width: C3, align: 'right', lineBreak: false });
      y += rowH;
    });

    linea();

    // Totales
    const subtotal = parseFloat(nota.subtotal       || 0);
    const totDesc  = parseFloat(nota.totalDescuento || 0);
    const total    = parseFloat(nota.total          || 0);

    const fila = (label, val, bold = false) => {
      const fn = bold ? 'Helvetica-Bold' : 'Helvetica';
      const sz = bold ? 8 : 6.5;
      doc.fontSize(sz).font(fn).fillColor('#000000')
         .text(label, ML, y, { width: W * 0.65, lineBreak: false });
      doc.text(`$${val.toFixed(2)}`, ML + W * 0.65, y, { width: W * 0.35, align: 'right', lineBreak: false });
      y += bold ? 12 : 9;
    };

    if (subtotal > 0) fila('Subtotal:', subtotal);
    if (totDesc  > 0) fila('Descuento:', totDesc);
    fila('TOTAL:', total, true);

    linea();

    // Forma de pago
    doc.fontSize(6.5).font('Helvetica-Bold').fillColor('#000000')
       .text('FORMA DE PAGO:', ML, y);
    y += 10;
    const filasPagoTicket = Array.isArray(nota.pagos) && nota.pagos.length > 0
      ? nota.pagos.map((p) => [p.formaPago || 'Efectivo', parseFloat(p.total) || 0])
      : [[nota.formaPago || 'Efectivo', total]];
    filasPagoTicket.forEach(([label, monto]) => {
      doc.fontSize(6.5).font('Helvetica').fillColor('#333333')
         .text(`${label}:`, ML, y, { width: W * 0.65, lineBreak: false });
      doc.text(`$${monto.toFixed(2)}`, ML + W * 0.65, y, { width: W * 0.35, align: 'right', lineBreak: false });
      y += 9;
    });

    linea();

    // Garantía de equipos vendidos (LODC Art. 11), si la hay.
    const extrasTicket = camposExtraNota(nota);
    if (extrasTicket.length) {
      extrasTicket.forEach((c) => {
        const txt = `${c.n}: ${c.v}`;
        doc.fontSize(5.8).font('Helvetica').fillColor('#000000');
        const h = doc.heightOfString(txt, { width: W });
        doc.text(txt, ML, y, { width: W });
        y += h + 3;
      });
      linea();
    }

    // Pie RIMPE
    doc.fontSize(6).font('Helvetica-Bold').fillColor('#000000')
       .text('CONTRIBUYENTE NEGOCIO POPULAR - RÉGIMEN RIMPE', ML, y, { width: W, align: 'center' });
    y += 9;
    doc.fontSize(5.5).font('Helvetica').fillColor('#888888')
       .text('Documento no válido para crédito tributario de IVA', ML, y, { width: W, align: 'center' });
    y += 9;

    linea();

    doc.fontSize(7).font('Helvetica-Bold').fillColor('#000000')
       .text('¡Gracias por su preferencia!', ML, y, { width: W, align: 'center' });

    doc.end();
    stream.on('finish', () => resolve(outputPath));
    stream.on('error',  reject);
  });
}

// ─── GET /api/notas-venta ─────────────────────────────────────────────────────
router.get('/', async (req, res) => {
  try {
    const { fechaDesde, fechaHasta, busqueda, page = 1, limit = 50 } = req.query;
    const skip = (parseInt(page) - 1) * parseInt(limit);
    const where = { empresaId: req.empresa.id };

    if (fechaDesde || fechaHasta) {
      where.fechaEmision = {};
      if (fechaDesde) where.fechaEmision.gte = new Date(fechaDesde);
      if (fechaHasta) where.fechaEmision.lte = new Date(fechaHasta + 'T23:59:59');
    }
    if (busqueda) {
      where.OR = [
        { numeroNota: { contains: busqueda, mode: 'insensitive' } },
        { razonSocial: { contains: busqueda, mode: 'insensitive' } },
        { identificacion: { contains: busqueda, mode: 'insensitive' } },
      ];
    }

    const [notas, total] = await Promise.all([
      prisma.notas_venta.findMany({
        where, skip, take: parseInt(limit),
        orderBy: { createdAt: 'desc' },
        select: {
          id: true, numeroNota: true, fechaEmision: true,
          razonSocial: true, identificacion: true,
          total: true, anulada: true, pdfUrl: true, createdAt: true,
        },
      }),
      prisma.notas_venta.count({ where }),
    ]);

    // Estadísticas del año para mostrar en UI — año calendario Ecuador, no
    // el del proceso (Railway/UTC): con new Date().getFullYear() puro, la
    // noche del 31 de diciembre (hora Ecuador) el servidor ya cuenta como
    // año nuevo en UTC y este conteo quedaba en 0 pese a haber notas de
    // venta reales ese mismo día.
    const { gte: inicioAño } = rangoAnioSoloFecha();
    // Con cupo (Lite) se informa la suma de facturas y notas de venta.
    const cupo = await consultarCupo(prisma, req.empresa);
    const usadasAño = cupo ? cupo.usadas : await prisma.notas_venta.count({
      where: { empresaId: req.empresa.id, anulada: false, fechaEmision: { gte: inicioAño } },
    });

    res.json({
      success: true, data: notas, total,
      pages: Math.max(1, Math.ceil(total / parseInt(limit))),
      limiteAnual: cupo?.limite ?? null,
      usadasAño,
    });
  } catch (err) {
    res.status(500).json({ success: false, mensaje: err.message });
  }
});

// ─── GET /api/notas-venta/:id ─────────────────────────────────────────────────
router.get('/:id', async (req, res) => {
  try {
    const idNum = parseInt(req.params.id, 10);
    if (Number.isNaN(idNum)) return res.status(404).json({ success: false, mensaje: 'Nota de venta no encontrada' });
    const nota = await prisma.notas_venta.findFirst({
      where: { id: idNum, empresaId: req.empresa.id },
    });
    if (!nota) return res.status(404).json({ success: false, mensaje: 'Nota de venta no encontrada' });
    res.json({ success: true, data: nota });
  } catch (err) {
    res.status(500).json({ success: false, mensaje: err.message });
  }
});

// ─── PUT /api/notas-venta/:id  (editar) ──────────────────────────────────────
// A diferencia de una factura, la nota de venta NO es un comprobante
// electrónico validado en línea por el SRI (RIMPE Negocio Popular) — por eso
// sí se puede corregir en el mismo registro (mismo numeroNota/secuencial,
// sin anular + reemitir) ante cualquier equivocación, y reimprimirse. Se
// revierte el efecto de inventario/caja/contabilidad de los datos ANTERIORES
// y se aplica el de los NUEVOS.
router.put('/:id', async (req, res) => {
  try {
    const nota = await prisma.notas_venta.findFirst({
      where: { id: parseInt(req.params.id, 10), empresaId: req.empresa.id },
    });
    if (!nota) return res.status(404).json({ success: false, mensaje: 'Nota de venta no encontrada' });
    if (nota.anulada) return res.status(400).json({ success: false, mensaje: 'No se puede editar una nota de venta anulada' });

    const {
      tipoIdentificacion, identificacion, razonSocial, direccion, email, telefono,
      detalles, formaPago, pagos, bancoId, referencia, fechaEmision, observaciones, clienteId,
    } = req.body;

    const errorValidacion = validarDatosNota({ tipoIdentificacion, identificacion, razonSocial, detalles });
    if (errorValidacion) {
      return res.status(400).json({ success: false, mensaje: errorValidacion });
    }

    const { subtotal, totalDescuento, total } = calcularTotalesDetalle(detalles);
    if (superaTope(tipoIdentificacion, identificacion, total)) {
      return res.status(400).json({ success: false, mensaje: mensajeTope(total) });
    }

    let pagosFinales, formaPagoFinal;
    try {
      ({ pagosFinales, formaPagoFinal } = resolverPagos(pagos, formaPago, total));
    } catch (errPagos) {
      return res.status(400).json({ success: false, mensaje: errPagos.message });
    }
    const pagosNuevos = pagosParaCajaYBanco(pagosFinales, formaPagoFinal, total, bancoId, referencia);
    try {
      validarPagosConBanco(pagosNuevos, req.empresa);
    } catch (errPago) {
      return res.status(errPago.status || 400).json({ success: false, mensaje: errPago.message });
    }
    const pagosAnteriores = Array.isArray(nota.pagos) && nota.pagos.length
      ? nota.pagos
      : [{ formaPago: nota.formaPago || 'Efectivo', total: Number(nota.total || 0) }];

    // No renumera ni cambia establecimiento/puntoEmision: sigue siendo el
    // MISMO documento, solo corregido.
    const fechaDoc = fechaEmision ? new Date(fechaEmision) : nota.fechaEmision;
    const datosAnteriores = {
      identificacion: nota.identificacion, razonSocial: nota.razonSocial,
      total: Number(nota.total), detalles: nota.detalles,
    };

    // Si el asiento contable ya está en un período cerrado/bloqueado, no se
    // puede editar (misma regla que regenerar-asiento en facturas.js) —
    // se valida ANTES de tocar inventario/caja para no dejar la corrección
    // a medias.
    try {
      await eliminarAsientosNotaVenta({ notaVentaId: nota.id, empresaId: req.empresa.id, db: prisma });
    } catch (errAsiento) {
      if (errAsiento.esValidacion) {
        return res.status(400).json({ success: false, mensaje: errAsiento.message });
      }
      throw errAsiento;
    }

    let detallesNota = detalles;
    let infoAdicionalNota = null;
    const actualizada = await prisma.$transaction(async (tx) => {
      // Bloquea la nota: dos cambios a la vez no deben devolver dos veces un anticipo.
      await tx.$queryRaw`SELECT id FROM notas_venta WHERE id = ${nota.id} FOR UPDATE`;
      const vigente = await tx.notas_venta.findFirst({ where: { id: nota.id, anulada: false }, select: { pagos: true } });
      if (!vigente) throw new ErrorAnticipoNota('La nota de venta cambió. Vuelva a abrirla.');
      await devolverAnticiposNota(tx, { empresaId: req.empresa.id, pagos: vigente.pagos });
      await usarAnticiposNota(tx, { empresaId: req.empresa.id, pagos: pagosFinales, identificacion });

      // Revertir efecto de inventario/caja de los datos ANTERIORES
      await aplicarMovimientosVentaDesdeDetalles({
        tx, empresaId: req.empresa.id, usuarioId: req.usuario.id,
        detalles: nota.detalles || [], tipoDocumento: 'NOTA_VENTA',
        referencia: nota.numeroNota, metadata: { notaVentaId: nota.id, edicion: true },
        revertir: true,
      });
      // Equipos (IMEI/serie): los de la versión anterior vuelven a stock y
      // se validan/venden los de la nueva — dentro de la misma transacción.
      await revertirVentaSeries(tx, {
        empresaId: req.empresa.id, detalles: nota.detalles || [],
        documentoTipo: 'NOTA_VENTA', documentoId: nota.id, numero: nota.numeroNota,
        usuarioId: req.usuario.id, motivo: 'Edición de la nota de venta',
      });
      const seriesVenta = await prepararSeriesVenta(tx, req.empresa.id, detalles, { config: await getConfigSRI(req.empresa.id), fecha: fechaDoc });
      detallesNota = seriesVenta.detalles;
      if (Number(nota.total) > 0) {
        for (const pago of pagosConDinero(pagosAnteriores)) {
          await registrarMovimientoCaja({
            tx, empresaId: req.empresa.id, usuarioId: req.usuario.id, fecha: new Date(),
            tipo: 'ANULACION_NOTA', monto: Number(pago.total || 0),
            descripcion: `Ajuste por edición de nota ${nota.numeroNota} (reversa monto anterior)`,
            referencia: nota.numeroNota, origenId: nota.id, categoria: pago.formaPago || null,
            esEfectivo: esEfectivo(pago), metadata: { notaVentaId: nota.id, edicion: true },
          });
        }
        await registrarMovimientosBancariosDeVenta({
          pagos: pagosAnteriores, empresaId: req.empresa.id, fecha: new Date(),
          numero: nota.numeroNota, tipoDocumento: 'nota de venta', esReverso: true, db: tx,
        });
      }

      // Aplicar efecto de inventario/caja de los datos NUEVOS
      await aplicarMovimientosVentaDesdeDetalles({
        tx, empresaId: req.empresa.id, usuarioId: req.usuario.id,
        detalles: detallesNota, tipoDocumento: 'NOTA_VENTA',
        referencia: nota.numeroNota, metadata: { notaVentaId: nota.id, edicion: true },
      });
      if (seriesVenta.hayEquipos) {
        await aplicarVentaSeries(tx, {
          empresaId: req.empresa.id, detalles: detallesNota,
          documentoTipo: 'NOTA_VENTA', documentoId: nota.id, numero: nota.numeroNota,
          fecha: fechaDoc, clienteId, comprador: { identificacion, razonSocial },
          usuarioId: req.usuario.id,
        });
      }
      infoAdicionalNota = seriesVenta.camposAdicionales.length ? seriesVenta.camposAdicionales : null;
      if (total > 0) {
        for (const pago of pagosConDinero(pagosNuevos)) {
          await registrarMovimientoCaja({
            tx, empresaId: req.empresa.id, usuarioId: req.usuario.id, fecha: new Date(),
            tipo: 'VENTA_NOTA', monto: Number(pago.total || 0),
            descripcion: `Ajuste por edición de nota ${nota.numeroNota} (nuevo monto)`,
            referencia: nota.numeroNota, origenId: nota.id, categoria: pago.formaPago || null,
            esEfectivo: esEfectivo(pago), metadata: { notaVentaId: nota.id, edicion: true },
          });
        }
        await registrarMovimientosBancariosDeVenta({
          pagos: pagosNuevos, empresaId: req.empresa.id, fecha: new Date(),
          numero: nota.numeroNota, tipoDocumento: 'nota de venta', db: tx,
        });
      }

      return tx.notas_venta.update({
        where: { id: nota.id },
        data: {
          tipoIdentificacion,
          identificacion: identificacion.trim(),
          razonSocial: razonSocial.trim().toUpperCase(),
          direccion: direccion?.trim() || null,
          email: email?.trim().toLowerCase() || null,
          telefono: telefono?.trim() || null,
          clienteId: clienteId ? parseInt(clienteId, 10) : null,
          subtotal, totalDescuento, total,
          detalles: detallesNota,
          infoAdicional: infoAdicionalNota === null ? Prisma.DbNull : infoAdicionalNota,
          formaPago: formaPagoFinal,
          // Con un solo pago no-efectivo también hay que persistir el
          // desglose (aunque no sea "mixto") — si no, se pierde el bancoId y
          // una edición/anulación posterior no podría revertir el
          // movimiento bancario correcto.
          pagos: pagosFinales || (pagosNuevos.some(requiereBanco) ? pagosNuevos : null),
          fechaEmision: fechaDoc,
          observaciones: observaciones || null,
        },
      });
    });

    await registrarAuditoria({
      usuarioId: req.usuario.id, accion: 'UPDATE',
      tabla: 'notas_venta', registroId: nota.id,
      datosAnteriores,
      datosNuevos: { identificacion: actualizada.identificacion, razonSocial: actualizada.razonSocial, total: Number(actualizada.total), detalles: actualizada.detalles },
      req,
    });

    try {
      await crearAsientoVentaNotaVenta({ notaVentaId: nota.id, usuarioId: req.usuario.id, fecha: fechaDoc, db: req.prisma });
      await crearAsientoCostoVentaNotaVenta({ notaVentaId: nota.id, usuarioId: req.usuario.id, fecha: fechaDoc, db: req.prisma });
    } catch (contErr) {
      console.error('Error regenerando asiento automático tras editar nota de venta:', contErr.message);
    }

    res.json({ success: true, data: actualizada, mensaje: 'Nota de venta actualizada correctamente' });
  } catch (err) {
    console.error('Error editar nota de venta:', err);
    if (err instanceof ErrorEquipos || err instanceof ErrorAnticipoNota) {
      return res.status(err.status || 400).json({ success: false, mensaje: err.message });
    }
    if (/Stock insuficiente|Producto no encontrado/.test(err.message || '')) {
      return res.status(400).json({ success: false, mensaje: err.message });
    }
    res.status(500).json({ success: false, mensaje: err.message });
  }
});

// ─── POST /api/notas-venta ────────────────────────────────────────────────────
router.post('/', checkLimiteNotasVenta, async (req, res) => {
  try {
    const config = await getConfigSRI(req.empresa.id);
    if (!config) {
      return res.status(400).json({ success: false, mensaje: 'Configure primero los datos del SRI (RUC, razón social, etc.)' });
    }

    const {
      tipoIdentificacion, identificacion, razonSocial, direccion, email, telefono,
      detalles, formaPago, pagos, bancoId, referencia, fechaEmision, observaciones, clienteId,
      establecimiento: establecimientoBody, puntoEmision: puntoEmisionBody,
      idempotencyKey,
    } = req.body;

    // Venta encolada offline (POS sin internet) reintentada — ver el mismo
    // chequeo en routes/facturas.js.
    if (idempotencyKey) {
      const yaExiste = await prisma.notas_venta.findUnique({
        where: { idempotencyKey: String(idempotencyKey) },
        select: { id: true, numeroNota: true, total: true },
      });
      if (yaExiste) {
        return res.status(200).json({ success: true, data: yaExiste, mensaje: 'Ya existía, se devuelve la nota de venta registrada' });
      }
    }

    // Punto que emite (pedido, caja del navegador o config). El secuencial es
    // por punto de emisión desde 2026-12-22. Sin validar: el POS puede
    // reenviar ventas de la cola sin conexión.
    const { establecimiento, puntoEmision } = await resolverPuntoEmision({
      empresaId: req.empresa.id, config, establecimiento: establecimientoBody, puntoEmision: puntoEmisionBody,
    });

    const errorValidacion = validarDatosNota({ tipoIdentificacion, identificacion, razonSocial, detalles });
    if (errorValidacion) {
      return res.status(400).json({ success: false, mensaje: errorValidacion });
    }

    const { subtotal, totalDescuento, total } = calcularTotalesDetalle(detalles);
    if (superaTope(tipoIdentificacion, identificacion, total)) {
      return res.status(400).json({ success: false, mensaje: mensajeTope(total) });
    }

    let pagosFinales, formaPagoFinal;
    try {
      ({ pagosFinales, formaPagoFinal } = resolverPagos(pagos, formaPago, total));
    } catch (errPagos) {
      return res.status(400).json({ success: false, mensaje: errPagos.message });
    }
    const pagosNuevos = pagosParaCajaYBanco(pagosFinales, formaPagoFinal, total, bancoId, referencia);
    try {
      validarPagosConBanco(pagosNuevos, req.empresa);
    } catch (errPago) {
      return res.status(errPago.status || 400).json({ success: false, mensaje: errPago.message });
    }

    // Módulo Equipos (fase 1): RCVRCD Art. 21 num. 1 — la nota de venta
    // también debe consignar el IMEI/serie de los bienes identificados.
    const fechaVentaEquipos = fechaEmision ? new Date(fechaEmision) : new Date();
    const seriesVenta = await prepararSeriesVenta(prisma, req.empresa.id, detalles, { config, fecha: fechaVentaEquipos });
    const detallesNota = seriesVenta.detalles;

    // Siguiente secuencial de ESTE punto (respeta el secuencial inicial configurado)
    const ultimo = await prisma.notas_venta.findFirst({
      where: { empresaId: req.empresa.id, establecimiento, puntoEmision },
      orderBy: { secuencial: 'desc' },
    });
    const maxEnBD_nv = ultimo?.secuencial || 0;
    const { siguienteSecuencial: nextSec_nv } = require('../utils/secuenciales');
    const secuencial = await nextSec_nv(
      prisma, req.empresa.id, establecimiento, puntoEmision,
      maxEnBD_nv, 'secInicialNotaVenta'
    );
    const numeroNota = `${establecimiento}-${puntoEmision}-${String(secuencial).padStart(9, '0')}`;

    const fechaDoc = fechaEmision ? new Date(fechaEmision) : new Date();
    const nota = await prisma.$transaction(async (tx) => {
      const creada = await tx.notas_venta.create({
        data: {
          empresaId: req.empresa.id,
          idempotencyKey: idempotencyKey || null,
          numeroNota,
          secuencial,
          establecimiento,
          puntoEmision,
          rucEmisor: config.ruc,
          razonSocialEmisor: config.razonSocial,
          tipoIdentificacion,
          identificacion: identificacion.trim(),
          razonSocial: razonSocial.trim().toUpperCase(),
          direccion: direccion?.trim() || null,
          email: email?.trim().toLowerCase() || null,
          telefono: telefono?.trim() || null,
          clienteId: clienteId ? parseInt(clienteId, 10) : null,
          subtotal,
          totalDescuento,
          total,
          detalles: detallesNota,
          ...(seriesVenta.camposAdicionales.length ? { infoAdicional: seriesVenta.camposAdicionales } : {}),
          formaPago: formaPagoFinal,
          // Con un solo pago no-efectivo también hay que persistir el
          // desglose (aunque no sea "mixto") — si no, se pierde el bancoId y
          // una edición/anulación posterior no podría revertir el
          // movimiento bancario correcto.
          pagos: pagosFinales || (pagosNuevos.some(requiereBanco) ? pagosNuevos : null),
          fechaEmision: fechaDoc,
          observaciones: observaciones || null,
          emisorId: req.usuario.id,
        },
      });

      await usarAnticiposNota(tx, { empresaId: req.empresa.id, pagos: pagosFinales, identificacion });

      await aplicarMovimientosVentaDesdeDetalles({
        tx,
        empresaId: req.empresa.id,
        usuarioId: req.usuario.id,
        detalles: detallesNota,
        tipoDocumento: 'NOTA_VENTA',
        referencia: numeroNota,
        metadata: { notaVentaId: creada.id },
      });

      if (seriesVenta.hayEquipos) {
        await aplicarVentaSeries(tx, {
          empresaId: req.empresa.id,
          detalles: detallesNota,
          documentoTipo: 'NOTA_VENTA',
          documentoId: creada.id,
          numero: numeroNota,
          fecha: fechaDoc,
          clienteId,
          comprador: { identificacion, razonSocial },
          usuarioId: req.usuario.id,
        });
      }

      for (const pago of pagosConDinero(pagosNuevos)) {
        await registrarMovimientoCaja({
          tx,
          empresaId: req.empresa.id,
          usuarioId: req.usuario.id,
          fecha: fechaDoc,
          tipo: 'VENTA_NOTA',
          monto: Number(pago.total || 0),
          descripcion: `Venta por nota ${numeroNota}`,
          referencia: numeroNota,
          categoria: pago.formaPago || null,
          origenId: creada.id,
          esEfectivo: esEfectivo(pago),
          metadata: { notaVentaId: creada.id },
        });
      }

      await registrarMovimientosBancariosDeVenta({
        pagos: pagosNuevos,
        empresaId: req.empresa.id,
        fecha: fechaDoc,
        numero: numeroNota,
        tipoDocumento: 'nota de venta',
        db: tx,
      });

      return creada;
    });

    await registrarAuditoria({
      usuarioId: req.usuario.id, accion: 'CREATE',
      tabla: 'notas_venta', registroId: nota.id,
      datosNuevos: { numeroNota, total },
      req,
    });

    try {
      await crearAsientoVentaNotaVenta({ notaVentaId: nota.id, usuarioId: req.usuario.id, fecha: fechaDoc, db: req.prisma });
      await crearAsientoCostoVentaNotaVenta({ notaVentaId: nota.id, usuarioId: req.usuario.id, fecha: fechaDoc, db: req.prisma });
    } catch (contErr) {
      console.error('Error creando asiento automático de nota de venta:', contErr.message);
    }

    res.status(201).json({ success: true, data: nota, mensaje: 'Nota de venta creada correctamente' });

    // Enviar PDF al cliente en background si tiene email
    if (nota.email) {
      return conPdfTemporal(async (outPath) => {
      await generarRIDENotaVenta(nota, config, outPath)
        .then(() => enviarDocumentoFiscal({
          tipo:                  'NOTA_VENTA',
          numero:                nota.numeroNota,
          email:                 nota.email,
          pdfPath:               outPath,
          razonSocialEmisor:     config.razonSocial || nota.razonSocialEmisor,
          nombreComercialEmisor: config.nombreComercial,
          logoUrl:               config.logoUrl,
          razonSocialComprador:  nota.razonSocial,
          fecha:                 nota.fechaEmision,
          total:                 nota.total,
        }))
        .catch(err => console.error('[email] NV:', err.message));
      });
    }
  } catch (err) {
    console.error('Error crear nota de venta:', err);
    if (err instanceof ErrorEquipos || err instanceof ErrorAnticipoNota) {
      return res.status(err.status || 400).json({ success: false, mensaje: err.message });
    }
    if (/Stock insuficiente|Producto no encontrado/.test(err.message || '')) {
      return res.status(400).json({ success: false, mensaje: err.message });
    }
    res.status(500).json({ success: false, mensaje: err.message });
  }
});

// ─── GET /api/notas-venta/:id/pdf  (RIDE A4 estilo SRI) ─────────────────────
router.get('/:id/pdf', async (req, res) => {
  return conPdfTemporal(async (outPath) => {
  try {
    const nota = await prisma.notas_venta.findFirst({
      where: { id: parseInt(req.params.id), empresaId: req.empresa.id },
    });
    if (!nota) return res.status(404).json({ success: false, mensaje: 'Nota de venta no encontrada' });

    const config = await getConfigSRI(req.empresa.id) || {};

    await generarRIDENotaVenta(nota, config, outPath);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="NV-${nota.numeroNota}.pdf"`);
    await enviarArchivoPdf(res, outPath);
  } catch (err) {
    console.error('Error generar PDF nota de venta:', err);
    if (!res.headersSent) res.status(500).json({ success: false, mensaje: 'Error al generar el PDF' });
  }
  });
});

// ─── GET /api/notas-venta/:id/recibo  (recibo POS 80mm) ─────────────────────
router.get('/:id/recibo', async (req, res) => {
  return conPdfTemporal(async (outPath) => {
  try {
    const nota = await prisma.notas_venta.findFirst({
      where: { id: parseInt(req.params.id), empresaId: req.empresa.id },
    });
    if (!nota) return res.status(404).json({ success: false, mensaje: 'Nota de venta no encontrada' });

    const config = await getConfigSRI(req.empresa.id) || {};

    await generarReciboNotaVenta(nota, config, outPath);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="Recibo-NV-${nota.numeroNota}.pdf"`);
    await enviarArchivoPdf(res, outPath);
  } catch (err) {
    console.error('Error generar recibo nota de venta:', err);
    if (!res.headersSent) res.status(500).json({ success: false, mensaje: 'Error al generar el recibo' });
  }
  });
});

// ─── PUT /api/notas-venta/:id/anular ─────────────────────────────────────────
router.put('/:id/anular', async (req, res) => {
  try {
    const { motivo } = req.body;
    const nota = await prisma.notas_venta.findFirst({
      where: { id: parseInt(req.params.id), empresaId: req.empresa.id },
    });
    if (!nota) return res.status(404).json({ success: false, mensaje: 'No encontrada' });
    if (nota.anulada) return res.status(400).json({ success: false, mensaje: 'Ya está anulada' });

    const actualizada = await prisma.$transaction(async (tx) => {
      // Condicional: dos anulaciones a la vez no deben devolver inventario ni saldo dos veces.
      const marcada = await tx.notas_venta.updateMany({
        where: { id: nota.id, empresaId: req.empresa.id, anulada: false },
        data: { anulada: true, motivoAnulacion: motivo || 'Anulada por el usuario' },
      });
      if (marcada.count !== 1) throw new ErrorAnticipoNota('Ya está anulada', 400);
      const anulada = await tx.notas_venta.findUnique({ where: { id: nota.id } });
      await devolverAnticiposNota(tx, { empresaId: req.empresa.id, pagos: anulada.pagos });

      await aplicarMovimientosVentaDesdeDetalles({
        tx,
        empresaId: req.empresa.id,
        usuarioId: req.usuario.id,
        detalles: nota.detalles || [],
        tipoDocumento: 'NOTA_VENTA',
        referencia: nota.numeroNota,
        metadata: { notaVentaId: nota.id, anulado: true },
        revertir: true,
      });

      await revertirVentaSeries(tx, {
        empresaId: req.empresa.id, detalles: nota.detalles || [],
        documentoTipo: 'NOTA_VENTA', documentoId: nota.id, numero: nota.numeroNota,
        usuarioId: req.usuario.id, motivo: motivo || 'Anulada por el usuario',
      });

      const pagosOriginales = Array.isArray(nota.pagos) && nota.pagos.length
        ? nota.pagos
        : [{ formaPago: nota.formaPago || 'Efectivo', total: Number(nota.total || 0) }];

      for (const pago of pagosConDinero(pagosOriginales)) {
        await registrarMovimientoCaja({
          tx,
          empresaId: req.empresa.id,
          usuarioId: req.usuario.id,
          fecha: new Date(),
          tipo: 'ANULACION_NOTA',
          monto: Number(pago.total || 0),
          descripcion: `Anulación de nota ${nota.numeroNota}`,
          referencia: nota.numeroNota,
          categoria: pago.formaPago || null,
          origenId: nota.id,
          esEfectivo: esEfectivo(pago),
          metadata: { notaVentaId: nota.id },
        });
      }

      await registrarMovimientosBancariosDeVenta({
        pagos: pagosOriginales,
        empresaId: req.empresa.id,
        fecha: new Date(),
        numero: nota.numeroNota,
        tipoDocumento: 'nota de venta',
        esReverso: true,
        db: tx,
      });

      return anulada;
    });

    try {
      await crearAsientoReversoNotaVentaAnulada({ notaVentaId: nota.id, usuarioId: req.usuario.id, fecha: new Date(), db: req.prisma });
    } catch (contErr) {
      console.error('Error creando reverso contable de nota de venta anulada:', contErr.message);
    }

    res.json({ success: true, data: actualizada });
  } catch (err) {
    res.status(err.status || 500).json({ success: false, mensaje: err.message });
  }
});

module.exports = router;
