import denominaciones from '../../../shared/denominacionesCaja.json';
import { formatFechaCorta } from './fecha';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dinero = (n) => `$${Number(n || 0).toFixed(2)}`;

function bloqueConteo(titulo, conteo) {
  const filas = denominaciones.filter((d) => conteo.cantidades?.[d.clave] > 0).map((d) => (
    `<tr><td>${d.grupo === 'Billetes' ? 'Billete' : 'Moneda'} de ${dinero(d.centavos / 100)}</td><td>${conteo.cantidades[d.clave]}</td><td>${dinero((conteo.cantidades[d.clave] * d.centavos) / 100)}</td></tr>`
  )).join('');
  const quien = [conteo.usuarioNombre, conteo.fecha ? new Date(conteo.fecha).toLocaleString('es-EC') : ''].filter(Boolean).join(' · ');
  return `<h2>${esc(titulo)}</h2><p>${esc(quien)}</p>
<table><thead><tr><th>Denominación</th><th>Cantidad</th><th>Valor</th></tr></thead><tbody>${filas || '<tr><td colspan="3">Sin efectivo</td></tr>'}</tbody></table>
<p>Esperado: <b>${dinero(conteo.esperado)}</b> · Contado: <b>${dinero(conteo.total)}</b> · Diferencia: <b>${dinero(conteo.diferencia)}</b></p>
${conteo.observacion ? `<p>Observación: ${esc(conteo.observacion)}</p>` : ''}`;
}

/** Documento del cierre, sin scripts: la impresión la lanza la ventana que lo abre. */
export function documentoCierre(caja, empresa = '') {
  const { original, revisiones = [] } = caja.arqueoCierre;
  const titulo = `Cierre de caja ${formatFechaCorta(caja.fechaOperacion)}`;
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${esc(titulo)}</title>
<style>body{font:13px sans-serif;color:#111;margin:24px}h1{font-size:18px;margin:0 0 4px}h2{font-size:14px;margin:18px 0 4px}table{border-collapse:collapse;width:100%;max-width:420px}th,td{border:1px solid #bbb;padding:4px 8px;text-align:right}th:first-child,td:first-child{text-align:left}.firma{margin-top:48px;border-top:1px solid #111;width:220px;padding-top:4px}</style></head><body>
<h1>${esc(titulo)}</h1><p>${esc([empresa, caja.nombreCaja].filter(Boolean).join(' · '))}</p>
${bloqueConteo('Conteo al cierre', original)}
${revisiones.map((r, i) => bloqueConteo(`Recuento ${i + 1}`, r)).join('')}
<p class="firma">Firma del responsable</p></body></html>`;
}

export function imprimirCierre(caja, empresa) {
  const ventana = window.open('', '_blank', 'width=720,height=800');
  if (!ventana) return false;
  ventana.document.write(documentoCierre(caja, empresa));
  ventana.document.close();
  ventana.focus();
  ventana.print();
  return true;
}
