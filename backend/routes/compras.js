const { LIMITES_IMPORTACION } = require('../utils/limitesSubida');
const conContextoSubida = require('../utils/subidaConContexto');
const { isDeepStrictEqual } = require('node:util');
const express = require('express');
const multer = require('multer');
const prisma = require('../config/prisma');
const { proteger, autorizarPermiso } = require('../middleware/auth');
const { soloFull, obtenerPlan } = require('../middleware/edition');
const { tienePermiso } = require('../utils/roles');
const { registrarPagoProveedor, METODOS_VALIDOS: METODOS_PAGO_PROVEEDOR } = require('./cxp');
const { requiereModulo } = require('../middleware/modulos');
const { registrarAuditoria } = require('../utils/auditoria');
const { aplicarMovimientoInventario } = require('../utils/inventario');
const { entradasDeCompra } = require('../utils/anulacionCompra');
const { registrarMovimientoCaja } = require('../utils/caja');
const { crearAsientoFacturaCompraRegistrada, crearAsientoReversoCompraAnulada, round2 } = require('../utils/contabilidad');
const { resolverOMarcarPendiente, registrarItemCompraPendiente } = require('../utils/comprasInventario');
const { obtenerConfiguracionSistemaOperativa } = require('../utils/configuracionSistema');
const {
  parsearFacturaCompraDesdeXml,
  obtenerXmlDesdeAutorizacion,
} = require('../utils/importacionProductos');
const {
  leerExcel,
  validarFilaCompra,
  construirDetallesCompra,
  generarPlantillaCompras,
} = require('../utils/importarComprasHistoricas');
const { extraerIdentificacionReceptorXml } = require('../utils/buzon');
const { necesitaRevisionCedula } = require('../utils/comprasFiscal');
const { ErrorEquipos } = require('../utils/equipos');
const { validarTextosCompra, mensajeLongitudCompra } = require('../utils/validacionCompra');
const { darDeBajaUnidadesCompra } = require('../utils/equiposVenta');
const {
  construirWhereCompras, estadoDeclaracionCompra, ACCIONES_LOTE, MAX_LOTE, aplicarCambioLote,
} = require('../utils/comprasFiltro');

const router = express.Router();
const { resolverVencimiento } = require('../utils/vencimientoCompra');
const upload = multer({ storage: multer.memoryStorage(), limits: LIMITES_IMPORTACION });

// Cache de columnas opcionales en facturas_compra (pueden no existir si migración pendiente)
let _colsCompra = null;
async function getColsCompra() {
  if (_colsCompra) return _colsCompra;
  const probar = async (col) => {
    try {
      await prisma.$queryRawUnsafe(`SELECT "${col}" FROM "facturas_compra" LIMIT 0`);
      return true;
    } catch {
      console.warn(`[compras] columna ${col} no existe — omitida`);
      return false;
    }
  };
  const [tipoGasto, anulada, motivoAnulacion, receptorEsRuc, tipoComprobante] = await Promise.all([
    probar('tipoGasto'), probar('anulada'), probar('motivoAnulacion'), probar('receptorEsRuc'), probar('tipoComprobante'),
  ]);
  _colsCompra = { tipoGasto, anulada, motivoAnulacion, receptorEsRuc, tipoComprobante };
  return _colsCompra;
}

router.use(proteger);
router.use(requiereModulo('comprasHabilitadas'));
router.use(autorizarPermiso('compras.gestionar'));
// soloFull (Medium/Pro) NO va a nivel de router — Lite ya puede registrar
// compras manualmente. Se aplica solo a las rutas de importación masiva abajo.

// Montado ANTES de cualquier ruta '/:id' para que Express no confunda
// "pendientes" con un id de compra.
router.use('/pendientes', require('./comprasPendientes'));

function limpiarTexto(valor) {
  return String(valor || '').trim();
}

function limpiarCodigo(valor) {
  return limpiarTexto(valor).toUpperCase();
}

const TIPOS_COMPROBANTE_COMPRA = new Set(['FACTURA', 'NOTA_VENTA', 'IMPORTACION']);
function normalizarTipoComprobante(valor) {
  const v = limpiarCodigo(valor);
  return TIPOS_COMPROBANTE_COMPRA.has(v) ? v : 'FACTURA';
}

function toNumber(valor, fallback = 0) {
  if (valor === null || valor === undefined || valor === '') return fallback;
  const normalizado = String(valor).replace(/,/g, '.').replace(/[^\d.-]/g, '');
  const numero = Number(normalizado);
  return Number.isFinite(numero) ? numero : fallback;
}

function toBoolean(valor, fallback = false) {
  if (typeof valor === 'boolean') return valor;
  if (valor === null || valor === undefined || valor === '') return fallback;
  return ['1', 'true', 'si', 'sí', 'on'].includes(String(valor).trim().toLowerCase());
}

