// Registro central de errores ocurridos en el navegador. La ruta es pública
// (el error puede ocurrir antes de iniciar sesión), así que todo lo que llega
// se considera texto no confiable: se recorta, se le quitan los datos
// sensibles y se guarda solo en memoria. No envía correos, para que nadie
// pueda agotar los avisos de errores del servidor.
const MAX_REGISTROS = 200;
const TIPOS = new Set(['error', 'promesa', 'pantalla', 'csp']);
const CLASES = new Set(['Error', 'TypeError', 'ReferenceError', 'SyntaxError', 'RangeError', 'URIError', 'EvalError', 'ChunkLoadError']);
const MODULOS = new Set(['login', 'dashboard', 'facturas', 'clientes', 'proveedores', 'productos', 'pos', 'inventario', 'compras', 'caja', 'contabilidad', 'configuracion', 'estado-orden', 'notas-venta', 'notas-credito', 'cxc', 'cxp']);
const DIRECTIVAS = new Set(['default-src', 'script-src', 'script-src-elem', 'script-src-attr', 'style-src', 'style-src-elem', 'style-src-attr', 'img-src', 'font-src', 'connect-src', 'frame-src', 'frame-ancestors', 'worker-src', 'object-src', 'base-uri', 'form-action', 'manifest-src', 'media-src']);
const registros = new Map(); // firma → registro agrupado

function limpiarTexto(valor, max = 300) {
  if (typeof valor !== 'string') return '';
  return valor
    .slice(0, 4000)
    // Consulta y fragmento de las direcciones (ahí viajan tokens y claves).
    .replace(/((?:https?:\/\/|\/)[^\s?#"']*)[?#][^\s"')]*/g, '$1')
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[token]')
    .replace(/\b(bearer|basic)\s+[\w.+/=-]+/gi, '$1 [token]')
    .replace(/[^\s@"'<>()]+@[^\s@"'<>()]+\.[a-z]{2,}/gi, '[correo]')
    .replace(/\b(password|clave|contraseña|token|secret|api[_-]?key)(["']?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;}]+)/gi, '$1$2[oculto]')
    // Cédulas, RUC, teléfonos, cuentas y claves de acceso.
    .replace(/\d(?:[ -]?\d){6,}/g, '[número]')
    .replace(/\b[a-f0-9]{24,}\b/gi, '[código]')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .slice(0, max)
    .trim();
}

// Los mensajes de excepciones pueden contener nombres, direcciones o contenido
// de facturas sin etiquetas reconocibles. No basta con enmascarar patrones.
function codigoSeguro(valor) {
  if (typeof valor !== 'string') return '';
  if (CLASES.has(valor)) return valor;
  const directiva = valor.startsWith('CSP ') ? valor.slice(4) : '';
  return DIRECTIVAS.has(directiva) ? `CSP ${directiva}` : 'Error';
}

// /facturas/123 → /facturas/:id ; los códigos de enlaces públicos no se guardan.
function limpiarRuta(ruta) {
  if (typeof ruta !== 'string') return '';
  const modulo = ruta.split(/[?#]/)[0].split('/')[1];
  return MODULOS.has(modulo) ? `/${modulo}` : '/otro';
}

// De la pila solo las líneas con ubicación de archivo (función, archivo:línea:columna).
function limpiarPila(pila) {
  if (typeof pila !== 'string') return '';
  const lineas = [];
  for (const cruda of pila.slice(0, 8000).split('\n')) {
    const m = cruda.trim().match(/^(.*?)((?:https?:\/\/|\/)[^\s()@]+?):(\d+):(\d+)\)?$/);
    if (!m) continue;
    const archivo = m[2].split(/[?#]/)[0].split('/').pop().slice(-80);
    if (!/^[a-zA-Z_-][a-zA-Z0-9_-]{0,70}\.js$/.test(archivo)) continue;
    lineas.push(`${archivo}:${m[3].slice(0, 7)}:${m[4].slice(0, 7)}`);
    if (lineas.length === 8) break;
  }
  return lineas.join('\n');
}

function registrar(datos = {}, { tenant = null } = {}) {
  const mensaje = codigoSeguro(datos.mensaje);
  if (!mensaje) return null;
  const tipo = TIPOS.has(datos.tipo) ? datos.tipo : 'error';
  const ruta = limpiarRuta(datos.ruta);
  const pila = limpiarPila(datos.pila);
  const firma = `${tipo} ${ruta} ${mensaje} ${pila}`;
  const fecha = new Date().toISOString();
  const previo = registros.get(firma);
  if (previo) {
    const actualizado = { ...previo, veces: previo.veces + 1, ultima: fecha };
    registros.delete(firma); // reinsertar: el más reciente queda al final
    registros.set(firma, actualizado);
    return actualizado;
  }
  const registro = {
    tipo, ruta, mensaje,
    pila,
    // La ruta pública no tiene identidad verificada de empresa.
    tenant: null,
    veces: 1, primera: fecha, ultima: fecha,
  };
  registros.set(firma, registro);
  if (registros.size > MAX_REGISTROS) registros.delete(registros.keys().next().value);
  // Una línea por error nuevo: queda en el historial del servidor aunque se reinicie.
  console.warn(`[navegador] ${tipo} en ${ruta || '/'}: ${mensaje}`);
  return registro;
}

const resumen = () => [...registros.values()].reverse();

module.exports = { registrar, resumen, limpiarTexto, limpiarRuta, limpiarPila, codigoSeguro, _reiniciar: () => registros.clear() };
