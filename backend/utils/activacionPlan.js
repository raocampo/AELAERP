// Única lógica para activar o cambiar un plan: pago aprobado, suscripción manual
// y cambio desde el panel. El plan que aplica el sistema es el de cada empresa,
// así que aquí se lleva del catálogo (master) a las empresas.
const { normalizarPlan } = require('./planes');
const { limitesPlan, capacidadesPlan } = require('./configuracionSistema');
const { fechaSuscripcion, sumarMesesEC } = require('./fechasSuscripcion');
const { avisarPlanActivado } = require('./avisosPlan');

const NIVEL = { lite: 1, medium: 2, pro: 3 };

/**
 * Lleva `plan` a las empresas de una base. Con `planAnterior` igual al nuevo (una
 * renovación) solo sube las que estén por debajo; nunca baja a ninguna.
 * Sin `planAnterior`, todas las indicadas quedan en `plan`.
 */
async function aplicarPlanEnEmpresas(db, plan, { planAnterior, ids } = {}) {
  const destino = normalizarPlan(plan);
  if (!destino) return [];
  const cambia = planAnterior === undefined || normalizarPlan(planAnterior) !== destino;
  const empresas = await db.empresas.findMany({ where: ids ? { id: { in: ids } } : {}, select: { id: true, plan: true } });
  const cambiadas = [];
  for (const empresa of empresas) {
    const actual = normalizarPlan(empresa.plan);
    if (actual === destino || (!cambia && (NIVEL[actual] || 0) > NIVEL[destino])) continue;
    const antes = capacidadesPlan(actual);
    // Los módulos que el plan nuevo agrega quedan encendidos.
    const ganados = Object.entries(capacidadesPlan(destino)).filter(([k, v]) => v && !antes[k]).map(([k]) => [k, true]);
    await db.$transaction([
      db.empresas.update({ where: { id: empresa.id }, data: { plan: destino, ...limitesPlan(destino) } }),
      db.configuracion_sistema.updateMany({ where: { empresaId: empresa.id }, data: { tipoSistema: destino, ...Object.fromEntries(ganados) } }),
    ]);
    cambiadas.push(empresa.id);
  }
  return cambiadas;
}

// Renovar el mismo plan antes de vencer suma al vencimiento actual.
function nuevoVencimiento(tenant, plan, periodo, ahora = new Date()) {
  const vigente = !tenant.esTrial && tenant.fechaVencimiento && normalizarPlan(tenant.plan) === normalizarPlan(plan)
    ? fechaSuscripcion(tenant.fechaVencimiento) : null;
  return sumarMesesEC(vigente && vigente > ahora ? vigente : ahora, periodo === 'anual' ? 12 : 1);
}

// Dentro de una transacción de master: suscripción nueva y datos del tenant.
async function registrarSuscripcion(tx, tenant, { plan, periodo, monto, proveedor, referencia, fechaFin }) {
  await tx.suscripciones.updateMany({ where: { tenantId: tenant.id, estado: 'activo' }, data: { estado: 'vencido' } });
  const suscripcion = await tx.suscripciones.create({
    data: { tenantId: tenant.id, plan, periodo, monto, fechaFin, proveedor, pagoReferencia: referencia || null, estado: 'activo', fechaInicio: new Date() },
  });
  await tx.tenants.update({
    where: { id: tenant.id },
    data: { plan, estado: tenant.estado === 'suspendido' ? 'suspendido' : 'activo', esTrial: false, fechaVencimiento: fechaFin, fechaActivacion: new Date() },
  });
  return suscripcion;
}

// Bloquea la fila del tenant: dos activaciones a la vez se ordenan.
async function tomarTenant(tx, id) {
  await tx.tenants.update({ where: { id }, data: { updatedAt: new Date() } });
  return tx.tenants.findUnique({ where: { id } });
}

/**
 * Después de guardar en master: empresas del tenant y avisos. Devuelve false si
 * no se pudo llegar a la base del tenant; se puede repetir sin duplicar nada.
 */
async function propagarATenant(tenant, plan, { planAnterior, suscripcion } = {}) {
  require('../middleware/tenant').invalidarCacheTenant(tenant.slug);
  let db = null;
  let empresaIds = [];
  let aplicado = true;
  try {
    db = await require('../config/prismaTenant').getTenantPrisma(tenant);
    await aplicarPlanEnEmpresas(db, plan, { planAnterior });
    empresaIds = (await db.empresas.findMany({ select: { id: true } })).map((e) => e.id);
  } catch (err) {
    aplicado = false;
    console.error(`[plan] No se pudo aplicar a las empresas de '${tenant.slug}':`, err.message);
  }
  await avisarPlanActivado({
    db, empresaIds, correo: tenant.emailContacto, plan: normalizarPlan(plan) || plan,
    fechaFin: suscripcion?.fechaFin, clave: suscripcion ? `plan-activado:${suscripcion.id}` : null,
  });
  return aplicado;
}

/** Aprueba una solicitud de pago una sola vez, aunque llegue dos veces. */
async function aprobarSolicitud(master, id) {
  const resultado = await master.$transaction(async (tx) => {
    const tomada = await tx.solicitudes_pago.updateMany({ where: { id, estado: { in: ['pendiente', 'revision'] } }, data: { estado: 'pagado' } });
    const solicitud = await tx.solicitudes_pago.findUnique({ where: { id } });
    if (!tomada.count) return { estado: solicitud?.estado || null };
    const tenant = await tomarTenant(tx, solicitud.tenantId);
    const suscripcion = await registrarSuscripcion(tx, tenant, {
      plan: solicitud.plan, periodo: solicitud.periodo, monto: solicitud.monto, proveedor: solicitud.proveedor,
      referencia: solicitud.referencia || solicitud.transactionId,
      fechaFin: nuevoVencimiento(tenant, solicitud.plan, solicitud.periodo),
    });
    return { activada: true, tenant, solicitud, suscripcion };
  });
  if (!resultado.activada) return resultado;
  const { tenant, solicitud, suscripcion } = resultado;
  const aplicado = await propagarATenant(tenant, solicitud.plan, { planAnterior: tenant.plan, suscripcion });
  return { activada: true, aplicado };
}

module.exports = { aplicarPlanEnEmpresas, nuevoVencimiento, registrarSuscripcion, tomarTenant, propagarATenant, aprobarSolicitud };
