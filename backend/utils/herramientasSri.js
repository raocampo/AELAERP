// ====================================
// utils/herramientasSri.js — Herramientas SRI gratuitas de la página web
// ====================================
// Funciones puras para las herramientas públicas (routes/herramientasPublicas.js):
// leer una clave de acceso de 49 dígitos, separar el XML del comprobante de su
// sobre de autorización y armar, desde una factura autorizada, los datos que
// necesita el RIDE (utils/sri.js → generarRIDEFactura).
const { XMLParser } = require('fast-xml-parser');
const { calcularDigitoVerificador } = require('./sri');
const { parsearFacturaXML } = require('./importarFacturasVentaXML');

// Tabla 3 de la ficha técnica de comprobantes electrónicos.
const TIPOS_COMPROBANTE = {
  '01': 'Factura',
  '03': 'Liquidación de compra',
  '04': 'Nota de crédito',
  '05': 'Nota de débito',
  '06': 'Guía de remisión',
  '07': 'Comprobante de retención',
};

/**
 * Lee una clave de acceso: ddMMaaaa + tipo (2) + RUC (13) + ambiente (1) +
 * serie (6) + secuencial (9) + código numérico (8) + tipo emisión (1) +
 * dígito verificador (1, módulo 11).
 * @returns {{ valida: boolean, error?: string, ... }}
 */
function decodificarClaveAcceso(clave) {
  const c = String(clave || '').replace(/\s/g, '');
  if (!/^\d{49}$/.test(c)) return { valida: false, error: 'La clave de acceso debe tener 49 dígitos' };
  if (calcularDigitoVerificador(c.slice(0, 48)) !== c[48]) {
    return { valida: false, error: 'El dígito verificador no corresponde: revise que la clave esté bien copiada' };
  }
  const dia = Number(c.slice(0, 2));
  const mes = Number(c.slice(2, 4));
  const anio = Number(c.slice(4, 8));
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return { valida: false, error: 'La fecha de la clave de acceso no es válida' };
  const tipo = c.slice(8, 10);
  const ambiente = c[23];
  return {
    valida: true,
    clave: c,
    fechaEmision: `${anio}-${c.slice(2, 4)}-${c.slice(0, 2)}`,
    tipoComprobante: tipo,
    tipoComprobanteNombre: TIPOS_COMPROBANTE[tipo] || 'Comprobante',
    ruc: c.slice(10, 23),
    ambiente: ambiente === '2' ? 2 : 1,
    ambienteNombre: ambiente === '2' ? 'Producción' : 'Pruebas',
    establecimiento: c.slice(24, 27),
    puntoEmision: c.slice(27, 30),
    secuencial: c.slice(30, 39),
    numero: `${c.slice(24, 27)}-${c.slice(27, 30)}-${c.slice(30, 39)}`,
  };
}

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', parseTagValue: false, trimValues: true, cdataPropName: false });

/**
 * Separa el comprobante de su sobre de autorización. Acepta el XML tal como
 * lo entrega el SRI (<autorizacion> con el comprobante en CDATA) o el
 * comprobante solo.
 * @returns {{ xmlComprobante: string, numeroAutorizacion: string|null, fechaAutorizacion: Date|null, estado: string|null }}
 */
function extraerXmlComprobante(texto) {
  const xml = String(texto || '').replace(/^﻿/, '').trim();
  if (!xml.startsWith('<')) throw new Error('El archivo no es un XML');
  const enCdata = xml.match(/<(?:\w+:)?comprobante[^>]*>\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*<\/(?:\w+:)?comprobante>/i);
  const escapado = !enCdata && xml.match(/<(?:\w+:)?comprobante[^>]*>(&lt;[\s\S]*?)<\/(?:\w+:)?comprobante>/i);
  const dato = (tag) => (xml.match(new RegExp(`<(?:\\w+:)?${tag}>([^<]+)</(?:\\w+:)?${tag}>`, 'i')) || [])[1]?.trim() || null;
  if (enCdata || escapado) {
    const interno = enCdata
      ? enCdata[1].trim()
      : escapado[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&').trim();
    const fecha = dato('fechaAutorizacion');
    return {
      xmlComprobante: interno,
      numeroAutorizacion: dato('numeroAutorizacion'),
      fechaAutorizacion: fecha && !Number.isNaN(new Date(fecha).getTime()) ? new Date(fecha) : null,
      estado: dato('estado'),
    };
  }
  return { xmlComprobante: xml, numeroAutorizacion: null, fechaAutorizacion: null, estado: null };
}

const texto = (v) => (v === undefined || v === null ? null : String(v).trim() || null);
const lista = (v) => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);

