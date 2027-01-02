export const MODULOS_TODOS = [
  'facturacionHabilitada',
  'cajaDiariaHabilitada', 'posHabilitado', 'inventarioHabilitado',
  'comprasHabilitadas', 'buzonSriHabilitado',
  'contabilidadHabilitada', 'retencionesHabilitadas', 'liquidacionesHabilitadas',
  'atsHabilitado', 'tributarioHabilitado', 'bancosHabilitado',
  'talentoHumanoHabilitado',
];

export const CAPACIDADES_PLAN = {
  lite: {
    facturacionHabilitada: true,
    cajaDiariaHabilitada: true,
    posHabilitado: true,
    inventarioHabilitado: true,
    comprasHabilitadas: true,
    buzonSriHabilitado: false,
    contabilidadHabilitada: false,
    retencionesHabilitadas: false,
    liquidacionesHabilitadas: false,
    atsHabilitado: false,
    tributarioHabilitado: false,
    bancosHabilitado: false,
    talentoHumanoHabilitado: false,
  },
  medium: {
    facturacionHabilitada: true,
    cajaDiariaHabilitada: true,
    posHabilitado: true,
    inventarioHabilitado: true,
    comprasHabilitadas: true,
    buzonSriHabilitado: true,
    contabilidadHabilitada: false,
    retencionesHabilitadas: false,
    liquidacionesHabilitadas: false,
    atsHabilitado: false,
    tributarioHabilitado: true,
    bancosHabilitado: true,
    talentoHumanoHabilitado: true,
  },
  pro: {
    facturacionHabilitada: true,
    cajaDiariaHabilitada: true,
    posHabilitado: true,
    inventarioHabilitado: true,
    comprasHabilitadas: true,
    buzonSriHabilitado: true,
    contabilidadHabilitada: true,
    retencionesHabilitadas: true,
    liquidacionesHabilitadas: true,
    atsHabilitado: true,
    tributarioHabilitado: true,
    bancosHabilitado: true,
    talentoHumanoHabilitado: true,
  },
};

// Techo por tenant (módulos contratados) o, si no está seteado, techo legado por plan.
// Espejo de capacidadesModulos() en backend/utils/configuracionSistema.js.
export function capacidadesModulos(empresa = {}) {
  const contratados = empresa?.modulosContratados;
  if (Array.isArray(contratados)) {
    const set = new Set(contratados);
    return Object.fromEntries(MODULOS_TODOS.map((k) => [k, set.has(k)]));
  }
  return capacidadesPlan(empresa?.plan);
}

export function normalizarTipoSistema(value, fallback = 'lite') {
  const raw = String(value ?? fallback ?? 'lite').trim().toLowerCase();
  if (raw === 'full') return 'pro';
  return ['lite', 'medium', 'pro'].includes(raw) ? raw : 'lite';
}

export function normalizarModoOperacion(value, fallback = 'monoempresa') {
  const raw = String(value || fallback || 'monoempresa').trim().toLowerCase();
  if (['multi', 'multiempresa'].includes(raw)) return 'multiempresa';
  return 'monoempresa';
}

export function capacidadesPlan(plan) {
  return CAPACIDADES_PLAN[normalizarTipoSistema(plan)] || CAPACIDADES_PLAN.lite;
}

export function construirSistemaFallback(empresaActual = null, {
  edition = 'full',
  modoOperacion = 'monoempresa',
} = {}) {
  const plan = normalizarTipoSistema(empresaActual?.plan || edition || 'pro');
  const caps = capacidadesModulos(empresaActual || { plan });

  return {
    tipoSistema: plan,
    modoOperacion: normalizarModoOperacion(modoOperacion),
    cajaNombre: 'Caja General',
    cierreCajaObligatorio: false,
    documentoPosDefault: plan === 'lite' ? 'nota_venta' : 'factura',
    permitirStockNegativo: false,
    sbuEcuador: 500.00,
    ...caps,
  };
}

export function crearEmpresaFallback(edition = 'full') {
  const plan = normalizarTipoSistema(edition);
  return {
    plan,
    factAnualesMax: plan === 'lite' ? 100 : null,
    maxUsuarios: plan === 'pro' ? null : 3,
  };
}

export function obtenerPlanLabel(plan) {
  const tipoSistema = normalizarTipoSistema(plan);
  if (tipoSistema === 'lite') return 'Lite';
  if (tipoSistema === 'medium') return 'Medium';
  return 'Pro';
}

