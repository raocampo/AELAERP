const { normalizarPlan } = require('./planes');
const { soloLecturaActual } = require('./accesoSuscripcion');
// ====================================
// utils/configuracionSistema.js — AELA
// Planes: lite | medium | pro
// ====================================
const { SBU_ULTIMO } = require('./sbuEcuador');
const prisma = require('../config/prisma');
const { normalizarOpcionesEquipos } = require('./equiposOpciones');
const { normalizarOpcionesIvaTuristico, calendario, ACTIVIDADES_TURISTICAS } = require('./ivaTuristico');

const TIPOS_SISTEMA   = ['lite', 'medium', 'pro'];
const MODOS_OPERACION = ['monoempresa', 'multiempresa'];

// Prefijos que identifican ítems de regalo/combo del proveedor en compras
// (ej. "P-1043664" ligado al producto real "1043664"). Configurable por
// empresa vía configuracion_sistema.prefijosRegaloCompras (JSON en texto).
const PREFIJOS_REGALO_DEFAULT = ['P-', 'M-', 'OBQ-', 'COMBO-', 'REGALO-', 'BONI-'];

// Catálogo completo de flags de módulo — usado para validar `modulosContratados`
// y para construir el techo explícito por tenant en capacidadesModulos().
const MODULOS_TODOS = [
  'facturacionHabilitada',
  'cajaDiariaHabilitada', 'posHabilitado', 'inventarioHabilitado',
  'comprasHabilitadas', 'buzonSriHabilitado',
  'contabilidadHabilitada', 'retencionesHabilitadas', 'liquidacionesHabilitadas',
  'atsHabilitado', 'tributarioHabilitado', 'bancosHabilitado',
  'talentoHumanoHabilitado', 'vendedorHabilitado',
];

// ─── Normalizar prefijos de regalo/combo (JSON en texto -> array) ────────────
function normalizarPrefijosRegalo(value, fallback = PREFIJOS_REGALO_DEFAULT) {
  let lista = null;
  if (Array.isArray(value)) {
    lista = value;
  } else if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) lista = parsed;
    } catch {
      // JSON inválido → usar fallback
    }
  }

  if (!lista) return [...fallback];

  const normalizada = [...new Set(
    lista
      .map((p) => String(p || '').trim().toUpperCase())
      .filter(Boolean)
  )];

  return normalizada.length > 0 ? normalizada : [...fallback];
}

// ─── Normalizar plan ──────────────────────────────────────────────────────────
function normalizarTipoSistema(value, fallback = 'lite') {
  return normalizarPlan(value ?? fallback) || 'lite';
}

function normalizarModoOperacion(value, fallback = 'monoempresa') {
  const raw = String(value || fallback || 'monoempresa').toLowerCase();
  if (['multi', 'multiempresa'].includes(raw)) return 'multiempresa';
  return 'monoempresa';
}

// ─── Capacidades por plan ─────────────────────────────────────────────────────
// Devuelve qué módulos están permitidos para un plan dado.
// Estos son los TOPES; el admin puede desactivar hacia abajo pero no activar lo que el plan no permite.
function capacidadesPlan(plan) {
  switch (normalizarPlan(plan)) {
    case 'lite':
      // Lite: Facturación, Notas de Venta, Caja, POS, Compras (solo ingreso
      // manual — Buzón SRI e importación histórica quedan en Medium+) e
      // Inventario (tope de 200 productos, ver LIMITE_PRODUCTOS_LITE).
      return {
        facturacionHabilitada:    true,
        cajaDiariaHabilitada:     true,
        posHabilitado:            true,
        inventarioHabilitado:     true,
        comprasHabilitadas:       true,
        buzonSriHabilitado:       false,
        contabilidadHabilitada:   false,
        retencionesHabilitadas:   false,
        liquidacionesHabilitadas: false,
        atsHabilitado:            false,
        tributarioHabilitado:     false,
        bancosHabilitado:         false,
        talentoHumanoHabilitado:  false,
        vendedorHabilitado:       false,
      };
    case 'medium':
      return {
        facturacionHabilitada:    true,
        cajaDiariaHabilitada:     true,
        posHabilitado:            true,
        inventarioHabilitado:     true,
        comprasHabilitadas:       true,
        buzonSriHabilitado:       true,
        contabilidadHabilitada:   false,
        retencionesHabilitadas:   false,
        liquidacionesHabilitadas: false,
        atsHabilitado:            false,
        tributarioHabilitado:     true,
        bancosHabilitado:         true,
        talentoHumanoHabilitado:  true,
        vendedorHabilitado:       true,
      };
    default:
      return Object.fromEntries(MODULOS_TODOS.map(k => [k, false]));
    case 'pro':
      return {
        facturacionHabilitada:    true,
        cajaDiariaHabilitada:     true,
        posHabilitado:            true,
        inventarioHabilitado:     true,
        comprasHabilitadas:       true,
        buzonSriHabilitado:       true,
        contabilidadHabilitada:   true,
        retencionesHabilitadas:   true,
        liquidacionesHabilitadas: true,
        atsHabilitado:            true,
        tributarioHabilitado:     true,
        bancosHabilitado:         true,
        talentoHumanoHabilitado:  true,
        vendedorHabilitado:       true,
      };
  }
}

