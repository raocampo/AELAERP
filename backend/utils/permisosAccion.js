// Permisos por acción, por ahora en MODO DE PRUEBA: no bloquea nada, solo
// deja en la auditoría «se habría denegado». Un módulo sin configurar no
// tiene restricción; al administrador nunca se le restringe.
const { registrarAuditoria } = require('./auditoria');

// Clave = primer tramo de la ruta después de /api.
const MODULOS = {
  facturas: 'Facturas', 'notas-venta': 'Notas de venta', proformas: 'Proformas', productos: 'Productos',
  inventario: 'Inventario', clientes: 'Clientes', proveedores: 'Proveedores', compras: 'Compras',
  'ordenes-compra': 'Órdenes de compra', bancos: 'Bancos', cxc: 'Cuentas por cobrar', cxp: 'Cuentas por pagar',
  caja: 'Caja', contabilidad: 'Contabilidad',
};
const ACCIONES = ['ver', 'crear', 'editar', 'anular', 'aprobar', 'exportar'];
const EXPORTA = /\/(exportar|excel|pdf|xlsx|xml|ride|descargar|imprimir)(\/|$)/i;

function accionDePeticion(metodo, ruta) {
  const limpia = String(ruta || '').split('?')[0];
  const m = String(metodo).toUpperCase();
  if (EXPORTA.test(limpia)) return 'exportar';
  if (m === 'GET' || m === 'HEAD') return 'ver';
  if (m === 'DELETE' || /\/(anular|eliminar)/i.test(limpia)) return 'anular';
  if (/\/aprobar/i.test(limpia)) return 'aprobar';
  return m === 'POST' && !/\/\d+\//.test(limpia) ? 'crear' : 'editar';
}

/** Deja solo módulos y acciones conocidos; null si no queda ninguna restricción. */
function normalizarPermisosAccion(valor) {
  if (!valor || typeof valor !== 'object' || Array.isArray(valor)) return null;
  const limpio = {};
  for (const modulo of Object.keys(MODULOS)) {
    if (Array.isArray(valor[modulo])) limpio[modulo] = ACCIONES.filter((a) => valor[modulo].includes(a));
  }
  return Object.keys(limpio).length ? limpio : null;
}

function seDenegaria(usuario, metodo, ruta) {
  if (!usuario || usuario.rol === 'admin') return null;
  const modulo = String(ruta || '').split('?')[0].split('/')[2];
  const permitidas = usuario.permisosAccion?.[modulo];
  if (!Array.isArray(permitidas)) return null;
  const accion = accionDePeticion(metodo, ruta);
  return permitidas.includes(accion) ? null : { modulo, accion };
}

// Una pantalla hace muchas consultas: un aviso por usuario, módulo y acción cada hora.
const ultimos = new Map();
function yaRegistrado(clave, ahora = Date.now()) {
  if (ahora - (ultimos.get(clave) || 0) < 3600000) return true;
  if (ultimos.size > 5000) ultimos.clear();
  ultimos.set(clave, ahora);
  return false;
}

function middlewarePermisosAccion(req, res, next) {
  const ruta = req.originalUrl || req.url;
  res.on('finish', () => {
    if (res.statusCode >= 400) return;
    const falta = seDenegaria(req.usuario, req.method, ruta);
    if (!falta || yaRegistrado(`${req.empresa?.id}:${req.usuario.id}:${falta.modulo}:${falta.accion}`)) return;
    registrarAuditoria({
      usuarioId: req.usuario.id, empresaId: req.empresa?.id, accion: 'SE_HABRIA_DENEGADO', tabla: falta.modulo,
      datosNuevos: { ruta: `${req.method} ${String(ruta).split('?')[0]}`, permiso: falta.accion },
      req: { headers: req.headers, socket: req.socket, ip: req.ip, prisma: req.prisma, empresa: req.empresa },
    });
  });
  next();
}

module.exports = { MODULOS, ACCIONES, accionDePeticion, normalizarPermisosAccion, seDenegaria, yaRegistrado, middlewarePermisosAccion };
