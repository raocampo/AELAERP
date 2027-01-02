// ====================================
// UTILIDAD DE AUDITORÍA
// Registra acciones en la tabla auditoria
// ====================================
//
// Auditoría ampliada (2026-12-21):
//   • registrarAuditoria(): registro explícito (lo usan facturas, compras,
//     notas de venta, guías, retenciones, el inicio de sesión…).
//   • middlewareAuditoria: registra SOLO cada acción que cambia datos
//     (POST/PUT/PATCH/DELETE con respuesta 2xx) de un usuario con sesión, con
//     módulo, acción, registro, IP y el cuerpo enviado sin datos sensibles. Si
//     la ruta ya registró por su cuenta (registrarAuditoria con req), no se
//     duplica.
//   • Antes y después: la ruta deja req.auditoria = { antes } (el registro
//     antes del cambio) y el middleware guarda solo los campos que cambiaron,
//     comparando con la respuesta (data) o con req.auditoria.despues.

const prisma = require('../config/prisma');

// Claves cuyo valor nunca se guarda (contraseñas, firma, tokens, claves de
// desbloqueo de equipos…).
const CLAVE_SENSIBLE = /pass|contrase|secret|token|firma|p12|certif|cvv|base64|api_?key|desbloqueo|patron/i;
const CLAVES_EXACTAS_SENSIBLES = new Set(['clave', 'pin']);
const esSensible = (k) => CLAVE_SENSIBLE.test(k) || CLAVES_EXACTAS_SENSIBLES.has(String(k).toLowerCase());

// Prefijos que no se auditan: públicos, de solo consulta, o de mucho tráfico
// sin valor de auditoría (sondeo del agente, trabajos de impresión, avisos).
const RUTAS_EXCLUIDAS = [
  '/api/auth/login', '/api/auth/bootstrap', // el inicio de sesión se registra en auth.js
  '/api/registro', '/api/herramientas', '/api/contacto', '/api/lector-remoto',
  '/api/taller-celular', '/api/consulta-orden', '/api/menu-publico',
  '/api/comprobantes-publicos', '/api/notificaciones', '/api/mcp',
  '/api/agente-impresion', '/api/impresora', '/api/super-admin', '/api/ext/',
  '/api/auditoria',
];
// Último tramo de la ruta que indica una consulta hecha con POST.
const TRAMO_CONSULTA = /^(buscar|busqueda|consultar|consulta|preview|vista-previa|previsualizar|calcular|validar|simular|exportar|descargar|pdf|xml|ride|imprimir|verificar|refrescar|test-email|probar|prueba|qr.*)$/i;

const METODOS_CAMBIO = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const MAX_JSON = 8000;

/** Tramos de la ruta sin /api ni la cadena de consulta. */
function tramos(ruta) {
  return String(ruta || '').split('?')[0].split('/').filter(Boolean).slice(1);
}

/** ¿Se audita esta petición? (solo cambios, no excluidas, no consultas). */
function esAuditable(metodo, ruta) {
  if (!METODOS_CAMBIO.has(String(metodo).toUpperCase())) return false;
  const limpia = String(ruta || '').split('?')[0];
  if (!limpia.startsWith('/api/')) return false;
  if (RUTAS_EXCLUIDAS.some((p) => limpia === p || limpia.startsWith(p.endsWith('/') ? p : `${p}/`))) return false;
  const ultimo = tramos(limpia).filter((t) => !/^\d+$/.test(t)).pop() || '';
  return !TRAMO_CONSULTA.test(ultimo);
}

/** Acción legible a partir del método y la ruta. */
function accionDe(metodo, ruta) {
  const ts = tramos(ruta).slice(1).filter((t) => !/^\d+$/.test(t)).join('/').toLowerCase();
  const reglas = [
    [/anul/, 'ANULAR'], [/elimin|borrar/, 'ELIMINAR'], [/cierre|cerrar/, 'CERRAR'],
    [/apertura|abrir|reabrir/, 'ABRIR'], [/aprobar/, 'APROBAR'], [/rechaz/, 'RECHAZAR'],
    [/importa/, 'IMPORTAR'], [/autoriz|enviar-sri|reenviar|enviar|reprocesar/, 'ENVIAR'],
    [/restaur/, 'RESTAURAR'], [/fusionar/, 'FUSIONAR'], [/cambiar-password|password/, 'CAMBIAR_CONTRASENA'],
    [/cambiar-empresa/, 'CAMBIAR_EMPRESA'], [/bloque/, 'BLOQUEAR'],
  ];
  for (const [re, accion] of reglas) if (re.test(ts)) return accion;
  const m = String(metodo).toUpperCase();
  if (m === 'DELETE') return 'ELIMINAR';
  if (m === 'POST') return 'CREAR';
  return 'EDITAR';
}