// ─── Capacidades por tenant (techo explícito) ─────────────────────────────────
// Si la empresa tiene `modulosContratados` (array de claves), ese es el techo
// exacto — independiente del plan. Si es null/undefined, cae al techo legado
// por plan (capacidadesPlan) — cero cambio de comportamiento para tenants que
// no se hayan reconfigurado explícitamente desde el panel super-admin.
function capacidadesModulos(empresa = {}) {
  const contratados = empresa?.modulosContratados;
  if (Array.isArray(contratados)) {
    const set = new Set(contratados);
    return Object.fromEntries(MODULOS_TODOS.map((k) => [k, set.has(k)]));
  }
  return capacidadesPlan(empresa?.plan ?? process.env.AELA_EDITION ?? 'lite');
}

// ─── Limites por plan ─────────────────────────────────────────────────────────
function limitesPlan(plan) {
  switch (normalizarPlan(plan)) {
    case 'lite':   return { factAnualesMax: 100,  maxUsuarios: 3    };
    case 'medium': return { factAnualesMax: null, maxUsuarios: 3    };
    case 'pro':    return { factAnualesMax: null,  maxUsuarios: null };
    default:       return { factAnualesMax: 0, maxUsuarios: 0 };
  }
}

// ─── Configuración base al crear empresa ─────────────────────────────────────
function construirConfiguracionSistemaBase(empresa = {}) {
  const tipoSistema    = normalizarTipoSistema(empresa.plan || process.env.AELA_EDITION || 'pro');
  const modoOperacion  = normalizarModoOperacion(process.env.MODO_EMPRESA || 'monoempresa');
  const caps           = capacidadesModulos(empresa);

  return {
    empresaId: empresa.id,
    tipoSistema,
    modoOperacion,
    cajaNombre:              'Caja General',
    cierreCajaObligatorio:   false,
    documentoPosDefault:     tipoSistema === 'lite' ? 'nota_venta' : 'factura',
    impresionAutoReciboPos:  false,
    impresoraKiosko:         '',
    permitirStockNegativo:   false,
    prefijosRegaloCompras:   JSON.stringify(PREFIJOS_REGALO_DEFAULT),
    sbuEcuador:              SBU_ULTIMO,
    regimenDecimoCuarto:     'sierra',
    importacionesHabilitado: false,
    ...caps,
  };
}

// ─── Asegurar que existe la configuración para una empresa ────────────────────
async function asegurarConfiguracionSistemaEmpresa(empresaOrId, tx = prisma) {
  const empresa = typeof empresaOrId === 'object'
    ? empresaOrId
    : await tx.empresas.findUnique({ where: { id: parseInt(empresaOrId, 10) } });

  if (!empresa?.id) return null;

  const existente = await tx.configuracion_sistema.findUnique({
    where: { empresaId: empresa.id },
  });

  if (existente) return existente;

  const modoOperacion = await obtenerModoOperacionGlobal(tx);
  if (soloLecturaActual()) return { ...construirConfiguracionSistemaBase(empresa), modoOperacion };
  return tx.configuracion_sistema.create({
    data: {
      ...construirConfiguracionSistemaBase(empresa),
      modoOperacion,
    },
  });
}