function ensureArray(value) {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

function generarCodigoDesdeDescripcion(descripcion = '', index = 0) {
  const base = limpiarTexto(descripcion)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toUpperCase()
    .slice(0, 24);
  return base || `COMP-${String(index + 1).padStart(3, '0')}`;
}

function normalizarNumeroFactura(numeroFactura = '') {
  const limpio = limpiarTexto(numeroFactura);
  if (!limpio) return '';
  const soloDigitos = limpio.replace(/\D/g, '');
  if (soloDigitos.length === 15) {
    return `${soloDigitos.slice(0, 3)}-${soloDigitos.slice(3, 6)}-${soloDigitos.slice(6)}`;
  }
  return limpio;
}

async function upsertProveedorCompra(tx, {
  empresaId,
  proveedorId,
  tipoIdentificacionProveedor,
  identificacionProveedor,
  razonSocialProveedor,
  nombreComercialProveedor,
  direccionProveedor,
}) {
  const tipoIdentificacion = limpiarTexto(tipoIdentificacionProveedor);
  const identificacion = limpiarTexto(identificacionProveedor);
  const razonSocial = limpiarTexto(razonSocialProveedor);
  const nombreComercial = limpiarTexto(nombreComercialProveedor) || null;
  const direccion = limpiarTexto(direccionProveedor) || null;

  if (!tipoIdentificacion || !identificacion || !razonSocial) return null;

  const proveedorIdNum = proveedorId ? parseInt(proveedorId, 10) : null;
  let proveedor = null;

  if (proveedorIdNum) {
    proveedor = await tx.proveedores.findFirst({
      where: { id: proveedorIdNum, empresaId },
    });

    if (!proveedor) {
      throw new Error('Proveedor seleccionado no pertenece a la empresa activa');
    }
  }

  if (!proveedor) {
    proveedor = await tx.proveedores.findFirst({
      where: { empresaId, identificacion },
    });
  }

  if (proveedor) {
    return tx.proveedores.update({
      where: { id: proveedor.id },
      data: {
        tipoIdentificacion,
        identificacion,
        razonSocial,
        nombreComercial: nombreComercial || proveedor.nombreComercial,
        direccion: direccion || proveedor.direccion,
        activo: true,
      },
    });
  }

  return tx.proveedores.create({
    data: {
      empresaId,
      tipoIdentificacion,
      identificacion,
      razonSocial,
      nombreComercial,
      direccion,
      activo: true,
    },
  });
}

const DESTINOS_COMPRA = ['INVENTARIO', 'GASTO', 'ACTIVO_FIJO'];
const fueraDeInventario = (linea) => Boolean(linea?.destinoCompra) && linea.destinoCompra !== 'INVENTARIO';

function destinoDeLinea(detalle) {
  const destinoCompra = detalle?.destinoCompra;
  if (!destinoCompra) return { inventariable: toBoolean(detalle?.inventariable, true) };
  if (!DESTINOS_COMPRA.includes(destinoCompra)) throw new Error('Destino de línea no válido');
  return {
    destinoCompra,
    destinoConfirmado: toBoolean(detalle.destinoConfirmado, false),
    noDeducible: toBoolean(detalle.noDeducible, false),
    inventariable: destinoCompra === 'INVENTARIO',
  };
}

function normalizarDetalle(detalle, index = 0, original = null) {
  const descripcion = limpiarTexto(detalle?.descripcion || detalle?.nombre || '');
  const cantidad = original?.cantidad ?? Number(toNumber(detalle?.cantidad, 0).toFixed(3));
  const precioUnitario = original?.precioUnitario ?? Number(toNumber(detalle?.precioUnitario, 0).toFixed(4));
  const descuento = original?.descuento ?? Number(toNumber(detalle?.descuento, 0).toFixed(4));
  // No objeto de IVA (código 6) y Exenta de IVA (código 7) — dos categorías
  // legales distintas del SRI (tabla 17), ambas distintas de tarifa 0%.
  // Confirmado contra el XSD oficial del ATS: baseNoGraIva y baseImpExe son
  // 2 campos separados y obligatorios en detalleCompras — se combinaban en
  // un solo campo hasta esta sesión por una lectura incorrecta de la ficha
  // técnica en PDF. Una línea marcada con cualquiera de las dos nunca lleva IVA.
  const esNoObjetoIva = original ? original.porcentajeIva === 6 : toBoolean(detalle?.esNoObjetoIva, false);
  const esExentoIva = original ? original.porcentajeIva === 7 : toBoolean(detalle?.esExentoIva, false);
  const porcentajeIva = (esNoObjetoIva || esExentoIva) ? 0 : Math.max(0, Math.round(toNumber(detalle?.porcentajeIva, 0)));

  if (!descripcion) {
    throw new Error(`La descripción es obligatoria en la línea ${index + 1}`);
  }
  if (cantidad <= 0) {
    throw new Error(`La cantidad debe ser mayor a 0 en la línea ${index + 1}`);
  }
  if (precioUnitario < 0) {
    throw new Error(`El precio unitario no puede ser negativo en la línea ${index + 1}`);
  }

  const subtotal = original?.subtotal ?? Number(Math.max((cantidad * precioUnitario) - descuento, 0).toFixed(2));
  const totalIva = original?.totalIva ?? Number((subtotal * (porcentajeIva / 100)).toFixed(2));
  const total = original?.total ?? Number((subtotal + totalIva).toFixed(2));

  return {
    productoId: detalle?.productoId ? parseInt(detalle.productoId, 10) : null,
    codigoPrincipal: limpiarCodigo(detalle?.codigoPrincipal || generarCodigoDesdeDescripcion(descripcion, index)),
    codigoAuxiliar: limpiarTexto(detalle?.codigoAuxiliar || '') || null,
    descripcion,
    cantidad,
    precioUnitario,
    descuento,
    porcentajeIva,
    esNoObjetoIva,
    esExentoIva,
    subtotal,
    totalIva,
    total,
    ...(original?.valorIce ? { valorIce: original.valorIce } : {}),
    ...(original?.valorIrbpnr ? { valorIrbpnr: original.valorIrbpnr } : {}),
    // Destino de la línea: gasto y activo fijo nunca mueven inventario. Sin
    // destino (XML, buzón, móvil, API) todo sigue como antes.
    ...destinoDeLinea(detalle),
    precioVentaReferencial: Number(toNumber(detalle?.precioVentaReferencial, precioUnitario).toFixed(4)),
    utilidadPct: detalle?.utilidadPct != null ? Number(toNumber(detalle.utilidadPct, 0).toFixed(2)) : null,
  };
}

// GET /api/compras/exportar/csv — descarga CSV con los mismos filtros que el listado
router.get('/exportar/csv', async (req, res) => {
  try {
    const { fechaDesde, fechaHasta, busqueda } = req.query;
    const where = { empresaId: req.empresa.id };

    if (fechaDesde || fechaHasta) {
      where.fechaEmision = {};
      if (fechaDesde) where.fechaEmision.gte = new Date(fechaDesde);
      if (fechaHasta) {
        const hasta = new Date(fechaHasta);
        hasta.setHours(23, 59, 59, 999);
        where.fechaEmision.lte = hasta;
      }
    }

    const termino = limpiarTexto(busqueda);
    if (termino) {
      where.OR = [
        { razonSocialProveedor: { contains: termino, mode: 'insensitive' } },
        { identificacionProveedor: { contains: termino, mode: 'insensitive' } },
        { numeroFactura: { contains: termino, mode: 'insensitive' } },
      ];
    }

    const csvCols = await getColsCompra();
    const items = await prisma.facturas_compra.findMany({
      where,
      orderBy: { fechaEmision: 'desc' },
      take: 5000,
      select: {
        id: true,
        fechaEmision: true,
        numeroFactura: true,
        numeroAutorizacion: true,
        claveAcceso: true,
        razonSocialProveedor: true,
        identificacionProveedor: true,
        tipoIdentificacionProveedor: true,
        subtotal0: true,
        subtotal5: true,
        subtotal8: true,
        subtotal12: true,
        subtotal15: true,
        totalDescuento: true,
        totalIva: true,
        importeTotal: true,
        retencionIVA: true,
        retencionRenta: true,
        origenRegistro: true,
        registraInventario: true,
        egresoCajaRegistrado: true,
        movimientosInventario: true,
        ...(csvCols.anulada ? { anulada: true } : {}),
        ...(csvCols.motivoAnulacion ? { motivoAnulacion: true } : {}),
        observaciones: true,
        createdAt: true,
      },
    });

    const esc = (v) => {
      const s = String(v == null ? '' : v).replace(/"/g, '""');
      return `"${s}"`;
    };
    const fmtDate = (v) => v ? new Date(v).toLocaleDateString('es-EC') : '';
    const fmtNum = (v) => Number(v || 0).toFixed(2);

    const headers = [
      'ID', 'Fecha Emisión', 'Nro. Factura', 'Nro. Autorización', 'Clave de Acceso',
      'Proveedor', 'RUC/CI Proveedor', 'Tipo ID',
      'Subtotal 0%', 'Subtotal 5%', 'Subtotal 8% turismo', 'Subtotal 15%', 'Descuento', 'IVA', 'Total',
      'Retención IVA', 'Retención Renta',
      'Origen', 'Inventario', 'Egreso Caja', 'Movimientos Inv',
      'Anulada', 'Motivo Anulación', 'Observaciones', 'Fecha Registro',
    ];

    const rows = items.map((r) => [
      r.id, fmtDate(r.fechaEmision), r.numeroFactura, r.numeroAutorizacion || '', r.claveAcceso || '',
      r.razonSocialProveedor, r.identificacionProveedor, r.tipoIdentificacionProveedor,
      fmtNum(r.subtotal0), fmtNum(r.subtotal5), fmtNum(r.subtotal8), fmtNum(r.subtotal15),
      fmtNum(r.totalDescuento), fmtNum(r.totalIva), fmtNum(r.importeTotal),
      fmtNum(r.retencionIVA), fmtNum(r.retencionRenta),
      r.origenRegistro, r.registraInventario ? 'Sí' : 'No', r.egresoCajaRegistrado ? 'Sí' : 'No', r.movimientosInventario,
      r.anulada ? 'Sí' : 'No', r.motivoAnulacion || '', r.observaciones || '', fmtDate(r.createdAt),
    ].map(esc).join(','));

    const csv = [headers.map(esc).join(','), ...rows].join('\r\n');
    const fecha = new Date().toISOString().slice(0, 10);

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="compras-${fecha}.csv"`);
    res.send('\uFEFF' + csv); // BOM para Excel
  } catch (error) {
    console.error('GET /compras/exportar/csv:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo exportar el CSV de compras' });
  }
});

// GET /api/compras/exportar/xlsx — Excel con los mismos filtros que el listado
// GET /api/compras/exportar/pdf — PDF con los mismos filtros que el listado (PDFKit)
router.get('/exportar/pdf', async (req, res) => {
  try {
    const PDFDocument = require('pdfkit');
    const { registrarFuentesPdf } = require('../utils/pdfFonts');
    // Mismos filtros que el listado (incluye "Declaración" y "A revisar (cédula)").
    const cols = await getColsCompra();
    const where = construirWhereCompras(req.query, req.empresa.id, { tipoGastoDisponible: cols.tipoGasto });

    const [items, cfg] = await Promise.all([
      prisma.facturas_compra.findMany({
        where, orderBy: { fechaEmision: 'desc' }, take: 5000,
        select: {
          fechaEmision: true, numeroFactura: true, razonSocialProveedor: true,
          identificacionProveedor: true, subtotal0: true, subtotal12: true, subtotal15: true,
          totalIva: true, importeTotal: true,
          ...(cols.anulada ? { anulada: true } : {}),
        },
      }),
      prisma.configuracion_sri.findFirst({
        where: { empresaId: req.empresa.id },
        select: { razonSocial: true, ruc: true, dirMatriz: true },
      }),
    ]);

    const fecha = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="compras-${fecha}.pdf"`);

    const doc = new PDFDocument({ size: 'A4', margins: { top: 32, bottom: 32, left: 32, right: 32 }, autoFirstPage: true });
    registrarFuentesPdf(doc);
    doc.pipe(res);

    const ML = 32, W = 531;
    const NEGRO = '#1e293b', GRIS = '#64748b', VERDE = '#0f766e';
    const ROWH = 14;

    // COLS: x, w, label, align
    const COLS = [
      { x: ML,      w: 50,  label: 'Fecha',      align: 'left' },
      { x: ML+50,   w: 80,  label: 'N° Factura', align: 'left' },
      { x: ML+130,  w: 135, label: 'Proveedor',  align: 'left' },
      { x: ML+265,  w: 65,  label: 'RUC/CI',     align: 'left' },
      { x: ML+330,  w: 42,  label: 'Base 0%',    align: 'right' },
      { x: ML+372,  w: 43,  label: 'Base 15%',   align: 'right' },
      { x: ML+415,  w: 38,  label: 'IVA',        align: 'right' },
      { x: ML+453,  w: 52,  label: 'Total',      align: 'right' },
      { x: ML+505,  w: 26,  label: 'Est.',       align: 'center' },
    ];

    let y = 32;
    const drawHeader = () => {
      doc.fontSize(12).font('Helvetica-Bold').fillColor(NEGRO)
         .text(cfg?.razonSocial || '', ML, y, { width: W });
      y = doc.y + 2;
      doc.fontSize(8).font('Helvetica').fillColor(GRIS)
         .text(`RUC: ${cfg?.ruc || '—'}  |  Generado: ${new Date().toLocaleString('es-EC', { timeZone: 'America/Guayaquil' })}`, ML, y, { width: W });
      y = doc.y + 8;
      doc.fontSize(13).font('Helvetica-Bold').fillColor(VERDE).text('LIBRO DE COMPRAS', ML, y, { width: W });
      y = doc.y + 4;
      let sub = `${items.length} registro(s)`;
      if (fechaDesde || fechaHasta) sub += `  |  Del ${fechaDesde || '—'} al ${fechaHasta || '—'}`;
      if (termino) sub += `  |  Búsqueda: "${termino}"`;
      doc.fontSize(7.5).font('Helvetica').fillColor(GRIS).text(sub, ML, y, { width: W });
      y = doc.y + 10;
      doc.moveTo(ML, y).lineTo(ML + W, y).lineWidth(1).stroke(VERDE);
      y += 6;
    };

    const drawColHeaders = () => {
      doc.rect(ML, y - 1, W, ROWH + 2).fill('#ecfeff');
      doc.fontSize(7.5).font('Helvetica-Bold').fillColor(VERDE);
      COLS.forEach(c => doc.text(c.label, c.x, y, { width: c.w, align: c.align, lineBreak: false }));
      y += ROWH;
      doc.moveTo(ML, y).lineTo(ML + W, y).lineWidth(0.4).stroke('#94a3b8');
      y += 3;
    };

    drawHeader();
    drawColHeaders();

    const fmtDate = (v) => v ? new Date(v).toLocaleDateString('es-EC') : '';
    const fmtNum  = (v) => `$${Number(v || 0).toFixed(2)}`;

    let totBase0 = 0, totBase15 = 0, totIva = 0, totTotal = 0;
    let rowIdx = 0;

    for (const r of items) {
      if (y > doc.page.height - 64) {
        doc.addPage();
        y = 32;
        drawColHeaders();
      }
      if (rowIdx % 2 === 1) {
        doc.rect(ML, y - 1, W, ROWH + 1).fill('#f8fafc');
      }
      doc.fontSize(7.5).font('Helvetica').fillColor(r.anulada ? '#94a3b8' : NEGRO);
      const cells = [
        fmtDate(r.fechaEmision), r.numeroFactura || '',
        (r.razonSocialProveedor || '').slice(0, 28), r.identificacionProveedor || '',
        fmtNum(r.subtotal0), fmtNum(r.subtotal15), fmtNum(r.totalIva), fmtNum(r.importeTotal),
        r.anulada ? 'Anul' : 'OK',
      ];
      COLS.forEach((c, i) => doc.text(cells[i], c.x, y, { width: c.w, align: c.align, lineBreak: false }));
      y += ROWH;

      totBase0  += Number(r.subtotal0  || 0);
      totBase15 += Number(r.subtotal15 || 0);
      totIva    += Number(r.totalIva   || 0);
      totTotal  += Number(r.importeTotal || 0);
      rowIdx++;
    }

    // Totals
    if (y > doc.page.height - 48) { doc.addPage(); y = 32; }
    doc.moveTo(ML, y).lineTo(ML + W, y).lineWidth(0.6).stroke('#94a3b8');
    y += 4;
    doc.rect(ML, y - 1, W, ROWH + 2).fill('#ecfeff');
    doc.fontSize(7.5).font('Helvetica-Bold').fillColor(VERDE);
    const tots = ['', 'TOTALES', '', '', fmtNum(totBase0), fmtNum(totBase15), fmtNum(totIva), fmtNum(totTotal), ''];
    COLS.forEach((c, i) => doc.text(tots[i], c.x, y, { width: c.w, align: c.align, lineBreak: false }));

    doc.end();
  } catch (error) {
    console.error('GET /compras/exportar/pdf:', error);
    if (!res.headersSent) res.status(500).json({ success: false, mensaje: 'No se pudo generar el PDF de compras' });
  }
});

router.get('/exportar/xlsx', async (req, res) => {
  try {
    const ExcelJS = require('exceljs');
    // Mismos filtros que el listado (incluye "Declaración" y "A revisar (cédula)").
    const cols = await getColsCompra();
    const where = construirWhereCompras(req.query, req.empresa.id, { tipoGastoDisponible: cols.tipoGasto });

    const items = await prisma.facturas_compra.findMany({
      where,
      orderBy: { fechaEmision: 'desc' },
      take: 5000,
      select: {
        id: true, fechaEmision: true, numeroFactura: true, numeroAutorizacion: true,
        razonSocialProveedor: true, identificacionProveedor: true,
        subtotal0: true, subtotal5: true, subtotal8: true, subtotal12: true, subtotal15: true,
        totalDescuento: true, totalIva: true, importeTotal: true,
        retencionIVA: true, retencionRenta: true,
        origenRegistro: true,
        ...(cols.tipoGasto ? { tipoGasto: true } : {}),
        ...(cols.anulada ? { anulada: true } : {}),
        observaciones: true,
        createdAt: true,
      },
    });

    // xlsx (SheetJS community) no permite escribir el TIPO real de celda de
    // forma confiable desde un array de arrays de texto — aoa_to_sheet()
    // infería el tipo del valor JS que se le pasaba, y como los montos y
    // fechas ya venían pre-formateados a string (fmtNum/fmtDate), todo el
    // archivo salía con columnas de texto, no numéricas/fecha reales (no se
    // puede sumar, ordenar numéricamente ni usar en fórmulas de Excel — así
    // lo reportó el usuario). exceljs sí escribe números/fechas reales con
    // su propio numFmt — mismo cambio ya aplicado en el Libro Mayor de
    // Contabilidad por el mismo motivo.
    const FORMATO_MONEDA = '"$"#,##0.00';
    const ESTILO_ENCABEZADO = {
      font: { bold: true, color: { argb: 'FF1E293B' } },
      fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } },
      border: { bottom: { style: 'thin', color: { argb: 'FF94A3B8' } } },
    };

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'AELA ERP';
    workbook.created = new Date();
    const ws = workbook.addWorksheet('Compras');
    ws.columns = [
      { header: 'ID',                key: 'id',            width: 6 },
      { header: 'Fecha Emisión',     key: 'fechaEmision',   width: 12 },
      { header: 'Nro Factura',       key: 'numeroFactura',  width: 22 },
      { header: 'Nro Autorización',  key: 'numeroAutorizacion', width: 30 },
      { header: 'Proveedor',         key: 'proveedor',      width: 36 },
      { header: 'RUC/CI Proveedor',  key: 'ruc',             width: 14 },
      { header: 'Subtotal 0%',       key: 'subtotal0',       width: 11 },
      { header: 'Subtotal 5%',       key: 'subtotal5',       width: 10 },
      { header: 'Subtotal 8% turismo', key: 'subtotal8', width: 16 },
      { header: 'Subtotal 12%',      key: 'subtotal12',      width: 11 },
      { header: 'Subtotal 15%',      key: 'subtotal15',      width: 11 },
      { header: 'Descuento',         key: 'descuento',       width: 10 },
      { header: 'IVA',               key: 'iva',             width: 10 },
      { header: 'Total',             key: 'total',           width: 12 },
      { header: 'Retención IVA',     key: 'retencionIva',    width: 13 },
      { header: 'Retención Renta',   key: 'retencionRenta',  width: 14 },
      { header: 'Origen',            key: 'origen',          width: 14 },
      { header: 'Tipo Gasto',        key: 'tipoGasto',       width: 20 },
      { header: 'Anulada',           key: 'anulada',         width: 8 },
      { header: 'Observaciones',     key: 'observaciones',   width: 30 },
      { header: 'Fecha Registro',    key: 'fechaRegistro',   width: 12 },
    ];
    ws.getRow(1).eachCell((cell) => Object.assign(cell, ESTILO_ENCABEZADO));

    const montoCols = ['subtotal0', 'subtotal5', 'subtotal8', 'subtotal12', 'subtotal15', 'descuento', 'iva', 'total', 'retencionIva', 'retencionRenta'];
    items.forEach((r) => {
      const fila = ws.addRow({
        id: r.id,
        fechaEmision: r.fechaEmision ? new Date(r.fechaEmision) : null,
        numeroFactura: r.numeroFactura,
        numeroAutorizacion: r.numeroAutorizacion || '',
        proveedor: r.razonSocialProveedor,
        ruc: r.identificacionProveedor,
        subtotal0: Number(r.subtotal0 || 0),
        subtotal5: Number(r.subtotal5 || 0),
        subtotal8: Number(r.subtotal8 || 0),
        subtotal12: Number(r.subtotal12 || 0),
        subtotal15: Number(r.subtotal15 || 0),
        descuento: Number(r.totalDescuento || 0),
        iva: Number(r.totalIva || 0),
        total: Number(r.importeTotal || 0),
        retencionIva: Number(r.retencionIVA || 0),
        retencionRenta: Number(r.retencionRenta || 0),
        origen: r.origenRegistro || 'MANUAL',
        tipoGasto: r.tipoGasto || '',
        anulada: r.anulada ? 'Sí' : 'No',
        observaciones: r.observaciones || '',
        fechaRegistro: r.createdAt ? new Date(r.createdAt) : null,
      });
      fila.getCell('fechaEmision').numFmt = 'dd/mm/yyyy';
      fila.getCell('fechaRegistro').numFmt = 'dd/mm/yyyy';
      montoCols.forEach((k) => { fila.getCell(k).numFmt = FORMATO_MONEDA; });
    });
    ws.views = [{ state: 'frozen', ySplit: 1 }];

    const fecha = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="compras-${fecha}.xlsx"`);
    await workbook.xlsx.write(res);
    res.end();
  } catch (error) {
    console.error('GET /compras/exportar/xlsx:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo exportar el Excel de compras' });
  }
});

router.get('/', async (req, res) => {
  try {
    const { page = 1 } = req.query;
    // 15 por defecto; el contador puede pedir hasta 200 por página para revisar.
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 15, 1), 200);
    const skip = (Math.max(parseInt(page, 10) || 1, 1) - 1) * limit;

    // ─── Cache de columnas disponibles ──────────────────────────
    const cols = await getColsCompra();
    const usarTipoGasto = cols.tipoGasto;

    // Fechas, proveedor/RUC/número, origen, "a revisar (cédula)", tipo de gasto
    // y estado frente a la declaración — el mismo filtro que usa POST /lote.
    const whereTipoGasto = construirWhereCompras(req.query, req.empresa.id, { tipoGastoDisponible: usarTipoGasto });

    const selectConTipoGasto = {
      id: true, proveedorId: true, numeroFactura: true, numeroAutorizacion: true,
      fechaEmision: true, razonSocialProveedor: true, identificacionProveedor: true,
      subtotal0: true, subtotal5: true, subtotal8: true, subtotal12: true, subtotal15: true, totalIva: true,
      importeTotal: true, registraInventario: true, egresoCajaRegistrado: true,
      movimientosInventario: true, origenRegistro: true, cuentaGastoId: true,
      ...(cols.tipoGasto ? { tipoGasto: true } : {}),
      ...(cols.anulada ? { anulada: true } : {}),
      ...(cols.motivoAnulacion ? { motivoAnulacion: true } : {}),
      ...(cols.receptorEsRuc ? { receptorEsRuc: true, aprobadaPorContador: true } : {}),
      ...(cols.tipoComprobante ? { tipoComprobante: true } : {}),
      esGastoPersonal: true,
      createdAt: true,
    };

    // ─── Consultas en paralelo: paginado + conteo + stats globales ──
    const [total, items, agr] = await Promise.all([
      prisma.facturas_compra.count({ where: whereTipoGasto }),
      prisma.facturas_compra.findMany({
        where: whereTipoGasto,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
        select: selectConTipoGasto,
      }),
      // Totales globales del filtro (no solo la página actual)
      prisma.facturas_compra.aggregate({
        where: whereTipoGasto,
        _sum: { subtotal0: true, subtotal5: true, subtotal8: true, subtotal12: true, subtotal15: true, totalIva: true, importeTotal: true },
      }),
    ]);

    // Cuántas del filtro cuentan para la declaración, cuántas esperan el check
    // del contador y cuántas no cuentan (anuladas / gasto personal).
    let resumenDeclaracion = null;
    try {
      const contar = (declaracion) => prisma.facturas_compra.count({
        where: construirWhereCompras({ ...req.query, declaracion }, req.empresa.id, { tipoGastoDisponible: usarTipoGasto }),
      });
      const [cuentan, pendientes, noCuentan] = await Promise.all([contar('CUENTA'), contar('PENDIENTE'), contar('NO_CUENTA')]);
      resumenDeclaracion = { cuentan, pendientes, noCuentan };
    } catch (err) {
      console.error('GET /compras resumenDeclaracion:', err.message);
    }

    // Resumen por clasificación de gasto (todos los registros del filtro)
    let resumenGrupos = [];
    if (usarTipoGasto) {
      try {
        const grupos = await prisma.facturas_compra.groupBy({
          by: ['tipoGasto'],
          where: whereTipoGasto,
          _count: { id: true },
          _sum: { subtotal0: true, subtotal5: true, subtotal8: true, subtotal12: true, subtotal15: true, totalIva: true, importeTotal: true },
        });
        resumenGrupos = grupos.map((g) => ({
          tipo:   g.tipoGasto || 'SIN_CLASIFICAR',
          count:  g._count.id,
          base0:  Number(g._sum.subtotal0  || 0),
          base8: Number(g._sum.subtotal8 || 0),
          base15: Number(g._sum.subtotal15 || 0) + Number(g._sum.subtotal5 || 0),
          iva:    Number(g._sum.totalIva   || 0),
          total:  Number(g._sum.importeTotal || 0),
        })).sort((a, b) => b.total - a.total);
      } catch { /* tipoGasto aún no migrado */ }
    }

    const totalesGenerales = {
      base0:  Number(agr._sum.subtotal0   || 0),
      base8: Number(agr._sum.subtotal8 || 0),
      base15: Number(agr._sum.subtotal15  || 0) + Number(agr._sum.subtotal5 || 0),
      iva:    Number(agr._sum.totalIva    || 0),
      total:  Number(agr._sum.importeTotal || 0),
    };

    // Marca por fila si ya existe el asiento contable COMPRA correspondiente
    const referencias = items.map((it) => `COMP-${it.id}`);
    const asientosExistentes = referencias.length
      ? await prisma.asientos_contables.findMany({
          where: { empresaId: req.empresa.id, tipo: 'COMPRA', referencia: { in: referencias } },
          select: { referencia: true, cerrado: true },
        })
      : [];
    const asientoMap = new Map(asientosExistentes.map((a) => [a.referencia, a]));
    const itemsConAsiento = items.map((it) => ({
      ...it,
      tieneAsientoContable: asientoMap.has(`COMP-${it.id}`),
      asientoCerrado: asientoMap.get(`COMP-${it.id}`)?.cerrado || false,
      // Solo tiene sentido para receptorEsRuc===false: si es de antes del
      // corte, ya cuenta automáticamente y no necesita que el contador la revise.
      necesitaRevisionCedula: it.receptorEsRuc === false && !it.aprobadaPorContador && necesitaRevisionCedula(it.fechaEmision),
      // CUENTA | APROBADA | PENDIENTE | GASTO_PERSONAL | ANULADA (columna "Declaración")
      estadoDeclaracion: estadoDeclaracionCompra(it),
    }));

    res.json({
      success: true,
      data: itemsConAsiento,
      total,
      pages: Math.ceil(total / limit),
      resumenDeclaracion,
      totalesGenerales,
      resumenGrupos,
    });
  } catch (error) {
    // Log completo para diagnóstico en producción
    console.error('GET /compras error:', {
      message: error?.message,
      code: error?.code,
      meta: error?.meta,
      stack: error?.stack?.split('\n').slice(0, 5).join(' | '),
    });
    res.status(500).json({ success: false, mensaje: 'No se pudo cargar el listado de compras', _debug: error?.message });
  }
});

// GET /api/compras/notas-credito — notas de crédito recibidas de proveedores (tipoDocumento '04')
// Provienen del buzón SRI / docs_recibidos_otros
// IMPORTANTE: debe registrarse antes de GET /:id — de lo contrario Express matchea
// "notas-credito" como si fuera un :id y nunca llega a este handler.
// POST /api/compras/lote — acciones sobre varias facturas a la vez (contador).
//   body: { ids: [1,2,3] }  ó  { filtros: { …los mismos de GET /compras } }
//         accion: aprobar | quitarAprobacion | gastoPersonal | noGastoPersonal | tipoGasto
//         valor:  (solo tipoGasto) SALUD, EDUCACION, … o '' para quitar
// Nunca toca compras anuladas. "aprobar"/"quitarAprobacion" solo cambian las
// facturadas a cédula (las facturadas al RUC ya cuentan solas).
router.post('/lote', autorizarPermiso('compras.gestionar'), async (req, res) => {
  try {
    const { ids, filtros, accion, valor } = req.body || {};
    if (!ACCIONES_LOTE.includes(accion)) {
      return res.status(400).json({ success: false, mensaje: 'Acción no válida' });
    }

    const empresaId = req.empresa.id;
    let where;
    if (Array.isArray(ids)) {
      const lista = [...new Set(ids.map((x) => parseInt(x, 10)).filter((x) => Number.isInteger(x) && x > 0))];
      if (!lista.length) return res.status(400).json({ success: false, mensaje: 'No hay facturas seleccionadas' });
      if (lista.length > MAX_LOTE) return res.status(400).json({ success: false, mensaje: `Máximo ${MAX_LOTE} facturas por vez` });
      where = { empresaId, id: { in: lista } };
    } else if (filtros && typeof filtros === 'object') {
      const cols = await getColsCompra();
      where = construirWhereCompras(filtros, empresaId, { tipoGastoDisponible: cols.tipoGasto });
    } else {
      return res.status(400).json({ success: false, mensaje: 'Indique las facturas (ids) o el filtro' });
    }

    // Misma lógica que el asistente IA: utils/comprasFiltro.js
    const r = await aplicarCambioLote(prisma, where, accion, valor);

    await registrarAuditoria({
      usuarioId: req.usuario.id,
      accion: 'UPDATE_LOTE',
      tabla: 'facturas_compra',
      datosNuevos: {
        accion, valor: valor ?? null, cambio: r.cambio.data,
        seleccionadas: r.seleccionadas, actualizadas: r.actualizadas,
        ...(Array.isArray(ids) ? { ids: ids.slice(0, 500) } : { filtros }),
      },
      req,
    });

    return res.json({ success: true, seleccionadas: r.seleccionadas, actualizadas: r.actualizadas, sinEfecto: r.sinEfecto, mensaje: r.mensaje });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, mensaje: error.message });
    console.error('POST /compras/lote:', error);
    return res.status(500).json({ success: false, mensaje: 'No se pudo aplicar la acción a las facturas' });
  }
});

router.get('/notas-credito', autorizarPermiso('compras.gestionar'), async (req, res) => {
  try {
    const empresaId = req.empresa.id;
    const { busqueda, fechaDesde, fechaHasta, page = 1, limit = 50 } = req.query;
    const skip = (parseInt(page) - 1) * parseInt(limit);

    const where = { empresaId, tipoDocumento: '04' };
    if (busqueda) {
      where.OR = [
        { razonSocialEmisor: { contains: busqueda, mode: 'insensitive' } },
        { rucEmisor: { contains: busqueda } },
        { claveAcceso: { contains: busqueda } },
      ];
    }
    if (fechaDesde || fechaHasta) {
      where.fechaEmision = {};
      if (fechaDesde) where.fechaEmision.gte = new Date(fechaDesde);
      if (fechaHasta) {
        const fd = new Date(fechaHasta);
        fd.setHours(23, 59, 59, 999);
        where.fechaEmision.lte = fd;
      }
    }

    const [total, notas] = await Promise.all([
      prisma.docs_recibidos_otros.count({ where }),
      prisma.docs_recibidos_otros.findMany({
        where,
        orderBy: { fechaEmision: 'desc' },
        skip,
        take: parseInt(limit),
      }),
    ]);

    res.json({ success: true, data: notas, total, page: parseInt(page), limit: parseInt(limit) });
  } catch (error) {
    console.error('GET /compras/notas-credito:', error);
    res.status(500).json({ success: false, mensaje: 'Error al obtener notas de crédito' });
  }
});

router.get('/:id', async (req, res) => {
  try {
    const compra = await prisma.facturas_compra.findFirst({
      where: {
        id: parseInt(req.params.id, 10),
        empresaId: req.empresa.id,
      },
      include: {
        emisor: {
          select: { id: true, nombre: true, username: true },
        },
        proveedor: {
          select: {
            id: true,
            identificacion: true,
            razonSocial: true,
            activo: true,
          },
        },
        retenciones: {
          where: { anulada: false },
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            numeroRetencion: true,
            fechaEmision: true,
            totalRetenido: true,
            estadoSri: true,
            numeroAutorizacion: true,
          },
        },
      },
    });

    if (!compra) {
      return res.status(404).json({ success: false, mensaje: 'Factura de compra no encontrada' });
    }

    // Enriquecer con nombre de cuenta de gasto si está configurada
    let cuentaGasto = null;
    if (compra.cuentaGastoId) {
      cuentaGasto = await prisma.plan_cuentas.findFirst({
        where: { id: compra.cuentaGastoId },
        select: { id: true, codigo: true, nombre: true, tipo: true },
      });
    }

    // Verificar si ya existe un asiento contable para esta compra
    const asientoExistente = await prisma.asientos_contables.findFirst({
      where: { empresaId: compra.empresaId, tipo: 'COMPRA', referencia: `COMP-${compra.id}` },
      select: { id: true, numero: true, cerrado: true },
    });

    res.json({
      success: true,
      data: {
        ...compra,
        cuentaGasto,
        tieneAsientoContable: Boolean(asientoExistente),
        asientoId: asientoExistente?.id || null,
        asientoCerrado: asientoExistente?.cerrado || false,
        necesitaRevisionCedula: compra.receptorEsRuc === false && !compra.aprobadaPorContador && necesitaRevisionCedula(compra.fechaEmision),
      },
    });
  } catch (error) {
    console.error('GET /compras/:id:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo cargar la compra' });
  }
});

// ─── POST /:id/reparar-proveedor — rellena datos de proveedor vacíos desde el XML guardado ───
// Para compras importadas (Buzón SRI / XML) cuyos campos de proveedor quedaron
// vacíos (identificacion, razón social, dirección, tipo identificación) por
// algún problema puntual de parseo. Re-lee el XML original (xmlOrigen) y solo
// completa los campos que están vacíos — nunca sobrescribe datos ya presentes
// (por si fueron editados manualmente).
router.post('/:id/reparar-proveedor', async (req, res) => {
  try {
    const compra = await prisma.facturas_compra.findFirst({
      where: { id: parseInt(req.params.id, 10), empresaId: req.empresa.id },
      select: {
        id: true, xmlOrigen: true,
        identificacionProveedor: true, razonSocialProveedor: true,
        direccionProveedor: true, tipoIdentificacionProveedor: true, nombreComercialProveedor: true,
      },
    });
    if (!compra) return res.status(404).json({ success: false, mensaje: 'Compra no encontrada' });
    if (!compra.xmlOrigen) {
      return res.status(400).json({ success: false, mensaje: 'Esta compra no tiene el XML original guardado — no se puede reparar automáticamente.' });
    }

    const datos = parsearFacturaCompraDesdeXml(compra.xmlOrigen);
    const p = datos.proveedor;

    const cambios = {};
    if (!compra.identificacionProveedor && p.identificacionProveedor) cambios.identificacionProveedor = p.identificacionProveedor;
    if (!compra.razonSocialProveedor && p.razonSocialProveedor) cambios.razonSocialProveedor = p.razonSocialProveedor;
    if (!compra.direccionProveedor && p.direccionProveedor) cambios.direccionProveedor = p.direccionProveedor;
    if (!compra.tipoIdentificacionProveedor && p.tipoIdentificacionProveedor) cambios.tipoIdentificacionProveedor = p.tipoIdentificacionProveedor;
    if (!compra.nombreComercialProveedor && p.nombreComercialProveedor) cambios.nombreComercialProveedor = p.nombreComercialProveedor;

    if (Object.keys(cambios).length === 0) {
      return res.json({ success: true, reparado: false, mensaje: 'El XML original tampoco trae estos datos del proveedor — revisa el comprobante manualmente.' });
    }

    const actualizada = await prisma.facturas_compra.update({ where: { id: compra.id }, data: cambios });
    res.json({ success: true, reparado: true, data: actualizada });
  } catch (error) {
    console.error('POST /compras/:id/reparar-proveedor:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo reparar los datos del proveedor' });
  }
});

// Restituye importes de una compra existente desde su comprobante original.
router.post('/:id/conciliar-xml', async (req, res) => {
  try {
    const compraId = Number(req.params.id);
    const empresaId = req.empresa.id;
    if (!Number.isInteger(compraId) || compraId <= 0) {
      return res.status(400).json({ success: false, mensaje: 'Compra inválida' });
    }

    const resultado = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM facturas_compra WHERE id = ${compraId} AND "empresaId" = ${empresaId} FOR UPDATE`;
      const compra = await tx.facturas_compra.findFirst({ where: { id: compraId, empresaId } });
      if (!compra) return { status: 404, mensaje: 'Compra no encontrada' };
      if (compra.anulada || compra.tipoComprobante !== 'FACTURA' || !compra.xmlOrigen) {
        return { status: 409, mensaje: 'La conciliación requiere una factura activa con su XML guardado' };
      }

      const xml = parsearFacturaCompraDesdeXml(compra.xmlOrigen);
      const clave = compra.claveAcceso || compra.numeroAutorizacion;
      const lineas = ensureArray(compra.detalles);
      const mismoComprobante = clave && xml.comprobante.claveAcceso === clave &&
        xml.comprobante.numeroFactura === compra.numeroFactura &&
        xml.proveedor.identificacionProveedor === compra.identificacionProveedor;
      const mismasLineas = lineas.length > 0 && lineas.length === xml.detalles.length &&
        lineas.every((linea, i) => {
          const original = xml.detalles[i];
          return limpiarCodigo(linea.codigoPrincipal) === original.codigoPrincipal &&
            Number(linea.cantidad) === original.cantidad &&
            Number(Number(linea.precioUnitario).toFixed(4)) === Number(original.precioUnitario.toFixed(4));
        });
      if (!mismoComprobante || !mismasLineas) {
        return { status: 409, mensaje: 'El XML no coincide con la identidad de la factura o sus líneas de compra' };
      }

      const importes = { ...xml.totales, valorIce: xml.totales.valorIce || null };
      delete importes.valorIrbpnr;
      const detalles = lineas.map((linea, i) => {
        const { descuento, subtotal, totalIva, total, porcentajeIva, valorIce, valorIrbpnr } = xml.detalles[i];
        const { valorIce: _ice, valorIrbpnr: _irbpnr, ...resto } = linea;
        return {
          ...resto, descuento, subtotal, totalIva, total,
          porcentajeIva: [6, 7].includes(porcentajeIva) ? 0 : porcentajeIva,
          esNoObjetoIva: porcentajeIva === 6,
          esExentoIva: porcentajeIva === 7,
          ...(valorIce ? { valorIce } : {}),
          ...(valorIrbpnr ? { valorIrbpnr } : {}),
        };
      });

      const datosAnteriores = Object.fromEntries(Object.keys(importes).map((campo) => [campo, Number(compra[campo])]));
      const cambiaImportes = Object.entries(importes).some(([campo, valor]) => datosAnteriores[campo] !== Number(valor));
      const data = { ...importes, detalles, pagos: xml.pagos };
      const cambianDetalles = !isDeepStrictEqual(lineas, detalles);
      if (!cambiaImportes && !cambianDetalles && isDeepStrictEqual(compra.pagos, data.pagos)) {
        return { mensaje: 'Los importes de la compra ya coinciden con el XML' };
      }

      const asiento = await tx.asientos_contables.findFirst({
        where: { empresaId, tipo: 'COMPRA', referencia: `COMP-${compraId}` },
      });
      const fechas = [compra.fechaEmision, asiento?.fecha].filter(Boolean);
      const periodoCerrado = await tx.periodos_contables.findFirst({
        where: {
          empresaId, estado: { not: 'ABIERTO' },
          OR: fechas.map((fecha) => ({
            fechaInicio: { lt: new Date(new Date(fecha).setUTCHours(24, 0, 0, 0)) },
            fechaFin: { gte: new Date(new Date(fecha).setUTCHours(0, 0, 0, 0)) },
          })),
        },
      });
      if (periodoCerrado || asiento?.cerrado || asiento?.bloqueado) {
        return { status: 409, mensaje: 'El período contable o el asiento de la compra está cerrado o bloqueado' };
      }
      if (cambiaImportes && (compra.egresoCajaRegistrado ||
        await tx.movimientos_caja_chica.count({ where: { empresaId, facturaCompraId: compraId } }) ||
        await tx.pagos_proveedor.count({ where: { empresaId, compraId, anulado: false } }) ||
        await tx.retenciones.count({ where: { empresaId, compraId, anulada: false } }))) {
        return { status: 409, mensaje: 'La compra tiene pagos, caja o retenciones vinculados que requieren revisión contable' };
      }

      await tx.facturas_compra.update({ where: { id: compraId }, data });
      if (asiento && (cambiaImportes || cambianDetalles)) {
        await crearAsientoFacturaCompraRegistrada({
          compraId, db: tx, actualizarExistente: true,
        });
      }
      return { datosAnteriores, importes, mensaje: 'Importes conciliados con el XML original' };
    }, { isolationLevel: 'Serializable' });

    if (resultado.status) return res.status(resultado.status).json({ success: false, mensaje: resultado.mensaje });
    if (resultado.importes) {
      await registrarAuditoria({
        usuarioId: req.usuario.id, accion: 'UPDATE', tabla: 'facturas_compra', registroId: compraId,
        datosAnteriores: resultado.datosAnteriores, datosNuevos: resultado.importes, req,
      });
    }
    res.json({ success: true, conciliada: Boolean(resultado.importes), mensaje: resultado.mensaje });
  } catch (error) {
    if (['P2025', 'P2034'].includes(error.code)) {
      return res.status(409).json({ success: false, mensaje: 'La compra o el asiento cambió durante la conciliación. Vuelva a revisar el registro' });
    }
    console.error('POST /compras/:id/conciliar-xml:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo conciliar la compra con el XML' });
  }
});

