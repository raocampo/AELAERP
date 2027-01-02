// ====================================
// RUTAS: GESTIÓN DE EMPRESAS
// backend/routes/empresas.js
// Solo accesible en MODO_EMPRESA=multi o para el admin en mono
// ====================================

const express = require('express');
const router  = express.Router();
const prisma  = require('../config/prisma');
const { proteger, soloAdmin, adminOContador, puedeAdministrarEmpresa, MENSAJE_SIN_ADMINISTRACION, puedeGestionarPrincipal, MENSAJE_SOLO_PRINCIPAL } = require('../middleware/auth');
const { cupoDe, consultarUsoPlan } = require('../utils/cupoAnual');
const { desglosarEfectivoBanco } = require('../utils/pagosVenta');

// Garantiza que req.prisma apunte a la BD del tenant activo (SaaS) o a la global (monoinstancia).
router.use((req, _res, next) => { req.prisma = req.prisma || prisma; next(); });
const {
  asegurarConfiguracionSriEmpresa,
  obtenerEmpresaSri,
} = require('../utils/sriContribuyente');
const {
  asegurarConfiguracionSistemaEmpresa,
  construirPayloadConfiguracionSistema,
  MODULOS_TODOS,
} = require('../utils/configuracionSistema');
const { sembrarPlanCuentasBase } = require('../utils/planCuentasBase');
const { normalizarPlan, planEditablePorEmpresa } = require('../utils/planes');
const { limitesPlan } = require('../utils/configuracionSistema');

// Desde las pantallas de la empresa no se elige el plan (ni dentro de los módulos).
const sinPlan = (modulos) => (planEditablePorEmpresa() ? modulos : { ...modulos, tipoSistema: undefined });
const { normalizarRol, tienePermiso } = require('../utils/roles');
const { rangoDiaSoloFecha, rangoMesSoloFecha, rangoAnioSoloFecha, diaCalendarioEC } = require('../utils/fechas');

// Estados de factura que representan una venta real ya consumada — autorizada
// por el SRI, o histórica importada sin envío al SRI (numeroAutorizacion nulo,
// ver POST /facturas/importar-historicas). Excluye rechazadas, pendientes de
// firma/envío o con error: esas nunca llegaron a ser una venta.
const ESTADOS_FACTURA_VALIDOS = ['AUTORIZADO', 'HISTORICO'];

// Las rutas /:id actúan sobre la empresa de la dirección, no sobre la activa.
const administraLaEmpresa = async (req, res, next) => {
  try {
    if (await puedeAdministrarEmpresa(req.prisma, req.usuario.id, parseInt(req.params.id, 10))) return next();
    return res.status(403).json({ success: false, mensaje: MENSAJE_SIN_ADMINISTRACION });
  } catch (err) {
    console.error('Error verificando permisos de empresa:', err);
    return res.status(500).json({ success: false, mensaje: 'Error al verificar permisos' });
  }
};

// Extrae un objeto plano { facturacionHabilitada: true, ... } (solo las claves
// de MODULOS_TODOS) desde el registro configuracion_sistema de la empresa —
// usado por el frontend para pre-poblar los checkboxes de módulos al editar.
// Si la empresa no tiene configuracion_sistema todavía (no debería pasar,
// asegurarConfiguracionSistemaEmpresa la crea al crear la empresa), se omite
// y el frontend cae a sus propios valores por defecto.
function conModulosHabilitados(e) {
  const { configuracionSistema, ...resto } = e;
  if (!configuracionSistema) return resto;
  const modulosHabilitados = Object.fromEntries(
    MODULOS_TODOS.map((k) => [k, Boolean(configuracionSistema[k])])
  );
  return { ...resto, modulosHabilitados };
}

// GET /api/empresas — empresas a las que el usuario tiene acceso
router.get('/', proteger, soloAdmin, async (req, res) => {
  try {
    const usuarioBase = await req.prisma.usuarios.findUnique({
      where: { id: req.usuario.id },
      select: { empresaId: true, rol: true },
    });

    const esAdminMacro = normalizarRol(usuarioBase?.rol) === 'admin';

    if (esAdminMacro) {
      // Admin macro (admin de su empresa base): ve TODAS las empresas activas
      const empresas = await req.prisma.empresas.findMany({
        where: { activo: true },
        orderBy: { razonSocial: 'asc' },
        include: { _count: { select: { usuarios: true, facturas: true } }, configuracionSistema: true },
      });
      return res.json({ success: true, data: empresas.map(e => ({ ...conModulosHabilitados(e), rolUsuario: 'admin' })) });
    }

    // No admin macro: solo empresas con acceso explícito
    const accesos = await req.prisma.usuario_empresas.findMany({
      where: { usuarioId: req.usuario.id },
      select: { empresaId: true, rol: true },
    });

    const rolPorEmpresa = new Map();
    if (usuarioBase?.empresaId) {
      rolPorEmpresa.set(usuarioBase.empresaId, normalizarRol(usuarioBase.rol));
    }
    for (const a of accesos) {
      rolPorEmpresa.set(a.empresaId, normalizarRol(a.rol));
    }

    if (rolPorEmpresa.size === 0) {
      return res.json({ success: true, data: [] });
    }

    const empresas = await req.prisma.empresas.findMany({
      where: { id: { in: [...rolPorEmpresa.keys()] }, activo: true },
      orderBy: { razonSocial: 'asc' },
      include: { _count: { select: { usuarios: true, facturas: true } }, configuracionSistema: true },
    });

    res.json({
      success: true,
      data: empresas.map(e => ({ ...conModulosHabilitados(e), rolUsuario: rolPorEmpresa.get(e.id) || 'operador' })),
    });
  } catch (err) {
    res.status(500).json({ success: false, mensaje: 'Error al listar empresas' });
  }
});