// ─── Leer configuración operativa (fusiona BD + plan) ────────────────────────
async function obtenerConfiguracionSistemaOperativa(empresaOrId, tx = prisma) {
  const empresa = typeof empresaOrId === 'object'
    ? empresaOrId
    : await tx.empresas.findUnique({ where: { id: parseInt(empresaOrId, 10) } });

  if (!empresa?.id) return null;

  const config      = await asegurarConfiguracionSistemaEmpresa(empresa, tx);
  const tipoSistema = normalizarTipoSistema(config?.tipoSistema || empresa.plan || process.env.AELA_EDITION);
  const caps        = capacidadesModulos(empresa);
  // Lite sin módulos contratados: la interfaz muestra solo lo básico.
  const planBasico  = require('./cupoAnual').esLiteConTopes(empresa);

  // Régimen tributario (configuracion_sri, no configuracion_sistema) — se
  // expone aquí porque el frontend necesita saber en un solo lugar si el
  // contribuyente es Negocio Popular para ocultar "Factura" y forzar el
  // precio de producto con IVA incluido (ver routes/facturas.js PUT
  // /configuracion, que además bloquea la creación de facturas en el
  // backend — el frontend oculta la opción, el backend es quien de verdad
  // lo impide).
  const configSri = await tx.configuracion_sri.findFirst({ where: { empresaId: empresa.id } });
  // Negocio Popular no emite facturas, pero las que emitió antes se siguen consultando.
  const tieneFacturas = configSri?.negocioPopular
    ? Boolean(await tx.facturas.findFirst({ where: { empresaId: empresa.id }, select: { id: true } }))
    : false;
  const turismo = normalizarOpcionesIvaTuristico(config?.ivaTuristicoOpciones);
  const productosTuristicos = turismo.establecimientos.length ? await tx.productos_servicios.findMany({
    where: { empresaId: empresa.id, activo: true, actividadTuristica: { not: null } },
    select: { codigoPrincipal: true, actividadTuristica: true },
  }) : [];

  // Fusión: lo que dice la BD, pero limitado por el techo (módulos contratados o plan)
  return {
    planBasico,
    ...construirConfiguracionSistemaBase(empresa),
    ...config,
    empresaId:   empresa.id,
    tipoSistema,
    negocioPopular:     Boolean(configSri?.negocioPopular),
    rucEmisor:          configSri?.ruc || null,
    estadoRuc:          require('./estadoRuc').estadoRucDe(configSri),
    tieneFacturas,
    establecimientoSri: configSri?.establecimiento || null,
    productosTuristicos,
    contribuyenteRimpe: Boolean(configSri?.contribuyenteRimpe),
    modoOperacion: normalizarModoOperacion(config?.modoOperacion || await obtenerModoOperacionGlobal(tx)),
    impresionAutoReciboPos:  Boolean(config?.impresionAutoReciboPos ?? false),
    impresoraKiosko:         String(config?.impresoraKiosko || '').trim(),
    prefijosRegaloCompras:   normalizarPrefijosRegalo(config?.prefijosRegaloCompras),
    // Forzar a false los módulos que el techo no permite
    facturacionHabilitada:    caps.facturacionHabilitada    && Boolean(config?.facturacionHabilitada    ?? true),
    cajaDiariaHabilitada:     caps.cajaDiariaHabilitada     && Boolean(config?.cajaDiariaHabilitada     ?? true),
    posHabilitado:            caps.posHabilitado            && Boolean(config?.posHabilitado            ?? false),
    inventarioHabilitado:     caps.inventarioHabilitado     && Boolean(config?.inventarioHabilitado     ?? false),
    comprasHabilitadas:       caps.comprasHabilitadas       && Boolean(config?.comprasHabilitadas       ?? true),
    buzonSriHabilitado:       caps.buzonSriHabilitado       && Boolean(config?.buzonSriHabilitado       ?? true),
    contabilidadHabilitada:   caps.contabilidadHabilitada   && Boolean(config?.contabilidadHabilitada   ?? true),
    retencionesHabilitadas:   caps.retencionesHabilitadas   && Boolean(config?.retencionesHabilitadas   ?? true),
    liquidacionesHabilitadas: caps.liquidacionesHabilitadas && Boolean(config?.liquidacionesHabilitadas ?? true),
    atsHabilitado:            caps.atsHabilitado            && Boolean(config?.atsHabilitado            ?? true),
    tributarioHabilitado:     caps.tributarioHabilitado     && Boolean(config?.tributarioHabilitado     ?? true),
    bancosHabilitado:         caps.bancosHabilitado         && Boolean(config?.bancosHabilitado         ?? true),
    talentoHumanoHabilitado:  caps.talentoHumanoHabilitado  && Boolean(config?.talentoHumanoHabilitado  ?? false),
    vendedorHabilitado:       caps.vendedorHabilitado       && Boolean(config?.vendedorHabilitado       ?? true),
    // No gateado por plan (a diferencia de los de arriba) — cualquier plan
    // puede habilitarlo, es una preferencia operativa, no una capacidad
    // vendible por tier. Default false: aunque existan puntos_emision/cajas
    // históricos, el selector queda oculto hasta que el admin lo active aquí.
    sucursalesHabilitado:     Boolean(config?.sucursalesHabilitado ?? false),
    sbuEcuador:               parseFloat(config?.sbuEcuador) || SBU_ULTIMO,
    regimenDecimoCuarto:      ['sierra', 'costa'].includes(config?.regimenDecimoCuarto) ? config.regimenDecimoCuarto : 'sierra',
    // No gateado por plan — preferencia operativa igual que sucursalesHabilitado.
    importacionesHabilitado:  Boolean(config?.importacionesHabilitado ?? false),
    // La tarjeta del plan Lite no ofrece Mesas y Comandas.
    ...(planBasico && { restauranteHabilitado: false }),
    // Equipos y Servicio Técnico — no gateado por plan, igual que Mesas y
    // Comandas: se activa solo para el cliente cuyo negocio lo necesita.
    equiposHabilitado:        !planBasico && Boolean(config?.equiposHabilitado ?? false),
    equiposOpciones:          normalizarOpcionesEquipos(config?.equiposOpciones),
    ivaTuristicoOpciones:     normalizarOpcionesIvaTuristico(config?.ivaTuristicoOpciones),
    periodosIvaTuristico:     calendario.periodos,
    actividadesTuristicas:   ACTIVIDADES_TURISTICAS,
  };
}

