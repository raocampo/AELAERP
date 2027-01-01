const { estadoAcceso, conAcceso, soloLecturaActual } = require('./accesoSuscripcion');
const { conPdfTemporal, enviarArchivoPdf } = require('./archivoTemporal');
// ============================================================
//  AELA — Cola SRI: Worker de reintentos automáticos
//  backend/utils/colaSRI.js
//
//  Cuando el internet falla durante el envío al SRI, los
//  comprobantes quedan en estado FIRMADO_PENDIENTE_ENVIO.
//  Este worker los reintenta cada 2 minutos automáticamente.
// ============================================================

const prisma = require('../config/prisma');
const sri    = require('./sri');
const fs     = require('fs');
const path   = require('path');
const { enviarCorreoFactura } = require('./correoFacturas');
const { getCertBuffer, tieneCertificado, getClaveCertificado } = require('./certUtils');
const { getTenantPrisma }  = require('../config/prismaTenant');
const { getPrismaMaster }  = require('../config/prismaMaster');

// ─── Helpers de error ──────────────────────────────────────

// Detecta error 90 "LIMITE DE INTENTOS NO AUTORIZADOS POR DIA"
function esLimiteError(mensajes) {
  if (!Array.isArray(mensajes)) return false;
  return mensajes.some(m =>
    String(m.identificador) === '90' ||
    String(m.mensaje || '').includes('LIMITE DE INTENTOS')
  );
}

// Mañana a las 00:05 AM (hora local del servidor)
function reintentarDesdeManana() {
  const t = new Date();
  t.setDate(t.getDate() + 1);
  t.setHours(0, 5, 0, 0);
  return t.toISOString();
}

// ¿El comprobante está en espera por límite diario del SRI?
function estaEnEspera(msj) {
  if (!msj?.reintentarDesde) return false;
  return new Date(msj.reintentarDesde) > new Date();
}

// Errores que indican problema de conectividad / infraestructura del SRI
// (NO un rechazo de contenido del comprobante). Todos hacen que el
// comprobante quede en FIRMADO_PENDIENTE_ENVIO y el worker lo reintente.
const ERRORES_CONECTIVIDAD = new Set([
  'ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'ECONNRESET',
  'EHOSTUNREACH', 'ENETUNREACH', 'ECONNABORTED', 'EPIPE',
  'EAI_AGAIN', 'EADDRNOTAVAIL',
  // El SRI devolvió una página HTML (mantenimiento) en vez de SOAP,
  // respondió con un redirect 3xx, o con un HTTP no-2xx (500/502/503/4xx)
  // desde su WS — ver sri.js/enviarPeticionSoap. Ninguno es rechazo de
  // contenido del comprobante.
  'SRI_RESPUESTA_NO_SOAP',
  'SRI_REDIRECT',
  'SRI_HTTP_NO_OK',
  // Errores de TLS al contactar el endpoint del SRI: se observó en
  // producción que su infra redirige a una IP cuyo certificado no la
  // cubre (ERR_TLS_CERT_ALTNAME_INVALID). Contactando al SRI, un error
  // de certificado = su endpoint está mal, se reintenta después.
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'CERT_HAS_EXPIRED',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'ERR_SSL_WRONG_VERSION_NUMBER',
]);

/**
 * Detecta si un error es de conectividad / infra del SRI (reintentar)
 * vs un rechazo real del contenido del comprobante (definitivo).
 */
function esErrorConectividad(err) {
  if (!err) return false;
  if (ERRORES_CONECTIVIDAD.has(err.code)) return true;
  const msg = (err.message || '').toLowerCase();
  return msg.includes('socket hang up') ||
         msg.includes('network') ||
         msg.includes('timeout') ||
         msg.includes('getaddrinfo') ||
         msg.includes('connect econnrefused') ||
         msg.includes('certificate') ||   // TLS del endpoint del SRI mal configurado
         msg.includes('altnames') ||
         msg.includes('redirec') ||        // "redirección"/"redirect" del SRI
         msg.includes('respondió http') || // HTTP no-2xx (500/502/503/...) del SRI
         msg.includes('servicio sri no disponible');
}

// ─── Cache de configuraciones SRI por empresa ──────────────
// `empresaId` NO es único entre tenants — cada BD de tenant numera sus
// empresas desde 1. Con el worker recorriendo varias BDs (ver
// `ejecutarCiclo`), cachear solo por empresaId mezclaría el certificado/RUC
// de un tenant con el de otro. Se anida por el cliente Prisma activo
// (identidad de objeto, estable entre ciclos porque `getTenantPrisma`
// reutiliza el mismo cliente pooled por tenant).
const _configCachePorDB = new Map(); // client → Map(empresaId → config)