// GET /api/empresas/mis-empresas — todas las empresas a las que el usuario tiene acceso
// Incluye su empresa default + las registradas en usuario_empresas
// Admin Macro (rol base = 'admin'): devuelve TODAS las empresas activas
router.get('/mis-empresas', proteger, async (req, res) => {
  try {
    const CAMPOS_EMPRESA = { id: true, ruc: true, razonSocial: true, nombreComercial: true, plan: true, activo: true, esMatriz: true, parentEmpresaId: true };

    const usuarioBase = await req.prisma.usuarios.findUnique({
      where: { id: req.usuario.id },
      select: { empresaId: true, rol: true },
    });

    const esAdminMacro = normalizarRol(usuarioBase?.rol) === 'admin';

    if (esAdminMacro) {
      const empresas = await req.prisma.empresas.findMany({
        where: { activo: true },
        orderBy: { razonSocial: 'asc' },
        select: CAMPOS_EMPRESA,
      });
      return res.json({
        success: true,
        data: empresas.map(e => ({ ...e, esDefault: e.id === usuarioBase.empresaId, rol: 'admin' })),
        empresaActivaId: req.empresa.id,
      });
    }

    const [defaultEmpresa, accesos] = await Promise.all([
      req.prisma.empresas.findUnique({ where: { id: req.usuario.empresaId }, select: CAMPOS_EMPRESA }),
      req.prisma.usuario_empresas.findMany({
        where: { usuarioId: req.usuario.id },
        include: { empresa: { select: CAMPOS_EMPRESA } },
      }),
    ]);

    const empresasMap = new Map();
    if (defaultEmpresa) {
      empresasMap.set(defaultEmpresa.id, { ...defaultEmpresa, esDefault: true, rol: req.usuario.rol });
    }
    for (const acceso of accesos) {
      if (!empresasMap.has(acceso.empresaId)) {
        empresasMap.set(acceso.empresaId, { ...acceso.empresa, esDefault: false, rol: acceso.rol });
      }
    }

    res.json({
      success: true,
      data: Array.from(empresasMap.values()),
      empresaActivaId: req.empresa.id,
    });
  } catch (err) {
    console.error('Error mis-empresas:', err);
    res.status(500).json({ success: false, mensaje: 'Error al obtener empresas del usuario' });
  }
});

// GET /api/empresas/mi-empresa — empresa del usuario autenticado
router.get('/mi-empresa', proteger, async (req, res) => {
  try {
    const empresa = await req.prisma.empresas.findUnique({
      where: { id: req.empresa.id },
    });
    if (!empresa) return res.status(404).json({ success: false, mensaje: 'Empresa no encontrada' });
    res.json({ success: true, data: empresa });
  } catch (err) {
    res.status(500).json({ success: false, mensaje: 'Error al obtener empresa' });
  }
});

// GET /api/empresas/consultar-sri/:ruc — validar datos de empresa en SRI
// admin: creación/edición de empresas. contador: botón "Consultar SRI" en
// Configuración SRI (misma info que ya puede editar manualmente ahí).
router.get('/consultar-sri/:ruc', proteger, adminOContador, async (req, res) => {
  try {
    const ruc = String(req.params.ruc || '').replace(/\D/g, '');
    if (!/^\d{13}$/.test(ruc)) {
      return res.status(400).json({ success: false, mensaje: 'El RUC debe tener 13 dígitos' });
    }

    const empresaSri = await obtenerEmpresaSri(ruc);
    if (!empresaSri) {
      return res.json({
        success: true,
        encontrado: false,
        mensaje: 'No se encontró información en el SRI para ese RUC',
      });
    }

    res.json({
      success: true,
      encontrado: true,
      fuente: empresaSri.fuenteLocal ? 'local' : 'sri',
      data: empresaSri,
    });
  } catch (err) {
    res.status(500).json({ success: false, mensaje: 'Error al consultar el SRI' });
  }
});