/** Módulo = primer tramo después de /api (p. ej. "facturas", "productos"). */
function moduloDe(ruta) {
  return tramos(ruta)[0] || null;
}

/** Id del registro: el primer número de la ruta. */
function registroDe(ruta) {
  const n = tramos(ruta).find((t) => /^\d+$/.test(t));
  return n ? parseInt(n, 10) : null;
}

/** Valor seguro y corto para guardar (sin datos sensibles ni archivos). */
function limpiar(valor, profundidad = 0) {
  if (valor === null || valor === undefined) return valor;
  if (valor instanceof Date) return valor.toISOString();
  if (typeof valor === 'object' && typeof valor.toFixed === 'function' && typeof valor.toNumber === 'function') return valor.toString(); // Decimal de Prisma
  if (typeof valor === 'string') {
    if (valor.startsWith('data:')) return '(archivo)';
    return valor.length > 300 ? `${valor.slice(0, 300)}…` : valor;
  }
  if (typeof valor !== 'object') return valor;
  if (profundidad >= 3) return Array.isArray(valor) ? `(${valor.length} elementos)` : '(…)';
  if (Array.isArray(valor)) {
    const lista = valor.slice(0, 15).map((v) => limpiar(v, profundidad + 1));
    if (valor.length > 15) lista.push(`(+${valor.length - 15} más)`);
    return lista;
  }
  const out = {};
  for (const [k, v] of Object.entries(valor)) {
    out[k] = esSensible(k) ? '(oculto)' : limpiar(v, profundidad + 1);
  }
  return out;
}

/** Recorta un objeto si su JSON es demasiado grande (deja la lista de campos). */
function acotar(obj) {
  if (obj === undefined || obj === null) return obj;
  const json = JSON.stringify(obj);
  if (json.length <= MAX_JSON) return obj;
  return { _recortado: true, campos: Object.keys(obj).slice(0, 60) };
}

const comparable = (v) => {
  const l = limpiar(v, 2);
  return l === null || l === undefined ? '' : typeof l === 'object' ? JSON.stringify(l) : String(l);
};

/**
 * Campos que cambiaron entre `antes` y `despues` (solo los que existen en
 * ambos). Ignora fechas de control y valores sensibles (se marcan cambiados
 * sin mostrarlos).
 */
function diferencias(antes, despues) {
  if (!antes || !despues || typeof antes !== 'object' || typeof despues !== 'object') return null;
  const ignorar = new Set(['updatedAt', 'createdAt', 'fechaActualizacion']);
  const a = {}; const d = {};
  for (const k of Object.keys(despues)) {
    if (ignorar.has(k) || !(k in antes)) continue;
    if (comparable(antes[k]) === comparable(despues[k])) continue;
    if (esSensible(k)) { a[k] = '(oculto)'; d[k] = '(cambiado)'; continue; }
    a[k] = limpiar(antes[k], 1);
    d[k] = limpiar(despues[k], 1);
  }
  return Object.keys(d).length ? { antes: a, despues: d } : { antes: {}, despues: {} };
}

// req.ip respeta «trust proxy»; el primer valor de X-Forwarded-For lo escribe el cliente.
const ipDe = (req) => (req ? (req.ip || req.socket?.remoteAddress || null) : null);

