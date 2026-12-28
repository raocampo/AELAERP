const conContextoSubida = require('../utils/subidaConContexto');
// ====================================
// routes/herramientasPublicas.js — Herramientas SRI gratuitas (página web)
// /api/herramientas — SIN autenticación ni tenant.
// ====================================
// Herramientas para la landing de AELA (landing/herramientas.html):
//   GET  /ruc/:ruc                    datos públicos del catastro del SRI
//   GET  /comprobante/:clave          estado de autorización de un comprobante
//   GET  /comprobante/:clave/xml      XML autorizado (tal como lo entrega el SRI)
//   GET  /comprobante/:clave/pdf      RIDE en PDF (solo facturas)
//   POST /xml-a-pdf                   RIDE en PDF a partir de un XML de factura
//   GET  /retenciones                 porcentajes de retención vigentes
// Todo se consulta a servicios públicos del SRI o se calcula en memoria: no se
// guarda nada en la base de datos. Hay un límite de consultas por IP para no
// convertir AELA en un intermediario de scraping del SRI.
const express = require('express');
const multer = require('multer');
const fs = require('fs');
const os = require('os');
const path = require('path');
const sri = require('../utils/sri');
const { consultarContribuyenteSri, parsearContribuyenteSri } = require('../utils/sriContribuyente');
const h = require('../utils/herramientasSri');

const router = express.Router();
// La landing está en otro dominio: dejar que lea el nombre del archivo descargado.
router.use((req, res, next) => { res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition'); next(); });
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024 } });

// ─── Límite por IP ───────────────────────────────────────────────────
const VENTANA_MS = 10 * 60 * 1000;
function limite(max) {
  const contadores = new Map(); // ip -> { n, hasta }
  return (req, res, next) => {
    const ip = req.ip || req.socket?.remoteAddress || 'desconocida';
    const ahora = Date.now();
    const c = contadores.get(ip);
    if (!c || ahora > c.hasta) {
      contadores.set(ip, { n: 1, hasta: ahora + VENTANA_MS });
      if (contadores.size > 5000) for (const [k, v] of contadores) if (ahora > v.hasta) contadores.delete(k);
      return next();
    }
    c.n += 1;
    if (c.n > max) return res.status(429).json({ ok: false, error: 'Demasiadas consultas. Intente de nuevo en unos minutos.' });
    return next();
  };
}
const limiteSri = limite(20);
const limiteLocal = limite(60);

// ─── Caché de consultas de autorización (para XML y PDF sin reconsultar) ──
const CACHE_MS = 15 * 60 * 1000;
const cacheAutorizacion = new Map(); // clave -> { valor, hasta }
async function consultarAutorizacion(datos) {
  const enCache = cacheAutorizacion.get(datos.clave);
  if (enCache && Date.now() < enCache.hasta) return enCache.valor;
  const r = await sri.autorizarComprobanteSRI(datos.clave, datos.ambiente);
  const valor = {
    estado: r.estado,
    autorizado: r.autorizado,
    numeroAutorizacion: r.numeroAutorizacion,
    fechaAutorizacion: r.fechaAutorizacion,
    xmlAutorizado: r.xmlAutorizado,
    mensajes: (r.mensajes || []).map((m) => m.mensaje).filter(Boolean),
  };
  cacheAutorizacion.set(datos.clave, { valor, hasta: Date.now() + CACHE_MS });
  if (cacheAutorizacion.size > 500) cacheAutorizacion.delete(cacheAutorizacion.keys().next().value);
  return valor;
}

// Sobre de autorización como lo entrega el SRI (para descargar el XML).
function sobreAutorizacion(a, clave) {
  const fecha = a.fechaAutorizacion ? new Date(a.fechaAutorizacion).toISOString() : '';
  return `<?xml version="1.0" encoding="UTF-8"?>\n<autorizacion>\n  <estado>${a.estado}</estado>\n  <numeroAutorizacion>${a.numeroAutorizacion || clave}</numeroAutorizacion>\n  <fechaAutorizacion>${fecha}</fechaAutorizacion>\n  <comprobante><![CDATA[${a.xmlAutorizado}]]></comprobante>\n</autorizacion>\n`;
}

