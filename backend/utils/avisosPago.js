function urlAvisoPago() {
  const base = process.env.API_PUBLIC_URL || (process.env.RAILWAY_PUBLIC_DOMAIN
    ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}/api`
    : `http://localhost:${process.env.PORT || 5600}/api`);
  const url = new URL(base);
  url.pathname = `${url.pathname.replace(/\/api\/?$/, '').replace(/\/$/, '')}/api/suscripcion-pago/payphone-callback`;
  url.search = '';
  url.hash = '';
  return url.toString();
}

async function registrarAvisoPago(master, datos) {
  const id = Number(datos.clientTransactionId ?? datos.clientTransactionID ?? datos.ClientTransactionId);
  if (!Number.isSafeInteger(id) || id <= 0) return { status: 400, body: { ok: false, error: 'Referencia de pago inválida' } };
  const solicitud = await master.solicitudes_pago.findUnique({ where: { id }, include: { tenant: true } });
  if (!solicitud || solicitud.proveedor !== 'payphone') return { status: 404, body: { ok: false } };
  if (solicitud.estado !== 'pendiente') return { status: 200, tenantSlug: solicitud.tenant?.slug, body: { ok: true, estado: solicitud.estado } };
  const previo = solicitud.metadatos && typeof solicitud.metadatos === 'object' && !Array.isArray(solicitud.metadatos) ? solicitud.metadatos : {};
  const actualizada = await master.solicitudes_pago.updateMany({
    where: { id, proveedor: 'payphone', estado: 'pendiente' },
    data: { metadatos: { ...previo, avisoPayphone: datos, avisoRecibidoEn: new Date().toISOString() } },
  });
  return { status: 200, tenantSlug: solicitud.tenant?.slug, body: { ok: true, estado: 'pendiente', requiereRevision: true },
    notificacion: actualizada.count > 0 && !previo.avisoRecibidoEn ? {
      asunto: 'Pago PayPhone pendiente de revisión',
      mensaje: `Solicitud ${id}. Empresa: ${solicitud.tenant?.slug || solicitud.tenantId}. Verifique el pago en PayPhone antes de aprobarlo en SuperAdmin.`,
    } : null };
}

function urlRegresoPago(tenantSlug, registrado = true) {
  const url = new URL(process.env.APP_BASE_URL || 'https://aela.corpsimtelec.com');
  if (!['https:', 'http:'].includes(url.protocol)) throw new Error('APP_BASE_URL debe ser HTTP(S)');
  url.pathname = `${url.pathname.replace(/\/$/, '')}/suscripcion`;
  url.search = ''; url.hash = '';
  url.searchParams.set('avisoPago', registrado ? 'revision' : 'no-registrado');
  if (tenantSlug) url.searchParams.set('tenant', tenantSlug);
  return url.toString();
}

module.exports = { urlAvisoPago, registrarAvisoPago, urlRegresoPago };
