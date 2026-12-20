// Utilidades compartidas del módulo Equipos y Servicio Técnico.
import { svgCode128 } from '../../utils/code128';

export const ESTADOS_EQUIPO = {
  EN_STOCK: { label: 'En stock', color: 'verde' },
  RESERVADO: { label: 'Reservado', color: 'ambar' },
  VENDIDO: { label: 'Vendido', color: 'azul' },
  EN_TALLER: { label: 'En taller', color: 'morado' },
  EN_REACONDICIONAMIENTO: { label: 'Reacondicionando', color: 'morado' },
  DEVUELTO_PROVEEDOR: { label: 'Devuelto al proveedor', color: 'gris' },
  BAJA: { label: 'De baja', color: 'rojo' },
  ENTREGADO: { label: 'Entregado al cliente', color: 'gris' },
};

export const ESTADOS_ORDEN = {
  RECIBIDO: { label: 'Recibido', color: 'gris' },
  EN_DIAGNOSTICO: { label: 'En diagnóstico', color: 'azul' },
  ESPERA_APROBACION: { label: 'Espera aprobación', color: 'ambar' },
  EN_REPARACION: { label: 'En reparación', color: 'morado' },
  ESPERA_REPUESTO: { label: 'Espera repuesto', color: 'ambar' },
  LISTO: { label: 'Listo para entregar', color: 'verde' },
  NO_REPARADO: { label: 'No reparado', color: 'rojo' },
  ENTREGADO: { label: 'Entregado', color: 'gris' },
  ANULADA: { label: 'Anulada', color: 'rojo' },
};

// Columnas del tablero (órdenes abiertas).
export const COLUMNAS_TABLERO = ['RECIBIDO', 'EN_DIAGNOSTICO', 'ESPERA_APROBACION', 'EN_REPARACION', 'ESPERA_REPUESTO', 'LISTO', 'NO_REPARADO'];

export const TIPOS_ORDEN = {
  REPARACION: 'Reparación',
  MANTENIMIENTO: 'Mantenimiento',
  GARANTIA: 'Garantía',
};

export const CONDICIONES = { NUEVO: 'Nuevo', REACONDICIONADO: 'Reacondicionado', USADO: 'Usado' };

export const TIPOS_EVENTO = {
  INGRESO: 'Ingreso al stock',
  REGISTRO_CLIENTE: 'Registrado (equipo de cliente)',
  VENTA: 'Venta',
  DEVOLUCION: 'Devolución / venta anulada',
  BAJA: 'Baja',
  BAJA_ANULADA: 'Baja de inventario anulada (vuelve a stock)',
  CAMBIO_ESTADO: 'Cambio de estado',
  AJUSTE: 'Corrección de datos',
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
  CAMBIO_PROPIETARIO: 'Cambio de propietario',
  ANULACION_VENTA: 'Venta anulada (vuelve a stock)',
  WHATSAPP: 'Aviso por WhatsApp',
  REPUESTO_ENTREGADO: 'Repuesto entregado por bodega',
  REPUESTO_DEVUELTO: 'Repuesto devuelto a bodega',
  TRADE_IN: 'Recibido en parte de pago (trade-in)',
  MANTENIMIENTO_AGENDADO: 'Mantenimiento preventivo agendado',
  TRADE_IN_ANULADO: 'Trade-in anulado (sale del stock)',
  REACOND_INICIO: 'Pasa a reacondicionamiento',
  REACOND_COSTO: 'Costo de reacondicionamiento',
  REACOND_FIN: 'Reacondicionamiento terminado',
};

export const dinero = (n) => `$${(Number(n) || 0).toFixed(2)}`;

export function fecha(valor, conHora = false) {
  if (!valor) return '—';
  const d = new Date(valor);
  if (Number.isNaN(d.getTime())) return '—';
  return conHora
    ? d.toLocaleString('es-EC', { dateStyle: 'short', timeStyle: 'short' })
    : d.toLocaleDateString('es-EC');
}

export function descripcionEquipo(eq) {
  if (!eq) return '';
  const partes = [eq.marca, eq.modelo].filter(Boolean).join(' ');
  return partes || eq.tipo?.nombre || 'Equipo';
}

// Equipo de cliente sin número de serie (fase 5): código interno SS-… generado
// por AELA al recibirlo.
export const CLAVE_CODIGO_INTERNO = 'interno';

