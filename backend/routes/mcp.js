const { comprobarAcceso, estadoAcceso, publicarAcceso, rechazarAcceso } = require('../utils/accesoSuscripcion');
// ====================================
// RUTAS: Asistentes de IA (servidor MCP) — AELA ERP
//
//   GET    /api/mcp/claves        — claves activas del usuario (sesión normal)
//   POST   /api/mcp/claves        — crear clave { nombre } → se muestra UNA vez
//   DELETE /api/mcp/claves/:id    — revocar
//   POST   /api/mcp               — endpoint MCP (Authorization: Bearer <clave>)
//
// El endpoint MCP es de SOLO LECTURA (ver utils/mcpServidor.js) y responde
// con los permisos del rol del dueño de la clave en la empresa de la clave.
// ====================================
const express = require('express');
const prisma = require('../config/prisma');
const { proteger } = require('../middleware/auth');
const { getPrismaMaster } = require('../config/prismaMaster');
const { getTenantPrisma } = require('../config/prismaTenant');
const { normalizarRol } = require('../utils/roles');
const { leerToken, crearToken, listarTokens, revocarToken, validarToken, asegurarTabla } = require('../utils/mcpTokens');
const { historial } = require('../utils/mcpAcciones');
const { procesarCuerpo } = require('../utils/mcpServidor');

const router = express.Router();

// ─── Gestión de claves (usuario con sesión) ─────────────────────────────────
router.get('/claves', proteger, async (req, res) => {
  try {
    const db = req.prisma || prisma;
    const claves = await listarTokens(db, req.usuario.id);
    res.json({ success: true, data: claves });
  } catch (e) {
    console.error('GET /mcp/claves:', e.message);
    res.status(500).json({ success: false, mensaje: 'No se pudieron cargar las claves' });
  }
});

router.post('/claves', proteger, async (req, res) => {
  try {
    const db = req.prisma || prisma;
    const creada = await crearToken(db, {
      usuarioId: req.usuario.id,
      empresaId: req.empresa.id,
      nombre: req.body?.nombre,
      tenantSlug: req.tenant?.slug || null,
      permiteAcciones: req.body?.permiteAcciones === true,
    });
    await db.auditoria.create({
      data: {
        empresaId: req.empresa.id, usuarioId: req.usuario.id, accion: 'CREATE_CLAVE_IA', tabla: 'mcp_tokens',
        registroId: creada.id, datosNuevos: { nombre: creada.nombre, pista: creada.pista, permiteAcciones: creada.permiteAcciones },
      },
    }).catch(() => {});
    res.status(201).json({ success: true, data: creada });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ success: false, mensaje: e.message });
    console.error('POST /mcp/claves:', e.message);
    res.status(500).json({ success: false, mensaje: 'No se pudo crear la clave' });
  }
});

// Historial de operaciones del asistente (preparadas, confirmadas, canceladas…)
router.get('/operaciones', proteger, async (req, res) => {
  try {
    const db = req.prisma || prisma;
    await asegurarTabla(db);
    const filas = await historial(db, req.usuario.id, 30);
    res.json({ success: true, data: filas });
  } catch (e) {
    console.error('GET /mcp/operaciones:', e.message);
    res.status(500).json({ success: false, mensaje: 'No se pudo cargar el historial' });
  }
});

router.delete('/claves/:id', proteger, async (req, res) => {
  try {
    const db = req.prisma || prisma;
    const n = await revocarToken(db, req.usuario.id, req.params.id);
    if (!n) return res.status(404).json({ success: false, mensaje: 'La clave no existe o ya estaba revocada' });
    res.json({ success: true, mensaje: 'Clave revocada: el asistente ya no podrá consultar AELA con ella.' });
  } catch (e) {
    console.error('DELETE /mcp/claves:', e.message);
    res.status(500).json({ success: false, mensaje: 'No se pudo revocar la clave' });
  }
});

// ─── Endpoint MCP ────────────────────────────────────────────────────────────
const LIMITE_POR_MINUTO = 120;
const uso = new Map(); // tokenId → { inicio, n }
function excedeLimite(id) {
  const ahora = Date.now();
  const u = uso.get(id);
  if (!u || ahora - u.inicio > 60000) { uso.set(id, { inicio: ahora, n: 1 }); return false; }
  u.n += 1;
  return u.n > LIMITE_POR_MINUTO;
}
setInterval(() => {
  const limite = Date.now() - 60000;
  for (const [k, v] of uso) if (v.inicio < limite) uso.delete(k);
}, 5 * 60000).unref();

function noAutorizado(res, mensaje) {
  res.set('WWW-Authenticate', 'Bearer realm="AELA ERP"');
  return res.status(401).json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: mensaje } });
}

