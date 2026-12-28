// ====================================
// RUTAS: ATS — ANEXO TRANSACCIONAL SIMPLIFICADO
// backend/routes/ats.js
// ====================================

const express = require('express');
const router  = express.Router();
const path    = require('path');
const prisma  = require('../config/prisma');
const { mesAnioActualEC } = require('../utils/fechas');
const PDFDocument = require('pdfkit');
const { registrarFuentesPdf } = require('../utils/pdfFonts');
const { proteger, autorizarPermiso } = require('../middleware/auth');
const { soloFull } = require('../middleware/edition');
const { requiereModulo } = require('../middleware/modulos');
const { CODIGOS_RETENCION_RENTA, parsearNotaCreditoRecibidaXml, resolverFormaPago } = require('../utils/sri');
const { condicionComprasDeducibles } = require('../utils/comprasFiscal');
const { numeroEstablecimientos } = require('../utils/establecimientoEmision');

// El ATS es un reporte TRANSACCIONAL (informa al SRI qué compras existieron,
// para que cruce contra lo que cada proveedor declaró que vendió) — a
// diferencia del F104/F101, que determinan si una compra da derecho a
// crédito tributario/deducción. Por eso, POR DEFECTO, el ATS SÍ reporta
// compras facturadas a cédula personal aunque el contador aún no las haya
// aprobado (esa regla de comprasFiscal.js/condicionComprasDeducibles() es
// correcta para F104/F101, pero no aplica aquí por defecto — se intentó
// extenderla al ATS el 2026-08-18 y se revirtió el mismo día al confirmarlo
// con el usuario, ver docs/pendientes-2026-08-18.md). Lo único que sí se
// excluye siempre es esGastoPersonal: si el usuario marcó la compra como
// gasto personal, no es una transacción comercial de la empresa.
//
// 2026-08-19: se agregó un segundo filtro OPCIONAL y explícito
// (excluirCedulaNoAprobada, un checkbox que el contador activa a propósito
// por cada generación del ATS) — no es el mismo error que se revirtió: por
// defecto (checkbox sin marcar) el comportamiento es idéntico al de
// siempre, reporta TODO. Solo cuando el contador ya revisó las compras a
// cédula del período y decidió cuáles NO son transacciones de negocio
// reales (no solo "no deducibles", sino que directamente no debieran
// reportarse), puede marcar el checkbox para excluir del ATS exactamente
// las mismas que F104 ya excluye del crédito tributario —aplicando el MISMO
// OR de inclusión que usa condicionComprasDeducibles() (no su negación: acá
// se quiere QUEDARSE con las que sí pasan esa condición, es decir, excluir
// del resultado a las que no pasan ninguna).
function whereComprasAts(base, excluirCedulaNoAprobada = false) {
  const where = { ...base, esGastoPersonal: { not: true } };
  if (excluirCedulaNoAprobada) {
    where.OR = condicionComprasDeducibles();
  }
  return where;
}

// Cuenta cuántas compras del período son candidatas a excluir con el
// checkbox de arriba (facturadas a cédula, sin aprobar por el contador,
// después del corte de contabilidad atrasada) — se informa siempre en
// /preview, esté o no marcado el checkbox, para que el contador sepa que
// existen antes de decidir. Acá SÍ se usa la negación — se cuenta
// exactamente lo que NO pasa ninguna condición de condicionComprasDeducibles().
async function contarCedulaNoAprobada(empresaId, periodoWhere) {
  return prisma.facturas_compra.count({
    where: {
      empresaId, anulada: false, esGastoPersonal: { not: true }, ...periodoWhere,
      NOT: { OR: condicionComprasDeducibles() },
    },
  });
}

const LOGO_SRI = path.join(__dirname, '../assets/LogoSRI.png');

router.use(proteger);
router.use(soloFull);
router.use(requiereModulo('atsHabilitado'));
router.use(autorizarPermiso('tributario.reportes'));

