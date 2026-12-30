const ROLE_DEFINITIONS = {
  admin: {
    key: 'admin',
    label: 'Administrador',
  },
  supervisor: {
    key: 'supervisor',
    label: 'Supervisor',
  },
  contador: {
    key: 'contador',
    label: 'Contador / Financiero',
  },
  asistente_contabilidad: {
    key: 'asistente_contabilidad',
    label: 'Asistente de Contabilidad',
  },
  facturador: {
    key: 'facturador',
    label: 'Facturador',
  },
  secretaria: {
    key: 'secretaria',
    label: 'Secretaria',
  },
  operador: {
    key: 'operador',
    label: 'Operador',
  },
  mesero: {
    key: 'mesero',
    label: 'Mesero',
  },
  cajero: {
    key: 'cajero',
    label: 'Cajero',
  },
  cocina: {
    key: 'cocina',
    label: 'Cocina',
  },
  vendedor: {
    key: 'vendedor',
    label: 'Agente Vendedor',
  },
  tecnico: {
    key: 'tecnico',
    label: 'Técnico',
  },
};

// Roles que puede asignar una empresa con plan Lite básico.
const ROLES_PLAN_BASICO = ['admin', 'secretaria', 'operador', 'cajero'];

const ROLE_ALIASES = {
  administrador: 'admin',
  financiero: 'contador',
  contador_financiero: 'contador',
  asistente_contable: 'asistente_contabilidad',
  aux_contabilidad: 'asistente_contabilidad',
  recepcionista: 'secretaria',
  medico: 'facturador',
  gerente: 'supervisor',
  visor: 'supervisor',
  mesera: 'mesero',
  cajera: 'cajero',
  asesor: 'vendedor',
  vendedora: 'vendedor',
  preventista: 'vendedor',
  agente: 'vendedor',
  agente_vendedor: 'vendedor',
  tecnica: 'tecnico',
  técnico: 'tecnico',
  técnica: 'tecnico',
};