async function getConfigSRI(empresaId) {
  const cliente = prisma.getActiveClient();
  let cacheDB = _configCachePorDB.get(cliente);
  if (!cacheDB) {
    cacheDB = new Map();
    _configCachePorDB.set(cliente, cacheDB);
  }
  if (cacheDB.has(empresaId)) return cacheDB.get(empresaId);

  const config = await prisma.configuracion_sri.findFirst({
    where: { empresaId, activo: true },
  });
  if (config) {
    cacheDB.set(empresaId, config);
    // Invalidar cache cada 5 min para recoger cambios de certificado
    setTimeout(() => cacheDB.delete(empresaId), 5 * 60 * 1000);
  }
  return config;
}

// El fallo del proveedor de correo no debe convertir una factura autorizada
// en un error fiscal ni provocar un nuevo envío al SRI.
// El resultado (enviado, error o sin destinatario) queda registrado en la
// factura (utils/correoFacturas.js) para verlo y reenviarlo desde el detalle.
async function notificarFacturaAutorizada(factura, config, autorizacion, pdfPath) {
  if (soloLecturaActual()) return;
  await enviarCorreoFactura({
    db: prisma, factura, config, pdfPath, numeroAutorizacion: autorizacion.numeroAutorizacion,
  });
}

// ─── Reintento: Factura ─────────────────────────────────────
async function reintentarFactura(factura) {
  return conPdfTemporal(async (pdfPath) => {
  // Espera por límite diario del SRI (error 90)
  if (estaEnEspera(factura.mensajesSri)) {
    const hasta = factura.mensajesSri.reintentarDesde;
    console.log(`[ColaSRI] Factura #${factura.id} en espera hasta ${hasta} (límite SRI error 90)`);
    return;
  }

  const config = await getConfigSRI(factura.empresaId);
  if (!config || config.tipoCertificado === 'token') return;
  if (!tieneCertificado(config)) return;

  try {
    // Puede que ya esté firmada (xmlFirmado) o solo generada (xmlGenerado)
    let xmlFirmado = factura.xmlFirmado;
    if (!xmlFirmado) {
      const p12Buffer = getCertBuffer(config);
      xmlFirmado = sri.firmarXML(factura.xmlGenerado, p12Buffer, getClaveCertificado(config));
      const firmada = await prisma.facturas.updateMany({
        where: { id: factura.id, empresaId: factura.empresaId, anulada: false,
          estadoSri: { not: 'AUTORIZADO' } },
        data:  { xmlFirmado, estadoSri: 'ENVIADO' },
      });
      if (!firmada.count) return;
    } else {
      // El XML ya fue firmado y probablemente enviado (RECIBIDA por el SRI).
      // Intentar autorizar directamente antes de re-enviar.
      let autorizacionDirecta = null;
      for (let intento = 0; intento < 3; intento++) {
        if (intento > 0) await new Promise(r => setTimeout(r, 4000));
        autorizacionDirecta = await sri.autorizarComprobanteSRI(factura.claveAcceso, config.ambiente);
        if (autorizacionDirecta.autorizado || (autorizacionDirecta.mensajes && autorizacionDirecta.mensajes.length > 0)) break;
      }

      if (autorizacionDirecta && autorizacionDirecta.autorizado) {
        const DIR_FACTURAS = path.join(__dirname, '..', 'uploads', 'facturas');

        await sri.generarRIDEFactura(
          { ...factura, xmlAutorizado: autorizacionDirecta.xmlAutorizado,
            numeroAutorizacion: autorizacionDirecta.numeroAutorizacion,
            fechaAutorizacion: autorizacionDirecta.fechaAutorizacion },
          config,
          pdfPath
        );
        const actualizada = await prisma.facturas.updateMany({
          where: { id: factura.id, empresaId: factura.empresaId, anulada: false,
            estadoSri: { not: 'AUTORIZADO' } },
          data: {
            estadoSri:          'AUTORIZADO',
            numeroAutorizacion: autorizacionDirecta.numeroAutorizacion,
            fechaAutorizacion:  autorizacionDirecta.fechaAutorizacion,
            xmlAutorizado:      autorizacionDirecta.xmlAutorizado,
            mensajesSri:        { autorizacion: autorizacionDirecta.estado },
            pdfUrl:             `/api/facturas/${factura.id}/pdf`,
          },
        });
        // Otro proceso pudo completar la autorización mientras consultábamos al SRI.
        if (!actualizada.count) return;
        try {
          const { crearAsientoFacturaAutorizada } = require('./contabilidad');
          await crearAsientoFacturaAutorizada({ facturaId: factura.id, usuarioId: factura.emisorId, fecha: factura.fechaEmision || new Date() });
        } catch (_) {}
        console.log(`[ColaSRI] Factura #${factura.id} autorizada OK (autorización directa)`);
        await notificarFacturaAutorizada(factura, config, autorizacionDirecta, pdfPath);
        return;
      }

      // No está autorizada aún — re-enviar al SRI (puede haber expirado o nunca llegó)
      const reenviada = await prisma.facturas.updateMany({
        where: { id: factura.id, empresaId: factura.empresaId, anulada: false,
          estadoSri: { not: 'AUTORIZADO' } },
        data:  { estadoSri: 'ENVIADO' },
      });
      if (!reenviada.count) return;
    }

    const recepcion = await sri.enviarComprobanteSRI(xmlFirmado, config.ambiente);
    if (recepcion.estado !== 'RECIBIDA') {
      const mensajes = recepcion.mensajes || recepcion.recepcion?.mensajes || [];
      if (esLimiteError(mensajes)) {
        const reintentar = reintentarDesdeManana();
        await prisma.facturas.updateMany({
          where: { id: factura.id, empresaId: factura.empresaId, anulada: false,
            estadoSri: { not: 'AUTORIZADO' } },
          data: {
            estadoSri:   'FIRMADO_PENDIENTE_ENVIO',
            xmlFirmado:  null, // re-firmar mañana con el cert correcto
            mensajesSri: { ...recepcion, reintentarDesde: reintentar, limiteError: true },
          },
        });
        console.log(`[ColaSRI] Factura #${factura.id} — error 90 SRI, reintentará ${reintentar}`);
        return;
      }
      await prisma.facturas.updateMany({
        where: { id: factura.id, empresaId: factura.empresaId, anulada: false,
          estadoSri: { not: 'AUTORIZADO' } },
        data:  { estadoSri: 'RECHAZADO', mensajesSri: recepcion },
      });
      return;
    }

    const autorizacion_result = await sri.autorizarComprobanteSRI(factura.claveAcceso, config.ambiente);
    if (autorizacion_result.autorizado) {
      const DIR_FACTURAS = path.join(__dirname, '..', 'uploads', 'facturas');

      await sri.generarRIDEFactura(
        { ...factura, xmlAutorizado: autorizacion_result.xmlAutorizado,
          numeroAutorizacion: autorizacion_result.numeroAutorizacion,
          fechaAutorizacion: autorizacion_result.fechaAutorizacion },
        config,
        pdfPath
      );

      const actualizada = await prisma.facturas.updateMany({
        where: { id: factura.id, empresaId: factura.empresaId, anulada: false,
          estadoSri: { not: 'AUTORIZADO' } },
        data: {
          estadoSri:          'AUTORIZADO',
          numeroAutorizacion: autorizacion_result.numeroAutorizacion,
          fechaAutorizacion:  autorizacion_result.fechaAutorizacion,
          xmlAutorizado:      autorizacion_result.xmlAutorizado,
          mensajesSri:        { autorizacion: autorizacion_result.estado },
          pdfUrl:             `/api/facturas/${factura.id}/pdf`,
        },
      });
      if (!actualizada.count) return;

      // Asiento contable
      try {
        const { crearAsientoFacturaAutorizada } = require('./contabilidad');
        await crearAsientoFacturaAutorizada({
          facturaId: factura.id,
          usuarioId: factura.emisorId,
          fecha: factura.fechaEmision || new Date(),
        });
      } catch (_) {}

      console.log(`[ColaSRI] Factura #${factura.id} autorizada OK (reintento)`);
      await notificarFacturaAutorizada(factura, config, autorizacion_result, pdfPath);
    } else {
      const esRechazoReal = autorizacion_result.mensajes && autorizacion_result.mensajes.length > 0;
      await prisma.facturas.updateMany({
        where: { id: factura.id, empresaId: factura.empresaId, anulada: false,
          estadoSri: { not: 'AUTORIZADO' } },
        data: {
          estadoSri: esRechazoReal ? 'RECHAZADO' : 'FIRMADO_PENDIENTE_ENVIO',
          mensajesSri: { recepcion, autorizacion: autorizacion_result.mensajes },
        },
      });
      if (esRechazoReal) console.log(`[ColaSRI] Factura #${factura.id} rechazada por SRI`);
    }
  } catch (err) {
    if (esErrorConectividad(err)) {
      // Volver a FIRMADO_PENDIENTE_ENVIO para reintentar después
      await prisma.facturas.updateMany({
        where: { id: factura.id, empresaId: factura.empresaId, anulada: false,
          estadoSri: { not: 'AUTORIZADO' } },
        data:  { estadoSri: 'FIRMADO_PENDIENTE_ENVIO' },
      }).catch(() => {});
    } else {
      await prisma.facturas.updateMany({
        where: { id: factura.id, empresaId: factura.empresaId, anulada: false,
          estadoSri: { not: 'AUTORIZADO' } },
        data:  { estadoSri: 'ERROR', mensajesSri: { error: err.message } },
      }).catch(() => {});
      console.error(`[ColaSRI] Error no recuperable en factura #${factura.id}:`, err.message);
    }
  }
  });
}