// ─── POST /backfill-receptor-ruc — marca compras como facturadas a RUC o a cédula ───
// Columna nueva: para compras importadas antes de este cambio, receptorEsRuc
// quedó en NULL. Re-lee el xmlOrigen guardado (si existe) y determina si el
// comprobante llegó dirigido al RUC (13 dígitos, deducible) o a la cédula
// (10 dígitos, no válida para declaraciones) de la empresa. Solo toca
// registros con receptorEsRuc todavía NULL — no reprocesa los ya marcados.
router.post('/backfill-receptor-ruc', async (req, res) => {
  try {
    const empresaId = req.empresa.id;
    const compras = await prisma.facturas_compra.findMany({
      where: { empresaId, receptorEsRuc: null, xmlOrigen: { not: null } },
      select: { id: true, xmlOrigen: true },
    });

    let marcadas = 0;
    let sinDato = 0;

    for (const c of compras) {
      const idReceptor = extraerIdentificacionReceptorXml(c.xmlOrigen, '01');
      let receptorEsRuc = null;
      if (idReceptor.length === 13) receptorEsRuc = true;
      else if (idReceptor.length === 10) receptorEsRuc = false;

      if (receptorEsRuc === null) { sinDato++; continue; }

      await prisma.facturas_compra.update({ where: { id: c.id }, data: { receptorEsRuc } });
      marcadas++;
    }

    res.json({ success: true, total: compras.length, marcadas, sinDato });
  } catch (error) {
    console.error('POST /compras/backfill-receptor-ruc:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo procesar el backfill' });
  }
});

