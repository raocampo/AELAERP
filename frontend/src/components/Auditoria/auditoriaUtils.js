// Etiquetas y textos de la pantalla de Auditoría.

// tono: color del chip (crear, editar, borrar, acceso, otro)
export const ACCIONES = {
  CREAR: { label: 'Creó', tono: 'crear' },
  CREATE: { label: 'Creó', tono: 'crear' },
  EDITAR: { label: 'Editó', tono: 'editar' },
  UPDATE: { label: 'Editó', tono: 'editar' },
  ELIMINAR: { label: 'Eliminó', tono: 'borrar' },
  DELETE: { label: 'Eliminó', tono: 'borrar' },
  ANULAR: { label: 'Anuló', tono: 'borrar' },
  LOGIN: { label: 'Ingresó al sistema', tono: 'acceso' },
  LOGIN_FALLIDO: { label: 'Ingreso fallido', tono: 'borrar' },
  CAMBIAR_CONTRASENA: { label: 'Cambió la contraseña', tono: 'acceso' },
  CAMBIAR_EMPRESA: { label: 'Cambió de empresa', tono: 'acceso' },
  ABRIR: { label: 'Abrió', tono: 'otro' },
  CERRAR: { label: 'Cerró', tono: 'otro' },
  ENVIAR: { label: 'Envió', tono: 'otro' },
  IMPORTAR: { label: 'Importó', tono: 'otro' },
  APROBAR: { label: 'Aprobó', tono: 'crear' },
  RECHAZAR: { label: 'Rechazó', tono: 'borrar' },
  RESTAURAR: { label: 'Restauró', tono: 'otro' },
  FUSIONAR: { label: 'Fusionó', tono: 'otro' },
  BLOQUEAR: { label: 'Bloqueó', tono: 'otro' },
};

const MODULOS = {
  auth: 'Inicio de sesión',
  facturas: 'Facturas',
  'notas-venta': 'Notas de venta',
  notas_venta: 'Notas de venta',
  'notas-debito': 'Notas de débito',
  compras: 'Compras',
  productos: 'Productos',
  productos_servicios: 'Productos',
  clientes: 'Clientes',
  proveedores: 'Proveedores',
  inventario: 'Inventario',
  caja: 'Caja diaria',
  cajas: 'Cajas',
  'caja-chica': 'Caja chica',
  usuarios: 'Usuarios',
  empresas: 'Empresas',
  'configuracion-sistema': 'Configuración del sistema',
  configuracion_sistema: 'Configuración del sistema',
  configuracion_sri: 'Configuración SRI',
  retenciones: 'Retenciones',
  'retenciones-recibidas': 'Retenciones recibidas',
  retenciones_recibidas: 'Retenciones recibidas',
  liquidaciones: 'Liquidaciones de compra',
  'liquidaciones-compra': 'Liquidaciones de compra',
  'guias-remision': 'Guías de remisión',
  guias_remision: 'Guías de remisión',
  contabilidad: 'Contabilidad',
  'activos-fijos': 'Activos fijos',
  bancos: 'Bancos',
  'comprobantes-bancarios': 'Comprobantes bancarios',
  cxc: 'Cuentas por cobrar',
  cxp: 'Cuentas por pagar',
  anticipos: 'Anticipos',
  'talento-humano': 'Talento humano',
  proformas: 'Proformas',
  vendedor: 'Agente vendedor',
  mesas: 'Mesas y comandas',
  equipos: 'Equipos',
  'servicio-tecnico': 'Servicio técnico',
  'trade-in': 'Trade-in',
  sucursales: 'Sucursales',
  'puntos-emision': 'Puntos de emisión',
  buzon: 'Buzón SRI',
  declaraciones: 'Declaraciones',
  ats: 'ATS',
  transportistas: 'Transportistas',
  utilidades: 'Utilidades',
  'suscripcion-pago': 'Suscripción',
};

const capitalizar = (s) => s.charAt(0).toUpperCase() + s.slice(1);

export const etiquetaAccion = (a) => ACCIONES[a]?.label || capitalizar(String(a || '').toLowerCase().replace(/_/g, ' '));

export const etiquetaModulo = (m) => {
  if (!m) return '—';
  return MODULOS[m] || capitalizar(String(m).replace(/[-_]/g, ' '));
};

/** precioUnitario → «Precio unitario» */
export const etiquetaCampo = (k) => capitalizar(String(k)
  .replace(/([a-z])([A-Z])/g, '$1 $2')
  .replace(/_/g, ' ')
  .toLowerCase());

export function valorTexto(v) {
  if (v === null || v === undefined || v === '') return '—';
  if (v === true) return 'Sí';
  if (v === false) return 'No';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

/** Una línea para la tabla. */
export function resumenDetalle(r) {
  const n = r.datosNuevos || {};
  if (n.cambios && r.datosAntes) {
    const campos = Object.keys(n.cambios);
    if (!campos.length) return 'Sin cambios en los datos';
    const [k] = campos;
    const primero = `${etiquetaCampo(k)}: ${valorTexto(r.datosAntes[k])} → ${valorTexto(n.cambios[k])}`;
    return campos.length > 1 ? `${primero} (+${campos.length - 1} campo${campos.length > 2 ? 's' : ''})` : primero;
  }
  if (n.descripcion) return n.descripcion;
  if (r.accion === 'LOGIN') return r.ip ? `Desde ${r.ip}` : '';
  if (r.accion === 'LOGIN_FALLIDO') return `${n.usuario || ''}${n.motivo ? ` — ${n.motivo}` : ''}`;
  if (n.motivo) return `Motivo: ${n.motivo}`;
  const cuerpo = n.cuerpo || {};
  const claves = Object.keys(cuerpo);
  if (claves.length) {
    const nombre = cuerpo.nombre || cuerpo.razonSocial || cuerpo.descripcion || cuerpo.concepto;
    if (nombre) return String(nombre);
    if (cuerpo.total !== undefined) return `Total: ${cuerpo.total}`;
    return claves.slice(0, 3).map(etiquetaCampo).join(', ') + (claves.length > 3 ? '…' : '');
  }
  return n.ruta || '';
}