// ─── Reintento: Retención ───────────────────────────────────
async function reintentarRetencion(retencion) {
  return conPdfTemporal(async (pdfPath) => {
  if (estaEnEspera(retencion.mensajesSri)) {
    console.log(`[ColaSRI] Retención #${retencion.id} en espera hasta ${retencion.mensajesSri.reintentarDesde} (límite SRI error 90)`);
    return;
  }

  const config = await getConfigSRI(retencion.empresaId);
  if (!config || config.tipoCertificado === 'token') return;
  if (!tieneCertificado(config)) return;

  try {
    let xmlFirmado = retencion.xmlFirmado;
    if (!xmlFirmado) {
      const p12Buffer = getCertBuffer(config);
      xmlFirmado = sri.firmarXML(retencion.xmlGenerado, p12Buffer, getClaveCertificado(config));
    }

    await prisma.retenciones.update({
      where: { id: retencion.id },
      data:  { xmlFirmado, estadoSri: 'ENVIADO' },
    });

    const recepcion = await sri.enviarComprobanteSRI(xmlFirmado, config.ambiente);
    if (recepcion.estado !== 'RECIBIDA') {
      const mensajes = recepcion.mensajes || recepcion.recepcion?.mensajes || [];
      if (esLimiteError(mensajes)) {
        const reintentar = reintentarDesdeManana();
        await prisma.retenciones.update({
          where: { id: retencion.id },
          data: {
            estadoSri:   'FIRMADO_PENDIENTE_ENVIO',
            xmlFirmado:  null,
            mensajesSri: { ...recepcion, reintentarDesde: reintentar, limiteError: true },
          },
        });
        console.log(`[ColaSRI] Retención #${retencion.id} — error 90 SRI, reintentará ${reintentar}`);
        return;
      }
      await prisma.retenciones.update({
        where: { id: retencion.id },
        data:  { estadoSri: 'RECHAZADO', mensajesSri: recepcion },
      });
      return;
    }

    const autorizacion = await sri.autorizarComprobanteSRI(retencion.claveAcceso, config.ambiente);
    if (autorizacion.autorizado) {
      const DIR_RETENCIONES = path.join(__dirname, '..', 'uploads', 'retenciones');
      const pdfFilename = `retencion-${retencion.claveAcceso}.pdf`;

      await sri.generarRIDERetencion(
        { ...retencion, numeroAutorizacion: autorizacion.numeroAutorizacion, fechaAutorizacion: autorizacion.fechaAutorizacion },
        config,
        pdfPath
      );

      await prisma.retenciones.update({
        where: { id: retencion.id },
        data: {
          estadoSri:          'AUTORIZADO',
          numeroAutorizacion: autorizacion.numeroAutorizacion,
          fechaAutorizacion:  autorizacion.fechaAutorizacion,
          xmlAutorizado:      autorizacion.xmlAutorizado || xmlFirmado,
          pdfUrl:             `/api/retenciones/${retencion.id}/pdf`,
          mensajesSri:        autorizacion.mensajes,
        },
      });

      try {
        const { crearAsientoRetencionAutorizada } = require('./contabilidad');
        await crearAsientoRetencionAutorizada({
          retencionId: retencion.id,
          usuarioId: retencion.emisorId,
          fecha: retencion.fechaEmision || new Date(),
        });
      } catch (_) {}

      console.log(`[ColaSRI] Retención #${retencion.id} autorizada OK (reintento)`);
    } else {
      await prisma.retenciones.update({
        where: { id: retencion.id },
        data:  { estadoSri: 'RECHAZADO', mensajesSri: autorizacion },
      });
    }
  } catch (err) {
    if (esErrorConectividad(err)) {
      await prisma.retenciones.update({
        where: { id: retencion.id },
        data:  { estadoSri: 'FIRMADO_PENDIENTE_ENVIO' },
      }).catch(() => {});
    } else {
      await prisma.retenciones.update({
        where: { id: retencion.id },
        data:  { estadoSri: 'ERROR', mensajesSri: { error: err.message } },
      }).catch(() => {});
      console.error(`[ColaSRI] Error no recuperable en retención #${retencion.id}:`, err.message);
    }
  }
  });
}

