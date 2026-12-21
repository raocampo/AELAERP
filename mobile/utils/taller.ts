// Utilidades del taller (Equipos y Servicio Técnico) en la app.
// Espejo reducido de frontend/src/components/Equipos/equiposUtils.js:
// mantener las etiquetas y los mensajes en sync con la web.

export const P_TALLER_VER = ['servicio.recepcion', 'servicio.tecnico', 'servicio.entregar', 'equipos.gestionar'];

export const ESTADOS_ORDEN: Record<string, { label: string; color: string; fondo: string }> = {
  RECIBIDO:          { label: 'Recibido',            color: '#475569', fondo: '#f1f5f9' },
  EN_DIAGNOSTICO:    { label: 'En diagnóstico',      color: '#1d4ed8', fondo: '#dbeafe' },
  ESPERA_APROBACION: { label: 'Espera aprobación',   color: '#b45309', fondo: '#fef3c7' },
  EN_REPARACION:     { label: 'En reparación',       color: '#7c3aed', fondo: '#ede9fe' },
  ESPERA_REPUESTO:   { label: 'Espera repuesto',     color: '#b45309', fondo: '#fef3c7' },
  LISTO:             { label: 'Listo para entregar', color: '#15803d', fondo: '#dcfce7' },
  NO_REPARADO:       { label: 'No reparado',         color: '#b91c1c', fondo: '#fee2e2' },
  ENTREGADO:         { label: 'Entregado',           color: '#475569', fondo: '#f1f5f9' },
  ANULADA:           { label: 'Anulada',             color: '#b91c1c', fondo: '#fee2e2' },
};

// Orden de las columnas del tablero (órdenes abiertas).
export const COLUMNAS_TABLERO = ['RECIBIDO', 'EN_DIAGNOSTICO', 'ESPERA_APROBACION', 'EN_REPARACION', 'ESPERA_REPUESTO', 'LISTO', 'NO_REPARADO'];

export const TIPOS_ORDEN: Record<string, string> = {
  REPARACION: 'Reparación',
  MANTENIMIENTO: 'Mantenimiento',
  GARANTIA: 'Garantía',
};

export const PRIORIDADES: Record<string, { label: string; color: string }> = {
  BAJA:    { label: 'Baja',    color: '#64748b' },
  NORMAL:  { label: 'Normal',  color: '#1d4ed8' },
  ALTA:    { label: 'Alta',    color: '#b45309' },
  URGENTE: { label: 'Urgente', color: '#b91c1c' },
};

export const ETAPAS_FOTO: Record<string, string> = {
  RECEPCION: 'Al recibir',
  REVISION: 'En la revisión',
  REPARACION: 'Reparación',
  ENTREGA: 'Al entregar',
};

export const ACCESORIOS_COMUNES = ['Cargador', 'Cable', 'Funda / estuche', 'Chip (SIM)', 'Memoria', 'Batería', 'Caja', 'Mouse', 'Control remoto'];

const FALLAS_REPARACION: Record<string, string[]> = {
  celulares: ['No enciende', 'No carga', 'Pantalla rota / dañada', 'Táctil no responde', 'Batería se descarga rápido', 'Se mojó / humedad', 'No tiene señal', 'Sin audio o micrófono', 'Cámara no funciona', 'Puerto de carga dañado', 'Se reinicia solo', 'Sistema operativo dañado o lento', 'Cuenta o patrón bloqueado', 'Botones dañados'],
  computadoras: ['No enciende', 'No da video', 'Sistema operativo dañado o lento', 'Virus o publicidad', 'Pantalla dañada', 'Teclado dañado', 'Touchpad no funciona', 'No carga / batería', 'Se calienta y se apaga', 'Disco dañado / no arranca', 'Bisagras rotas', 'Sin audio', 'Wi-Fi no funciona', 'Puertos USB dañados', 'Impresora no imprime / atasca papel'],
  electrodomesticos: ['No enciende', 'No enfría / no calienta', 'Hace ruido', 'Fuga de agua', 'Muestra código de error', 'Tarjeta electrónica dañada', 'Motor no gira', 'Daño por variación de voltaje', 'Panel o display no responde'],
  generico: ['No enciende', 'No funciona correctamente', 'Daño físico', 'Daño eléctrico', 'Hace ruido', 'Muestra error'],
};
const FALLAS_GARANTIA: Record<string, string[]> = {
  celulares: ['Falla de fábrica', 'No enciende', 'No carga', 'Pantalla con fallas (sin golpes)', 'Batería defectuosa', 'Se reinicia solo', 'Falla de señal', 'Falla de audio o micrófono', 'Cámara no funciona'],
  computadoras: ['Falla de fábrica', 'No enciende', 'No da video', 'Disco o memoria defectuosa', 'Teclado o touchpad defectuoso', 'Batería defectuosa', 'Pantalla con fallas (sin golpes)'],
  electrodomesticos: ['Falla de fábrica', 'No enciende', 'No enfría / no calienta', 'Ruido anormal', 'Fuga de agua', 'Muestra código de error'],
  generico: ['Falla de fábrica', 'No enciende', 'No funciona correctamente'],
};