const MESES = [
  '', 'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

function rangoPeriodo(mes, anio) {
  const desde = new Date(anio, mes - 1, 1);
  const hasta = new Date(anio, mes, 0, 23, 59, 59, 999);
  return { desde, hasta };
}

function fmtFecha(d) {
  if (!d) return '';
  const dt = new Date(d);
  return `${String(dt.getDate()).padStart(2,'0')}/${String(dt.getMonth()+1).padStart(2,'0')}/${dt.getFullYear()}`;
}

function parseNumero(num) {
  // "001-001-000000001" → { estab, pto, sec }
  const parts = (num || '').split('-');
  return {
    estab: (parts[0] || '001').padStart(3, '0'),
    pto:   (parts[1] || '001').padStart(3, '0'),
    sec:   (parts[2] || '000000001').padStart(9, '0'),
  };
}

function r2(v) { return Math.round(parseFloat(v || 0) * 100) / 100; }

// El catálogo "tipo de identificación" que se guarda en todo el sistema
// (facturas.tipoIdentificacionComprador, compras.tipoIdentificacionProveedor,
// etc. — 04=RUC, 05=Cédula, 06=Pasaporte, 07=Consumidor Final) es el de
// COMPROBANTES ELECTRÓNICOS del SRI. El ATS usa un catálogo DISTINTO para
// identificar al PROVEEDOR en <compras> (Tabla 2 de la Ficha Técnica oficial,
// pág. 10 y 62: "Solo se podrán utilizar códigos relacionados con el
// secuencial de transacción COMPRA (códigos 01, 02 y 03)" — 01=RUC,
// 02=Cédula, 03=Pasaporte). Confirmado en vivo con el validador DIMM del SRI
// (2026-10-12): reportar "04" (el código de comprobantes para RUC) como
// tpIdProv rechaza TODA la línea con "no es un valor permitido para
// COMPRAS". Importante: esto NO aplica al lado de <ventas> (tpIdCliente) —
// ahí la MISMA Tabla 2 reutiliza 04/05/06/07 para VENTA con el mismo
// significado que el catálogo de comprobantes electrónicos, así que ese lado
// no necesita conversión (ver acumularVenta más abajo, sin cambios).
const MAPA_TIPO_ID_COMPROBANTES_A_ATS_COMPRA = { '04': '01', '05': '02', '06': '03' };
// Retenciones emitidas sobre una compra o liquidación: detalle <air> (renta),
// valores de retención de IVA por casillero y datos de la retención
// principal (estabRetencion1…fechaEmiRet1).
function retencionesCompraAts(retList = []) {
  // Tomar la primera retención autorizada para datos de cabecera
  const retPrincipal = retList.find(r => r.estadoSri === 'AUTORIZADO') || retList[0];

  // Sumar retenciones IR y calcular air XML
  let airXML = '';
  const allImpuestos = retList.flatMap(r => {
    const imps = Array.isArray(r.impuestos) ? r.impuestos
      : (typeof r.impuestos === 'string' ? JSON.parse(r.impuestos) : []);
    return imps;
  });
  const irImps = allImpuestos.filter(i => String(i.codigo) === '1');
  irImps.forEach(i => {
    airXML += `
    <detalleAir>
      <codRetAir>${i.codigoPorcentaje || ''}</codRetAir>
      <baseImpAir>${r2(i.baseImponible).toFixed(2)}</baseImpAir>
      <porcentajeAir>${r2(i.porcentajeRetener).toFixed(2)}</porcentajeAir>
      <valRetAir>${r2(i.valorRetenido).toFixed(2)}</valRetAir>
    </detalleAir>`;
  });

  // Calcular retenciones IVA por campo ATS
  const retIvaMap = mapRetIva({ codigo: '2', ...{} });
  const ivaImps = allImpuestos.filter(i => String(i.codigo) === '2');
  const retIva = {
    valRetBien10: 0, valRetServ20: 0, valorRetBienes: 0,
    valRetServ50: 0, valorRetServicios: 0, valRetServ100: 0,
  };
  ivaImps.forEach(i => {
    const v = r2(i.valorRetenido);
    const cod = String(i.codigoPorcentaje || '');
    if (cod === '9') retIva.valRetBien10 += v;
    else if (cod === '10') retIva.valRetServ20 += v;
    else if (cod === '1') retIva.valorRetBienes += v;
    else if (cod === '2') retIva.valRetServ50 += v;
    else if (cod === '3') retIva.valorRetServicios += v;
    else if (cod === '4') retIva.valRetServ100 += v;
    else retIva.valorRetServicios += v;
  });

  const retencionXML = retPrincipal ? (() => {
    const rp = parseNumero(retPrincipal.numeroRetencion);
    return `
      <estabRetencion1>${rp.estab}</estabRetencion1>
      <ptoEmiRetencion1>${rp.pto}</ptoEmiRetencion1>
      <secRetencion1>${rp.sec}</secRetencion1>
      <autRetencion1>${retPrincipal.numeroAutorizacion || ''}</autRetencion1>
      <fechaEmiRet1>${fmtFecha(retPrincipal.fechaEmision)}</fechaEmiRet1>`;
  })() : '';
  return { airXML, retIva, retencionXML };
}

function tipoIdProveedorAts(codigoComprobantes) {
  const codigo = String(codigoComprobantes || '').trim();
  if (['01', '02', '03'].includes(codigo)) return codigo; // ya viene en el catálogo del ATS
  return MAPA_TIPO_ID_COMPROBANTES_A_ATS_COMPRA[codigo] || '01'; // default seguro: RUC
}

// ─── <pagoExterior> y <formasDePago> de detalleComprasType ───────────────────
// CORREGIDO 2026-10-12: el fix anterior (commit 5f51031) emitía <pagoLocExt>
// y <formaPago> SUELTOS, directo bajo <detalleCompras> — DIMM los rechazaba
// como "XML mal formado" en TODA línea. Verificado descargando y leyendo el
// XSD oficial real (https://descargas.sri.gob.ec/download/anexos/ats/ats.xsd,
// no solo la Ficha Técnica en PDF) y validando con él (lxml XMLSchema):
// ninguno de los dos existe como hijo directo de detalleComprasType. El XSD
// real los define anidados:
//   pagoExterior (opcional) → pagoLocExt + aplicConvDobTrib(SI/NO/NA)
//     + pagExtSujRetNorLeg(SI/NO/NA) — estos 2 SÍ son obligatorios DENTRO de
//     pagoExterior si se incluye el bloque, aunque pagoExterior en sí sea
//     opcional en detalleCompras.
//   formasDePago (opcional) → formaPago (1 o más)
// Como AELA no registra convenio de doble tributación ni retención por pago
// al exterior, se reportan "NA" (No Aplica) en esos 2 subcampos — coincide
// con el warning de "doble tributación" que había quedado sin explicar.
function construirPagoExteriorXML(pagoLocExt) {
  return `
      <pagoExterior>
        <pagoLocExt>${pagoLocExt}</pagoLocExt>
        <aplicConvDobTrib>NA</aplicConvDobTrib>
        <pagExtSujRetNorLeg>NA</pagExtSujRetNorLeg>
      </pagoExterior>`;
}

function construirFormasDePagoXML(codigosFormaPago) {
  if (!codigosFormaPago || !codigosFormaPago.length) return '';
  return `
      <formasDePago>${codigosFormaPago.map(cod => `
        <formaPago>${cod}</formaPago>`).join('')}
      </formasDePago>`;
}

// ─── <detalleVentas> ─────────────────────────────────────────────────────────
// CORREGIDO 2026-11-10 (Laboratorio San José, período 2026-10): DIMM rechazó
// cada línea de venta con tres errores. Verificado contra la Ficha Técnica
// del ATS (módulo Ventas) y el XSD oficial:
//  1. "El CÓDIGO TIPO DE COMPROBANTE en Ventas [01] no es válido": en ventas
//     se usa la Tabla 4 del ATS, no el catálogo de comprobantes electrónicos.
//     Factura y nota de venta van como 18 ("Documentos autorizados utilizados
//     en ventas excepto N/C N/D"); la nota de crédito sigue siendo 04.
//  2. "No debe indicar el tipo de cliente cuando el tipo de identificación es
//     05": tipoCliente (y denoCli) solo se informan con pasaporte (06).
//     parteRelVtas solo con 04/05/06 (no con consumidor final 07).
//  3. "A partir del periodo junio-2016 debe indicar las formas de cobro":
//     <formasDePago> es obligatorio en ventas (Tabla 13), sin umbral de monto
//     (a diferencia de compras). Se exige para el tipo 18; no aplica a la NC.
const TIPO_COMPROBANTE_VENTA_ATS = { '01': '18', '02': '18' };
function tipoComprobanteVentaAts(codigo) {
  const c = String(codigo || '').trim();
  return TIPO_COMPROBANTE_VENTA_ATS[c] || c;
}

// Extrae los códigos de la Tabla 13 (formas de cobro) de una venta. Las
// facturas guardan `pagos` con códigos SRI o con nombres ("Efectivo"); las
// notas de venta guardan `formaPago` en texto y `pagos` solo si son mixtos.
// resolverFormaPago es el mismo que usa el XML de la factura, así el ATS
// reporta exactamente lo que el SRI ya recibió en el comprobante.
function codigosFormaPagoVenta({ pagos, formaPago } = {}) {
  let lista = pagos;
  if (typeof lista === 'string') {
    try { lista = JSON.parse(lista); } catch { lista = null; }
  }
  if (!Array.isArray(lista) || !lista.length) lista = formaPago ? [{ formaPago }] : [];
  return [...new Set(lista.map(p => resolverFormaPago(p?.formaPago ?? 'Efectivo')))];
}

// denoProvType del XSD: solo letras/dígitos ASCII y espacios, empezando por
// alfanumérico, máximo 500.
function limpiarDenominacionAts(texto) {
  const limpio = String(texto || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500);
  return limpio || 'SIN NOMBRE';
}

function construirDetalleVentaXML(v) {
  const tpId = String(v.tpIdCliente || '').trim();
  const parteRel = ['04', '05', '06'].includes(tpId) ? `
      <parteRelVtas>NO</parteRelVtas>` : '';
  const datosPasaporte = tpId === '06' ? `
      <tipoCliente>01</tipoCliente>
      <denoCli>${limpiarDenominacionAts(v.razonSocial)}</denoCli>` : '';
  const codigos = v.formasPago && v.formasPago.size ? [...v.formasPago] : ['01'];
  const formasDePago = v.tipoComprobante === '18' ? construirFormasDePagoXML(codigos) : '';
  return `
    <detalleVentas>
      <tpIdCliente>${tpId}</tpIdCliente>
      <idCliente>${v.idCliente}</idCliente>${parteRel}${datosPasaporte}
      <tipoComprobante>${v.tipoComprobante}</tipoComprobante>
      <tipoEmision>${v.tipoEmision || TIPO_EMISION_VENTAS_AELA}</tipoEmision>
      <numeroComprobantes>${v.count}</numeroComprobantes>
      <baseNoGraIva>${v.baseNoGraIva.toFixed(2)}</baseNoGraIva>
      <baseImponible>${v.baseImponible.toFixed(2)}</baseImponible>
      <baseImpGrav>${v.baseImpGrav.toFixed(2)}</baseImpGrav>
      <montoIva>${v.montoIva.toFixed(2)}</montoIva>
      <montoIce>0.00</montoIce>
      <valorRetIva>0.00</valorRetIva>
      <valorRetRenta>0.00</valorRetRenta>${formasDePago}
    </detalleVentas>`;
}

// ─── totalVentas (cabecera del ATS) ──────────────────────────────────────────
// Ficha Técnica ATS: totalVentas es la suma de baseImponible + baseImpGrav +
// baseNoGraIva de las ventas reportadas, y "si [la emisión] es electrónica
// no se sumará los valores al talón resumen". DIMM valida que totalVentas
// sea igual a esa sumatoria, que excluye tipoEmision E (las electrónicas ya
// las tiene el SRI). AELA solo emite comprobantes electrónicos, así que su
// total es 0.00 aunque el detalle se informe. La NC (04) resta.
const TIPO_EMISION_VENTAS_AELA = 'E';
function totalVentasAts(detalles) {
  const total = (detalles || []).reduce((s, v) => {
    if (v.tipoEmision !== 'F') return s;
    const base = Number(v.baseNoGraIva || 0) + Number(v.baseImponible || 0) + Number(v.baseImpGrav || 0);
    return s + (v.tipoComprobante === '04' ? -base : base);
  }, 0);
  return Math.max(0, r2(total));
}

// ─── <ventasEstablecimiento> (hijo de ivaType, hermano de <ventas>) ──────────
// CORREGIDO 2026-10-12 (2da vuelta): DIMM rechaza con el error real "Cuando
// existan detalles de Ventas debe exitir Ventas Establecimiento" (sic, typo
// del propio SRI) — el bloque es opcional en el XSD (minOccurs=0) pero DIMM
// lo exige como regla de negocio en cuanto hay al menos un <detalleVentas>.
// ventasEstablecimientoType: 1+ <ventaEst> con codEstab (3 dígitos) +
// ventasEstab (total de ventas de ese establecimiento) + ivaComp (IVA
// generado, opcional). `items` ya viene agrupado por establecimiento desde
// el caller — esta función solo arma el XML.
function construirVentasEstablecimientoXML(items) {
  if (!items || !items.length) return '';
  const filas = items.map(({ codEstab, total, iva }) => `
    <ventaEst>
      <codEstab>${codEstab}</codEstab>
      <ventasEstab>${Number(total || 0).toFixed(2)}</ventasEstab>
      <ivaComp>${Number(iva || 0).toFixed(2)}</ivaComp>
    </ventaEst>`).join('');
  return `
  <ventasEstablecimiento>${filas}
  </ventasEstablecimiento>`;
}

async function getConfigSRI(empresaId) {
  const config = await prisma.configuracion_sri.findFirst({ where: { empresaId, activo: true } });
  if (!config) throw new Error('No hay configuración SRI configurada.');
  return config;
}

// ─── Mapeo retenciones IVA → campos ATS ──────────────────────────────────────
// codPorcentaje (codigo del JSON impuestos) → campo XML ATS
function mapRetIva(impuestosJson) {
  const imps = Array.isArray(impuestosJson) ? impuestosJson
    : (typeof impuestosJson === 'string' ? JSON.parse(impuestosJson) : []);

  const ivaImps = imps.filter(i => String(i.codigo) === '2');
  const retIva = {
    valRetBien10: 0, valRetServ20: 0, valorRetBienes: 0,
    valRetServ50: 0, valorRetServicios: 0, valRetServ100: 0,
  };
  ivaImps.forEach(i => {
    const v = r2(i.valorRetenido);
    const cod = String(i.codigoPorcentaje || '');
    if (cod === '9')  retIva.valRetBien10     += v;
    else if (cod === '10') retIva.valRetServ20 += v;
    else if (cod === '1')  retIva.valorRetBienes += v;
    else if (cod === '2')  retIva.valRetServ50 += v;
    else if (cod === '3')  retIva.valorRetServicios += v;
    else if (cod === '4')  retIva.valRetServ100 += v;
    else retIva.valorRetServicios += v; // fallback
  });
  return retIva;
}

// ─── GET /preview ─────────────────────────────────────────────────────────────
router.get('/preview', async (req, res) => {
  try {
    const mes  = parseInt(req.query.mes)  || mesAnioActualEC().mes;
    const anio = parseInt(req.query.anio) || mesAnioActualEC().anio;
    const excluirCedulaNoAprobada = req.query.excluirCedulaNoAprobada === 'true';
    const { desde, hasta } = rangoPeriodo(mes, anio);
    const empresaId = req.empresa.id;
    const config = await prisma.configuracion_sri.findFirst({ where: { empresaId, activo: true } });

    const periodoWhere = { fechaEmision: { gte: desde, lte: hasta } };
    const [facturas, liquidaciones, retenciones, compras, ncs, anuladosFacturas, retencionesRecibidas, notasVenta, ncsRecibidas, cedulaNoAprobadaCandidatas] = await Promise.all([
      // Ventas: facturas emitidas autorizadas
      prisma.facturas.findMany({
        where: { empresaId, estadoSri: 'AUTORIZADO', ...periodoWhere },
        select: {
          id: true, numeroFactura: true, fechaEmision: true,
          tipoIdentificacionComprador: true, identificacionComprador: true,
          razonSocialComprador: true,
          subtotal0: true, subtotal5: true, subtotal8: true, subtotal12: true, subtotal15: true,
          subtotalNoObjetoIva: true, totalIva: true, importeTotal: true,
        },
        orderBy: { secuencial: 'asc' },
      }),
      // Compras: liquidaciones de compra emitidas autorizadas (tipo 03)
      prisma.liquidaciones_compra.findMany({
        where: { empresaId, estadoSri: 'AUTORIZADO', ...periodoWhere },
        select: {
          id: true, numeroLiquidacion: true, fechaEmision: true,
          tipoIdentificacionProveedor: true, identificacionProveedor: true,
          razonSocialProveedor: true,
          subtotal0: true, subtotal5: true, subtotal8: true, subtotal12: true, subtotal15: true, totalIva: true, importeTotal: true,
        },
        orderBy: { secuencial: 'asc' },
      }),
      // Retenciones emitidas autorizadas (van dentro de compras como air)
      prisma.retenciones.findMany({
        where: { empresaId, estadoSri: 'AUTORIZADO', anulada: false, ...periodoWhere },
        select: {
          id: true, numeroRetencion: true, fechaEmision: true, secuencial: true,
          tipoIdentificacionProveedor: true, identificacionProveedor: true,
          razonSocialProveedor: true, periodoFiscal: true,
          totalRetenido: true, impuestos: true, numeroAutorizacion: true,
          compraId: true,
        },
        orderBy: { fechaEmision: 'asc' },
      }),
      // Compras: facturas_compra NO anuladas del período, sin gasto personal (ver whereComprasAts)
      prisma.facturas_compra.findMany({
        where: whereComprasAts({ empresaId, anulada: false, ...periodoWhere }, excluirCedulaNoAprobada),
        include: {
          retenciones: {
            where: { anulada: false },
            select: {
              id: true, numeroRetencion: true, secuencial: true,
              impuestos: true, numeroAutorizacion: true, fechaEmision: true,
              estadoSri: true,
            },
          },
        },
        orderBy: { fechaEmision: 'asc' },
      }),
      // Ventas: notas de crédito emitidas autorizadas (tipo 04)
      prisma.notas_credito.findMany({
        where: { empresaId, estadoSri: 'AUTORIZADO', fechaEmision: { gte: desde, lte: hasta } },
        select: {
          id: true, numeroNC: true, fechaEmision: true,
          tipoIdentificacionComprador: true, identificacionComprador: true,
          razonSocialComprador: true,
          totalSinImpuestos: true, totalIva: true, importeTotal: true,
        },
        orderBy: { fechaEmision: 'asc' },
      }),
      // Anulados: facturas emitidas anuladas del período
      prisma.facturas.findMany({
        where: { empresaId, anulada: true, anulacionModo: 'SRI', ...periodoWhere },
        select: {
          id: true, numeroFactura: true, fechaEmision: true,
          numeroAutorizacion: true, estadoSri: true,
        },
        orderBy: { secuencial: 'asc' },
      }),
      // Retenciones recibidas de clientes (del buzón SRI)
      prisma.retenciones_recibidas.findMany({
        where: { empresaId, anulada: false, fechaEmision: { gte: desde, lte: hasta } },
        select: {
          id: true, rucAgente: true, razonSocialAgente: true, fechaEmision: true,
          numDocSustento: true, totalRetencionIva: true, totalRetencionRenta: true,
        },
        orderBy: { fechaEmision: 'asc' },
      }),
      // Ventas: notas de venta (RIMPE Negocio Popular) — sin IVA, código ATS 02.
      // Solo se consultan si la empresa está configurada como Negocio Popular.
      config?.negocioPopular
        ? prisma.notas_venta.findMany({
            where: { empresaId, anulada: false, ...periodoWhere },
            select: {
              id: true, numeroNota: true, fechaEmision: true,
              tipoIdentificacion: true, identificacion: true, razonSocial: true,
              subtotal: true, totalDescuento: true, total: true,
            },
            orderBy: { secuencial: 'asc' },
          })
        : Promise.resolve([]),
      // Notas de crédito RECIBIDAS de proveedores (tipo SRI 04, vía Buzón SRI) —
      // reducen el crédito fiscal de IVA y deben reportarse en <detalleCompras>.
      prisma.docs_recibidos_otros.findMany({
        where: { empresaId, tipoDocumento: '04', ...periodoWhere },
        select: {
          id: true, fechaEmision: true, razonSocialEmisor: true, rucEmisor: true,
          claveAcceso: true, importeTotal: true, xmlAutorizado: true,
        },
        orderBy: { fechaEmision: 'asc' },
      }),
      // Candidatas a excluir con el checkbox "cédula no aprobada" — se cuenta
      // siempre (esté o no marcado el checkbox) para informar al contador.
      contarCedulaNoAprobada(empresaId, periodoWhere),
    ]);

    const sumar = (arr, campo) => arr.reduce((s, r) => s + r2(r[campo]), 0);
    // No enviar xmlAutorizado (crudo, pesado) al frontend — solo el desglose
    // ya parseado que necesita para mostrar la tabla.
    const ncsRecibidasVista = ncsRecibidas.map(({ xmlAutorizado, ...nc }) => {
      const p = parsearNotaCreditoRecibidaXml(xmlAutorizado);
      return { ...nc, iva: p.iva, baseImponible: p.base0 + p.base5 + p.base12 + p.base15 + p.baseNoObjeto };
    });
    const totalNcRecibidasIva = ncsRecibidasVista.reduce((s, nc) => s + nc.iva, 0);

    // Compras excluidas de `compras` arriba por ser gasto personal — se
    // cuentan aparte solo para avisar al usuario en pantalla, no afectan el XML.
    const gastosPersonalesExcluidos = await prisma.facturas_compra.count({
      where: { empresaId, anulada: false, ...periodoWhere, esGastoPersonal: true },
    });

    const totales = {
      totalVentasFacturas:       sumar(facturas, 'importeTotal'),
      // Liquidaciones de compra: son compras (tipo 03 en detalleCompras).
      totalComprasLiquidaciones: sumar(liquidaciones, 'importeTotal'),
      totalVentasNotasVenta:     sumar(notasVenta, 'total'),
      totalCompras:              sumar(compras, 'importeTotal'),
      totalRetenciones:          sumar(retenciones, 'totalRetenido'),
      docFacturas:               facturas.length,
      docLiquidaciones:          liquidaciones.length,
      docNotasVenta:             notasVenta.length,
      docCompras:                compras.length,
      docRetenciones:            retenciones.length,
      docNCs:                    ncs.length,
      docAnulados:               anuladosFacturas.length,
      totalRetIvaRecibida:       sumar(retencionesRecibidas, 'totalRetencionIva'),
      totalRetIrRecibida:        sumar(retencionesRecibidas, 'totalRetencionRenta'),
      docRetencionesRecibidas:   retencionesRecibidas.length,
      totalNcRecibidas:          sumar(ncsRecibidas, 'importeTotal'),
      totalNcRecibidasIva:       parseFloat(totalNcRecibidasIva.toFixed(2)),
      docNcRecibidas:            ncsRecibidas.length,
    };

    res.json({
      ok: true,
      data: {
        periodo: { mes, anio, label: `${MESES[mes]} ${anio}` },
        facturas, liquidaciones, retenciones, compras, ncs, notasVenta,
        anulados: anuladosFacturas,
        retencionesRecibidas,
        ncsRecibidas: ncsRecibidasVista,
        totales,
        cedulaNoAprobada: { cantidad: cedulaNoAprobadaCandidatas, excluidas: excluirCedulaNoAprobada },
        gastosPersonalesExcluidos,
      },
    });
  } catch (err) {
    console.error('[ATS preview]', err);
    res.status(500).json({ error: err.message });
  }
});

// ─── GET /exportar — XML ATS ──────────────────────────────────────────────────
router.get('/exportar', async (req, res) => {
  try {
    const mes  = parseInt(req.query.mes)  || mesAnioActualEC().mes;
    const anio = parseInt(req.query.anio) || mesAnioActualEC().anio;
    const excluirCedulaNoAprobada = req.query.excluirCedulaNoAprobada === 'true';
    const { desde, hasta } = rangoPeriodo(mes, anio);
    const empresaId = req.empresa.id;
    const config = await getConfigSRI(empresaId);
    const mesPad = String(mes).padStart(2, '0');

    const periodoWhere = { fechaEmision: { gte: desde, lte: hasta } };

    const [facturas, liquidaciones, compras, ncs, anuladosFacturas, notasVenta, ncsRecibidas] = await Promise.all([
      prisma.facturas.findMany({
        where: { empresaId, estadoSri: 'AUTORIZADO', ...periodoWhere },
        orderBy: { secuencial: 'asc' },
      }),
      prisma.liquidaciones_compra.findMany({
        where: { empresaId, estadoSri: 'AUTORIZADO', ...periodoWhere },
        orderBy: { secuencial: 'asc' },
      }),
      prisma.facturas_compra.findMany({
        where: whereComprasAts({ empresaId, anulada: false, ...periodoWhere }, excluirCedulaNoAprobada),
        include: {
          retenciones: {
            where: { anulada: false },
          },
        },
        orderBy: { fechaEmision: 'asc' },
      }),
      prisma.notas_credito.findMany({
        where: { empresaId, estadoSri: 'AUTORIZADO', fechaEmision: { gte: desde, lte: hasta } },
        orderBy: { fechaEmision: 'asc' },
      }),
      prisma.facturas.findMany({
        where: { empresaId, anulada: true, anulacionModo: 'SRI', ...periodoWhere },
        orderBy: { secuencial: 'asc' },
      }),
      // Notas de venta (RIMPE Negocio Popular) — código ATS 02, sin desglose de IVA.
      config?.negocioPopular
        ? prisma.notas_venta.findMany({
            where: { empresaId, anulada: false, ...periodoWhere },
            orderBy: { secuencial: 'asc' },
          })
        : Promise.resolve([]),
      // Notas de crédito RECIBIDAS de proveedores (tipo SRI 04) — se reportan
      // como su propia entrada en <detalleCompras> (tipoComprobante 04).
      prisma.docs_recibidos_otros.findMany({
        where: { empresaId, tipoDocumento: '04', ...periodoWhere },
        orderBy: { fechaEmision: 'asc' },
      }),
    ]);

    // ── <ventas> — agrupar por (tipoId, id, tipoComprobante) ─────────────────
    const ventasMap = new Map();
    const acumularVenta = (tpId, idCliente, tipoCbteComprobante, row, razonSocial) => {
      // Factura y nota de venta comparten el código ATS 18 → una sola línea
      // por cliente (la ficha agrupa por cliente + tipo de comprobante).
      const tipoCbte = tipoComprobanteVentaAts(tipoCbteComprobante);
      const key = `${tpId}|${idCliente}|${tipoCbte}`;
      if (!ventasMap.has(key)) {
        ventasMap.set(key, {
          tpIdCliente: tpId, idCliente, tipoComprobante: tipoCbte, razonSocial, tipoEmision: TIPO_EMISION_VENTAS_AELA,
          count: 0, baseNoGraIva: 0, baseImponible: 0, baseImpGrav: 0, montoIva: 0,
          formasPago: new Set(),
        });
      }
      const e = ventasMap.get(key);
      e.count++;
      codigosFormaPagoVenta(row).forEach(c => e.formasPago.add(c));
      // baseNoGraIva combina No Objeto + Exento de IVA — el XSD del ATS
      // (detalleVentasType) solo tiene este único campo para ventas, sin
      // equivalente a baseImpExe (ese existe solo en detalleComprasType),
      // verificado contra el XSD oficial. facturas.subtotalNoObjetoIva ya
      // guarda ambos combinados a propósito (ver utils/sri.js).
      e.baseNoGraIva  += r2(row.subtotalNoObjetoIva || 0);
      e.baseImponible += r2(row.subtotal0 || 0);
      e.baseImpGrav   += r2(r2(row.subtotal5) + r2(row.subtotal8) + r2(row.subtotal12) + r2(row.subtotal15));
      e.montoIva      += r2(row.totalIva   || 0);
    };

    facturas.forEach(f => acumularVenta(f.tipoIdentificacionComprador, f.identificacionComprador, '01', f, f.razonSocialComprador));
    // Notas de venta RIMPE: sin desglose de IVA (diseño del sistema — ver
    // FormNotaVenta.jsx), se reportan como base imponible tarifa 0%.
    notasVenta.forEach(n => acumularVenta(n.tipoIdentificacion, n.identificacion, '02',
      { subtotal0: n.total, totalIva: 0, pagos: n.pagos, formaPago: n.formaPago }, n.razonSocial));
    ncs.forEach(n => {
      const key = `${n.tipoIdentificacionComprador}|${n.identificacionComprador}|04`;
      if (!ventasMap.has(key)) {
        ventasMap.set(key, {
          tpIdCliente: n.tipoIdentificacionComprador, idCliente: n.identificacionComprador,
          tipoComprobante: '04', razonSocial: n.razonSocialComprador, tipoEmision: TIPO_EMISION_VENTAS_AELA,
          count: 0, baseNoGraIva: 0, baseImponible: 0, baseImpGrav: 0, montoIva: 0,
          formasPago: new Set(),
        });
      }
      const e = ventasMap.get(key);
      e.count++;
      // Nota: valores SIEMPRE positivos — monedaType del XSD del SRI exige
      // minInclusive 0.0. El signo/efecto de la NC lo determina el SRI a
      // partir de tipoComprobante='04', no un valor negativo en el campo.
      e.baseImpGrav += r2(n.totalSinImpuestos || 0);
      e.montoIva    += r2(n.totalIva || 0);
    });

    let ventasXML = '';
    ventasMap.forEach(v => { ventasXML += construirDetalleVentaXML(v); });

    // ── totalVentas ───────────────────────────────────────────────────────────
    // CORREGIDO 2026-11-10: se reportaba importeTotal (con IVA) de todas las
    // ventas. DIMM: "El valor de TOTAL DE VENTAS [5978.97] es diferente a la
    // sumatoria de las VENTAS [0.00]". Ver totalVentasAts.
    const totalVentas = totalVentasAts([...ventasMap.values()]);

    // ── <ventasEstablecimiento> — ventas totales + IVA por establecimiento ────
    // Regla de negocio de DIMM (no es un simple chequeo de XSD, el XSD marca
    // ventasEstablecimiento como opcional — minOccurs=0 — pero DIMM exige el
    // bloque igual): "Cuando existan detalles de Ventas debe exitir Ventas
    // Establecimiento" (error real reportado, confirmado contra
    // ventasEstablecimientoType del XSD oficial: 1+ <ventaEst> con codEstab +
    // ventasEstab + ivaComp opcional). Los 4 modelos de venta ya guardan
    // `establecimiento` como columna propia (no hace falta parsear el número
    // de comprobante como si hace falta en compras).
    const ventasEstabMap = new Map();
    // CORREGIDO 2026-11-10: ventasEstab sumaba importeTotal (con IVA) de
    // todas las ventas e ivaComp el IVA cobrado. La ficha: la suma de
    // ventasEstab no puede superar totalVentas, que solo incluye ventas
    // físicas; ivaComp es el IVA COMPENSADO (Ley de Solidaridad), no el IVA
    // de las ventas. Se conserva un <ventaEst> por establecimiento con
    // actividad, con su base de ventas físicas (0 si todo es electrónico).
    const acumularVentaEstab = (establecimiento, base, signo = 1) => {
      const estab = String(establecimiento || '001').padStart(3, '0');
      if (!ventasEstabMap.has(estab)) ventasEstabMap.set(estab, { total: 0, iva: 0 });
      if (TIPO_EMISION_VENTAS_AELA !== 'F') return;
      const e = ventasEstabMap.get(estab);
      e.total = Math.max(0, r2(e.total + signo * Number(base || 0)));
    };
    const baseVenta = (row) => r2(row.subtotalNoObjetoIva || 0) + r2(row.subtotal0 || 0)
      + r2(r2(row.subtotal5) + r2(row.subtotal8) + r2(row.subtotal12) + r2(row.subtotal15));
    facturas.forEach(f => acumularVentaEstab(f.establecimiento, baseVenta(f)));
    notasVenta.forEach(n => acumularVentaEstab(n.establecimiento, n.total));
    ncs.forEach(n => acumularVentaEstab(n.establecimiento, n.totalSinImpuestos, -1));

    // CORREGIDO 2026-10-12 (2da vuelta, mismo error): el primer intento
    // asumió la regla literal del mensaje de DIMM ("Cuando EXISTAN detalles
    // de Ventas...") — pero se confirmó con el XML real del usuario que
    // DIMM sigue exigiendo el bloque aunque <ventas> esté completamente
    // vacío (período con compras pero cero ventas electrónicas ese mes).
    // En ese caso se reporta el establecimiento principal de la empresa
    // (numEstabRuc, ya usado más abajo para el mismo campo) con $0 — es la
    // realidad: ese establecimiento no facturó nada ese período, no un
    // dato inventado. Solo se agrega el fallback si hay ALGO que reportar
    // en el anexo (compras o ventas) — un período totalmente vacío no
    // debería ni declararse.
    if (!ventasEstabMap.size && (compras.length || facturas.length || liquidaciones.length)) {
      ventasEstabMap.set(String(config.establecimiento || '001').padStart(3, '0'), { total: 0, iva: 0 });
    }

    // numEstabRuc = NÚMERO de establecimientos inscritos en el RUC (ficha del
    // ATS), no el código del principal: con 001 y 002 debe ir "002".
    const numEstabRuc = await numeroEstablecimientos(prisma, empresaId, [...ventasEstabMap.keys()]);

    const ventasEstablecimientoXML = construirVentasEstablecimientoXML(
      [...ventasEstabMap.entries()].map(([codEstab, v]) => ({ codEstab, total: v.total, iva: v.iva }))
    );

    // ── <compras> — una entrada por factura_compra ────────────────────────────
    let comprasXML = '';
    compras.forEach(compra => {
      const { estab, pto, sec } = parseNumero(compra.numeroFactura);
      const auth = compra.numeroAutorizacion || compra.claveAcceso || '';
      const tpId = tipoIdProveedorAts(compra.tipoIdentificacionProveedor);
      const { airXML, retIva, retencionXML } = retencionesCompraAts(compra.retenciones || []);

      const baseGravada = r2(r2(compra.subtotal5) + r2(compra.subtotal8) + r2(compra.subtotal12) + r2(compra.subtotal15));
      const base0 = r2(compra.subtotal0 || 0);
      const baseNoObjeto = r2(compra.subtotalNoObjeto || 0);
      const baseExenta = r2(compra.subtotalExento || 0);
      const esNotaVenta = compra.tipoComprobante === 'NOTA_VENTA';
      const esImportacion = compra.tipoComprobante === 'IMPORTACION';
      // Nota de Venta (proveedor RIMPE Negocio Popular): sin derecho a crédito
      // tributario de IVA — codSustento 02 (Costo o Gasto), no 01. Importación
      // sí da derecho a crédito tributario de IVA (codSustento 01), salvo que
      // se haya marcado como activo fijo.
      const codSustento = esNotaVenta ? '02' : (compra.tipoGasto === 'ACTIVO_FIJO' ? '03' : '01');
      // Catálogo SRI tabla 4: 01 Factura, 02 Nota de Venta, 20 Documento de
      // Importación (DIM, antes DAU).
      const tipoComprobanteAts = esNotaVenta ? '02' : (esImportacion ? '20' : '01');

      // pagoLocExt usa esImportacion (ya calculado arriba) para distinguir
      // pago local (01, el caso normal) de pago al exterior (02, compras
      // de importación) — el fix anterior lo dejaba fijo en "01" siempre.
      const pagoExteriorXML = construirPagoExteriorXML(esImportacion ? '02' : '01');

      // formaPago (Tabla 13) es CONDICIONAL: solo obligatorio cuando la suma
      // de bases imponibles + ICE + IVA supera USD 500 — el umbral real es
      // $500, NO $1000 (ese número venía de un error de DIMM leído de pasada
      // en una ronda anterior que resultó ser otra cosa). Confirmado en vivo
      // 2026-10-13: DIMM rechazó 4 líneas reales con "exceden los USD.
      // 500.00" cuyo total (base+IVA) estaba entre $580 y $821 — por debajo
      // de $1000, por eso el fix anterior no las cubría. compra.pagos ya se
      // guarda con los códigos reales de la Tabla 13 (mismo catálogo, ver
      // backend/utils/formasPago.js), así que no requiere conversión — solo
      // deduplicar por código.
      const totalBaseEImpuestos = r2(baseNoObjeto + base0 + baseGravada + baseExenta + r2(compra.valorIce || 0) + r2(compra.totalIva));
      let formasDePagoXML = '';
      if (totalBaseEImpuestos > 500) {
        const pagosArr = Array.isArray(compra.pagos) ? compra.pagos
          : (typeof compra.pagos === 'string' ? JSON.parse(compra.pagos || '[]') : []);
        const codigosFormaPago = [...new Set(pagosArr.map(p => String(p.formaPago || '').trim()).filter(Boolean))];
        formasDePagoXML = construirFormasDePagoXML(codigosFormaPago);
      }

      comprasXML += `
    <detalleCompras>
      <codSustento>${codSustento}</codSustento>
      <tpIdProv>${tpId}</tpIdProv>
      <idProv>${compra.identificacionProveedor}</idProv>
      <tipoComprobante>${tipoComprobanteAts}</tipoComprobante>
      <parteRel>NO</parteRel>
      <fechaRegistro>${fmtFecha(compra.fechaEmision)}</fechaRegistro>
      <establecimiento>${estab}</establecimiento>
      <puntoEmision>${pto}</puntoEmision>
      <secuencial>${sec}</secuencial>
      <fechaEmision>${fmtFecha(compra.fechaEmision)}</fechaEmision>
      <autorizacion>${auth}</autorizacion>
      <baseNoGraIva>${baseNoObjeto.toFixed(2)}</baseNoGraIva>
      <baseImponible>${base0.toFixed(2)}</baseImponible>
      <baseImpGrav>${baseGravada.toFixed(2)}</baseImpGrav>
      <baseImpExe>${baseExenta.toFixed(2)}</baseImpExe>
      <montoIce>${r2(compra.valorIce || 0).toFixed(2)}</montoIce>
      <montoIva>${r2(compra.totalIva).toFixed(2)}</montoIva>
      <valRetBien10>${retIva.valRetBien10.toFixed(2)}</valRetBien10>
      <valRetServ20>${retIva.valRetServ20.toFixed(2)}</valRetServ20>
      <valorRetBienes>${retIva.valorRetBienes.toFixed(2)}</valorRetBienes>
      <valRetServ50>${retIva.valRetServ50.toFixed(2)}</valRetServ50>
      <valorRetServicios>${retIva.valorRetServicios.toFixed(2)}</valorRetServicios>
      <valRetServ100>${retIva.valRetServ100.toFixed(2)}</valRetServ100>
      <totbasesImpReemb>0.00</totbasesImpReemb>${pagoExteriorXML}${formasDePagoXML}
      <air>${airXML}
      </air>${retencionXML}
    </detalleCompras>`;
    });

    // ── <compras> — liquidaciones de compra emitidas (tipo 03) ──────────────
    // CORREGIDO 2026-12-03: se reportaban en <ventas> con tipo 03, que no es
    // un código de ventas (Tabla 4 del ATS). La liquidación documenta una
    // ADQUISICIÓN a quien no puede emitir comprobantes: va en detalleCompras
    // con tipoComprobante 03, el proveedor como sujeto (cédula o pasaporte) y
    // las retenciones emitidas sobre ella (documento sustento 03).
    const numerosLiq = liquidaciones.flatMap((l) => [l.numeroLiquidacion, String(l.numeroLiquidacion || '').replace(/-/g, '')]);
    const retencionesLiq = liquidaciones.length
      ? await prisma.retenciones.findMany({
          where: { empresaId, anulada: false, tipoDocSustento: '03', numeroDocSustento: { in: numerosLiq } },
        })
      : [];
    liquidaciones.forEach((liq) => {
      const { estab, pto, sec } = parseNumero(liq.numeroLiquidacion);
      const numeroPlano = String(liq.numeroLiquidacion || '').replace(/-/g, '');
      const rets = retencionesLiq.filter((r) => String(r.numeroDocSustento || '').replace(/-/g, '') === numeroPlano);
      const { airXML, retIva, retencionXML } = retencionesCompraAts(rets);
      const baseGravada = r2(r2(liq.subtotal5) + r2(liq.subtotal8) + r2(liq.subtotal12) + r2(liq.subtotal15));
      const base0 = r2(liq.subtotal0 || 0);
      const total = r2(base0 + baseGravada + r2(liq.totalIva));
      let formasDePagoXML = '';
      if (total > 500) {
        const codigos = codigosFormaPagoVenta(liq);
        formasDePagoXML = construirFormasDePagoXML(codigos);
      }
      comprasXML += `
    <detalleCompras>
      <codSustento>01</codSustento>
      <tpIdProv>${tipoIdProveedorAts(liq.tipoIdentificacionProveedor)}</tpIdProv>
      <idProv>${liq.identificacionProveedor}</idProv>
      <tipoComprobante>03</tipoComprobante>
      <parteRel>NO</parteRel>
      <fechaRegistro>${fmtFecha(liq.fechaEmision)}</fechaRegistro>
      <establecimiento>${estab}</establecimiento>
      <puntoEmision>${pto}</puntoEmision>
      <secuencial>${sec}</secuencial>
      <fechaEmision>${fmtFecha(liq.fechaEmision)}</fechaEmision>
      <autorizacion>${liq.numeroAutorizacion || liq.claveAcceso || ''}</autorizacion>
      <baseNoGraIva>0.00</baseNoGraIva>
      <baseImponible>${base0.toFixed(2)}</baseImponible>
      <baseImpGrav>${baseGravada.toFixed(2)}</baseImpGrav>
      <baseImpExe>0.00</baseImpExe>
      <montoIce>0.00</montoIce>
      <montoIva>${r2(liq.totalIva).toFixed(2)}</montoIva>
      <valRetBien10>${retIva.valRetBien10.toFixed(2)}</valRetBien10>
      <valRetServ20>${retIva.valRetServ20.toFixed(2)}</valRetServ20>
      <valorRetBienes>${retIva.valorRetBienes.toFixed(2)}</valorRetBienes>
      <valRetServ50>${retIva.valRetServ50.toFixed(2)}</valRetServ50>
      <valorRetServicios>${retIva.valorRetServicios.toFixed(2)}</valorRetServicios>
      <valRetServ100>${retIva.valRetServ100.toFixed(2)}</valRetServ100>
      <totbasesImpReemb>0.00</totbasesImpReemb>${construirPagoExteriorXML('01')}${formasDePagoXML}
      <air>${airXML}
      </air>${retencionXML}
    </detalleCompras>`;
    });

    // ── <compras> — notas de crédito RECIBIDAS de proveedores (tipo 04) ──────
    // Cada NC es su propia entrada en detalleCompras, con valores SIEMPRE
    // positivos (monedaType del XSD exige minInclusive 0.0) y referenciando el
    // documento original vía docModificado/estabModificado/ptoEmiModificado/
    // secModificado — confirmado contra el XSD oficial del SRI (ats.xsd,
    // detalleComprasType). autModificado se omite: el XML de la NC recibida
    // solo trae el establecimiento-punto-secuencial del original
    // (numDocModificado), no su clave de acceso de 49 dígitos — el campo es
    // opcional (minOccurs=0) en el XSD.
    ncsRecibidas.forEach((nc) => {
      const p = parsearNotaCreditoRecibidaXml(nc.xmlAutorizado);
      const modif = parseNumero(p.numDocModificado);
      comprasXML += `
    <detalleCompras>
      <codSustento>01</codSustento>
      <tpIdProv>01</tpIdProv>
      <idProv>${nc.rucEmisor}</idProv>
      <tipoComprobante>04</tipoComprobante>
      <parteRel>NO</parteRel>
      <fechaRegistro>${fmtFecha(nc.fechaEmision)}</fechaRegistro>
      <establecimiento>${p.estab}</establecimiento>
      <puntoEmision>${p.ptoEmi}</puntoEmision>
      <secuencial>${p.secuencial}</secuencial>
      <fechaEmision>${fmtFecha(nc.fechaEmision)}</fechaEmision>
      <autorizacion>${p.claveAcceso || nc.claveAcceso || ''}</autorizacion>
      <baseNoGraIva>${p.baseNoObjeto.toFixed(2)}</baseNoGraIva>
      <baseImponible>${p.base0.toFixed(2)}</baseImponible>
      <baseImpGrav>${p.baseGravada.toFixed(2)}</baseImpGrav>
      <baseImpExe>${p.baseExenta.toFixed(2)}</baseImpExe>
      <montoIce>0.00</montoIce>
      <montoIva>${p.iva.toFixed(2)}</montoIva>
      <valRetBien10>0.00</valRetBien10>
      <valRetServ20>0.00</valRetServ20>
      <valorRetBienes>0.00</valorRetBienes>
      <valRetServ50>0.00</valRetServ50>
      <valorRetServicios>0.00</valorRetServicios>
      <valRetServ100>0.00</valRetServ100>
      <totbasesImpReemb>0.00</totbasesImpReemb>${construirPagoExteriorXML('01')}
      <docModificado>${p.codDocModificado}</docModificado>
      <estabModificado>${modif.estab}</estabModificado>
      <ptoEmiModificado>${modif.pto}</ptoEmiModificado>
      <secModificado>${modif.sec}</secModificado>
    </detalleCompras>`;
    });

    // ── <anulados> ────────────────────────────────────────────────────────────
    // Solo facturas anuladas EN EL PORTAL DEL SRI (anulacionModo SRI). Las
    // compensadas con nota de crédito siguen vigentes y van en <ventas> junto
    // con la NC (tipo 04); las nunca autorizadas no existen para el SRI.
    let anuladosXML = '';
    anuladosFacturas.forEach(f => {
      const { estab, pto, sec } = parseNumero(f.numeroFactura);
      anuladosXML += `
    <detalleAnulados>
      <tipoComprobante>01</tipoComprobante>
      <establecimiento>${estab}</establecimiento>
      <puntoEmision>${pto}</puntoEmision>
      <secuencialInicio>${sec}</secuencialInicio>
      <secuencialFin>${sec}</secuencialFin>
      <autorizacion>${f.numeroAutorizacion || ''}</autorizacion>
    </detalleAnulados>`;
    });

    // Elemento raíz correcto según el XSD oficial del SRI (ats.xsd): declara
    // globalmente <xsd:element name="iva" type="ivaType" /> — NO "<ats>".
    // Confirmado validando este XML contra el XSD real antes de este fix.
    const xmlATS = `<?xml version="1.0" encoding="UTF-8"?>
<iva>
  <TipoIDInformante>R</TipoIDInformante>
  <IdInformante>${config.ruc}</IdInformante>
  <razonSocial>${limpiarDenominacionAts(config.razonSocial)}</razonSocial>
  <Anio>${anio}</Anio>
  <Mes>${mesPad}</Mes>
  <numEstabRuc>${numEstabRuc}</numEstabRuc>
  <totalVentas>${totalVentas.toFixed(2)}</totalVentas>
  <codigoOperativo>IVA</codigoOperativo>
  <compras>${comprasXML}
  </compras>
  <ventas>${ventasXML}
  </ventas>${ventasEstablecimientoXML}
  <anulados>${anuladosXML}
  </anulados>
</iva>`;

    const filename = `ats_${config.ruc}_${anio}${mesPad}.xml`;
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(xmlATS);
  } catch (err) {
    console.error('[ATS exportar]', err);
    res.status(500).json({ error: err.message });
  }
});

// ─── GET /exportar/pdf — Talón Resumen ATS (PDFKit) ──────────────────────────
router.get('/exportar/pdf', async (req, res) => {
  try {
    const mes  = parseInt(req.query.mes)  || mesAnioActualEC().mes;
    const anio = parseInt(req.query.anio) || mesAnioActualEC().anio;
    const excluirCedulaNoAprobada = req.query.excluirCedulaNoAprobada === 'true';
    const { desde, hasta } = rangoPeriodo(mes, anio);
    const empresaId = req.empresa.id;
    const config = await getConfigSRI(empresaId);
    const mesPad = String(mes).padStart(2, '0');
    const periodoLabel = `${mesPad}-${anio}`;

    const periodoWhere = { fechaEmision: { gte: desde, lte: hasta } };

    const [facturas, liquidaciones, compras, ncs, retenciones, anuladosFacturas, retencionesRecibidas, notasVenta, ncsRecibidas] = await Promise.all([
      prisma.facturas.findMany({ where: { empresaId, estadoSri: 'AUTORIZADO', ...periodoWhere } }),
      prisma.liquidaciones_compra.findMany({ where: { empresaId, estadoSri: 'AUTORIZADO', ...periodoWhere } }),
      prisma.facturas_compra.findMany({
        where: whereComprasAts({ empresaId, anulada: false, ...periodoWhere }, excluirCedulaNoAprobada),
        include: { retenciones: { where: { anulada: false } } },
      }),
      prisma.notas_credito.findMany({ where: { empresaId, estadoSri: 'AUTORIZADO', fechaEmision: { gte: desde, lte: hasta } } }),
      prisma.retenciones.findMany({ where: { empresaId, estadoSri: 'AUTORIZADO', anulada: false, ...periodoWhere } }),
      prisma.facturas.findMany({ where: { empresaId, anulada: true, anulacionModo: 'SRI', ...periodoWhere }, select: { id: true } }),
      prisma.retenciones_recibidas.findMany({
        where: { empresaId, anulada: false, fechaEmision: { gte: desde, lte: hasta } },
        select: { totalRetencionIva: true, totalRetencionRenta: true },
      }),
      // Notas de venta (RIMPE Negocio Popular) — solo si la empresa está
      // configurada como tal en Configuración SRI.
      config?.negocioPopular
        ? prisma.notas_venta.findMany({ where: { empresaId, anulada: false, ...periodoWhere } })
        : Promise.resolve([]),
      // Notas de crédito RECIBIDAS de proveedores (tipo SRI 04).
      prisma.docs_recibidos_otros.findMany({ where: { empresaId, tipoDocumento: '04', ...periodoWhere } }),
    ]);

    // ── Totales por tipo de comprobante (separando 5%, 12% y 15%) ────────────
    const vFact = { n: facturas.length,      b0: 0, bt5: 0, bt8: 0, bt12: 0, bt15: 0, noObj: 0, iva5: 0, iva8: 0, iva12: 0, iva15: 0 };
    const vNcEm = { n: ncs.length,           b0: 0, bt5: 0, bt8: 0, bt12: 0, bt15: 0, noObj: 0, iva5: 0, iva8: 0, iva12: 0, iva15: 0 };
    // Notas de venta RIMPE: sin desglose de IVA (diseño del sistema), se
    // reportan íntegramente como base 0%.
    const vNV   = { n: notasVenta.length,    b0: r2(notasVenta.reduce((s, n) => s + r2(n.total), 0)) };
    facturas.forEach(f => {
      vFact.b0    += r2(f.subtotal0);
      vFact.bt5   += r2(f.subtotal5 || 0);
      vFact.bt8 += r2(f.subtotal8 || 0);
      vFact.bt12  += r2(f.subtotal12 || 0);
      vFact.bt15  += r2(f.subtotal15);
      // No objeto + exenta de IVA van combinadas en un solo campo en ventas
      // (facturas.subtotalNoObjetoIva) — a diferencia de compras, el XSD del
      // SRI para ventas no tiene un casillero de "exenta" separado (mismo
      // motivo ya documentado en declaraciones.js/F104). Antes esta columna
      // se mostraba siempre en 0.00 en el talón — no estaba conectada.
      vFact.noObj += r2(f.subtotalNoObjetoIva || 0);
      vFact.iva5  += r2((f.subtotal5 || 0) * 0.05);
      vFact.iva8 += r2((f.subtotal8 || 0) * 0.08);
      vFact.iva12 += r2((f.subtotal12 || 0) * 0.12);
      vFact.iva15 += r2(f.subtotal15 * 0.15);
    });
    ncs.forEach((n) => {
      const lineas = Array.isArray(n.detalles) ? n.detalles : [];
      const bases = new Map();
      lineas.forEach((d) => { const t = Number(d.ivaPorcentaje ?? d.porcentajeIva); const b = Math.max(0, Number(d.cantidad || 0) * Number(d.precioUnitario || 0) - Number(d.descuento || 0)); bases.set(t, (bases.get(t) || 0) + b); });
      const suma = [...bases.values()].reduce((a, b) => a + b, 0);
      if (!suma) { vNcEm.bt15 -= r2(n.totalSinImpuestos); vNcEm.iva15 -= r2(n.totalIva); return; }
      bases.forEach((b, t) => { const base = r2(b * r2(n.totalSinImpuestos) / suma); if ([5, 8, 12, 15].includes(t)) { vNcEm[`bt${t}`] -= base; vNcEm[`iva${t}`] -= r2(base * t / 100); } else if (t === 0) vNcEm.b0 -= base; });
    });
    // Las liquidaciones de compra (03) son adquisiciones: van en COMPRAS.
    const vTotN    = vFact.n + vNcEm.n + vNV.n;
    const vTotB0   = vFact.b0 + vNV.b0 + vNcEm.b0;
    const vTotBt5  = vFact.bt5 + vNcEm.bt5;
    const vTotBt8 = vFact.bt8 + vNcEm.bt8;
    const vTotBt12 = vFact.bt12 + vNcEm.bt12;
    const vTotBt15 = vFact.bt15 + vNcEm.bt15;
    const vTotNoObj = vFact.noObj;
    const vTotIva5  = vFact.iva5 + vNcEm.iva5;
    const vTotIva8 = vFact.iva8 + vNcEm.iva8;
    const vTotIva12 = vFact.iva12 + vNcEm.iva12;
    const vTotIva15 = vFact.iva15 + vNcEm.iva15;

    // Compras: separar Factura (01) de Nota de Venta (02, proveedor RIMPE
    // Negocio Popular — sin crédito tributario de IVA).
    const comprasFactura   = compras.filter(c => c.tipoComprobante !== 'NOTA_VENTA');
    const comprasNotaVenta = compras.filter(c => c.tipoComprobante === 'NOTA_VENTA');
    // "No Obj." y "Exento" son 2 casilleros legales distintos (ver
    // subtotalNoObjeto/subtotalExento) — antes se combinaban en una sola
    // columna del talón por espacio; desde 2026-08-20 van separados, igual
    // que ya reporta el XML real (/exportar, baseNoGraIva/baseImpExe) y la
    // vista previa en pantalla (ATS.jsx).
    const sumarCompras = (arr) => arr.reduce((acc, c) => {
      acc.n++;
      acc.b0     += r2(c.subtotal0);
      acc.bt5    += r2(c.subtotal5 || 0);
      acc.bt8 += r2(c.subtotal8 || 0);
      acc.bt12   += r2(c.subtotal12 || 0);
      acc.bt15   += r2(c.subtotal15);
      acc.noObj  += r2(c.subtotalNoObjeto || 0);
      acc.exento += r2(c.subtotalExento || 0);
      acc.iva5   += r2((c.subtotal5 || 0) * 0.05);
      acc.iva8 += r2((c.subtotal8 || 0) * 0.08);
      acc.iva12  += r2((c.subtotal12 || 0) * 0.12);
      acc.iva15  += r2(c.subtotal15 * 0.15);
      return acc;
    }, { n: 0, b0: 0, bt5: 0, bt8: 0, bt12: 0, bt15: 0, noObj: 0, exento: 0, iva5: 0, iva8: 0, iva12: 0, iva15: 0 });
    const cFact = sumarCompras(comprasFactura);
    const cNV   = sumarCompras(comprasNotaVenta);
    const cLiq  = sumarCompras(liquidaciones);

    // Notas de crédito RECIBIDAS de proveedores — fila propia '04 NOTA DE
    // CRÉDITO', restada del total de COMPRAS (misma convención ya usada para
    // notas de crédito EMITIDAS en la sección VENTAS más abajo). El XML del
    // ATS (/exportar) sí reporta esta NC con valores positivos, como exige el
    // XSD del SRI — esta resta es solo para que el TOTAL del talón refleje el
    // neto real a declarar.
    // Nota: acumulados en NEGATIVO a propósito (misma convención que vNcEm más
    // abajo) para que la fila se muestre como resta y el TOTAL se calcule
    // simplemente sumando todas las filas de la sección.
    const cNcRec = ncsRecibidas.reduce((acc, nc) => {
      const p = parsearNotaCreditoRecibidaXml(nc.xmlAutorizado);
      acc.n++;
      acc.b0     -= p.base0;
      acc.bt5    -= p.base5;
      acc.bt8 -= p.base8;
      acc.bt12   -= p.base12;
      acc.bt15   -= p.base15;
      acc.noObj  -= p.baseNoObjeto;
      acc.exento -= p.baseExenta;
      acc.iva5   -= p.base5 * 0.05;
      acc.iva8 -= p.base8 * 0.08;
      acc.iva12  -= p.base12 * 0.12;
      acc.iva15  -= p.base15 * 0.15;
      return acc;
    }, { n: 0, b0: 0, bt5: 0, bt8: 0, bt12: 0, bt15: 0, noObj: 0, exento: 0, iva5: 0, iva8: 0, iva12: 0, iva15: 0 });

    const cTotN     = cFact.n + cNV.n + cLiq.n + cNcRec.n;
    const cTotB0    = cFact.b0 + cNV.b0 + cLiq.b0 + cNcRec.b0;
    const cTotBt5   = cFact.bt5 + cNV.bt5 + cLiq.bt5 + cNcRec.bt5;
    const cTotBt8 = cFact.bt8 + cNV.bt8 + cLiq.bt8 + cNcRec.bt8;
    const cTotBt12  = cFact.bt12 + cNV.bt12 + cLiq.bt12 + cNcRec.bt12;
    const cTotBt15  = cFact.bt15 + cNV.bt15 + cLiq.bt15 + cNcRec.bt15;
    const cTotNoObj = cFact.noObj + cNV.noObj + cLiq.noObj + cNcRec.noObj;
    const cTotExento = cFact.exento + cNV.exento + cLiq.exento + cNcRec.exento;
    const cTotIva5  = cFact.iva5 + cNV.iva5 + cLiq.iva5 + cNcRec.iva5;
    const cTotIva8 = cFact.iva8 + cNV.iva8 + cLiq.iva8 + cNcRec.iva8;
    const cTotIva12 = cFact.iva12 + cNV.iva12 + cLiq.iva12 + cNcRec.iva12;
    const cTotIva15 = cFact.iva15 + cNV.iva15 + cLiq.iva15 + cNcRec.iva15;

    // ── Retenciones IR por código SRI (303, 307, …) ───────────────────────────
    const retIrPorCod = {};
    retenciones.forEach(ret => {
      const imps = Array.isArray(ret.impuestos) ? ret.impuestos
        : (typeof ret.impuestos === 'string' ? JSON.parse(ret.impuestos) : []);
      imps.filter(i => String(i.codigo) === '1').forEach(i => {
        const cod = String(i.codigoPorcentaje || '000');
        if (!retIrPorCod[cod]) retIrPorCod[cod] = {
          n: 0, base: 0, valor: 0,
          concepto: (CODIGOS_RETENCION_RENTA[cod]?.descripcion || `Retención código ${cod}`).toUpperCase(),
        };
        retIrPorCod[cod].n++;
        retIrPorCod[cod].base  += r2(i.baseImponible);
        retIrPorCod[cod].valor += r2(i.valorRetenido);
      });
    });
    const retIrCodigos  = Object.entries(retIrPorCod).sort((a, b) => a[0].localeCompare(b[0]));
    const totalRetIr    = retIrCodigos.reduce((s, [, v]) => s + v.valor, 0);
    const totalRetIrN   = retIrCodigos.reduce((s, [, v]) => s + v.n, 0);
    const totalRetIrBase = retIrCodigos.reduce((s, [, v]) => s + v.base, 0);

    // ── Retenciones IVA por porcentaje ────────────────────────────────────────
    const retIvaPorPct = {};
    retenciones.forEach(ret => {
      const imps = Array.isArray(ret.impuestos) ? ret.impuestos
        : (typeof ret.impuestos === 'string' ? JSON.parse(ret.impuestos) : []);
      imps.filter(i => String(i.codigo) === '2').forEach(i => {
        const pct = String(parseFloat(i.porcentajeRetener || 0));
        retIvaPorPct[pct] = (retIvaPorPct[pct] || 0) + r2(i.valorRetenido);
      });
    });
    const retIvaPcts      = Object.entries(retIvaPorPct).sort((a, b) => parseFloat(a[0]) - parseFloat(b[0]));
    const totalRetIvaEmit = retIvaPcts.reduce((s, [, v]) => s + v, 0);

    // ── Retenciones recibidas de clientes ─────────────────────────────────────
    const totalRetIvaRecib = retencionesRecibidas.reduce((s, r) => s + r2(r.totalRetencionIva), 0);
    const totalRetIrRecib  = retencionesRecibidas.reduce((s, r) => s + r2(r.totalRetencionRenta), 0);

    // ── PDFKit ────────────────────────────────────────────────────────────────
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: 40, bottom: 40, left: 28, right: 28 },
      autoFirstPage: true,
    });
    registrarFuentesPdf(doc);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="talonATS_${anio}${mesPad}.pdf"`);
    doc.pipe(res);

    // ── Constantes de diseño ─────────────────────────────────────────────────
    // Márgenes l/r angostados de 40 a 28 (2026-08-20) para hacer espacio a la
    // columna "Exento" nueva sin apretar las demás columnas.
    const ML       = 28;
    const PW       = 539;   // 595 − 56 (márgenes l+r)
    const PAGE_MAX = 802;   // 842 − 40 (margen inferior)
    const SRI_BLUE = '#003087';
    const HDR_BG   = '#1f3a6e';
    const SUB_BG   = '#2e5fa3';
    const ALT_BG   = '#eef2fb';
    const ROW_H    = 18;    // filas de datos
    const COL_H    = 24;    // fila de encabezados de columna
    const SEC_H    = 22;    // altura de sección principal
    const SUB_H    = 20;    // altura de sub-sección
    const n2 = (v) => Number(v || 0).toFixed(2);

    // ── Cabecera — Logo + Título ──────────────────────────────────────────────
    const MT       = 40;
    const LOGO_W   = 110;
    const LOGO_H   = 78;
    const TITLE_X  = ML + LOGO_W + 16;
    const TITLE_W  = PW - LOGO_W - 16;

    try {
      doc.image(LOGO_SRI, ML, MT, { width: LOGO_W, height: LOGO_H, fit: [LOGO_W, LOGO_H] });
    } catch (_) {
      // Fallback si el logo no existe en el servidor
      doc.rect(ML, MT, LOGO_W, LOGO_H - 16).fillAndStroke(SRI_BLUE, SRI_BLUE);
      doc.fillColor('white').font('Helvetica-Bold').fontSize(28)
        .text('SRI', ML, MT + 12, { width: LOGO_W, align: 'center' });
      doc.fillColor(SRI_BLUE).font('Helvetica-Oblique').fontSize(7)
        .text('...le hace bien al país!', ML, MT + LOGO_H - 14, { width: LOGO_W, align: 'center' });
      doc.fillColor('black');
    }

    doc.fillColor(SRI_BLUE).font('Helvetica-Bold')
      .fontSize(14).text('TALÓN RESUMEN', TITLE_X, MT + 6, { width: TITLE_W, align: 'center' })
      .fontSize(11).text('SERVICIO DE RENTAS INTERNAS', TITLE_X, MT + 28, { width: TITLE_W, align: 'center' })
      .fontSize(10).text('ANEXO TRANSACCIONAL', TITLE_X, MT + 47, { width: TITLE_W, align: 'center' });
    doc.fillColor('black');

    // Bloque datos empresa
    let curY = MT + LOGO_H + 14;
    doc.rect(ML, curY, PW, 20).fillAndStroke('#f1f5f9', '#cbd5e1');
    doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(10)
      .text(config.razonSocial || '—', ML + 6, curY + 5, { width: PW - 12, align: 'center' });
    curY += 20;
    doc.rect(ML, curY, PW, 18).fillAndStroke('#f8fafc', '#e2e8f0');
    doc.fillColor('#334155').font('Helvetica').fontSize(8.5)
      .text(`RUC: ${config.ruc || '—'}`, ML + 8, curY + 4)
      .text(`Período: ${periodoLabel}`, ML, curY + 4, { width: PW, align: 'center' })
      .text(`Fecha de generación: ${new Date().toLocaleString('es-EC', { timeZone: 'America/Guayaquil' })}`,
        ML + 8, curY + 4, { width: PW - 16, align: 'right' });
    curY += 18;
    doc.fillColor('black');
    curY += 16;

    // Párrafo de certificación
    doc.fontSize(9).font('Helvetica').fillColor('#334155')
      .text(
        `Certifico que la información contenida en el medio magnético del Anexo Transaccional para el período ${periodoLabel}, es fiel reflejo del siguiente reporte:`,
        ML, curY, { width: PW },
      );
    curY += 30;

    // ── Helpers ───────────────────────────────────────────────────────────────
    let rowAlt = false;

    const pgCheck = (needed = ROW_H * 4) => {
      if (curY + needed > PAGE_MAX) { doc.addPage(); curY = 40; rowAlt = false; }
    };

    const secHdr = (title) => {
      pgCheck(SEC_H + ROW_H * 6);
      doc.rect(ML, curY, PW, SEC_H).fillAndStroke(HDR_BG, HDR_BG);
      doc.fillColor('white').font('Helvetica-Bold').fontSize(9.5)
        .text(title, ML + 6, curY + 6, { width: PW - 12, align: 'center' });
      doc.fillColor('black');
      curY += SEC_H;
      rowAlt = false;
    };

    const subHdr = (title) => {
      pgCheck(SUB_H + ROW_H * 4);
      doc.rect(ML, curY, PW, SUB_H).fillAndStroke(SUB_BG, SUB_BG);
      doc.fillColor('white').font('Helvetica-Bold').fontSize(8.5)
        .text(title, ML + 6, curY + 5, { width: PW - 12, align: 'center' });
      doc.fillColor('black');
      curY += SUB_H;
    };

    const colHdr = (cols) => {
      pgCheck();
      doc.rect(ML, curY, PW, COL_H).fillAndStroke('#dbeafe', '#93c5fd');
      let x = ML;
      cols.forEach((c, i) => {
        if (i > 0) doc.moveTo(x, curY + 2).lineTo(x, curY + COL_H - 2).lineWidth(0.5).stroke('#93c5fd').lineWidth(1);
        doc.fillColor(SRI_BLUE).font('Helvetica-Bold').fontSize(7)
          .text(c.t, x + 3, curY + 8, { width: c.w - 6, align: c.a || 'center', lineBreak: false });
        x += c.w;
      });
      curY += COL_H;
    };

    const dataRow = (cols, values, bold = false) => {
      pgCheck();
      doc.rect(ML, curY, PW, ROW_H).fillAndStroke(rowAlt ? ALT_BG : '#ffffff', '#e2e8f0');
      let x = ML;
      values.forEach((v, i) => {
        const c = cols[i];
        if (i > 0) doc.moveTo(x, curY + 1).lineTo(x, curY + ROW_H - 1).lineWidth(0.3).stroke('#cbd5e1').lineWidth(1);
        doc.fillColor(bold ? HDR_BG : '#1e293b').font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(7.5)
          .text(String(v ?? ''), x + 3, curY + 5, { width: c.w - 6, align: c.a || 'left', lineBreak: false });
        x += c.w;
      });
      doc.fillColor('black');
      rowAlt = !rowAlt;
      curY += ROW_H;
    };

    const totRow = (cols, values) => {
      pgCheck();
      curY += 2;
      doc.rect(ML, curY, PW, ROW_H + 2).fillAndStroke(HDR_BG, HDR_BG);
      let x = ML;
      values.forEach((v, i) => {
        const c = cols[i];
        doc.fillColor('white').font('Helvetica-Bold').fontSize(7.5)
          .text(String(v ?? ''), x + 3, curY + 5, { width: c.w - 6, align: c.a || 'left', lineBreak: false });
        x += c.w;
      });
      doc.fillColor('black');
      curY += ROW_H + 2 + 4;
      rowAlt = false;
    };

    // ── COMPRAS / VENTAS ─────────────────────────────────────────────────────
    // Columnas: total PW=539
    // 36+88+38+42+44+46+44+35+35+35+42+54 = 539
    // Cod ampliada a 36 para que "TOTAL" no se corte; IVA 15% a 54 para números grandes.
    // "Exento" nueva desde 2026-08-20 (antes se combinaba con "No Obj.").
    const tc = [
      { t: 'Cod.',       w: 36,  a: 'center' },
      { t: 'Transacción', w: 88,  a: 'left'   },
      { t: 'No. Reg.',   w: 38,  a: 'right'  },
      { t: 'BI 0%',      w: 42,  a: 'right'  },
      { t: 'BI T.5%',    w: 44,  a: 'right'  },
      { t: 'BI T.8%', w: 40, a: 'right' },
      { t: 'BI T.12%',   w: 46,  a: 'right'  },
      { t: 'BI T.15%',   w: 44,  a: 'right'  },
      { t: 'No Obj.',    w: 35,  a: 'right'  },
      { t: 'Exento',     w: 35,  a: 'right'  },
      { t: 'IVA 5%',     w: 35,  a: 'right'  },
      { t: 'IVA 8%', w: 35, a: 'right' },
      { t: 'IVA 12%',    w: 42,  a: 'right'  },
      { t: 'IVA 15%',    w: 54,  a: 'right'  },
    ];

    const anchoTabla = tc.reduce((a, c) => a + c.w, 0);
    tc.forEach((c) => { c.w = c.w * 539 / anchoTabla; });

    secHdr('COMPRAS');
    colHdr(tc);
    if (cFact.n > 0)
      dataRow(tc, ['01', 'FACTURA', cFact.n, n2(cFact.b0), n2(cFact.bt5), n2(cFact.bt8), n2(cFact.bt12), n2(cFact.bt15), n2(cFact.noObj), n2(cFact.exento), n2(cFact.iva5), n2(cFact.iva8), n2(cFact.iva12), n2(cFact.iva15)]);
    if (cNV.n > 0)
      dataRow(tc, ['02', 'NOTA DE VENTA', cNV.n, n2(cNV.b0), n2(cNV.bt5), n2(cNV.bt8), n2(cNV.bt12), n2(cNV.bt15), n2(cNV.noObj), n2(cNV.exento), n2(cNV.iva5), n2(cNV.iva8), n2(cNV.iva12), n2(cNV.iva15)]);
    if (cLiq.n > 0)
      dataRow(tc, ['03', 'LIQUIDACIÓN DE COMPRA', cLiq.n, n2(cLiq.b0), n2(cLiq.bt5), n2(cLiq.bt8), n2(cLiq.bt12), n2(cLiq.bt15), n2(cLiq.noObj), n2(cLiq.exento), n2(cLiq.iva5), n2(cLiq.iva8), n2(cLiq.iva12), n2(cLiq.iva15)]);
    if (cNcRec.n > 0)
      dataRow(tc, ['04', 'NOTA DE CRÉDITO', cNcRec.n, n2(cNcRec.b0), n2(cNcRec.bt5), n2(cNcRec.bt8), n2(cNcRec.bt12), n2(cNcRec.bt15), n2(cNcRec.noObj), n2(cNcRec.exento), n2(cNcRec.iva5), n2(cNcRec.iva8), n2(cNcRec.iva12), n2(cNcRec.iva15)]);
    totRow(tc,   ['TOTAL', '', cTotN, n2(cTotB0), n2(cTotBt5), n2(cTotBt8), n2(cTotBt12), n2(cTotBt15), n2(cTotNoObj), n2(cTotExento), n2(cTotIva5), n2(cTotIva8), n2(cTotIva12), n2(cTotIva15)]);
    curY += 10;

    secHdr('VENTAS');
    colHdr(tc);
    if (facturas.length > 0)
      dataRow(tc, ['01', 'FACTURA', vFact.n, n2(vFact.b0), n2(vFact.bt5), n2(vFact.bt8), n2(vFact.bt12), n2(vFact.bt15), n2(vFact.noObj), '0.00', n2(vFact.iva5), n2(vFact.iva8), n2(vFact.iva12), n2(vFact.iva15)]);
    if (vNV.n > 0)
      dataRow(tc, ['02', 'NOTA DE VENTA', vNV.n, n2(vNV.b0), ...Array(10).fill('0.00')]);
    if (ncs.length > 0)
      dataRow(tc, ['04', 'NOTA DE CRÉDITO', vNcEm.n, n2(vNcEm.b0), n2(vNcEm.bt5), n2(vNcEm.bt8), n2(vNcEm.bt12), n2(vNcEm.bt15), '0.00', '0.00', n2(vNcEm.iva5), n2(vNcEm.iva8), n2(vNcEm.iva12), n2(vNcEm.iva15)]);
    totRow(tc,   ['TOTAL', '', vTotN, n2(vTotB0), n2(vTotBt5), n2(vTotBt8), n2(vTotBt12), n2(vTotBt15), n2(vTotNoObj), '0.00', n2(vTotIva5), n2(vTotIva8), n2(vTotIva12), n2(vTotIva15)]);
    curY += 10;
    // Nota: la columna "Exento" de VENTAS siempre sale 0.00 — el SRI no
    // separa exenta de no-objeto para ventas (solo para compras), la base
    // combinada ya se refleja en "No Obj." arriba.

    // ── COMPROBANTES ANULADOS ─────────────────────────────────────────────────
    pgCheck(SEC_H + ROW_H + 12);
    doc.rect(ML, curY, PW, SEC_H).fillAndStroke(HDR_BG, HDR_BG);
    doc.fillColor('white').font('Helvetica-Bold').fontSize(9.5)
      .text('COMPROBANTES ANULADOS', ML + 6, curY + 6, { width: PW - 12, align: 'center' });
    doc.fillColor('black');
    curY += SEC_H;
    doc.rect(ML, curY, PW, ROW_H + 2).fillAndStroke('#f8fafc', '#e2e8f0');
    doc.fillColor('#1e293b').font('Helvetica').fontSize(8.5)
      .text('Total de Comprobantes Anulados en el período informado (no incluye los dados de baja)',
        ML + 8, curY + 5, { width: PW - 90 });
    doc.font('Helvetica-Bold').fontSize(9)
      .text(String(anuladosFacturas.length), ML + PW - 80, curY + 5, { width: 72, align: 'right' });
    doc.fillColor('black');
    curY += ROW_H + 2 + 14;

    // ── RESUMEN DE RETENCIONES — AGENTE DE RETENCIÓN ──────────────────────────
    secHdr('RESUMEN DE RETENCIONES - AGENTE DE RETENCIÓN');

    // 40+244+58+87+86 = 515
    const irC = [
      { t: 'Cod.',                  w: 40,  a: 'center' },
      { t: 'Concepto de Retención', w: 244, a: 'left'   },
      { t: 'No. Registros',         w: 58,  a: 'right'  },
      { t: 'B. Imponible',          w: 87,  a: 'right'  },
      { t: 'Valor retenido',        w: 86,  a: 'right'  },
    ];
    subHdr('RETENCIÓN EN LA FUENTE DE IMPUESTO A LA RENTA');
    colHdr(irC);
    if (retIrCodigos.length > 0) {
      retIrCodigos.forEach(([cod, v]) => dataRow(irC, [cod, v.concepto, v.n, n2(v.base), n2(v.valor)]));
    } else {
      dataRow(irC, ['', 'Sin retenciones IR emitidas en el período', '', '', '0.00']);
    }
    totRow(irC, ['TOTAL', '', totalRetIrN, n2(totalRetIrBase), n2(totalRetIr)]);

    // 90+305+120 = 515
    const ivaC = [
      { t: 'Operación',             w: 90,  a: 'center' },
      { t: 'Concepto de Retención', w: 305, a: 'left'   },
      { t: 'Valor retenido',        w: 120, a: 'right'  },
    ];
    subHdr('RETENCIÓN EN LA FUENTE DE IVA');
    colHdr(ivaC);
    if (retIvaPcts.length > 0) {
      retIvaPcts.forEach(([pct, val]) => dataRow(ivaC, ['COMPRA', `Retención IVA ${pct}%`, n2(val)]));
    } else {
      dataRow(ivaC, ['COMPRA', 'Sin retenciones IVA emitidas en el período', '0.00']);
    }
    totRow(ivaC, ['TOTAL', '', n2(totalRetIvaEmit)]);
    curY += 12;

    // ── RETENCIONES QUE LE EFECTUARON ────────────────────────────────────────
    const recC = [
      { t: 'Operación',                          w: 90,  a: 'center' },
      { t: 'Tipo de Retención que le efectuaron', w: 305, a: 'left'   },
      { t: 'Valor retenido',                     w: 120, a: 'right'  },
    ];
    secHdr('RESUMEN DE RETENCIONES QUE LE EFECTUARON EN EL PERIODO');
    colHdr(recC);
    dataRow(recC, ['VENTA', 'Valor de IVA que le han retenido',   n2(totalRetIvaRecib)]);
    dataRow(recC, ['VENTA', 'Valor de Renta que le han retenido', n2(totalRetIrRecib)]);
    totRow(recC, ['TOTAL', '', n2(totalRetIvaRecib + totalRetIrRecib)]);
    curY += 20;

    // ── Declaración y firmas ──────────────────────────────────────────────────
    pgCheck(90);
    doc.fontSize(9).font('Helvetica').fillColor('#334155')
      .text(
        'Declaro que los datos contenidos en este anexo son verdaderos, por lo que asumo la responsabilidad correspondiente, de acuerdo a lo establecido en el Art. 101 de la Codificación de la Ley de Régimen Tributario Interno.',
        ML, curY, { width: PW, align: 'justify' },
      );
    curY += 40;
    pgCheck(50);
    const fw = (PW - 60) / 2;
    doc.lineWidth(0.8)
      .moveTo(ML + 10, curY + 28).lineTo(ML + 10 + fw, curY + 28).stroke('#0f172a')
      .moveTo(ML + 10 + fw + 60, curY + 28).lineTo(ML + PW - 10, curY + 28).stroke('#0f172a');
    doc.lineWidth(1);
    doc.fontSize(8.5).font('Helvetica').fillColor('#334155')
      .text('Firma del Contador', ML + 10, curY + 32, { width: fw, align: 'center' })
      .text('Firma del Representante Legal', ML + 10 + fw + 60, curY + 32, { width: fw, align: 'center' });

    doc.end();
  } catch (err) {
    console.error('[ATS pdf]', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
module.exports.tipoIdProveedorAts = tipoIdProveedorAts;
module.exports.construirPagoExteriorXML = construirPagoExteriorXML;
module.exports.construirFormasDePagoXML = construirFormasDePagoXML;
module.exports.construirVentasEstablecimientoXML = construirVentasEstablecimientoXML;
module.exports.tipoComprobanteVentaAts = tipoComprobanteVentaAts;
module.exports.codigosFormaPagoVenta = codigosFormaPagoVenta;
module.exports.construirDetalleVentaXML = construirDetalleVentaXML;
module.exports.totalVentasAts = totalVentasAts;
module.exports.retencionesCompraAts = retencionesCompraAts;
module.exports.limpiarDenominacionAts = limpiarDenominacionAts;
