const { rangoCivil } = require('./operacionDiaria');
const GRUPOS = new Set(['ERROR', 'SIN_DESTINATARIO', 'SIN_REGISTRO']);
function filtroSinCorreo(empresaId, consulta = {}) {
  const page = Number(consulta.page ?? 1), limit = Number(consulta.limit ?? 25);
  if (!Number.isSafeInteger(page) || page < 1 || page > 1000000 || !Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new Error('Paginación no válida.');
  if (consulta.grupo && !GRUPOS.has(consulta.grupo)) throw new Error('Grupo no válido.');
  const fechaEmision = rangoCivil(consulta);
  const base = { empresaId, estadoSri: 'AUTORIZADO', anulada: false,
    tipoIdentificacionComprador: { not: '07' }, identificacionComprador: { not: '9999999999999' },
    ...(Object.keys(fechaEmision).length ? { fechaEmision } : {}),
    OR: [{ correoEstado: null }, { correoEstado: { not: 'ENVIADO' } }],
  };
  const grupos = {
    ERROR: { correoEstado: 'ERROR' },
    SIN_DESTINATARIO: { AND: [{ OR: [{ correoEstado: 'SIN_DESTINATARIO' }, { emailComprador: null }, { emailComprador: '' }] }, { OR: [{ correoEstado: null }, { correoEstado: { not: 'ERROR' } }] }] },
    SIN_REGISTRO: { correoEstado: null, emailComprador: { not: null }, NOT: { emailComprador: '' } },
  };
  return { base, where: { ...base, ...(consulta.grupo ? { AND: [grupos[consulta.grupo]] } : {}) }, skip: (page - 1) * limit, take: limit, page };
}
function grupoFactura(f) {
  if (f.correoEstado === 'ERROR') return 'ERROR';
  return f.correoEstado === 'SIN_DESTINATARIO' || !String(f.emailComprador || '').trim() ? 'SIN_DESTINATARIO' : 'SIN_REGISTRO';
}
async function listarSinCorreo(db, empresaId, consulta) {
  const { base, where, skip, take, page } = filtroSinCorreo(empresaId, consulta);
  const [filas, total, pendientes] = await Promise.all([
    db.facturas.findMany({ where, skip, take, orderBy: [{ fechaEmision: 'desc' }, { id: 'desc' }], select: {
      id: true, numeroFactura: true, fechaEmision: true, razonSocialComprador: true, emailComprador: true, correoEstado: true, correoDestinatario: true, correoIntentos: true,
    } }),
    db.facturas.count({ where }),
    db.facturas.count({ where: { ...base, AND: [{ OR: [{ correoEstado: { in: ['ERROR', 'SIN_DESTINATARIO'] } }, { emailComprador: null }, { emailComprador: '' }] }] } }),
  ]);
  return { data: filas.map(f => ({ ...f, grupo: grupoFactura(f) })), total, pendientes, page, limit: take };
}
module.exports = { filtroSinCorreo, grupoFactura, listarSinCorreo };
