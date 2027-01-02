const express = require('express');
const router = express.Router();
const prisma = require('../config/prisma');
const { proteger, autorizarPermiso } = require('../middleware/auth');
const {
  asegurarConfiguracionSistemaEmpresa,
  obtenerConfiguracionSistemaOperativa,
  construirPayloadConfiguracionSistema,
  limitesPlan,
} = require('../utils/configuracionSistema');
const { normalizarPlan, planEditablePorEmpresa } = require('../utils/planes');
const { enviarAlertaSoporte } = require('../utils/email');

router.use(proteger);

const permitirConfigurarSistema = autorizarPermiso('sistema.configurar');

// QR para descargar la app Android desde el celular (Configuración → Utilitarios).
// La dirección es fija: el APK que publica .github/workflows/app-android.yml.
const URL_APK = 'https://github.com/raocampo/AELAERP/releases/download/app-android/aela-app.apk';
let qrApk = null;
router.get('/qr-app-android', async (req, res) => {
  try {
    if (!qrApk) qrApk = await require('qrcode').toDataURL(URL_APK, { margin: 1, width: 240 });
    res.json({ success: true, data: { url: URL_APK, qr: qrApk } });
  } catch {
    res.status(500).json({ success: false, mensaje: 'No se pudo generar el código QR' });
  }
});

router.get('/', async (req, res) => {
  try {
    const config = await obtenerConfiguracionSistemaOperativa(req.empresa);
    res.json({
      success: true,
      data: config,
    });
  } catch (error) {
    console.error('GET /configuracion-sistema:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo cargar la configuración del sistema' });
  }
});

router.put('/', permitirConfigurarSistema, async (req, res) => {
  try {
    const actual = await asegurarConfiguracionSistemaEmpresa(req.empresa.id);
    req.auditoria = { antes: actual, tabla: 'configuracion_sistema', registroId: actual.id };
    const editable = planEditablePorEmpresa();
    const pedido = { ...(req.body || {}) };
    // Manda el plan de la empresa; guardar la configuración no lo cambia.
    if (!editable) pedido.tipoSistema = normalizarPlan(req.empresa.plan) || undefined;
    const payload = construirPayloadConfiguracionSistema({
      ...req.empresa,
      ...actual,
    }, pedido);

    const actualizado = await prisma.$transaction(async (tx) => {
      if (payload.modoOperacion !== actual.modoOperacion) {
        await tx.configuracion_sistema.updateMany({
          data: { modoOperacion: payload.modoOperacion },
        });
      }

      if (editable) {
        const limites = limitesPlan(payload.tipoSistema);
        await tx.empresas.update({
          where: { id: req.empresa.id },
          data: {
            plan: payload.tipoSistema,
            factAnualesMax: limites.factAnualesMax,
            maxUsuarios:    limites.maxUsuarios,
          },
        });
      }

      await tx.configuracion_sistema.update({
        where: { empresaId: req.empresa.id },
        data: payload,
      });

      return obtenerConfiguracionSistemaOperativa(req.empresa.id, tx);
    });

    req.auditoria.despues = payload; // solo los campos guardados en configuracion_sistema
    res.json({ success: true, data: actualizado, mensaje: 'Configuración del sistema actualizada' });
  } catch (error) {
    console.error('PUT /configuracion-sistema:', error);
    if (error.status === 400) return res.status(400).json({ success: false, mensaje: error.message });
    res.status(500).json({ success: false, mensaje: 'No se pudo actualizar la configuración del sistema' });
  }
});

// POST /api/configuracion-sistema/test-email — enviar email de prueba
router.post('/test-email', proteger, autorizarPermiso('sistema.configurar'), async (req, res) => {
  const smtpHost = process.env.SMTP_HOST;
  if (!smtpHost) {
    return res.status(400).json({
      success: false,
      mensaje: 'SMTP no configurado. Agregue las variables SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM en las variables de entorno del servidor.',
    });
  }

  const destino = req.usuario?.email || req.body?.email;
  if (!destino) {
    return res.status(400).json({ success: false, mensaje: 'No hay correo de destino. Su usuario no tiene email registrado.' });
  }

  try {
    await enviarAlertaSoporte({
      asunto: 'Prueba de SMTP — AELA ERP',
      mensaje: `¡Configuración SMTP funcionando correctamente!\n\nEste es un correo de prueba enviado desde AELA ERP.\n\nServidor: ${smtpHost}\nDestinatario: ${destino}\nFecha: ${new Date().toLocaleString('es-EC', { timeZone: 'America/Guayaquil' })}`,
    });

    // También intentar enviar al usuario admin que lanzó la prueba
    const nodemailer = require('nodemailer');
    const transporter = nodemailer.createTransport({
      host:   smtpHost,
      port:   parseInt(process.env.SMTP_PORT || '587', 10),
      secure: process.env.SMTP_SECURE === 'true',
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    });
    await transporter.sendMail({
      from:    process.env.SMTP_FROM || 'AELA ERP <info@corpsimtelec.com>',
      to:      destino,
      subject: '✅ Prueba SMTP — AELA ERP',
      html:    `<p>¡La configuración SMTP de <strong>AELA ERP</strong> funciona correctamente!</p><p>Servidor: <code>${smtpHost}</code></p><p>${new Date().toLocaleString('es-EC', { timeZone: 'America/Guayaquil' })}</p>`,
    });

    res.json({ success: true, mensaje: `Email de prueba enviado a ${destino}` });
  } catch (err) {
    console.error('[test-email]', err.message);
    res.status(500).json({
      success: false,
      mensaje: `Error SMTP: ${err.message}. Verifique host, puerto, usuario y contraseña.`,
    });
  }
});

module.exports = router;
