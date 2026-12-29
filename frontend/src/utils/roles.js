export const ROLE_OPTIONS = [
  { value: 'admin',                  label: 'Administrador' },
  { value: 'supervisor',             label: 'Supervisor' },
  { value: 'contador',               label: 'Contador / Financiero' },
  { value: 'asistente_contabilidad', label: 'Asistente de Contabilidad' },
  { value: 'facturador',             label: 'Facturador' },
  { value: 'secretaria',             label: 'Secretaria' },
  { value: 'operador',               label: 'Operador' },
  { value: 'mesero',                 label: 'Mesero' },
  { value: 'cajero',                 label: 'Cajero' },
  { value: 'cocina',                 label: 'Cocina' },
  { value: 'vendedor',               label: 'Agente Vendedor' },
  { value: 'tecnico',                label: 'Técnico' },
];

const ROLE_LABELS = Object.fromEntries(ROLE_OPTIONS.map((role) => [role.value, role.label]));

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

  'contabilidad.ver':      ['admin', 'supervisor', 'contador', 'asistente_contabilidad', 'secretaria'],
  'contabilidad.gestionar':['admin', 'supervisor', 'contador', 'asistente_contabilidad'],
  'contabilidad.bloquear': ['admin', 'contador'],

  'bancos.ver':       ['admin', 'supervisor', 'contador', 'asistente_contabilidad'],
  'bancos.gestionar': ['admin', 'supervisor', 'contador'],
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

  'vendedor.ver':      ['admin', 'supervisor', 'vendedor'],
  'vendedor.pedidos':  ['admin', 'supervisor', 'vendedor'],
  'vendedor.cobros':   ['admin', 'supervisor', 'vendedor'],
  'vendedor.asignar':  ['admin', 'supervisor'],

  'mesas.gestionar':   ['admin', 'supervisor', 'facturador', 'secretaria', 'operador'],
  'mesas.tomarPedido': ['mesero'],
  'mesas.cobrar':      ['cajero'],
  'mesas.cocina':      ['admin', 'supervisor', 'cocina'],
  'mesas.administrar': ['admin', 'supervisor'],

  // Equipos y Servicio Técnico (módulo opcional) — espejo de backend/utils/roles.js.
  'equipos.ver':         ['admin', 'supervisor', 'facturador', 'secretaria', 'operador', 'cajero', 'tecnico'],
  'equipos.gestionar':   ['admin', 'supervisor', 'facturador', 'secretaria'],
  'equipos.administrar': ['admin', 'supervisor'],
  'servicio.recepcion':  ['admin', 'supervisor', 'facturador', 'secretaria', 'operador', 'cajero'],
  'servicio.tecnico':    ['admin', 'supervisor', 'tecnico'],
  'servicio.entregar':   ['admin', 'supervisor', 'facturador', 'secretaria', 'cajero'],
  'tradein.aprobar':     ['admin', 'supervisor', 'facturador', 'secretaria'],
};

export const normalizarRol = (rol) => {
  const role = String(rol || '').trim().toLowerCase();
  if (!role) return 'operador';
  return ROLE_ALIASES[role] || role;
};

export const obtenerRolLabel = (rol) => ROLE_LABELS[normalizarRol(rol)] || normalizarRol(rol);

// `permiso` puede ser un string único o un array de alternativas (OR) —
// mismo patrón que autorizarPermiso en el backend (middleware/auth.js).
export const tienePermiso = (rol, permiso, permisosExtra = []) => {
  const role = normalizarRol(rol);
  const permisos = Array.isArray(permiso) ? permiso : [permiso];
  return permisos.some((p) => (
    (PERMISSIONS[p] || []).includes(role) || (Array.isArray(permisosExtra) && permisosExtra.includes(p))
  ));
};

