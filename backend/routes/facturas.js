// ====================================
// RUTAS: FACTURACIÓN ELECTRÓNICA SRI — AELA
// backend/routes/facturas.js
// ====================================

const express = require('express');
const router  = express.Router();
const multer  = require('multer');
const path    = require('path');
const fs      = require('fs');
const prisma  = require('../config/prisma');
const sri     = require('../utils/sri');
const { registrarAuditoria } = require('../utils/auditoria');
const { fechaHoyEC, fechaECOffset, diaCalendarioEC, mesAnioActualEC } = require('../utils/fechas');
const {
  crearAsientoFacturaAutorizada,
  crearAsientoCostoVentaFactura,
  crearAsientoNotaCreditoEmitida,
  crearAsientoReversoFacturaAnulada,
} = require('../utils/contabilidad');
const { proteger, autorizarPermiso } = require('../middleware/auth');
const { requiereModulo } = require('../middleware/modulos');
const { construirConfiguracionSriBase } = require('../utils/sriContribuyente');
const { asegurarConfiguracionSistemaEmpresa } = require('../utils/configuracionSistema');
const { aplicarCambioRegimen, sincronizarRegimenConfig } = require('../utils/regimenSri');
const { resumenVentas } = require('../utils/resumenVentas');
const { completarCodigoAuxiliarSri } = require('../utils/catalogosSri');
const { siguienteSecuencial, siguienteSecuencialFacturaAtomico } = require('../utils/secuenciales');
const { configEmision, resolverPuntoEmision } = require('../utils/establecimientoEmision');
const { registrarMovimientoCaja } = require('../utils/caja');
const { esEfectivo } = require('../utils/formasPago');
const { validarPagosConBanco, registrarMovimientosBancariosDeVenta } = require('../utils/pagosVenta');
const { camposCredito } = require('../utils/credito');
const { aplicarMovimientosVentaDesdeDetalles } = require('../utils/inventario');
const { esErrorConectividad } = require('../utils/colaSRI');
const { getCertBuffer, tieneCertificado, getCertInfo } = require('../utils/certUtils');
const { enviarDocumentoFiscal } = require('../utils/email');
const { enviarCorreoFactura } = require('../utils/correoFacturas');
const { condicionComprasDeducibles } = require('../utils/comprasFiscal');
const { requiereNCAutomaticaPorVentana, fechaLimiteAnulacionSri, MODOS_ANULACION } = require('../utils/anulacionFactura');
const { validarIvaFactura } = require('../utils/ivaFactura');
const { validarContextoIvaTuristico } = require('../utils/ivaTuristico');
const { normalizarTelefonoContacto } = require('../utils/telefonoContacto');
const { prepararSeriesVenta, aplicarVentaSeries, revertirVentaSeries, prepararDevolucionNC, aplicarDevolucionNC } = require('../utils/equiposVenta');
const { prepararCompensacionTradeIn, aplicarCompensacionTradeIn, revertirCompensacionTradeIn } = require('../utils/equiposTradeIn');

// Aplicar autenticación JWT a todas las rutas
router.use(proteger);

// Detecta si un mensajesSri contiene el error 90 "LIMITE DE INTENTOS"
function tieneError90SRI(msj) {
  if (!msj) return false;
  const arr = msj.mensajes || msj.recepcion?.mensajes || [];
  if (!Array.isArray(arr)) return false;
  return arr.some(m => String(m.identificador) === '90' || String(m.mensaje || '').includes('LIMITE DE INTENTOS'));
}

const permitirConfigurarSri = autorizarPermiso('sri.configurar');
const permitirVerFacturacion = autorizarPermiso('facturacion.ver');
const permitirEmitirFacturacion = autorizarPermiso('facturacion.emitir');
const permitirAnularFacturacion = autorizarPermiso('facturacion.anular');
const permitirReportesTributarios = autorizarPermiso('tributario.reportes');

// ─── Carpetas necesarias ────────────────────────────────────────────────────
const DIR_FACTURAS      = path.join(__dirname, '..', 'uploads', 'facturas');
const DIR_CERTIFICADOS  = path.join(__dirname, '..', 'uploads', 'certificados');
const DIR_LOGOS         = path.join(__dirname, '..', 'uploads', 'logos');
[DIR_FACTURAS, DIR_CERTIFICADOS, DIR_LOGOS].forEach(d => { if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true }); });

// ─── Multer para .p12 ───────────────────────────────────────────────────────
const storageCert = multer.diskStorage({
  destination: (req, file, cb) => cb(null, DIR_CERTIFICADOS),
  filename:    (req, file, cb) => cb(null, `certificado-${Date.now()}.p12`),
});
const uploadCert = multer({
  storage: storageCert,
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (['.p12', '.pfx'].includes(ext)) cb(null, true);
    else cb(new Error('Solo se aceptan archivos .p12 o .pfx'));
  },
  limits: { fileSize: 5 * 1024 * 1024 }, // 5 MB
});

// ─── Multer para logo (memoria → base64 en BD, sin escribir a disco) ─────────
const uploadLogo = multer({
  storage: multer.memoryStorage(),
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (['.png', '.jpg', '.jpeg', '.gif', '.webp'].includes(ext)) cb(null, true);
    else cb(new Error('Solo se aceptan imágenes (png, jpg, jpeg, gif, webp)'));
  },
  limits: { fileSize: 2 * 1024 * 1024 }, // 2 MB
});

// ─── Helper: obtener configuración SRI activa ────────────────────────────────
// db opcional: pasa req.prisma en rutas con multer para evitar pérdida de AsyncLocalStorage
async function getConfigSRI(empresaId, db = prisma) {
  return db.configuracion_sri.findFirst({
    where: { empresaId, activo: true },
  });
}

async function getConfigSRIEditable(empresaId, db = prisma) {
  const existente = await getConfigSRI(empresaId, db);
  if (existente) return existente;

  const empresa = await db.empresas.findUnique({
    where: { id: empresaId },
  });
  if (!empresa) return null;

  return construirConfiguracionSriBase(empresa);
}

// ─── Helper: enriquecer/crear cliente con datos manuales de la factura ───────
// Llamado en background después de crear la factura. Garantiza que los datos
// que el usuario completó manualmente (email, teléfono, dirección) queden en
// la tabla clientes para futuras búsquedas, y que la factura quede vinculada
// aunque el clienteId no viniera del formulario (caso requiereDatosManuales).
async function enriquecerClienteDesdeFactura(empresaId, facturaId, datos) {
  const { clienteId, tipoIdentificacion, identificacion, razonSocial, email, telefono, direccion } = datos;

  // No aplica a Consumidor Final ni pasaportes sin RUC/cédula
  if (!identificacion || identificacion === '9999999999999' || tipoIdentificacion === '07') return;

  try {
    if (clienteId) {
      // Cliente ya existía: rellenar solo los campos que estén vacíos
      const existente = await prisma.clientes.findUnique({ where: { id: clienteId } });
      if (!existente) return;

      const update = {};
      if (!existente.email    && email)    update.email    = email;
      if (!existente.telefono && telefono) update.telefono = telefono;
      if (!existente.direccion&& direccion)update.direccion= direccion;

      if (Object.keys(update).length > 0) {
        await prisma.clientes.update({ where: { id: clienteId }, data: update });
      }
    } else {
      // Sin clienteId: buscar por identificación o crear nuevo
      const existente = await prisma.clientes.findFirst({
        where: { empresaId, identificacion },
      });

      let guardado;
      if (existente) {
        const update = {};
        if (!existente.email    && email)    update.email    = email;
        if (!existente.telefono && telefono) update.telefono = telefono;
        if (!existente.direccion&& direccion)update.direccion= direccion;
        if (Object.keys(update).length > 0) {
          await prisma.clientes.update({ where: { id: existente.id }, data: update });
        }
        guardado = existente;
      } else {
        guardado = await prisma.clientes.create({
          data: {
            empresaId,
            tipoIdentificacion,
            identificacion,
            razonSocial,
            email:    email    || null,
            telefono: telefono || null,
            direccion:direccion|| null,
          },
        });
      }

      // Vincular la factura al cliente recién creado/encontrado
      await prisma.facturas.update({
        where: { id: facturaId },
        data: { clienteId: guardado.id },
      });
    }
  } catch (err) {
    console.error('[Cliente] Error al enriquecer desde factura:', err?.message);
  }
}

// ─── Helper: ejecutar flujo SRI completo ────────────────────────────────────
async function procesarFacturaEnSRI(facturaId, xmlGenerado, config, tenantSlug = null) {
  try {
    // Si usa token físico, el usuario firma manualmente — no procesar aquí
    if (config.tipoCertificado === 'token') {
      return; // Queda en PENDIENTE_FIRMA hasta que el usuario suba el XML firmado
    }
    // Leer certificado P12 (archivo en disco o base64 en BD)
    if (!tieneCertificado(config)) {
      console.error(`[SRI] Factura #${facturaId}: certificado P12 no disponible (archivo no existe y sin base64 en BD). Re-suba el certificado en Configuración SRI.`);
      return; // Queda en PENDIENTE_FIRMA
    }

    const p12Buffer = getCertBuffer(config);
    const claveP12  = config.claveCertificado || '';

    // Firmar
    const xmlFirmado = sri.firmarXML(xmlGenerado, p12Buffer, claveP12);
    const firmada = await prisma.facturas.updateMany({
      where: { id: facturaId, empresaId: config.empresaId, anulada: false,
        estadoSri: { not: 'AUTORIZADO' } },
      data:  { xmlFirmado, estadoSri: 'ENVIADO' },
    });
    if (!firmada.count) return;

    // Enviar al SRI
    const recepcion = await sri.enviarComprobanteSRI(xmlFirmado, config.ambiente);
    if (recepcion.estado !== 'RECIBIDA') {
      await prisma.facturas.updateMany({
        where: { id: facturaId, empresaId: config.empresaId, anulada: false,
          estadoSri: { not: 'AUTORIZADO' } },
        data:  { estadoSri: 'RECHAZADO', mensajesSri: recepcion },
      });
      return;
    }

    // Autorizar — el SRI necesita unos segundos para procesar tras la recepción.
    // Reintentar hasta 5 veces con pausa de 4 s entre intentos.
    const factura = await prisma.facturas.findUnique({ where: { id: facturaId } });
    let autorizacion = null;
    for (let intento = 0; intento < 5; intento++) {
      if (intento > 0) await new Promise(r => setTimeout(r, 4000));
      autorizacion = await sri.autorizarComprobanteSRI(factura.claveAcceso, config.ambiente);
      // Si hay resultado concluyente (autorizado o mensajes de error reales), salir del loop
      if (autorizacion.autorizado || (autorizacion.mensajes && autorizacion.mensajes.length > 0)) break;
    }

    if (autorizacion.autorizado) {
      // Generar RIDE PDF
      const pdfPath = path.join(DIR_FACTURAS, `factura-${facturaId}.pdf`);
      const enlacePublico = sri.construirEnlacePublicoFactura({ tenantSlug, numeroFactura: factura.numeroFactura });
      await sri.generarRIDEFactura(
        { ...factura, xmlAutorizado: autorizacion.xmlAutorizado,
          numeroAutorizacion: autorizacion.numeroAutorizacion,
          fechaAutorizacion: autorizacion.fechaAutorizacion },
        config,
        pdfPath,
        { enlacePublico }
      );
      const pdfUrl = `/uploads/facturas/factura-${facturaId}.pdf`;

      const actualizada = await prisma.facturas.updateMany({
        where: { id: facturaId, empresaId: factura.empresaId, anulada: false,
          estadoSri: { not: 'AUTORIZADO' } },
        data: {
          estadoSri:         'AUTORIZADO',
          numeroAutorizacion: autorizacion.numeroAutorizacion,
          fechaAutorizacion:  autorizacion.fechaAutorizacion,
          xmlAutorizado:      autorizacion.xmlAutorizado,
          mensajesSri:        { autorizacion: autorizacion.estado },
          pdfUrl,
        },
      });
      // La cola y el reenvío manual pueden coincidir: solo quien completa la
      // transición debe emitir la notificación de esta autorización.
      if (!actualizada.count) return;

      try {
        await crearAsientoFacturaAutorizada({
          facturaId,
          usuarioId: factura.emisorId,
          fecha: factura.fechaEmision || new Date(),
        });
      } catch (contErr) {
        console.error('Error creando asiento automático de factura:', contErr.message);
      }

      try {
        await crearAsientoCostoVentaFactura({
          facturaId,
          usuarioId: factura.emisorId,
          fecha: factura.fechaEmision || new Date(),
        });
      } catch (contErr) {
        console.error('Error creando asiento de costo de ventas:', contErr.message);
      }

      // Envío del RIDE al comprador; el resultado queda registrado en la factura.
      enviarCorreoFactura({
        db: prisma, factura, config, pdfPath, numeroAutorizacion: autorizacion.numeroAutorizacion,
      });
    } else {
      // Si hay mensajes de rechazo reales del SRI → RECHAZADO definitivo
      // Si la respuesta está vacía (SRI aún procesando) → FIRMADO_PENDIENTE_ENVIO para reintento
      const esRechazoReal = autorizacion.mensajes && autorizacion.mensajes.length > 0;
      await prisma.facturas.updateMany({
        where: { id: facturaId, empresaId: config.empresaId, anulada: false,
          estadoSri: { not: 'AUTORIZADO' } },
        data: {
          estadoSri:   esRechazoReal ? 'RECHAZADO' : 'FIRMADO_PENDIENTE_ENVIO',
          mensajesSri: { recepcion, autorizacion: autorizacion.mensajes },
        },
      });
    }
  } catch (err) {
    console.error('Error en flujo SRI:', err.message);
    const nuevoEstado = esErrorConectividad(err) ? 'FIRMADO_PENDIENTE_ENVIO' : 'RECHAZADO';
    if (nuevoEstado === 'FIRMADO_PENDIENTE_ENVIO') {
      console.log(`[SRI] Factura #${facturaId} queda en cola — sin internet (${err.code || err.message})`);
    }
    await prisma.facturas.updateMany({
      where: { id: facturaId, empresaId: config.empresaId, anulada: false,
        estadoSri: { not: 'AUTORIZADO' } },
      data:  { estadoSri: nuevoEstado, mensajesSri: { error: err.message, code: err.code } },
    }).catch(() => {});
  }
}

// ────────────────────────────────────────────────────────────────────────────
// FLUJO SRI: NOTA DE CRÉDITO
// Espejo de procesarFacturaEnSRI pero para el modelo notas_credito.
// ────────────────────────────────────────────────────────────────────────────
async function procesarNCEnSRI(ncId, xmlGenerado, config) {
  try {
    if (config.tipoCertificado === 'token') return; // firma manual
    if (!tieneCertificado(config)) {
      console.error(`[SRI] NC #${ncId}: certificado P12 no disponible. Re-suba el certificado en Configuración SRI.`);
      return;
    }

    const p12Buffer = getCertBuffer(config);
    const claveP12  = config.claveCertificado || '';

    // Firmar
    const xmlFirmado = sri.firmarXML(xmlGenerado, p12Buffer, claveP12);
    await prisma.notas_credito.update({
      where: { id: ncId },
      data:  { xmlFirmado, estadoSri: 'ENVIADO' },
    });

    // Enviar al SRI
    const recepcion = await sri.enviarComprobanteSRI(xmlFirmado, config.ambiente);
    if (recepcion.estado !== 'RECIBIDA') {
      await prisma.notas_credito.update({
        where: { id: ncId },
        data:  { estadoSri: 'RECHAZADO', mensajesSri: recepcion },
      });
      return;
    }

    // Autorizar — hasta 5 reintentos con pausa de 4 s
    const nc = await prisma.notas_credito.findUnique({ where: { id: ncId } });
    let autorizacion = null;
    for (let intento = 0; intento < 5; intento++) {
      if (intento > 0) await new Promise(r => setTimeout(r, 4000));
      autorizacion = await sri.autorizarComprobanteSRI(nc.claveAcceso, config.ambiente);
      if (autorizacion.autorizado || (autorizacion.mensajes && autorizacion.mensajes.length > 0)) break;
    }

    if (autorizacion.autorizado) {
      const pdfPath = path.join(DIR_FACTURAS, `nc-${ncId}.pdf`);
      await sri.generarRIDENotaCredito(
        { ...nc, xmlAutorizado: autorizacion.xmlAutorizado },
        config,
        pdfPath
      );
      await prisma.notas_credito.update({
        where: { id: ncId },
        data: {
          estadoSri:          'AUTORIZADO',
          numeroAutorizacion: autorizacion.numeroAutorizacion,
          fechaAutorizacion:  autorizacion.fechaAutorizacion,
          xmlAutorizado:      autorizacion.xmlAutorizado,
          mensajesSri:        { autorizacion: autorizacion.estado },
          pdfUrl:             `/uploads/facturas/nc-${ncId}.pdf`,
        },
      });

      // Obtener email del comprador desde la factura relacionada
      let emailNC = null;
      if (nc.facturaId) {
        const factRel = await prisma.facturas.findUnique({
          where:  { id: nc.facturaId },
          select: { emailComprador: true },
        });
        emailNC = factRel?.emailComprador || null;
      }
      if (emailNC) {
        enviarDocumentoFiscal({
          tipo:                  'NOTA_CREDITO',
          numero:                nc.numeroNC,
          email:                 emailNC,
          pdfPath,
          razonSocialEmisor:     config.razonSocial,
          nombreComercialEmisor: config.nombreComercial,
          logoUrl:               config.logoUrl,
          razonSocialComprador:  nc.razonSocialComprador,
          fecha:                 nc.fechaEmision,
          total:                 nc.importeTotal,
          claveAcceso:          nc.claveAcceso,
          numeroAutorizacion:   autorizacion.numeroAutorizacion,
        }).catch(err => console.error('[email] NC:', err.message));
      }
    } else {
      const esRechazoReal = autorizacion.mensajes && autorizacion.mensajes.length > 0;
      await prisma.notas_credito.update({
        where: { id: ncId },
        data: {
          estadoSri:   esRechazoReal ? 'RECHAZADO' : 'FIRMADO_PENDIENTE_ENVIO',
          mensajesSri: { recepcion, autorizacion: autorizacion.mensajes },
        },
      });
    }
  } catch (err) {
    console.error('Error en flujo SRI (NC):', err.message);
    const nuevoEstado = esErrorConectividad(err) ? 'FIRMADO_PENDIENTE_ENVIO' : 'RECHAZADO';
    await prisma.notas_credito.update({
      where: { id: ncId },
      data:  { estadoSri: nuevoEstado, mensajesSri: { error: err.message, code: err.code } },
    }).catch(() => {});
  }
}

// ────────────────────────────────────────────────────────────────────────────
// ADMIN — Transferencia de certificado entre tenants
// Solo admin. Copia el cert del tenant actual a otro tenant y lo borra del actual.
// ────────────────────────────────────────────────────────────────────────────