const PERMISSIONS = {
  'usuarios.gestionar': ['admin'],
  'empresas.gestionar': ['admin'],
  'sri.configurar':     ['admin', 'contador'],
  'sistema.configurar': ['admin', 'contador'],
  'sucursales.gestionar': ['admin', 'contador'],
  // Auditoría: consultar quién hizo qué y cuándo (2026-12-21).
  'auditoria.ver':        ['admin', 'contador'],

  'facturacion.ver':    ['admin', 'supervisor', 'contador', 'asistente_contabilidad', 'facturador', 'secretaria', 'operador', 'cajero'],
  'facturacion.emitir': ['admin', 'supervisor', 'contador', 'asistente_contabilidad', 'facturador', 'secretaria', 'operador', 'cajero'],
  'facturacion.importar': ['admin', 'supervisor', 'contador'],
  'clientes.importar': ['admin', 'supervisor', 'contador'],
  'facturacion.anular': ['admin', 'supervisor', 'contador'],

  'compras.gestionar':        ['admin', 'supervisor', 'contador'],
  'retenciones.gestionar':    ['admin', 'supervisor', 'contador'],
  'liquidaciones.gestionar':  ['admin', 'supervisor', 'contador'],
  'tributario.reportes':      ['admin', 'supervisor', 'contador'],
  'estadisticas.ver':         ['admin', 'supervisor', 'contador'],

  // contabilidad.ver  → puede ver asientos, plan, reportes (NO crear/editar)
  // contabilidad.gestionar → puede crear/editar asientos propios y no bloqueados
  // contabilidad.bloquear  → puede bloquear/desbloquear asientos (solo contador/admin)
  'contabilidad.ver':      ['admin', 'supervisor', 'contador', 'asistente_contabilidad', 'secretaria'],
  'contabilidad.gestionar':['admin', 'supervisor', 'contador', 'asistente_contabilidad'],
  'contabilidad.bloquear': ['admin', 'contador'],

  'bancos.ver':      ['admin', 'supervisor', 'contador', 'asistente_contabilidad'],
  'bancos.gestionar':['admin', 'supervisor', 'contador'],
  // Lectura mínima (solo id/nombre de cuenta, sin saldos/movimientos) para
  // quien cobra en POS y necesita elegir a qué cuenta fue una transferencia/
  // tarjeta — mismos roles que pos.usar, sin darles acceso al Libro de
  // Bancos completo (eso sigue siendo bancos.ver).
  'bancos.consultar':['admin', 'supervisor', 'facturador', 'secretaria', 'operador', 'cajero', 'vendedor'],
  'cheques.gestionar':['admin', 'supervisor', 'contador'],

  'cxc.ver':             ['admin', 'supervisor', 'contador', 'asistente_contabilidad', 'facturador', 'secretaria'],
  'cxc.gestionar':       ['admin', 'supervisor', 'contador', 'asistente_contabilidad'],
  'cxp.ver':             ['admin', 'supervisor', 'contador', 'asistente_contabilidad'],
  'cxp.gestionar':       ['admin', 'supervisor', 'contador'],

  'cajaChica.ver':       ['admin', 'supervisor', 'contador', 'asistente_contabilidad', 'secretaria', 'operador'],
  'cajaChica.gestionar': ['admin', 'supervisor', 'contador'],

  'clientes.gestionar':   ['admin', 'supervisor', 'contador', 'asistente_contabilidad', 'facturador', 'secretaria', 'operador', 'cajero'],
  'productos.ver':        ['admin', 'supervisor', 'contador', 'asistente_contabilidad', 'facturador', 'secretaria', 'operador', 'mesero', 'cajero', 'vendedor', 'tecnico'],
  'productos.gestionar':  ['admin', 'supervisor', 'facturador', 'secretaria'],
  'productos.eliminar':   ['admin', 'supervisor'],
  'notasVenta.gestionar': ['admin', 'supervisor', 'contador', 'asistente_contabilidad', 'facturador', 'secretaria', 'operador', 'cajero'],
  'inventario.ver':       ['admin', 'supervisor', 'contador', 'asistente_contabilidad', 'facturador', 'secretaria', 'operador'],
  'inventario.gestionar': ['admin', 'supervisor', 'facturador', 'secretaria'],
  // Bajas de inventario (destrucción/donación con asiento): también contabilidad.
  'inventario.bajas':     ['admin', 'supervisor', 'contador', 'asistente_contabilidad', 'facturador', 'secretaria'],
  'caja.ver':             ['admin', 'supervisor', 'contador', 'asistente_contabilidad', 'facturador', 'secretaria', 'operador', 'cajero'],
  'caja.gestionar':       ['admin', 'supervisor', 'facturador', 'secretaria', 'operador', 'cajero'],
  'pos.usar':             ['admin', 'supervisor', 'contador', 'asistente_contabilidad', 'facturador', 'secretaria', 'operador', 'cajero'],

  'rrhh.ver':             ['admin', 'supervisor', 'contador'],
  'rrhh.gestionar':       ['admin', 'supervisor'],
  'rrhh.nomina':          ['admin', 'contador'],

  'proformas.gestionar':  ['admin', 'supervisor', 'facturador', 'secretaria'],
  'proformas.convertir':  ['admin', 'supervisor', 'facturador'],
  'proformas.anular':     ['admin', 'supervisor'],

  // Módulo Agente Vendedor (roadmap docs/roadmap-agente-vendedor.md).
  // vendedor.ver     → acceder al módulo (mi cartera, mis pedidos, mis comisiones)
  // vendedor.pedidos → tomar/gestionar pedidos (proformas) de mis clientes
  // vendedor.cobros  → registrar cobros en ruta contra facturas pendientes
  // vendedor.asignar → (supervisor) asignar clientes a un vendedor
  // Las rutas de vendedor.js aplican además scoping por usuarioId cuando
  // el rol es exactamente 'vendedor' (admin/supervisor ven todo).
  'vendedor.ver':      ['admin', 'supervisor', 'vendedor'],
  'vendedor.pedidos':  ['admin', 'supervisor', 'vendedor'],
  'vendedor.cobros':   ['admin', 'supervisor', 'vendedor'],
  'vendedor.asignar':  ['admin', 'supervisor'],

  // Mesas y Comandas (restaurantes).
  // mesas.gestionar   → umbral amplio: puede tomar Y cobrar pedidos (roles
  //                     generales de POS que ya lo tenían).
  // mesas.tomarPedido → solo abrir/editar comanda y enviar a cocina (mesero).
  // mesas.cobrar      → solo cerrar/cobrar y anular comanda (cajero).
  // mesas.cocina      → ver la cola de cocina y marcar ítems listos.
  // mesas.administrar → crear/editar/eliminar mesas del local.
  // Las rutas de mesas.js que aceptan varios roles usan
  // autorizarPermiso(['mesas.gestionar', 'mesas.tomarPedido']) (OR), así que
  // basta con estar en UNA de las dos listas para esa acción puntual.
  'mesas.gestionar':     ['admin', 'supervisor', 'facturador', 'secretaria', 'operador'],
  'mesas.tomarPedido':   ['mesero'],
  'mesas.cobrar':        ['cajero'],
  'mesas.cocina':        ['admin', 'supervisor', 'cocina'],
  'mesas.administrar':   ['admin', 'supervisor'],

  // Equipos y Servicio Técnico (módulo opcional, equiposHabilitado).
  // equipos.ver         → buscar por IMEI/serie y ver fichas e historial.
  // equipos.gestionar   → registrar stock propio, editar fichas, marcar vendido/baja.
  // equipos.administrar → tipos de equipo (identificadores, características, garantía).
  // servicio.recepcion  → recibir equipos en el taller (orden de servicio).
  // servicio.tecnico    → diagnosticar, presupuestar, reparar; ver la clave de desbloqueo.
  // servicio.entregar   → entregar el equipo (cobro en el POS) o anular la orden.
  // tradein.aprobar     → recibir equipos usados como parte de pago (trade-in) y anularlos.
  'equipos.ver':          ['admin', 'supervisor', 'facturador', 'secretaria', 'operador', 'cajero', 'tecnico'],
  'equipos.gestionar':    ['admin', 'supervisor', 'facturador', 'secretaria'],
  'equipos.administrar':  ['admin', 'supervisor'],
  'servicio.recepcion':   ['admin', 'supervisor', 'facturador', 'secretaria', 'operador', 'cajero'],
  'servicio.tecnico':     ['admin', 'supervisor', 'tecnico'],
  'servicio.entregar':    ['admin', 'supervisor', 'facturador', 'secretaria', 'cajero'],
  'tradein.aprobar':      ['admin', 'supervisor', 'facturador', 'secretaria'],
};