// ─── Reintento: Liquidación de compra ───────────────────────
async function reintentarLiquidacion(liq) {
  if (estaEnEspera(liq.mensajesSri)) {
    console.log(`[ColaSRI] Liquidación #${liq.id} en espera hasta ${liq.mensajesSri.reintentarDesde} (límite SRI error 90)`);
    return;
  }

  const config = await getConfigSRI(liq.empresaId);
  if (!config || config.tipoCertificado === 'token') return;
  if (!tieneCertificado(config)) return;

  try {
    let xmlFirmado = liq.xmlFirmado;
    if (!xmlFirmado) {
      const p12Buffer = getCertBuffer(config);
      xmlFirmado = sri.firmarXML(liq.xmlGenerado, p12Buffer, getClaveCertificado(config));
    }

    await prisma.liquidaciones_compra.update({
      where: { id: liq.id },
      data:  { xmlFirmado, estadoSri: 'ENVIADO' },
    });

    const recepcion = await sri.enviarComprobanteSRI(xmlFirmado, config.ambiente);
    if (recepcion.estado !== 'RECIBIDA') {
      const mensajes = recepcion.mensajes || recepcion.recepcion?.mensajes || [];
      if (esLimiteError(mensajes)) {
        const reintentar = reintentarDesdeManana();
        await prisma.liquidaciones_compra.update({
          where: { id: liq.id },
          data: {
            estadoSri:   'FIRMADO_PENDIENTE_ENVIO',
            xmlFirmado:  null,
            mensajesSri: { ...recepcion, reintentarDesde: reintentar, limiteError: true },
          },
        });
        console.log(`[ColaSRI] Liquidación #${liq.id} — error 90 SRI, reintentará ${reintentar}`);
        return;
      }
      await prisma.liquidaciones_compra.update({
        where: { id: liq.id },
        data:  { estadoSri: 'RECHAZADO', mensajesSri: recepcion },
      });
      return;
    }

    const autorizacion = await sri.autorizarComprobanteSRI(liq.claveAcceso, config.ambiente);
    if (autorizacion.autorizado) {
      await prisma.liquidaciones_compra.update({
        where: { id: liq.id },
        data: {
          estadoSri:          'AUTORIZADO',
          numeroAutorizacion: autorizacion.numeroAutorizacion,
          fechaAutorizacion:  autorizacion.fechaAutorizacion,
          xmlAutorizado:      autorizacion.xmlAutorizado || xmlFirmado,
          mensajesSri:        autorizacion.mensajes,
        },
      });
      console.log(`[ColaSRI] Liquidación #${liq.id} autorizada OK (reintento)`);
    } else {
      await prisma.liquidaciones_compra.update({
        where: { id: liq.id },
        data:  { estadoSri: 'RECHAZADO', mensajesSri: autorizacion },
      });
    }
  } catch (err) {
    if (esErrorConectividad(err)) {
      await prisma.liquidaciones_compra.update({
        where: { id: liq.id },
        data:  { estadoSri: 'FIRMADO_PENDIENTE_ENVIO' },
      }).catch(() => {});
    } else {
      await prisma.liquidaciones_compra.update({
        where: { id: liq.id },
        data:  { estadoSri: 'ERROR', mensajesSri: { error: err.message } },
      }).catch(() => {});
    }
  }
}

