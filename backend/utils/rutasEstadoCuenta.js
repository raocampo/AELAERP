// Exportación y envío del estado de cuenta. Recibe la misma consulta que usa la
// pantalla (`detalle`), así los importes no pueden diferir.
const email = require('./email');
const { permiteOperacionDiaria } = require('./operacionDiaria');
const exportar = require('./estadoCuentaExportar');

const enteroPositivo = (v) => (/^\d{1,9}$/.test(String(v ?? '')) && Number(v) > 0 ? Number(v) : null);

async function reunir(req, { tipo, detalle, id, soloConSaldo }) {
  const db = req.prisma, empresaId = req.empresa.id;
  const tabla = tipo === 'cliente' ? db.clientes : db.proveedores;
  const tercero = await tabla.findFirst({ where: { id, empresaId }, select: { razonSocial: true, identificacion: true } });
  if (!tercero) return null;
  return { tipo, soloConSaldo, tercero, empresa: { razonSocial: req.empresa.razonSocial }, datos: await detalle(db, empresaId, id) };
}

function manejar(accion) {
  return async (req, res) => {
    if (!permiteOperacionDiaria(req.empresa)) {
      return res.status(403).json({ success: false, mensaje: 'Esta función requiere un plan con operación avanzada.' });
    }
    try { await accion(req, res); }
    catch (error) {
      console.error(`${req.method} ${req.baseUrl}${req.path}:`, error);
      res.status(500).json({ success: false, mensaje: 'No se pudo preparar el estado de cuenta.' });
    }
  };
}

/** GET …/estado-cuenta/exportar?<campoId>=&formato=pdf|xlsx&soloConSaldo=1 */
function rutaExportar({ tipo, campoId, detalle }) {
  return manejar(async (req, res) => {
    const id = enteroPositivo(req.query[campoId]);
    const formato = req.query.formato || 'pdf';
    if (!id || !['pdf', 'xlsx'].includes(formato)) return res.status(400).json({ success: false, mensaje: 'Solicitud no válida.' });
    const datos = await reunir(req, { tipo, detalle, id, soloConSaldo: req.query.soloConSaldo === '1' });
    if (!datos) return res.status(404).json({ success: false, mensaje: 'No encontrado.' });
    const archivo = formato === 'pdf' ? await exportar.exportarEstadoCuentaPdf(datos) : await exportar.exportarEstadoCuentaExcel(datos);
    res.type(formato).attachment(`estado-cuenta.${formato}`).send(archivo);
  });
}

/** POST …/estado-cuenta/enviar: solo clientes y con confirmación explícita. */
function rutaEnviar({ campoId, detalle }) {
  return manejar(async (req, res) => {
    const id = enteroPositivo(req.body?.[campoId]);
    const destinatario = String(req.body?.email || '').trim();
    if (!id || req.body?.confirmado !== true) return res.status(400).json({ success: false, mensaje: 'Confirme el envío.' });
    if (destinatario.length > 254 || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(destinatario)) {
      return res.status(400).json({ success: false, mensaje: 'Revise el correo del destinatario.' });
    }
    const datos = await reunir(req, { tipo: 'cliente', detalle, id, soloConSaldo: req.body.soloConSaldo === true });
    if (!datos) return res.status(404).json({ success: false, mensaje: 'No encontrado.' });
    const mensaje = await exportar.prepararCorreoEstadoCuenta({ ...datos, destinatario, confirmado: true });
    try {
      await email.enviarConFallback({ from: process.env.SMTP_FROM || 'AELA ERP <info@corpsimtelec.com>', ...mensaje });
    } catch (error) {
      console.error('Envío de estado de cuenta:', error.message);
      return res.status(502).json({ success: false, mensaje: 'No se pudo enviar el correo. Inténtelo más tarde.' });
    }
    res.json({ success: true, mensaje: `Estado de cuenta enviado a ${destinatario}.` });
  });
}

module.exports = { rutaExportar, rutaEnviar };
