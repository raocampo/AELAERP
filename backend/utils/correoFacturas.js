// ====================================
// Envío del correo de la factura autorizada y registro del resultado
// backend/utils/correoFacturas.js
//
// Cada factura guarda el estado de su último envío (ENVIADO, ERROR,
// SIN_DESTINATARIO), el destinatario, la fecha, el ID del proveedor (Resend o
// SMTP de respaldo), el último error y el número de intentos. Así el usuario
// ve en el detalle si el cliente recibió el comprobante y puede reenviarlo.
// Un fallo del correo nunca cambia el estado fiscal de la factura.
// ====================================

const email = require('./email');

async function registrarResultadoCorreo(db, facturaId, destinatario, resultado) {
  const data = {
    correoEstado: resultado.estado,
    correoDestinatario: destinatario ? String(destinatario).slice(0, 300) : null,
    correoError: resultado.estado === 'ERROR' ? String(resultado.error || 'Error desconocido').slice(0, 500) : null,
  };
  if (resultado.estado !== 'SIN_DESTINATARIO') data.correoIntentos = { increment: 1 };
  if (resultado.estado === 'ENVIADO') {
    data.correoEnviadoEn = new Date();
    data.correoMensajeId = resultado.mensajeId ? String(resultado.mensajeId).slice(0, 150) : null;
  }
  await db.facturas.update({ where: { id: facturaId }, data });
}

/**
 * Envía el RIDE de la factura por correo y registra el resultado.
 * `destinatario` permite reenviar a otra dirección; por defecto el del comprador.
 * Nunca lanza: devuelve { estado, proveedor?, mensajeId?, error? }.
 */
async function enviarCorreoFactura({ db, factura, config, pdfPath, numeroAutorizacion, destinatario }) {
  const para = String(destinatario ?? factura.emailComprador ?? '').trim();
  let resultado;
  if (!para) {
    resultado = { estado: 'SIN_DESTINATARIO' };
  } else {
    try {
      resultado = await email.enviarDocumentoFiscal({
        tipo: 'FACTURA',
        numero: factura.numeroFactura,
        email: para,
        pdfPath,
        razonSocialEmisor: factura.razonSocialEmisor,
        nombreComercialEmisor: config?.nombreComercial,
        logoUrl: config?.logoUrl,
        razonSocialComprador: factura.razonSocialComprador,
        fecha: factura.fechaEmision,
        total: factura.importeTotal,
        claveAcceso: factura.claveAcceso,
        numeroAutorizacion: numeroAutorizacion || factura.numeroAutorizacion,
      }) || { estado: 'ENVIADO' };
    } catch (err) {
      console.error(`[email] Factura #${factura.id}:`, err.message);
      resultado = { estado: 'ERROR', error: err.message };
    }
  }
  try {
    await registrarResultadoCorreo(db, factura.id, para || null, resultado);
  } catch (err) {
    console.warn(`[email] No se pudo registrar el resultado del correo de la factura #${factura.id}:`, err.message);
  }
  return resultado;
}

// Traducir fallos de entrega conocidos; no exponer trazas ni respuestas SMTP internas.
function errorCorreoPublico(resultado) {
  const detalle = String(resultado.error || '');
  if (/buz[oó]n.*inexistente|mailbox.*(not found|unavailable)|user unknown|5\.1\.1/i.test(detalle)) return 'El buzón de correo no existe o no acepta mensajes.';
  return 'No se pudo entregar el correo. Revise el destinatario e intente nuevamente.';
}

module.exports = { enviarCorreoFactura, registrarResultadoCorreo, errorCorreoPublico };