// ─── Reintento: Nota de Débito ──────────────────────────────
async function reintentarNotaDebito(nd) {
  return conPdfTemporal(async (pdfPath) => {
  if (estaEnEspera(nd.mensajesSri)) {
    console.log(`[ColaSRI] Nota Débito #${nd.id} en espera hasta ${nd.mensajesSri.reintentarDesde} (límite SRI error 90)`);
    return;
  }

  const config = await getConfigSRI(nd.empresaId);
  if (!config || config.tipoCertificado === 'token') return;
  if (!tieneCertificado(config)) return;

  try {
    let xmlFirmado = nd.xmlFirmado;
    if (!xmlFirmado) {
      const p12Buffer = getCertBuffer(config);
      xmlFirmado = sri.firmarXML(nd.xmlGenerado, p12Buffer, getClaveCertificado(config));
    }

    await prisma.notas_debito.update({ where: { id: nd.id }, data: { xmlFirmado, estadoSri: 'ENVIADO' } });

    const recepcion = await sri.enviarComprobanteSRI(xmlFirmado, config.ambiente);
    if (recepcion.estado !== 'RECIBIDA') {
      const mensajes = recepcion.mensajes || recepcion.recepcion?.mensajes || [];
      if (esLimiteError(mensajes)) {
        const reintentar = reintentarDesdeManana();
        await prisma.notas_debito.update({
          where: { id: nd.id },
          data: {
            estadoSri:   'FIRMADO_PENDIENTE_ENVIO',
            xmlFirmado:  null,
            mensajesSri: { ...recepcion, reintentarDesde: reintentar, limiteError: true },
          },
        });
        console.log(`[ColaSRI] Nota Débito #${nd.id} — error 90 SRI, reintentará ${reintentar}`);
        return;
      }
      await prisma.notas_debito.update({ where: { id: nd.id }, data: { estadoSri: 'RECHAZADO', mensajesSri: recepcion } });
      return;
    }

    const autorizacion = await sri.autorizarComprobanteSRI(nd.claveAcceso, config.ambiente);
    if (autorizacion.autorizado) {
      const DIR_ND = path.join(__dirname, '..', 'uploads', 'notas_debito');
      const pdfFilename = `nd-${nd.claveAcceso}.pdf`;

      await sri.generarRIDENotaDebito({ ...nd, motivos: nd.motivos }, config, pdfPath);
      await prisma.notas_debito.update({
        where: { id: nd.id },
        data: {
          estadoSri: 'AUTORIZADO',
          numeroAutorizacion: autorizacion.numeroAutorizacion,
          fechaAutorizacion:  autorizacion.fechaAutorizacion,
          xmlAutorizado:      autorizacion.xmlAutorizado || xmlFirmado,
          pdfUrl:             `/api/notas-debito/${nd.id}/pdf`,
          mensajesSri:        { autorizacion: autorizacion.estado },
        },
      });
      console.log(`[ColaSRI] Nota de Débito #${nd.id} autorizada OK (reintento)`);
    } else {
      await prisma.notas_debito.update({ where: { id: nd.id }, data: { estadoSri: 'RECHAZADO', mensajesSri: autorizacion } });
    }
  } catch (err) {
    if (esErrorConectividad(err)) {
      await prisma.notas_debito.update({ where: { id: nd.id }, data: { estadoSri: 'FIRMADO_PENDIENTE_ENVIO' } }).catch(() => {});
    } else {
      await prisma.notas_debito.update({ where: { id: nd.id }, data: { estadoSri: 'ERROR', mensajesSri: { error: err.message } } }).catch(() => {});
    }
  }
  });
}

