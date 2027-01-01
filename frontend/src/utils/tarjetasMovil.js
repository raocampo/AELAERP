// En el celular, cada tabla toma una de tres formas:
//   tarjetas  — listas con botones o con muchas columnas;
//   compacta  — resúmenes cortos: siguen siendo tabla, para no desplazarse;
//   formulario — tablas donde se escribe: cada fila es una ficha de campos.
// Aquí solo se marca; la apariencia está en styles/movil.css.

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

export function formaDeTabla({ columnas, conCampos, conTotales }) {
  if (columnas.length < 2) return null;
  if (conCampos) return columnas.length >= 4 ? 'formulario' : 'compacta';
  const conAcciones = columnas.some((c) => c.conBotones && (/acci|opci|operaci/i.test(c.texto) || !c.texto));
  // Con fila de totales y sin botones es un resumen: se compara mejor en tabla.
  if (!conAcciones && conTotales && columnas.length <= 6) return 'compacta';
  return (conAcciones && columnas.length >= 4) || columnas.length >= 6 ? 'tarjetas' : 'compacta';
}

const poner = (nodo, nombre, valor) => { if (nodo.getAttribute(nombre) !== valor) nodo.setAttribute(nombre, valor); };

// Marca las tablas bajo `raiz`. Se puede llamar las veces que haga falta.
export function prepararTablas(raiz) {
  for (const tabla of raiz.querySelectorAll('table')) {
    if (tabla.matches(PROPIAS) || tabla.querySelector('td[data-label]')) continue;
    const columnas = leerColumnas(tabla);
    if (!columnas) {
      // Sin filas todavía: en tarjetas no tiene sentido mostrar la cabecera.
      if (tabla.tHead?.rows[0]?.cells.length >= 6) poner(tabla, 'data-vacia', '');
      continue;
    }
    tabla.removeAttribute('data-vacia');
    const conCampos = Boolean(tabla.querySelector('tbody :is(input:not([type="checkbox"]), select, textarea)'));
    const forma = formaDeTabla({ columnas, conCampos, conTotales: Boolean(tabla.tFoot) });
    if (!forma) continue;
    if (forma === 'compacta') { poner(tabla, 'data-compacta', ''); continue; }
    const roles = clasificarColumnas(columnas);
    const hayDetalle = forma === 'tarjetas' && roles.includes('detalle');
    poner(tabla, 'data-tarjetas', forma);
    for (const fila of tabla.querySelectorAll('tbody tr, tfoot tr')) {
      const completa = fila.cells.length === columnas.length;
      if (completa && hayDetalle && fila.parentElement.tagName === 'TBODY' && !fila.hasAttribute('data-plegable')) {
        fila.setAttribute('data-plegable', '');
        fila.tabIndex = 0;
        fila.setAttribute('aria-expanded', 'false');
      }
      // En filas con celdas unidas (totales), cada celda toma el nombre de la
      // columna donde empieza.
      let columna = 0;
      [...fila.cells].forEach((celda, i) => {
        const titulo = celda.colSpan > 1;
        poner(celda, 'data-rol', completa ? roles[i] : titulo ? 'entera' : 'visible');
        poner(celda, 'data-etiqueta', titulo ? '' : columnas[completa ? i : columna]?.texto || '');
        columna += celda.colSpan;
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