function errorSri(res, err, contexto) {
  console.error(`[herramientas] ${contexto}:`, err.message);
  return res.status(502).json({ ok: false, error: 'El servicio del SRI no respondió. Intente de nuevo en unos minutos.' });
}

async function enviarRide({ xmlComprobante, numeroAutorizacion, fechaAutorizacion }, res) {
  const datos = h.facturaParaRide({ xmlComprobante, numeroAutorizacion, fechaAutorizacion });
  const tmp = path.join(os.tmpdir(), `ride-herr-${Date.now()}-${Math.random().toString(36).slice(2)}.pdf`);
  try {
    await sri.generarRIDEFactura(datos.factura, datos.config, tmp, { camposAdicionales: datos.camposAdicionales });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="RIDE-${datos.factura.numeroFactura}.pdf"`);
    res.send(fs.readFileSync(tmp));
  } finally {
    fs.unlink(tmp, () => {});
  }
}

// ─── RUC ─────────────────────────────────────────────────────────────
router.get('/ruc/:ruc', limiteSri, async (req, res) => {
  const ruc = String(req.params.ruc || '').replace(/\D/g, '');
  if (!/^\d{13}$/.test(ruc) || !ruc.endsWith('001')) {
    return res.status(400).json({ ok: false, error: 'Ingrese un RUC de 13 dígitos que termine en 001' });
  }
  try {
    // El catastro del SRI a veces responde vacío por un momento: un reintento.
    let datos = await consultarContribuyenteSri(ruc);
    if (!datos) {
      await new Promise((r) => setTimeout(r, 1200));
      datos = await consultarContribuyenteSri(ruc);
    }
    if (!datos) {
      return res.status(404).json({ ok: false, error: 'El SRI no devolvió datos para ese RUC. Verifique el número; si está seguro de que existe, el servicio del SRI puede estar lento: intente de nuevo en unos segundos.' });
    }
    const c = parsearContribuyenteSri(datos, ruc) || {};
    // Solo datos de identificación tributaria: sin correo ni teléfono.
    res.json({
      ok: true,
      data: {
        ruc,
        razonSocial: c.razonSocial || null,
        nombreComercial: c.nombreComercial || null,
        estado: c.estado || null,
        tipoContribuyente: datos.tipoContribuyente || null,
        regimen: datos.regimen || null,
        categoria: datos.categoria || null,
        obligadoContabilidad: Boolean(c.obligadoContabilidad),
        agenteRetencion: Boolean(c.agenteRetencion && String(c.agenteRetencion).toUpperCase() !== 'NO'),
        contribuyenteEspecial: Boolean(c.contribuyenteEspecial && String(c.contribuyenteEspecial).toUpperCase() !== 'NO'),
        actividadEconomica: datos.actividadEconomicaPrincipal || null,
        fechaInicioActividades: datos.informacionFechasContribuyente?.fechaInicioActividades || null,
        direccionMatriz: c.direccion || null,
      },
    });
  } catch (err) {
    errorSri(res, err, 'ruc');
  }
});

// ─── Comprobante por clave de acceso ─────────────────────────────────
function leerClave(req, res) {
  const datos = h.decodificarClaveAcceso(req.params.clave);
  if (!datos.valida) {
    res.status(400).json({ ok: false, error: datos.error });
    return null;
  }
  return datos;
}

router.get('/comprobante/:clave', limiteSri, async (req, res) => {
  const datos = leerClave(req, res);
  if (!datos) return;
  try {
    const a = await consultarAutorizacion(datos);
    const resumen = a.xmlAutorizado ? h.resumenComprobante(a.xmlAutorizado) : null;
    res.json({
      ok: true,
      data: {
        clave: datos,
        estado: a.estado,
        autorizado: a.autorizado,
        numeroAutorizacion: a.numeroAutorizacion,
        fechaAutorizacion: a.fechaAutorizacion,
        mensajes: a.autorizado ? [] : a.mensajes,
        comprobante: resumen,
        descargas: { xml: Boolean(a.xmlAutorizado), pdf: Boolean(a.xmlAutorizado) && datos.tipoComprobante === '01' },
      },
    });
  } catch (err) {
    errorSri(res, err, 'comprobante');
  }
});

router.get('/comprobante/:clave/xml', limiteSri, async (req, res) => {
  const datos = leerClave(req, res);
  if (!datos) return;
  try {
    const a = await consultarAutorizacion(datos);
    if (!a.xmlAutorizado) return res.status(404).json({ ok: false, error: 'El SRI no devolvió un comprobante autorizado para esa clave' });
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${datos.clave}.xml"`);
    res.send(sobreAutorizacion(a, datos.clave));
  } catch (err) {
    errorSri(res, err, 'comprobante xml');
  }
});