async function baseDelToken(req, tenantSlug) {
  // El cliente real (no el proxy de config/prisma): se usa como contexto en runWithClient.
  if (!tenantSlug) return req.prisma || prisma.getActiveClient();
  const master = getPrismaMaster();
  if (!master) return null;
  const tenant = await master.tenants.findUnique({ where: { slug: tenantSlug } });
  if (!tenant || !['activo', 'vencido', 'suspendido'].includes(tenant.estado)) return null;
  req.tenant = tenant;
  return getTenantPrisma(tenant);
}

async function contextoDesdeClave(req) {
  const auth = String(req.headers.authorization || '');
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!token) return { error: 'Falta la clave: envía el encabezado Authorization: Bearer <clave de AELA>.' };
  const { valido, tenantSlug } = leerToken(token);
  if (!valido) return { error: 'Clave con formato inválido. Crea una en AELA → 🤖 Asistente IA.' };
  const db = await baseDelToken(req, tenantSlug);
  if (!db) return { error: 'La empresa de esta clave no está activa.' };
  const fila = await validarToken(db, token, { registrarUso: false });
  if (!fila) return { error: 'Clave revocada o inexistente. Crea una nueva en AELA → 🤖 Asistente IA.' };

  const usuario = await db.usuarios.findUnique({
    where: { id: fila.usuarioId },
    select: { id: true, nombre: true, rol: true, empresaId: true, activo: true, permisosExtra: true },
  });
  if (!usuario || !usuario.activo) return { error: 'El usuario dueño de la clave está inactivo.' };
  let rol = usuario.rol;
  if (fila.empresaId !== usuario.empresaId) {
    const acceso = await db.usuario_empresas.findUnique({ where: { usuarioId_empresaId: { usuarioId: usuario.id, empresaId: fila.empresaId } } }).catch(() => null);
    if (!acceso) return { error: 'El usuario ya no tiene acceso a la empresa de esta clave.' };
    rol = acceso.rol;
  }
  const empresa = await db.empresas.findUnique({ where: { id: fila.empresaId } });
  if (!empresa) return { error: 'La empresa de esta clave ya no existe.' };
  return {
    tokenId: fila.id,
    ctx: {
      db,
      empresa,
      // Lo necesita la emisión de facturas (procesamiento SRI en segundo plano por tenant).
      tenantSlug: tenantSlug || null,
      clave: { id: fila.id, nombre: fila.nombre, permiteAcciones: fila.permiteAcciones === true },
      usuario: { ...usuario, rol: normalizarRol(rol), permisosExtra: Array.isArray(usuario.permisosExtra) ? usuario.permisosExtra : [] },
    },
  };
}

router.post('/', async (req, res) => {
  try {
    const { error, ctx, tokenId } = await contextoDesdeClave(req);
    if (error) return noAutorizado(res, error);
    if (!comprobarAcceso(req, res, ctx.empresa)) return;
    const acceso = estadoAcceso(req.tenant, ctx.empresa);
    publicarAcceso(req, res, acceso);
    if (acceso.modo === 'lectura') {
      const consultas = new Set(['info_empresa','resumen_ventas','listar_facturas','estado_factura','buscar_clientes','cuentas_por_cobrar','buscar_productos','productos_stock_bajo','resumen_compras','compras_por_revisar']);
      const llamadas = Array.isArray(req.body) ? req.body : [req.body];
      if (llamadas.some((c) => c?.method === 'tools/call' && !consultas.has(c.params?.name))) return rechazarAcceso(res, acceso);
      ctx.clave.permiteAcciones = false;
    }
    if (excedeLimite(tokenId)) {
      return res.status(429).json({ jsonrpc: '2.0', id: null, error: { code: -32002, message: 'Demasiadas consultas por minuto. Espera un momento.' } });
    }
    if (req.body === undefined || req.body === null || typeof req.body !== 'object') {
      return res.status(400).json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Se esperaba un cuerpo JSON-RPC' } });
    }
    const ejecutar = () => procesarCuerpo(req.body, ctx);
    const { status, body } = await new Promise((resolve, reject) => {
      prisma.runWithClient(ctx.db, () => ejecutar().then(resolve, reject));
    });
    if (!body) return res.status(status).end();
    res.status(status).json(body);
  } catch (e) {
    console.error('POST /api/mcp:', e.message);
    res.status(500).json({ jsonrpc: '2.0', id: null, error: { code: -32603, message: 'Error interno de AELA' } });
  }
});

// Servidor sin sesión: no hay flujo SSE ni sesión que cerrar.
router.get('/', (_req, res) => {
  res.set('Allow', 'POST').status(405).json({
    servidor: 'AELA ERP — MCP (solo lectura)',
    uso: 'Configura esta URL en tu asistente de IA con el encabezado Authorization: Bearer <clave>. Crea la clave en AELA → 🤖 Asistente IA.',
  });
});
router.delete('/', (_req, res) => res.set('Allow', 'POST').status(405).end());

module.exports = router;