// GET /api/empresas/estadisticas — indicadores del dashboard
// Cuántos comprobantes y productos le quedan a un plan Lite
router.get('/uso-plan', proteger, async (req, res) => {
  try {
    res.json({ success: true, data: await consultarUsoPlan(req.prisma, req.empresa) });
  } catch (error) {
    console.error('GET /empresas/uso-plan:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo consultar el uso del plan' });
  }
});

router.get('/estadisticas', proteger, async (req, res) => {
  try {
    // "Hoy"/"este mes" en hora Ecuador, no en la del proceso (Railway corre
    // en UTC) — con new Date() puro, después de ~19:00 hora EC el servidor
    // ya está en el día/mes siguiente en UTC, y estas consultas quedaban
    // vacías pese a haber ventas/caja real ese mismo día. fechaEmision/
    // fechaOperacion son campos "solo-fecha" (medianoche UTC exacta, ver
    // utils/fechas.js) — se usa el helper para ese caso, no inicioDiaEC/
    // inicioMesEC (esos son para columnas de timestamp real).
    const { gte: inicioAño, lt: finAño } = rangoAnioSoloFecha();
    const { gte: inicioMes, lt: finMes } = rangoMesSoloFecha();
    const { gte: hoyInicio, lt: hoyFin } = rangoDiaSoloFecha();
    const [añoEC, mesEC] = diaCalendarioEC().split('-').map(Number);
    const eId        = req.empresa.id;

    // Alcance de las ventas en el panel (2026-12-24): quien ve estadísticas
    // (admin, supervisor, contador o permiso extra) ve las de toda la
    // empresa; los demás (cajero, facturador, operador…) solo las que ellos
    // emitieron. Compras e ingresos del año solo con el permiso respectivo.
    const verVentasEmpresa = tienePermiso(req.usuario.rol, 'estadisticas.ver', req.usuario.permisosExtra);
    const verCompras = tienePermiso(req.usuario.rol, 'compras.gestionar', req.usuario.permisosExtra);
    const filtroEmisor = verVentasEmpresa ? {} : { emisorId: req.usuario.id };

    const [
      facturasAño, notasVentaAño,
      facturasRes, notasVentaRes,
      comprasRes,
      clientes, productos, proveedores,
      stockBajoItems,
      cajaHoy,
      facturasAñoSum, notasVentaAñoSum,
      configSriRimpe,
      facturasHoy, notasVentaHoy, comprasHoyRes,
    ] = await Promise.all([
      // Conteo anual — solo facturas que representan una venta real (autorizada
      // por el SRI, o histórica sin envío al SRI). Excluye rechazadas, en
      // proceso de firma/envío, con error, etc.
      req.prisma.facturas.count({
        where: { empresaId: eId, anulada: false, estadoSri: { in: ESTADOS_FACTURA_VALIDOS }, fechaEmision: { gte: inicioAño, lt: finAño } },
      }),
      req.prisma.notas_venta.count({
        where: { empresaId: eId, anulada: false, fechaEmision: { gte: inicioAño, lt: finAño } },
      }),

      // Ventas del mes (suma importeTotal / total)
      req.prisma.facturas.aggregate({
        where: { empresaId: eId, anulada: false, estadoSri: { in: ESTADOS_FACTURA_VALIDOS }, fechaEmision: { gte: inicioMes, lt: finMes }, ...filtroEmisor },
        _sum: { importeTotal: true },
        _count: { id: true },
      }),
      req.prisma.notas_venta.aggregate({
        where: { empresaId: eId, anulada: false, fechaEmision: { gte: inicioMes, lt: finMes }, ...filtroEmisor },
        _sum: { total: true },
        _count: { id: true },
      }),

      // Compras del mes
      req.prisma.facturas_compra.aggregate({
        where: { empresaId: eId, anulada: false, fechaEmision: { gte: inicioMes, lt: finMes } },
        _sum: { importeTotal: true },
        _count: { id: true },
      }),

      // Maestros
      req.prisma.clientes.count({ where: { empresaId: eId, activo: true } }),
      req.prisma.productos_servicios.count({ where: { empresaId: eId, activo: true } }),
      req.prisma.proveedores.count({ where: { empresaId: eId, activo: true } }).catch(() => 0),

      // Stock bajo (placeholder — se sobreescribe con raw query abajo)
      Promise.resolve(0),

      // Cajas abiertas hoy (varias con el módulo de sucursales: una por caja física)
      req.prisma.cajas_diarias.findMany({
        where: { empresaId: eId, fechaOperacion: { gte: hoyInicio, lt: hoyFin }, estado: 'ABIERTA' },
        include: {
          movimientos: { select: { tipo: true, monto: true } },
        },
      }),

      // Ingresos acumulados del año (para validar tope de régimen RIMPE)
      req.prisma.facturas.aggregate({
        where: { empresaId: eId, anulada: false, estadoSri: { in: ESTADOS_FACTURA_VALIDOS }, fechaEmision: { gte: inicioAño, lt: finAño } },
        _sum: { importeTotal: true },
      }),
      req.prisma.notas_venta.aggregate({
        where: { empresaId: eId, anulada: false, fechaEmision: { gte: inicioAño, lt: finAño } },
        _sum: { total: true },
      }),
      req.prisma.configuracion_sri.findFirst({
        where: { empresaId: eId, activo: true },
        select: { contribuyenteRimpe: true, negocioPopular: true, regimenSriCambio: true, ruc: true, estadoRucSri: true, estadoRucDe: true },
      }),

      // Ventas de hoy (desglose efectivo/bancos) — se trae `pagos` completo
      // en vez de un simple `aggregate` porque el desglose por forma de pago
      // vive DENTRO del JSON de cada fila, no es una columna agregable.
      req.prisma.facturas.findMany({
        where: { empresaId: eId, anulada: false, estadoSri: { in: ESTADOS_FACTURA_VALIDOS }, fechaEmision: { gte: hoyInicio, lt: hoyFin }, ...filtroEmisor },
        select: { importeTotal: true, pagos: true },
      }),
      req.prisma.notas_venta.findMany({
        where: { empresaId: eId, anulada: false, fechaEmision: { gte: hoyInicio, lt: hoyFin }, ...filtroEmisor },
        select: { total: true, formaPago: true, pagos: true },
      }),
      req.prisma.facturas_compra.aggregate({
        where: { empresaId: eId, anulada: false, fechaEmision: { gte: hoyInicio, lt: hoyFin } },
        _sum: { importeTotal: true },
        _count: { id: true },
      }),
    ]);

    // Calcular saldo de caja hoy
    let saldoCajaHoy = null;
    for (const caja of cajaHoy || []) {
      const totalIngresos = caja.movimientos
        .filter((m) => m.tipo === 'INGRESO')
        .reduce((s, m) => s + Number(m.monto), 0);
      const totalEgresos = caja.movimientos
        .filter((m) => m.tipo === 'EGRESO')
        .reduce((s, m) => s + Number(m.monto), 0);
      saldoCajaHoy = (saldoCajaHoy || 0) + Number(caja.montoApertura) + totalIngresos - totalEgresos;
    }

    // Stock bajo: usar raw query si prisma no soporta comparación de columnas
    let stockBajoCount = 0;
    try {
      const raw = await req.prisma.$queryRaw`
        SELECT COUNT(*)::int AS total
        FROM productos_servicios
        WHERE "empresaId" = ${eId}
          AND activo = true
          AND inventariable = true
          AND "stockActual" <= COALESCE("stockMinimo", 0)
      `;
      stockBajoCount = raw[0]?.total ?? 0;
    } catch {
      stockBajoCount = 0;
    }

    const ventasMes  = Number(facturasRes._sum.importeTotal ?? 0) + Number(notasVentaRes._sum.total ?? 0);
    const comprasMes = Number(comprasRes._sum.importeTotal ?? 0);

    // Ventas de hoy + desglose efectivo/bancos — a partir de las filas
    // reales (no de Caja Diaria, que puede estar deshabilitada por empresa).
    const desgloseHoy = { efectivo: 0, banco: 0 };
    for (const f of facturasHoy) {
      const d = desglosarEfectivoBanco({ pagos: f.pagos, importeTotal: f.importeTotal });
      desgloseHoy.efectivo += d.efectivo;
      desgloseHoy.banco += d.banco;
    }
    for (const n of notasVentaHoy) {
      const d = desglosarEfectivoBanco({ pagos: n.pagos, total: n.total, formaPago: n.formaPago });
      desgloseHoy.efectivo += d.efectivo;
      desgloseHoy.banco += d.banco;
    }
    const ventasHoy = Number((desgloseHoy.efectivo + desgloseHoy.banco).toFixed(2));
    const ventasHoyEfectivo = Number(desgloseHoy.efectivo.toFixed(2));
    const ventasHoyBancos = Number(desgloseHoy.banco.toFixed(2));
    const comprasHoy = Number(comprasHoyRes._sum.importeTotal ?? 0);
    const limite     = cupoDe(req.empresa);

    // ── Alerta de tope de ingresos por régimen RIMPE ────────────────────────
    // Topes vigentes (Ley de Régimen Tributario Interno, Régimen RIMPE):
    // Negocio Popular hasta $20,000/año; RIMPE (incl. Emprendedor) hasta
    // $300,000/año. Superar el tope obliga a recategorizarse (el SRI lo hace
    // de oficio, pero el contribuyente debe ajustar facturación/declaración
    // desde que lo supera, no cuando el SRI se lo notifique). Aviso temprano
    // desde el 80% del tope para dar margen de reacción.
    const ingresosAnio = Number(facturasAñoSum._sum.importeTotal ?? 0) + Number(notasVentaAñoSum._sum.total ?? 0);
    let alertaRimpe = null;
    if (configSriRimpe?.negocioPopular) {
      const LIMITE = 20000;
      if (ingresosAnio > LIMITE) {
        alertaRimpe = { nivel: 'error', mensaje: `Sus ingresos de ${añoEC} ($${ingresosAnio.toFixed(2)}) superaron el tope de RIMPE Negocio Popular ($${LIMITE.toLocaleString()}) — debería recategorizarse a RIMPE Emprendedor. Consulte a su contador.` };
      } else if (ingresosAnio > LIMITE * 0.8) {
        alertaRimpe = { nivel: 'warn', mensaje: `Sus ingresos de ${añoEC} ($${ingresosAnio.toFixed(2)}) están cerca del tope de RIMPE Negocio Popular ($${LIMITE.toLocaleString()}).` };
      }
    } else if (configSriRimpe?.contribuyenteRimpe) {
      const LIMITE = 300000;
      if (ingresosAnio > LIMITE) {
        alertaRimpe = { nivel: 'error', mensaje: `Sus ingresos de ${añoEC} ($${ingresosAnio.toFixed(2)}) superaron el tope de RIMPE ($${LIMITE.toLocaleString()}) — debería recategorizarse a Régimen General. Consulte a su contador.` };
      } else if (ingresosAnio > LIMITE * 0.8) {
        alertaRimpe = { nivel: 'warn', mensaje: `Sus ingresos de ${añoEC} ($${ingresosAnio.toFixed(2)}) están cerca del tope de RIMPE ($${LIMITE.toLocaleString()}).` };
      }
    }

    // Cambio de régimen detectado en el SRI y aplicado automáticamente
    // (utils/regimenSri.js) — se avisa durante 30 días.
    let alertaRegimenSri = null;
    const cambioSri = configSriRimpe?.regimenSriCambio;
    if (cambioSri?.fecha && Date.now() - new Date(cambioSri.fecha).getTime() < 30 * 86400000) {
      const f = new Date(cambioSri.fecha).toLocaleDateString('es-EC', { timeZone: 'America/Guayaquil' });
      const contab = (cambioSri.cambios || []).includes('obligadoContabilidad')
        ? ` Obligado a llevar contabilidad: ${cambioSri.despues?.obligadoContabilidad ? 'SÍ' : 'NO'}.` : '';
      alertaRegimenSri = {
        nivel: 'info',
        mensaje: `El ${f} AELA detectó en el SRI un cambio en su RUC y actualizó la configuración: ${cambioSri.antes?.regimen} → ${cambioSri.despues?.regimen}.${contab} ${require('../utils/estadoRuc').estadoRucDe(configSriRimpe) === 'SUSPENDIDO' ? '' : ' Sus comprobantes salen con el régimen actualizado.'}`,
      };
    }

    res.json({
      success: true,
      data: {
        alertaRegimenSri,
        año: añoEC,
        mes: mesEC,

        // Anual
        facturas: facturasAño,
        notasVenta: notasVentaAño,
        totalComprobantes: facturasAño + notasVentaAño,
        limiteAnual: limite,
        restantes: limite ? Math.max(0, limite - (facturasAño + notasVentaAño)) : null,

        // Mes actual
        // 'empresa' = todas las ventas; 'usuario' = solo las que emitió quien consulta.
        alcanceVentas: verVentasEmpresa ? 'empresa' : 'usuario',
        ventasMes,
        facturasMes: facturasRes._count.id,
        notasVentaMes: notasVentaRes._count.id,
        comprasMes: verCompras ? comprasMes : null,
        comprasMesCount: verCompras ? comprasRes._count.id : null,

        // Hoy
        ventasHoy,
        ventasHoyEfectivo,
        ventasHoyBancos,
        comprasHoy: verCompras ? comprasHoy : null,
        comprasHoyCount: verCompras ? comprasHoyRes._count.id : null,

        // Maestros
        clientes,
        productos,
        proveedores,

        // Inventario y caja
        stockBajo: stockBajoCount,
        saldoCajaHoy,
        cajaNombre: !cajaHoy?.length ? null : (cajaHoy.length === 1 ? cajaHoy[0].nombreCaja : `${cajaHoy.length} cajas abiertas`),

        plan: req.empresa.plan,

        // RIMPE — tope de ingresos anuales
        ingresosAnio: verVentasEmpresa ? ingresosAnio : null,
        alertaRimpe: verVentasEmpresa ? alertaRimpe : null,
      },
    });
  } catch (err) {
    console.error('Error estadísticas:', err);
    res.status(500).json({ success: false, mensaje: 'Error al obtener estadísticas' });
  }
});

