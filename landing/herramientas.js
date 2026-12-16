// ============================================================
//  AELA ERP Landing — herramientas.js
//  Herramientas SRI gratuitas: RUC, comprobante por clave de acceso,
//  XML a PDF y calculadora de retenciones (backend /api/herramientas).
// ============================================================
(function () {
  'use strict';

  const local = ['localhost', '127.0.0.1'].includes(window.location.hostname);
  const API = (local ? 'http://localhost:5600' : 'https://aelaerp-production.up.railway.app') + '/api/herramientas';

  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const dinero = (v) => '$' + Number(v || 0).toLocaleString('es-EC', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const mensaje = (el, tipo, texto) => { el.innerHTML = `<div class="hz-msg hz-msg-${tipo}">${esc(texto)}</div>`; };
  const fila = (k, v) => (v === null || v === undefined || v === '' ? '' : `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`);
  const siNo = (v) => (v ? 'Sí' : 'No');

  async function pedir(url, opciones) {
    let r;
    try {
      r = await fetch(url, opciones);
    } catch {
      throw new Error('No hay conexión con el servicio. Revise su internet e intente de nuevo.');
    }
    const tipo = r.headers.get('content-type') || '';
    if (!tipo.includes('json')) {
      if (!r.ok) throw new Error('El servicio no respondió correctamente.');
      return { blob: await r.blob(), nombre: (r.headers.get('content-disposition') || '').match(/filename="([^"]+)"/)?.[1] };
    }
    const j = await r.json();
    if (!r.ok || j.ok === false) throw new Error(j.error || 'No se pudo completar la consulta.');
    return j.data;
  }

  function abrirBlob({ blob }) {
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  function descargarBlob({ blob, nombre }, porDefecto) {
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement('a'), { href: url, download: nombre || porDefecto || 'comprobante' });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  function ocupado(form, si) {
    const b = form.querySelector('button[type=submit]');
    if (!b) return;
    if (si) { b.dataset.texto = b.textContent; b.textContent = 'Consultando…'; b.disabled = true; }
    else { b.textContent = b.dataset.texto || b.textContent; b.disabled = false; }
  }

  // ── Pestañas (con #ruc, #clave, #xml, #retenciones en la URL) ──
  const tabs = document.querySelectorAll('.hz-tab');
  const hashes = { ruc: 'ruc', clave: 'clave', xml: 'xml', retenciones: 'ret' };
  function mostrar(nombre) {
    tabs.forEach((t) => {
      const activo = t.dataset.tab === nombre;
      t.classList.toggle('active', activo);
      t.setAttribute('aria-selected', String(activo));
      const panel = $(`panel-${t.dataset.tab}`);
      panel.hidden = !activo;
      panel.classList.toggle('active', activo);
    });
    if (nombre === 'ret') cargarRetenciones();
  }
  tabs.forEach((t) => t.addEventListener('click', () => {
    mostrar(t.dataset.tab);
    const h = Object.keys(hashes).find((k) => hashes[k] === t.dataset.tab);
    history.replaceState(null, '', `#${h}`);
  }));
  mostrar(hashes[window.location.hash.slice(1)] || 'ruc');
  window.addEventListener('hashchange', () => { if (hashes[window.location.hash.slice(1)]) mostrar(hashes[window.location.hash.slice(1)]); });

  // ── RUC ──
  $('form-ruc').addEventListener('submit', async (e) => {
    e.preventDefault();
    const res = $('res-ruc');
    const ruc = $('ruc').value.replace(/\D/g, '');
    if (!/^\d{13}$/.test(ruc) || !ruc.endsWith('001')) return mensaje(res, 'error', 'Ingrese un RUC de 13 dígitos que termine en 001.');
    ocupado(e.target, true);
    try {
      const d = await pedir(`${API}/ruc/${ruc}`);
      const activo = String(d.estado || '').toUpperCase() === 'ACTIVO';
      res.innerHTML = `<div class="hz-ficha">
        <div class="hz-ficha-titulo"><strong>${esc(d.razonSocial)}</strong>
          <span class="hz-badge ${activo ? 'hz-badge-ok' : 'hz-badge-no'}">${esc(d.estado || 'Sin estado')}</span></div>
        <dl>${fila('RUC', d.ruc)}${fila('Nombre comercial', d.nombreComercial)}${fila('Tipo', d.tipoContribuyente)}
          ${fila('Régimen', [d.regimen, d.categoria].filter(Boolean).join(' · '))}
          ${fila('Obligado a llevar contabilidad', siNo(d.obligadoContabilidad))}
          ${fila('Agente de retención', siNo(d.agenteRetencion))}
          ${fila('Contribuyente especial', siNo(d.contribuyenteEspecial))}
          ${fila('Actividad económica', d.actividadEconomica)}
          ${fila('Inicio de actividades', (d.fechaInicioActividades || '').slice(0, 10))}
          ${fila('Dirección matriz', d.direccionMatriz)}</dl></div>`;
    } catch (err) {
      mensaje(res, 'error', err.message);
    } finally {
      ocupado(e.target, false);
    }
  });

  // ── Comprobante por clave ──
  $('form-clave').addEventListener('submit', async (e) => {
    e.preventDefault();
    const res = $('res-clave');
    const clave = $('clave').value.replace(/\D/g, '');
    if (clave.length !== 49) return mensaje(res, 'error', `La clave de acceso debe tener 49 dígitos (tiene ${clave.length}).`);
    ocupado(e.target, true);
    try {
      const d = await pedir(`${API}/comprobante/${clave}`);
      const c = d.clave;
      const comp = d.comprobante || {};
      const fechaAut = d.fechaAutorizacion ? new Date(d.fechaAutorizacion).toLocaleString('es-EC') : null;
      res.innerHTML = `<div class="hz-ficha">
        <div class="hz-ficha-titulo"><strong>${esc(c.tipoComprobanteNombre)} ${esc(c.numero)}</strong>
          <span class="hz-badge ${d.autorizado ? 'hz-badge-ok' : 'hz-badge-no'}">${d.autorizado ? 'AUTORIZADO' : 'NO AUTORIZADO'}</span></div>
        <dl>${fila('Emisor', comp.emisor)}${fila('RUC del emisor', c.ruc)}${fila('Fecha de emisión', comp.fechaEmision || c.fechaEmision)}
          ${fila('Receptor', comp.receptor)}${fila('Identificación del receptor', comp.identificacionReceptor)}
          ${fila('Total', comp.total ? dinero(comp.total) : null)}${fila('Fecha de autorización', fechaAut)}
          ${fila('Ambiente', c.ambienteNombre)}</dl>
        ${d.autorizado ? `<div class="hz-acciones">
          ${d.descargas.pdf ? '<button class="btn-primary" type="button" id="btn-pdf">Ver PDF (RIDE)</button>' : ''}
          ${d.descargas.xml ? '<button class="btn-ghost" type="button" id="btn-xml">Descargar XML</button>' : ''}</div>` : ''}
      </div>
      ${d.autorizado ? '' : `<div class="hz-msg hz-msg-aviso" style="margin-top:.75rem">El SRI no tiene un comprobante autorizado con esta clave.
        Verifique que esté completa; si el comprobante es reciente, puede tardar unos minutos en aparecer.
        ${c.ambiente === 1 ? ' La clave es del ambiente de PRUEBAS: esos comprobantes no tienen validez tributaria.' : ''}</div>`}`;
      const btnPdf = $('btn-pdf');
      const btnXml = $('btn-xml');
      if (btnPdf) btnPdf.onclick = async () => { try { abrirBlob(await pedir(`${API}/comprobante/${clave}/pdf`)); } catch (err) { alert(err.message); } };
      if (btnXml) btnXml.onclick = async () => { try { descargarBlob(await pedir(`${API}/comprobante/${clave}/xml`), `${clave}.xml`); } catch (err) { alert(err.message); } };
    } catch (err) {
      mensaje(res, 'error', err.message);
    } finally {
      ocupado(e.target, false);
    }
  });

  // ── XML a PDF ──
  $('xml').addEventListener('change', (e) => {
    $('xml-nombre').textContent = e.target.files?.[0]?.name || 'Seleccionar archivo XML…';
  });
  $('form-xml').addEventListener('submit', async (e) => {
    e.preventDefault();
    const res = $('res-xml');
    const archivo = $('xml').files?.[0];
    if (!archivo) return mensaje(res, 'error', 'Seleccione el archivo XML de la factura.');
    if (archivo.size > 2 * 1024 * 1024) return mensaje(res, 'error', 'El archivo supera 2 MB.');
    const datos = new FormData();
    datos.append('archivo', archivo);
    ocupado(e.target, true);
    try {
      const r = await pedir(`${API}/xml-a-pdf`, { method: 'POST', body: datos });
      descargarBlob(r, archivo.name.replace(/\.xml$/i, '') + '.pdf');
      mensaje(res, 'ok', `Listo: se descargó ${r.nombre || 'el PDF'}.`);
    } catch (err) {
      mensaje(res, 'error', err.message);
    } finally {
      ocupado(e.target, false);
    }
  });

  // ── Calculadora de retenciones ──
  let retencionesCargadas = false;
  async function cargarRetenciones() {
    if (retencionesCargadas) return;
    retencionesCargadas = true;
    try {
      const d = await pedir(`${API}/retenciones`);
      $('ret-renta').innerHTML = '<option value="">No retiene renta</option>' + d.renta
        .filter((r) => r.porcentaje !== null)
        .map((r) => `<option value="${r.porcentaje}">${esc(r.codigo)} · ${esc(r.descripcion)} — ${r.porcentaje} %</option>`).join('');
      $('ret-iva').innerHTML = '<option value="0">No retiene IVA</option>' + d.iva
        .map((r) => `<option value="${r.porcentaje}">${r.porcentaje} % — ${esc(r.descripcion)}</option>`).join('');
      calcular();
    } catch (err) {
      retencionesCargadas = false;
      mensaje($('res-ret'), 'error', err.message);
    }
  }
  function calcular() {
    const base = Math.max(0, Number($('ret-base').value) || 0);
    const tarifa = Number($('ret-tarifa').value) || 0;
    const pctRenta = Number($('ret-renta').value) || 0;
    const pctIva = Number($('ret-iva').value) || 0;
    const r2 = (v) => Math.round(v * 100) / 100;
    const iva = r2(base * tarifa / 100);
    const retRenta = r2(base * pctRenta / 100);
    const retIva = r2(iva * pctIva / 100);
    const total = r2(base + iva);
    $('res-ret').innerHTML = `<div class="hz-totales">
      <div class="hz-total"><span>Subtotal</span><strong>${dinero(base)}</strong></div>
      <div class="hz-total"><span>IVA ${tarifa} %</span><strong>${dinero(iva)}</strong></div>
      <div class="hz-total"><span>Total factura</span><strong>${dinero(total)}</strong></div>
      <div class="hz-total"><span>Retención renta (${pctRenta} %)</span><strong>${dinero(retRenta)}</strong></div>
      <div class="hz-total"><span>Retención IVA (${pctIva} %)</span><strong>${dinero(retIva)}</strong></div>
      <div class="hz-total hz-total-destacado"><span>A pagar al proveedor</span><strong>${dinero(r2(total - retRenta - retIva))}</strong></div>
    </div>`;
  }
  ['ret-base', 'ret-tarifa', 'ret-renta', 'ret-iva'].forEach((id) => $(id).addEventListener('input', calcular));
})();
