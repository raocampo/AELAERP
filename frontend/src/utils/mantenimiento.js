// Aviso de pantalla completa mientras el servidor está en mantenimiento.
export function mostrarMantenimiento(mensaje, doc = globalThis.document) {
  if (!doc?.body || doc.getElementById('aela-mantenimiento')) return;
  const capa = doc.createElement('div');
  capa.id = 'aela-mantenimiento';
  capa.setAttribute('role', 'alertdialog');
  capa.style.cssText = 'position:fixed;inset:0;z-index:2147483647;display:flex;flex-direction:column;'
    + 'align-items:center;justify-content:center;gap:16px;padding:24px;text-align:center;background:#f8fafc;color:#0f172a';
  const titulo = doc.createElement('h1');
  titulo.textContent = 'Sistema en mantenimiento';
  const texto = doc.createElement('p');
  texto.textContent = mensaje || 'Por favor, intente más tarde.';
  const boton = doc.createElement('button');
  boton.textContent = 'Reintentar';
  boton.style.cssText = 'padding:10px 22px;border:0;border-radius:8px;background:#0f766e;color:#fff;cursor:pointer';
  boton.onclick = () => globalThis.location.reload();
  capa.append(titulo, texto, boton);
  doc.body.appendChild(capa);
}