// POST /api/empresas — crear empresa (solo admin; en modo multi o para subsidiarias en modo mono)
router.post('/', proteger, soloAdmin, async (req, res) => {
  try {
    const { ruc, razonSocial, nombreComercial, direccion, email, telefono, plan, crearConfiguracionSri,
            esMatriz, parentEmpresaId, tipoContribuyente,
            repLegalNombre, repLegalCedula, repLegalCargo, repLegalEmail,
            contadoraNombre, contadoraCedula, contadoraEmail, contadoraTelefono,
            modulosHabilitados } = req.body;
    if (!ruc || !razonSocial) {
      return res.status(400).json({ success: false, mensaje: 'RUC y razón social son requeridos' });
    }

    const rucLimpio = String(ruc).replace(/\D/g, '');
    if (!/^\d{13}$/.test(rucLimpio)) {
      return res.status(400).json({ success: false, mensaje: 'El RUC debe tener 13 dígitos' });
    }

    // Enforcement mono/multiempresa para plan PRO
    const tenant = req.tenant;
    if (tenant && tenant.plan === 'pro' && (tenant.tipoInstancia || 'monoempresa') === 'monoempresa') {
      const conteo = await req.prisma.empresas.count();
      if (conteo >= 1) {
        return res.status(403).json({
          success: false,
          mensaje: 'Su plan PRO está configurado como monoempresa. Solo puede tener una empresa. Contacte a soporte para habilitar multiempresa.',
          codigo: 'LIMITE_MONOEMPRESA',
        });
      }
    }

    // La empresa nueva hereda el plan contratado.
    const planFinal = planEditablePorEmpresa()
      ? (plan === 'lite' ? 'lite' : 'full')
      : normalizarPlan(req.tenant?.plan) || normalizarPlan(req.empresa?.plan) || 'lite';
    const empresaSri = await obtenerEmpresaSri(rucLimpio);

    const db = req.prisma;

    const empresa = await db.$transaction(async (tx) => {
      const creada = await tx.empresas.create({
        data: {
          ruc: rucLimpio,
          razonSocial: empresaSri?.razonSocial || razonSocial.trim(),
          nombreComercial: empresaSri?.nombreComercial || nombreComercial?.trim() || null,
          direccion: empresaSri?.direccion || direccion?.trim() || null,
          email: email?.trim().toLowerCase() || null,
          telefono: telefono?.trim() || empresaSri?.telefono || null,
          plan: planFinal,
          ...limitesPlan(planFinal),
          esMatriz: esMatriz === true || esMatriz === 'true',
          parentEmpresaId: parentEmpresaId ? parseInt(parentEmpresaId, 10) : null,
          tipoContribuyente: tipoContribuyente || 'JURIDICA',
          repLegalNombre:    repLegalNombre?.trim()  || null,
          repLegalCedula:    repLegalCedula?.trim()  || null,
          repLegalCargo:     repLegalCargo?.trim()   || null,
          repLegalEmail:     repLegalEmail?.trim().toLowerCase() || null,
          contadoraNombre:   contadoraNombre?.trim()   || null,
          contadoraCedula:   contadoraCedula?.trim()   || null,
          contadoraEmail:    contadoraEmail?.trim().toLowerCase() || null,
          contadoraTelefono: contadoraTelefono?.trim() || null,
        },
      });

      if (crearConfiguracionSri !== false) {
        await asegurarConfiguracionSriEmpresa(tx, creada, empresaSri);
      }
      // Quien crea la empresa queda como su administrador si no es el principal.
      const creador = await tx.usuarios.findUnique({ where: { id: req.usuario.id }, select: { rol: true } });
      if (normalizarRol(creador?.rol) !== 'admin') {
        await tx.usuario_empresas.create({ data: { usuarioId: req.usuario.id, empresaId: creada.id, rol: 'admin' } });
      }
      const configBase = await asegurarConfiguracionSistemaEmpresa(creada, tx);
      await sembrarPlanCuentasBase(tx, creada.id);

      // Módulos habilitados elegidos al crear la empresa — mismo mecanismo
      // que Configuración del Sistema (PUT /configuracion-sistema), pero
      // aplicado en el momento de la creación en vez de requerir un paso
      // aparte. Sin esto, toda empresa nueva arranca con el techo completo
      // del plan activado.
      if (modulosHabilitados && typeof modulosHabilitados === 'object') {
        const payload = construirPayloadConfiguracionSistema({ ...creada, ...configBase }, sinPlan(modulosHabilitados));
        await tx.configuracion_sistema.update({ where: { empresaId: creada.id }, data: payload });
      }

      return creada;
    });

    res.status(201).json({ success: true, data: empresa });
  } catch (err) {
    if (err.code === 'P2002') {
      return res.status(409).json({ success: false, mensaje: 'Ya existe una empresa con ese RUC' });
    }
    res.status(500).json({ success: false, mensaje: 'Error al crear empresa' });
  }
});

