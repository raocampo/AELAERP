// Avisos de pagos y cambios de plan. Ninguno puede impedir registrar ni activar.
const { conAcceso } = require('./accesoSuscripcion');
const { notificarPorPermiso, notificarSeguro } = require('./notificaciones');

const ETIQUETAS = { lite: 'Lite', medium: 'Medium', pro: 'Pro' };

// Fuera del contexto de solo lectura: quien paga suele tener la cuenta vencida.
async function enviar({ to, subject, text }) {
  const correo = require('./email');
  const mensaje = { from: process.env.PAGOS_EMAIL_FROM || 'AELA ERP <ventas@corpsimtelec.com>', to, subject, text };
  return conAcceso({ modo: 'normal' }, async () => {
    try {
      await correo.enviarConFallback(mensaje);
    } catch (primero) {
      // Si el remitente de pagos no está habilitado en el proveedor, se usa el general.
      try {
        await correo.enviarConFallback({ ...mensaje, from: process.env.SMTP_FROM || 'AELA ERP <info@corpsimtelec.com>' });
      } catch (err) {
        console.error('[aviso de pago] correo no enviado:', err.message || primero.message);
      }
    }
  });
}

function avisarPropietario({ asunto, mensaje }) {
  return enviar({ to: process.env.PAGOS_AVISOS_EMAIL || 'ventas@corpsimtelec.com', subject: `[AELA pagos] ${asunto}`, text: mensaje });
}

// Campana de AELA a los administradores de cada empresa y correo de contacto.
async function avisarPlanActivado({ db, empresaIds, correo, plan, fechaFin, clave }) {
  const nombre = ETIQUETAS[plan] || plan;
  const hasta = fechaFin ? ` Vigente hasta el ${new Date(fechaFin).toLocaleDateString('es-EC', { timeZone: 'America/Guayaquil' })}.` : '';
  const titulo = `Su plan AELA ${nombre} está activo`;
  for (const empresaId of db ? empresaIds : []) {
    await notificarSeguro(() => notificarPorPermiso(db, {
      empresaId, permisos: 'sistema.configurar', tipo: 'PLAN', titulo, mensaje: `Se registró el plan ${nombre}.${hasta}`, clave,
    }));
  }
  if (correo) {
    // Sin esperar: un proveedor de correo lento no demora la activación.
    void enviar({ to: correo, subject: titulo, text: `Se activó el plan AELA ${nombre}.${hasta}\n\nGracias por su pago.` }).catch(() => {});
  }
}

module.exports = { avisarPropietario, avisarPlanActivado };
