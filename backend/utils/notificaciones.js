// ====================================
// utils/notificaciones.js — AELA
// Notificaciones dentro del sistema (campana de la barra superior),
// 2026-12-20. Una fila por destinatario; `clave` evita repetir el mismo
// aviso al mismo usuario (p. ej. el mismo repuesto de la misma orden).
// Los avisos nunca deben romper la operación que los genera: quien llama
// puede usar `notificarSeguro`.
// ====================================
const { tienePermiso } = require('./roles');

let enviarCorreo = null; // inyectable en pruebas

// Correo con el aviso (2026-12-20), en segundo plano: nunca demora ni rompe
// la operación que lo genera. Solo a usuarios con correo.
function enviarPorCorreo(db, { usuarios, titulo, mensaje, enlace }) {
  (async () => {
    const lista = await db.usuarios.findMany({ where: { id: { in: usuarios }, activo: true }, select: { email: true, nombre: true } });
    const enviar = enviarCorreo || require('./email').enviarConFallback;
    const base = String(process.env.FRONTEND_URL || '').split(',')[0].replace(/\/$/, '');
    const url = enlace && base ? `${base}${enlace}` : null;
    await Promise.allSettled(lista.filter((u) => u.email).map((u) => enviar({
      from: process.env.SMTP_FROM || 'AELA ERP <info@corpsimtelec.com>',
      to: u.email,
      subject: `[AELA] ${titulo}`,
      text: [`Hola ${u.nombre || ''},`, '', titulo, mensaje || '', url ? `\nAbrir en AELA: ${url}` : ''].join('\n'),
    })));
  })().catch((e) => console.warn('notificaciones (correo):', e?.message || e));
}

/**
 * Usuarios activos de la empresa con alguno de los permisos: los de esa
 * empresa principal (rol del usuario) y los que tienen acceso a ella en
 * multiempresa (rol de usuario_empresas).
 */
async function destinatariosConPermiso(db, empresaId, permisos, { excluir = [] } = {}) {
  const lista = Array.isArray(permisos) ? permisos : [permisos];
  const [propios, accesos] = await Promise.all([
    db.usuarios.findMany({ where: { empresaId, activo: true }, select: { id: true, rol: true, permisosExtra: true } }),
    db.usuario_empresas
      ? db.usuario_empresas.findMany({
        where: { empresaId },
        select: { rol: true, usuario: { select: { id: true, activo: true, permisosExtra: true } } },
      }).catch(() => [])
      : [],
  ]);
  const candidatos = [
    ...propios.map((u) => ({ id: u.id, rol: u.rol, extra: u.permisosExtra })),
    ...accesos.filter((a) => a.usuario?.activo).map((a) => ({ id: a.usuario.id, rol: a.rol, extra: a.usuario.permisosExtra })),
  ];
  const ids = new Set();
  for (const c of candidatos) {
    if (excluir.includes(c.id)) continue;
    const extra = Array.isArray(c.extra) ? c.extra : [];
    if (lista.some((p) => tienePermiso(c.rol, p, extra))) ids.add(c.id);
  }
  return [...ids];
}

/**
 * Crea la notificación para cada usuario. Con `clave`, no se repite para
 * quien ya la tiene (leída o no). Devuelve cuántas se crearon.
 */
async function notificar(db, { empresaId, usuarios, tipo, titulo, mensaje = null, enlace = null, clave = null, correo = false }) {
  const ids = [...new Set((usuarios || []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (!ids.length) return 0;
  let destino = ids;
  if (clave) {
    const ya = await db.notificaciones.findMany({ where: { usuarioId: { in: ids }, clave }, select: { usuarioId: true } });
    const tienen = new Set(ya.map((n) => n.usuarioId));
    destino = ids.filter((id) => !tienen.has(id));
  }
  if (!destino.length) return 0;
  const datos = destino.map((usuarioId) => ({
    empresaId,
    usuarioId,
    tipo: String(tipo).slice(0, 40),
    titulo: String(titulo).slice(0, 200),
    mensaje: mensaje ? String(mensaje).slice(0, 2000) : null,
    enlace: enlace ? String(enlace).slice(0, 300) : null,
    clave: clave ? String(clave).slice(0, 120) : null,
  }));
  const r = await db.notificaciones.createMany({ data: datos });
  if (correo) enviarPorCorreo(db, { usuarios: destino, titulo, mensaje, enlace });
  return r.count;
}

async function notificarPorPermiso(db, { empresaId, permisos, excluir = [], ...aviso }) {
  const usuarios = await destinatariosConPermiso(db, empresaId, permisos, { excluir });
  return notificar(db, { empresaId, usuarios, ...aviso });
}

// Para llamar después de confirmar la operación: si el aviso falla, solo se
// registra en el log.
async function notificarSeguro(fn) {
  try {
    return await fn();
  } catch (e) {
    console.error('notificaciones:', e?.message || e);
    return 0;
  }
}

module.exports = {
  destinatariosConPermiso, notificar, notificarPorPermiso, notificarSeguro,
  _interno: { setEnviarCorreo: (fn) => { enviarCorreo = fn; } },
};