// PUT /api/empresas/:id — actualizar empresa
router.put('/:id', proteger, soloAdmin, administraLaEmpresa, async (req, res) => {
  try {
    const { razonSocial, nombreComercial, direccion, email, telefono, plan, activo,
            esMatriz, parentEmpresaId, tipoContribuyente,
            repLegalNombre, repLegalCedula, repLegalCargo, repLegalEmail,
            contadoraNombre, contadoraCedula, contadoraEmail, contadoraTelefono,
            modulosHabilitados } = req.body;
    const data = {};
    if (razonSocial !== undefined)     data.razonSocial     = razonSocial;
    if (nombreComercial !== undefined) data.nombreComercial = nombreComercial;
    if (direccion !== undefined)       data.direccion       = direccion;
    if (email !== undefined)           data.email           = email?.toLowerCase();
    if (telefono !== undefined)        data.telefono        = telefono;
    if (activo !== undefined)          data.activo          = activo;
    if (esMatriz !== undefined)        data.esMatriz        = esMatriz === true || esMatriz === 'true';
    if (parentEmpresaId !== undefined) data.parentEmpresaId = parentEmpresaId ? parseInt(parentEmpresaId, 10) : null;
    if (tipoContribuyente !== undefined) data.tipoContribuyente = tipoContribuyente || 'JURIDICA';
    if (repLegalNombre    !== undefined) data.repLegalNombre    = repLegalNombre?.trim()  || null;
    if (repLegalCedula    !== undefined) data.repLegalCedula    = repLegalCedula?.trim()  || null;
    if (repLegalCargo     !== undefined) data.repLegalCargo     = repLegalCargo?.trim()   || null;
    if (repLegalEmail     !== undefined) data.repLegalEmail     = repLegalEmail?.trim().toLowerCase() || null;
    if (contadoraNombre   !== undefined) data.contadoraNombre   = contadoraNombre?.trim()   || null;
    if (contadoraCedula   !== undefined) data.contadoraCedula   = contadoraCedula?.trim()   || null;
    if (contadoraEmail    !== undefined) data.contadoraEmail    = contadoraEmail?.trim().toLowerCase() || null;
    if (contadoraTelefono !== undefined) data.contadoraTelefono = contadoraTelefono?.trim() || null;
    const cambiaPlan = plan !== undefined && planEditablePorEmpresa();
    if (cambiaPlan) {
      data.plan = plan === 'lite' ? 'lite' : 'full';
      data.factAnualesMax = data.plan === 'lite' ? 100 : null;
    }

    const empresa = await req.prisma.$transaction(async (tx) => {
      const actualizada = await tx.empresas.update({ where: { id: parseInt(req.params.id, 10) }, data });
      if (cambiaPlan) {
        const dataConfig = { tipoSistema: actualizada.plan };
        if (actualizada.plan === 'lite') {
          dataConfig.comprasHabilitadas = false;
          dataConfig.contabilidadHabilitada = false;
          dataConfig.retencionesHabilitadas = false;
          dataConfig.liquidacionesHabilitadas = false;
          dataConfig.atsHabilitado = false;
        }

        await tx.configuracion_sistema.updateMany({
          where: { empresaId: actualizada.id },
          data: dataConfig,
        });
      }

      // Módulos habilitados editados desde el modal de empresa — se aplican
      // después del bloque de plan de arriba para que, si ambos vienen en el
      // mismo request, la selección explícita de módulos gane sobre el
      // recorte automático que hace el cambio de plan.
      if (modulosHabilitados && typeof modulosHabilitados === 'object') {
        const actualConfig = await tx.configuracion_sistema.findUnique({ where: { empresaId: actualizada.id } });
        const payload = construirPayloadConfiguracionSistema({ ...actualizada, ...actualConfig }, sinPlan(modulosHabilitados));
        await tx.configuracion_sistema.update({ where: { empresaId: actualizada.id }, data: payload });
      }

      return actualizada;
    });
    res.json({ success: true, data: empresa });
  } catch (err) {
    res.status(500).json({ success: false, mensaje: 'Error al actualizar empresa' });
  }
});