router.post('/importar/xml', soloFull, conContextoSubida(upload.single('archivo')), async (req, res) => {
  try {
    if (!req.file?.buffer) {
      return res.status(400).json({ success: false, mensaje: 'Debe adjuntar un archivo XML' });
    }

    const xml = req.file.buffer.toString('utf8');
    const data = parsearFacturaCompraDesdeXml(xml);

    res.json({
      success: true,
      data,
      mensaje: 'XML de compra procesado correctamente',
    });
  } catch (error) {
    console.error('POST /compras/importar/xml:', error);
    res.status(400).json({ success: false, mensaje: error.message || 'No se pudo procesar el XML' });
  }
});

router.post('/importar/autorizacion', soloFull, async (req, res) => {
  try {
    const claveAcceso = limpiarTexto(req.body?.claveAcceso || req.body?.numeroAutorizacion || '');
    if (!claveAcceso) {
      return res.status(400).json({ success: false, mensaje: 'La clave de acceso o autorización es requerida' });
    }

    const { ambiente, numeroAutorizacion, xml } = await obtenerXmlDesdeAutorizacion(claveAcceso);
    const data = parsearFacturaCompraDesdeXml(xml);
    data.comprobante.numeroAutorizacion = data.comprobante.numeroAutorizacion || numeroAutorizacion || claveAcceso;
    data.comprobante.ambiente = data.comprobante.ambiente || String(ambiente);

    res.json({
      success: true,
      data,
      mensaje: 'Autorización SRI recuperada correctamente',
    });
  } catch (error) {
    console.error('POST /compras/importar/autorizacion:', error);
    res.status(400).json({ success: false, mensaje: error.message || 'No se pudo recuperar la autorización SRI' });
  }
});

// ────────────────────────────────────────────────────────────────────────────
// IMPORTACIÓN MASIVA DE FACTURAS DE COMPRA HISTÓRICAS
// (mismo patrón que /api/facturas/importar — no toca inventario ni crea
// productos, solo registra el gasto/compra para efectos contables, y genera
// el asiento COMPRA automáticamente con la fecha histórica real)
// ────────────────────────────────────────────────────────────────────────────

// GET /api/compras/importar/plantilla — descarga la plantilla Excel
router.get('/importar/plantilla', soloFull, async (_req, res) => {
  try {
    const buffer = generarPlantillaCompras();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="plantilla-compras-historicas.xlsx"');
    res.send(buffer);
  } catch (err) {
    res.status(500).json({ success: false, mensaje: err.message });
  }
});

// POST /api/compras/importar/preview — valida el archivo sin importar
router.post('/importar/preview', soloFull, conContextoSubida(upload.single('archivo')), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ success: false, mensaje: 'No se recibió archivo' });

    const filas = leerExcel(req.file.buffer);
    if (filas.length === 0) return res.status(400).json({ success: false, mensaje: 'El archivo está vacío o no tiene datos en la primera hoja' });
    if (filas.length > 1000) return res.status(400).json({ success: false, mensaje: 'Máximo 1000 filas por importación' });

    const resultado = filas.map((raw, idx) => {
      const { valida, errores, datos } = validarFilaCompra(raw);
      return { fila: idx + 2, valida, errores, datos };
    });

    const validas = resultado.filter((r) => r.valida).length;
    res.json({ success: true, filas: resultado, validas, invalidas: resultado.length - validas, total: filas.length });
  } catch (error) {
    console.error('POST /compras/importar/preview:', error);
    res.status(500).json({ success: false, mensaje: `Error al procesar archivo: ${error.message}` });
  }
});

// POST /api/compras/importar/ejecutar — importa las filas válidas
router.post('/importar/ejecutar', soloFull, conContextoSubida(upload.single('archivo')), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ success: false, mensaje: 'No se recibió archivo' });

    // req.prisma directo — multer rompe el AsyncLocalStorage del proxy global,
    // mismo patrón ya usado en /api/facturas/importar/ejecutar.
    const db = req.prisma || prisma;
    const empresaId = req.empresa.id;

    const filasRaw = leerExcel(req.file.buffer);
    if (filasRaw.length === 0) return res.status(400).json({ success: false, mensaje: 'El archivo está vacío' });
    if (filasRaw.length > 1000) return res.status(400).json({ success: false, mensaje: 'Máximo 1000 filas por importación' });

    const importadas = [];
    const errores = [];

    for (const [idx, raw] of filasRaw.entries()) {
      const filaNum = idx + 2;
      const { valida, errores: errs, datos } = validarFilaCompra(raw);

      if (!valida) {
        errores.push({ fila: filaNum, errores: errs });
        continue;
      }

      try {
        const detallesNormalizados = construirDetallesCompra(datos).map((d, i) => normalizarDetalle(d, i));
        const totales = detallesNormalizados.reduce((acc, detalle) => {
          const pct = parseInt(detalle.porcentajeIva) || 0;
          if (detalle.esNoObjetoIva)          acc.subtotalNoObjeto += detalle.subtotal;
          else if (detalle.esExentoIva)       acc.subtotalExento += detalle.subtotal;
          else if (pct === 5)                acc.subtotal5  += detalle.subtotal;
          else if (pct === 8)                acc.subtotal8 += detalle.subtotal;
          else if (pct === 12 || pct === 14) acc.subtotal12 += detalle.subtotal;
          else if (pct > 0)                  acc.subtotal15 += detalle.subtotal;
          else                               acc.subtotal0  += detalle.subtotal;
          acc.totalDescuento += detalle.descuento;
          acc.totalIva += detalle.totalIva;
          acc.importeTotal += detalle.total;
          return acc;
        }, { subtotal0: 0, subtotal5: 0, subtotal8: 0, subtotal12: 0, subtotal15: 0, subtotalNoObjeto: 0, subtotalExento: 0, totalDescuento: 0, totalIva: 0, importeTotal: 0 });

        const creada = await db.$transaction(async (tx) => {
          const proveedor = await upsertProveedorCompra(tx, {
            empresaId,
            tipoIdentificacionProveedor: datos.tipoId,
            identificacionProveedor: datos.identificacion,
            razonSocialProveedor: datos.razonSocial,
          });

          return tx.facturas_compra.create({
            data: {
              empresaId,
              emisorId: req.usuario.id,
              proveedorId: proveedor?.id || null,
              tipoIdentificacionProveedor: datos.tipoId,
              identificacionProveedor: datos.identificacion,
              razonSocialProveedor: datos.razonSocial,
              numeroFactura: datos.numeroFactura,
              numeroAutorizacion: datos.numeroAutorizacion,
              fechaEmision: datos.fecha,
              subtotal0:  Number(totales.subtotal0.toFixed(2)),
              subtotal5:  Number(totales.subtotal5.toFixed(2)),
              subtotal8:  Number((totales.subtotal8 || 0).toFixed(2)),
              subtotal12: Number(totales.subtotal12.toFixed(2)),
              subtotal15: Number(totales.subtotal15.toFixed(2)),
              subtotalNoObjeto: Number(totales.subtotalNoObjeto.toFixed(2)),
              subtotalExento: Number(totales.subtotalExento.toFixed(2)),
              totalDescuento: Number(totales.totalDescuento.toFixed(2)),
              totalIva: Number(totales.totalIva.toFixed(2)),
              importeTotal: Number(totales.importeTotal.toFixed(2)),
              detalles: detallesNormalizados,
              pagos: [{ formaPago: datos.formaPago, total: Number(totales.importeTotal.toFixed(2)), plazo: null, unidadTiempo: null }],
              origenRegistro: 'IMPORTACION',
              registraInventario: false,
              creaProductos: false,
              tipoGasto: datos.tipoGasto,
              observaciones: datos.observaciones,
            },
            select: { id: true, numeroFactura: true, importeTotal: true, fechaEmision: true },
          });
        });

        // No se toca inventario aquí — mismo criterio que facturas históricas de
        // venta: retroactivamente ajustar stock actual por una compra ya
        // consumida hace tiempo podría dejarlo incorrecto. El asiento contable
        // (gasto/compra) sí es seguro y es lo que el contador espera ver.
        let asientoOk = false;
        try {
          const rAsiento = await crearAsientoFacturaCompraRegistrada({ compraId: creada.id, usuarioId: req.usuario.id, fecha: datos.fecha, db });
          asientoOk = !!rAsiento.asiento;
        } catch (contErr) {
          console.error(`[Importar compras] Asiento contable fila ${filaNum} (compra ${creada.id}):`, contErr.message);
        }

        importadas.push({
          fila: filaNum,
          id: creada.id,
          numeroFactura: creada.numeroFactura,
          proveedor: datos.razonSocial,
          total: parseFloat(creada.importeTotal),
          asientoOk,
        });
      } catch (err) {
        if (err.code === 'P2002') {
          errores.push({ fila: filaNum, errores: [`Ya existe una compra de "${datos.razonSocial}" con el número de factura "${datos.numeroFactura}"`] });
        } else {
          console.error(`[Importar compras] fila ${filaNum}:`, err.message);
          errores.push({ fila: filaNum, errores: [err.message] });
        }
      }
    }

    await registrarAuditoria({
      db,
      usuarioId: req.usuario.id,
      empresaId,
      accion: 'IMPORTAR_COMPRAS_HISTORICAS',
      tabla: 'facturas_compra',
      datosNuevos: { importadas: importadas.length, errores: errores.length },
    });

    res.json({
      success: true,
      importadas: importadas.length,
      errores: errores.length,
      detalle: { importadas, errores },
    });
  } catch (error) {
    console.error('POST /compras/importar/ejecutar:', error);
    res.status(500).json({ success: false, mensaje: `Error en importación: ${error.message}` });
  }
});

