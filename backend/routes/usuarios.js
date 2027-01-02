// ====================================
// USUARIOS
// backend/routes/usuarios.js
// ====================================

const express  = require('express');
const router   = express.Router();
const bcrypt   = require('bcryptjs');
const prisma   = require('../config/prisma');
const { proteger, soloAdmin, puedeAdministrarEmpresa, MENSAJE_SIN_ADMINISTRACION, puedeGestionarPrincipal, MENSAJE_SOLO_PRINCIPAL } = require('../middleware/auth');
const { checkLimiteUsuarios } = require('../middleware/edition');
const { esLiteConTopes } = require('../utils/cupoAnual');
const MENSAJE_ROL_BASICO = 'El plan Lite permite los roles Administrador, Secretaria, Operador y Cajero';
const {
  normalizarUsername,
  normalizarEmail,
  esUsernameValido,
  esEmailValido,
  mensajeDuplicidadUsuario,
} = require('../utils/identidadUsuario');
const {
  DEFAULT_ROLE,
  esRolValido,
  listarRolesComoTexto,
  ROLES_PLAN_BASICO,
  normalizarRol,
  PERMISSIONS,
} = require('../utils/roles');

const obtenerEmpresaActual = (req) => req.empresa?.id || req.usuario?.empresaId || 1;

// Solo se persisten claves reconocidas — evita que un payload manipulado
// guarde permisos inexistentes o mal escritos (ver PERMISOS_POR_MODULO en
// frontend/src/utils/roles.js para las claves que ofrece la UI).
const CLAVES_PERMISOS_VALIDAS = new Set(Object.keys(PERMISSIONS));
const normalizarPermisosExtra = (value) => {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((p) => CLAVES_PERMISOS_VALIDAS.has(p)))];
};

const { Prisma } = require('@prisma/client');
const { normalizarPermisosAccion } = require('../utils/permisosAccion');

const obtenerUsuarioEmpresa = async (id, empresaId) => prisma.usuarios.findFirst({
  where: { id, empresaId },
});

const normalizarUsuarioSalida = (usuario) => ({
  ...usuario,
  rol: normalizarRol(usuario.rol),
  permisosExtra: Array.isArray(usuario.permisosExtra) ? usuario.permisosExtra : [],
});

// GET /api/usuarios
// ?scope=pool → devuelve usuarios de la empresa BASE del usuario (pool asignable en macro empresa)
router.get('/', proteger, soloAdmin, async (req, res) => {
  try {
    const empresaId = req.query.scope === 'pool'
      ? (req.usuario.empresaId || obtenerEmpresaActual(req))
      : obtenerEmpresaActual(req);
    const usuarios = await prisma.usuarios.findMany({
      where: { empresaId },
      select: {
        id: true,
        nombre: true,
        username: true,
        email: true,
        rol: true,
        activo: true,
        createdAt: true,
        permisosExtra: true,
        permisosAccion: true,
      },
      orderBy: [
        { rol: 'asc' },
        { nombre: 'asc' },
      ],
    });
    res.json({ success: true, data: usuarios.map(normalizarUsuarioSalida) });
  } catch (error) {
    res.status(500).json({ success: false, mensaje: 'Error al listar usuarios' });
  }
});