// Permisos agrupados por módulo — usados en la UI de asignación de permisos adicionales
export const PERMISOS_POR_MODULO = [
  { modulo: 'Facturación',     permisos: ['facturacion.ver', 'facturacion.emitir', 'facturacion.anular', 'facturacion.importar'] },
  { modulo: 'Compras',         permisos: ['compras.gestionar'] },
  { modulo: 'Retenciones',     permisos: ['retenciones.gestionar', 'liquidaciones.gestionar'] },
  { modulo: 'Tributario',      permisos: ['tributario.reportes'] },
  { modulo: 'Contabilidad',    permisos: ['contabilidad.ver', 'contabilidad.gestionar', 'contabilidad.bloquear'] },
  { modulo: 'Bancos',          permisos: ['bancos.ver', 'bancos.gestionar', 'cheques.gestionar'] },
  { modulo: 'Cuentas por Cobrar', permisos: ['cxc.ver', 'cxc.gestionar'] },
  { modulo: 'Cuentas por Pagar',  permisos: ['cxp.ver', 'cxp.gestionar'] },
  { modulo: 'Caja Chica',         permisos: ['cajaChica.ver', 'cajaChica.gestionar'] },
  { modulo: 'Clientes',        permisos: ['clientes.gestionar', 'clientes.importar'] },
  { modulo: 'Productos',       permisos: ['productos.ver', 'productos.gestionar', 'productos.eliminar'] },
  { modulo: 'Proformas',        permisos: ['proformas.gestionar', 'proformas.convertir', 'proformas.anular'] },
  { modulo: 'Agente Vendedor',  permisos: ['vendedor.ver', 'vendedor.pedidos', 'vendedor.cobros', 'vendedor.asignar'] },
  { modulo: 'Ventas / Caja',   permisos: ['notasVenta.gestionar', 'caja.ver', 'caja.gestionar', 'pos.usar', 'estadisticas.ver'] },
  { modulo: 'Mesas y Comandas', permisos: ['mesas.gestionar', 'mesas.tomarPedido', 'mesas.cobrar', 'mesas.cocina', 'mesas.administrar'] },
  { modulo: 'Equipos y Servicio Técnico', permisos: ['equipos.ver', 'equipos.gestionar', 'equipos.administrar', 'servicio.recepcion', 'servicio.tecnico', 'servicio.entregar', 'tradein.aprobar'] },
  { modulo: 'Inventario',      permisos: ['inventario.ver', 'inventario.gestionar', 'inventario.bajas'] },
  { modulo: 'RRHH / Nómina',   permisos: ['rrhh.ver', 'rrhh.gestionar', 'rrhh.nomina'] },
];

// Etiquetas legibles para cada permiso individual
export const PERMISO_LABELS = {
  'facturacion.ver':       'Ver facturas',
  'facturacion.emitir':    'Emitir facturas',
  'facturacion.importar': 'Importar facturas históricas',
  'clientes.importar': 'Importar clientes desde Excel',
  'facturacion.anular':    'Anular facturas',
  'compras.gestionar':     'Gestionar compras',
  'retenciones.gestionar': 'Retenciones',
  'liquidaciones.gestionar':'Liquidaciones',
  'tributario.reportes':   'Reportes tributarios',
  'estadisticas.ver':      'Ver estadísticas',
  'contabilidad.ver':      'Ver contabilidad',
  'contabilidad.gestionar':'Gestionar contabilidad',
  'contabilidad.bloquear': 'Bloquear períodos',
  'bancos.ver':            'Ver bancos',
  'bancos.gestionar':      'Gestionar bancos',
  'cheques.gestionar':     'Cheques',
  'cxc.ver':               'Ver cuentas por cobrar',
  'cxc.gestionar':         'Registrar cobros',
  'cxp.ver':               'Ver cuentas por pagar',
  'cxp.gestionar':         'Registrar pagos',
  'cajaChica.ver':         'Ver caja chica',
  'cajaChica.gestionar':   'Gestionar caja chica',
  'clientes.gestionar':    'Gestionar clientes',
  'productos.ver':         'Ver productos',
  'productos.gestionar':   'Gestionar productos',
  'productos.eliminar':    'Eliminar productos',
  'notasVenta.gestionar':  'Notas de venta',
  'caja.ver':              'Ver caja',
  'caja.gestionar':        'Gestionar caja',
  'pos.usar':              'Usar POS',
  'inventario.ver':        'Ver inventario',
  'inventario.gestionar':  'Gestionar inventario',
  'inventario.bajas':      'Registrar bajas de inventario',
  'rrhh.ver':              'Ver RRHH',
  'rrhh.gestionar':        'Gestionar RRHH',
  'rrhh.nomina':           'Nómina',
  'proformas.gestionar':   'Gestionar proformas',
  'proformas.convertir':   'Convertir proforma a factura',
  'proformas.anular':      'Anular proformas',
  'vendedor.ver':          'Acceder al módulo de vendedor (mi cartera)',
  'vendedor.pedidos':      'Tomar pedidos de mis clientes',
  'vendedor.cobros':       'Registrar cobros en ruta',
  'vendedor.asignar':      'Asignar clientes a un vendedor',
  'mesas.gestionar':       'Tomar y cobrar pedidos de mesa (rol general)',
  'mesas.tomarPedido':     'Tomar pedidos de mesa (mesero)',
  'mesas.cobrar':          'Cobrar y anular pedidos de mesa (cajero)',
  'mesas.cocina':          'Ver cola de cocina y marcar listos',
  'mesas.administrar':     'Crear/editar mesas del local',
  'equipos.ver':           'Ver equipos (IMEI/serie) y su historial',
  'equipos.gestionar':     'Registrar y editar equipos del stock',
  'equipos.administrar':   'Configurar tipos de equipo',
  'servicio.recepcion':    'Recibir equipos en el taller',
  'servicio.tecnico':      'Diagnosticar y reparar (técnico)',
  'servicio.entregar':     'Entregar equipos y anular órdenes',
  'tradein.aprobar':       'Recibir equipos usados en parte de pago (trade-in)',
};