// ─── Reintento: Nota de Crédito ─────────────────────────────
async function reintentarNotaCredito(nc) {
  return conPdfTemporal(async (pdfPath) => {
  if (estaEnEspera(nc.mensajesSri)) {
    console.log(`[ColaSRI] Nota Crédito #${nc.id} en espera hasta ${nc.mensajesSri.reintentarDesde} (límite SRI error 90)`);
    return;
  }

  const config = await getConfigSRI(nc.empresaId);
  if (!config || config.tipoCertificado === 'token') return;
  if (!tieneCertificado(config)) return;

  try {
    let xmlFirmado = nc.xmlFirmado;
    if (!xmlFirmado) {
      const p12Buffer = getCertBuffer(config);
      xmlFirmado = sri.firmarXML(nc.xmlGenerado, p12Buffer, getClaveCertificado(config));
    }

    await prisma.notas_credito.update({
      where: { id: nc.id },
      data:  { xmlFirmado, estadoSri: 'ENVIADO' },
    });

    const recepcion = await sri.enviarComprobanteSRI(xmlFirmado, config.ambiente);
    if (recepcion.estado !== 'RECIBIDA') {
      const mensajes = recepcion.mensajes || recepcion.recepcion?.mensajes || [];
      if (esLimiteError(mensajes)) {
        const reintentar = reintentarDesdeManana();
        await prisma.notas_credito.update({
          where: { id: nc.id },
          data: {
            estadoSri:   'FIRMADO_PENDIENTE_ENVIO',
            xmlFirmado:  null,
            mensajesSri: { ...recepcion, reintentarDesde: reintentar, limiteError: true },
          },
        });
        console.log(`[ColaSRI] Nota Crédito #${nc.id} — error 90 SRI, reintentará ${reintentar}`);
        return;
      }
      await prisma.notas_credito.update({
        where: { id: nc.id },
        data:  { estadoSri: 'RECHAZADO', mensajesSri: recepcion },
      });
      return;
    }

    const autorizacion = await sri.autorizarComprobanteSRI(nc.claveAcceso, config.ambiente);
    if (autorizacion.autorizado) {
      const DIR_FACTURAS = path.join(__dirname, '..', 'uploads', 'facturas');

      await sri.generarRIDENotaCredito(
        { ...nc, xmlAutorizado: autorizacion.xmlAutorizado },
        config,
        pdfPath
      );
      await prisma.notas_credito.update({
        where: { id: nc.id },
        data: {
          estadoSri:          'AUTORIZADO',
          numeroAutorizacion: autorizacion.numeroAutorizacion,
          fechaAutorizacion:  autorizacion.fechaAutorizacion,
          xmlAutorizado:      autorizacion.xmlAutorizado || xmlFirmado,
          pdfUrl:             `/api/facturas/notas-credito/${nc.id}/pdf`,
          mensajesSri:        { autorizacion: autorizacion.estado },
        },
      });
      console.log(`[ColaSRI] Nota de Crédito #${nc.id} autorizada OK (reintento)`);
    } else {
      const esRechazoReal = autorizacion.mensajes && autorizacion.mensajes.length > 0;
      await prisma.notas_credito.update({
        where: { id: nc.id },
        data: {
          estadoSri:   esRechazoReal ? 'RECHAZADO' : 'FIRMADO_PENDIENTE_ENVIO',
          mensajesSri: autorizacion,
        },
      });
    }
  } catch (err) {
    if (esErrorConectividad(err)) {
      await prisma.notas_credito.update({
        where: { id: nc.id },
        data:  { estadoSri: 'FIRMADO_PENDIENTE_ENVIO' },
      }).catch(() => {});
    } else {
      await prisma.notas_credito.update({
        where: { id: nc.id },
        data:  { estadoSri: 'ERROR', mensajesSri: { error: err.message } },
      }).catch(() => {});
      console.error(`[ColaSRI] Error no recuperable en NC #${nc.id}:`, err.message);
    }
  }
  });
}