router.post('/', async (req, res) => {
  try {
    const {
      tipoIdentificacionProveedor,
      identificacionProveedor,
      razonSocialProveedor,
      nombreComercialProveedor,
      direccionProveedor,
      proveedorId,
      numeroFactura,
      numeroAutorizacion,
      claveAcceso,
      fechaEmision,
      observaciones,
      tipoGasto,
      tipoComprobante,
      detalles,
      pagos,
      origenRegistro,
      xmlOrigen,
      registrarInventario = false,
      crearProductosFaltantes = false,
      actualizarProductosExistentes = true,
      registrarEgresoCaja = false,
      // Compra ya pagada fuera de este registro de caja: { metodoPago, bancoId,
      // referencia, cajaChicaId }. Queda como pago a proveedor.
      pago = null,
      esGastoPersonal = false,
      categoriaGastoPersonal,
      // Compras de importación (DIM/DAU) — solo cuando tipoComprobante === 'IMPORTACION'
      numeroDim,
      fechaDim,
      paisOrigenProveedor,
      valorFob,
      valorFlete,
      valorSeguro,
      valorDai,
      valorFodinfa,
      valorIce,
      valorIsd,
      tasaIvaImportacion = 15,
    } = req.body || {};

    if (!limpiarTexto(tipoIdentificacionProveedor) || !limpiarTexto(identificacionProveedor) || !limpiarTexto(razonSocialProveedor)) {
      return res.status(400).json({ success: false, mensaje: 'Faltan datos del proveedor' });
    }
    if (!limpiarTexto(numeroFactura)) {
      return res.status(400).json({ success: false, mensaje: 'El número de factura de compra es requerido' });
    }

    if (pago) {
      if (!METODOS_PAGO_PROVEEDOR.includes(pago.metodoPago)) {
        return res.status(400).json({ success: false, mensaje: 'Forma de pago de la compra no válida' });
      }
      if (toBoolean(registrarEgresoCaja, false)) {
        return res.status(400).json({ success: false, mensaje: 'Elija una sola forma de pago para la compra' });
      }
      if (pago.metodoPago === 'caja_chica' && !Number(pago.cajaChicaId)) {
        return res.status(400).json({ success: false, mensaje: 'Seleccione el fondo de caja chica' });
      }
      // Mismas condiciones que Cuentas por Pagar.
      const config = await obtenerConfiguracionSistemaOperativa(req.empresa.id);
      if (!['medium', 'pro'].includes(obtenerPlan(req)) || !config?.contabilidadHabilitada
        || !tienePermiso(req.usuario.rol, 'cxp.gestionar', req.usuario.permisosExtra)) {
        return res.status(403).json({ success: false, mensaje: 'Su plan o su usuario no permiten registrar pagos a proveedores' });
      }
    }

    const validacionTexto = validarTextosCompra({
      tipoIdentificacionProveedor, identificacionProveedor, razonSocialProveedor,
      nombreComercialProveedor, direccionProveedor,
      numeroFactura: normalizarNumeroFactura(numeroFactura),
      numeroAutorizacion, claveAcceso, origenRegistro: limpiarTexto(origenRegistro || 'MANUAL').toUpperCase(),
      tipoGasto, categoriaGastoPersonal, condicionPago: req.body.condicionPago,
      ...(normalizarTipoComprobante(tipoComprobante) === 'IMPORTACION' ? { numeroDim, paisOrigenProveedor } : {}),
    });
    if (validacionTexto) {
      return res.status(400).json({ success: false, ...validacionTexto });
    }

    // Blindaje en backend: un gasto personal (ej. medicina para consumo
    // propio) nunca debe crear productos ni afectar el inventario de
    // reventa, sin importar lo que envíe el cliente — no basta con que el
    // frontend desactive los checkboxes, porque el usuario puede marcar
    // "gasto personal" después de importar y antes de eso ya se habría
    // corrido este mismo POST con los valores originales.
    const esGastoPersonalBool = toBoolean(esGastoPersonal, false);
    const registrarInventarioEfectivo = esGastoPersonalBool ? false : registrarInventario;
    const crearProductosFaltantesEfectivo = esGastoPersonalBool ? false : crearProductosFaltantes;

    const lineas = ensureArray(detalles);
    const origen = limpiarTexto(origenRegistro).toUpperCase();
    const documentoXml = xmlOrigen && ['XML', 'AUTORIZACION'].includes(origen) &&
      normalizarTipoComprobante(tipoComprobante) === 'FACTURA'
      ? parsearFacturaCompraDesdeXml(xmlOrigen)
      : null;
    const coincideXml = documentoXml?.proveedor.identificacionProveedor === limpiarTexto(identificacionProveedor) &&
      documentoXml.comprobante.numeroFactura === normalizarNumeroFactura(numeroFactura) &&
      documentoXml.detalles.length === lineas.length &&
      lineas.every((linea, index) => {
        const original = documentoXml.detalles[index];
        const tarifa = toBoolean(linea.esNoObjetoIva) ? 6 : toBoolean(linea.esExentoIva) ? 7 : toNumber(linea.porcentajeIva);
        return tarifa === original.porcentajeIva &&
          ['cantidad', 'precioUnitario', 'descuento'].every((campo) => toNumber(linea[campo]) === original[campo]);
      });

    const detallesNormalizados = lineas.map((linea, index) =>
      normalizarDetalle(linea, index, coincideXml ? documentoXml.detalles[index] : null));
    if (detallesNormalizados.length === 0) {
      return res.status(400).json({ success: false, mensaje: 'Debe incluir al menos una línea de detalle' });
    }

    const totales = coincideXml ? { ...documentoXml.totales } : detallesNormalizados.reduce((acc, detalle) => {
      const pct = parseInt(detalle.porcentajeIva) || 0;
      if (detalle.esNoObjetoIva)          acc.subtotalNoObjeto += detalle.subtotal;
      else if (detalle.esExentoIva)       acc.subtotalExento += detalle.subtotal;
      else if (pct === 5)                acc.subtotal5  += detalle.subtotal;
      else if (pct === 8)                acc.subtotal8 += detalle.subtotal;
      else if (pct === 12 || pct === 14) acc.subtotal12 += detalle.subtotal;
      else if (pct > 0)                  acc.subtotal15 += detalle.subtotal;
      else                               acc.subtotal0  += detalle.subtotal;
      acc.totalDescuento += detalle.descuento;
      acc.totalIva += detalle.totalIva;
      acc.importeTotal += detalle.total;
      return acc;
    }, {
      subtotal0: 0,
      subtotal5: 0,
      subtotal8: 0,
      subtotal12: 0,
      subtotal15: 0,
      subtotalNoObjeto: 0,
      subtotalExento: 0,
      totalDescuento: 0,
      totalIva: 0,
      importeTotal: 0,
    });

    // Compras de importación: la base gravada de IVA y el total no salen de
    // sumar líneas (esas reflejan el costo prorrateado del producto para
    // inventario) sino de los valores declarados en el DIM/DAU — CIF + DAI +
    // FODINFA + ICE. Lo debido al proveedor del exterior (importeTotal) es
    // solo el FOB; los tributos aduaneros se pagan aparte a la SENAE, casi
    // siempre de inmediato (ver crearAsientoFacturaCompraImportacion).
    let datosImportacion = null;
    if (normalizarTipoComprobante(tipoComprobante) === 'IMPORTACION') {
      const fob = toNumber(valorFob, 0);
      const flete = toNumber(valorFlete, 0);
      const seguro = toNumber(valorSeguro, 0);
      const cif = round2(fob + flete + seguro);
      const dai = toNumber(valorDai, 0);
      const fodinfa = valorFodinfa !== undefined && valorFodinfa !== null && valorFodinfa !== ''
        ? toNumber(valorFodinfa, 0)
        : round2(cif * 0.005); // 0.5% del CIF por defecto — editable por el usuario
      const ice = toNumber(valorIce, 0);
      const isd = toNumber(valorIsd, 0);
      const baseIva = round2(cif + dai + fodinfa + ice);
      const tasaIva = toNumber(tasaIvaImportacion, 15);
      const iva = round2(baseIva * tasaIva / 100);

      totales.subtotal0 = 0; totales.subtotal5 = 0; totales.subtotal8 = 0; totales.subtotal12 = 0; totales.subtotal15 = 0;
      if (tasaIva === 5) totales.subtotal5 = baseIva;
      else if (tasaIva === 12 || tasaIva === 14) totales.subtotal12 = baseIva;
      else if (tasaIva > 0) totales.subtotal15 = baseIva;
      else totales.subtotal0 = baseIva;
      totales.totalIva = iva;
      totales.importeTotal = round2(fob);

      datosImportacion = {
        numeroDim: limpiarTexto(numeroDim) || null,
        fechaDim: fechaDim ? new Date(fechaDim) : null,
        paisOrigenProveedor: limpiarTexto(paisOrigenProveedor) || null,
        valorFob: fob, valorFlete: flete, valorSeguro: seguro, valorCif: cif,
        valorDai: dai, valorFodinfa: fodinfa, valorIce: ice, valorIsd: isd,
      };
    }

    const pagosFinales = ensureArray(pagos).length > 0
      ? ensureArray(pagos).map((pago) => ({
          formaPago: limpiarTexto(pago?.formaPago || '20') || '20',
          total: Number(toNumber(pago?.total, 0).toFixed(2)),
          plazo: pago?.plazo ? parseInt(pago.plazo, 10) : null,
          unidadTiempo: limpiarTexto(pago?.unidadTiempo || '') || null,
        }))
      : coincideXml ? documentoXml.pagos : [{ formaPago: '20', total: Number(totales.importeTotal.toFixed(2)), plazo: null, unidadTiempo: null }];
    if (coincideXml && ensureArray(pagos).length === 1) {
      pagosFinales[0].total = totales.importeTotal;
    }

    const fechaDoc = fechaEmision ? new Date(fechaEmision) : new Date();
    let vencimiento;
    try {
      vencimiento = resolverVencimiento({
        condicionPago: req.body.condicionPago, fechaVencimiento: req.body.fechaVencimiento,
        pagos: pagosFinales, fechaEmision: fechaDoc,
      });
    } catch (error) {
      return res.status(error.status || 400).json({ success: false, mensaje: error.message });
    }
    const compra = await prisma.$transaction(async (tx) => {
      const proveedor = await upsertProveedorCompra(tx, {
        empresaId: req.empresa.id,
        proveedorId,
        tipoIdentificacionProveedor,
        identificacionProveedor,
        razonSocialProveedor,
        nombreComercialProveedor,
        direccionProveedor,
      });

      const configOperativa = await obtenerConfiguracionSistemaOperativa(req.empresa.id, tx);
      const prefijosRegalo = configOperativa?.prefijosRegaloCompras;

      const detallesProcesados = [];
      let productosCreados = 0;
      let productosActualizados = 0;
      const pendientes = []; // { detalle, prefijoDetectado } — se registran tras crear la compra

      for (const detalle of detallesNormalizados) {
        const resolucion = await resolverOMarcarPendiente({
          tx,
          empresaId: req.empresa.id,
          detalle,
          detallesTodos: detallesNormalizados,
          crearProductosFaltantes: toBoolean(crearProductosFaltantesEfectivo, false),
          actualizarProductosExistentes: toBoolean(actualizarProductosExistentes, true),
          prefijosRegalo,
        });

        if (resolucion?.creado) productosCreados += 1;
        if (resolucion?.actualizado) productosActualizados += 1;
        if (resolucion?.pendiente) {
          pendientes.push({
            detalle, prefijoDetectado: resolucion.prefijoDetectado,
            motivo: resolucion.motivo, productoSugeridoId: resolucion.productoSugeridoId,
          });
        }

        detallesProcesados.push({
          ...detalle,
          productoId: resolucion?.producto?.id || null,
          inventariable: fueraDeInventario(detalle) ? false : (resolucion?.producto?.inventariable ?? detalle.inventariable),
          esRegaloMatcheado: Boolean(resolucion?.esRegaloMatcheado),
          // Venta por paquete (2026-09-14) — se copia acá para no volver a
          // buscar el producto al aplicar el movimiento más abajo.
          unidadesPorPaquete: Math.max(1, parseInt(resolucion?.producto?.unidadesPorPaquete ?? 1, 10) || 1),
        });
      }

      const creada = await tx.facturas_compra.create({
        data: {
          empresaId: req.empresa.id,
          ...vencimiento,
          emisorId: req.usuario.id,
          proveedorId: proveedor?.id || null,
          tipoIdentificacionProveedor: limpiarTexto(tipoIdentificacionProveedor),
          identificacionProveedor: limpiarTexto(identificacionProveedor),
          razonSocialProveedor: limpiarTexto(razonSocialProveedor),
          nombreComercialProveedor: limpiarTexto(nombreComercialProveedor) || null,
          direccionProveedor: limpiarTexto(direccionProveedor) || null,
          numeroFactura: normalizarNumeroFactura(numeroFactura),
          numeroAutorizacion: limpiarTexto(numeroAutorizacion) || null,
          claveAcceso: limpiarTexto(claveAcceso) || null,
          tipoComprobante: normalizarTipoComprobante(tipoComprobante),
          fechaEmision: fechaDoc,
          subtotal0:  Number(totales.subtotal0.toFixed(2)),
          subtotal5:  Number((totales.subtotal5 || 0).toFixed(2)),
          subtotal8:  Number((totales.subtotal8 || 0).toFixed(2)),
          subtotal12: Number((totales.subtotal12 || 0).toFixed(2)),
          subtotal15: Number(totales.subtotal15.toFixed(2)),
          subtotalNoObjeto: Number((totales.subtotalNoObjeto || 0).toFixed(2)),
          subtotalExento: Number((totales.subtotalExento || 0).toFixed(2)),
          totalDescuento: Number(totales.totalDescuento.toFixed(2)),
          totalIva: Number(totales.totalIva.toFixed(2)),
          importeTotal: Number(totales.importeTotal.toFixed(2)),
          detalles: detallesProcesados,
          pagos: pagosFinales,
          origenRegistro: limpiarTexto(origenRegistro || 'MANUAL').toUpperCase(),
          registraInventario: toBoolean(registrarInventarioEfectivo, false),
          creaProductos: toBoolean(crearProductosFaltantesEfectivo, false),
          xmlOrigen: limpiarTexto(xmlOrigen) || null,
          observaciones: limpiarTexto(observaciones) || null,
          tipoGasto: limpiarTexto(tipoGasto) || null,
          esGastoPersonal: toBoolean(esGastoPersonal, false),
          categoriaGastoPersonal: limpiarTexto(categoriaGastoPersonal) || null,
          ...(coincideXml && totales.valorIce ? { valorIce: totales.valorIce } : {}),
          ...(datosImportacion || {}),
        },
      });

      for (const { detalle, prefijoDetectado, motivo, productoSugeridoId } of pendientes) {
        await registrarItemCompraPendiente({
          tx, empresaId: req.empresa.id, compraId: creada.id, detalle, prefijoDetectado,
          motivo, productoSugeridoId,
        });
      }

      let movimientosInventario = 0;
      if (toBoolean(registrarInventarioEfectivo, false)) {
        for (const detalle of detallesProcesados) {
          if (!detalle.productoId || !detalle.inventariable) continue;

          // Venta por paquete además de por unidad — ver el mismo cálculo en
          // POST /:id/registrar-inventario más abajo en este archivo.
          const unidadesPorPaquete = detalle.unidadesPorPaquete || 1;
          const cantidadStock = Number(detalle.cantidad || 0) * unidadesPorPaquete;
          const costoPorUnidad = unidadesPorPaquete > 1
            ? Number(((Number(detalle.precioUnitario) || 0) / unidadesPorPaquete).toFixed(4))
            : (Number(detalle.precioUnitario) || 0);

          const movimiento = await aplicarMovimientoInventario({
            tx,
            empresaId: req.empresa.id,
            productoId: detalle.productoId,
            usuarioId: req.usuario.id,
            tipo: 'ENTRADA',
            deltaCantidad: cantidadStock,
            referencia: normalizarNumeroFactura(numeroFactura),
            observacion: detalle.esRegaloMatcheado
              ? `Entrada por regalo/combo de factura ${normalizarNumeroFactura(numeroFactura)}`
              : `Entrada por factura de compra ${normalizarNumeroFactura(numeroFactura)}`,
            metadata: { compraId: creada.id, tipo: 'FACTURA_COMPRA' },
            // Ítem regalo/combo emparejado (costo $0): NO pasar costoUnitario
            // para no sobreescribir el costo real del producto con $0
            // (aplicarMovimientoInventario sobreescribe, no promedia).
            ...(detalle.esRegaloMatcheado ? {} : { costoUnitario: costoPorUnidad }),
          });

          if (movimiento?.movimiento) movimientosInventario += 1;
        }
      }

      let egresoCajaRegistrado = false;
      if (toBoolean(registrarEgresoCaja, false)) {
        const totalCaja = pagosFinales.reduce((acc, pago) => acc + Number(pago.total || 0), 0) || Number(totales.importeTotal || 0);
        const movimientoCaja = await registrarMovimientoCaja({
          tx,
          empresaId: req.empresa.id,
          usuarioId: req.usuario.id,
          fecha: fechaDoc,
          tipo: 'EGRESO',
          monto: totalCaja,
          descripcion: `Pago de factura de compra ${normalizarNumeroFactura(numeroFactura)}`,
          referencia: normalizarNumeroFactura(numeroFactura),
          categoria: 'COMPRA_FACTURA',
          origenId: creada.id,
          metadata: { compraId: creada.id, proveedor: limpiarTexto(razonSocialProveedor) },
        });
        egresoCajaRegistrado = Boolean(movimientoCaja?.id);
      }

      const actualizada = await tx.facturas_compra.update({
        where: { id: creada.id },
        data: {
          movimientosInventario,
          egresoCajaRegistrado,
        },
      });

      // En la misma transacción: si el pago no se puede hacer, la compra no se guarda.
      if (pago && Number(creada.importeTotal) > 0) {
        await registrarPagoProveedor(tx, {
          empresaId: req.empresa.id, usuarioId: req.usuario.id, compraId: creada.id,
          metodoPago: pago.metodoPago, fecha: fechaDoc, bancoId: pago.bancoId,
          cajaChicaId: Number(pago.cajaChicaId) || null, referencia: limpiarTexto(pago.referencia),
        });
      }

      return {
        compra: actualizada,
        resumen: {
          productosCreados,
          productosActualizados,
          movimientosInventario,
          egresoCajaRegistrado,
          itemsPendientes: pendientes.length,
        },
      };
    }, { maxWait: 10000, timeout: 30000 });

    await registrarAuditoria({
      usuarioId: req.usuario.id,
      accion: 'CREATE',
      tabla: 'facturas_compra',
      registroId: compra.compra.id,
      datosNuevos: {
        numeroFactura: compra.compra.numeroFactura,
        importeTotal: compra.compra.importeTotal,
        proveedor: compra.compra.razonSocialProveedor,
      },
      req,
    });

    try {
      await crearAsientoFacturaCompraRegistrada({
        compraId: compra.compra.id,
        usuarioId: req.usuario.id,
        fecha: fechaDoc,
      });
    } catch (contErr) {
      console.error('Asiento contable de compra:', contErr.message);
    }

    const itemsPendientes = compra.resumen.itemsPendientes || 0;
    res.status(201).json({
      success: true,
      data: compra.compra,
      resumen: compra.resumen,
      mensaje: itemsPendientes > 0
        ? `Factura de compra registrada correctamente. ${itemsPendientes} ítem(s) de regalo/combo sin match enviado(s) a Obsequios pendientes.`
        : 'Factura de compra registrada correctamente',
    });
  } catch (error) {
    console.error('POST /compras:', error);
    if (error.status && error.status < 500) {
      return res.status(error.status).json({ success: false, mensaje: error.message });
    }
    if (error.code === 'P2000') {
      return res.status(400).json({ success: false, mensaje: mensajeLongitudCompra(error) });
    }
    if (error.code === 'P2002') {
      return res.status(409).json({ success: false, mensaje: 'Ya existe una compra con ese proveedor y número de factura' });
    }
    if (/linea|cantidad|descripcion|precio unitario|Producto no encontrado|Stock/.test(error.message || '')) {
      return res.status(400).json({ success: false, mensaje: error.message });
    }
    res.status(500).json({ success: false, mensaje: error.message || 'No se pudo registrar la factura de compra' });
  }
});

