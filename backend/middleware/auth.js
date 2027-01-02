const { comprobarAcceso } = require('../utils/accesoSuscripcion');
const { revisarReferencias } = require('../utils/referenciasEmpresa');
// ====================================
// MIDDLEWARE: Autenticación y Autorización — AELA
// ====================================
const jwt    = require('jsonwebtoken');
const prisma = require('../config/prisma');
const { normalizarRol, tienePermiso, obtenerRolLabel } = require('../utils/roles');
const { empresaPermitida, responderMantenimiento } = require('../utils/mantenimiento');

// Rol del usuario en la empresa activa: el propio en su empresa, el asignado en
// usuario_empresas en otra, y 'admin' para el administrador principal.
async function rolVigente(db, usuario, empresaId) {
  if (!empresaId || empresaId === usuario.empresaId) return usuario.rol;
  const acceso = await db.usuario_empresas.findUnique({
    where: { usuarioId_empresaId: { usuarioId: usuario.id, empresaId } },
    select: { rol: true },
  });
  if (acceso) return acceso.rol;
  return normalizarRol(usuario.rol) === 'admin' ? usuario.rol : null;
}

// ¿El usuario puede administrar la empresa afectada? El administrador principal
// (rol base 'admin') puede con todas; los demás, donde su rol vigente sea admin.
// Única comprobación para las rutas que actúan sobre una empresa por su id.
async function puedeAdministrarEmpresa(db, usuarioId, empresaId) {
  const usuario = await db.usuarios.findUnique({ where: { id: usuarioId }, select: { id: true, rol: true, empresaId: true } });
  if (!usuario) return false;
  if (normalizarRol(usuario.rol) === 'admin') return true;
  const rol = await rolVigente(db, usuario, empresaId);
  return Boolean(rol) && normalizarRol(rol) === 'admin';
}

const MENSAJE_SIN_ADMINISTRACION = 'No tiene permisos de administrador en esta empresa';

// El rol base 'admin' (administrador principal) solo lo da otro principal, y solo
// un principal modifica a quien ya lo tiene. `afectado` es el usuario sobre el
// que se actúa (si ya existe) y `nuevoRol` el rol base que se le quiere dar.
async function puedeGestionarPrincipal(db, solicitanteId, { afectado, nuevoRol } = {}) {
  const esPrincipal = (rol) => Boolean(rol) && normalizarRol(rol) === 'admin';
  if (!esPrincipal(afectado?.rol) && !esPrincipal(nuevoRol)) return true;
  const solicitante = await db.usuarios.findUnique({ where: { id: solicitanteId }, select: { rol: true } });
  return esPrincipal(solicitante?.rol);
}

const MENSAJE_SOLO_PRINCIPAL = 'Solo un administrador principal puede dar ese rol o modificar a otro administrador principal';