// ─── Ciclo principal del worker ─────────────────────────────
let _workerActivo = false;

// Procesa los pendientes de UNA sola base de datos (la que esté activa como
// contexto del proxy `prisma` en este momento — global o de un tenant, ver
// `ejecutarCiclo` más abajo).
async function procesarPendientesEnDB(tenant = null) {
  try {
    const [facturas, retenciones, liquidaciones, notasDebito, notasCredito] = await Promise.all([
      prisma.facturas.findMany({
        where:   { estadoSri: 'FIRMADO_PENDIENTE_ENVIO' },
        // El RIDE y el correo requieren comprador, número, importes y detalles.
        // La selección parcial anterior producía un PDF sin esos datos.
        orderBy: { createdAt: 'asc' },
        take:    20,
      }),
      prisma.retenciones.findMany({
        where:   { estadoSri: 'FIRMADO_PENDIENTE_ENVIO' },
        select:  {
          id: true, empresaId: true, createdAt: true, emisorId: true, claveAcceso: true,
          xmlGenerado: true, xmlFirmado: true, fechaEmision: true, mensajesSri: true,
        },
        orderBy: { createdAt: 'asc' },
        take:    20,
      }),
      prisma.liquidaciones_compra.findMany({
        where:   { estadoSri: 'FIRMADO_PENDIENTE_ENVIO' },
        select:  {
          id: true, empresaId: true, createdAt: true, claveAcceso: true,
          xmlGenerado: true, xmlFirmado: true, mensajesSri: true,
        },
        orderBy: { createdAt: 'asc' },
        take:    20,
      }),
      prisma.notas_debito.findMany({
        where:   { estadoSri: 'FIRMADO_PENDIENTE_ENVIO' },
        select:  {
          id: true, empresaId: true, createdAt: true, claveAcceso: true,
          xmlGenerado: true, xmlFirmado: true, motivos: true, mensajesSri: true,
        },
        orderBy: { createdAt: 'asc' },
        take:    20,
      }),
      prisma.notas_credito.findMany({
        where:   { estadoSri: 'FIRMADO_PENDIENTE_ENVIO' },
        select:  {
          id: true, empresaId: true, createdAt: true, claveAcceso: true,
          xmlGenerado: true, xmlFirmado: true, mensajesSri: true,
        },
        orderBy: { createdAt: 'asc' },
        take:    20,
      }),
    ]);

    const total = facturas.length + retenciones.length + liquidaciones.length + notasDebito.length + notasCredito.length;
    if (total > 0) {
      console.log(`[ColaSRI] Procesando ${total} comprobantes pendientes...`);
    }

    const procesar = async (documento, reintentar) => {
      if (documento.anulada) return;
      const empresa = tenant ? null : await prisma.empresas.findUnique({ where: { id: documento.empresaId } });
      const acceso = estadoAcceso(tenant, empresa);
      if (acceso.modo === 'suspendido') return;
      if (acceso.modo === 'lectura' && (!acceso.fechaVencimiento || !documento.createdAt || new Date(documento.createdAt) > new Date(acceso.fechaVencimiento))) return;
      await conAcceso(acceso, () => reintentar(documento));
    };
    // Solo documentos emitidos antes de vencer. No se crean comprobantes ni se envían correos.
    // Procesar secuencialmente para no sobrecargar el SRI
    for (const f of facturas)      await procesar(f, reintentarFactura);
    for (const r of retenciones)   await procesar(r, reintentarRetencion);
    for (const l of liquidaciones) await procesar(l, reintentarLiquidacion);
    for (const n of notasDebito)   await procesar(n, reintentarNotaDebito);
    for (const nc of notasCredito) await procesar(nc, reintentarNotaCredito);

  } catch (err) {
    console.error('[ColaSRI] Error en ciclo:', err.message);
  }
}