// POST /api/compras/auto-clasificar — clasifica automáticamente compras sin tipoGasto
// usando reglas por palabras clave en proveedor y descripción de productos
router.post('/auto-clasificar', async (req, res) => {
  const REGLAS = [
    {
      categoria: 'SALUD',
      patron: /farmac|hospital|clínic|clinic|medic|dental|optic|laboratori|salud|medicina|drogueri|distribuidora.*medic|fluconazol|antibio|analges|vitamina|suero|jeringa|mascarill|quirurg|enferm|fisioterapia|odontolog/i,
    },
    {
      categoria: 'ALIMENTACION',
      patron: /supermercado|comisariato|aliment|carnic|pollos|fruta|verdura|leche|pan|carne|pescado|mariscos|mercado|minimarket|tienda|abarrotes|comestible|aceite|arroz|azúcar|azucar|harina|papa|chola|zanahoria|espinaca|haba|pansa|distribuidora.*aliment|granja|lácteo|lacteo|bebida|agua.*embotell/i,
    },
    {
      categoria: 'EDUCACION',
      patron: /escuela|colegio|universidad|librería|libreria|libro|academia|instituto|educación|educacion|capacitación|capacitacion|curso|tutoria|papelería|papeleria|útiles|utiles|cuaderno|mochilas/i,
    },
    {
      categoria: 'VIVIENDA',
      patron: /ferretería|ferreteria|construcción|construccion|inmobiliaria|arriendo|alquiler|electricidad|plomería|plomeria|pintura|cemento|hardware|mueble|hogar|articulos.*hogar|electrodom/i,
    },
    {
      categoria: 'VESTIMENTA',
      patron: /ropa|calzado|zapato|boutique|textil|confección|confeccion|moda|vestuario|tela|prendas|calcetín|calcetines|camisa|pantalón|pantalon/i,
    },
    {
      categoria: 'TURISMO',
      patron: /hotel|hostal|hospedaje|agencia.*viajes|restaurante|turismo|aérea|aerea|aerolínea|aerolinea|transporte.*turistico|crucero|paquete.*viaje/i,
    },
  ];

  function clasificar(texto) {
    const t = (texto || '').toLowerCase();
    for (const regla of REGLAS) {
      if (regla.patron.test(t)) return regla.categoria;
    }
    return null;
  }

  try {
    const empresaId = req.empresa.id;

    // Traer todas las compras sin clasificar de esta empresa
    const sinClasificar = await prisma.facturas_compra.findMany({
      where: { empresaId, tipoGasto: null },
      select: {
        id: true,
        razonSocialProveedor: true,
        nombreComercialProveedor: true,
        detalles: true,
      },
    });

    if (sinClasificar.length === 0) {
      return res.json({ success: true, clasificadas: 0, mensaje: 'No hay compras sin clasificar.' });
    }

    const actualizaciones = [];
    for (const compra of sinClasificar) {
      // Texto combinado: proveedor + descripciones de productos
      const detallesArr = Array.isArray(compra.detalles)
        ? compra.detalles
        : (typeof compra.detalles === 'string' ? (() => { try { return JSON.parse(compra.detalles); } catch { return []; } })() : []);

      const textosProductos = detallesArr.map((d) => d?.descripcion || '').join(' ');
      const textoCompleto = [
        compra.razonSocialProveedor,
        compra.nombreComercialProveedor,
        textosProductos,
      ].join(' ');

      const categoria = clasificar(textoCompleto);
      if (categoria) {
        actualizaciones.push({ id: compra.id, categoria });
      }
    }

    // Actualizar en lotes
    let clasificadas = 0;
    for (const { id, categoria } of actualizaciones) {
      await prisma.facturas_compra.update({
        where: { id },
        data: { tipoGasto: categoria },
      });
      clasificadas++;
    }

    return res.json({
      success: true,
      clasificadas,
      noClasificadas: sinClasificar.length - clasificadas,
      mensaje: `${clasificadas} compra(s) clasificadas automáticamente. ${sinClasificar.length - clasificadas} requieren clasificación manual.`,
    });
  } catch (error) {
    console.error('POST /compras/auto-clasificar:', error);
    res.status(500).json({ success: false, mensaje: 'Error al auto-clasificar compras' });
  }
});

// PUT /api/compras/:id — editar campos seguros (observaciones, proveedor, fecha si no tiene inventario)
router.put('/:id', async (req, res) => {
  try {
    const compraId = parseInt(req.params.id, 10);
    const empresaId = req.empresa.id;

    const compra = await prisma.facturas_compra.findFirst({
      where: { id: compraId, empresaId },
    });
    if (!compra) return res.status(404).json({ success: false, mensaje: 'Compra no encontrada' });
    if (compra.anulada) return res.status(400).json({ success: false, mensaje: 'No se puede editar una compra anulada' });

    const { observaciones, proveedorId, fechaEmision, tipoGasto, tipoComprobante,
            subtotal0, subtotal15, totalIva, cuentaGastoId,
            esGastoPersonal, categoriaGastoPersonal, aprobadaPorContador } = req.body || {};

    const data = {};
    if (observaciones !== undefined) data.observaciones = limpiarTexto(observaciones) || null;
    if (proveedorId !== undefined) data.proveedorId = proveedorId ? parseInt(proveedorId, 10) : null;
    if (tipoGasto !== undefined) data.tipoGasto = limpiarTexto(tipoGasto) || null;
    if (tipoComprobante !== undefined) data.tipoComprobante = normalizarTipoComprobante(tipoComprobante);
    if (esGastoPersonal !== undefined) data.esGastoPersonal = toBoolean(esGastoPersonal, false);
    if (categoriaGastoPersonal !== undefined) data.categoriaGastoPersonal = limpiarTexto(categoriaGastoPersonal) || null;
    // Revisión del contador: compra facturada a cédula que sí corresponde a la
    // actividad económica — que cuente en el crédito tributario de IVA (F104/F101).
    if (aprobadaPorContador !== undefined) data.aprobadaPorContador = toBoolean(aprobadaPorContador, false);

    if (cuentaGastoId !== undefined) {
      if (!cuentaGastoId) {
        data.cuentaGastoId = null;
      } else {
        const cuentaIdNum = parseInt(cuentaGastoId, 10);
        const cuenta = await prisma.plan_cuentas.findFirst({
          where: { id: cuentaIdNum, empresaId, activo: true, aceptaMovimiento: true },
        });
        if (!cuenta) return res.status(400).json({ success: false, mensaje: 'Cuenta contable no encontrada o no acepta movimiento' });
        data.cuentaGastoId = cuentaIdNum;
      }
    }

    // Corrección manual del desglose IVA (para registros importados sin desglose)
    if (subtotal0  !== undefined) data.subtotal0  = Math.max(0, parseFloat(subtotal0)  || 0);
    if (subtotal15 !== undefined) data.subtotal15 = Math.max(0, parseFloat(subtotal15) || 0);
    if (totalIva   !== undefined) data.totalIva   = Math.max(0, parseFloat(totalIva)   || 0);

    // Fecha solo si no tiene movimientos de inventario aplicados
    if (fechaEmision !== undefined && compra.movimientosInventario === 0) {
      const fechaDoc = new Date(fechaEmision);
      if (!Number.isNaN(fechaDoc.getTime())) data.fechaEmision = fechaDoc;
    }

    if (Object.keys(data).length === 0) {
      return res.status(400).json({ success: false, mensaje: 'No hay campos válidos para actualizar' });
    }

    const actualizada = await prisma.facturas_compra.update({
      where: { id: compraId },
      data,
    });

    await registrarAuditoria({
      usuarioId: req.usuario.id,
      accion: 'UPDATE',
      tabla: 'facturas_compra',
      registroId: compraId,
      datosNuevos: data,
      req,
    });

    res.json({ success: true, data: actualizada, mensaje: 'Compra actualizada correctamente' });
  } catch (error) {
    console.error('PUT /compras/:id:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo actualizar la compra' });
  }
});

class ErrorAnulacion extends Error {}

// PATCH /api/compras/:id/anular — anular con reversión de inventario y caja
router.patch('/:id/anular', async (req, res) => {
  try {
    const compraId = parseInt(req.params.id, 10);
    const empresaId = req.empresa.id;
    const motivo = limpiarTexto(req.body?.motivoAnulacion || req.body?.motivo || '') || 'Anulación manual';

    const compra = await prisma.facturas_compra.findFirst({
      where: { id: compraId, empresaId },
    });
    if (!compra) return res.status(404).json({ success: false, mensaje: 'Compra no encontrada' });
    if (compra.anulada) return res.status(400).json({ success: false, mensaje: 'La compra ya está anulada' });

    const resumen = { inventarioRevertido: 0, cajaRevertida: false };

    await prisma.$transaction(async (tx) => {
      // 0. Equipos con IMEI/serie registrados desde esta compra: si alguno ya
      //    se vendió o salió del stock se bloquea; si no, pasan a BAJA y sus
      //    IMEI quedan libres para registrarlos en la compra corregida.
      resumen.equiposDadosDeBaja = await darDeBajaUnidadesCompra(tx, {
        empresaId, compraId, usuarioId: req.usuario.id, motivo: `Compra anulada: ${motivo}`,
      });

      // 1. Con pagos vigentes no se anula: quedarían pagando una compra que ya
      // no existe. El bloqueo de la fila evita que se anule dos veces a la vez.
      await tx.$queryRaw`SELECT id FROM facturas_compra WHERE id = ${compraId} AND "empresaId" = ${empresaId} FOR UPDATE`;
      const pagosActivos = await tx.pagos_proveedor.count({ where: { empresaId, compraId, anulado: false } });
      if (pagosActivos > 0) {
        throw new ErrorAnulacion(`No se puede anular: la compra tiene ${pagosActivos} pago(s) al proveedor. Anule primero los pagos en Cuentas por Pagar.`);
      }
      const marcada = await tx.facturas_compra.updateMany({
        where: { id: compraId, empresaId, anulada: false },
        data: { anulada: true, motivoAnulacion: motivo },
      });
      if (marcada.count === 0) throw new ErrorAnulacion('La compra ya está anulada');

      // 2. Devolver del inventario exactamente lo que ingresó esta compra. No
      // se toca el costo del producto.
      const entradas = await entradasDeCompra(tx, { empresaId, compraId });
      // Compras antiguas sin movimientos identificables: por sus líneas.
      if (entradas.length === 0 && compra.movimientosInventario > 0) {
        const detalles = Array.isArray(compra.detalles)
          ? compra.detalles
          : (typeof compra.detalles === 'string' ? JSON.parse(compra.detalles) : []);
        for (const detalle of detalles) {
          if (!detalle.productoId || !detalle.inventariable) continue;
          const unidades = Math.max(1, parseInt(detalle.unidadesPorPaquete ?? 1, 10) || 1);
          entradas.push({ productoId: detalle.productoId, sucursalId: null, cantidad: Number(detalle.cantidad || 0) * unidades });
        }
      }

      for (const entrada of entradas) {
        if (!(entrada.cantidad > 0)) continue;
        const mov = await aplicarMovimientoInventario({
          tx,
          empresaId,
          productoId: entrada.productoId,
          usuarioId: req.usuario.id,
          tipo: 'ANULACION_COMPRA',
          deltaCantidad: -entrada.cantidad,
          referencia: compra.numeroFactura,
          observacion: `Reverso por anulación de compra ${compra.numeroFactura}`,
          metadata: { compraId, motivo },
          sucursalId: entrada.sucursalId ?? undefined,
        });
        if (mov) resumen.inventarioRevertido += 1;
      }

      // 3. Revertir egreso de caja si aplica
      if (compra.egresoCajaRegistrado) {
        const totalCaja = Number(compra.importeTotal || 0);
        if (totalCaja > 0) {
          const movCaja = await registrarMovimientoCaja({
            tx,
            empresaId,
            usuarioId: req.usuario.id,
            tipo: 'INGRESO',
            monto: totalCaja,
            descripcion: `Reversión por anulación de compra ${compra.numeroFactura}`,
            referencia: compra.numeroFactura,
            categoria: 'ANULACION_COMPRA',
            origenId: compraId,
            metadata: { compraId, motivo },
          });
          resumen.cajaRevertida = Boolean(movCaja?.id);
        }
      }

      // 4. Reversar el asiento contable si la compra ya estaba contabilizada
      // (antes de este fix, anular no revertía la contabilidad — la compra
      // quedaba anulada en el módulo pero seguía afectando el Libro Diario).
      try {
        const reverso = await crearAsientoReversoCompraAnulada({ compraId, usuarioId: req.usuario.id, db: tx });
        resumen.asientoReversado = Boolean(reverso?.creado);
      } catch (contErr) {
        console.error('Error reversando asiento de compra anulada:', contErr.message);
        resumen.asientoReversado = false;
      }
    });

    await registrarAuditoria({
      usuarioId: req.usuario.id,
      accion: 'ANULAR',
      tabla: 'facturas_compra',
      registroId: compraId,
      datosNuevos: { anulada: true, motivoAnulacion: motivo, ...resumen },
      req,
    });

    res.json({
      success: true,
      mensaje: 'Compra anulada correctamente',
      resumen,
    });
  } catch (error) {
    console.error('PATCH /compras/:id/anular:', error);
    if (error instanceof ErrorEquipos || error instanceof ErrorAnulacion) {
      return res.status(error.status || 400).json({ success: false, mensaje: error.message });
    }
    res.status(500).json({ success: false, mensaje: error.message || 'No se pudo anular la compra' });
  }
});