/**
 * Registrar una acción de auditoría.
 * No lanza error — nunca debe interrumpir la operación principal.
 *
 * @param {object}  params
 * @param {number}  [params.usuarioId]       - ID del usuario que realizó la acción
 * @param {number}  [params.empresaId]       - ID de la empresa (se toma de req.empresa.id si no se pasa)
 * @param {string}  params.accion            - Tipo de acción: CREATE, UPDATE, DELETE, LOGIN, LOGOUT, etc.
 * @param {string}  [params.tabla]           - Tabla afectada
 * @param {number}  [params.registroId]      - ID del registro afectado
 * @param {object}  [params.datosAnteriores] - Snapshot antes del cambio (UPDATE/DELETE)
 * @param {object}  [params.datosNuevos]     - Snapshot después del cambio (CREATE/UPDATE)
 * @param {object}  [params.req]             - Request de Express (para IP y User-Agent)
 * @param {object}  [params.db]              - Cliente Prisma (por defecto el del request)
 */
const registrarAuditoria = async ({
  usuarioId, empresaId, accion, tabla, registroId,
  datosAnteriores, datosNuevos, req, db,
}) => {
  if (req) req._auditado = true; // el middleware no vuelve a registrar esta petición
  try {
    const cliente = db || req?.prisma || prisma;
    const empId = empresaId || req?.empresa?.id || undefined;
    const ua = req ? (req.headers?.['user-agent'] || null) : null;

    await cliente.auditoria.create({
      data: {
        ...(empId    ? { empresaId: empId }                            : {}),
        ...(usuarioId ? { usuario: { connect: { id: usuarioId } } }   : {}),
        accion,
        tabla:       tabla       || null,
        registroId:  registroId  || null,
        datosAntes:  datosAnteriores ? acotar(datosAnteriores) : undefined,
        datosNuevos: datosNuevos     ? acotar(datosNuevos)     : undefined,
        ip:          ipDe(req),
        userAgent:   ua ? String(ua).slice(0, 500) : null,
      },
    });
  } catch (error) {
    console.error('Error al registrar auditoría:', error.message);
  }
};

/**
 * Middleware: registra cada cambio exitoso de un usuario con sesión al
 * terminar la respuesta. Va después de resolver el tenant (usa req.prisma).
 */
function middlewareAuditoria(req, res, next) {
  const ruta = req.originalUrl || req.url;
  if (!esAuditable(req.method, ruta)) return next();

  // Guardar el cuerpo de la respuesta para tomar el id creado y el «después».
  const jsonOriginal = res.json.bind(res);
  res.json = (cuerpo) => {
    res.locals._respuestaAuditoria = cuerpo;
    return jsonOriginal(cuerpo);
  };

  res.on('finish', () => {
    if (res.statusCode >= 400 || req._auditado || !req.usuario?.id) return;
    const resp = res.locals._respuestaAuditoria;
    const datosResp = resp && typeof resp === 'object' ? (resp.data ?? resp) : null;
    const extra = req.auditoria || {};
    const idRespuesta = datosResp && !Array.isArray(datosResp) && Number.isInteger(datosResp.id) ? datosResp.id : null;

    let datosAnteriores;
    const datosNuevos = { ruta: `${req.method} ${String(ruta).split('?')[0]}` };
    if (extra.antes) {
      const dif = diferencias(extra.antes, extra.despues || datosResp);
      if (dif) { datosAnteriores = dif.antes; datosNuevos.cambios = dif.despues; }
    }
    const cuerpo = limpiar(req.body || {});
    if (cuerpo && typeof cuerpo === 'object' && Object.keys(cuerpo).length && !datosNuevos.cambios) datosNuevos.cuerpo = cuerpo;
    if (extra.descripcion) datosNuevos.descripcion = String(extra.descripcion).slice(0, 300);

    registrarAuditoria({
      usuarioId: req.usuario.id,
      empresaId: req.empresa?.id,
      accion: extra.accion || accionDe(req.method, ruta),
      tabla: extra.tabla || moduloDe(ruta),
      registroId: extra.registroId || registroDe(ruta) || idRespuesta,
      datosAnteriores,
      datosNuevos,
      // Copia mínima: registrarAuditoria marca _auditado en ella, no en req.
      req: { headers: req.headers, socket: req.socket, ip: req.ip, prisma: req.prisma, empresa: req.empresa },
    });
  });
  next();
}

module.exports = {
  registrarAuditoria,
  middlewareAuditoria,
  _interno: { esAuditable, accionDe, moduloDe, registroDe, limpiar, diferencias, acotar },
};