// GET /api/facturas/configuracion/mover-cert?to=<slug>&dry=1
// Usa pg directo (no Prisma master) para funcionar en modo MONOEMPRESA también.
router.get('/configuracion/mover-cert', autorizarPermiso('sri.configurar'), async (req, res) => {
  const toTenantSlug = req.query.to;
  const dryRun = req.query.dry === '1' || req.query.dry === 'true';
  if (!toTenantSlug) return res.status(400).json({ ok: false, error: 'Falta toTenantSlug' });

  const { Client } = require('pg');

  try {
    // 1. Leer cert de la empresa actual (vía Prisma del tenant actual)
    const configActual = await getConfigSRI(req.empresa.id);
    if (!configActual?.certificadoP12Data) {
      return res.status(400).json({ ok: false, error: 'La empresa actual no tiene certificado almacenado' });
    }
    const certInfoActual = getCertInfo(configActual);

    // 2. Buscar el tenant destino en aela_master vía pg directo
    const mainUrl = process.env.DATABASE_URL;
    const masterDb = new Client({ connectionString: mainUrl });
    await masterDb.connect();
    const { rows: tenantRows } = await masterDb.query(
      `SELECT "dbName","dbHost","dbPort","dbUser","dbPass"
       FROM aela_master.tenants WHERE slug=$1 AND estado='activo' LIMIT 1`,
      [toTenantSlug]
    );
    await masterDb.end();

    if (!tenantRows.length) {
      return res.status(404).json({ ok: false, error: `Tenant '${toTenantSlug}' no encontrado en aela_master` });
    }

    // 3. Construir URL de la BD destino
    const u  = new URL(mainUrl);
    const t  = tenantRows[0];
    const pass = t.dbPass ? t.dbPass : decodeURIComponent(u.password);
    const host = t.dbHost || u.hostname;
    const port = t.dbPort || u.port || 5432;
    const user = t.dbUser || u.username;
    const toUrl = `postgresql://${user}:${encodeURIComponent(pass)}@${host}:${port}/${t.dbName}`;

    // 4. Leer configuracion_sri del destino
    const toDb = new Client({ connectionString: toUrl });
    await toDb.connect();
    const { rows: cfgRows } = await toDb.query(
      `SELECT id, "ruc", "razonSocial", "certificadoP12Data"
       FROM configuracion_sri ORDER BY id LIMIT 1`
    );
    if (!cfgRows.length) {
      await toDb.end();
      return res.status(400).json({ ok: false, error: `El tenant '${toTenantSlug}' no tiene configuracion_sri — configura primero el RUC.` });
    }
    const cfgDestino = cfgRows[0];
    const certInfoDestino = cfgDestino.certificadoP12Data
      ? getCertInfo({ certificadoP12Data: cfgDestino.certificadoP12Data, claveCertificado: '' })
      : { estado: 'SIN_CERTIFICADO' };

    if (dryRun) {
      await toDb.end();
      return res.json({
        ok: true, dryRun: true,
        origen:  { empresa: req.empresa.razonSocial, certCN: certInfoActual.cn, certHasta: certInfoActual.validoHasta },
        destino: { tenant: toTenantSlug, empresa: cfgDestino.razonSocial, certActual: certInfoDestino.cn || null },
        accion:  'Copiar cert al destino y borrar del origen',
      });
    }

    // 5. Escribir cert en destino
    await toDb.query(
      `UPDATE configuracion_sri
       SET "certificadoP12Data"=$1,"claveCertificado"=$2,"certificadoP12"=NULL,"updatedAt"=NOW()
       WHERE id=$3`,
      [configActual.certificadoP12Data, configActual.claveCertificado, cfgDestino.id]
    );
    await toDb.end();

    // 6. Limpiar cert del origen (vía Prisma del tenant actual)
    await prisma.configuracion_sri.update({
      where: { id: configActual.id },
      data:  { certificadoP12Data: null, certificadoP12: null, claveCertificado: null },
    });

    res.json({
      ok:      true,
      mensaje: `Cert "${certInfoActual.cn}" transferido a ${toTenantSlug}. Esta empresa quedó sin certificado — sube el .p12 correcto.`,
      certTransferido: { cn: certInfoActual.cn, validoHasta: certInfoActual.validoHasta },
    });
  } catch (err) {
    console.error('[configuracion/mover-cert]', err.message);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// ────────────────────────────────────────────────────────────────────────────
// CONFIGURACIÓN SRI
// ────────────────────────────────────────────────────────────────────────────

// GET /api/facturas/configuracion/cert-status — accesible a cualquier usuario autenticado (para el Dashboard)
router.get('/configuracion/cert-status', async (req, res) => {
  try {
    const config = await getConfigSRI(req.empresa.id);
    if (!config) return res.json({ ok: true, certInfo: { estado: 'SIN_CERTIFICADO' } });
    const certInfo = getCertInfo(config);
    res.json({ ok: true, certInfo });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// GET /api/facturas/configuracion
router.get('/configuracion', permitirConfigurarSri, async (req, res) => {
  try {
    const config   = await getConfigSRIEditable(req.empresa.id);
    const certInfo = getCertInfo(config);
    res.json({ ok: true, data: config, certInfo });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// PUT /api/facturas/configuracion
router.put('/configuracion', permitirConfigurarSri, async (req, res) => {
  try {
    const {
      ruc, razonSocial, nombreComercial, dirMatriz, dirEstablecimiento,
      establecimiento, puntoEmision, ambiente, contribuyenteEspecial,
      contribuyenteRimpe, negocioPopular, sectorTransporte, granContribuyente,
      obligadoContabilidad, agenteRetencion, emailNotificaciones, telefono,
      tipoCertificado,
    } = req.body;

    // Anexo 24: número de resolución de designación de gran contribuyente.
    // Solo letras, dígitos y guiones (va tal cual al XML y al RIDE).
    const resolucionGranContribuyente = String(granContribuyente || '').trim().toUpperCase().replace(/\s+/g, '');
    if (resolucionGranContribuyente && !/^[A-Z0-9-]{5,60}$/.test(resolucionGranContribuyente)) {
      return res.status(400).json({ ok: false, error: 'El número de resolución de gran contribuyente solo admite letras, números y guiones (ej. NAC-GCFOIOC21-00000868-E)' });
    }

    const fields = {
      empresaId:            req.empresa.id,
      ruc, razonSocial, nombreComercial, dirMatriz, dirEstablecimiento,
      establecimiento:      establecimiento || '001',
      puntoEmision:         puntoEmision    || '001',
      ambiente:             parseInt(ambiente) || 1,
      contribuyenteEspecial: contribuyenteEspecial || null,
      contribuyenteRimpe:   !!contribuyenteRimpe,
      negocioPopular:       !!negocioPopular,
      sectorTransporte:     ['OPERADORA', 'SOCIO'].includes(sectorTransporte) ? sectorTransporte : null,
      granContribuyente:    resolucionGranContribuyente || null,
      obligadoContabilidad: !!obligadoContabilidad,
      agenteRetencion:      agenteRetencion || null,
      emailNotificaciones:  emailNotificaciones || null,
      telefono:             telefono || null,
      tipoCertificado:      ['archivo', 'token'].includes(tipoCertificado) ? tipoCertificado : 'archivo',
      activo:               true,
    };

    const existing = await getConfigSRI(req.empresa.id);
    let config;
    if (existing) {
      config = await prisma.configuracion_sri.update({ where: { id: existing.id }, data: fields });
    } else {
      config = await prisma.configuracion_sri.create({ data: fields });
    }

    await prisma.empresas.update({
      where: { id: req.empresa.id },
      data: {
        ruc,
        razonSocial,
        nombreComercial: nombreComercial || null,
        direccion: dirMatriz || null,
        email: emailNotificaciones || null,
        telefono: telefono || null,
      },
    });

    // Cambio de régimen (Negocio Popular ⇄ régimen general) — dos efectos,
    // en AMBAS direcciones, no solo al entrar:
    //
    // 1. Documento predeterminado del POS: Negocio Popular no puede emitir
    //    facturas normales (solo notas de venta), así que al ENTRAR el
    //    default pasa a nota_venta automáticamente, para no depender de que
    //    el cajero recuerde cambiarlo a mano (causa raíz real de un caso de
    //    facturas mal emitidas, corregido 2026-08-24, ver Deportivo Cat).
    //    Bug real corregido 2026-09-01 (mismo caso, dirección inversa): al
    //    SALIR de Negocio Popular esto nunca se revertía a factura — el
    //    default quedaba "pegado" en nota_venta indefinidamente, aunque el
    //    régimen ya no lo exigiera (Deportivo Cat, RUC 1103590533001).
    //
    // 2. Precio de catálogo: cambia de significado — Negocio Popular lo usa
    //    como precio final (con IVA incluido, ver Nota de Venta) mientras
    //    que el régimen general lo usa como base imponible (sin IVA, la
    //    factura suma el IVA aparte). Se recalcula todo el catálogo de la
    //    empresa en un solo UPDATE, para no obligar a editar producto por
    //    producto (hallazgo real: Deportivo Cat tenía 205 productos
    //    cargados con precio sin IVA pese a ser Negocio Popular).
    await aplicarCambioRegimen({
      db: prisma, empresaId: req.empresa.id,
      eraPopular: !!existing?.negocioPopular, ahoraPopular: !!fields.negocioPopular,
    });

    await registrarAuditoria({ usuarioId: req.usuario.id, accion: 'UPDATE', tabla: 'configuracion_sri', registroId: config.id, req });
    res.json({ ok: true, data: config });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// POST /api/facturas/configuracion/verificar-regimen
// Consulta ya el régimen en el SRI (lo mismo que hace el worker diario).
router.post('/configuracion/verificar-regimen', permitirConfigurarSri, async (req, res) => {
  try {
    const config = await getConfigSRI(req.empresa.id);
    if (!config) return res.status(400).json({ ok: false, error: 'Configure primero los datos del SRI' });
    const r = await sincronizarRegimenConfig({ db: prisma, config });
    if (r.estado === 'sri_no_disponible') {
      return res.status(503).json({ ok: false, error: 'El SRI no respondió o no devolvió el régimen; intente más tarde' });
    }
    res.json({ ok: true, data: r });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// POST /api/facturas/configuracion/logo
// Convierte la imagen a data URI (base64) y la guarda en la BD.
// Así el logo persiste aunque el servidor se reinicie o redeploy (Railway).
router.post('/configuracion/logo', permitirConfigurarSri, uploadLogo.single('logo'), async (req, res) => {
  if (!req.file) return res.status(400).json({ ok: false, error: 'No se recibió imagen' });
  try {
    const db = req.prisma || prisma;
    const config = await getConfigSRI(req.empresa.id, db);
    if (!config) return res.status(400).json({ ok: false, error: 'Configure primero los datos del SRI' });

    // Construir data URI directamente desde el buffer en memoria
    const mime    = req.file.mimetype || 'image/png';
    const b64     = req.file.buffer.toString('base64');
    const logoUrl = `data:${mime};base64,${b64}`;

    await db.configuracion_sri.update({ where: { id: config.id }, data: { logoUrl } });
    res.json({ ok: true, data: { logoUrl } });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// POST /api/facturas/configuracion/firma
router.post('/configuracion/firma', permitirConfigurarSri, uploadLogo.single('firma'), async (req, res) => {
  if (!req.file) return res.status(400).json({ ok: false, error: 'No se recibió imagen' });
  try {
    const db = req.prisma || prisma;
    const config = await getConfigSRI(req.empresa.id, db);
    if (!config) return res.status(400).json({ ok: false, error: 'Configure primero los datos del SRI' });
    const firmaUrl = `data:${req.file.mimetype || 'image/png'};base64,${req.file.buffer.toString('base64')}`;
    await db.configuracion_sri.update({ where: { id: config.id }, data: { firmaUrl } });
    res.json({ ok: true, data: { firmaUrl } });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// POST /api/facturas/configuracion/sello
router.post('/configuracion/sello', permitirConfigurarSri, uploadLogo.single('sello'), async (req, res) => {
  if (!req.file) return res.status(400).json({ ok: false, error: 'No se recibió imagen' });
  try {
    const db = req.prisma || prisma;
    const config = await getConfigSRI(req.empresa.id, db);
    if (!config) return res.status(400).json({ ok: false, error: 'Configure primero los datos del SRI' });
    const selloUrl = `data:${req.file.mimetype || 'image/png'};base64,${req.file.buffer.toString('base64')}`;
    await db.configuracion_sri.update({ where: { id: config.id }, data: { selloUrl } });
    res.json({ ok: true, data: { selloUrl } });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// POST /api/facturas/configuracion/certificado
router.post('/configuracion/certificado', permitirConfigurarSri, uploadCert.single('certificado'), async (req, res) => {
  if (!req.file) return res.status(400).json({ ok: false, error: 'No se recibió archivo .p12' });

  try {
    const db = req.prisma || prisma;
    const config = await getConfigSRI(req.empresa.id, db);
    if (!config) return res.status(400).json({ ok: false, error: 'Configure primero los datos del SRI' });

    // Eliminar certificado anterior
    if (config.certificadoP12 && fs.existsSync(config.certificadoP12)) {
      fs.unlinkSync(config.certificadoP12);
    }

    const certB64 = req.file.buffer
      ? req.file.buffer.toString('base64')
      : fs.readFileSync(req.file.path).toString('base64');

    // Validar el cert ANTES de guardar — si la clave es incorrecta, rechazar con 400
    const certInfoPreview = getCertInfo({ certificadoP12Data: certB64, claveCertificado: req.body.clave || '' });
    if (certInfoPreview.estado === 'CLAVE_INCORRECTA') {
      return res.status(400).json({ ok: false, error: 'La contraseña del certificado es incorrecta. Verifique la clave del .p12.' });
    }
    if (certInfoPreview.estado === 'ERROR_PARSEO') {
      return res.status(400).json({ ok: false, error: `El archivo .p12 no se pudo leer: ${certInfoPreview.error || 'formato inválido'}` });
    }

    await db.configuracion_sri.update({
      where: { id: config.id },
      data: {
        certificadoP12:     req.file.path,
        certificadoP12Data: certB64,
        claveCertificado:   req.body.clave || '',
      },
    });

    const certInfo = certInfoPreview;

    // Detectar mismatch: ¿alguna palabra del CN del cert aparece en la razonSocial?
    let advertencia = null;
    if (certInfo.cn && config.razonSocial) {
      const normalize = s => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
      const certWords = normalize(certInfo.cn).split(/\s+/).filter(w => w.length > 3);
      const empresa   = normalize(config.razonSocial);
      const mismatch  = certWords.length > 0 && !certWords.some(w => empresa.includes(w));
      if (mismatch) {
        advertencia = `El CN del certificado "${certInfo.cn}" no coincide con la empresa "${config.razonSocial}". Verifique que subió el .p12 correcto.`;
      }
    }

    res.json({ ok: true, data: { certificadoCargado: true, archivo: req.file.filename }, certInfo, advertencia });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// DELETE /api/facturas/configuracion/certificado
router.delete('/configuracion/certificado', permitirConfigurarSri, async (req, res) => {
  try {
    const config = await getConfigSRI(req.empresa.id);
    if (config?.certificadoP12 && fs.existsSync(config.certificadoP12)) {
      fs.unlinkSync(config.certificadoP12);
    }
    await prisma.configuracion_sri.update({
      where: { id: config.id },
      data:  { certificadoP12: null, certificadoP12Data: null, claveCertificado: null },
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// ────────────────────────────────────────────────────────────────────────────
// FACTURAS — CRUD
// A partir de aquí requiere el módulo de Facturación — /configuracion* arriba
// se deja sin gate porque configura certificado/firma/logo usados también por
// retenciones, notas de crédito, etc., no solo por la emisión de facturas.
// ────────────────────────────────────────────────────────────────────────────
router.use(requiereModulo('facturacionHabilitada'));

// GET /api/facturas  — lista con filtros opcionales
// GET /api/facturas/exportar/pdf — PDF de ventas con PDFKit
router.get('/exportar/pdf', permitirVerFacturacion, async (req, res) => {
  try {
    const PDFDocument = require('pdfkit');
    const { registrarFuentesPdf } = require('../utils/pdfFonts');
    const { estado, fechaDesde, fechaHasta, busqueda } = req.query;
    const where = { empresaId: req.empresa.id };

    if (estado === 'ANULADO') where.anulada = true;
    else if (estado) { where.estadoSri = estado; where.anulada = false; }
    if (fechaDesde || fechaHasta) {
      where.fechaEmision = {};
      if (fechaDesde) where.fechaEmision.gte = new Date(fechaDesde);
      if (fechaHasta) {
        const hasta = new Date(fechaHasta); hasta.setHours(23, 59, 59, 999);
        where.fechaEmision.lte = hasta;
      }
    }
    if (busqueda) {
      where.OR = [
        { numeroFactura:           { contains: busqueda, mode: 'insensitive' } },
        { razonSocialComprador:    { contains: busqueda, mode: 'insensitive' } },
        { identificacionComprador: { contains: busqueda, mode: 'insensitive' } },
      ];
    }

    const [facturas, cfg] = await Promise.all([
      prisma.facturas.findMany({
        where, orderBy: { fechaEmision: 'desc' }, take: 5000,
        select: {
          numeroFactura: true, fechaEmision: true,
          razonSocialComprador: true, identificacionComprador: true,
          subtotal0: true, subtotal5: true, subtotal8: true, subtotal12: true, subtotal15: true,
          subtotalNoObjetoIva: true, totalIva: true, importeTotal: true,
          estadoSri: true, anulada: true,
        },
      }),
      prisma.configuracion_sri.findFirst({
        where: { empresaId: req.empresa.id },
        select: { razonSocial: true, ruc: true },
      }),
    ]);

    const fecha = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="ventas-${fecha}.pdf"`);

    const doc = new PDFDocument({ size: 'A4', margins: { top: 32, bottom: 32, left: 32, right: 32 }, autoFirstPage: true });
    registrarFuentesPdf(doc);
    doc.pipe(res);

    const ML = 32, W = 531;
    const NEGRO = '#1e293b', GRIS = '#64748b', VERDE = '#0f766e';
    const ROWH = 14;

    const ESTADO_LABEL = {
      PENDIENTE_FIRMA: 'Pendiente', LISTO_ENVIAR: 'Listo', ENVIADO: 'Enviado',
      AUTORIZADO: 'Autorizado', RECHAZADO: 'Rechazado', ANULADO: 'Anulado', HISTORICO: 'Histórica',
    };

    // Bases 5%, 8% y 12% (y no objeto): columna aparte solo si las hay, para
    // que bases + IVA cuadren con el total.
    const otrasBases = (f) => ['subtotal5', 'subtotal8', 'subtotal12', 'subtotalNoObjetoIva']
      .reduce((s, k) => s + Number(f[k] || 0), 0);
    const hayOtras = facturas.some((f) => otrasBases(f) > 0);
    let posX = ML;
    const COLS = [
      ['N° Factura', 74, 'left'], ['Fecha', 42, 'left'], ['Cliente', hayOtras ? 92 : 134, 'left'], ['RUC/CI', 60, 'left'],
      ['Base 0%', 40, 'right'], ['Base 15%', 45, 'right'], ...(hayOtras ? [['Otras', 42, 'right']] : []),
      ['IVA', 42, 'right'], ['Total', 48, 'right'], ['Estado', 46, 'center'],
    ].map(([label, w, align]) => { const c = { x: posX, w: w - 2, label, align }; posX += w; return c; });

    // El nombre se recorta según su ancho real: pdfkit lo partiría en dos líneas.
    const recortar = (texto, ancho) => {
      let t = texto;
      while (t && doc.widthOfString(t) > ancho - 1) t = t.slice(0, -1);
      return t.trimEnd();
    };

    let y = 32;
    const drawColHeaders = () => {
      doc.rect(ML, y - 1, W, ROWH + 2).fill('#ecfeff');
      doc.fontSize(7.5).font('Helvetica-Bold').fillColor(VERDE);
      COLS.forEach(c => doc.text(c.label, c.x, y, { width: c.w, align: c.align, lineBreak: false }));
      y += ROWH;
      doc.moveTo(ML, y).lineTo(ML + W, y).lineWidth(0.4).stroke('#94a3b8');
      y += 3;
    };

    // Header
    doc.fontSize(12).font('Helvetica-Bold').fillColor(NEGRO)
       .text(cfg?.razonSocial || '', ML, y, { width: W });
    y = doc.y + 2;
    doc.fontSize(8).font('Helvetica').fillColor(GRIS)
       .text(`RUC: ${cfg?.ruc || '—'}  |  Generado: ${new Date().toLocaleString('es-EC', { timeZone: 'America/Guayaquil' })}`, ML, y, { width: W });
    y = doc.y + 8;
    doc.fontSize(13).font('Helvetica-Bold').fillColor(VERDE).text('LIBRO DE VENTAS', ML, y, { width: W });
    y = doc.y + 4;
    let sub = `${facturas.length} registro(s)`;
    if (fechaDesde || fechaHasta) sub += `  |  Del ${fechaDesde || '—'} al ${fechaHasta || '—'}`;
    if (estado) sub += `  |  Estado: ${ESTADO_LABEL[estado] || estado}`;
    if (busqueda) sub += `  |  Búsqueda: "${busqueda}"`;
    doc.fontSize(7.5).font('Helvetica').fillColor(GRIS).text(sub, ML, y, { width: W });
    y = doc.y + 10;
    doc.moveTo(ML, y).lineTo(ML + W, y).lineWidth(1).stroke(VERDE);
    y += 6;

    drawColHeaders();

    const fmtDate = (v) => v ? new Date(v).toLocaleDateString('es-EC') : '';
    const fmtNum  = (v) => `$${Number(v || 0).toFixed(2)}`;

    let totBase0 = 0, totBase15 = 0, totOtras = 0, totIva = 0, totTotal = 0, rowIdx = 0;
    for (const f of facturas) {
      if (y > doc.page.height - 64) {
        doc.addPage(); y = 32; drawColHeaders();
      }
      if (rowIdx % 2 === 1) doc.rect(ML, y - 1, W, ROWH + 1).fill('#f8fafc');
      doc.fontSize(7.5).font('Helvetica').fillColor(f.anulada ? '#94a3b8' : NEGRO);
      const cells = [
        f.numeroFactura || '', fmtDate(f.fechaEmision),
        recortar(f.razonSocialComprador || '', COLS[2].w), f.identificacionComprador || '',
        fmtNum(f.subtotal0), fmtNum(f.subtotal15), ...(hayOtras ? [fmtNum(otrasBases(f))] : []),
        fmtNum(f.totalIva), fmtNum(f.importeTotal),
        f.anulada ? 'Anulada' : (ESTADO_LABEL[f.estadoSri] || f.estadoSri || ''),
      ];
      COLS.forEach((c, i) => doc.text(cells[i], c.x, y, { width: c.w, align: c.align, lineBreak: false }));
      y += ROWH;
      totBase0  += Number(f.subtotal0  || 0);
      totBase15 += Number(f.subtotal15 || 0);
      totOtras  += otrasBases(f);
      totIva    += Number(f.totalIva || 0);
      totTotal  += Number(f.importeTotal || 0);
      rowIdx++;
    }

    // Totals
    if (y > doc.page.height - 48) { doc.addPage(); y = 32; }
    doc.moveTo(ML, y).lineTo(ML + W, y).lineWidth(0.6).stroke('#94a3b8');
    y += 4;
    doc.rect(ML, y - 1, W, ROWH + 2).fill('#ecfeff');
    doc.fontSize(7.5).font('Helvetica-Bold').fillColor(VERDE);
    const tots = ['TOTALES', '', '', '', fmtNum(totBase0), fmtNum(totBase15), ...(hayOtras ? [fmtNum(totOtras)] : []), fmtNum(totIva), fmtNum(totTotal), ''];
    COLS.forEach((c, i) => doc.text(tots[i], c.x, y, { width: c.w, align: c.align, lineBreak: false }));

    doc.end();
  } catch (error) {
    console.error('GET /facturas/exportar/pdf:', error);
    if (!res.headersSent) res.status(500).json({ ok: false, error: error.message });
  }
});

// GET /api/facturas/exportar/xlsx — Excel de ventas con los mismos filtros que el listado
router.get('/exportar/xlsx', permitirVerFacturacion, async (req, res) => {
  try {
    const ExcelJS = require('exceljs');
    const { estado, fechaDesde, fechaHasta, busqueda } = req.query;
    const where = { empresaId: req.empresa.id };

    if (estado === 'ANULADO') where.anulada = true;
    else if (estado) { where.estadoSri = estado; where.anulada = false; }
    if (fechaDesde || fechaHasta) {
      where.fechaEmision = {};
      if (fechaDesde) where.fechaEmision.gte = new Date(fechaDesde);
      if (fechaHasta) {
        const hasta = new Date(fechaHasta);
        hasta.setHours(23, 59, 59, 999);
        where.fechaEmision.lte = hasta;
      }
    }
    if (busqueda) {
      where.OR = [
        { numeroFactura:         { contains: busqueda, mode: 'insensitive' } },
        { razonSocialComprador:  { contains: busqueda, mode: 'insensitive' } },
        { identificacionComprador: { contains: busqueda, mode: 'insensitive' } },
      ];
    }

    const facturas = await prisma.facturas.findMany({
      where,
      orderBy: { fechaEmision: 'desc' },
      take: 5000,
      select: {
        id: true, numeroFactura: true, fechaEmision: true,
        razonSocialComprador: true, identificacionComprador: true, tipoIdentificacionComprador: true,
        subtotal0: true, subtotal5: true, subtotal8: true, subtotal12: true, subtotal15: true, totalIva: true, importeTotal: true,
        estadoSri: true, anulada: true, numeroAutorizacion: true,
        origenRegistro: true, createdAt: true,
      },
    });

    // Mismo fix que compras.js /exportar/xlsx: xlsx (SheetJS) escribía los
    // montos/fechas como texto (venían pre-formateados a string antes de
    // pasarlos a aoa_to_sheet, que infiere el tipo de celda del valor JS) —
    // el archivo no se podía sumar/ordenar/usar en fórmulas en Excel.
    // exceljs escribe números y fechas reales con su propio numFmt.
    const FORMATO_MONEDA = '"$"#,##0.00';
    const ESTILO_ENCABEZADO = {
      font: { bold: true, color: { argb: 'FF1E293B' } },
      fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } },
      border: { bottom: { style: 'thin', color: { argb: 'FF94A3B8' } } },
    };

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'AELA ERP';
    workbook.created = new Date();
    const ws = workbook.addWorksheet('Ventas');
    ws.columns = [
      { header: 'ID',               key: 'id',            width: 6 },
      { header: 'Nro Factura',      key: 'numeroFactura', width: 22 },
      { header: 'Fecha Emisión',    key: 'fechaEmision',  width: 12 },
      { header: 'Nro Autorización', key: 'numeroAutorizacion', width: 30 },
      { header: 'Cliente',          key: 'cliente',       width: 36 },
      { header: 'CI/RUC',           key: 'ciRuc',         width: 14 },
      { header: 'Tipo ID',          key: 'tipoId',        width: 8 },
      { header: 'Subtotal 0%',      key: 'subtotal0',     width: 11 },
      { header: 'Subtotal 5%',      key: 'subtotal5',     width: 10 },
      { header: 'Subtotal 15%',     key: 'subtotal15',    width: 11 },
      { header: 'IVA',              key: 'iva',           width: 10 },
      { header: 'Total',            key: 'total',         width: 12 },
      { header: 'Estado SRI',       key: 'estadoSri',     width: 16 },
      { header: 'Anulada',          key: 'anulada',       width: 8 },
      { header: 'Origen',           key: 'origen',        width: 14 },
      { header: 'Fecha Registro',   key: 'fechaRegistro', width: 12 },
    ];
    ws.getRow(1).eachCell((cell) => Object.assign(cell, ESTILO_ENCABEZADO));

    const montoCols = ['subtotal0', 'subtotal5', 'subtotal15', 'iva', 'total'];
    facturas.forEach((f) => {
      const fila = ws.addRow({
        id: f.id,
        numeroFactura: f.numeroFactura,
        fechaEmision: f.fechaEmision ? new Date(f.fechaEmision) : null,
        numeroAutorizacion: f.numeroAutorizacion || '',
        cliente: f.razonSocialComprador,
        ciRuc: f.identificacionComprador,
        tipoId: f.tipoIdentificacionComprador || '',
        subtotal0: Number(f.subtotal0 || 0),
        subtotal5: Number(f.subtotal5 || 0),
        subtotal15: Number(f.subtotal15 || 0),
        iva: Number(f.totalIva || 0),
        total: Number(f.importeTotal || 0),
        estadoSri: f.estadoSri || '',
        anulada: f.anulada ? 'Sí' : 'No',
        origen: f.origenRegistro || 'MANUAL',
        fechaRegistro: f.createdAt ? new Date(f.createdAt) : null,
      });
      fila.getCell('fechaEmision').numFmt = 'dd/mm/yyyy';
      fila.getCell('fechaRegistro').numFmt = 'dd/mm/yyyy';
      montoCols.forEach((k) => { fila.getCell(k).numFmt = FORMATO_MONEDA; });
    });
    ws.views = [{ state: 'frozen', ySplit: 1 }];

    const fecha = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="ventas-${fecha}.xlsx"`);
    await workbook.xlsx.write(res);
    res.end();
  } catch (error) {
    console.error('GET /facturas/exportar/xlsx:', error);
    res.status(500).json({ ok: false, error: error.message });
  }
});

router.get('/', permitirVerFacturacion, async (req, res) => {
  try {
    const { estado, clienteId, fechaDesde, fechaHasta, busqueda } = req.query;
    const where = { empresaId: req.empresa.id };
    if (estado === 'ANULADO') where.anulada = true;
    else if (estado) { where.estadoSri = estado; where.anulada = false; }
    if (clienteId) where.clienteId = parseInt(clienteId);
    if (fechaDesde || fechaHasta) {
      where.fechaEmision = {};
      if (fechaDesde) where.fechaEmision.gte = new Date(fechaDesde);
      if (fechaHasta) where.fechaEmision.lte = new Date(fechaHasta);
    }
    if (busqueda) {
      where.OR = [
        { numeroFactura: { contains: busqueda, mode: 'insensitive' } },
        { razonSocialComprador: { contains: busqueda, mode: 'insensitive' } },
        { identificacionComprador: { contains: busqueda, mode: 'insensitive' } },
      ];
    }

    const SELECT_LISTA = {
      id: true, numeroFactura: true, fechaEmision: true,
      razonSocialComprador: true, identificacionComprador: true,
      tipoIdentificacionComprador: true,
      importeTotal: true, estadoSri: true, anulada: true, anulacionModo: true, motivoAnulacion: true,
      numeroAutorizacion: true, pdfUrl: true, clienteId: true,
      createdAt: true,
    };
    // Solo para el resumen (no se devuelven en `data`).
    const SELECT_RESUMEN = {
      importeTotal: true, estadoSri: true, anulada: true, fechaEmision: true,
      subtotal0: true, subtotal5: true, subtotal8: true, subtotal12: true, subtotal15: true,
      subtotalNoObjetoIva: true, totalIva: true, pagos: true,
    };

    // Paginación (2026-12-19): con ?page= devuelve una página y el total; el
    // resumen sigue siendo de TODO el filtro. Sin page, la lista completa
    // (otras pantallas y exportaciones la usan así).
    const page = parseInt(req.query.page, 10);
    if (Number.isInteger(page) && page > 0) {
      const limit = Math.min(200, Math.max(10, parseInt(req.query.limit, 10) || 50));
      const [total, datosPagina, paraResumen] = await Promise.all([
        prisma.facturas.count({ where }),
        prisma.facturas.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * limit, take: limit, select: SELECT_LISTA }),
        prisma.facturas.findMany({ where, select: SELECT_RESUMEN }),
      ]);
      return res.json({
        ok: true,
        data: datosPagina,
        resumen: resumenVentas(paraResumen),
        total,
        page,
        limit,
        pages: Math.max(1, Math.ceil(total / limit)),
      });
    }

    const facturas = await prisma.facturas.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      select: { ...SELECT_LISTA, ...SELECT_RESUMEN },
    });

    const resumen = resumenVentas(facturas);
    const data = facturas.map(({ subtotal0, subtotal5, subtotal12, subtotal15, subtotalNoObjetoIva, totalIva, pagos, ...f }) => f);
    res.json({ ok: true, data, resumen, total: data.length });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// GET /api/facturas/:id
router.get('/:id', permitirVerFacturacion, async (req, res) => {
  try {
    const factura = await prisma.facturas.findFirst({
      where: { id: parseInt(req.params.id, 10), empresaId: req.empresa.id },
    });
    if (!factura) return res.status(404).json({ ok: false, error: 'Factura no encontrada' });
    res.json({ ok: true, data: factura });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

function errorFactura(mensaje, status = 400) {
  const e = new Error(mensaje);
  e.status = status;
  return e;
}

// Emisión de una factura de venta — lógica compartida por POST /api/facturas
// (pantallas) y por el asistente IA (facturar una proforma con confirmación,
// utils/mcpAcciones.js). Lanza errores con `.status` (400 = dato inválido);
// devuelve { factura, yaExistia }.
async function emitirFacturaVenta({ empresaId, usuario, tenantSlug = null, req = null, datos = {} }) {
  try {
    return await emitirFacturaVentaInterno({ empresaId, usuario, tenantSlug, req, datos });
  } catch (err) {
    if (err.status) throw err;
    if (err.code === 'IVA_FACTURA_INVALIDO' || err.code === 'TELEFONO_CONTACTO_INVALIDO') {
      err.status = 400;
    } else if (err.code === 'P2000') {
      throw errorFactura('Uno de los datos de la factura supera el tamaño permitido. Revise los datos del comprador.');
    } else if (/Stock insuficiente|Producto no encontrado/.test(err.message || '')) {
      err.status = 400;
    }
    throw err;
  }
}

async function emitirFacturaVentaInterno({ empresaId, usuario, tenantSlug, req, datos }) {
    const config = await getConfigSRI(empresaId);
    if (!config) {
      throw errorFactura('Configure primero los datos del SRI (RUC, razón social, etc.)');
    }
    // Negocio Popular no puede emitir facturas — solo nota de venta (ver
    // caso Deportivo Cat, 2026-08-24/25). El frontend ya oculta la opción,
    // pero el bloqueo real vive aquí — una opción oculta en la UI no evita
    // una llamada directa a la API.
    if (config.negocioPopular) {
      throw errorFactura('Este contribuyente es Negocio Popular (RIMPE) — no puede emitir facturas, use Nota de Venta.');
    }

    const {
      tipoIdentificacionComprador,
      identificacionComprador,
      razonSocialComprador,
      direccionComprador,
      emailComprador,
      telefonoComprador: telefonoCompradorBody,
      detalles,
      pagos,
      propina,
      observaciones,
      clienteId,
      fechaEmision,
      establecimiento: establecimientoBody,
      puntoEmision: puntoEmisionBody,
      idempotencyKey,
      placaVehiculo,
      condicionesCredito,
      procesarSri,
    } = datos;

    // «Guardar sin firmar» manda false. Sin el campo (POS, app, integraciones)
    // se firma y envía como siempre. Un "false" en texto no debe enviar nada.
    if (procesarSri !== undefined && typeof procesarSri !== 'boolean') {
      throw errorFactura('procesarSri debe ser true o false');
    }

    // Venta encolada offline (POS sin internet, ver frontend/src/utils/
    // syncQueue.js) reintentada — si el servidor ya la había creado y solo
    // se perdió la respuesta por otro corte de conexión, devolver la misma
    // factura en vez de crear un secuencial nuevo y duplicar la venta.
    if (idempotencyKey) {
      const yaExiste = await prisma.facturas.findUnique({
        where: { idempotencyKey: String(idempotencyKey) },
        select: { id: true, numeroFactura: true, importeTotal: true, estadoSri: true },
      });
      if (yaExiste) {
        return { factura: yaExiste, yaExistia: true };
      }
    }

    // Antes de reservar el secuencial: un contacto inválido no crea una venta.
    const telefonoComprador = normalizarTelefonoContacto(telefonoCompradorBody, 'El teléfono del comprador');

    // Validaciones mínimas
    if (!tipoIdentificacionComprador || !identificacionComprador || !razonSocialComprador) {
      throw errorFactura('Faltan datos del comprador');
    }
    // El SRI rechaza el comprobante si el tipo de identificación no coincide
    // con la longitud real del número (ej. RUC de 13 dígitos enviado como
    // cédula) — se valida aquí, antes de consumir un secuencial, en vez de
    // dejar que el SRI lo rechace después de emitido.
    if (tipoIdentificacionComprador === '05' && !/^\d{10}$/.test(identificacionComprador)) {
      throw errorFactura(`La cédula del comprador debe tener 10 dígitos (tiene ${identificacionComprador.length}). Si es un RUC, selecciona "RUC" como tipo de identificación.`);
    }
    if (tipoIdentificacionComprador === '04' && !/^\d{13}$/.test(identificacionComprador)) {
      throw errorFactura(`El RUC del comprador debe tener 13 dígitos (tiene ${identificacionComprador.length}). Si es una cédula, selecciona "Cédula" como tipo de identificación.`);
    }
    if (!Array.isArray(detalles) || detalles.length === 0) {
      throw errorFactura('Debe incluir al menos un detalle');
    }

    // Pagos mixtos (varias formas de pago para un mismo comprobante): si
    // vienen 2+ líneas en `pagos`, la suma debe cuadrar con el total real
    // de los detalles — antes de consumir un secuencial real del SRI con
    // una venta que después el frontend rechazaría igual. Con 0-1 líneas no
    // se valida aquí (el caso de una sola forma de pago siempre asumió el
    // total completo, ver pagosFinales más abajo).
    if (Array.isArray(pagos) && pagos.length > 1) {
      const totalDetalles = detalles.reduce((acc, d) => {
        const cant   = parseFloat(d.cantidad) || 0;
        const precio = parseFloat(d.precioUnitario) || 0;
        const desc   = Math.max(0, parseFloat(d.descuento) || 0);
        const base   = cant * precio - desc;
        const iva    = base * (parseFloat(d.ivaPorcentaje) || 0) / 100;
        return acc + base + iva;
      }, 0);
      const totalPagos = pagos.reduce((acc, p) => acc + (parseFloat(p.total) || 0), 0);
      if (Math.abs(totalDetalles - totalPagos) > 0.02) {
        throw errorFactura(`La suma de las formas de pago ($${totalPagos.toFixed(2)}) no coincide con el total de la factura ($${totalDetalles.toFixed(2)})`);
      }
    }

    // Transferencia/tarjeta/app móvil exigen cuenta bancaria real (para que
    // el cobro se vea en el módulo Bancos) — se hace cumplir aquí, no solo en
    // la UI, antes de consumir un secuencial del SRI.
    try {
      validarPagosConBanco(pagos || []);
    } catch (errPago) {
      throw errorFactura(errPago.message, errPago.status || 400);
    }

    // Sector transporte terrestre comercial (Res. NAC-DGERCGC26-00000024,
    // Anexo 25 Ficha Técnica v2.34): la placa es obligatoria en el XML — se
    // valida aquí, antes de consumir un secuencial, igual que el resto de
    // validaciones del comprobante.
    const placaVehiculoNormalizada = placaVehiculo ? String(placaVehiculo).toUpperCase().replace(/\s+/g, '') : null;
    if (config.sectorTransporte) {
      if (!placaVehiculoNormalizada) {
        throw errorFactura('La placa del vehículo es obligatoria para empresas del sector transporte comercial (Res. SRI NAC-DGERCGC26-00000024).');
      }
      if (!/^[A-Z0-9]{5,8}$/.test(placaVehiculoNormalizada)) {
        throw errorFactura('Formato de placa inválido. Use solo letras y números, sin espacios (ej. PCM4567).');
      }
    }

    let detallesFinales = detalles;

    const fecha = fechaEmision ? new Date(fechaEmision) : new Date();

    // Res. SRI NAC-DGERCGC25-00000014 (Disposición Reformatoria Primera #2,
    // vigente desde 2026-01-01): se eliminó el plazo de gracia de 4 días
    // hábiles — la transmisión debe ser inmediata y la fecha de emisión debe
    // corresponder a la fecha real de la operación. No se exige que sea
    // exactamente "ahora" (el POS permite ventas encoladas offline que se
    // sincronizan minutos u horas después, con la fecha real de la venta —
    // ver frontend/src/utils/offlineDB.js), pero sí se rechaza un backdating
    // evidente. Para facturas de años anteriores usar "Importar históricas"
    // (estado HISTORICO, sin transmisión real al SRI), no este endpoint.
    // Se valida aquí, antes de consumir un secuencial, igual que el resto de
    // validaciones del comprobante — si además del rechazo del SRI también
    // quemábamos el secuencial en nuestra propia validación, era doblemente
    // desperdiciado.
    //
    // Se compara por DÍA CALENDARIO EN ECUADOR (diaCalendarioEC), no por
    // milisegundos UTC crudos: Railway corre en UTC, y comparar timestamps
    // UTC dejaba pasar facturas fechadas "mañana" en el calendario de
    // Ecuador (con Ecuador en UTC-5, un cliente que envía la fecha de "hoy"
    // después de las 19:00 hora local puede seguir quedando dentro de la
    // ventana de milisegundos aunque el SRI, que sí exige el día calendario
    // correcto, la rechace con "FECHA EMISION EXTEMPORANEA").
    const MAX_DIAS_ATRASO_FECHA_EMISION = 3;
    if (isNaN(fecha.getTime())) {
      throw errorFactura('Fecha de emisión inválida');
    }
    const fechaEmisionEC = diaCalendarioEC(fechaEmision || fecha);
    const hoyEC = fechaHoyEC();
    const limiteAtrasEC = fechaECOffset(-MAX_DIAS_ATRASO_FECHA_EMISION);
    if (fechaEmisionEC < limiteAtrasEC || fechaEmisionEC > hoyEC) {
      throw errorFactura(`La fecha de emisión debe corresponder a la operación real (máximo ${MAX_DIAS_ATRASO_FECHA_EMISION} días de atraso, sin fechas futuras) — Res. SRI NAC-DGERCGC25-00000014, transmisión inmediata vigente desde 2026-01-01. Para facturas de períodos anteriores usa "Importar facturas históricas".`);
    }

    // Validar antes de reservar el secuencial o registrar venta/inventario/caja.
    validarIvaFactura(detallesFinales, fechaEmisionEC);

    let camposDeCredito;
    try {
      camposDeCredito = camposCredito({
        pagos, identificacionComprador, tipoIdentificacionComprador,
        condiciones: condicionesCredito, fechaEmision: fechaEmisionEC,
      });
    } catch (errCredito) {
      throw errorFactura(errCredito.message, errCredito.status || 400);
    }

    // Anexo 23 de la Ficha Técnica: los productos con código de material de
    // construcción del SRI llevan ese código en <codigoAuxiliar> de cada ítem.
    detallesFinales = await completarCodigoAuxiliarSri(prisma, empresaId, detallesFinales);

    // Módulo Equipos (fase 1): IMEI/serie de cada unidad vendida en
    // <detallesAdicionales> (RCVRCD Art. 19 num. 2) + garantía (LODC Art. 11).
    // Se valida aquí, antes de reservar el secuencial. Sin módulo o sin
    // equipos en la venta, los detalles quedan igual.
    const seriesVenta = await prepararSeriesVenta(prisma, empresaId, detallesFinales, { config, fecha });
    detallesFinales = seriesVenta.detalles;

    // Módulo Equipos (fase 4): pago con el valor de un equipo recibido en
    // trade-in (forma de pago SRI 15, compensación de deudas). Sin líneas con
    // tradeInId los pagos quedan exactamente iguales.
    const compensacion = await prepararCompensacionTradeIn(prisma, empresaId, pagos, { identificacionComprador });
    const pagosDocumento = compensacion.pagos;

    // Punto de venta que emite el documento — si no viene en el body (ej.
    // integraciones que no seleccionan punto de venta), cae al único
    // establecimiento/puntoEmision configurado en configuracion_sri.
    // Sin validar: el POS puede reenviar ventas de la cola sin conexión.
    const { establecimiento, puntoEmision } = await resolverPuntoEmision({
      empresaId, config, establecimiento: establecimientoBody, puntoEmision: puntoEmisionBody,
    });
    // estab/ptoEmi y dirección de ESTE punto en el XML (no los de configuracion_sri).
    detallesFinales = await validarContextoIvaTuristico(prisma, empresaId, detallesFinales, fechaEmisionEC, establecimiento);
    const configDoc = await configEmision(config, { empresaId, establecimiento, puntoEmision });
    // El crédito va primero: el SRI admite pocos campos y no debe recortarse.
    const camposAdicionales = [...camposDeCredito, ...seriesVenta.camposAdicionales];

    // Número, XML, factura, inventario, caja y bancos en UNA sola transacción.
    // El secuencial se reserva DENTRO de ella (2026-12-17): si algo falla
    // después (p. ej. "Stock insuficiente" al descontar inventario, o un dato
    // demasiado largo), el ROLLBACK también devuelve el número y no queda un
    // salto en la numeración. Antes se reservaba fuera y se perdía.
    //
    // El incremento sigue siendo ATÓMICO sobre puntos_emision
    // (`ultimoSecuencialFactura`, `UPDATE ... SET x = x+1`): dos ventas
    // simultáneas del mismo punto de emisión nunca reciben el mismo número; la
    // segunda espera a que la primera confirme o revierta (bloqueo de fila).
    let xml;
    let totales;
    let numeroFactura;
    let pagosFinales;
    const factura = await prisma.$transaction(async (tx) => {
      const secuencialNum = await siguienteSecuencialFacturaAtomico(
        tx, empresaId, establecimiento, puntoEmision
      );
      const secuencial = String(secuencialNum).padStart(9, '0');

      const claveAcceso = sri.generarClaveAcceso({
        fecha,
        tipoCod:    '01',
        ruc:        config.ruc,
        ambiente:   config.ambiente,
        estab:      establecimiento,
        ptoEmi:     puntoEmision,
        secuencial,
      });

      numeroFactura = sri.formatearNumeroFactura(establecimiento, puntoEmision, secuencial);

      ({ xml, totales } = sri.generarXMLFactura({
        claveAcceso, secuencial, fechaEmision: fecha,
        tipoIdentificacionComprador, identificacionComprador,
        razonSocialComprador, direccionComprador, emailComprador, telefonoComprador,
        detalles: detallesFinales, pagos: pagosDocumento, propina, observaciones,
        vendedor: usuario.nombre || null,
        placaVehiculo: placaVehiculoNormalizada,
        camposAdicionales,
      }, configDoc));

      pagosFinales = pagosDocumento || [{ formaPago: 'Efectivo', total: totales.importeTotal }];

      const creada = await tx.facturas.create({
        data: {
          empresaId: empresaId,
          claveAcceso,
          idempotencyKey: idempotencyKey || null,
          numeroFactura,
          secuencial,
          establecimiento,
          puntoEmision,
          rucEmisor: config.ruc,
          razonSocialEmisor: config.razonSocial,
          tipoIdentificacionComprador,
          identificacionComprador,
          razonSocialComprador,
          direccionComprador: direccionComprador || null,
          emailComprador: emailComprador || null,
          telefonoComprador: telefonoComprador || null,
          clienteId: clienteId ? parseInt(clienteId, 10) : null,
          fechaEmision: fecha,
          subtotal0: totales.subtotal0,
          subtotal5: totales.subtotal5 || 0,
          subtotal8: totales.subtotal8 || 0,
          subtotal12: totales.subtotal12 || 0,
          subtotal15: totales.subtotal15 || 0,
          subtotalNoObjetoIva: totales.subtotalNoObjetoIva || 0,
          totalDescuento: totales.totalDescuento,
          totalIva: totales.totalIva,
          propina: totales.propina,
          importeTotal: totales.importeTotal,
          detalles: detallesFinales,
          pagos: pagosFinales,
          estadoSri: 'PENDIENTE_FIRMA',
          xmlGenerado: xml,
          observaciones: observaciones || null,
          vendedor: usuario.nombre || null,
          placaVehiculo: placaVehiculoNormalizada,
          emisorId: usuario.id,
          ...(camposAdicionales.length ? { infoAdicional: camposAdicionales } : {}),
        },
      });

      if (seriesVenta.hayEquipos) {
        await aplicarVentaSeries(tx, {
          empresaId,
          detalles: detallesFinales,
          documentoTipo: 'FACTURA',
          documentoId: creada.id,
          numero: numeroFactura,
          fecha,
          clienteId,
          comprador: { identificacion: identificacionComprador, razonSocial: razonSocialComprador },
          usuarioId: usuario.id,
        });
      }

      if (compensacion.hay) {
        await aplicarCompensacionTradeIn(tx, {
          empresaId, factura: creada, compensaciones: compensacion.compensaciones, usuarioId: usuario.id,
        });
      }

      await aplicarMovimientosVentaDesdeDetalles({
        tx,
        empresaId: empresaId,
        usuarioId: usuario.id,
        detalles: detallesFinales,
        tipoDocumento: 'FACTURA',
        referencia: numeroFactura,
        metadata: { facturaId: creada.id },
      });

      // Una fila de caja_movimientos POR LÍNEA de pago (no agregada por
      // venta) — necesario para que el cuadre de "efectivo esperado" pueda
      // excluir transferencia/tarjeta/app (ver esEfectivo en caja.js).
      for (const pago of pagosFinales) {
        await registrarMovimientoCaja({
          tx,
          empresaId: empresaId,
          usuarioId: usuario.id,
          fecha,
          tipo: 'VENTA_FACTURA',
          monto: Number(pago.total || 0),
          descripcion: `Venta por factura ${numeroFactura}`,
          referencia: numeroFactura,
          categoria: pago.formaPago || null,
          origenId: creada.id,
          esEfectivo: esEfectivo(pago),
          metadata: { facturaId: creada.id, pagos: pagosFinales },
        });
      }

      await registrarMovimientosBancariosDeVenta({
        pagos: pagosFinales,
        empresaId: empresaId,
        fecha,
        numero: numeroFactura,
        tipoDocumento: 'factura',
        db: tx,
      });

      return creada;
    // Margen amplio: con varias cajas en el mismo punto de emisión, una venta
    // puede esperar a que termine la anterior (bloqueo del secuencial).
    }, { maxWait: 10000, timeout: 30000 });

    await registrarAuditoria({
      usuarioId: usuario.id, empresaId, accion: 'CREATE',
      tabla: 'facturas', registroId: factura.id,
      datosNuevos: { numeroFactura, importeTotal: totales.importeTotal },
      req,
    });

    // Procesar en SRI y enriquecer cliente — ambos en background. La guardada
    // sin firmar queda en PENDIENTE_FIRMA hasta que se envíe desde su detalle.
    if (procesarSri !== false) {
      procesarFacturaEnSRI(factura.id, xml, config, tenantSlug).catch(err => console.error('SRI background:', err));
    }
    enriquecerClienteDesdeFactura(empresaId, factura.id, {
      clienteId:         clienteId ? parseInt(clienteId, 10) : null,
      tipoIdentificacion:tipoIdentificacionComprador,
      identificacion:    identificacionComprador,
      razonSocial:       razonSocialComprador,
      email:             emailComprador,
      telefono:          telefonoComprador,
      direccion:         direccionComprador,
    });

    return { factura, yaExistia: false, config };
}

// POST /api/facturas  — crear factura
router.post('/', permitirEmitirFacturacion, async (req, res) => {
  try {
    const { factura, yaExistia } = await emitirFacturaVenta({
      empresaId: req.empresa.id,
      usuario: req.usuario,
      tenantSlug: req.tenant?.slug || null,
      req,
      datos: req.body || {},
    });
    // Enlace público de descarga: la app lo manda por WhatsApp al cliente.
    const enlacePublico = sri.construirEnlacePublicoFactura({ tenantSlug: req.tenant?.slug, numeroFactura: factura?.numeroFactura });
    const data = factura ? { ...factura, enlacePublico } : factura;
    if (yaExistia) {
      return res.status(200).json({ ok: true, data, mensaje: 'Ya existía, se devuelve la factura registrada' });
    }
    const mensaje = req.body?.procesarSri === false
      ? 'Factura guardada sin firmar ni enviar al SRI.'
      : 'Factura creada. Procesando en SRI...';
    res.status(201).json({ ok: true, data, mensaje });
  } catch (err) {
    console.error('Error al crear factura:', err);
    if (err.status && err.status < 500) {
      return res.status(err.status).json({ ok: false, error: err.message });
    }
    res.status(500).json({ ok: false, error: err.message });
  }
});

// POST /api/facturas/:id/reenviar — reintentar envío al SRI
router.post('/:id/reenviar', permitirEmitirFacturacion, async (req, res) => {
  try {
    const factura = await prisma.facturas.findFirst({
      where: { id: parseInt(req.params.id, 10), empresaId: req.empresa.id },
    });
    if (!factura) return res.status(404).json({ ok: false, error: 'Factura no encontrada' });
    if (factura.estadoSri === 'AUTORIZADO') {
      return res.status(400).json({ ok: false, error: 'La factura ya está autorizada' });
    }

    // Reenviar conserva el XML original: repetirlo no corrige un IVA inválido.
    // No alterar aquí los importes de una venta ya registrada.
    try {
      const detalles = typeof factura.detalles === 'string' ? JSON.parse(factura.detalles) : factura.detalles;
      validarIvaFactura(detalles || [], factura.fechaEmision);
    } catch (errIva) {
      if (errIva.code !== 'IVA_FACTURA_INVALIDO') throw errIva;
      return res.status(400).json({
        ok: false,
        error: `${errIva.message} Anula localmente la factura no autorizada y emite una nueva con los datos correctos; reenviar el mismo XML repetirá el rechazo.`,
      });
    }

    // Si el rechazo fue por límite diario del SRI (error 90), encolar para mañana
    if (tieneError90SRI(factura.mensajesSri)) {
      const t = new Date();
      t.setDate(t.getDate() + 1);
      t.setHours(0, 5, 0, 0);
      const reintentarDesde = t.toISOString();
      await prisma.facturas.update({
        where: { id: factura.id },
        data: {
          estadoSri:   'FIRMADO_PENDIENTE_ENVIO',
          xmlFirmado:  null,
          mensajesSri: { reintentarDesde, limiteError: true },
        },
      });
      const updated = await prisma.facturas.findUnique({ where: { id: factura.id } });
      return res.json({
        ok: true,
        data: updated,
        mensaje: `Límite diario del SRI (error 90). La factura se reenviará automáticamente mañana a las 00:05.`,
      });
    }

    const config = await getConfigSRI(req.empresa.id);
    if (!config) return res.status(400).json({ ok: false, error: 'Sin configuración SRI' });

    await procesarFacturaEnSRI(factura.id, factura.xmlGenerado || factura.xmlFirmado, config, req.tenant?.slug);
    const updated = await prisma.facturas.findUnique({ where: { id: factura.id } });
    const msj = updated.mensajesSri;
    const errDetalle = (() => {
      const msgs = msj?.mensajes || msj?.recepcion?.mensajes;
      if (!Array.isArray(msgs) || !msgs.length) return '';
      return ' — ' + msgs.map(m => m.identificador ? `${m.identificador}: ${m.mensaje}` : m.mensaje).join('; ');
    })();
    res.json({ ok: true, data: updated, mensaje: `Estado actual: ${updated.estadoSri}${errDetalle}` });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// ─── Anulación de facturas (Res. NAC-DGERCGC25-00000014, reformada por la -00000017) ───
// Ver utils/anulacionFactura.js. Resumen:
// - Factura NO autorizada: se anula solo en AELA (nunca existió para el SRI).
// - Factura AUTORIZADA, hasta el día 7 del mes siguiente: el emisor elige
//   anularla en el PORTAL DEL SRI (el SRI no tiene servicio web para esto;
//   queda SRI_PENDIENTE hasta que el usuario confirme que la anuló) o emitir
//   una nota de crédito.
// - Después de ese plazo: solo nota de crédito.
// - Con nota de crédito la factura SIGUE VIGENTE en el SRI: conserva el estado
//   AUTORIZADO y se declara como venta; la NC se declara en su propio mes.
// - Consumidor final autorizada: ni anulación ni nota de crédito.
// En todos los casos AELA revierte la venta (inventario, caja, bancos y, sin
// NC, el asiento) porque la operación no se realizó.

// Crea la nota de crédito al 100 % de la factura, numerada en su mismo punto
// de emisión. Con `contabilizar` genera el asiento de la NC (que hace de
// reverso contable de la venta).
async function crearNCAnulacion({ factura, motivo, config, empresaId, usuarioId, contabilizar }) {
  const detallesFact = Array.isArray(factura.detalles)
    ? factura.detalles
    : (typeof factura.detalles === 'string' ? JSON.parse(factura.detalles) : []);
  const detallesNC = detallesFact.map(d => ({
    descripcion:    d.descripcion,
    cantidad:       Number(d.cantidad)        || 1,
    precioUnitario: Number(d.precioUnitario)  || 0,
    ivaPorcentaje:  Number(d.ivaPorcentaje ?? d.porcentajeIva) || 0,
  }));
  if (!detallesNC.length) throw Object.assign(new Error('La factura no tiene detalles para incluir en la Nota de Crédito'), { status: 400 });

  const establecimiento = factura.establecimiento || config.establecimiento;
  const puntoEmision = factura.puntoEmision || config.puntoEmision;
  const lastNC = await prisma.notas_credito.findFirst({
    where: { empresaId, establecimiento, puntoEmision },
    orderBy: { secuencial: 'desc' },
  });
  const maxEnBD_nc = lastNC ? (parseInt(String(lastNC.secuencial), 10) || 0) : 0;
  const secuencialNum_nc = await siguienteSecuencial(prisma, empresaId, establecimiento, puntoEmision, maxEnBD_nc, 'secInicialNotaCredito');
  const secuencial = String(secuencialNum_nc).padStart(9, '0');

  const fecha = new Date();
  const claveAcceso = sri.generarClaveAcceso({
    fecha, tipoCod: '04', ruc: config.ruc, ambiente: config.ambiente, estab: establecimiento, ptoEmi: puntoEmision, secuencial,
  });
  const numeroNC = sri.formatearNumeroFactura(establecimiento, puntoEmision, secuencial);
  const { xml, totales } = sri.generarXMLNotaCredito({
    claveAcceso, secuencial, fechaEmision: fecha,
    tipoIdentificacionComprador: factura.tipoIdentificacionComprador,
    identificacionComprador:     factura.identificacionComprador,
    razonSocialComprador:        factura.razonSocialComprador,
    numeroFacturaAfectada:       factura.numeroFactura,
    fechaEmisionDocSustento:     factura.fechaEmision,
    motivoModificacion:          motivo,
    detalles:                    detallesNC,
  }, await configEmision(config, { empresaId: config.empresaId, establecimiento, puntoEmision }));

  const nc = await prisma.notas_credito.create({
    data: {
      empresaId, claveAcceso, numeroNC, secuencial, establecimiento, puntoEmision,
      tipoIdentificacionComprador: factura.tipoIdentificacionComprador,
      identificacionComprador:     factura.identificacionComprador,
      razonSocialComprador:        factura.razonSocialComprador,
      facturaId:                   factura.id,
      numeroFacturaAfectada:       factura.numeroFactura,
      fechaEmisionDocSustento:     factura.fechaEmision,
      motivoModificacion:          motivo,
      fechaEmision:                fecha,
      totalSinImpuestos:           totales.totalSinImpuestos,
      totalIva:                    totales.totalIva,
      importeTotal:                totales.importeTotal,
      detalles:                    detallesNC,
      estadoSri:                   'PENDIENTE_FIRMA',
      xmlGenerado:                 xml,
      emisorId:                    usuarioId,
    },
  });
  if (contabilizar) {
    try {
      await crearAsientoNotaCreditoEmitida({ notaCreditoId: nc.id, usuarioId, fecha });
    } catch (contErr) {
      console.error('Error creando asiento de NC por anulación:', contErr.message);
    }
  }
  return nc;
}

const MSJ_CONSUMIDOR_FINAL = 'No se puede anular ni emitir Nota de Crédito sobre una factura a "Consumidor Final" ya autorizada por el SRI (Resolución NAC-DGERCGC25-00000014, Art. 3, vigente desde 2026-01-01). Si la venta fue errónea, contacta al SRI directamente.';

// POST /api/facturas/:id/anular  { motivo, crearNC }
router.post('/:id/anular', permitirAnularFacturacion, async (req, res) => {
  try {
    const factura = await prisma.facturas.findFirst({
      where: { id: parseInt(req.params.id, 10), empresaId: req.empresa.id },
    });
    if (!factura) return res.status(404).json({ ok: false, error: 'Factura no encontrada' });
    if (factura.anulada) return res.status(400).json({ ok: false, error: 'La factura ya está anulada' });

    const motivo = req.body.motivo || 'Anulada por el emisor';
    const autorizada = factura.estadoSri === 'AUTORIZADO';
    const limite = fechaLimiteAnulacionSri(factura.fechaEmision);
    const ventanaLibreVencida = requiereNCAutomaticaPorVentana(factura.fechaEmision, new Date());
    const crearNC = autorizada && (ventanaLibreVencida || req.body.crearNC !== false);
    let ncCreada = null;
    let config = null;
    let modo = MODOS_ANULACION.NO_AUTORIZADA;

    if (autorizada) {
      if (factura.tipoIdentificacionComprador === '07') return res.status(400).json({ ok: false, error: MSJ_CONSUMIDOR_FINAL });
      if (crearNC) {
        config = await getConfigSRI(req.empresa.id);
        if (!config) return res.status(400).json({ ok: false, error: 'Configure primero el SRI para emitir la Nota de Crédito de anulación' });
        ncCreada = await crearNCAnulacion({
          factura, motivo, config, empresaId: req.empresa.id, usuarioId: req.usuario.id, contabilizar: true,
        });
        modo = MODOS_ANULACION.NOTA_CREDITO;
      } else {
        modo = MODOS_ANULACION.SRI_PENDIENTE;
      }
    }

    // ── Marcar la venta como anulada y revertir inventario/caja ──────────────
    // Solo una factura NO autorizada pasa a estadoSri ANULADO: las autorizadas
    // siguen vigentes en el SRI (con NC, o hasta que se anulen en el portal).
    const updated = await prisma.$transaction(async (tx) => {
      const anulada = await tx.facturas.update({
        where: { id: factura.id },
        data: {
          anulada: true,
          motivoAnulacion: motivo,
          anulacionModo: modo,
          ...(modo === MODOS_ANULACION.NO_AUTORIZADA ? { estadoSri: 'ANULADO' } : {}),
        },
      });

      await aplicarMovimientosVentaDesdeDetalles({
        tx,
        empresaId: req.empresa.id,
        usuarioId: req.usuario.id,
        detalles: factura.detalles || [],
        tipoDocumento: 'FACTURA',
        referencia: factura.numeroFactura,
        metadata: { facturaId: factura.id, anulado: true },
        revertir: true,
      });

      // Equipos vendidos con IMEI/serie vuelven a stock (módulo Equipos).
      await revertirVentaSeries(tx, {
        empresaId: req.empresa.id,
        detalles: factura.detalles || [],
        documentoTipo: 'FACTURA',
        documentoId: factura.id,
        numero: factura.numeroFactura,
        usuarioId: req.usuario.id,
        motivo,
      });

      // Equipo recibido en trade-in usado como pago: el saldo vuelve al
      // cliente y el cobro por compensación se anula (módulo Equipos).
      await revertirCompensacionTradeIn(tx, {
        empresaId: req.empresa.id, facturaId: factura.id, usuarioId: req.usuario.id, motivo,
      });

      // Revertir caja/bancos línea-por-línea, con el mismo desglose de pagos
      // que se usó al emitir (si la factura es de antes de este cambio y no
      // trae `pagos`, se cae a una sola línea con el total, como antes).
      const pagosOriginales = Array.isArray(factura.pagos) && factura.pagos.length
        ? factura.pagos
        : [{ formaPago: 'Efectivo', total: factura.importeTotal }];

      for (const pago of pagosOriginales) {
        await registrarMovimientoCaja({
          tx,
          empresaId: req.empresa.id,
          usuarioId: req.usuario.id,
          fecha: new Date(),
          tipo: 'ANULACION_FACTURA',
          monto: Number(pago.total || 0),
          descripcion: `Anulación de factura ${factura.numeroFactura}`,
          referencia: factura.numeroFactura,
          categoria: pago.formaPago || null,
          origenId: factura.id,
          esEfectivo: esEfectivo(pago),
          metadata: { facturaId: factura.id },
        });
      }

      await registrarMovimientosBancariosDeVenta({
        pagos: pagosOriginales,
        empresaId: req.empresa.id,
        fecha: new Date(),
        numero: factura.numeroFactura,
        tipoDocumento: 'factura',
        esReverso: true,
        db: tx,
      });

      return anulada;
    });

    await registrarAuditoria({
      usuarioId: req.usuario.id, accion: 'UPDATE',
      tabla: 'facturas', registroId: factura.id,
      datosAnteriores: { estadoSri: factura.estadoSri, anulada: false },
      datosNuevos:     { estadoSri: updated.estadoSri, anulada: true, anulacionModo: modo, motivoAnulacion: motivo, ncAnulacionId: ncCreada?.id },
      req,
    });

    // El reverso solo aplica si NO se emitió NC — cuando hay NC, el asiento de
    // la NC ya es el reverso contable correcto (doble reverso = doble contabilización).
    if (!ncCreada) {
      try {
        await crearAsientoReversoFacturaAnulada({
          facturaId: factura.id,
          usuarioId: req.usuario.id,
          fecha: new Date(),
        });
      } catch (contErr) {
        console.error('Error creando asiento reverso por anulación:', contErr.message);
      }
    }

    const mensaje = modo === MODOS_ANULACION.NOTA_CREDITO
      ? `Venta anulada con la Nota de Crédito ${ncCreada.numeroNC} (enviando al SRI…). La factura sigue vigente en el SRI y se declara junto con la nota de crédito.`
      : modo === MODOS_ANULACION.SRI_PENDIENTE
        ? `Venta anulada en AELA. IMPORTANTE: anule la factura en el portal del SRI hasta el ${limite?.fecha} y luego pulse "Confirmar anulación en el SRI". Mientras no lo confirme, se declara como venta vigente.`
        : 'Factura anulada correctamente (no estaba autorizada en el SRI).';

    res.json({ ok: true, data: updated, ncAnulacion: ncCreada, ventanaLibreVencida, fechaLimiteSri: limite?.fecha || null, mensaje });

    // Firmar y enviar la NC al SRI de forma asíncrona (sin bloquear la respuesta)
    if (ncCreada && config) {
      setImmediate(() => procesarNCEnSRI(ncCreada.id, ncCreada.xmlGenerado, config));
    }
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ ok: false, error: err.message });
    console.error('Error al anular factura:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// POST /api/facturas/:id/confirmar-anulacion-sri
// El usuario confirma que anuló la factura en el portal del SRI: deja de
// declararse como venta y se informa en <anulados> del ATS.
router.post('/:id/confirmar-anulacion-sri', permitirAnularFacturacion, async (req, res) => {
  try {
    const factura = await prisma.facturas.findFirst({ where: { id: parseInt(req.params.id, 10), empresaId: req.empresa.id } });
    if (!factura) return res.status(404).json({ ok: false, error: 'Factura no encontrada' });
    if (factura.anulacionModo !== MODOS_ANULACION.SRI_PENDIENTE) {
      return res.status(400).json({ ok: false, error: 'La factura no tiene una anulación pendiente en el SRI' });
    }
    const updated = await prisma.facturas.update({
      where: { id: factura.id },
      data: { anulacionModo: MODOS_ANULACION.SRI, estadoSri: 'ANULADO', anulacionSriConfirmadaEn: new Date() },
    });
    await registrarAuditoria({
      usuarioId: req.usuario.id, accion: 'UPDATE', tabla: 'facturas', registroId: factura.id,
      datosAnteriores: { anulacionModo: factura.anulacionModo, estadoSri: factura.estadoSri },
      datosNuevos: { anulacionModo: MODOS_ANULACION.SRI, estadoSri: 'ANULADO' },
      req,
    });
    res.json({ ok: true, data: updated, mensaje: `Anulación de la factura ${factura.numeroFactura} confirmada en el SRI.` });
  } catch (err) {
    console.error('Error al confirmar anulación SRI:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// POST /api/facturas/:id/anular-con-nc
// Para una anulación pendiente en el SRI que ya no se hizo (o venció el
// plazo): emite la nota de crédito. La venta ya se revirtió en AELA al anular,
// así que la NC no genera un segundo asiento de reverso.
router.post('/:id/anular-con-nc', permitirAnularFacturacion, async (req, res) => {
  try {
    const factura = await prisma.facturas.findFirst({ where: { id: parseInt(req.params.id, 10), empresaId: req.empresa.id } });
    if (!factura) return res.status(404).json({ ok: false, error: 'Factura no encontrada' });
    if (factura.anulacionModo !== MODOS_ANULACION.SRI_PENDIENTE) {
      return res.status(400).json({ ok: false, error: 'Solo aplica a facturas con anulación pendiente en el SRI' });
    }
    if (factura.tipoIdentificacionComprador === '07') return res.status(400).json({ ok: false, error: MSJ_CONSUMIDOR_FINAL });
    const config = await getConfigSRI(req.empresa.id);
    if (!config) return res.status(400).json({ ok: false, error: 'Configure primero el SRI para emitir la Nota de Crédito' });
    const nc = await crearNCAnulacion({
      factura, motivo: factura.motivoAnulacion || 'Anulación de la venta', config,
      empresaId: req.empresa.id, usuarioId: req.usuario.id, contabilizar: false,
    });
    const updated = await prisma.facturas.update({ where: { id: factura.id }, data: { anulacionModo: MODOS_ANULACION.NOTA_CREDITO } });
    await registrarAuditoria({
      usuarioId: req.usuario.id, accion: 'UPDATE', tabla: 'facturas', registroId: factura.id,
      datosAnteriores: { anulacionModo: factura.anulacionModo },
      datosNuevos: { anulacionModo: MODOS_ANULACION.NOTA_CREDITO, ncAnulacionId: nc.id },
      req,
    });
    res.json({ ok: true, data: updated, ncAnulacion: nc, mensaje: `Se emitió la Nota de Crédito ${nc.numeroNC} (enviando al SRI…). La factura sigue vigente en el SRI y se declara junto con la nota de crédito.` });
    setImmediate(() => procesarNCEnSRI(nc.id, nc.xmlGenerado, config));
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ ok: false, error: err.message });
    console.error('Error al emitir NC de anulación:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// GET /api/facturas/:id/pdf — descarga RIDE PDF
router.get('/:id/pdf', permitirVerFacturacion, async (req, res) => {
  try {
    const factura = await prisma.facturas.findFirst({
      where: { id: parseInt(req.params.id, 10), empresaId: req.empresa.id },
    });
    if (!factura) return res.status(404).json({ ok: false, error: 'Factura no encontrada' });

    const config  = await getConfigSRI(req.empresa.id);
    const pdfPath = path.join(DIR_FACTURAS, `factura-${factura.id}.pdf`);

    // Siempre regenerar: el logo o el estado de autorización pueden haber cambiado
    const enlacePublico = sri.construirEnlacePublicoFactura({ tenantSlug: req.tenant?.slug, numeroFactura: factura.numeroFactura });
    await sri.generarRIDEFactura(factura, config || {}, pdfPath, { enlacePublico });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename=factura-${factura.numeroFactura}.pdf`);
    fs.createReadStream(pdfPath).pipe(res);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// POST /api/facturas/:id/reenviar-correo — reenvía el RIDE de una factura
// autorizada al comprador (o a otro correo indicado) y registra el resultado.
router.post('/:id/reenviar-correo', permitirEmitirFacturacion, async (req, res) => {
  try {
    const factura = await prisma.facturas.findFirst({
      where: { id: parseInt(req.params.id, 10), empresaId: req.empresa.id },
    });
    if (!factura) return res.status(404).json({ ok: false, error: 'Factura no encontrada' });
    if (factura.anulada || factura.estadoSri !== 'AUTORIZADO') {
      return res.status(400).json({ ok: false, error: 'Solo se puede enviar por correo una factura autorizada y no anulada' });
    }
    const destinatario = String(req.body?.email || factura.emailComprador || '').trim();
    if (!destinatario) return res.status(400).json({ ok: false, error: 'La factura no tiene correo del comprador; indique uno' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(destinatario)) {
      return res.status(400).json({ ok: false, error: 'Correo electrónico inválido' });
    }

    const config  = await getConfigSRI(req.empresa.id);
    const pdfPath = path.join(DIR_FACTURAS, `factura-${factura.id}.pdf`);
    const enlacePublico = sri.construirEnlacePublicoFactura({ tenantSlug: req.tenant?.slug, numeroFactura: factura.numeroFactura });
    await sri.generarRIDEFactura(factura, config || {}, pdfPath, { enlacePublico });

    const resultado = await enviarCorreoFactura({ db: prisma, factura, config, pdfPath, destinatario });
    const actualizada = await prisma.facturas.findUnique({
      where: { id: factura.id },
      select: { correoEstado: true, correoDestinatario: true, correoEnviadoEn: true, correoError: true, correoIntentos: true },
    });
    if (resultado.estado !== 'ENVIADO') {
      return res.status(502).json({ ok: false, error: `No se pudo enviar el correo: ${resultado.error || resultado.estado}`, data: actualizada });
    }
    res.json({ ok: true, mensaje: `Factura enviada a ${destinatario}`, data: actualizada });
  } catch (err) {
    console.error('POST /facturas/:id/reenviar-correo:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// GET /api/facturas/:id/recibo — recibo POS (pequeño, para impresora térmica)
router.get('/:id/recibo', permitirVerFacturacion, async (req, res) => {
  try {
    const factura = await prisma.facturas.findFirst({
      where: { id: parseInt(req.params.id, 10), empresaId: req.empresa.id },
    });
    if (!factura) return res.status(404).json({ ok: false, error: 'Factura no encontrada' });

    const config  = await getConfigSRI(req.empresa.id);
    const pdfPath = path.join(DIR_FACTURAS, `recibo-${factura.id}.pdf`);

    // Siempre regenerar (el recibo es pequeño y cambia si se autoriza)
    const enlacePublico = sri.construirEnlacePublicoFactura({ tenantSlug: req.tenant?.slug, numeroFactura: factura.numeroFactura });
    await sri.generarReciboPOS(factura, config || {}, pdfPath, { enlacePublico });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename=recibo-${factura.numeroFactura}.pdf`);
    fs.createReadStream(pdfPath).pipe(res);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// GET /api/facturas/:id/xml — descarga XML
router.get('/:id/xml', permitirVerFacturacion, async (req, res) => {
  try {
    const factura = await prisma.facturas.findFirst({
      where: { id: parseInt(req.params.id, 10), empresaId: req.empresa.id },
    });
    if (!factura) return res.status(404).json({ ok: false, error: 'Factura no encontrada' });

    const xml = factura.xmlAutorizado || factura.xmlFirmado || factura.xmlGenerado;
    if (!xml) return res.status(404).json({ ok: false, error: 'Sin XML disponible' });

    res.setHeader('Content-Type', 'application/xml');
    res.setHeader('Content-Disposition', `attachment; filename=factura-${factura.numeroFactura}.xml`);
    res.send(xml);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// ────────────────────────────────────────────────────────────────────────────
// NOTAS DE CRÉDITO
// ────────────────────────────────────────────────────────────────────────────

// GET /api/facturas/notas-credito/exportar/xlsx
router.get('/notas-credito/exportar/xlsx', permitirVerFacturacion, async (req, res) => {
  try {
    const ExcelJS = require('exceljs');
    const ncs = await prisma.notas_credito.findMany({
      where: { empresaId: req.empresa.id },
      orderBy: { createdAt: 'desc' },
      take: 5000,
      select: {
        numeroNC: true, fechaEmision: true, razonSocialComprador: true, identificacionComprador: true,
        importeTotal: true, estadoSri: true, motivoModificacion: true, numeroFacturaAfectada: true,
      },
    });

    // Mismo fix que /facturas/exportar/xlsx: exceljs en vez de xlsx, para
    // que Total/Fecha salgan como número/fecha real, no texto.
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'AELA ERP';
    workbook.created = new Date();
    const ws = workbook.addWorksheet('NC Emitidas');
    ws.columns = [
      { header: 'N° NC',             key: 'numeroNC',   width: 22 },
      { header: 'Fecha',             key: 'fecha',      width: 12 },
      { header: 'Cliente',           key: 'cliente',    width: 36 },
      { header: 'CI/RUC',            key: 'ciRuc',      width: 14 },
      { header: 'Factura Afectada',  key: 'facturaAfectada', width: 22 },
      { header: 'Total',             key: 'total',      width: 10 },
      { header: 'Estado SRI',        key: 'estadoSri',  width: 16 },
      { header: 'Motivo',            key: 'motivo',     width: 40 },
    ];
    ws.getRow(1).eachCell((cell) => {
      cell.font = { bold: true, color: { argb: 'FF1E293B' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
      cell.border = { bottom: { style: 'thin', color: { argb: 'FF94A3B8' } } };
    });

    ncs.forEach((nc) => {
      const fila = ws.addRow({
        numeroNC: nc.numeroNC,
        fecha: nc.fechaEmision ? new Date(nc.fechaEmision) : null,
        cliente: nc.razonSocialComprador,
        ciRuc: nc.identificacionComprador,
        facturaAfectada: nc.numeroFacturaAfectada,
        total: Number(nc.importeTotal || 0),
        estadoSri: nc.estadoSri || '',
        motivo: nc.motivoModificacion || '',
      });
      fila.getCell('fecha').numFmt = 'dd/mm/yyyy';
      fila.getCell('total').numFmt = '"$"#,##0.00';
    });
    ws.views = [{ state: 'frozen', ySplit: 1 }];

    const fecha = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="notas-credito-${fecha}.xlsx"`);
    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('GET /notas-credito/exportar/xlsx:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// GET /api/facturas/notas-credito/exportar/pdf
router.get('/notas-credito/exportar/pdf', permitirVerFacturacion, async (req, res) => {
  try {
    const PDFDocument = require('pdfkit');
    const { registrarFuentesPdf } = require('../utils/pdfFonts');
    const [ncs, cfg] = await Promise.all([
      prisma.notas_credito.findMany({
        where: { empresaId: req.empresa.id },
        orderBy: { createdAt: 'desc' },
        take: 5000,
        select: {
          numeroNC: true, fechaEmision: true, razonSocialComprador: true, identificacionComprador: true,
          importeTotal: true, estadoSri: true, numeroFacturaAfectada: true,
        },
      }),
      prisma.configuracion_sri.findFirst({ where: { empresaId: req.empresa.id }, select: { razonSocial: true, ruc: true } }),
    ]);

    const fecha = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="notas-credito-${fecha}.pdf"`);

    const ML = 32, W = 531, ROWH = 14, NEGRO = '#1e293b', GRIS = '#64748b', VERDE = '#0f766e';
    const COLS = [
      { x: ML,      w: 110, label: 'N° NC',          align: 'left'  },
      { x: ML+110,  w: 52,  label: 'Fecha',          align: 'left'  },
      { x: ML+162,  w: 175, label: 'Cliente',        align: 'left'  },
      { x: ML+337,  w: 72,  label: 'CI/RUC',         align: 'left'  },
      { x: ML+409,  w: 80,  label: 'Fact. afectada', align: 'left'  },
      { x: ML+489,  w: 42,  label: 'Total',          align: 'right' },
    ];

    const doc = new PDFDocument({ size: 'A4', margins: { top: 32, bottom: 32, left: 32, right: 32 }, autoFirstPage: true });
    registrarFuentesPdf(doc);
    doc.pipe(res);

    let y = 32;
    doc.fontSize(12).font('Helvetica-Bold').fillColor(NEGRO).text(cfg?.razonSocial || '', ML, y, { width: W });
    y = doc.y + 2;
    doc.fontSize(8).font('Helvetica').fillColor(GRIS).text(`RUC: ${cfg?.ruc || '—'}  |  Generado: ${new Date().toLocaleString('es-EC', { timeZone: 'America/Guayaquil' })}`, ML, y, { width: W });
    y = doc.y + 8;
    doc.fontSize(13).font('Helvetica-Bold').fillColor(VERDE).text('NOTAS DE CRÉDITO EMITIDAS', ML, y, { width: W });
    y = doc.y + 4;
    doc.fontSize(7.5).font('Helvetica').fillColor(GRIS).text(`${ncs.length} registro(s)`, ML, y, { width: W });
    y = doc.y + 10;
    doc.moveTo(ML, y).lineTo(ML + W, y).lineWidth(1).stroke(VERDE);
    y += 6;

    const drawColHeaders = () => {
      doc.rect(ML, y - 1, W, ROWH + 2).fill('#ecfeff');
      doc.fontSize(7.5).font('Helvetica-Bold').fillColor(VERDE);
      COLS.forEach(c => doc.text(c.label, c.x, y, { width: c.w, align: c.align, lineBreak: false }));
      y += ROWH;
      doc.moveTo(ML, y).lineTo(ML + W, y).lineWidth(0.4).stroke('#94a3b8');
      y += 3;
    };
    drawColHeaders();

    const fmtDate = (v) => v ? new Date(v).toLocaleDateString('es-EC') : '';
    const fmtNum  = (v) => `$${Number(v || 0).toFixed(2)}`;

    let totTotal = 0;
    for (let i = 0; i < ncs.length; i++) {
      const nc = ncs[i];
      if (y > doc.page.height - 64) { doc.addPage(); y = 32; drawColHeaders(); }
      if (i % 2 === 1) doc.rect(ML, y - 1, W, ROWH + 1).fill('#f8fafc');
      doc.fontSize(7.5).font('Helvetica').fillColor(NEGRO);
      const cells = [nc.numeroNC, fmtDate(nc.fechaEmision), (nc.razonSocialComprador || '').slice(0, 30), nc.identificacionComprador, nc.numeroFacturaAfectada || '', fmtNum(nc.importeTotal)];
      COLS.forEach((c, j) => doc.text(cells[j], c.x, y, { width: c.w, align: c.align, lineBreak: false }));
      y += ROWH;
      totTotal += Number(nc.importeTotal || 0);
    }

    if (y > doc.page.height - 48) { doc.addPage(); y = 32; }
    doc.moveTo(ML, y).lineTo(ML + W, y).lineWidth(0.6).stroke('#94a3b8');
    y += 4;
    doc.rect(ML, y - 1, W, ROWH + 2).fill('#ecfeff');
    doc.fontSize(7.5).font('Helvetica-Bold').fillColor(VERDE);
    COLS.forEach((c, i) => doc.text(i === 0 ? 'TOTALES' : (i === 5 ? fmtNum(totTotal) : ''), c.x, y, { width: c.w, align: c.align, lineBreak: false }));
    doc.end();
  } catch (err) {
    console.error('GET /notas-credito/exportar/pdf:', err);
    if (!res.headersSent) res.status(500).json({ ok: false, error: err.message });
  }
});

// GET /api/facturas/notas-credito — lista
router.get('/notas-credito/lista', permitirVerFacturacion, async (req, res) => {
  try {
    const ncs = await prisma.notas_credito.findMany({
      where: { empresaId: req.empresa.id },
      orderBy: { createdAt: 'desc' },
    });
    res.json({ ok: true, data: ncs });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// POST /api/facturas/notas-credito — emitir NC contra una factura
router.post('/notas-credito', permitirEmitirFacturacion, async (req, res) => {
  try {
    const config = await getConfigSRI(req.empresa.id);
    if (!config) return res.status(400).json({ ok: false, error: 'Configure primero el SRI' });

    const {
      facturaId,
      motivoModificacion,
      detalles: detallesBody,
      establecimiento: establecimientoBody,
      puntoEmision: puntoEmisionBody,
    } = req.body;

    if (!facturaId || !motivoModificacion || !detallesBody?.length) {
      return res.status(400).json({ ok: false, error: 'Faltan datos para la Nota de Crédito' });
    }

    const factura = await prisma.facturas.findFirst({
      where: { id: parseInt(facturaId, 10), empresaId: req.empresa.id },
    });
    if (!factura) return res.status(404).json({ ok: false, error: 'Factura origen no encontrada' });
    if (factura.anulada) {
      return res.status(400).json({ ok: false, error: 'No se puede emitir Nota de Crédito sobre una factura anulada' });
    }
    // Res. SRI NAC-DGERCGC25-00000014, Art. 3 (vigente desde 2026-01-01): no
    // procede Nota de Crédito sobre facturas a "Consumidor Final" (tipo '07')
    // ya autorizadas por el SRI.
    if (factura.tipoIdentificacionComprador === '07' && factura.estadoSri === 'AUTORIZADO') {
      return res.status(400).json({
        ok: false,
        error: 'No se puede emitir Nota de Crédito sobre una factura a "Consumidor Final" ya autorizada por el SRI (Resolución NAC-DGERCGC25-00000014, Art. 3, vigente desde 2026-01-01).',
      });
    }

    // Devolución de equipos con IMEI/serie (módulo Equipos): se valida antes de
    // reservar el secuencial. Sin devoluciones los detalles quedan iguales.
    let detalles;
    let unidadesDevueltas;
    try {
      ({ detalles, unidades: unidadesDevueltas } = await prepararDevolucionNC(prisma, {
        empresaId: req.empresa.id, factura, detalles: detallesBody,
      }));
    } catch (e) {
      if (e?.status) return res.status(e.status).json({ ok: false, error: e.message });
      throw e;
    }

    // Punto de venta: el elegido explícitamente, o por defecto el mismo de la
    // factura original que se está corrigiendo.
    const establecimiento = String(establecimientoBody || factura.establecimiento || config.establecimiento || '001').padStart(3, '0');
    const puntoEmision = String(puntoEmisionBody || factura.puntoEmision || config.puntoEmision || '001').padStart(3, '0');

    // Siguiente secuencial de NC (respeta secuencial inicial configurado),
    // filtrado por establecimiento+puntoEmision.
    const lastNC = await prisma.notas_credito.findFirst({
      where: { empresaId: req.empresa.id, establecimiento, puntoEmision },
      orderBy: { secuencial: 'desc' },
    });
    const maxEnBD_nc = lastNC ? (parseInt(String(lastNC.secuencial), 10) || 0) : 0;
    const secuencialNum_nc = await siguienteSecuencial(
      prisma, req.empresa.id, establecimiento, puntoEmision,
      maxEnBD_nc, 'secInicialNotaCredito'
    );
    const secuencial = String(secuencialNum_nc).padStart(9, '0');

    const fecha = new Date();
    const claveAcceso = sri.generarClaveAcceso({
      fecha,
      tipoCod:    '04',
      ruc:        config.ruc,
      ambiente:   config.ambiente,
      estab:      establecimiento,
      ptoEmi:     puntoEmision,
      secuencial,
    });
    const numeroNC = sri.formatearNumeroFactura(establecimiento, puntoEmision, secuencial);

    const { xml, totales } = sri.generarXMLNotaCredito({
      claveAcceso, secuencial, fechaEmision: fecha,
      tipoIdentificacionComprador: factura.tipoIdentificacionComprador,
      identificacionComprador:     factura.identificacionComprador,
      razonSocialComprador:        factura.razonSocialComprador,
      numeroFacturaAfectada:       factura.numeroFactura,
      fechaEmisionDocSustento:     factura.fechaEmision,
      motivoModificacion,
      detalles,
    }, await configEmision(config, { empresaId: config.empresaId, establecimiento, puntoEmision }));

    const nc = await prisma.$transaction(async (tx) => {
      const creada = await tx.notas_credito.create({
      data: {
        empresaId: req.empresa.id,
        claveAcceso, numeroNC, secuencial,
        establecimiento, puntoEmision,
        tipoIdentificacionComprador: factura.tipoIdentificacionComprador,
        identificacionComprador:     factura.identificacionComprador,
        razonSocialComprador:        factura.razonSocialComprador,
        facturaId:                   factura.id,
        numeroFacturaAfectada:       factura.numeroFactura,
        fechaEmisionDocSustento:     factura.fechaEmision,
        motivoModificacion,
        fechaEmision:                fecha,
        totalSinImpuestos:           totales.totalSinImpuestos,
        totalIva:                    totales.totalIva,
        importeTotal:                totales.importeTotal,
        detalles,
        estadoSri:                   'PENDIENTE_FIRMA',
        xmlGenerado:                 xml,
        emisorId:                    req.usuario.id,
      },
      });
      // Los equipos devueltos vuelven a stock y suman al inventario.
      await aplicarDevolucionNC(tx, {
        empresaId: req.empresa.id,
        unidades: unidadesDevueltas,
        notaCreditoId: creada.id,
        numero: numeroNC,
        usuarioId: req.usuario.id,
        motivo: motivoModificacion,
      });
      return creada;
    }, { maxWait: 10000, timeout: 30000 });

    await registrarAuditoria({
      usuarioId: req.usuario.id, accion: 'CREATE',
      tabla: 'notas_credito', registroId: nc.id,
      datosNuevos: { numeroNC, facturaId, ...(unidadesDevueltas.length ? { equiposDevueltos: unidadesDevueltas.map((u) => u.identificadorPrincipal) } : {}) },
      req,
    });

    try {
      await crearAsientoNotaCreditoEmitida({
        notaCreditoId: nc.id,
        usuarioId: req.usuario.id,
        fecha,
      });
    } catch (contErr) {
      console.error('Error creando asiento automático de nota de crédito:', contErr.message);
    }

    res.status(201).json({ ok: true, data: nc });

    // Firmar y enviar la NC al SRI de forma asíncrona
    setImmediate(() => procesarNCEnSRI(nc.id, xml, config));
  } catch (err) {
    if (Number.isInteger(err?.status) && err.status >= 400 && err.status < 500) return res.status(err.status).json({ ok: false, error: err.message });
    console.error('Error al crear NC:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// GET /api/facturas/notas-credito/:id/pdf
router.get('/notas-credito/:id/pdf', permitirVerFacturacion, async (req, res) => {
  try {
    const nc = await prisma.notas_credito.findFirst({
      where: { id: parseInt(req.params.id, 10), empresaId: req.empresa.id },
    });
    if (!nc) return res.status(404).json({ ok: false, error: 'NC no encontrada' });

    const config  = await getConfigSRI(req.empresa.id);
    const pdfPath = path.join(DIR_FACTURAS, `nc-${nc.id}.pdf`);

    if (!fs.existsSync(pdfPath)) {
      await sri.generarRIDENotaCredito(nc, config || {}, pdfPath);
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename=nc-${nc.numeroNC}.pdf`);
    fs.createReadStream(pdfPath).pipe(res);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// POST /api/facturas/notas-credito/:id/reenviar — reintento manual de firma/envío al SRI
router.post('/notas-credito/:id/reenviar', permitirEmitirFacturacion, async (req, res) => {
  try {
    const nc = await prisma.notas_credito.findFirst({
      where: { id: parseInt(req.params.id, 10), empresaId: req.empresa.id },
    });
    if (!nc) return res.status(404).json({ ok: false, error: 'NC no encontrada' });
    if (nc.estadoSri === 'AUTORIZADO') {
      return res.status(400).json({ ok: false, error: 'La Nota de Crédito ya está autorizada por el SRI' });
    }

    const config = await getConfigSRI(req.empresa.id);
    if (!config) return res.status(400).json({ ok: false, error: 'Sin configuración SRI' });

    // Procesar de forma síncrona (igual que factura reenviar) para devolver el estado real
    await procesarNCEnSRI(nc.id, nc.xmlGenerado || nc.xmlFirmado, config);
    const updated = await prisma.notas_credito.findUnique({ where: { id: nc.id } });
    const msjNc = updated.mensajesSri;
    const errDetalleNc = (() => {
      const msgs = msjNc?.mensajes || msjNc?.recepcion?.mensajes;
      if (!Array.isArray(msgs) || !msgs.length) return '';
      return ' — ' + msgs.map(m => m.identificador ? `${m.identificador}: ${m.mensaje}` : m.mensaje).join('; ');
    })();
    res.json({ ok: true, data: updated, mensaje: `Estado actual: ${updated.estadoSri}${errDetalleNc}` });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/facturas/reportes/tributario?mes=MM&anio=YYYY
// Resumen mensual para declaración de IVA (Formulario 104)
// Devuelve: facturas, notas de crédito y retenciones del período
// ─────────────────────────────────────────────────────────────────────────────
router.get('/reportes/tributario', permitirReportesTributarios, async (req, res) => {
  try {
    const db = req.prisma || prisma;
    const mes  = parseInt(req.query.mes)  || mesAnioActualEC().mes;
    const anio = parseInt(req.query.anio) || mesAnioActualEC().anio;
    const empresaId = req.empresa.id;

    const desde = new Date(anio, mes - 1, 1);
    const hasta = new Date(anio, mes, 0, 23, 59, 59, 999); // último día del mes
    const filtroFecha = { gte: desde, lte: hasta };

    // ── Facturas del período (ventas) ─────────────────────────────────────────
    // Solo AUTORIZADO/HISTORICO son ventas reales — mismo criterio que
    // Dashboard (empresas.js) y declaraciones.js. Una factura RECHAZADA o
    // atascada en PENDIENTE_FIRMA/ENVIADO/ERROR nunca llegó a ser válida.
    const facturas = await db.facturas.findMany({
      where: { empresaId, fechaEmision: filtroFecha, anulada: false, estadoSri: { in: ['AUTORIZADO', 'HISTORICO'] } },
      select: {
        id: true, numeroFactura: true, fechaEmision: true,
        razonSocialComprador: true, identificacionComprador: true,
        subtotal0: true, subtotal5: true, subtotal8: true, subtotal12: true, subtotal15: true, totalIva: true, importeTotal: true,
        estadoSri: true,
      },
      orderBy: { fechaEmision: 'asc' },
    });

    // ── Notas de crédito emitidas del período ─────────────────────────────────
    const notasCredito = await db.notas_credito.findMany({
      where: { empresaId, fechaEmision: filtroFecha, estadoSri: 'AUTORIZADO' },
      select: {
        id: true, numeroNC: true, fechaEmision: true,
        razonSocialComprador: true, identificacionComprador: true,
        totalSinImpuestos: true, totalIva: true, importeTotal: true,
        estadoSri: true,
      },
      orderBy: { fechaEmision: 'asc' },
    });

    // ── Retenciones emitidas del período (a proveedores — obligación F103) ────
    const retenciones = await db.retenciones.findMany({
      where: { empresaId, fechaEmision: filtroFecha, anulada: false, estadoSri: 'AUTORIZADO' },
      select: {
        id: true, numeroRetencion: true, fechaEmision: true,
        razonSocialProveedor: true, identificacionProveedor: true,
        totalRetenido: true, estadoSri: true, impuestos: true,
      },
      orderBy: { fechaEmision: 'asc' },
    });

    // ── Compras del período — mismos filtros que el F104 real ─────────────────
    // Excluye receptorEsRuc===false (facturado a cédula personal) salvo que el
    // contador la haya aprobado o sea de antes del corte (ver comprasFiscal.js),
    // y excluye siempre esGastoPersonal===true; receptorEsRuc null (compras
    // manuales/históricas sin XML) sí se incluye. Ver declaraciones.js /f104.
    const compras = await db.facturas_compra.findMany({
      where: {
        empresaId, fechaEmision: filtroFecha, anulada: false,
        esGastoPersonal: { not: true },
        OR: condicionComprasDeducibles(),
      },
      select: {
        id: true, numeroFactura: true, fechaEmision: true,
        razonSocialProveedor: true, identificacionProveedor: true,
        subtotal0: true, subtotal5: true, subtotal8: true, subtotal12: true, subtotal15: true, totalIva: true, importeTotal: true,
      },
      orderBy: { fechaEmision: 'asc' },
    });

    // ── Liquidaciones de compra del período (crédito fiscal adicional) ────────
    const liquidaciones = await db.liquidaciones_compra.findMany({
      where: { empresaId, fechaEmision: filtroFecha, anulada: false, estadoSri: 'AUTORIZADO' },
      select: { subtotal0: true, subtotal12: true, subtotal15: true, totalIva: true },
    });

    // ── Notas de crédito recibidas de proveedores del período (tipo SRI 04) ───
    const notasCreditoRecibidas = await db.docs_recibidos_otros.findMany({
      where: { empresaId, tipoDocumento: '04', fechaEmision: filtroFecha },
      select: {
        id: true, fechaEmision: true, razonSocialEmisor: true, rucEmisor: true,
        claveAcceso: true, importeTotal: true, xmlAutorizado: true,
      },
      orderBy: { fechaEmision: 'asc' },
    });

    // ── Retenciones que los clientes le practican a la empresa (crédito real
    //    del F104 — no confundir con `retenciones`, que la empresa emite a
    //    sus proveedores y es obligación del F103) ─────────────────────────
    const retencionesRecibidas = await db.retenciones_recibidas.findMany({
      where: { empresaId, fechaEmision: filtroFecha, anulada: false },
      select: { totalRetencionIva: true, totalRetencionRenta: true },
    });

    const d = (v) => parseFloat(v || 0);

    // ── Totales ────────────────────────────────────────────────────────────
    const totVentas = facturas.reduce((acc, f) => ({
      subtotal0:    acc.subtotal0    + d(f.subtotal0),
      subtotal5:    acc.subtotal5    + d(f.subtotal5),
      subtotal8:    acc.subtotal8    + d(f.subtotal8),
      subtotal12:   acc.subtotal12   + d(f.subtotal12),
      subtotal15:   acc.subtotal15   + d(f.subtotal15),
      totalIva:     acc.totalIva     + d(f.totalIva),
      importeTotal: acc.importeTotal + d(f.importeTotal),
    }), { subtotal0: 0, subtotal5: 0, subtotal8: 0, subtotal12: 0, subtotal15: 0, totalIva: 0, importeTotal: 0 });

    const totNC = notasCredito.reduce((acc, nc) => ({
      totalSinImpuestos: acc.totalSinImpuestos + d(nc.totalSinImpuestos),
      totalIva:          acc.totalIva          + d(nc.totalIva),
      importeTotal:      acc.importeTotal      + d(nc.importeTotal),
    }), { totalSinImpuestos: 0, totalIva: 0, importeTotal: 0 });

    const totCompras = compras.reduce((acc, c) => ({
      subtotal0:    acc.subtotal0    + d(c.subtotal0),
      subtotal5:    acc.subtotal5    + d(c.subtotal5),
      subtotal8:    acc.subtotal8    + d(c.subtotal8),
      subtotal12:   acc.subtotal12   + d(c.subtotal12),
      subtotal15:   acc.subtotal15   + d(c.subtotal15),
      totalIva:     acc.totalIva     + d(c.totalIva),
      importeTotal: acc.importeTotal + d(c.importeTotal),
    }), { subtotal0: 0, subtotal5: 0, subtotal8: 0, subtotal12: 0, subtotal15: 0, totalIva: 0, importeTotal: 0 });

    const totLiq = liquidaciones.reduce((acc, l) => ({
      subtotal0:  acc.subtotal0  + d(l.subtotal0),
      subtotal12: acc.subtotal12 + d(l.subtotal12),
      subtotal15: acc.subtotal15 + d(l.subtotal15),
      totalIva:   acc.totalIva   + d(l.totalIva),
    }), { subtotal0: 0, subtotal12: 0, subtotal15: 0, totalIva: 0 });

    // El IVA de cada NC recibida se extrae de su propio xmlAutorizado (mismo
    // patrón que declaraciones.js /f104) — docs_recibidos_otros solo guarda el
    // importeTotal bruto, no el desglose base/IVA.
    const totNCRecibidas = notasCreditoRecibidas.reduce((acc, nc) => {
      const parsed = sri.parsearNotaCreditoRecibidaXml(nc.xmlAutorizado);
      return {
        importeTotal: acc.importeTotal + d(nc.importeTotal),
        iva:          acc.iva          + parsed.iva,
      };
    }, { importeTotal: 0, iva: 0 });
    totNCRecibidas.iva = parseFloat(totNCRecibidas.iva.toFixed(2));

    // Retención IVA/Renta emitida a proveedores (impuestos: [{codigo, valorRetenido}])
    let retencionIvaEmitida = 0;
    let retencionRentaEmitida = 0;
    retenciones.forEach(ret => {
      const imps = typeof ret.impuestos === 'string' ? JSON.parse(ret.impuestos) : (ret.impuestos || []);
      imps.forEach(imp => {
        if (String(imp.codigo) === '2') retencionIvaEmitida += d(imp.valorRetenido);
        if (String(imp.codigo) === '1') retencionRentaEmitida += d(imp.valorRetenido);
      });
    });

    const retencionIvaRecibida = retencionesRecibidas.reduce((s, r) => s + d(r.totalRetencionIva), 0);
    const retencionRentaRecibida = retencionesRecibidas.reduce((s, r) => s + d(r.totalRetencionRenta), 0);

    // ── IVA a pagar/crédito, igual fórmula que Declaraciones → F104:
    //    IVA en ventas (neto de NC emitidas) - crédito fiscal de compras
    //    (compras + liquidaciones, neto de NC recibidas de proveedores) -
    //    retenciones de IVA que los CLIENTES le practicaron a la empresa. Las
    //    retenciones EMITIDAS a proveedores son obligación del F103, no
    //    reducen este cálculo.
    const ivaVentasNeto     = parseFloat((totVentas.totalIva - totNC.totalIva).toFixed(2));
    const ivaCreditoFiscal  = parseFloat((totCompras.totalIva + totLiq.totalIva - totNCRecibidas.iva).toFixed(2));
    const ivaNeto = parseFloat((ivaVentasNeto - ivaCreditoFiscal - retencionIvaRecibida).toFixed(2));

    res.json({
      ok: true,
      data: {
        periodo: { mes, anio, label: `${String(mes).padStart(2,'0')}/${anio}` },
        facturas,
        notasCredito,
        retenciones,
        compras,
        liquidaciones,
        notasCreditoRecibidas,
        resumen: {
          ventas: {
            subtotal0:    parseFloat(totVentas.subtotal0.toFixed(2)),
            subtotal5:    parseFloat(totVentas.subtotal5.toFixed(2)),
            subtotal8:    parseFloat(totVentas.subtotal8.toFixed(2)),
            subtotal12:   parseFloat(totVentas.subtotal12.toFixed(2)),
            subtotal15:   parseFloat(totVentas.subtotal15.toFixed(2)),
            totalIva:     parseFloat(totVentas.totalIva.toFixed(2)),
            importeTotal: parseFloat(totVentas.importeTotal.toFixed(2)),
            cantidadFacturas: facturas.length,
          },
          notasCredito: {
            totalSinImpuestos: parseFloat(totNC.totalSinImpuestos.toFixed(2)),
            totalIva:          parseFloat(totNC.totalIva.toFixed(2)),
            importeTotal:      parseFloat(totNC.importeTotal.toFixed(2)),
            cantidad:          notasCredito.length,
          },
          compras: {
            subtotal0:    parseFloat(totCompras.subtotal0.toFixed(2)),
            subtotal5:    parseFloat(totCompras.subtotal5.toFixed(2)),
            subtotal8:    parseFloat(totCompras.subtotal8.toFixed(2)),
            subtotal12:   parseFloat(totCompras.subtotal12.toFixed(2)),
            subtotal15:   parseFloat(totCompras.subtotal15.toFixed(2)),
            totalIva:     parseFloat(totCompras.totalIva.toFixed(2)),
            importeTotal: parseFloat(totCompras.importeTotal.toFixed(2)),
            cantidad:     compras.length,
            liquidaciones: {
              subtotal0:  parseFloat(totLiq.subtotal0.toFixed(2)),
              subtotal12: parseFloat(totLiq.subtotal12.toFixed(2)),
              subtotal15: parseFloat(totLiq.subtotal15.toFixed(2)),
              totalIva:   parseFloat(totLiq.totalIva.toFixed(2)),
              cantidad:   liquidaciones.length,
            },
            ivaCreditoFiscal,
          },
          notasCreditoRecibidas: {
            importeTotal: parseFloat(totNCRecibidas.importeTotal.toFixed(2)),
            iva:          totNCRecibidas.iva,
            cantidad:     notasCreditoRecibidas.length,
          },
          retenciones: {
            retencionIvaCobrada:    parseFloat(retencionIvaEmitida.toFixed(2)),
            retencionRentaCobrada:  parseFloat(retencionRentaEmitida.toFixed(2)),
            cantidad:               retenciones.length,
          },
          retencionesRecibidas: {
            retencionIva:   parseFloat(retencionIvaRecibida.toFixed(2)),
            retencionRenta: parseFloat(retencionRentaRecibida.toFixed(2)),
            cantidad:       retencionesRecibidas.length,
          },
          ivaVentasNeto,
          ivaCreditoFiscal,
          ivaNeto, // IVA resultante a declarar (misma fórmula que F104, sin crédito tributario arrastrado)
        },
      },
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// ────────────────────────────────────────────────────────────────────────────
// IMPORTACIÓN MASIVA DE FACTURAS HISTÓRICAS
// ────────────────────────────────────────────────────────────────────────────

const {
  leerExcel,
  validarFila,
  construirDetalles,
  generarPlantilla,
} = require('../utils/importarFacturasHistoricas');
const { parsearFacturaXML } = require('../utils/importarFacturasVentaXML');
const { crearAsientoFacturaAutorizada: _crearAsientoXml } = require('../utils/contabilidad');

const uploadImportacion = multer({
  storage: multer.memoryStorage(),
  limits:  { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (/\.(xlsx|xls|csv)$/i.test(file.originalname)) {
      cb(null, true);
    } else {
      cb(new Error('Solo se aceptan archivos .xlsx, .xls o .csv'));
    }
  },
});

// Wrapper que convierte errores de multer en respuestas JSON
function multerImportacion(req, res, next) {
  uploadImportacion.single('archivo')(req, res, (err) => {
    if (err) return res.status(400).json({ ok: false, error: err.message });
    next();
  });
}

// Importación de ventas desde XML autorizados (2026-12-19): para los
// contadores cuyos clientes facturan fuera de AELA (p. ej. en el facturador
// gratuito del SRI). Sin límite de fecha: sirven también las facturas de hoy.
// Acepta XML sueltos y/o .zip (campo "archivos", o "archivo" por
// compatibilidad), con o sin el sobre <autorizacion> del portal del SRI, y
// también las claves de acceso (AELA descarga el XML del SRI). Solo entran
// facturas cuyo RUC emisor es el de la empresa. Ver utils/importarVentasXmlLote.js.
const lote = require('../utils/importarVentasXmlLote');
const uploadImportacionXml = multer({
  storage: multer.memoryStorage(),
  limits:  { fileSize: 20 * 1024 * 1024, files: lote.MAX_ARCHIVOS },
  fileFilter: (_req, file, cb) => {
    if (/\.(zip|xml)$/i.test(file.originalname)) cb(null, true);
    else cb(new Error(`"${file.originalname}": solo se aceptan archivos .xml o .zip`));
  },
});
function multerImportacionXml(req, res, next) {
  uploadImportacionXml.fields([{ name: 'archivos', maxCount: lote.MAX_ARCHIVOS }, { name: 'archivo', maxCount: 1 }])(req, res, (err) => {
    if (err) return res.status(400).json({ ok: false, error: err.message });
    req.archivosXml = [...(req.files?.archivos || []), ...(req.files?.archivo || [])];
    next();
  });
}

// Adapta el shape de parsearFacturaXML() al mismo "datos" que ya consume el
// wizard de vista previa (fecha/razonSocial/subtotalExento/subtotalGravado/
// ivaTotal/importeTotal/parsedNum/numeroAutorizacion) — misma tabla, sin
// tener que duplicar el frontend para el modo XML.
function adaptarDatosXmlAPreview(d) {
  return {
    fecha: d.fechaEmision,
    razonSocial: d.razonSocialComprador,
    descripcion: d.detalles.map((it) => it.descripcion).slice(0, 2).join(' / ') || 'Factura importada desde XML',
    subtotalExento: round2XmlImport(d.subtotal0 + d.subtotalNoObjetoIva),
    subtotalGravado: round2XmlImport(d.subtotal5 + (d.subtotal8 || 0) + d.subtotal15),
    ivaTotal: d.totalIva,
    importeTotal: d.importeTotal,
    parsedNum: { estab: d.numeroFactura.split('-')[0], ptoEmi: d.numeroFactura.split('-')[1], secuencial: d.secuencial },
    numeroAutorizacion: d.numeroAutorizacion,
    claveAcceso: d.claveAcceso,
  };
}
function round2XmlImport(n) { return Math.round((Number(n) || 0) * 100) / 100; }

// Valida cada XML (lectura, emisor y si ya existe) — común al preview y al
// importar. Devuelve [{ fila, archivo, d?, error? , duplicada? }].
async function revisarXmls(db, empresaId, rucs, archivos) {
  const claves = [];
  const filas = archivos.map((a, idx) => {
    try {
      const d = parsearFacturaXML(a.contenido);
      const errEmisor = lote.validarEmisor(d, rucs);
      if (errEmisor) return { fila: idx + 1, archivo: a.nombre, error: errEmisor };
      claves.push(d.claveAcceso);
      return { fila: idx + 1, archivo: a.nombre, d };
    } catch (err) {
      return { fila: idx + 1, archivo: a.nombre, error: err.message };
    }
  });
  const existentes = claves.length
    ? new Set((await db.facturas.findMany({ where: { claveAcceso: { in: claves } }, select: { claveAcceso: true } })).map((f) => f.claveAcceso))
    : new Set();
  const vistas = new Set();
  for (const f of filas) {
    if (!f.d) continue;
    if (existentes.has(f.d.claveAcceso)) { f.error = 'Ya está registrada en AELA (misma clave de acceso)'; f.duplicada = true; }
    else if (vistas.has(f.d.claveAcceso)) { f.error = 'Repetida en esta carga'; f.duplicada = true; }
    vistas.add(f.d.claveAcceso);
  }
  return filas;
}

function filasPreview(filas) {
  const salida = filas.map((f) => (f.error
    ? { fila: f.fila, archivo: f.archivo, valida: false, errores: [`${f.archivo ? `${f.archivo}: ` : ''}${f.error}`] }
    : { fila: f.fila, archivo: f.archivo, valida: true, errores: [], datos: adaptarDatosXmlAPreview(f.d) }));
  const validas = salida.filter((f) => f.valida).length;
  return { ok: true, total: salida.length, validas, invalidas: salida.length - validas, filas: salida };
}

async function importarFilas(db, req, filas, etiquetaAuditoria) {
  const empresaId = req.empresa.id;
  const importadas = [];
  const errores = [];
  for (const f of filas) {
    if (f.error) { errores.push({ fila: f.fila, errores: [`${f.archivo ? `${f.archivo}: ` : ''}${f.error}`] }); continue; }
    try {
      const r = await lote.importarFactura(db, {
        empresaId,
        d: f.d,
        crearAsiento: ({ facturaId, fecha }) => _crearAsientoXml({ facturaId, usuarioId: req.usuario.id, fecha, db }),
      });
      importadas.push({ fila: f.fila, ...r });
    } catch (err) {
      const msg = err.code === 'P2002' ? 'Ya existe una factura con esa clave de acceso o número' : err.message;
      if (!err.duplicada && err.code !== 'P2002') console.error(`[Importar ventas XML] fila ${f.fila} (${f.archivo}):`, err.message);
      errores.push({ fila: f.fila, errores: [`${f.archivo ? `${f.archivo}: ` : ''}${msg}`] });
    }
  }
  await registrarAuditoria({
    db, usuarioId: req.usuario.id, empresaId,
    accion: etiquetaAuditoria, tabla: 'facturas',
    descripcion: `Importadas ${importadas.length} facturas de venta. Errores: ${errores.length}`,
  });
  return { ok: true, importadas: importadas.length, errores: errores.length, detalle: { importadas, errores } };
}

// GET /api/facturas/importar/xml-instrucciones
router.get('/importar/xml-instrucciones', (_req, res) => {
  res.json({
    ok: true,
    texto: 'Suba los XML autorizados de sus facturas de venta (descargados de srienlinea.sri.gob.ec, '
      + 'sueltos o en un .zip), o pega sus claves de acceso. Sirven también las facturas de hoy.',
  });
});

// POST /api/facturas/importar/xml-preview — valida los XML sin importar
router.post('/importar/xml-preview', multerImportacionXml, async (req, res) => {
  try {
    if (!req.archivosXml.length) return res.status(400).json({ ok: false, error: 'No se recibió ningún archivo' });
    const db = req.prisma || prisma;
    const archivos = lote.leerXmlsDeArchivos(req.archivosXml);
    if (archivos.length === 0) return res.status(400).json({ ok: false, error: 'No hay archivos .xml (ni dentro de los .zip)' });
    if (archivos.length > lote.MAX_ARCHIVOS) return res.status(400).json({ ok: false, error: `Máximo ${lote.MAX_ARCHIVOS} archivos por importación` });
    const rucs = await lote.rucsDeEmpresa(db, req.empresa);
    res.json(filasPreview(await revisarXmls(db, req.empresa.id, rucs, archivos)));
  } catch (error) {
    console.error('POST /facturas/importar/xml-preview:', error);
    res.status(500).json({ ok: false, error: `Error al procesar los archivos: ${error.message}` });
  }
});

// POST /api/facturas/importar/xml-ejecutar — importa las facturas válidas
router.post('/importar/xml-ejecutar', multerImportacionXml, async (req, res) => {
  try {
    if (!req.archivosXml.length) return res.status(400).json({ ok: false, error: 'No se recibió ningún archivo' });
    const db = req.prisma || prisma;
    const archivos = lote.leerXmlsDeArchivos(req.archivosXml);
    if (archivos.length === 0) return res.status(400).json({ ok: false, error: 'No hay archivos .xml (ni dentro de los .zip)' });
    if (archivos.length > lote.MAX_ARCHIVOS) return res.status(400).json({ ok: false, error: `Máximo ${lote.MAX_ARCHIVOS} archivos por importación` });
    const rucs = await lote.rucsDeEmpresa(db, req.empresa);
    const filas = await revisarXmls(db, req.empresa.id, rucs, archivos);
    res.json(await importarFilas(db, req, filas, 'IMPORTAR_FACTURAS_HISTORICAS_XML'));
  } catch (error) {
    console.error('POST /facturas/importar/xml-ejecutar:', error);
    res.status(500).json({ ok: false, error: `Error en importación: ${error.message}` });
  }
});

// Claves de acceso: valida localmente (tipo factura, RUC de la empresa, que
// no exista) sin consultar al SRI.
async function revisarClaves(db, req) {
  const claves = lote.extraerClavesAcceso(req.body?.texto);
  if (!claves.length) {
    const e = new Error('No se encontró ninguna clave de acceso (49 dígitos) en el texto');
    e.status = 400;
    throw e;
  }
  if (claves.length > lote.MAX_CLAVES) {
    const e = new Error(`Máximo ${lote.MAX_CLAVES} claves por importación (se encontraron ${claves.length}). Divida la carga.`);
    e.status = 400;
    throw e;
  }
  const rucs = await lote.rucsDeEmpresa(db, req.empresa);
  const existentes = new Set((await db.facturas.findMany({ where: { claveAcceso: { in: claves } }, select: { claveAcceso: true } })).map((f) => f.claveAcceso));
  return claves.map((clave, i) => {
    const p = lote.partesClave(clave);
    const error = lote.validarClave(clave, rucs) || (existentes.has(clave) ? 'Ya está registrada en AELA' : null);
    return { fila: i + 1, clave, numero: p.numero, fecha: p.fecha, error };
  });
}

// POST /api/facturas/importar/claves-preview { texto }
router.post('/importar/claves-preview', async (req, res) => {
  try {
    const db = req.prisma || prisma;
    const filas = await revisarClaves(db, req);
    const validas = filas.filter((f) => !f.error).length;
    res.json({ ok: true, total: filas.length, validas, invalidas: filas.length - validas, claves: filas });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ ok: false, error: error.message });
    console.error('POST /facturas/importar/claves-preview:', error);
    res.status(500).json({ ok: false, error: error.message });
  }
});

// POST /api/facturas/importar/claves-ejecutar { texto } — descarga del SRI el
// XML autorizado de cada clave válida y la importa.
router.post('/importar/claves-ejecutar', async (req, res) => {
  try {
    const db = req.prisma || prisma;
    const revisadas = await revisarClaves(db, req);
    const aDescargar = revisadas.filter((f) => !f.error).map((f) => f.clave);
    const descargas = await lote.descargarDelSri(aDescargar, sri.autorizarComprobanteSRI);
    const porClave = new Map(descargas.map((x) => [x.clave, x]));
    const rucs = await lote.rucsDeEmpresa(db, req.empresa);
    const filas = revisadas.map((f) => {
      const base = { fila: f.fila, archivo: f.numero };
      if (f.error) return { ...base, error: f.error };
      const dl = porClave.get(f.clave);
      if (!dl || dl.error) return { ...base, error: dl?.error || 'Sin respuesta del SRI' };
      try {
        const d = parsearFacturaXML(dl.xml);
        const errEmisor = lote.validarEmisor(d, rucs);
        if (errEmisor) return { ...base, error: errEmisor };
        if (dl.numeroAutorizacion) d.numeroAutorizacion = dl.numeroAutorizacion;
        if (dl.fechaAutorizacion) d.fechaAutorizacion = dl.fechaAutorizacion;
        return { ...base, d };
      } catch (err) {
        return { ...base, error: err.message };
      }
    });
    res.json(await importarFilas(db, req, filas, 'IMPORTAR_FACTURAS_CLAVES_SRI'));
  } catch (error) {
    if (error.status) return res.status(error.status).json({ ok: false, error: error.message });
    console.error('POST /facturas/importar/claves-ejecutar:', error);
    res.status(500).json({ ok: false, error: `Error en importación: ${error.message}` });
  }
});

// GET /api/facturas/importar/plantilla — descarga la plantilla Excel
router.get('/importar/plantilla', async (_req, res) => {
  try {
    const buffer = generarPlantilla();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="plantilla-facturas-historicas.xlsx"');
    res.send(buffer);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// POST /api/facturas/:id/regenerar-asiento — elimina el asiento FACTURA existente y crea uno nuevo
// Útil para contabilizar facturas históricas importadas o para regenerar con nuevas cuentas configuradas.
router.post('/:id/regenerar-asiento', permitirEmitirFacturacion, async (req, res) => {
  try {
    const facturaId = parseInt(req.params.id, 10);
    const db = req.prisma || prisma;
    const empresaId = req.empresa.id;

    const factura = await db.facturas.findFirst({ where: { id: facturaId, empresaId } });
    if (!factura) return res.status(404).json({ ok: false, error: 'Factura no encontrada' });
    if (factura.anulada) return res.status(400).json({ ok: false, error: 'La factura está anulada — no se puede regenerar' });

    const asientoExistente = await db.asientos_contables.findFirst({
      where: { empresaId, tipo: 'FACTURA', referencia: `FAC-${facturaId}` },
      select: { id: true, cerrado: true, bloqueado: true },
    });

    if (asientoExistente) {
      if (asientoExistente.cerrado) {
        return res.status(400).json({ ok: false, error: 'El asiento está en un período cerrado y no puede modificarse' });
      }
      if (asientoExistente.bloqueado) {
        return res.status(400).json({ ok: false, error: 'El asiento está bloqueado. Desblóqueelo desde Contabilidad antes de regenerar' });
      }
      await db.$transaction(async (tx) => {
        await tx.asientos_contables_detalle.deleteMany({ where: { asientoId: asientoExistente.id } });
        await tx.asientos_contables.delete({ where: { id: asientoExistente.id } });
      });
    }

    const resultado = await crearAsientoFacturaAutorizada({
      facturaId,
      usuarioId: req.usuario?.id,
      fecha: factura.fechaEmision || new Date(),
      db,
    });

    res.json({
      ok: true,
      mensaje: asientoExistente ? 'Asiento regenerado con las cuentas configuradas' : 'Asiento generado correctamente',
      data: resultado.asiento,
    });
  } catch (error) {
    console.error('POST /facturas/:id/regenerar-asiento:', error);
    res.status(500).json({ ok: false, error: error.message || 'No se pudo regenerar el asiento' });
  }
});

// POST /api/facturas/importar/preview — valida el archivo sin importar
// POST /api/facturas/importar/generar-asientos-faltantes — reparación retroactiva
// Facturas históricas importadas ANTES del fix que engancha crearAsientoFacturaAutorizada
// al import (2026-07-04) se quedaron sin asiento contable. En vez de forzar al
// usuario a reimportar el Excel (riesgo de duplicados, aunque la unicidad de
// claveAcceso los bloquearía), esto genera el asiento faltante directamente sobre
// las facturas que YA existen — es idempotente, no crea duplicados, no requiere
// el archivo original.
router.post('/importar/generar-asientos-faltantes', async (req, res) => {
  try {
    const db = req.prisma || prisma;
    const empresaId = req.empresa.id;

    const historicas = await db.facturas.findMany({
      where: { empresaId, origenRegistro: 'IMPORTACION' },
      select: { id: true, numeroFactura: true, fechaEmision: true },
      orderBy: { fechaEmision: 'asc' },
    });

    let creados = 0;
    let yaTenian = 0;
    const errores = [];

    for (const factura of historicas) {
      try {
        const r = await crearAsientoFacturaAutorizada({
          facturaId: factura.id,
          usuarioId: req.usuario.id,
          fecha: factura.fechaEmision,
          db,
        });
        if (r.creado) creados += 1; else yaTenian += 1;
      } catch (err) {
        errores.push({ numeroFactura: factura.numeroFactura, error: err.message });
      }
    }

    res.json({
      ok: true,
      totalFacturasHistoricas: historicas.length,
      asientosCreados: creados,
      yaTeniaAsiento: yaTenian,
      errores,
    });
  } catch (err) {
    console.error('[Importar] generar-asientos-faltantes:', err);
    res.status(500).json({ ok: false, error: `Error al generar asientos: ${err.message}` });
  }
});

router.post('/importar/preview', multerImportacion, async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ ok: false, error: 'No se recibió archivo' });

    const filas = leerExcel(req.file.buffer);
    if (filas.length === 0) return res.status(400).json({ ok: false, error: 'El archivo está vacío o no tiene datos en la primera hoja' });
    if (filas.length > 1000) return res.status(400).json({ ok: false, error: 'Máximo 1000 filas por importación' });

    const resultado = filas.map((raw, idx) => {
      const { valida, errores, datos } = validarFila(raw);
      return { fila: idx + 2, valida, errores, datos };
    });

    const validas   = resultado.filter(r => r.valida).length;
    const invalidas = resultado.length - validas;

    res.json({ ok: true, filas: resultado, validas, invalidas, total: filas.length });
  } catch (err) {
    console.error('[Importar] preview error:', err.message);
    res.status(500).json({ ok: false, error: `Error al procesar archivo: ${err.message}` });
  }
});

// POST /api/facturas/importar/ejecutar — importa las filas válidas
router.post('/importar/ejecutar', multerImportacion, async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ ok: false, error: 'No se recibió archivo' });

    const db = req.prisma || prisma;

    // Usar req.prisma directamente para esquivar el AsyncLocalStorage roto por multer
    const config = await db.configuracion_sri.findFirst({
      where: { empresaId: req.empresa.id, activo: true },
    });
    if (!config?.ruc) return res.status(400).json({ ok: false, error: 'Configure primero los datos del SRI (RUC, razón social) en Configuración SRI' });

    const filasRaw = leerExcel(req.file.buffer);
    if (filasRaw.length === 0) return res.status(400).json({ ok: false, error: 'El archivo está vacío' });
    if (filasRaw.length > 1000) return res.status(400).json({ ok: false, error: 'Máximo 1000 filas por importación' });

    // Obtener el secuencial más alto actual para asignar automáticamente
    const lastFact = await db.facturas.findFirst({
      where:   { empresaId: req.empresa.id, rucEmisor: config.ruc },
      orderBy: { secuencial: 'desc' },
      select:  { secuencial: true },
    });
    let secuencialAuto = lastFact ? (parseInt(lastFact.secuencial, 10) || 0) : 0;

    const importadas = [];
    const errores    = [];

    for (const [idx, raw] of filasRaw.entries()) {
      const filaNum = idx + 2;
      const { valida, errores: errs, datos } = validarFila(raw);

      if (!valida) {
        errores.push({ fila: filaNum, errores: errs });
        continue;
      }

      try {
        let secuencial, estab, ptoEmi;

        if (datos.parsedNum) {
          // Respetar numeración original del sistema anterior
          secuencial = datos.parsedNum.secuencial;
          estab      = datos.parsedNum.estab;
          ptoEmi     = datos.parsedNum.ptoEmi;
          const seqNum = parseInt(secuencial, 10);
          if (seqNum > secuencialAuto) secuencialAuto = seqNum;
        } else {
          // Asignar siguiente secuencial automático
          secuencialAuto++;
          secuencial = String(secuencialAuto).padStart(9, '0');
          estab      = config.establecimiento;
          ptoEmi     = config.puntoEmision;
        }

        // Clave de acceso: usar autorización del SRI si existe, sino generar
        const claveAcceso = datos.numeroAutorizacion
          ? datos.numeroAutorizacion
          : sri.generarClaveAcceso({
              fecha:    datos.fecha,
              tipoCod:  '01',
              ruc:      config.ruc,
              ambiente: config.ambiente,
              estab,
              ptoEmi,
              secuencial,
            });

        const numeroFactura = sri.formatearNumeroFactura(estab, ptoEmi, secuencial);

        // Verificar unicidad de clave de acceso
        const yaExiste = await db.facturas.findUnique({
          where:  { claveAcceso },
          select: { id: true, numeroFactura: true },
        });
        if (yaExiste) {
          errores.push({
            fila: filaNum,
            errores: [`Ya existe la factura ${yaExiste.numeroFactura} con esta clave de acceso`],
          });
          continue;
        }

        const detalles     = construirDetalles(datos);
        const estadoSri    = datos.numeroAutorizacion ? 'AUTORIZADO' : 'HISTORICO';

        // Determinar subtotal por tasa de IVA histórica (SRI Ecuador)
        // 5% = bienes básicos desde 2024; 12% = tarifa general hasta 21-abr-2024
        // 15% = tarifa general desde 22-abr-2024; 14% = temporal 2016-2017
        const subtotal5  = datos.ivaPct === 5                    ? datos.subtotalGravado : 0;
        const subtotal12 = (datos.ivaPct === 12 || datos.ivaPct === 14) ? datos.subtotalGravado : 0;
        const subtotal15 = datos.ivaPct === 15                   ? datos.subtotalGravado : 0;

        const creada = await db.facturas.create({
          data: {
            empresaId:                   req.empresa.id,
            claveAcceso,
            numeroFactura,
            secuencial,
            rucEmisor:                   config.ruc,
            razonSocialEmisor:           config.razonSocial,
            tipoIdentificacionComprador: datos.tipoId,
            identificacionComprador:     datos.identificacion,
            razonSocialComprador:        datos.razonSocial,
            emailComprador:              datos.email,
            fechaEmision:                datos.fecha,
            subtotal0:                   datos.subtotalExento,
            subtotal5,
            subtotal12,
            subtotal15,
            subtotalNoObjetoIva:         0,
            totalDescuento:              0,
            totalIva:                    datos.ivaTotal,
            propina:                     0,
            importeTotal:                datos.importeTotal,
            detalles,
            pagos: [{ formaPago: datos.formaPago, total: datos.importeTotal }],
            estadoSri,
            numeroAutorizacion:          datos.numeroAutorizacion || null,
            origenRegistro:              'IMPORTACION',
            observaciones:               datos.observaciones,
            emisorId:                    req.usuario.id,
          },
          select: { id: true, numeroFactura: true, importeTotal: true, estadoSri: true, fechaEmision: true },
        });

        // Las facturas históricas nunca pasan por autorización SRI (ese es el único
        // punto donde se generaba el asiento contable hasta ahora) — sin esto quedaban
        // completamente fuera del Libro Diario, sin forma de "enlazarlas" después.
        // No se toca inventario/costo de venta aquí: retroactivamente descontar stock
        // actual por una venta ya consumida hace tiempo podría dejarlo negativo o
        // incorrecto; el asiento de venta (ingreso) sí es seguro y es lo que el
        // contador espera ver en el diario.
        let asientoOk = false;
        try {
          const rAsiento = await crearAsientoFacturaAutorizada({ facturaId: creada.id, usuarioId: req.usuario.id, fecha: datos.fecha, db });
          asientoOk = !!rAsiento.asiento;
        } catch (contErr) {
          console.error(`[Importar] Asiento contable fila ${filaNum} (factura ${creada.id}):`, contErr.message);
        }

        importadas.push({
          fila:          filaNum,
          id:            creada.id,
          numeroFactura: creada.numeroFactura,
          total:         parseFloat(creada.importeTotal),
          estadoSri:     creada.estadoSri,
          asientoOk,
        });
      } catch (err) {
        console.error(`[Importar] fila ${filaNum}:`, err.message);
        errores.push({ fila: filaNum, errores: [err.message] });
      }
    }

    await registrarAuditoria({
      db,
      usuarioId:   req.usuario.id,
      empresaId:   req.empresa.id,
      accion:      'IMPORTAR_FACTURAS_HISTORICAS',
      tabla:       'facturas',
      descripcion: `Importadas ${importadas.length} facturas históricas. Errores: ${errores.length}`,
    });

    res.json({
      ok:        true,
      importadas: importadas.length,
      errores:    errores.length,
      detalle:   { importadas, errores },
    });
  } catch (err) {
    console.error('[Importar] error general:', err);
    res.status(500).json({ ok: false, error: `Error en importación: ${err.message}` });
  }
});

module.exports = router;
module.exports.emitirFacturaVenta = emitirFacturaVenta;