// POST /api/compras/:id/registrar-inventario
// Registra movimientos de inventario para una compra que ya existe pero
// no los tiene registrados (p.ej. importada del Buzón SRI sin la opción activada).
// GET /api/compras/:id/asiento — ver el asiento contable vinculado (solo lectura)
router.get('/:id/asiento', autorizarPermiso('compras.gestionar'), async (req, res) => {
  const compraId  = parseInt(req.params.id, 10);
  const empresaId = req.empresa.id;

  try {
    const compra = await prisma.facturas_compra.findFirst({ where: { id: compraId, empresaId } });
    if (!compra) return res.status(404).json({ success: false, mensaje: 'Compra no encontrada' });

    const asiento = await prisma.asientos_contables.findFirst({
      where: { empresaId, tipo: 'COMPRA', referencia: `COMP-${compraId}` },
      include: { detalles: { include: { cuenta: true, centroCosto: true }, orderBy: { id: 'asc' } } },
    });
    if (!asiento) return res.status(404).json({ success: false, mensaje: 'Esta compra no tiene asiento contable generado' });

    res.json({ success: true, data: asiento });
  } catch (error) {
    console.error('GET /compras/:id/asiento:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo obtener el asiento contable' });
  }
});

router.post('/:id/generar-asiento', autorizarPermiso('compras.gestionar'), async (req, res) => {
  const compraId  = parseInt(req.params.id, 10);
  const empresaId = req.empresa.id;
  const usuarioId = req.usuario?.id || null;

  try {
    const compra = await prisma.facturas_compra.findFirst({ where: { id: compraId, empresaId } });
    if (!compra) return res.status(404).json({ success: false, mensaje: 'Compra no encontrada' });

    const resultado = await crearAsientoFacturaCompraRegistrada({
      compraId,
      usuarioId,
      fecha: compra.fechaEmision || new Date(),
    });

    res.json({
      success: true,
      creado: resultado.creado,
      mensaje: resultado.creado ? 'Asiento contable generado' : 'Esta compra ya tenía un asiento contable registrado',
      data: resultado.asiento,
    });
  } catch (error) {
    console.error('POST /compras/:id/generar-asiento:', error);
    res.status(400).json({ success: false, mensaje: error.message || 'No se pudo generar el asiento contable' });
  }
});

// Reentrante a propósito: antes se bloqueaba por completo si la compra ya
// tenía CUALQUIER movimiento registrado ("ya tiene movimientos de
// inventario"), incluso si solo eran 4 de 11 líneas (ej. porque las otras
// 7 no matchearon ningún producto existente y crearProductosFaltantes
// venía en false al crear la compra — quedaban con productoId:null,
// silenciosamente fuera del inventario, sin aviso ni forma de completarlas
// después). Ahora procesa SOLO las líneas sin productoId resuelto, y deja
// registrado en el propio detalles (JSON) el productoId asignado a cada
// una para que una corrida futura no las vuelva a tocar ni duplique el
// movimiento — así el botón se puede usar tantas veces como haga falta a
// medida que se van creando los productos que faltaban.
router.post('/:id/registrar-inventario', autorizarPermiso('compras.gestionar'), async (req, res) => {
  const compraId  = parseInt(req.params.id, 10);
  const empresaId = req.empresa.id;
  const usuarioId = req.usuario?.id || null;
  const { margenPct, crearSiNoExiste = false, codigosSinInventario = [] } = req.body || {};
  const usarPvpAuto = margenPct !== undefined && margenPct !== null && !isNaN(Number(margenPct)) && Number(margenPct) >= 0;
  // Líneas que el usuario destildó explícitamente en el modal ("Incluir en
  // inventario") — se resuelven/vinculan al producto igual que cualquier
  // otra línea, pero NO suman stock. Mismo criterio que "producto no
  // inventariable": queda enlazada al catálogo sin mover inventario.
  const codigosSinInventarioSet = new Set(
    (Array.isArray(codigosSinInventario) ? codigosSinInventario : []).map((c) => String(c || '').trim().toUpperCase())
  );

  try {
    const compra = await prisma.facturas_compra.findFirst({
      where: { id: compraId, empresaId },
    });
    if (!compra) return res.status(404).json({ success: false, mensaje: 'Compra no encontrada' });
    if (compra.anulada) return res.status(400).json({ success: false, mensaje: 'La compra está anulada' });
    if (compra.esGastoPersonal) {
      return res.status(400).json({ success: false, mensaje: 'Esta compra está marcada como gasto personal — no puede afectar el inventario de reventa' });
    }

    const detalles = Array.isArray(compra.detalles)
      ? compra.detalles
      : (typeof compra.detalles === 'string' ? JSON.parse(compra.detalles || '[]') : []);

    if (!detalles?.length) {
      return res.status(400).json({ success: false, mensaje: 'La compra no tiene líneas de detalle' });
    }

    let movimientosRegistrados = 0;
    let productosCreados = 0;
    let itemsPendientes = 0;
    let yaEnRevision = 0; // líneas que ya están en Ítems por revisar (PENDIENTE) de una corrida anterior — este endpoint no las puede resolver, esperan al usuario en esa otra pantalla
    let ignoradosPrevios = 0; // líneas que el usuario ya descartó explícitamente en Ítems por revisar (IGNORADO) — no se reintentan solas, pero antes desaparecían del mensaje sin explicación
    const errores = [];
    const detallesActualizados = detalles.map((d) => ({ ...d }));

    await prisma.$transaction(async (tx) => {
      const configOperativa = await obtenerConfiguracionSistemaOperativa(empresaId, tx);
      const prefijosRegalo = configOperativa?.prefijosRegaloCompras;

      // Cuántos movimientos de ENTRADA ya existen para este producto+esta
      // factura, sin importar cuándo ni por qué línea se aplicaron —
      // incluye tanto el formato de referencia legado `BUZON-<id>` como el
      // actual `numeroFactura`. Se cuenta una sola vez por producto (cache
      // en memoria) y cada línea que reclama uno de estos movimientos
      // históricos lo descuenta — así, si el mismo producto aparece en 2
      // líneas de la compra y solo 1 ya tenía su movimiento aplicado, la
      // otra sigue aplicando el suyo con normalidad.
      const movimientosLegadosDisponibles = new Map(); // productoId -> cantidad de movimientos sin reclamar
      const contarMovimientosLegados = async (productoId) => {
        if (!movimientosLegadosDisponibles.has(productoId)) {
          const total = await tx.movimientos_inventario.count({
            where: {
              empresaId,
              productoId,
              OR: [
                { referencia: compra.numeroFactura },
                { referencia: `BUZON-${compraId}` },
              ],
            },
          });
          movimientosLegadosDisponibles.set(productoId, total);
        }
        return movimientosLegadosDisponibles.get(productoId);
      };
      // Reclama 1 movimiento histórico de este producto si queda alguno sin
      // asignar a una línea — devuelve true si lo reclamó (la línea NO debe
      // volver a aplicar un movimiento nuevo).
      const reclamarMovimientoLegado = async (productoId) => {
        const disponibles = await contarMovimientosLegados(productoId);
        if (disponibles <= 0) return false;
        movimientosLegadosDisponibles.set(productoId, disponibles - 1);
        return true;
      };

      for (let i = 0; i < detallesActualizados.length; i++) {
        const det = detallesActualizados[i];
        if (fueraDeInventario(det)) continue;

        // Señal definitiva de "esta línea puntual ya recibió su
        // movimiento" — a diferencia de inferirlo por producto+factura
        // (ver más abajo), esto no se confunde cuando 2 líneas distintas
        // de la misma compra resuelven al MISMO producto (ej. una línea
        // con match exacto de código y otra con descripción parecida
        // confirmada como "el mismo producto" vía Ítems por revisar) — sin
        // esto, la segunda línea se daba por aplicada solo porque YA
        // existía un movimiento de ese producto en esta factura (de la
        // primera línea), y su cantidad se perdía en silencio.
        // Requiere TAMBIÉN productoId: una línea con movimientoAplicado=true
        // pero sin productoId es un estado inconsistente (ej. residuo de una
        // corrección manual de datos que limpió el producto asignado pero no
        // esta bandera) — la UI la sigue mostrando "Sin integrar" (depende
        // solo de productoId, ver DetalleCompra.jsx), así que saltarla acá
        // dejaba al usuario sin ninguna vía para resolverla: ni aparecía como
        // pendiente, ni se reintentaba. Se deja caer al flujo normal de abajo
        // para que se re-resuelva — `reclamarMovimientoLegado` más abajo ya
        // evita duplicar el movimiento si en realidad sí se había aplicado.
        if (det.movimientoAplicado && det.productoId) continue;

        let prod = null;
        let esRegaloMatcheado = false;

        // Ya venía resuelto a un producto (ej. match exacto de código al
        // crear la compra) — pero eso NO garantiza que su movimiento de
        // inventario se haya aplicado: si "registrar inventario" estaba
        // apagado en ese momento, el producto quedó asignado sin nunca
        // sumar el stock. Se sigue de largo hasta el chequeo de abajo en
        // vez de saltarse la línea entera.
        if (det.productoId) {
          prod = await tx.productos_servicios.findFirst({ where: { id: det.productoId, empresaId } });
        }

        if (!prod) {
          // Sin producto resuelto — porque nunca lo tuvo, o porque el que
          // tenía (det.productoId) fue eliminado después (ej. al fusionar
          // productos duplicados). Antes, un productoId "fantasma" cortaba
          // la línea acá mismo sin más intento ("nada que hacer") — ahora
          // se reintenta resolver por código, igual que una línea que nunca
          // tuvo producto asignado. Bug real detectado en Comercial S&S
          // (factura 001-001-000341896): 3 líneas quedaron huérfanas así.
          if (!det.codigoPrincipal) continue;

          // Si esta línea ya pasó antes por "Ítems por revisar" (en
          // cualquier estado), no se vuelve a evaluar ni a re-encolar:
          // - PENDIENTE: sigue esperando resolución manual del usuario.
          // - IGNORADO: el usuario decidió explícitamente no integrarla.
          // - RESUELTO: ya se aplicó su movimiento vía
          //   /compras/pendientes/:id/asignar o /crear-producto — se
          //   sincroniza acá el producto asignado (auto-sanar compras
          //   antiguas de antes de este fix, cuando esa resolución nunca
          //   se reflejaba en el detalle de la compra).
          const itemPrevio = await tx.items_compra_pendientes.findFirst({
            where: { empresaId, compraId, codigoPrincipal: det.codigoPrincipal },
            orderBy: { id: 'desc' },
          });
          if (itemPrevio) {
            if (itemPrevio.estado === 'RESUELTO' && itemPrevio.productoAsignadoId) {
              const prodAsignado = await tx.productos_servicios.findFirst({ where: { id: itemPrevio.productoAsignadoId, empresaId } });
              if (prodAsignado) {
                detallesActualizados[i] = { ...det, productoId: prodAsignado.id, inventariable: prodAsignado.inventariable, movimientoAplicado: true };
                // El movimiento de esta línea ya se aplicó vía /asignar o
                // /crear-producto (referencia=numeroFactura) — reservarlo
                // en el contador para que ninguna otra línea de esta misma
                // compra que resuelva al mismo producto lo reclame de nuevo.
                await reclamarMovimientoLegado(prodAsignado.id);
              }
            } else if (itemPrevio.estado === 'PENDIENTE') {
              // Ya está esperando al usuario en "Ítems por revisar" — sin
              // esto, este endpoint no reportaba nada sobre esta línea y el
              // mensaje genérico de "no había nada pendiente" ocultaba que
              // en realidad SÍ había algo pendiente, solo que en otra
              // pantalla.
              yaEnRevision++;
            } else if (itemPrevio.estado === 'IGNORADO') {
              // El usuario ya decidió explícitamente no integrar esta línea
              // (botón "Ignorar" en Ítems por revisar) — se respeta esa
              // decisión y no se reintenta sola, pero antes esto desaparecía
              // del mensaje sin ninguna explicación: la línea seguía
              // mostrando "Sin integrar" en la compra para siempre y el
              // usuario no tenía forma de saber por qué "Integrar al
              // inventario" decía que no había nada pendiente.
              ignoradosPrevios++;
            }
            continue;
          }

          const resolucion = await resolverOMarcarPendiente({
            tx,
            empresaId,
            detalle: det,
            detallesTodos: detallesActualizados,
            crearProductosFaltantes: Boolean(crearSiNoExiste),
            actualizarProductosExistentes: false, // este endpoint históricamente no actualiza productos ya existentes
            prefijosRegalo,
          });

          if (resolucion.creado) productosCreados++;

          if (resolucion.pendiente) {
            await registrarItemCompraPendiente({
              tx, empresaId, compraId, detalle: det, prefijoDetectado: resolucion.prefijoDetectado,
              motivo: resolucion.motivo, productoSugeridoId: resolucion.productoSugeridoId,
            });
            itemsPendientes++;
            continue;
          }

          prod = resolucion.producto;
          esRegaloMatcheado = resolucion.esRegaloMatcheado;
          if (!prod) {
            errores.push(`Producto "${det.codigoPrincipal || det.descripcion || det.productoId}" no encontrado en catálogo`);
            continue;
          }

          // Se resolvió a un producto real — queda marcado en el detalle
          // para que una futura corrida no lo vuelva a resolver.
          detallesActualizados[i] = { ...det, productoId: prod.id, inventariable: prod.inventariable };
        }

        if (!prod.inventariable) continue; // No inventariable — omitir sin error
        if (codigosSinInventarioSet.has(String(det.codigoPrincipal || '').trim().toUpperCase())) continue; // El usuario decidió no incluir esta línea en inventario

        const cantidad = Number(det.cantidad || 0);
        if (cantidad <= 0) continue;

        // Venta por paquete además de por unidad (2026-09-14): el proveedor
        // vende empacado (ej. funda de 10) pero el stock siempre se lleva
        // en unidades individuales. `unidadesPorPaquete` se configura en el
        // catálogo del producto (Gestión de Productos) — si el producto no
        // lo tiene configurado, el default es 1 y esto no cambia nada.
        // `det.precioUnitario` es el costo del paquete tal como se compró;
        // se divide para guardar el costo por unidad individual real.
        const unidadesPorPaquete = Math.max(1, parseInt(prod.unidadesPorPaquete ?? 1, 10) || 1);
        const cantidadStock = cantidad * unidadesPorPaquete;
        const costoPorUnidad = unidadesPorPaquete > 1
          ? Number(((Number(det.precioUnitario) || 0) / unidadesPorPaquete).toFixed(4))
          : (Number(det.precioUnitario) || 0);

        // Chequeo legado por producto+factura — se ejecuta para TODA línea
        // que llega hasta acá, no solo las que ya tenían productoId antes
        // de esta corrida. Es tentador pensar que una línea "recién
        // resuelta" en este mismo bucle no puede tener un movimiento previo
        // (todavía no existía como línea resuelta) — pero eso ignora que el
        // PRODUCTO al que resuelve puede haber recibido su movimiento por
        // otra vía que nunca escribió el productoId de vuelta al detalle:
        // el caso real que reveló este bug fue una compra del Buzón SRI
        // donde el import original SÍ aplicó el movimiento (con la
        // referencia legada `BUZON-<id>`) pero nunca guardó el productoId
        // en la línea (bug de buzon.js corregido en esta misma sesión) — al
        // reprocesar la compra, la línea llegaba "en blanco", resolvía al
        // mismo producto por código exacto, y volvía a aplicar el mismo
        // movimiento por segunda vez, duplicando el stock. El contador
        // por producto (`reclamarMovimientoLegado`) evita tanto este caso
        // como el opuesto: si 2 líneas de la compra comparten el mismo
        // producto y solo 1 ya tenía su movimiento aplicado, la otra igual
        // aplica el suyo con normalidad (no se bloquean entre sí).
        if (await reclamarMovimientoLegado(prod.id)) {
          detallesActualizados[i] = { ...detallesActualizados[i], movimientoAplicado: true };
          continue;
        }

        await aplicarMovimientoInventario({
          tx,
          empresaId,
          productoId: prod.id,
          usuarioId,
          tipo: 'ENTRADA',
          deltaCantidad: cantidadStock,
          referencia: compra.numeroFactura,
          observacion: esRegaloMatcheado
            ? `Entrada por regalo/combo — compra ${compra.numeroFactura}`
            : `Entrada manual — compra ${compra.numeroFactura}`,
          metadata: { compraId, tipo: 'REGISTRO_MANUAL' },
          // Ítem regalo/combo emparejado (costo $0): NO pasar costoUnitario
          // para no sobreescribir el costo real del producto con $0.
          ...(esRegaloMatcheado ? {} : { costoUnitario: costoPorUnidad }),
        });
        detallesActualizados[i] = { ...detallesActualizados[i], movimientoAplicado: true };

        if (!esRegaloMatcheado && usarPvpAuto && costoPorUnidad > 0) {
          const nuevoPvp = Number((costoPorUnidad * (1 + Number(margenPct) / 100)).toFixed(4));
          await tx.productos_servicios.update({
            where: { id: prod.id },
            data: { precioUnitario: nuevoPvp, costoUnitario: costoPorUnidad },
          });
        }

        movimientosRegistrados++;
      }

      // Comparar también movimientoAplicado, no solo productoId: una línea
      // puede quedar marcada como aplicada sin cambiar de producto (ej. el
      // chequeo legado yaTieneMovimiento la marcó, o ya tenía productoId y
      // recién hoy se le aplicó el movimiento) — si solo se mirara
      // productoId, ese flag se perdía silenciosamente al no persistirse.
      const huboCambiosDeDetalle = detallesActualizados.some((d, i) =>
        d.productoId !== detalles[i].productoId || Boolean(d.movimientoAplicado) !== Boolean(detalles[i].movimientoAplicado)
      );
      if (huboCambiosDeDetalle || movimientosRegistrados > 0) {
        await tx.facturas_compra.update({
          where: { id: compraId },
          data: {
            ...(huboCambiosDeDetalle ? { detalles: detallesActualizados } : {}),
            ...(movimientosRegistrados > 0
              ? { movimientosInventario: (compra.movimientosInventario || 0) + movimientosRegistrados, registraInventario: true }
              : {}),
          },
        });
      }
    }, { timeout: 20000 }); // una factura con muchas líneas (decenas) puede tardar más que el default de Prisma (5s)

    const partesExito = [];
    if (movimientosRegistrados > 0) partesExito.push(`${movimientosRegistrados} movimiento(s) de inventario registrado(s)`);
    if (productosCreados > 0) partesExito.push(`${productosCreados} producto(s) creado(s) en catálogo`);
    if (itemsPendientes > 0) partesExito.push(`${itemsPendientes} ítem(s) enviado(s) a Ítems por revisar (regalo/combo o posible duplicado)`);

    // Distinguir los escenarios que antes caían todos en el mismo mensaje
    // genérico "no había nada pendiente" (un callejón sin salida que no
    // explicaba qué pasó de verdad):
    //  1. Líneas que ya están esperando en Ítems por revisar de una
    //     corrida anterior — este botón no las puede resolver, hay que ir
    //     a esa otra pantalla y confirmar/crear el producto ahí.
    //  2. Líneas que el usuario ya descartó explícitamente (IGNORADO) —
    //     se respeta la decisión, pero se avisa en vez de desaparecer.
    //  3. Líneas que no matchearon ningún producto y no se creó ninguno —
    //     casi siempre porque "Crear productos no encontrados" estaba
    //     desmarcado.
    //  4. Genuinamente no había nada que hacer.
    const partesCaveat = [];
    if (yaEnRevision > 0) {
      partesCaveat.push(`${yaEnRevision} línea(s) esperando su confirmación en Compras → Ítems por revisar`);
    }
    if (ignoradosPrevios > 0) {
      partesCaveat.push(`${ignoradosPrevios} línea(s) descartada(s) anteriormente (ignoradas) — ve a Ítems por revisar si quiere reconsiderarlas`);
    }

    let mensaje;
    if (partesExito.length > 0 && partesCaveat.length > 0) {
      mensaje = `${partesExito.join(' y ')}. Además: ${partesCaveat.join('; ')}.`;
    } else if (partesExito.length > 0) {
      mensaje = partesExito.join(' y ');
    } else if (partesCaveat.length > 0) {
      mensaje = partesCaveat.join('; ');
    } else if (errores.length > 0) {
      mensaje = `${errores.length} línea(s) no coinciden con ningún producto del catálogo y no se creó ninguno — marca "Crear productos no encontrados en el catálogo" e inténtelo de nuevo.`;
    } else {
      mensaje = 'No se encontraron productos inventariables pendientes de integrar en esta compra';
    }

    res.json({
      success: true,
      movimientosRegistrados,
      productosCreados,
      itemsPendientes,
      yaEnRevision,
      ignoradosPrevios,
      errores,
      mensaje,
    });
  } catch (error) {
    console.error('POST /compras/:id/registrar-inventario:', error);
    res.status(500).json({ success: false, mensaje: error.message || 'Error al registrar inventario' });
  }
});

