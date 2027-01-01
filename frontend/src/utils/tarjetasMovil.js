// En el celular, las tablas anchas se muestran como tarjetas: título, dato de
// referencia, importe y botones; el resto se abre con «Ver más». Aquí solo se
// marca cada celda con su papel; la apariencia está en styles/movil.css.

// Tablas que ya tienen su propio diseño o que no se leen como una lista.
const PROPIAS = '.compras-table, .cxp-tabla, .aud-tabla, .det-tabla, .ia-tabla, .ayuda-tabla, .conta-table-estados, .decl-tabla-formvista, [data-sin-tarjetas]';

const TITULO = /cliente|proveedor|nombre|producto|raz[oó]n|descripci|concepto|empleado|usuario|cuenta|^mes$/i;
const REFERENCIA = /^(factura|compra|comprobante|documento)\b(?!s)|n[uú]mero|^n[°º]|c[oó]digo|^ruc|fecha/i;
// De más a menos importante: con saldo y total a la vista, manda el saldo.
const IMPORTES = [/saldo/i, /total/i, /monto|importe|valor/i, /precio|p\.?v\.?p/i, /stock|cantidad/i];

// Devuelve el papel de cada columna: titulo, ref, importe, accion, marca,
// visible o detalle (oculta hasta abrir la tarjeta).
export function clasificarColumnas(columnas) {
  const roles = columnas.map((c) => {
    if (c.soloCasilla) return 'marca';
    if (c.conBotones && (/acci|opci/i.test(c.texto) || !c.texto)) return 'accion';
    return null;
  });
  const libre = (patron) => columnas.findIndex((c, i) => !roles[i] && patron.test(c.texto));
  const tomar = (indice, rol) => { if (indice >= 0) roles[indice] = rol; };

  tomar(libre(TITULO), 'titulo');
  if (!roles.includes('titulo')) tomar(roles.findIndex((r) => !r), 'titulo');
  const patron = IMPORTES.find((p) => libre(p) >= 0);
  if (patron) tomar(libre(patron), 'importe');
  tomar(libre(REFERENCIA), 'ref');

  // Si casi nada quedó a la vista, se muestran las primeras columnas.
  let vistas = roles.filter((r) => r === 'ref' || r === 'importe').length;
  return roles.map((rol) => {
    if (rol) return rol;
    if (vistas < 2) { vistas += 1; return 'visible'; }
    return 'detalle';
  });
}

function leerColumnas(tabla) {
  const filas = tabla.tHead?.rows;
  if (!filas || filas.length !== 1) return null;
  const cuerpo = tabla.tBodies[0];
  const muestra = cuerpo && [...cuerpo.rows].find((f) => f.cells.length === filas[0].cells.length);
  if (!muestra) return null;
  return [...filas[0].cells].map((th, i) => {
    const celda = muestra.cells[i];
    const texto = th.textContent.trim();
    return {
      texto,
      soloCasilla: !texto && Boolean(celda.querySelector('input[type="checkbox"]')),
      conBotones: Boolean(celda.querySelector('button, a')),
    };
  });
}

// Marca las tablas bajo `raiz`. Se puede llamar las veces que haga falta.
export function prepararTablas(raiz) {
  for (const tabla of raiz.querySelectorAll('table')) {
    if (tabla.matches(PROPIAS) || tabla.querySelector('td[data-label]')) continue;
    // Las grillas donde se escribe (punto de venta, detalle de compra) quedan igual.
    if (tabla.querySelector('tbody :is(input:not([type="checkbox"]), select, textarea)')) continue;
    const columnas = leerColumnas(tabla);
    if (!columnas || columnas.length < 4) continue;
    const roles = clasificarColumnas(columnas);
    const hayDetalle = roles.includes('detalle');
    tabla.setAttribute('data-tarjetas', '');
    for (const fila of tabla.querySelectorAll('tbody tr, tfoot tr')) {
      const completa = fila.cells.length === columnas.length;
      if (completa && hayDetalle && fila.parentElement.tagName === 'TBODY' && !fila.hasAttribute('data-plegable')) {
        fila.setAttribute('data-plegable', '');
        fila.tabIndex = 0;
        fila.setAttribute('aria-expanded', 'false');
      }
      [...fila.cells].forEach((celda, i) => {
        const rol = completa ? roles[i] : 'entera';
        if (celda.getAttribute('data-rol') !== rol) celda.setAttribute('data-rol', rol);
        const etiqueta = completa ? columnas[i].texto : '';
        if (celda.getAttribute('data-etiqueta') !== etiqueta) celda.setAttribute('data-etiqueta', etiqueta);
      });
    }
  }
}

// Vigila el contenido (las listas llegan después de cargar) y abre las tarjetas.
export function activarTarjetas(raiz) {
  let pendiente = 0;
  const revisar = () => {
    if (pendiente) return;
    pendiente = requestAnimationFrame(() => { pendiente = 0; prepararTablas(raiz); });
  };
  const observador = new MutationObserver(revisar);
  observador.observe(raiz, { childList: true, subtree: true });
  revisar();

  // Solo el propio fondo de la tarjeta (donde está «Ver más») la abre: así no
  // choca con los botones ni con las filas que ya reaccionan al clic.
  const alternar = (e) => {
    const fila = e.target;
    if (!fila.matches?.('tr[data-plegable]')) return;
    if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    const abierta = fila.toggleAttribute('data-abierta');
    fila.setAttribute('aria-expanded', String(abierta));
  };
  raiz.addEventListener('click', alternar);
  raiz.addEventListener('keydown', alternar);

  return () => {
    observador.disconnect();
    cancelAnimationFrame(pendiente);
    raiz.removeEventListener('click', alternar);
    raiz.removeEventListener('keydown', alternar);
  };
}