/**
 * Datos de una factura autorizada para generar su RIDE: { factura, config }.
 * El emisor (config) sale del propio XML; sin logo.
 */
function facturaParaRide({ xmlComprobante, numeroAutorizacion, fechaAutorizacion }) {
  const factura = parsearFacturaXML(xmlComprobante);
  const doc = parser.parse(xmlComprobante).factura;
  const trib = doc.infoTributaria || {};
  const info = doc.infoFactura || {};
  const adicionales = {};
  const camposAdicionales = [];
  for (const campo of lista(doc.infoAdicional?.campoAdicional)) {
    const nombreOriginal = String(campo?.['@_nombre'] || '').trim();
    const valor = texto(campo?.['#text'] ?? (typeof campo === 'string' ? campo : null));
    if (!nombreOriginal || !valor) continue;
    adicionales[nombreOriginal.toLowerCase()] = valor;
    camposAdicionales.push({ nombre: nombreOriginal, valor });
  }
  const buscar = (...claves) => {
    const k = Object.keys(adicionales).find((n) => claves.some((c) => n.includes(c)));
    return k ? adicionales[k] : null;
  };
  return {
    factura: {
      ...factura,
      numeroAutorizacion: numeroAutorizacion || factura.claveAcceso,
      fechaAutorizacion: fechaAutorizacion || null,
      estadoSri: 'AUTORIZADO',
      direccionComprador: texto(info.direccionComprador) || buscar('direcci'),
      emailComprador: factura.emailComprador || buscar('mail', 'correo'),
      telefonoComprador: buscar('telef', 'celular'),
      observaciones: buscar('observ'),
    },
    config: {
      ruc: texto(trib.ruc),
      razonSocial: texto(trib.razonSocial),
      nombreComercial: texto(trib.nombreComercial),
      dirMatriz: texto(trib.dirMatriz),
      dirEstablecimiento: texto(info.dirEstablecimiento),
      ambiente: Number(texto(trib.ambiente)) === 2 ? 2 : 1,
      obligadoContabilidad: String(texto(info.obligadoContabilidad) || '').toUpperCase() === 'SI',
      contribuyenteEspecial: texto(info.contribuyenteEspecial),
      contribuyenteRimpe: Boolean(texto(trib.contribuyenteRimpe)),
      negocioPopular: /NEGOCIO POPULAR/i.test(String(texto(trib.contribuyenteRimpe) || '')),
      logoUrl: null,
    },
    // Para el RIDE: los campos adicionales tal como vienen en el XML.
    camposAdicionales,
  };
}

/** Datos básicos del comprobante para mostrar en pantalla (cualquier tipo). */
function resumenComprobante(xmlComprobante) {
  const raiz = parser.parse(xmlComprobante) || {};
  const nombre = Object.keys(raiz).find((k) => !k.startsWith('?'));
  const doc = raiz[nombre] || {};
  const trib = doc.infoTributaria || {};
  const info = doc.infoFactura || doc.infoNotaCredito || doc.infoNotaDebito || doc.infoCompRetencion
    || doc.infoLiquidacionCompra || doc.infoGuiaRemision || {};
  return {
    emisor: texto(trib.razonSocial),
    nombreComercial: texto(trib.nombreComercial),
    rucEmisor: texto(trib.ruc),
    numero: [trib.estab, trib.ptoEmi, trib.secuencial].map(texto).filter(Boolean).join('-'),
    fechaEmision: texto(info.fechaEmision),
    receptor: texto(info.razonSocialComprador || info.razonSocialSujetoRetenido || info.razonSocialProveedor || info.razonSocialTransportista),
    identificacionReceptor: texto(info.identificacionComprador || info.identificacionSujetoRetenido || info.identificacionProveedor || info.rucTransportista),
    total: texto(info.importeTotal || info.valorModificacion || info.valorTotal),
  };
}

module.exports = { TIPOS_COMPROBANTE, decodificarClaveAcceso, extraerXmlComprobante, facturaParaRide, resumenComprobante };
