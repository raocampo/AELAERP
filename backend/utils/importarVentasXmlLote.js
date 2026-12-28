// ====================================
// utils/importarVentasXmlLote.js — AELA
// Importación de facturas de VENTA emitidas fuera de AELA (por ejemplo, en el
// facturador gratuito del SRI), para los contadores que llevan la
// contabilidad en AELA pero el cliente factura en otro sistema.
// (2026-12-19) Tres formas de traerlas, todas sin límite de fecha (sirven
// también las facturas de hoy):
//   1. XML sueltos (.xml), los que se descargan uno a uno del portal del SRI;
//   2. un .zip con los XML;
//   3. las CLAVES DE ACCESO (pegadas o en el .txt del reporte del SRI): AELA
//      descarga cada XML autorizado del servicio web público del SRI.
// Acepta el <factura> solo o dentro del sobre <autorizacion> (como lo entrega
// el portal del SRI). Solo importa facturas cuyo RUC emisor sea el de la
// empresa: un XML de compra no puede entrar como venta.
// ====================================
const AdmZip = require('adm-zip');
const { parsearFacturaXML } = require('./importarFacturasVentaXML');

const MAX_ARCHIVOS = 1000;
const MAX_CLAVES = 200;

// Archivos subidos (multer) → [{ nombre, contenido }] con todos los XML,
// abriendo los .zip.
function leerXmlsDeArchivos(files = []) {
  const salida = [];
  for (const f of files) {
    if (/\.zip$/i.test(f.originalname)) {
      const zip = new AdmZip(f.buffer);
      for (const e of zip.getEntries()) {
        if (!e.isDirectory && /\.xml$/i.test(e.entryName)) {
          salida.push({ nombre: e.entryName, contenido: e.getData().toString('utf8') });
        }
      }
    } else if (/\.xml$/i.test(f.originalname)) {
      salida.push({ nombre: f.originalname, contenido: f.buffer.toString('utf8') });
    }
  }
  return salida;
}

// Claves de acceso de un texto libre (pegado o el .txt del reporte del SRI):
// toda secuencia de 49 dígitos, sin repetir y en el orden en que aparecen.
function extraerClavesAcceso(texto) {
  const vistas = new Set();
  const claves = [];
  for (const m of String(texto || '').matchAll(/(?<!\d)\d{49}(?!\d)/g)) {
    if (!vistas.has(m[0])) { vistas.add(m[0]); claves.push(m[0]); }
  }
  return claves;
}

// Partes de la clave de acceso (Ficha técnica SRI, tabla 1):
// fecha(8) tipo(2) ruc(13) ambiente(1) serie(6) secuencial(9) código(8) emisión(1) dígito(1).
function partesClave(clave) {
  return {
    fecha: `${clave.slice(4, 8)}-${clave.slice(2, 4)}-${clave.slice(0, 2)}`,
    tipo: clave.slice(8, 10),
    ruc: clave.slice(10, 23),
    ambiente: clave.slice(23, 24),
    numero: `${clave.slice(24, 27)}-${clave.slice(27, 30)}-${clave.slice(30, 39)}`,
  };
}

// Validación local de una clave (sin consultar al SRI).
function validarClave(clave, rucsEmpresa) {
  const p = partesClave(clave);
  if (p.tipo !== '01') return `No es una factura (tipo de comprobante ${p.tipo})`;
  if (rucsEmpresa.size && !rucsEmpresa.has(p.ruc)) return `Es de otro emisor (RUC ${p.ruc}): no es una venta de esta empresa`;
  if (!['1', '2'].includes(p.ambiente)) return 'Ambiente no válido en la clave de acceso';
  return null;
}

function validarEmisor(d, rucsEmpresa) {
  if (rucsEmpresa.size && !rucsEmpresa.has(d.rucEmisor)) {
    return `La factura es de otro emisor (RUC ${d.rucEmisor} — ${d.razonSocialEmisor || 'sin nombre'}): no es una venta de esta empresa`;
  }
  return null;
}

// RUC de la empresa (empresas y configuración SRI, por si difieren).
async function rucsDeEmpresa(db, empresa) {
  const rucs = new Set();
  if (empresa?.ruc) rucs.add(String(empresa.ruc).trim());
  const cfg = await db.configuracion_sri.findFirst({ where: { empresaId: empresa.id }, select: { ruc: true } });
  if (cfg?.ruc) rucs.add(String(cfg.ruc).trim());
  return rucs;
}