const DEFAULT_ROLE = 'operador';

const normalizarRol = (rol) => {
  const rolBase = String(rol || '').trim().toLowerCase();
  if (!rolBase) return DEFAULT_ROLE;
  return ROLE_ALIASES[rolBase] || rolBase;
};

const esRolValido = (rol) => Object.prototype.hasOwnProperty.call(ROLE_DEFINITIONS, normalizarRol(rol));

const obtenerRolLabel = (rol) => {
  const rolNormalizado = normalizarRol(rol);
  return ROLE_DEFINITIONS[rolNormalizado]?.label || rolNormalizado;
};

const listarRoles = () => Object.values(ROLE_DEFINITIONS);

const listarClavesRoles = () => Object.keys(ROLE_DEFINITIONS);

const listarRolesComoTexto = () => listarRoles().map((rol) => rol.label).join(', ');

// `permisosExtra` — permisos individuales concedidos al usuario además de
// los de su rol (ver campo usuarios.permisosExtra). Mismo patrón que el
// espejo en frontend/src/utils/roles.js.
const tienePermiso = (rol, permiso, permisosExtra = []) => {
  const rolNormalizado = normalizarRol(rol);
  if ((PERMISSIONS[permiso] || []).includes(rolNormalizado)) return true;
  return Array.isArray(permisosExtra) && permisosExtra.includes(permiso);
};

module.exports = {
  DEFAULT_ROLE,
  ROLES_PLAN_BASICO,
  PERMISSIONS,
  listarRoles,
  listarClavesRoles,
  listarRolesComoTexto,
  normalizarRol,
  esRolValido,
  obtenerRolLabel,
  tienePermiso,
};