// ─── Gestión de usuarios asignados a una empresa (Macro Empresa) ──────────────

// GET /api/empresas/:id/usuarios — listar usuarios con acceso a esta empresa
router.get('/:id/usuarios', proteger, soloAdmin, administraLaEmpresa, async (req, res) => {
  try {
    const empresaId = parseInt(req.params.id, 10);

    const usuarioBase = await req.prisma.usuarios.findUnique({
      where: { id: req.usuario.id },
      select: { empresaId: true, rol: true },
    });
    const empresa = await req.prisma.empresas.findUnique({ where: { id: empresaId } });
    if (!empresa) return res.status(404).json({ success: false, mensaje: 'Empresa no encontrada' });

    // Usuarios con acceso extra (usuario_empresas)
    const accesos = await req.prisma.usuario_empresas.findMany({
      where: { empresaId },
      include: {
        usuario: { select: { id: true, nombre: true, username: true, email: true, rol: true, activo: true, empresaId: true } },
      },
    });

    // Usuarios que tienen esta empresa como empresa por defecto
    const usuariosDefault = await req.prisma.usuarios.findMany({
      where: { empresaId },
      select: { id: true, nombre: true, username: true, email: true, rol: true, activo: true, empresaId: true },
    });

    // Admins macro: usuarios con rol admin en la empresa base (Corp Simtelec / empresa raíz).
    // Aparecen en TODAS las empresas como administradores implícitos y no se pueden quitar.
    const macroAdmins = usuarioBase?.empresaId
      ? await req.prisma.usuarios.findMany({
          where: { empresaId: usuarioBase.empresaId, rol: 'admin', activo: true },
          select: { id: true, nombre: true, username: true, email: true, rol: true, activo: true, empresaId: true },
        })
      : [];

    // Combinar sin duplicados
    const mapa = new Map();
    usuariosDefault.forEach(u => mapa.set(u.id, { ...u, tipoAcceso: 'default' }));
    accesos.forEach(a => {
      if (!mapa.has(a.usuarioId)) {
        mapa.set(a.usuarioId, { ...a.usuario, tipoAcceso: 'asignado', rolAsignado: a.rol });
      }
    });
    macroAdmins.forEach(u => {
      if (!mapa.has(u.id)) {
        mapa.set(u.id, { ...u, tipoAcceso: 'macro', rolAsignado: 'admin' });
      }
    });

    res.json({ success: true, data: Array.from(mapa.values()) });
  } catch (err) {
    console.error('Error GET empresa usuarios:', err);
    res.status(500).json({ success: false, mensaje: 'Error al obtener usuarios de la empresa' });
  }
});

