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
  const salir = doc.createElement('button');
  salir.textContent = 'Cerrar sesión';
  salir.style.cssText = 'padding:8px 18px;border:0;background:none;color:#475569;text-decoration:underline;cursor:pointer';
  salir.onclick = () => {
    ['aela_token', 'token', 'aela_empresa'].forEach((k) => globalThis.localStorage?.removeItem(k));
    globalThis.location.assign('/login');
  };
  capa.append(titulo, texto, boton, salir);
  doc.body.appendChild(capa);
}

// Franja con un aviso del sistema (por ejemplo, un corte programado). No bloquea.
// Si el texto cambia vuelve a mostrarse; si se quita, desaparece.
let avisoCerrado = null;

export function mostrarAviso(mensaje, doc = globalThis.document) {
  if (!doc?.body) return;
  const actual = doc.getElementById('aela-aviso');
  if (actual) {
    if (actual.dataset.mensaje === mensaje) return;
    actual.remove();
  }
  if (!mensaje || mensaje === avisoCerrado) return;
  const franja = doc.createElement('div');
  franja.id = 'aela-aviso';
  franja.dataset.mensaje = mensaje;
  franja.setAttribute('role', 'status');
  franja.style.cssText = 'position:fixed;left:12px;right:12px;bottom:12px;z-index:2147483000;display:flex;gap:12px;'
    + 'align-items:center;justify-content:center;padding:12px 16px;border-radius:10px;background:#fef3c7;color:#78350f;'
    + 'border:1px solid #f59e0b;box-shadow:0 6px 20px rgba(15,23,42,.18);font-size:15px;line-height:1.4';
  const texto = doc.createElement('span');
  texto.textContent = mensaje;
  const cerrar = doc.createElement('button');
  cerrar.type = 'button';
  cerrar.textContent = 'Entendido';
  cerrar.style.cssText = 'flex:none;padding:6px 14px;border:0;border-radius:8px;background:#92400e;color:#fff;cursor:pointer';
  cerrar.onclick = () => { avisoCerrado = mensaje; franja.remove(); };
  franja.append(texto, cerrar);
  doc.body.appendChild(franja);
}
