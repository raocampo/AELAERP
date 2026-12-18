// Utilidades compartidas del módulo Equipos y Servicio Técnico.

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
  CLAVE_CONSULTADA: 'Clave de desbloqueo consultada',
  CAMBIO_PROPIETARIO: 'Cambio de propietario',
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

export function identificadoresTexto(eq) {
  const ids = eq?.identificadores && typeof eq.identificadores === 'object' ? eq.identificadores : {};
  const defs = Array.isArray(eq?.tipo?.identificadores) ? eq.tipo.identificadores : [];
  const etiqueta = (clave) => defs.find((d) => d.clave === clave)?.etiqueta || clave.toUpperCase();
  const lista = Object.entries(ids).map(([k, v]) => `${etiqueta(k)}: ${v}`);
  return lista.length ? lista.join(' · ') : (eq?.identificadorPrincipal || '');
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Comprobante de recepción del taller (para imprimir o guardar en PDF desde
// el diálogo de impresión del navegador). Dos copias: cliente y taller.
export function imprimirComprobanteRecepcion(orden) {
  const emp = orden.empresa || {};
  const cli = orden.cliente || {};
  const eq = orden.equipo || {};
  const terminos = String(orden.terminosRecepcion || '').split('\n').filter((l) => l.trim());
  const copia = (titulo) => `
    <section class="copia">
      <header>
        <div>
          <h1>${esc(emp.nombreComercial || emp.razonSocial || '')}</h1>
          <div>${esc(emp.razonSocial || '')}${emp.ruc ? ` · RUC ${esc(emp.ruc)}` : ''}</div>
          <div>${esc(emp.direccion || '')}${emp.telefono ? ` · Tel. ${esc(emp.telefono)}` : ''}</div>
        </div>
        <div class="num">
          <div>ORDEN DE SERVICIO</div>
          <strong>N.° ${esc(String(orden.numero).padStart(6, '0'))}</strong>
          <div>${esc(fecha(orden.createdAt, true))}</div>
          <div class="cod">Código: ${esc(orden.codigoConsulta || '')}</div>
        </div>
      </header>
      <p class="titulo-copia">${esc(titulo)}</p>
      <table>
        <tr><th>Cliente</th><td>${esc(cli.razonSocial)} — ${esc(cli.identificacion)}</td><th>Teléfono</th><td>${esc(cli.telefono || '')}</td></tr>
        <tr><th>Equipo</th><td>${esc(descripcionEquipo(eq))}</td><th>Tipo</th><td>${esc(TIPOS_ORDEN[orden.tipo] || orden.tipo)}</td></tr>
        <tr><th>Identificación</th><td colspan="3">${esc(identificadoresTexto(eq))}</td></tr>
        <tr><th>Falla reportada</th><td colspan="3">${esc(orden.fallaReportada)}</td></tr>
        <tr><th>Accesorios</th><td colspan="3">${esc(orden.accesoriosRecibidos || 'Ninguno')}</td></tr>
        <tr><th>Estado físico</th><td colspan="3">${esc(orden.estadoFisico || '—')}</td></tr>
        ${orden.fechaPromesa ? `<tr><th>Fecha estimada</th><td colspan="3">${esc(fecha(orden.fechaPromesa))}</td></tr>` : ''}
        ${orden.presupuesto ? `<tr><th>Presupuesto</th><td colspan="3">${esc(dinero(orden.presupuesto))}</td></tr>` : ''}
      </table>
      ${terminos.length ? `<ol class="terminos">${terminos.map((t) => `<li>${esc(t)}</li>`).join('')}</ol>` : ''}
      <div class="firmas"><div>Firma del cliente</div><div>Recibido por: ${esc(orden.recibidoPorNombre || '')}</div></div>
    </section>`;
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Orden ${esc(orden.numero)}</title>
  <style>
    body { font-family: Arial, sans-serif; font-size: 12px; color: #111; margin: 16px; }
    .copia { border: 1px solid #999; padding: 12px; margin-bottom: 18px; page-break-inside: avoid; }
    header { display: flex; justify-content: space-between; gap: 12px; }
    h1 { font-size: 16px; margin: 0 0 4px; }
    .num { text-align: right; } .num strong { font-size: 16px; display: block; } .cod { font-family: monospace; }
    .titulo-copia { font-weight: bold; text-transform: uppercase; font-size: 11px; color: #555; margin: 6px 0; }
    table { width: 100%; border-collapse: collapse; margin-top: 6px; }
    th { text-align: left; width: 110px; background: #f2f2f2; } th, td { border: 1px solid #ccc; padding: 4px 6px; vertical-align: top; }
    .terminos { font-size: 10px; color: #333; margin: 8px 0 0; padding-left: 16px; }
    .firmas { display: flex; justify-content: space-between; margin-top: 36px; gap: 24px; }
    .firmas div { flex: 1; border-top: 1px solid #333; padding-top: 4px; text-align: center; }
    @media print { body { margin: 0; } }
  </style></head><body>${copia('Copia del cliente')}${copia('Copia del taller')}
  <script>window.onload = () => { window.print(); };</script></body></html>`;
  const w = window.open('', '_blank');
  if (!w) return false;
  w.document.open();
  w.document.write(html);
  w.document.close();
  return true;
}

// Texto para avisar al cliente por WhatsApp (lo envía el usuario).
export function enlaceWhatsApp(orden, tipoAviso) {
  const tel = String(orden?.cliente?.telefono || '').replace(/\D/g, '');
  if (!tel) return null;
  const numero = tel.startsWith('0') ? `593${tel.slice(1)}` : tel;
  const nombre = (orden.cliente?.razonSocial || '').split(' ')[0] || '';
  const equipo = descripcionEquipo(orden.equipo);
  const negocio = orden.empresa?.nombreComercial || orden.empresa?.razonSocial || '';
  let texto;
  if (tipoAviso === 'presupuesto') {
    texto = `Hola ${nombre}, le saluda ${negocio}. Revisamos su ${equipo} (orden N.° ${orden.numero}). Diagnóstico: ${orden.diagnostico || '—'}. Presupuesto: ${dinero(orden.presupuesto ?? orden.totales?.total)}. ¿Nos autoriza la reparación?`;
  } else if (tipoAviso === 'listo') {
    texto = `Hola ${nombre}, le saluda ${negocio}. Su ${equipo} (orden N.° ${orden.numero}) ya está listo para retirar. Valor a pagar: ${dinero(orden.totales?.total)}.`;
  } else {
    texto = `Hola ${nombre}, le saluda ${negocio}. Recibimos su ${equipo} con la orden N.° ${orden.numero}. Le avisaremos cuando tengamos el diagnóstico.`;
  }
  return `https://wa.me/${numero}?text=${encodeURIComponent(texto)}`;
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