// POST /api/empresas/:id/usuarios — asignar usuario a empresa
router.post('/:id/usuarios', proteger, soloAdmin, administraLaEmpresa, async (req, res) => {
  try {
    const empresaId = parseInt(req.params.id, 10);
    const usuarioId = parseInt(req.body.usuarioId, 10);
    const rol       = req.body.rol || 'operador';

    if (!empresaId || !usuarioId) {
      return res.status(400).json({ success: false, mensaje: 'empresaId y usuarioId requeridos' });
    }

    const [empresa, usuario] = await Promise.all([
      req.prisma.empresas.findUnique({ where: { id: empresaId } }),
      req.prisma.usuarios.findUnique({ where: { id: usuarioId } }),
    ]);
    if (!empresa) return res.status(404).json({ success: false, mensaje: 'Empresa no encontrada' });
    if (!usuario) return res.status(404).json({ success: false, mensaje: 'Usuario no encontrado' });
    // La asignación cambia el rol con el que ese usuario entra a la empresa.
    if (!(await puedeGestionarPrincipal(req.prisma, req.usuario.id, { afectado: usuario }))) {
      return res.status(403).json({ success: false, mensaje: MENSAJE_SOLO_PRINCIPAL });
    }

    // Si es la empresa default del usuario no necesita registro extra
    if (usuario.empresaId === empresaId) {
      return res.status(409).json({ success: false, mensaje: 'El usuario ya pertenece a esta empresa por defecto' });
    }

    const acceso = await req.prisma.usuario_empresas.upsert({
      where: { usuarioId_empresaId: { usuarioId, empresaId } },
      create: { usuarioId, empresaId, rol },
      update: { rol },
    });

    res.status(201).json({ success: true, data: acceso, mensaje: 'Usuario asignado a la empresa' });
  } catch (err) {
    console.error('Error POST empresa usuario:', err);
    res.status(500).json({ success: false, mensaje: 'Error al asignar usuario' });
  }
});