// ─── Modo de operación global ─────────────────────────────────────────────────
async function obtenerModoOperacionGlobal(tx = prisma) {
  const primeraConfig = await tx.configuracion_sistema.findFirst({
    orderBy: { empresaId: 'asc' },
    select: { modoOperacion: true },
  });
  return normalizarModoOperacion(primeraConfig?.modoOperacion || process.env.MODO_EMPRESA || 'monoempresa');
}

// ─── Construir payload para actualización ────────────────────────────────────
function construirPayloadConfiguracionSistema(actual = {}, reqBody = {}) {
  const tipoSistema = normalizarTipoSistema(reqBody.tipoSistema, actual.tipoSistema);
  // Techo: modulosContratados de `actual` si existe (empresa fusionada, ver
  // routes/configuracionSistema.js), si no el legado por `tipoSistema` ya resuelto
  // arriba — nunca actual.plan directo, que puede faltar según qué se fusionó.
  const caps        = capacidadesModulos({ modulosContratados: actual.modulosContratados, plan: tipoSistema });

  // Helper: un flag solo puede ser true si el plan lo permite
  const flag = (key, defaultVal = false) => {
    const solicitado = reqBody[key] !== undefined ? Boolean(reqBody[key]) : Boolean(actual[key] ?? defaultVal);
    return caps[key] ? solicitado : false;
  };

  return {
    tipoSistema,
    modoOperacion:            normalizarModoOperacion(reqBody.modoOperacion, actual.modoOperacion),
    cajaNombre:               reqBody.cajaNombre?.trim() || actual.cajaNombre || 'Caja General',
    facturacionHabilitada:    flag('facturacionHabilitada', true),
    cajaDiariaHabilitada:     flag('cajaDiariaHabilitada', true),
    cierreCajaObligatorio:    Boolean(reqBody.cierreCajaObligatorio !== undefined ? reqBody.cierreCajaObligatorio : actual.cierreCajaObligatorio),
    posHabilitado:            flag('posHabilitado', false),
    documentoPosDefault:      ['factura', 'nota_venta'].includes(reqBody.documentoPosDefault)
                                ? reqBody.documentoPosDefault
                                : (actual.documentoPosDefault || (tipoSistema === 'lite' ? 'nota_venta' : 'factura')),
    impresionAutoReciboPos:   Boolean(reqBody.impresionAutoReciboPos !== undefined ? reqBody.impresionAutoReciboPos : actual.impresionAutoReciboPos),
    impresoraKiosko:          reqBody.impresoraKiosko?.trim() || actual.impresoraKiosko || '',
    inventarioHabilitado:     flag('inventarioHabilitado', false),
    permitirStockNegativo:    Boolean(reqBody.permitirStockNegativo !== undefined ? reqBody.permitirStockNegativo : actual.permitirStockNegativo),
    prefijosRegaloCompras:    JSON.stringify(normalizarPrefijosRegalo(
                                reqBody.prefijosRegaloCompras !== undefined ? reqBody.prefijosRegaloCompras : actual.prefijosRegaloCompras
                              )),
    comprasHabilitadas:       flag('comprasHabilitadas', true),
    buzonSriHabilitado:       flag('buzonSriHabilitado', true),
    contabilidadHabilitada:   flag('contabilidadHabilitada', true),
    retencionesHabilitadas:   flag('retencionesHabilitadas', true),
    liquidacionesHabilitadas: flag('liquidacionesHabilitadas', true),
    atsHabilitado:            flag('atsHabilitado', true),
    tributarioHabilitado:     flag('tributarioHabilitado', true),
    bancosHabilitado:         flag('bancosHabilitado', true),
    talentoHumanoHabilitado:  flag('talentoHumanoHabilitado', false),
    vendedorHabilitado:       flag('vendedorHabilitado', true),
    // Comisión del vendedor — política numérica, no un flag on/off; se valida
    // el rango pero no se gatea por plan (el módulo completo ya lo está).
    comisionVendedorFacturar: Number.isFinite(parseFloat(reqBody.comisionVendedorFacturar)) && parseFloat(reqBody.comisionVendedorFacturar) >= 0
                                ? Math.min(100, parseFloat(reqBody.comisionVendedorFacturar))
                                : parseFloat(actual.comisionVendedorFacturar) || 2.00,
    comisionVendedorCobrar:   Number.isFinite(parseFloat(reqBody.comisionVendedorCobrar)) && parseFloat(reqBody.comisionVendedorCobrar) >= 0
                                ? Math.min(100, parseFloat(reqBody.comisionVendedorCobrar))
                                : parseFloat(actual.comisionVendedorCobrar) || 1.00,
    // Sin flag() — no gateado por plan/modulosContratados (ver comentario en
    // obtenerConfiguracionSistemaOperativa).
    sucursalesHabilitado:     Boolean(reqBody.sucursalesHabilitado !== undefined ? reqBody.sucursalesHabilitado : actual.sucursalesHabilitado),
    sbuEcuador:               parseFloat(reqBody.sbuEcuador) > 0
                                ? parseFloat(reqBody.sbuEcuador)
                                : parseFloat(actual.sbuEcuador) || SBU_ULTIMO,
    regimenDecimoCuarto:      ['sierra', 'costa'].includes(reqBody.regimenDecimoCuarto)
                                ? reqBody.regimenDecimoCuarto
                                : (actual.regimenDecimoCuarto || 'sierra'),
    importacionesHabilitado:  Boolean(reqBody.importacionesHabilitado !== undefined ? reqBody.importacionesHabilitado : actual.importacionesHabilitado),
    // Mesas y Comandas (restaurantes) — sin flag(), igual que sucursales/importaciones:
    // no gateado por plan, cualquier tenant puede activarlo si su negocio lo necesita.
    restauranteHabilitado:    Boolean(reqBody.restauranteHabilitado !== undefined ? reqBody.restauranteHabilitado : actual.restauranteHabilitado),
    // Equipos y Servicio Técnico — sin flag(), igual que restauranteHabilitado.
    equiposHabilitado:        Boolean(reqBody.equiposHabilitado !== undefined ? reqBody.equiposHabilitado : actual.equiposHabilitado),
    equiposOpciones:          normalizarOpcionesEquipos(reqBody.equiposOpciones !== undefined ? reqBody.equiposOpciones : actual.equiposOpciones),
    ivaTuristicoOpciones:     normalizarOpcionesIvaTuristico(reqBody.ivaTuristicoOpciones !== undefined ? reqBody.ivaTuristicoOpciones : actual.ivaTuristicoOpciones),
    // Costos fijos mensuales (arriendo, sueldos administrativos, servicios) —
    // usado solo por el reporte de punto de equilibrio del módulo restaurante.
    costosFijosMensuales:     reqBody.costosFijosMensuales !== undefined
                                ? Math.max(0, parseFloat(reqBody.costosFijosMensuales) || 0)
                                : parseFloat(actual.costosFijosMensuales) || 0,
  };
}

module.exports = {
  TIPOS_SISTEMA,
  MODOS_OPERACION,
  MODULOS_TODOS,
  PREFIJOS_REGALO_DEFAULT,
  normalizarPrefijosRegalo,
  normalizarTipoSistema,
  normalizarModoOperacion,
  capacidadesPlan,
  capacidadesModulos,
  limitesPlan,
  construirConfiguracionSistemaBase,
  construirPayloadConfiguracionSistema,
  asegurarConfiguracionSistemaEmpresa,
  obtenerConfiguracionSistemaOperativa,
  obtenerModoOperacionGlobal,
};