export function identificadoresTexto(eq) {
  const ids = eq?.identificadores && typeof eq.identificadores === 'object' ? eq.identificadores : {};
  const defs = Array.isArray(eq?.tipo?.identificadores) ? eq.tipo.identificadores : [];
  const etiqueta = (clave) => (clave === CLAVE_CODIGO_INTERNO
    ? 'Código interno (sin serie)'
    : defs.find((d) => d.clave === clave)?.etiqueta || clave.toUpperCase());
  const lista = Object.entries(ids).map(([k, v]) => `${etiqueta(k)}: ${v}`);
  return lista.length ? lista.join(' · ') : (eq?.identificadorPrincipal || '');
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ─── Listas para elegir en la recepción ─────────────────────────────────────

// Marcas más comunes en Ecuador; se suman las que la empresa ya registró.
export const MARCAS_BASE = [
  'Apple', 'Samsung', 'Xiaomi', 'Redmi', 'Poco', 'Motorola', 'Huawei', 'Honor', 'Oppo', 'Realme', 'Vivo',
  'Tecno', 'Infinix', 'ZTE', 'Nokia', 'Alcatel', 'Google', 'OnePlus',
  'Clon (armado)', 'HP', 'Dell', 'Lenovo', 'Asus', 'Acer', 'MSI', 'Toshiba', 'Sony', 'Microsoft', 'Gigabyte',
  'Epson', 'Canon', 'Brother', 'Xerox', 'Kyocera',
  'LG', 'TCL', 'Hisense', 'Panasonic', 'Philips', 'JBL',
  'Indurama', 'Mabe', 'Whirlpool', 'Electrolux', 'Oster', 'Black+Decker', 'Umco', 'Durex', 'Haceb', 'Midea', 'Teka',
];

// Fallas comunes según el tipo de trabajo y el tipo de equipo (plantilla).
// Mantenimiento: solo preventivo o correctivo.
const FALLAS_REPARACION = {
  celulares: ['No enciende', 'No carga', 'Pantalla rota / dañada', 'Táctil no responde', 'Batería se descarga rápido', 'Se mojó / humedad', 'No tiene señal', 'Sin audio o micrófono', 'Cámara no funciona', 'Puerto de carga dañado', 'Se reinicia solo', 'Sistema operativo dañado o lento', 'Cuenta o patrón bloqueado', 'Botones dañados'],
  computadoras: ['No enciende', 'No da video', 'Sistema operativo dañado o lento', 'Virus o publicidad', 'Pantalla dañada', 'Teclado dañado', 'Touchpad no funciona', 'No carga / batería', 'Se calienta y se apaga', 'Disco dañado / no arranca', 'Bisagras rotas', 'Sin audio', 'Wi-Fi no funciona', 'Puertos USB dañados', 'Impresora no imprime / atasca papel'],
  electrodomesticos: ['No enciende', 'No enfría / no calienta', 'Hace ruido', 'Fuga de agua', 'Muestra código de error', 'Tarjeta electrónica dañada', 'Motor no gira', 'Daño por variación de voltaje', 'Panel o display no responde'],
  generico: ['No enciende', 'No funciona correctamente', 'Daño físico', 'Daño eléctrico', 'Hace ruido', 'Muestra error'],
};
const FALLAS_GARANTIA = {
  celulares: ['Falla de fábrica', 'No enciende', 'No carga', 'Pantalla con fallas (sin golpes)', 'Batería defectuosa', 'Se reinicia solo', 'Falla de señal', 'Falla de audio o micrófono', 'Cámara no funciona'],
  computadoras: ['Falla de fábrica', 'No enciende', 'No da video', 'Disco o memoria defectuosa', 'Teclado o touchpad defectuoso', 'Batería defectuosa', 'Pantalla con fallas (sin golpes)'],
  electrodomesticos: ['Falla de fábrica', 'No enciende', 'No enfría / no calienta', 'Ruido anormal', 'Fuga de agua', 'Muestra código de error'],
  generico: ['Falla de fábrica', 'No enciende', 'No funciona correctamente'],
};
export function fallasComunes(tipoOrden, plantilla) {
  if (tipoOrden === 'MANTENIMIENTO') return ['Preventivo', 'Correctivo'];
  const mapa = tipoOrden === 'GARANTIA' ? FALLAS_GARANTIA : FALLAS_REPARACION;
  return mapa[plantilla] || mapa.generico;
}

export const ACCESORIOS_COMUNES = ['Cargador', 'Cable', 'Funda / estuche', 'Chip (SIM)', 'Memoria', 'Batería', 'Caja', 'Mouse', 'Control remoto'];

// "No enciende, No carga. El cliente indica que se cayó" — texto que se guarda.
export function componerTexto(elegidos, detalle, prefijo = '') {
  const base = elegidos.length ? `${prefijo}${elegidos.join(', ')}` : '';
  const extra = String(detalle || '').trim();
  if (base && extra) return `${base}. ${extra}`;
  return base || extra;
}

// Plazos rápidos para la fecha estimada de entrega.
export const PLAZOS_ENTREGA = [
  { dias: 0, label: 'Hoy' },
  { dias: 1, label: '1 día' },
  { dias: 2, label: '2 días' },
  { dias: 3, label: '3 días' },
  { dias: 7, label: '1 semana' },
];

const dos = (n) => String(n).padStart(2, '0');
export function fechaLocalISO(d = new Date()) {
  return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`;
}
export function horaLocal(d = new Date()) {
  return `${dos(d.getHours())}:${dos(d.getMinutes())}`;
}
export function sumarDiasISO(dias, desde = new Date()) {
  const d = new Date(desde);
  d.setDate(d.getDate() + Number(dias || 0));
  return fechaLocalISO(d);
}
// Fecha (aaaa-mm-dd) + hora (hh:mm) locales → ISO para el servidor.
export function combinarFechaHora(fechaTxt, horaTxt) {
  if (!fechaTxt) return null;
  const d = new Date(`${fechaTxt}T${horaTxt || '12:00'}`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

// ─── Consulta pública del estado de la orden (fase 5) ───────────────────────

// Enlace que va en el QR de la orden impresa y en el WhatsApp. Lleva el slug
// del tenant si la instalación es multiempresa (igual que el menú y los
// comprobantes públicos).
export function urlConsultaOrden(codigo, origen = typeof window !== 'undefined' ? window.location.origin : '', slug = null) {
  if (!codigo) return '';
  const s = slug ?? (typeof localStorage !== 'undefined' ? localStorage.getItem('aela_tenant_slug') : null);
  return `${origen}/estado-orden/${s ? `${encodeURIComponent(s)}/` : ''}${encodeURIComponent(codigo)}`;
}

// ─── WhatsApp ────────────────────────────────────────────────────────────────

// Número para wa.me: 0991234567 → 593991234567.
export function numeroWhatsApp(telefono) {
  const tel = String(telefono || '').replace(/\D/g, '');
  if (!tel) return '';
  if (tel.startsWith('593')) return tel;
  if (tel.startsWith('0')) return `593${tel.slice(1)}`;
  if (tel.length === 9 && tel.startsWith('9')) return `593${tel}`;
  return tel;
}

export const MOTIVOS_WHATSAPP = {
  recibido: 'Orden de ingreso (equipo recibido)',
  hallazgo: 'Hallazgo en la revisión',
  presupuesto: 'Presupuesto',
  repuesto: 'Espera de repuesto',
  listo: 'Listo para retirar',
  libre: 'Mensaje libre',
};

// Orden de ingreso completa, para enviarla por WhatsApp al recibir el equipo.
function resumenOrdenIngreso(orden) {
  const eq = orden.equipo || {};
  const equipoTxt = descripcionEquipo(eq);
  return [
    `*Orden de servicio N.° ${String(orden.numero).padStart(9, '0')}*`,
    `• Recibido: ${fecha(orden.recibidoEn || orden.createdAt, true)}`,
    `• Equipo: ${equipoTxt}`,
    `• ${identificadoresTexto(eq) || 'Sin serie'}`,
    `• Motivo: ${orden.fallaReportada || '—'}`,
    `• Accesorios: ${orden.accesoriosRecibidos || 'Ninguno'}`,
    orden.estadoFisico ? `• Estado físico: ${orden.estadoFisico}` : null,
    orden.fechaPromesa ? `• Entrega estimada: ${fecha(orden.fechaPromesa, true)}` : null,
    orden.presupuesto ? `• Valor estimado: ${dinero(orden.presupuesto)}` : null,
    `• Código de consulta: ${orden.codigoConsulta || '—'}`,
  ].filter(Boolean).join('\n');
}

// `orden.urlConsulta`: enlace a la página pública del estado (si está activa).
export function mensajeWhatsApp(orden, motivo, extra = '') {
  const texto = mensajeWhatsAppBase(orden, motivo, extra);
  if (!orden.urlConsulta || motivo === 'libre') return texto;
  if (motivo === 'recibido') return `${texto}\n\nVea el estado de su reparación y su orden (para imprimir) aquí:\n${orden.urlConsulta}`;
  // 2026-12-20: el cliente aprueba o rechaza el presupuesto en el enlace.
  if (motivo === 'presupuesto') return `${texto}\n\nVea el detalle y apruébelo o recházelo aquí:\n${orden.urlConsulta}`;
  return `${texto}\n\nEstado de su orden: ${orden.urlConsulta}`;
}

function mensajeWhatsAppBase(orden, motivo, extra = '') {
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

// ─── Presupuesto detallado (2026-12-20) ─────────────────────────────────────
// Antes el WhatsApp de "presupuesto" llevaba solo el diagnóstico y un total.
// Ahora detalla cada servicio y repuesto, el IVA, el total, lo que está por
// confirmar y el anticipo ya recibido; y se puede imprimir o guardar en PDF.
export const DIAS_VALIDEZ_PRESUPUESTO = 15;

export function lineasPresupuesto(orden) {
  const items = (Array.isArray(orden?.items) ? orden.items : []).filter((it) => Number(it.cantidad) > 0);
  const lineas = items.map((it) => {
    const base = (Number(it.cantidad) || 0) * (Number(it.precioUnitario) || 0);
    return {
      tipo: it.tipo === 'REPUESTO' ? 'Repuesto' : 'Servicio',
      descripcion: it.descripcion,
      cantidad: Number(it.cantidad) || 0,
      precioUnitario: Number(it.precioUnitario) || 0,
      ivaPorcentaje: Number(it.ivaPorcentaje) || 0,
      total: Math.round(base * 100) / 100,
      porCotizar: Boolean(it.porCotizar),
    };
  });
  const subtotal = lineas.reduce((s, l) => s + l.total, 0);
  const iva = lineas.reduce((s, l) => s + l.total * (l.ivaPorcentaje / 100), 0);
  const r2 = (n) => Math.round(n * 100) / 100;
  const total = lineas.length ? r2(subtotal + iva) : r2(Number(orden?.presupuesto) || 0);
  const anticipo = r2(Number(orden?.anticipos?.saldo) || 0);
  return {
    lineas, subtotal: r2(subtotal), iva: r2(iva), total,
    anticipo, saldo: r2(Math.max(0, total - anticipo)),
    hayPorCotizar: lineas.some((l) => l.porCotizar),
  };
}

export function textoPresupuesto(orden) {
  const p = lineasPresupuesto(orden);
  const partes = [];
  if (orden.diagnostico) partes.push(`Diagnóstico: ${orden.diagnostico}`);
  if (p.lineas.length) {
    partes.push(`PRESUPUESTO (orden N.° ${orden.numero}):`);
    for (const l of p.lineas) {
      partes.push(`• ${l.descripcion}${l.cantidad !== 1 ? ` × ${l.cantidad}` : ''}: ${dinero(l.total)}${l.porCotizar ? ' (*)' : ''}`);
    }
    partes.push(`Subtotal ${dinero(p.subtotal)} · IVA ${dinero(p.iva)}`);
    partes.push(`TOTAL: ${dinero(p.total)}`);
  } else {
    partes.push(`Presupuesto: ${dinero(p.total)}`);
  }
  if (p.anticipo > 0) partes.push(`Anticipo recibido: ${dinero(p.anticipo)} · saldo a pagar: ${dinero(p.saldo)}`);
  if (p.hayPorCotizar) partes.push('(*) Precio por confirmar: le avisaremos el valor final del repuesto.');
  partes.push(`Presupuesto válido por ${DIAS_VALIDEZ_PRESUPUESTO} días.`);
  return partes.join('\n');
}

export function imprimirPresupuesto(orden) {
  const emp = orden.empresa || {};
  const cli = orden.cliente || {};
  const p = lineasPresupuesto(orden);
  const filas = p.lineas.map((l) => `<tr><td>${esc(l.tipo)}</td><td>${esc(l.descripcion)}${l.porCotizar ? ' <b>(*)</b>' : ''}</td><td class="n">${esc(String(l.cantidad))}</td><td class="n">${esc(dinero(l.precioUnitario))}</td><td class="n">${esc(String(l.ivaPorcentaje))}%</td><td class="n">${esc(dinero(l.total))}</td></tr>`).join('');
  const emitido = new Date();
  const vence = new Date(emitido.getTime() + DIAS_VALIDEZ_PRESUPUESTO * 86400000);
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Presupuesto — orden ${esc(orden.numero)}</title>
  <style>@page { size: A4 portrait; margin: 14mm; }
    * { box-sizing: border-box; } body { font-family: Arial, sans-serif; font-size: 12px; color: #111; margin: 0; }
    header { display: flex; justify-content: space-between; gap: 12px; border-bottom: 2px solid #1e3a8a; padding-bottom: 6px; }
    h1 { font-size: 17px; margin: 0 0 3px; color: #1e3a8a; } header div { line-height: 1.35; }
    .num { text-align: right; } .num strong { font-size: 18px; display: block; color: #b91c1c; }
    h2 { font-size: 13px; margin: 14px 0 6px; color: #1e3a8a; }
    table { width: 100%; border-collapse: collapse; } th, td { border: 1px solid #c7d2fe; padding: 4px 6px; text-align: left; vertical-align: top; }
    th { background: #eef2ff; } td.n, th.n { text-align: right; white-space: nowrap; }
    .datos th { width: 130px; } .totales { width: 46%; margin-left: auto; margin-top: 8px; } .totales td { font-weight: bold; }
    .nota { margin-top: 10px; font-size: 11px; color: #333; } .firmas { display: flex; gap: 40px; margin-top: 48px; }
    .firmas div { flex: 1; border-top: 1px solid #333; padding-top: 4px; text-align: center; }
    @media screen { body { background: #e5e7eb; } .hoja { background: #fff; width: 210mm; min-height: 270mm; margin: 10px auto; padding: 14mm; box-shadow: 0 1px 4px rgba(0,0,0,.2); } }</style></head>
  <body><div class="hoja">
    <header>
      ${encabezadoEmpresa(emp, orden.whatsappEmpresa)}
      <div class="num"><div>PRESUPUESTO DE SERVICIO TÉCNICO</div><strong>Orden N.° ${esc(String(orden.numero).padStart(9, '0'))}</strong>
        <div>Emitido: ${esc(fecha(emitido))} · válido hasta ${esc(fecha(vence))}</div></div>
    </header>
    <h2>Cliente y equipo</h2>
    <table class="datos">
      <tr><th>Cliente</th><td>${esc(cli.razonSocial || '')}</td><th>Cédula / RUC</th><td>${esc(cli.identificacion || '')}</td></tr>
      <tr><th>Equipo</th><td>${esc(equipoMarcaModelo(orden.equipo || {}))}</td><th>Serie / IMEI</th><td>${esc(identificadoresTexto(orden.equipo || {}))}</td></tr>
      <tr><th>Falla reportada</th><td colspan="3">${esc(orden.fallaReportada || '')}</td></tr>
      ${orden.diagnostico ? `<tr><th>Diagnóstico</th><td colspan="3">${esc(orden.diagnostico)}</td></tr>` : ''}
    </table>
    <h2>Detalle</h2>
    ${p.lineas.length ? `<table><thead><tr><th>Tipo</th><th>Descripción</th><th class="n">Cant.</th><th class="n">Precio</th><th class="n">IVA</th><th class="n">Total</th></tr></thead><tbody>${filas}</tbody></table>` : `<p>Valor estimado del servicio: <b>${esc(dinero(p.total))}</b></p>`}
    <table class="totales">
      ${p.lineas.length ? `<tr><td>Subtotal</td><td class="n">${esc(dinero(p.subtotal))}</td></tr><tr><td>IVA</td><td class="n">${esc(dinero(p.iva))}</td></tr>` : ''}
      <tr><td>TOTAL</td><td class="n">${esc(dinero(p.total))}</td></tr>
      ${p.anticipo > 0 ? `<tr><td>Anticipo recibido</td><td class="n">− ${esc(dinero(p.anticipo))}</td></tr><tr><td>Saldo a pagar al retirar</td><td class="n">${esc(dinero(p.saldo))}</td></tr>` : ''}
    </table>
    <div class="nota">
      ${p.hayPorCotizar ? '<p><b>(*) Precio por confirmar:</b> el valor final de ese repuesto se le comunicará antes de instalarlo.</p>' : ''}
      <p>Presupuesto válido por ${DIAS_VALIDEZ_PRESUPUESTO} días. Los valores incluyen el IVA indicado.${orden.garantiaServicioDias ? ` Garantía del servicio: ${esc(String(orden.garantiaServicioDias))} días desde la entrega.` : ''}</p>
    </div>
    <div class="firmas"><div>Acepto el presupuesto — ${esc(cli.razonSocial || 'Cliente')}</div><div>${esc(emp.nombreComercial || emp.razonSocial || '')}</div></div>
  </div><script>window.onload = () => { window.print(); };</script></body></html>`;
  return abrirImpresion(html);
}

// Recordatorio de mantenimiento preventivo (fase 5).
export function mensajeMantenimiento(equipo, negocio) {
  const nombre = (equipo.cliente?.razonSocial || '').split(' ')[0] || '';
  const cuando = new Date(equipo.proximoMantenimiento) < new Date() ? 'ya le corresponde' : `le corresponde el ${fecha(equipo.proximoMantenimiento)}`;
  return `Hola ${nombre}, le saluda ${negocio}. Le recordamos que a su ${descripcionEquipo(equipo)} ${cuando} el mantenimiento preventivo. ¿Desea agendar una cita? Quedamos atentos.`;
}

export function enlaceWhatsAppTexto(telefono, texto) {
  const numero = numeroWhatsApp(telefono);
  if (!numero) return null;
  return `https://wa.me/${numero}?text=${encodeURIComponent(texto)}`;
}

// Texto para avisar al cliente por WhatsApp (lo envía el usuario).
export function enlaceWhatsApp(orden, tipoAviso) {
  return enlaceWhatsAppTexto(orden?.cliente?.telefono, mensajeWhatsApp(orden, tipoAviso));
}

// ─── Impresión ───────────────────────────────────────────────────────────────

function abrirImpresion(html) {
  const w = window.open('', '_blank');
  if (!w) return false;
  w.document.open();
  w.document.write(html);
  w.document.close();
  return true;
}

const ESTILO_IMPRESION = `
    body { font-family: Arial, sans-serif; font-size: 12px; color: #111; margin: 16px; }
    .copia { border: 1px solid #999; padding: 12px; margin-bottom: 18px; page-break-inside: avoid; }
    header { display: flex; justify-content: space-between; gap: 12px; border-bottom: 2px solid #1e3a8a; padding-bottom: 6px; }
    h1 { font-size: 17px; margin: 0 0 4px; color: #1e3a8a; }
    .num { text-align: right; } .num strong { font-size: 18px; display: block; color: #b91c1c; } .cod { font-family: monospace; }
    .titulo-copia { font-weight: bold; text-transform: uppercase; font-size: 11px; color: #555; margin: 6px 0; }
    table { width: 100%; border-collapse: collapse; margin-top: 6px; }
    th { text-align: left; width: 130px; background: #eef2ff; } th, td { border: 1px solid #c7d2fe; padding: 5px 6px; vertical-align: top; }
    .nota { margin-top: 8px; padding: 6px 8px; border: 1px solid #1e3a8a; font-size: 11px; }
    .terminos { font-size: 10px; color: #333; margin: 8px 0 0; padding-left: 16px; }
    .firmas { display: flex; justify-content: space-between; margin-top: 36px; gap: 24px; }
    .firmas div { flex: 1; border-top: 1px solid #333; padding-top: 4px; text-align: center; }
    .cuerpo { display: flex; gap: 10px; align-items: stretch; }
    .cuerpo table { flex: 1; }
    .qr { width: 128px; flex: none; margin-top: 6px; border: 1px solid #c7d2fe; padding: 6px; text-align: center; font-size: 9.5px; color: #1e3a8a; display: flex; flex-direction: column; justify-content: center; }
    .qr img { width: 112px; height: 112px; display: block; margin: 0 auto 4px; }
    .qr .cod { font-size: 10px; color: #111; margin-top: 3px; word-break: break-all; }
    .fotos { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-top: 8px; }
    .fotos figure { margin: 0; border: 1px solid #ccc; padding: 4px; page-break-inside: avoid; }
    .fotos img { width: 100%; height: 180px; object-fit: contain; background: #f8f8f8; }
    .fotos figcaption { font-size: 10px; color: #444; margin-top: 2px; }
    h2 { font-size: 13px; margin: 14px 0 4px; color: #1e3a8a; }
    @media print { body { margin: 0; } }`;

function encabezadoEmpresa(emp, whatsapp) {
  return `
        <div>
          <h1>${esc(emp.nombreComercial || emp.razonSocial || '')}</h1>
          <div>${esc(emp.razonSocial || '')}${emp.ruc ? ` · RUC ${esc(emp.ruc)}` : ''}</div>
          <div>${esc(emp.direccion || '')}${emp.telefono ? ` · Tel. ${esc(emp.telefono)}` : ''}${whatsapp ? ` · WhatsApp ${esc(whatsapp)}` : ''}</div>
        </div>`;
}

// Comprobante de recepción del taller (para imprimir o guardar en PDF desde
// el diálogo de impresión del navegador). Dos copias: cliente y taller.
// Mismos datos que la orden de mantenimiento en papel: fecha, nombre, cédula,
// teléfono, equipo, serie, motivo, técnico, costo del servicio y del hardware.
// `qr` (fase 5): { qr: dataURL, url } de la página pública del estado; va a
// la derecha de los datos en la copia del cliente.
// Formato (2026-12-19), opción equiposOpciones.formatoOrdenImpresa:
//   'A4_MEDIA' (por defecto): una hoja A4 con las dos copias, cada una en
//              media hoja (tamaño A5) con línea de corte;
//   'A5':      cada copia en su propia hoja A5 horizontal;
//   'A5_DOBLE' (2026-12-20): una hoja A5 vertical con las dos copias, cada
//              una en media hoja A5 (tamaño A6) con letra compacta. Ahorra
//              la mitad del papel.
// El formato se puede cambiar al imprimir (segundo parámetro), sin tocar la
// configuración.
export const FORMATOS_ORDEN = {
  A4_MEDIA: 'A4: las dos copias en una hoja (media hoja cada una)',
  A5: 'A5: cada copia en su propia hoja A5',
  A5_DOBLE: 'A5: las dos copias en una sola hoja A5 (compacta)',
};

export function formatoOrdenValido(formato) {
  return Object.prototype.hasOwnProperty.call(FORMATOS_ORDEN, formato) ? formato : 'A4_MEDIA';
}

const PAGINA_ORDEN = {
  A4_MEDIA: { clase: 'a4', page: '@page { size: A4 portrait; margin: 0; }' },
  A5: { clase: 'a5', page: '@page { size: A5 landscape; margin: 0; }' },
  A5_DOBLE: { clase: 'a5d', page: '@page { size: A5 portrait; margin: 0; }' },
};

const ESTILO_ORDEN = `
    * { box-sizing: border-box; }
    body { font-family: Arial, sans-serif; font-size: 11.5px; color: #111; margin: 0; }
    .copia { height: 148.5mm; width: 210mm; padding: 6mm 9mm 5mm; overflow: hidden; display: flex; flex-direction: column; position: relative; }
    .a4 .copia + .copia { border-top: 1px dashed #888; }
    .a4 .copia + .copia::before { content: '✂'; position: absolute; top: -8px; left: 4mm; font-size: 12px; color: #888; background: #fff; }
    .a5 .copia { height: 147.5mm; page-break-after: always; } /* A5 horizontal = 210 x 148 mm */
    .a5 .copia:last-child { page-break-after: auto; }
    header { display: flex; justify-content: space-between; gap: 10px; border-bottom: 2px solid #1e3a8a; padding-bottom: 4px; }
    h1 { font-size: 16px; margin: 0 0 2px; color: #1e3a8a; }
    header div { line-height: 1.3; }
    .num { text-align: right; white-space: nowrap; } .num strong { font-size: 17px; display: block; color: #b91c1c; } .cod { font-family: monospace; }
    .titulo-copia { font-weight: bold; text-transform: uppercase; font-size: 10px; color: #555; margin: 5px 0 3px; }
    .cuerpo { display: flex; gap: 8px; align-items: stretch; }
    .cuerpo table { flex: 1; }
    table { width: 100%; border-collapse: collapse; }
    th { text-align: left; width: 104px; background: #eef2ff; font-size: 11px; } th, td { border: 1px solid #c7d2fe; padding: 3px 6px; vertical-align: top; }
    td { word-break: break-word; }
    .qr { width: 112px; flex: none; border: 1px solid #c7d2fe; padding: 4px; text-align: center; font-size: 8px; color: #1e3a8a; display: flex; flex-direction: column; justify-content: center; }
    .qr img { width: 98px; height: 98px; display: block; margin: 0 auto 3px; }
    .qr .cod { font-size: 9.5px; color: #111; margin-top: 2px; word-break: break-all; }
    .nota { margin-top: 5px; padding: 3px 6px; border: 1px solid #1e3a8a; font-size: 9.5px; }
    .terminos { font-size: 9px; color: #333; margin: 4px 0 0; padding-left: 15px; line-height: 1.3; }
    .firmas { display: flex; justify-content: space-between; margin-top: auto; padding-top: 14px; gap: 24px; }
    .firmas div { flex: 1; border-top: 1px solid #333; padding-top: 3px; text-align: center; }
    /* A5 vertical (148 x 210 mm) con dos copias de 148 x 105 mm (A6). */
    .a5d .copia { width: 148mm; height: 104.5mm; padding: 3mm 4.5mm 2.5mm; font-size: 8.3px; }
    .a5d .copia + .copia { border-top: 1px dashed #888; }
    .a5d .copia + .copia::before { content: '✂'; position: absolute; top: -7px; left: 3mm; font-size: 10px; color: #888; background: #fff; }
    .a5d header { gap: 6px; padding-bottom: 2px; border-bottom-width: 1.5px; }
    .a5d header div { line-height: 1.2; }
    .a5d h1 { font-size: 10.5px; margin: 0; }
    .a5d .num strong { font-size: 11px; }
    .a5d .titulo-copia { font-size: 7px; margin: 2px 0 1.5px; }
    .a5d .cuerpo { gap: 4px; }
    .a5d th { width: 60px; font-size: 7.8px; } .a5d th, .a5d td { padding: 0.6px 3px; }
    .a5d .qr { width: 62px; padding: 2px; font-size: 5.8px; }
    .a5d .qr img { width: 54px; height: 54px; margin-bottom: 1px; }
    .a5d .qr .cod { font-size: 6.5px; }
    .a5d .nota { margin-top: 2px; padding: 1.5px 4px; font-size: 7px; }
    .a5d .terminos { font-size: 6.6px; margin: 2px 0 0; padding-left: 11px; line-height: 1.18; columns: 2; column-gap: 10px; }
    .a5d .firmas { padding-top: 9px; gap: 14px; font-size: 7px; }
    @media screen { body { background: #e5e7eb; } .hoja { background: #fff; width: 210mm; margin: 10px auto; box-shadow: 0 1px 4px rgba(0,0,0,.2); } .hoja.a5d { width: 148mm; } }`;

// Texto de la fila "Equipo": solo marca y modelo (sin el tipo); si no hay
// ninguno de los dos, el tipo.
export function equipoMarcaModelo(eq) {
  return descripcionEquipo(eq);
}

export function imprimirComprobanteRecepcion(orden, qr = null, formatoElegido = null) {
  const emp = orden.empresa || {};
  const cli = orden.cliente || {};
  const eq = orden.equipo || {};
  const t = orden.totales || {};
  const formato = formatoOrdenValido(formatoElegido || orden.formatoOrdenImpresa);
  const terminos = String(orden.terminosRecepcion || '').split('\n').filter((l) => l.trim());
  const valor = (n) => (Number(n) > 0 ? dinero(n) : '');
  const bloqueQr = qr?.qr ? `
        <aside class="qr">
          <img src="${esc(qr.qr)}" alt="QR">
          <div><b>Escanee para ver el estado de su reparación</b></div>
          <div class="cod">${esc(orden.codigoConsulta || '')}</div>
        </aside>` : '';
  const copia = (titulo, conQr = false) => `
    <section class="copia">
      <header>
        ${encabezadoEmpresa(emp, orden.whatsappEmpresa)}
        <div class="num">
          <div>ORDEN DE SERVICIO TÉCNICO</div>
          <strong>N.° ${esc(String(orden.numero).padStart(9, '0'))}</strong>
          <div class="cod">Código de consulta: ${esc(orden.codigoConsulta || '')}</div>
        </div>
      </header>
      <p class="titulo-copia">${esc(titulo)} · ${esc(TIPOS_ORDEN[orden.tipo] || orden.tipo)}</p>
      <div class="cuerpo">
      <table>
        <tr><th>Fecha y hora</th><td>${esc(fecha(orden.recibidoEn || orden.createdAt, true))}</td><th>Entrega estimada</th><td>${esc(orden.fechaPromesa ? fecha(orden.fechaPromesa, true) : '')}</td></tr>
        <tr><th>Nombre</th><td colspan="3">${esc(cli.razonSocial)}</td></tr>
        <tr><th>Cédula / RUC</th><td>${esc(cli.identificacion)}</td><th>Teléfono</th><td>${esc(cli.telefono || '')}</td></tr>
        <tr><th>Equipo</th><td colspan="3">${esc(equipoMarcaModelo(eq))}</td></tr>
        <tr><th>Serie / IMEI</th><td colspan="3">${esc(identificadoresTexto(eq))}</td></tr>
        <tr><th>Motivo</th><td colspan="3">${esc(orden.fallaReportada)}</td></tr>
        <tr><th>Accesorios</th><td colspan="3">${esc(orden.accesoriosRecibidos || 'Ninguno')}</td></tr>
        <tr><th>Estado físico</th><td colspan="3">${esc(orden.estadoFisico || '—')}</td></tr>
        <tr><th>Técnico</th><td colspan="3">${esc(orden.tecnicoNombre || '')}</td></tr>
        <tr><th>Costo servicio</th><td>${esc(valor(t.manoObra))}</td><th>Costo hardware</th><td>${esc(valor(t.repuestos))}</td></tr>
        ${orden.presupuesto ? `<tr><th>Valor estimado</th><td colspan="3">${esc(dinero(orden.presupuesto))}</td></tr>` : ''}
        ${orden.anticipos?.total > 0 ? `<tr><th>Anticipo recibido</th><td colspan="3">${esc(dinero(orden.anticipos.total))} (${esc(orden.anticipos.lista.filter((x) => !x.anulado).map((x) => x.numero).join(', '))}) — se descuenta al retirar</td></tr>` : ''}
      </table>${conQr ? bloqueQr : ''}
      </div>
      ${orden.diasAbandono ? `<div class="nota"><b>NOTA:</b> Pasados ${esc(orden.diasAbandono)} días de permanencia del equipo en el departamento técnico después del aviso de "listo", la empresa no se responsabiliza.</div>` : ''}
      ${terminos.length ? `<ol class="terminos">${terminos.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>` : ''}
      <div class="firmas"><div>Firma del cliente</div><div>Recibido por: ${esc(orden.recibidoPorNombre || '')}</div></div>
    </section>`;
  const { clase, page } = PAGINA_ORDEN[formato];
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Orden ${esc(orden.numero)}</title>
  <style>${page}${ESTILO_ORDEN}</style></head><body><div class="hoja ${clase}">${copia('Copia del cliente', true)}${copia('Copia del taller')}</div>
  <script>window.onload = () => { window.print(); };</script></body></html>`;
  return abrirImpresion(html);
}

// ─── Etiqueta adhesiva del equipo (2026-12-19) ──────────────────────────────
// Para pegar en el equipo (sobre todo los que no tienen serie): código grande,
// código de barras Code 128 (lo lee el lector o la cámara en «Buscar») y el
// número de orden y el cliente. Tamaños comunes de rollos de etiquetas.
export const TAMANOS_ETIQUETA = {
  '50x25': { ancho: 50, alto: 25, label: '50 × 25 mm' },
  '60x40': { ancho: 60, alto: 40, label: '60 × 40 mm' },
  '80x50': { ancho: 80, alto: 50, label: '80 × 50 mm' },
  '100x50': { ancho: 100, alto: 50, label: '100 × 50 mm' },
};

export function htmlEtiquetaEquipo({ codigo, empresa = '', lineas = [] }, { tamano = '50x25', copias = 1 } = {}) {
  const t = TAMANOS_ETIQUETA[tamano] || TAMANOS_ETIQUETA['50x25'];
  const pequena = t.alto <= 25;
  let barras = '';
  try { barras = svgCode128(codigo); } catch { barras = ''; }
  const n = Math.min(50, Math.max(1, parseInt(copias, 10) || 1));
  const una = `
    <section class="et">
      ${empresa ? `<div class="emp">${esc(empresa)}</div>` : ''}
      ${barras ? `<div class="barras">${barras}</div>` : ''}
      <div class="cod">${esc(codigo)}</div>
      ${lineas.filter(Boolean).slice(0, pequena ? 1 : 3).map((l) => `<div class="lin">${esc(l)}</div>`).join('')}
    </section>`;
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Etiqueta ${esc(codigo)}</title>
  <style>
    @page { size: ${t.ancho}mm ${t.alto}mm; margin: 0; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: Arial, sans-serif; color: #000; }
    .et { width: ${t.ancho}mm; height: ${t.alto}mm; padding: ${pequena ? '1.2mm 2mm' : '2mm 3mm'}; overflow: hidden; display: flex; flex-direction: column; justify-content: center; align-items: center; text-align: center; page-break-after: always; }
    .et:last-child { page-break-after: auto; }
    .emp { font-size: ${pequena ? 5.5 : 7}pt; font-weight: bold; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
    .barras { width: 100%; height: ${pequena ? 8 : Math.round(t.alto * 0.32)}mm; margin: 0.6mm 0; }
    .barras svg { width: 100%; height: 100%; fill: #000; }
    .cod { font-family: 'Courier New', monospace; font-weight: bold; font-size: ${pequena ? 9 : 12}pt; letter-spacing: 0.5px; line-height: 1.1; }
    .lin { font-size: ${pequena ? 5.5 : 7}pt; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
    @media screen { body { background: #e5e7eb; padding: 10px; } .et { background: #fff; margin: 0 auto 8px; outline: 1px dashed #999; } }
  </style></head><body>${una.repeat(n)}
  <script>window.onload = () => { window.print(); };</script></body></html>`;
}

export function imprimirEtiquetaEquipo(datos, opciones) {
  return abrirImpresion(htmlEtiquetaEquipo(datos, opciones));
}

// Informe técnico de garantía para el importador o distribuidor: datos de la
// compra al proveedor y de la venta, falla, diagnóstico y fotos.
// `fotos`: [{ src (dataURL), etapa, descripcion }].
export function imprimirInformeGarantia(orden, fotos = []) {
  const emp = orden.empresa || {};
  const cli = orden.cliente || {};
  const eq = orden.equipo || {};
  const compra = orden.compraEquipo;
  const venta = orden.ventaEquipo;
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Informe de garantía — orden ${esc(orden.numero)}</title>
  <style>${ESTILO_IMPRESION}</style></head><body>
    <header>
      ${encabezadoEmpresa(emp, orden.whatsappEmpresa)}
      <div class="num">
        <div>INFORME TÉCNICO DE GARANTÍA</div>
        <strong>Orden N.° ${esc(String(orden.numero).padStart(9, '0'))}</strong>
        <div>${esc(fecha(new Date(), true))}</div>
      </div>
    </header>
    <h2>Para</h2>
    <table>
      <tr><th>Proveedor / importador</th><td>${esc(compra?.proveedor || '')}${compra?.rucProveedor ? ` — RUC ${esc(compra.rucProveedor)}` : ''}</td></tr>
      <tr><th>Factura de compra</th><td>${esc(compra?.numero || '')}${compra?.fecha ? ` del ${esc(fecha(compra.fecha))}` : ''}</td></tr>
    </table>
    <h2>Equipo</h2>
    <table>
      <tr><th>Equipo</th><td>${esc(descripcionEquipo(eq))}</td></tr>
      <tr><th>Serie / IMEI</th><td>${esc(identificadoresTexto(eq))}</td></tr>
      <tr><th>Vendido al cliente</th><td>${esc(cli.razonSocial || '')}${venta?.numero ? ` — ${esc(venta.documentoTipo === 'NOTA_VENTA' ? 'Nota de venta' : 'Factura')} ${esc(venta.numero)}` : ''}${venta?.fecha ? ` del ${esc(fecha(venta.fecha))}` : ''}</td></tr>
      <tr><th>Garantía</th><td>${esc(orden.garantiaEquipo?.texto || '')}</td></tr>
    </table>
    <h2>Revisión técnica</h2>
    <table>
      <tr><th>Recibido</th><td>${esc(fecha(orden.recibidoEn || orden.createdAt, true))}</td></tr>
      <tr><th>Falla reportada</th><td>${esc(orden.fallaReportada)}</td></tr>
      <tr><th>Diagnóstico</th><td>${esc(orden.diagnostico || '')}</td></tr>
      <tr><th>Estado físico</th><td>${esc(orden.estadoFisico || '')}</td></tr>
      <tr><th>Accesorios</th><td>${esc(orden.accesoriosRecibidos || '')}</td></tr>
      <tr><th>Técnico</th><td>${esc(orden.tecnicoNombre || '')}</td></tr>
    </table>
    <p>Solicitamos el cambio o la reparación del equipo por garantía de fábrica. El equipo no presenta golpes, humedad ni manipulación de terceros, salvo lo indicado en el estado físico y en las fotos.</p>
    ${fotos.length ? `<h2>Fotos</h2><div class="fotos">${fotos.map((f) => `<figure><img src="${f.src}" alt=""><figcaption>${esc(ETAPAS_FOTO[f.etapa] || f.etapa || '')}${f.descripcion ? ` — ${esc(f.descripcion)}` : ''}</figcaption></figure>`).join('')}</div>` : ''}
    <div class="firmas"><div>Técnico: ${esc(orden.tecnicoNombre || '')}</div><div>${esc(emp.nombreComercial || emp.razonSocial || '')}</div></div>
    <script>window.onload = () => { setTimeout(() => window.print(), 300); };</script>
  </body></html>`;
  return abrirImpresion(html);
}

export const ETAPAS_FOTO = {
  RECEPCION: 'Al recibir',
  REVISION: 'En la revisión',
  REPARACION: 'Reparación',
  ENTREGA: 'Al entregar',
};

// Reduce una foto antes de subirla (≈1600 px, JPEG): una foto de celular de
// 4 MB queda en unos 300 KB.
export async function reducirFoto(archivo, lado = 1600, calidad = 0.82) {
  if (!archivo?.type?.startsWith('image/')) return archivo;
  try {
    const bmp = await createImageBitmap(archivo);
    const escala = Math.min(1, lado / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * escala);
    canvas.height = Math.round(bmp.height * escala);
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close?.();
    const blob = await new Promise((ok) => canvas.toBlob(ok, 'image/jpeg', calidad));
    if (!blob || blob.size >= archivo.size) return archivo;
    const nombre = String(archivo.name || 'foto').replace(/\.[^.]+$/, '') + '.jpg';
    return new File([blob], nombre, { type: 'image/jpeg' });
  } catch {
    return archivo;
  }
}

// Dígito verificador del IMEI (Luhn) — misma regla que el backend.
export function imeiValido(valor) {
  const s = String(valor || '').replace(/\D/g, '');
  if (s.length !== 15) return false;
  let suma = 0;
  for (let i = 0; i < 15; i++) {
    let d = Number(s[i]);
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    suma += d;
  }
  return suma % 10 === 0;
}