// POST /api/usuarios
router.post('/', proteger, soloAdmin, checkLimiteUsuarios, async (req, res) => {
  // empresaId se declara fuera del try porque el catch también lo necesita (para
  // detectar si el conflicto de username es con OTRA empresa) — un const dentro
  // del bloque try no es visible dentro del catch (son bloques hermanos, no
  // anidados), así que antes esa comparación tiraba un ReferenceError silencioso
  // (atrapado por el catch interno) y siempre caía al mensaje genérico, dejando
  // muerto el flujo de "reasignar usuario existente a esta empresa".
  const { nombre, username, email, password, rol, empresaId: empresaIdBody, permisosExtra, permisosAccion } = req.body;
  const empresaId = empresaIdBody ? parseInt(empresaIdBody, 10) : obtenerEmpresaActual(req);

  try {
    if (!(await puedeAdministrarEmpresa(prisma, req.usuario.id, empresaId))) {
      return res.status(403).json({ success: false, mensaje: MENSAJE_SIN_ADMINISTRACION });
    }

    const nombreLimpio = String(nombre || '').trim();
    const usernameLimpio = normalizarUsername(username);
    const emailLimpio = normalizarEmail(email);
    const rolNormalizado = normalizarRol(rol || DEFAULT_ROLE);

    if (!nombreLimpio || !usernameLimpio || !password) {
      return res.status(400).json({ success: false, mensaje: 'Nombre, usuario y contraseña son requeridos' });
    }

    if (!esUsernameValido(usernameLimpio)) {
      return res.status(400).json({
        success: false,
        mensaje: 'El usuario debe tener entre 3 y 40 caracteres y solo usar letras, números, punto, guion o guion bajo',
      });
    }

    if (!esEmailValido(emailLimpio)) {
      return res.status(400).json({ success: false, mensaje: 'Correo electrónico inválido' });
    }

    if (String(password).length < 8) {
      return res.status(400).json({ success: false, mensaje: 'La contraseña debe tener al menos 8 caracteres' });
    }

    if (!esRolValido(rolNormalizado)) {
      return res.status(400).json({
        success: false,
        mensaje: `Rol inválido. Roles permitidos: ${listarRolesComoTexto()}`,
      });
    }

    if (esLiteConTopes(req.empresa) && !ROLES_PLAN_BASICO.includes(rolNormalizado)) {
      return res.status(400).json({ success: false, mensaje: MENSAJE_ROL_BASICO });
    }

    if (!(await puedeGestionarPrincipal(prisma, req.usuario.id, { nuevoRol: rolNormalizado }))) {
      return res.status(403).json({ success: false, mensaje: MENSAJE_SOLO_PRINCIPAL });
    }

    const hash = await bcrypt.hash(password, 10);
    const usuario = await prisma.usuarios.create({
      data: {
        empresaId,
        nombre: nombreLimpio,
        username: usernameLimpio,
        email: emailLimpio,
        password: hash,
        rol: rolNormalizado,
        permisosExtra: normalizarPermisosExtra(permisosExtra),
        ...(normalizarPermisosAccion(permisosAccion) ? { permisosAccion: normalizarPermisosAccion(permisosAccion) } : {}),
      },
      select: { id: true, nombre: true, username: true, email: true, rol: true, activo: true, permisosExtra: true, permisosAccion: true },
    });
    res.status(201).json({ success: true, data: normalizarUsuarioSalida(usuario) });
  } catch (error) {
    if (error.code === 'P2002') {
      // Detectar si el conflicto es por username en otra empresa para dar mensaje accionable
      try {
        const existente = await prisma.usuarios.findUnique({
          where: { username: normalizarUsername(username || '') },
          select: { id: true, username: true, nombre: true, empresaId: true },
        });
        if (existente && existente.empresaId !== empresaId) {
          return res.status(409).json({
            success: false,
            mensaje: `El usuario "${existente.username}" ya existe asignado a otra empresa.`,
            codigo: 'USERNAME_OTRA_EMPRESA',
            data: { usuarioId: existente.id, username: existente.username, nombre: existente.nombre },
          });
        }
      } catch (_) { /* si falla la consulta extra, caer al mensaje genérico */ }
      return res.status(409).json({ success: false, mensaje: mensajeDuplicidadUsuario(error) });
    }
    res.status(500).json({ success: false, mensaje: 'Error al crear usuario' });
  }
});

// POST /api/usuarios/:id/reasignar-empresa — mueve un usuario existente a la empresa activa
router.post('/:id/reasignar-empresa', proteger, soloAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const empresaId = obtenerEmpresaActual(req);
    const existente = await prisma.usuarios.findUnique({ where: { id }, select: { id: true, username: true, empresaId: true, rol: true } });
    if (!existente) return res.status(404).json({ success: false, mensaje: 'Usuario no encontrado' });
    if (!(await puedeGestionarPrincipal(prisma, req.usuario.id, { afectado: existente }))) {
      return res.status(403).json({ success: false, mensaje: MENSAJE_SOLO_PRINCIPAL });
    }
    // Mover un usuario afecta a su empresa actual y a la de destino.
    for (const afectada of [existente.empresaId, empresaId]) {
      if (!(await puedeAdministrarEmpresa(prisma, req.usuario.id, afectada))) {
        return res.status(403).json({ success: false, mensaje: MENSAJE_SIN_ADMINISTRACION });
      }
    }
    const actualizado = await prisma.usuarios.update({
      where: { id },
      data: { empresaId },
      select: { id: true, nombre: true, username: true, email: true, rol: true, activo: true },
    });
    res.json({ success: true, data: normalizarUsuarioSalida(actualizado) });
  } catch (error) {
    res.status(500).json({ success: false, mensaje: 'Error al reasignar usuario' });
  }
});