// Ciclo completo: la BD global/default (monoinstancia o fallback) MÁS, si
// este backend tiene SaaS activo (DATABASE_MASTER_URL configurada), la BD de
// cada tenant activo. Sin este recorrido, el worker solo veía la BD por
// defecto de la instancia de Railway — cualquier tenant SaaS resuelto por
// slug (ej. "sys") nunca recibía reintentos automáticos, sin importar
// cuánto tiempo pasara, y una factura con un error de red transitorio hacia
// el SRI se quedaba en FIRMADO_PENDIENTE_ENVIO indefinidamente hasta que
// alguien la reenviara a mano.
async function ejecutarCiclo() {
  if (_workerActivo) return;
  _workerActivo = true;

  try {
    // BD global/default — cubre monoinstancia y el fallback fuera de contexto SaaS.
    await procesarPendientesEnDB();

    // BD de cada tenant SaaS activo, si este backend tiene modo SaaS.
    const master = getPrismaMaster();
    if (master) {
      const tenants = await master.tenants.findMany({ where: { estado: { in: ['activo', 'vencido'] } } });
      for (const tenant of tenants) {
        try {
          const tenantClient = await getTenantPrisma(tenant);
          await prisma.runWithClient(tenantClient, () => procesarPendientesEnDB(tenant));
        } catch (err) {
          console.error(`[ColaSRI] Error procesando tenant "${tenant.slug}":`, err.message);
        }
      }
    }
  } catch (err) {
    console.error('[ColaSRI] Error en ciclo:', err.message);
  } finally {
    _workerActivo = false;
  }
}

// ─── Consulta de pendientes (para el badge del frontend) ────
async function contarPendientes(empresaId) {
  const where = { estadoSri: 'FIRMADO_PENDIENTE_ENVIO' };
  if (empresaId) {
    where.empresaId = empresaId;
  }

  const [facturas, retenciones, liquidaciones, notasDebito, notasCredito] = await Promise.all([
    prisma.facturas.count({ where }),
    prisma.retenciones.count({ where }),
    prisma.liquidaciones_compra.count({ where }),
    prisma.notas_debito.count({ where }),
    prisma.notas_credito.count({ where }),
  ]);

  return { facturas, retenciones, liquidaciones, notasDebito, notasCredito, total: facturas + retenciones + liquidaciones + notasDebito + notasCredito };
}

// ─── Iniciar worker ─────────────────────────────────────────
const INTERVALO_MS = 2 * 60 * 1000; // 2 minutos
let _intervalId = null;

function iniciarWorkerColaSRI() {
  if (_intervalId) return; // ya iniciado

  // Primera ejecución en 30 segundos (dar tiempo al servidor de arrancar)
  setTimeout(ejecutarCiclo, 30_000);

  _intervalId = setInterval(ejecutarCiclo, INTERVALO_MS);
  console.log('[ColaSRI] Worker iniciado — reintenta cada 2 minutos');
}

function detenerWorkerColaSRI() {
  if (_intervalId) {
    clearInterval(_intervalId);
    _intervalId = null;
    console.log('[ColaSRI] Worker detenido');
  }
}

module.exports = {
  iniciarWorkerColaSRI,
  detenerWorkerColaSRI,
  ejecutarCiclo,
  contarPendientes,
  esErrorConectividad,
};