// POST /api/compras/:id/regenerar-asiento — elimina el asiento COMPRA existente y crea uno nuevo
// Útil para actualizar el asiento cuando se cambia la cuentaGastoId u otro dato relevante.
router.post('/:id/regenerar-asiento', autorizarPermiso('compras.gestionar'), async (req, res) => {
  try {
    const compraId = parseInt(req.params.id, 10);
    const empresaId = req.empresa.id;

    const compra = await prisma.facturas_compra.findFirst({ where: { id: compraId, empresaId } });
    if (!compra) return res.status(404).json({ success: false, mensaje: 'Compra no encontrada' });
    if (compra.anulada) return res.status(400).json({ success: false, mensaje: 'La compra está anulada — no se puede regenerar' });

    const asientoExistente = await prisma.asientos_contables.findFirst({
      where: { empresaId, tipo: 'COMPRA', referencia: `COMP-${compraId}` },
      select: { id: true, cerrado: true, bloqueado: true },
    });

    if (asientoExistente) {
      if (asientoExistente.cerrado) {
        return res.status(400).json({ success: false, mensaje: 'El asiento está en un período cerrado y no puede modificarse' });
      }
      if (asientoExistente.bloqueado) {
        return res.status(400).json({ success: false, mensaje: 'El asiento está bloqueado. Desblóqueelo desde Contabilidad antes de regenerar' });
      }
      // Eliminar el asiento viejo y sus líneas
      await prisma.$transaction(async (tx) => {
        await tx.asientos_contables_detalle.deleteMany({ where: { asientoId: asientoExistente.id } });
        await tx.asientos_contables.delete({ where: { id: asientoExistente.id } });
      });
    }

    const resultado = await crearAsientoFacturaCompraRegistrada({
      compraId,
      usuarioId: req.usuario?.id,
      fecha: compra.fechaEmision || new Date(),
    });

    res.json({
      success: true,
      mensaje: asientoExistente ? 'Asiento regenerado con la cuenta de gasto actualizada' : 'Asiento generado',
      data: resultado.asiento,
    });
  } catch (error) {
    console.error('POST /compras/:id/regenerar-asiento:', error);
    res.status(500).json({ success: false, mensaje: error.message || 'No se pudo regenerar el asiento' });
  }
});

// DELETE /api/compras/:id — eliminación física definitiva
// Requiere: sin pagos CxP activos. Si tiene movimientos de inventario no revertidos,
// exige anular primero (para que el stock quede en orden).
router.delete('/:id', async (req, res) => {
  try {
    const compraId = parseInt(req.params.id, 10);
    const empresaId = req.empresa.id;

    const compra = await prisma.facturas_compra.findFirst({ where: { id: compraId, empresaId } });
    if (!compra) return res.status(404).json({ success: false, mensaje: 'Compra no encontrada' });

    const pagosActivos = await prisma.pagos_proveedor.count({ where: { compraId, anulado: false } });
    if (pagosActivos > 0) {
      return res.status(400).json({
        success: false,
        mensaje: `No se puede eliminar: tiene ${pagosActivos} pago(s) de proveedor activos. Anule los pagos primero.`,
      });
    }

    if ((compra.movimientosInventario || 0) > 0 && !compra.anulada) {
      return res.status(400).json({
        success: false,
        mensaje: 'La compra tiene movimientos de inventario. Anúlela primero para revertir el stock, luego elimínela.',
      });
    }

    await prisma.$transaction(async (tx) => {
      // Equipos registrados desde esta compra (si no se anuló antes).
      await darDeBajaUnidadesCompra(tx, {
        empresaId, compraId, usuarioId: req.usuario.id, motivo: 'Compra eliminada',
      });
      await tx.retenciones.deleteMany({ where: { compraId } });
      await tx.facturas_compra.delete({ where: { id: compraId } });
    });

    await registrarAuditoria({
      usuarioId: req.usuario.id,
      accion: 'ELIMINAR',
      tabla: 'facturas_compra',
      registroId: compraId,
      datosNuevos: { eliminada: true, numeroFactura: compra.numeroFactura },
      req,
    });

    res.json({ success: true, mensaje: `Compra ${compra.numeroFactura} eliminada definitivamente` });
  } catch (error) {
    console.error('DELETE /compras/:id:', error);
    if (error instanceof ErrorEquipos) {
      return res.status(error.status || 400).json({ success: false, mensaje: error.message });
    }
    res.status(500).json({ success: false, mensaje: error.message || 'No se pudo eliminar la compra' });
  }
});

// PATCH /api/compras/:id/item-utilidad — edita utilidadPct y precioVentaReferencial de un ítem del detalle
router.patch('/:id/item-utilidad', autorizarPermiso('compras.gestionar'), async (req, res) => {
  try {
    const compraId  = parseInt(req.params.id, 10);
    const empresaId = req.empresa.id;
    const { itemIndex, utilidadPct, precioVentaReferencial } = req.body || {};

    if (typeof itemIndex !== 'number' || itemIndex < 0) {
      return res.status(400).json({ success: false, mensaje: 'itemIndex inválido' });
    }

    const compra = await prisma.facturas_compra.findFirst({ where: { id: compraId, empresaId } });
    if (!compra) return res.status(404).json({ success: false, mensaje: 'Compra no encontrada' });
    if (compra.anulada) return res.status(400).json({ success: false, mensaje: 'La compra está anulada' });

    const detalles = Array.isArray(compra.detalles)
      ? [...compra.detalles]
      : JSON.parse(compra.detalles || '[]');

    if (itemIndex >= detalles.length) {
      return res.status(400).json({ success: false, mensaje: `No existe ítem en posición ${itemIndex}` });
    }

    const item = { ...detalles[itemIndex] };
    if (utilidadPct !== undefined) item.utilidadPct = utilidadPct !== null ? Number(parseFloat(utilidadPct).toFixed(4)) : null;
    if (precioVentaReferencial !== undefined) item.precioVentaReferencial = precioVentaReferencial !== null ? Number(parseFloat(precioVentaReferencial).toFixed(4)) : null;
    detalles[itemIndex] = item;

    await prisma.$transaction(async (tx) => {
      await tx.facturas_compra.update({ where: { id: compraId }, data: { detalles } });

      // Actualizar PVP del producto en catálogo si existe
      if (item.precioVentaReferencial != null && Number(item.precioVentaReferencial) > 0) {
        const prodId = item.productoId
          ? parseInt(item.productoId, 10)
          : null;
        const prod = prodId
          ? await tx.productos_servicios.findFirst({ where: { id: prodId, empresaId } })
          : (item.codigoPrincipal
              ? await tx.productos_servicios.findFirst({ where: { codigoPrincipal: item.codigoPrincipal, empresaId } })
              : null);
        if (prod) {
          await tx.productos_servicios.update({
            where: { id: prod.id },
            data: {
              precioUnitario: Number(parseFloat(item.precioVentaReferencial).toFixed(4)),
              ...(item.precioUnitario != null ? { costoUnitario: Number(item.precioUnitario) } : {}),
            },
          });
        }
      }
    });

    res.json({ success: true, mensaje: 'Utilidad/PVP actualizado', detalles });
  } catch (error) {
    console.error('PATCH /compras/:id/item-utilidad:', error);
    res.status(500).json({ success: false, mensaje: error.message || 'Error al actualizar ítem' });
  }
});

module.exports = router;