// PUT /api/usuarios/:id
router.put('/:id', proteger, soloAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const empresaId = obtenerEmpresaActual(req);
    const actual = await obtenerUsuarioEmpresa(id, empresaId);

    if (!actual) {
      return res.status(404).json({ success: false, mensaje: 'Usuario no encontrado' });
    }
    req.auditoria = { antes: actual, tabla: 'usuarios', registroId: actual.id };

    const { nombre, username, email, rol, activo, password, permisosExtra, permisosAccion } = req.body;
    if (!(await puedeGestionarPrincipal(prisma, req.usuario.id, { afectado: actual, nuevoRol: rol }))) {
      return res.status(403).json({ success: false, mensaje: MENSAJE_SOLO_PRINCIPAL });
    }
    const data = {};

    if (nombre !== undefined) {
      if (!String(nombre).trim()) {
        return res.status(400).json({ success: false, mensaje: 'El nombre no puede estar vacío' });
      }
      data.nombre = String(nombre).trim();
    }

    if (username !== undefined) {
      const usernameLimpio = normalizarUsername(username);
      if (!esUsernameValido(usernameLimpio)) {
        return res.status(400).json({
          success: false,
          mensaje: 'El usuario debe tener entre 3 y 40 caracteres y solo usar letras, números, punto, guion o guion bajo',
        });
      }
      data.username = usernameLimpio;
    }

    if (email !== undefined) {
      const emailLimpio = normalizarEmail(email);
      if (!esEmailValido(emailLimpio)) {
        return res.status(400).json({ success: false, mensaje: 'Correo electrónico inválido' });
      }
      data.email = emailLimpio;
    }

    if (rol !== undefined) {
      const rolNormalizado = normalizarRol(rol);
      if (!esRolValido(rolNormalizado)) {
        return res.status(400).json({
          success: false,
          mensaje: `Rol inválido. Roles permitidos: ${listarRolesComoTexto()}`,
        });
      }
      if (esLiteConTopes(req.empresa) && rolNormalizado !== normalizarRol(actual.rol)
        && !ROLES_PLAN_BASICO.includes(rolNormalizado)) {
        return res.status(400).json({ success: false, mensaje: MENSAJE_ROL_BASICO });
      }
      data.rol = rolNormalizado;
    }

    if (activo !== undefined) {
      if (actual.id === req.usuario.id && activo === false) {
        return res.status(400).json({ success: false, mensaje: 'No puede desactivar su propio usuario' });
      }
      data.activo = Boolean(activo);
    }

    if (password !== undefined && String(password).trim()) {
      if (String(password).length < 8) {
        return res.status(400).json({ success: false, mensaje: 'La contraseña debe tener al menos 8 caracteres' });
      }
      data.password = await bcrypt.hash(password, 10);
      req.auditoria.descripcion = 'Se cambió la contraseña del usuario';
    }

    if (permisosExtra !== undefined) {
      data.permisosExtra = normalizarPermisosExtra(permisosExtra);
    }
    if (permisosAccion !== undefined) {
      data.permisosAccion = normalizarPermisosAccion(permisosAccion) ?? Prisma.DbNull;
    }

    const usuario = await prisma.usuarios.update({
      where: { id },
      data,
      select: { id: true, nombre: true, username: true, email: true, rol: true, activo: true, permisosExtra: true, permisosAccion: true },
    });
    res.json({ success: true, data: normalizarUsuarioSalida(usuario) });
  } catch (error) {
    if (error.code === 'P2002') {
      return res.status(409).json({ success: false, mensaje: mensajeDuplicidadUsuario(error) });
    }
    res.status(500).json({ success: false, mensaje: 'Error al actualizar usuario' });
  }
});

module.exports = router;