router.get('/comprobante/:clave/pdf', limiteSri, async (req, res) => {
  const datos = leerClave(req, res);
  if (!datos) return;
  if (datos.tipoComprobante !== '01') return res.status(400).json({ ok: false, error: 'Por ahora el PDF se genera solo para facturas' });
  try {
    const a = await consultarAutorizacion(datos);
    if (!a.xmlAutorizado) return res.status(404).json({ ok: false, error: 'El SRI no devolvió un comprobante autorizado para esa clave' });
    await enviarRide({ xmlComprobante: a.xmlAutorizado, numeroAutorizacion: a.numeroAutorizacion, fechaAutorizacion: a.fechaAutorizacion }, res);
  } catch (err) {
    if (err.message?.includes('<factura>')) return res.status(400).json({ ok: false, error: 'El comprobante no es una factura' });
    errorSri(res, err, 'comprobante pdf');
  }
});

// ─── XML a PDF ───────────────────────────────────────────────────────
router.post('/xml-a-pdf', limiteLocal, (req, res, next) => {
  conContextoSubida(upload.single('archivo'))(req, res, (err) => {
    if (err) return res.status(400).json({ ok: false, error: err.code === 'LIMIT_FILE_SIZE' ? 'El archivo supera 2 MB' : err.message });
    return next();
  });
}, async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ ok: false, error: 'Seleccione el archivo XML de la factura' });
    const ext = h.extraerXmlComprobante(req.file.buffer.toString('utf8'));
    await enviarRide(ext, res);
  } catch (err) {
    const msg = /factura|clave|fecha|XML/i.test(err.message || '')
      ? `No se pudo leer la factura: ${err.message}`
      : 'No se pudo leer el archivo. Verifique que sea el XML de una factura electrónica.';
    if (!res.headersSent) res.status(400).json({ ok: false, error: msg });
  }
});

// ─── Retenciones vigentes ────────────────────────────────────────────
function catalogoVigente(catalogo) {
  return Object.entries(catalogo).map(([codigo, v]) => ({
    codigo,
    descripcion: v.descripcion,
    porcentaje: v.porcentajeDespues ?? v.porcentaje ?? null,
    nota: v.porcentaje === null ? (v.notaPorcentaje || 'Porcentaje variable según el caso') : null,
  }));
}

router.get('/retenciones', limiteLocal, (req, res) => {
  res.json({
    ok: true,
    data: {
      vigenteDesde: '2026-03-01',
      renta: catalogoVigente(sri.CODIGOS_RETENCION_RENTA),
      // Porcentajes de retención de IVA (casilleros 721-731 del F104). Guía
      // general: el caso concreto depende de quién compra y quién vende.
      iva: [
        { porcentaje: 10, descripcion: 'Bienes, entre contribuyentes especiales' },
        { porcentaje: 20, descripcion: 'Servicios, entre contribuyentes especiales' },
        { porcentaje: 30, descripcion: 'Compra de bienes' },
        { porcentaje: 50, descripcion: 'Casos especiales previstos en la norma' },
        { porcentaje: 70, descripcion: 'Prestación de servicios' },
        { porcentaje: 100, descripcion: 'Servicios profesionales y arrendamiento a personas naturales, liquidaciones de compra' },
      ],
    },
  });
});

module.exports = router;