export function fallasComunes(tipoOrden: string, plantilla?: string | null): string[] {
  if (tipoOrden === 'MANTENIMIENTO') return ['Preventivo', 'Correctivo'];
  const mapa = tipoOrden === 'GARANTIA' ? FALLAS_GARANTIA : FALLAS_REPARACION;
  return mapa[plantilla || ''] || mapa.generico;
}

// "No enciende, No carga. El cliente indica que se cayó"
export function componerTexto(elegidos: string[], detalle: string): string {
  const base = elegidos.join(', ');
  const extra = String(detalle || '').trim();
  if (base && extra) return `${base}. ${extra}`;
  return base || extra;
}

export const PLAZOS_ENTREGA = [
  { dias: 0, label: 'Hoy' },
  { dias: 1, label: '1 día' },
  { dias: 2, label: '2 días' },
  { dias: 3, label: '3 días' },
  { dias: 7, label: '1 semana' },
];

// Fecha local AAAA-MM-DD dentro de `dias` días (la promesa de entrega).
export function fechaEnDias(dias: number): string {
  const d = new Date();
  d.setDate(d.getDate() + dias);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function dinero(n: unknown): string {
  return `$${(Math.round((Number(n) || 0) * 100) / 100).toFixed(2)}`;
}

export function fecha(valor: unknown, conHora = false): string {
  if (!valor) return '—';
  const d = new Date(String(valor));
  if (Number.isNaN(d.getTime())) return '—';
  const p = (n: number) => String(n).padStart(2, '0');
  const base = `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
  return conHora ? `${base} ${p(d.getHours())}:${p(d.getMinutes())}` : base;
}

export function numeroOrden(numero: unknown): string {
  return String(numero ?? '').padStart(9, '0');
}

export function descripcionEquipo(eq: any): string {
  if (!eq) return '';
  const partes = [eq.marca, eq.modelo].filter(Boolean).join(' ');
  return partes || eq.tipo?.nombre || 'Equipo';
}

export function identificadoresTexto(eq: any): string {
  const ids = eq?.identificadores && typeof eq.identificadores === 'object' ? eq.identificadores : {};
  const defs: any[] = Array.isArray(eq?.tipo?.identificadores) ? eq.tipo.identificadores : [];
  const etiqueta = (clave: string) => (clave === 'interno'
    ? 'Código interno (sin serie)'
    : defs.find((d) => d.clave === clave)?.etiqueta || clave.toUpperCase());
  const lista = Object.entries(ids).map(([k, v]) => `${etiqueta(k)}: ${v}`);
  return lista.length ? lista.join(' · ') : (eq?.identificadorPrincipal || '');
}

// ─── WhatsApp ────────────────────────────────────────────────────────────────

// 0991234567 → 593991234567
export function numeroWhatsApp(telefono?: string | null): string {
  const tel = String(telefono || '').replace(/\D/g, '');
  if (!tel) return '';
  if (tel.startsWith('593')) return tel;
  if (tel.startsWith('0')) return `593${tel.slice(1)}`;
  if (tel.length === 9 && tel.startsWith('9')) return `593${tel}`;
  return tel;
}

export const MOTIVOS_WHATSAPP: Record<string, string> = {
  recibido: 'Orden de ingreso',
  hallazgo: 'Hallazgo en la revisión',
  presupuesto: 'Presupuesto',
  repuesto: 'Espera de repuesto',
  listo: 'Listo para retirar',
  libre: 'Mensaje libre',
};

function resumenOrdenIngreso(orden: any): string {
  const eq = orden.equipo || {};
  return [
    `*Orden de servicio N.° ${numeroOrden(orden.numero)}*`,
    `• Recibido: ${fecha(orden.recibidoEn || orden.createdAt, true)}`,
    `• Equipo: ${descripcionEquipo(eq)}`,
    `• ${identificadoresTexto(eq) || 'Sin serie'}`,
    `• Motivo: ${orden.fallaReportada || '—'}`,
    `• Accesorios: ${orden.accesoriosRecibidos || 'Ninguno'}`,
    orden.estadoFisico ? `• Estado físico: ${orden.estadoFisico}` : null,
    orden.fechaPromesa ? `• Entrega estimada: ${fecha(orden.fechaPromesa)}` : null,
    orden.presupuesto ? `• Valor estimado: ${dinero(orden.presupuesto)}` : null,
    `• Código de consulta: ${orden.codigoConsulta || '—'}`,
  ].filter(Boolean).join('\n');
}

function textoPresupuesto(orden: any): string {
  const items: any[] = (Array.isArray(orden?.items) ? orden.items : []).filter((it: any) => Number(it.cantidad) > 0);
  const partes: string[] = [];
  if (orden.diagnostico) partes.push(`Diagnóstico: ${orden.diagnostico}`);
  if (items.length) {
    partes.push(items.map((it) => {
      const total = (Number(it.cantidad) || 0) * (Number(it.precioUnitario) || 0);
      return `• ${it.descripcion} x${Number(it.cantidad)}: ${it.porCotizar ? 'por confirmar' : dinero(total)}`;
    }).join('\n'));
  }
  const total = Number(orden?.totales?.total) || Number(orden?.presupuesto) || 0;
  partes.push(`*Total: ${dinero(total)}*`);
  const anticipo = Number(orden?.anticipos?.saldo) || 0;
  if (anticipo > 0) partes.push(`Anticipo recibido: ${dinero(anticipo)}`);
  return partes.join('\n');
}

function mensajeBase(orden: any, motivo: string, extra: string): string {
  const nombre = (orden.cliente?.razonSocial || '').split(' ')[0] || '';
  const equipo = descripcionEquipo(orden.equipo);
  const negocio = orden.empresa?.nombreComercial || orden.empresa?.razonSocial || '';
  const saludo = `Hola ${nombre}, le saluda ${negocio}.`;
  const ref = `su ${equipo} (orden N.° ${orden.numero})`;
  const detalle = String(extra || '').trim();
  switch (motivo) {
    case 'hallazgo':
      return `${saludo} Al revisar ${ref} encontramos lo siguiente: ${detalle || '…'}. ¿Nos autoriza a continuar? Quedamos atentos.`;
    case 'presupuesto':
      return `${saludo} Revisamos ${ref}.\n\n${textoPresupuesto(orden)}${orden.urlConsulta ? '' : '\n\n¿Nos autoriza la reparación?'}`;
    case 'repuesto':
      return `${saludo} Para ${ref} estamos esperando un repuesto${detalle ? ` (${detalle})` : ''}. Le avisaremos apenas llegue.`;
    case 'listo':
      return `${saludo} ${ref.charAt(0).toUpperCase()}${ref.slice(1)} ya está listo para retirar. Valor a pagar: ${dinero(orden.totales?.total)}.${orden.diasAbandono ? ` Recuerde retirarlo dentro de ${orden.diasAbandono} días.` : ''}`;
    case 'libre':
      return detalle ? `${saludo} ${detalle}` : saludo;
    default:
      return `${saludo} Recibimos su equipo. Le avisaremos cuando tengamos el diagnóstico.\n\n${resumenOrdenIngreso(orden)}`;
  }
}

// `orden.urlConsulta` lo arma el servidor (GET /servicio-tecnico/ordenes/:id).
export function mensajeWhatsApp(orden: any, motivo: string, extra = ''): string {
  const texto = mensajeBase(orden, motivo, extra);
  if (!orden.urlConsulta || motivo === 'libre') return texto;
  if (motivo === 'recibido') return `${texto}\n\nVea el estado de su reparación y su orden (para imprimir) aquí:\n${orden.urlConsulta}`;
  if (motivo === 'presupuesto') return `${texto}\n\nVea el detalle y apruébelo o recházelo aquí:\n${orden.urlConsulta}`;
  return `${texto}\n\nEstado de su orden: ${orden.urlConsulta}`;
}

// Motivo sugerido según el estado de la orden.
export function motivoSugerido(estado: string): string {
  if (estado === 'RECIBIDO') return 'recibido';
  if (estado === 'ESPERA_APROBACION') return 'presupuesto';
  if (estado === 'ESPERA_REPUESTO') return 'repuesto';
  if (estado === 'LISTO') return 'listo';
  return 'hallazgo';
}

export function mensajeError(e: any, porDefecto = 'No se pudo completar la acción'): string {
  return e?.response?.data?.mensaje || e?.response?.data?.error || (e?.message === 'Network Error' ? 'Sin conexión con el servidor' : '') || porDefecto;
}

export const TIPOS_EVENTO: Record<string, string> = {
  REGISTRO_CLIENTE: 'Registrado (equipo de cliente)',
  CAMBIO_ESTADO: 'Cambio de estado',
  NOTA: 'Nota',
  INGRESO_TALLER: 'Ingreso al taller',
  DIAGNOSTICO: 'Diagnóstico',
  PRESUPUESTO_APROBADO: 'Presupuesto aprobado',
  PRESUPUESTO_RECHAZADO: 'Presupuesto rechazado',
  REPARACION: 'En reparación',
  REPARACION_LISTA: 'Reparación lista',
  NO_REPARADO: 'No reparado',
  CAMBIO_ESTADO_TALLER: 'Cambio de estado en el taller',
  ENTREGA: 'Entregado al cliente',
  ORDEN_ANULADA: 'Orden anulada',
  ANTICIPO: 'Anticipo recibido',
  REPUESTO_PEDIDO: 'Repuesto pedido al proveedor',
  REPUESTO_RECIBIDO: 'Repuesto recibido en bodega',
  ANTICIPO_DEVUELTO: 'Anticipo devuelto al cliente',
  CLAVE_CONSULTADA: 'Clave de desbloqueo consultada',
  WHATSAPP: 'Aviso por WhatsApp',
  REPUESTO_ENTREGADO: 'Repuesto entregado por bodega',
  REPUESTO_DEVUELTO: 'Repuesto devuelto a bodega',
  MANTENIMIENTO_AGENDADO: 'Mantenimiento preventivo agendado',
};
