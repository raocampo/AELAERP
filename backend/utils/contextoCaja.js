// ====================================
// Caja física del request (Sucursales fase 2, 2026-12-21)
// ====================================
// Cada navegador trabaja en una caja física (la del selector «Caja:» del POS,
// factura y caja diaria; localStorage `aela_caja_activa`) y la envía en la
// cabecera `X-Caja-Id`. Este middleware la guarda en un AsyncLocalStorage para
// que registrarMovimientoCaja() (utils/caja.js) la use sin que cada ruta que
// cobra (facturas, notas de venta, compras, anticipos, vendedor…) tenga que
// pasarla a mano.
//
// La cabecera es solo una preferencia: utils/caja.js comprueba que la caja
// exista, esté activa y sea de la empresa, y solo la usa si el módulo de
// sucursales está activo. Las rutas con multer pierden el contexto (igual
// que el de prisma); en ese caso se usa la caja por defecto.
const { AsyncLocalStorage } = require('async_hooks');

const almacen = new AsyncLocalStorage();

function leerCajaId(valor) {
  const n = Number.parseInt(String(valor ?? '').trim(), 10);
  return Number.isInteger(n) && n > 0 && n < 2 ** 31 ? n : null;
}

function middlewareCaja(req, res, next) {
  const cajaFisicaId = leerCajaId(req.headers['x-caja-id']);
  req.cajaFisicaId = cajaFisicaId;
  const contexto = { cajaFisicaId, cajaCerrada: null };
  // Muchas rutas responden 500 ante cualquier error: el rechazo por caja
  // cerrada debe llegar al usuario con su motivo.
  if (res?.json) {
    const json = res.json;
    res.json = function (cuerpo) {
      if (!contexto.cajaCerrada || this.statusCode < 500) return json.call(this, cuerpo);
      this.status(400);
      return json.call(this, { ...cuerpo, error: contexto.cajaCerrada, mensaje: contexto.cajaCerrada });
    };
  }
  almacen.run(contexto, next);
}

function avisarCajaCerrada(mensaje) {
  const contexto = almacen.getStore();
  if (contexto) contexto.cajaCerrada = mensaje;
}

/** Caja física enviada por el navegador en este request (o null). */
function cajaFisicaDelRequest() {
  return almacen.getStore()?.cajaFisicaId ?? null;
}

/** Ejecuta fn con una caja física como contexto (pruebas, tareas internas). */
function conCajaFisica(cajaFisicaId, fn) {
  return almacen.run({ cajaFisicaId: leerCajaId(cajaFisicaId) }, fn);
}

module.exports = { middlewareCaja, avisarCajaCerrada, cajaFisicaDelRequest, conCajaFisica, leerCajaId };