// Registra UNA factura ya parseada. Lanza Error si ya existe.
// `crearAsiento({ facturaId, fecha })` genera el asiento de la venta.
async function importarFactura(db, { empresaId, d, crearAsiento }) {
  const existente = await db.facturas.findUnique({ where: { claveAcceso: d.claveAcceso }, select: { id: true } });
  if (existente) {
    const e = new Error('Ya está registrada en AELA (misma clave de acceso)');
    e.duplicada = true;
    throw e;
  }
  let cliente = null;
  try {
    cliente = await db.clientes.upsert({
      where: { empresaId_identificacion: { identificacion: d.identificacionComprador, empresaId } },
      update: {},
      create: {
        empresaId, identificacion: d.identificacionComprador, razonSocial: d.razonSocialComprador,
        tipoIdentificacion: d.tipoIdentificacionComprador,
      },
    });
  } catch { /* identificación no apta para clientes (consumidor final genérico) — sin vincular */ }

  const creada = await db.facturas.create({
    data: {
      empresaId, claveAcceso: d.claveAcceso, numeroFactura: d.numeroFactura, secuencial: d.secuencial,
      rucEmisor: d.rucEmisor, razonSocialEmisor: d.razonSocialEmisor,
      tipoIdentificacionComprador: d.tipoIdentificacionComprador,
      identificacionComprador: d.identificacionComprador, razonSocialComprador: d.razonSocialComprador,
      emailComprador: d.emailComprador, clienteId: cliente?.id || null,
      fechaEmision: d.fechaEmision,
      subtotal0: d.subtotal0, subtotal5: d.subtotal5, subtotal8: d.subtotal8 || 0, subtotal15: d.subtotal15,
      subtotalNoObjetoIva: d.subtotalNoObjetoIva, totalDescuento: d.totalDescuento,
      totalIva: d.totalIva, propina: d.propina, importeTotal: d.importeTotal,
      detalles: d.detalles, pagos: d.pagos,
      estadoSri: 'AUTORIZADO', numeroAutorizacion: d.numeroAutorizacion,
      ...(d.fechaAutorizacion ? { fechaAutorizacion: d.fechaAutorizacion } : {}),
      origenRegistro: 'IMPORTACION',
    },
    select: { id: true, numeroFactura: true, importeTotal: true, estadoSri: true },
  });

  let asientoOk = false;
  try {
    const r = await crearAsiento({ facturaId: creada.id, fecha: d.fechaEmision });
    asientoOk = Boolean(r?.asiento);
  } catch (err) {
    console.error(`[Importar ventas XML] Asiento de la factura ${creada.id}:`, err.message);
  }
  return { id: creada.id, numeroFactura: creada.numeroFactura, total: parseFloat(creada.importeTotal), estadoSri: creada.estadoSri, asientoOk };
}

// Descarga del SRI el XML autorizado de cada clave (con pocas consultas a la
// vez para no saturar el servicio). `autorizar(clave, ambiente)` es
// sri.autorizarComprobanteSRI (inyectado para poder probarlo sin el SRI).
async function descargarDelSri(claves, autorizar, { concurrencia = 4 } = {}) {
  const resultados = new Array(claves.length);
  let siguiente = 0;
  const trabajador = async () => {
    while (siguiente < claves.length) {
      const i = siguiente++;
      const clave = claves[i];
      try {
        const r = await autorizar(clave, Number(partesClave(clave).ambiente));
        if (!r?.autorizado || !r.xmlAutorizado) {
          resultados[i] = { clave, error: `El SRI no la devuelve como autorizada (${r?.estado || 'sin respuesta'})` };
        } else {
          resultados[i] = { clave, xml: r.xmlAutorizado, numeroAutorizacion: r.numeroAutorizacion, fechaAutorizacion: r.fechaAutorizacion };
        }
      } catch (err) {
        resultados[i] = { clave, error: `No se pudo consultar al SRI: ${err.message}` };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrencia, claves.length) }, trabajador));
  return resultados;
}

module.exports = {
  MAX_ARCHIVOS,
  MAX_CLAVES,
  leerXmlsDeArchivos,
  extraerClavesAcceso,
  partesClave,
  validarClave,
  validarEmisor,
  rucsDeEmpresa,
  importarFactura,
  descargarDelSri,
  parsearFacturaXML,
};