// ─── Proteger rutas (JWT requerido) ──────────────────────────────────────────
// Inyecta req.usuario y req.empresa
const proteger = async (req, res, next) => {
  try {
    let token;
    if (req.headers.authorization?.startsWith('Bearer')) {
      token = req.headers.authorization.split(' ')[1];
    }

    if (!token) {
      return res.status(401).json({ success: false, mensaje: 'No autorizado — token no proporcionado' });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });

    // Validar que el token pertenezca al mismo tenant del request.
    // Un token emitido para corpsimtelec (tenantSlug=null) no puede usarse
    // para acceder a un tenant externo (mprq, loja-torneos, etc.) y viceversa.
    const tokenTenant   = decoded.tenantSlug ?? null;
    const requestTenant = req.tenant?.slug    ?? null;
    if (tokenTenant !== requestTenant) {
      return res.status(401).json({
        success: false,
        mensaje: 'Sesión no válida para este tenant. Por favor inicia sesión nuevamente.',
        codigo:  'TENANT_MISMATCH',
      });
    }

    const db = req.prisma || prisma;
    const usuario = await db.usuarios.findUnique({
      where: { id: decoded.id },
      select: { id: true, nombre: true, username: true, email: true, rol: true, empresaId: true, activo: true, permisosExtra: true, permisosAccion: true },
    });

    if (!usuario || !usuario.activo) {
      return res.status(401).json({ success: false, mensaje: 'No autorizado — usuario inactivo o inexistente' });
    }

    // El rol es el vigente en la base, no el guardado en el token: al cambiarlo,
    // la sesión abierta lo toma en la siguiente petición.
    const rol = await rolVigente(db, usuario, decoded.empresaId);
    if (!rol) {
      return res.status(401).json({ success: false, mensaje: 'Ya no tiene acceso a esta empresa. Inicie sesión nuevamente.' });
    }
    req.usuario = {
      ...usuario,
      rol: normalizarRol(rol),
      permisosExtra: Array.isArray(usuario.permisosExtra) ? usuario.permisosExtra : [],
    };

    // ── Inyectar empresa ─────────────────────────────────────────────────────
    // Prioridad: decoded.empresaId (JWT — puede venir de cambiar-empresa)
    // > usuario.empresaId (empresa base del usuario en BD)
    // > primera empresa activa (fallback monoempresa sin empresa asignada)
    const empresaIdActiva = decoded.empresaId || usuario.empresaId;

    let empresa;
    if (empresaIdActiva) {
      empresa = await db.empresas.findUnique({ where: { id: empresaIdActiva } });
      // El JWT puede referir una empresa eliminada — caer al empresa base del usuario
      if (!empresa && decoded.empresaId && usuario.empresaId) {
        empresa = await db.empresas.findUnique({ where: { id: usuario.empresaId } });
      }
    }
    if (!empresa) {
      empresa = await db.empresas.findFirst({
        where: { activo: true },
        orderBy: { id: 'asc' },
      });
    }

    if (!empresa) {
      // Si el JWT/usuario apuntaba a una empresaId específica y no se pudo resolver
      // NI esa empresa NI ninguna otra empresa activa, no inventamos un id falso
      // (eso rompe cualquier create() con FK sobre empresaId — ver facturas_compra_empresaId_fkey).
      // Se conserva el fallback a id=1 solo para instalaciones mono-empresa legítimas
      // sin empresaId en el JWT ni en el usuario.
      if (empresaIdActiva) {
        return res.status(409).json({
          success: false,
          mensaje: 'Su sesión hace referencia a una empresa que ya no existe o no está disponible. Cierre sesión y vuelva a iniciar.',
          codigo: 'EMPRESA_NO_ENCONTRADA',
        });
      }
      empresa = { id: 1, plan: process.env.AELA_EDITION || 'full', factAnualesMax: null };
    }
    req.empresa = empresa;

    if (!empresaPermitida(empresa)) return responderMantenimiento(res);
    if (!comprobarAcceso(req, res, empresa)) return;
    if (!(await revisarReferencias(req, res, db))) return;

    next();
  } catch (error) {
    return res.status(401).json({ success: false, mensaje: 'No autorizado — token inválido' });
  }
};

// ─── Solo Admin ───────────────────────────────────────────────────────────────
const soloAdmin = (req, res, next) => {
  if (tienePermiso(req.usuario?.rol, 'usuarios.gestionar')) return next();
  return res.status(403).json({ success: false, mensaje: 'Acceso denegado — solo administradores' });
};

// ─── Solo Admin o Contador ────────────────────────────────────────────────────
const adminOContador = (req, res, next) => {
  if (['admin', 'contador'].includes(normalizarRol(req.usuario?.rol))) return next();
  return res.status(403).json({ success: false, mensaje: 'Acceso denegado — se requiere rol admin o contador' });
};

// ─── Autorizar roles (lista variable) ────────────────────────────────────────
const autorizarRoles = (...roles) => (req, res, next) => {
  if (!req.usuario) {
    return res.status(401).json({ success: false, mensaje: 'No autenticado' });
  }
  const rolUsuario = normalizarRol(req.usuario.rol);
  const rolesPermitidos = roles.map(normalizarRol);
  if (!rolesPermitidos.includes(rolUsuario)) {
    return res.status(403).json({
      success: false,
      mensaje: `Acceso denegado — se requiere: ${rolesPermitidos.map(obtenerRolLabel).join(', ')}`,
    });
  }
  next();
};

// `permiso` puede ser un string único o un array — en ese caso basta con
// tener CUALQUIERA de los permisos listados (OR), útil para acciones que
// varios roles distintos pueden hacer por razones distintas (ej. cobrar una
// mesa: mesas.gestionar del rol genérico, o mesas.cobrar del rol cajero).
const autorizarPermiso = (permiso) => (req, res, next) => {
  if (!req.usuario) {
    return res.status(401).json({ success: false, mensaje: 'No autenticado' });
  }
  const permisos = Array.isArray(permiso) ? permiso : [permiso];
  if (!permisos.some((p) => tienePermiso(req.usuario.rol, p, req.usuario.permisosExtra))) {
    return res.status(403).json({
      success: false,
      mensaje: 'Acceso denegado — su rol no tiene permiso para esta acción',
    });
  }
  next();
};

module.exports = { proteger, soloAdmin, adminOContador, autorizarRoles, autorizarPermiso, puedeAdministrarEmpresa, MENSAJE_SIN_ADMINISTRACION, puedeGestionarPrincipal, MENSAJE_SOLO_PRINCIPAL };