export function resolverEstadoSistema({ sistema = null, empresa = null, edition = 'full', modoOperacion = 'monoempresa' } = {}) {
  const tipoSistemaActual = normalizarTipoSistema(sistema?.tipoSistema || empresa?.plan || edition || 'pro');
  const modoOperacionActual = normalizarModoOperacion(sistema?.modoOperacion || modoOperacion);
  const esLite = tipoSistemaActual === 'lite';
  const esMedium = tipoSistemaActual === 'medium';
  const esPro = tipoSistemaActual === 'pro';

  return {
    tipoSistemaActual,
    modoOperacionActual,
    esLite,
    esMedium,
    esPro,
    esFull: esPro,
    modoMulti: modoOperacionActual === 'multiempresa',
    planLabel: obtenerPlanLabel(tipoSistemaActual),
  };
}

export function obtenerModulosHabilitados(sistema) {
  return {
    pos: Boolean(sistema?.posHabilitado),
    inventario: Boolean(sistema?.inventarioHabilitado),
    caja: Boolean(sistema?.cajaDiariaHabilitada),
    facturacion: Boolean(sistema?.facturacionHabilitada),
    compras: Boolean(sistema?.comprasHabilitadas),
    buzonSri: Boolean(sistema?.buzonSriHabilitado),
    contabilidad: Boolean(sistema?.contabilidadHabilitada),
    retenciones: Boolean(sistema?.retencionesHabilitadas),
    liquidaciones: Boolean(sistema?.liquidacionesHabilitadas),
    ats: Boolean(sistema?.atsHabilitado),
    tributario: Boolean(sistema?.tributarioHabilitado),
    bancos: Boolean(sistema?.bancosHabilitado),
    talentoHumano: Boolean(sistema?.talentoHumanoHabilitado),
    restaurante: Boolean(sistema?.restauranteHabilitado),
    equipos: Boolean(sistema?.equiposHabilitado),
  };
}

export function planBloqueadoPorRequisito(planMin, { esLite = false, esMedium = false } = {}) {
  if (!planMin) return false;
  if (planMin === 'medium') return esLite;
  if (planMin === 'pro') return esLite || esMedium;
  return false;
}

export function moduloDeshabilitadoPorConfiguracion(item, sistema) {
  if (!item?.modulo) return false;
  return !sistema?.[item.modulo];
}

// Rutas que no aplican a un contribuyente Negocio Popular (RIMPE): no
// emite factura ni está sujeto a las obligaciones del régimen general
// (agente/sujeto de retención, ATS, declaraciones de IVA/renta mensual).
// Fuente única — usada por el sidebar (Layout.jsx) y por QuickBar para
// que ningún atajo lleve a una pantalla que no le corresponde a este
// régimen. Ver docs/pendientes-2026-08-25-negocio-popular.md.
export const RUTAS_OCULTAS_NEGOCIO_POPULAR = [
  '/facturas',
  '/facturas/importar-historicas',
  '/facturas/nueva',
  '/notas-debito',
  '/guias-remision',
  '/retenciones',
  '/retenciones-recibidas',
  '/ats',
  '/control-tributario',
  '/declaraciones',
  '/reportes-tributarios',
];

// Plan Lite básico (marca `planBasico` del servidor): no se presentan estos
// módulos; de Configuración solo queda el SRI y de Administración, Usuarios.
export const RUTAS_OCULTAS_PLAN_BASICO = [
  '/retenciones', '/retenciones-recibidas', '/ats', '/declaraciones', '/reportes-tributarios',
  '/control-tributario', '/contabilidad', '/activos-fijos', '/cuentas-por-cobrar', '/cuentas-por-pagar', '/caja-chica',
  '/bancos', '/talento-humano',
  '/configuracion-sistema', '/configuracion/utilidades', '/configuracion/sucursales',
  '/asistente-ia', '/suscripcion', '/auditoria', '/empresas',
  // Lo que la tarjeta del plan Lite no ofrece
  '/proformas', '/estadisticas', '/notas-debito', '/guias-remision', '/liquidaciones', '/buzon',
  '/facturas/importar-historicas', '/compras/importar-historicas', '/finanzas',
  '/restaurante', '/equipos', '/servicio-tecnico', '/panel-vendedor',
];

export function ocultoEnPlanBasico(ruta, sistema) {
  if (!sistema?.planBasico || !ruta) return false;
  const base = ruta.split('?')[0];
  return RUTAS_OCULTAS_PLAN_BASICO.some((r) => base === r || base.startsWith(`${r}/`));
}

export function ocultoPorNegocioPopular(ruta, sistema) {
  if (!sistema?.negocioPopular || !ruta) return false;
  const base = ruta.split('?')[0];
  // Con facturas anteriores, la lista sigue en el menú para consultarlas.
  if (base === '/facturas' && sistema.tieneFacturas) return false;
  return RUTAS_OCULTAS_NEGOCIO_POPULAR.includes(base);
}
