// ============================================================
//  Claves de acceso para asistentes de IA (servidor MCP de AELA).
//
//  Cada usuario crea sus propias claves desde "🤖 Asistente IA". La clave
//  dice a qué tenant pertenece (para encontrar su base de datos) y en la base
//  solo se guarda su hash SHA-256: si alguien lee la tabla no obtiene claves
//  utilizables. Se pueden revocar en cualquier momento.
//
//  Formato: aela_mcp.<slug del tenant en base64url, vacío = principal>.<48 hex>
//  La tabla vive fuera de schema.prisma (igual que ext_api_log) y se crea
//  sola la primera vez que se usa en cada base.
// ============================================================
const crypto = require('crypto');

const PREFIJO = 'aela_mcp';
const MAX_ACTIVAS_POR_USUARIO = 5;

const SQL_TABLA = [
  `CREATE TABLE IF NOT EXISTS "mcp_tokens" (
    "id" SERIAL PRIMARY KEY,
    "usuarioId" INTEGER NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "nombre" VARCHAR(80) NOT NULL,
    "hash" VARCHAR(64) NOT NULL UNIQUE,
    "pista" VARCHAR(12) NOT NULL,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ultimoUso" TIMESTAMP(3),
    "usos" INTEGER NOT NULL DEFAULT 0,
    "revocadoEn" TIMESTAMP(3)
  )`,
  `CREATE INDEX IF NOT EXISTS "mcp_tokens_usuarioId_idx" ON "mcp_tokens"("usuarioId")`,
  // Fase 2 (2026-12-17): acciones con confirmación (utils/mcpAcciones.js).
  `ALTER TABLE "mcp_tokens" ADD COLUMN IF NOT EXISTS "permiteAcciones" BOOLEAN NOT NULL DEFAULT false`,
  `CREATE TABLE IF NOT EXISTS "mcp_operaciones" (
    "id" SERIAL PRIMARY KEY,
    "codigo" VARCHAR(12) NOT NULL UNIQUE,
    "tokenId" INTEGER NOT NULL,
    "usuarioId" INTEGER NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "tipo" VARCHAR(30) NOT NULL,
    "datos" JSONB NOT NULL,
    "resumen" JSONB NOT NULL,
    "estado" VARCHAR(15) NOT NULL DEFAULT 'PENDIENTE',
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiraEn" TIMESTAMP(3) NOT NULL,
    "resueltoEn" TIMESTAMP(3),
    "resultado" JSONB,
    "error" TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS "mcp_operaciones_usuarioId_idx" ON "mcp_operaciones"("usuarioId", "creadoEn")`,
];

const basesListas = new WeakSet();
async function asegurarTabla(db) {
  if (require('./accesoSuscripcion').soloLecturaActual()) return;
  if (basesListas.has(db)) return;
  for (const sql of SQL_TABLA) await db.$executeRawUnsafe(sql);
  basesListas.add(db);
}

const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

function generarToken(tenantSlug) {
  const slug = tenantSlug ? Buffer.from(String(tenantSlug)).toString('base64url') : '';
  const secreto = crypto.randomBytes(24).toString('hex');
  return `${PREFIJO}.${slug}.${secreto}`;
}

/** { valido, tenantSlug } — no consulta la base, solo lee el formato. */
function leerToken(token) {
  const partes = String(token || '').trim().split('.');
  if (partes.length !== 3 || partes[0] !== PREFIJO || !/^[0-9a-f]{48}$/.test(partes[2])) return { valido: false };
  let tenantSlug = null;
  if (partes[1]) {
    try { tenantSlug = Buffer.from(partes[1], 'base64url').toString('utf8'); } catch { return { valido: false }; }
    if (!/^[a-z0-9-]{1,63}$/.test(tenantSlug)) return { valido: false };
  }
  return { valido: true, tenantSlug };
}

async function crearToken(db, { usuarioId, empresaId, nombre, tenantSlug, permiteAcciones = false }) {
  await asegurarTabla(db);
  const activas = await db.$queryRaw`
    SELECT COUNT(*)::int AS n FROM "mcp_tokens" WHERE "usuarioId" = ${usuarioId} AND "revocadoEn" IS NULL`;
  if ((activas[0]?.n || 0) >= MAX_ACTIVAS_POR_USUARIO) {
    const e = new Error(`Ya tienes ${MAX_ACTIVAS_POR_USUARIO} claves activas. Revoca una que no uses antes de crear otra.`);
    e.status = 409;
    throw e;
  }
  const token = generarToken(tenantSlug);
  const nombreLimpio = String(nombre || 'Asistente IA').trim().slice(0, 80) || 'Asistente IA';
  const pista = token.slice(-6);
  const filas = await db.$queryRaw`
    INSERT INTO "mcp_tokens" ("usuarioId", "empresaId", "nombre", "hash", "pista", "permiteAcciones")
    VALUES (${usuarioId}, ${empresaId}, ${nombreLimpio}, ${hashToken(token)}, ${pista}, ${permiteAcciones === true})
    RETURNING "id", "nombre", "pista", "creadoEn", "permiteAcciones"`;
  return { token, ...filas[0] };
}

async function listarTokens(db, usuarioId) {
  if (require('./accesoSuscripcion').soloLecturaActual()) {
    const [r] = await db.$queryRaw`SELECT to_regclass('mcp_tokens') AS tabla`;
    if (!r.tabla) return [];
  }
  await asegurarTabla(db);
  return db.$queryRaw`
    SELECT "id", "nombre", "pista", "creadoEn", "ultimoUso", "usos", "empresaId", "permiteAcciones"
    FROM "mcp_tokens" WHERE "usuarioId" = ${usuarioId} AND "revocadoEn" IS NULL
    ORDER BY "creadoEn" DESC`;
}

async function revocarToken(db, usuarioId, id) {
  await asegurarTabla(db);
  return db.$executeRaw`
    UPDATE "mcp_tokens" SET "revocadoEn" = CURRENT_TIMESTAMP
    WHERE "id" = ${Number(id)} AND "usuarioId" = ${usuarioId} AND "revocadoEn" IS NULL`;
}

/** Fila activa de la clave o null. Registra el uso. */
async function validarToken(db, token, { registrarUso = true } = {}) {
  if (registrarUso) await asegurarTabla(db);
  if (!registrarUso) {
    const filas = await db.$queryRaw`SELECT "id", "usuarioId", "empresaId", "nombre", "permiteAcciones" FROM "mcp_tokens" WHERE "hash" = ${hashToken(token)} AND "revocadoEn" IS NULL`;
    return filas[0] || null;
  }
  const filas = await db.$queryRaw`
    UPDATE "mcp_tokens" SET "ultimoUso" = CURRENT_TIMESTAMP, "usos" = "usos" + 1
    WHERE "hash" = ${hashToken(token)} AND "revocadoEn" IS NULL
    RETURNING "id", "usuarioId", "empresaId", "nombre", "permiteAcciones"`;
  return filas[0] || null;
}

module.exports = {
  PREFIJO, MAX_ACTIVAS_POR_USUARIO, SQL_TABLA,
  asegurarTabla, hashToken, generarToken, leerToken, crearToken, listarTokens, revocarToken, validarToken,
};