// DELETE /api/empresas/:id/usuarios/:usuarioId — quitar acceso de usuario a empresa
router.delete('/:id/usuarios/:usuarioId', proteger, soloAdmin, administraLaEmpresa, async (req, res) => {
  try {
    const empresaId = parseInt(req.params.id, 10);
    const usuarioId = parseInt(req.params.usuarioId, 10);

    const usuario = await req.prisma.usuarios.findUnique({ where: { id: usuarioId } });
    if (!(await puedeGestionarPrincipal(req.prisma, req.usuario.id, { afectado: usuario }))) {
      return res.status(403).json({ success: false, mensaje: MENSAJE_SOLO_PRINCIPAL });
    }
    if (usuario?.empresaId === empresaId) {
      return res.status(400).json({
        success: false,
        mensaje: 'No se puede quitar el acceso a la empresa principal del usuario. Cambie su empresa por defecto primero.',
      });
    }

    await req.prisma.usuario_empresas.delete({
      where: { usuarioId_empresaId: { usuarioId, empresaId } },
    });

    res.json({ success: true, mensaje: 'Acceso removido correctamente' });
  } catch (err) {
    if (err.code === 'P2025') {
      return res.status(404).json({ success: false, mensaje: 'El usuario no tiene acceso asignado a esta empresa' });
    }
    console.error('Error DELETE empresa usuario:', err);
    res.status(500).json({ success: false, mensaje: 'Error al remover acceso' });
  }
});

module.exports = router;

