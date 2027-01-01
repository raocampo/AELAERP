// Registro central de errores ocurridos en el navegador. La ruta es pública
// (el error puede ocurrir antes de iniciar sesión), así que todo lo que llega
// se considera texto no confiable: se recorta, se le quitan los datos
// sensibles y se guarda solo en memoria. No envía correos, para que nadie
// pueda agotar los avisos de errores del servidor.
const MAX_REGISTROS = 200;
const TIPOS = new Set(['error', 'promesa', 'pantalla', 'csp']);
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

// /facturas/123 → /facturas/:id ; los códigos de enlaces públicos no se guardan.
function limpiarRuta(ruta) {
  if (typeof ruta !== 'string') return '';
  return ruta
    .split(/[?#]/)[0]
    .split('/')
    .map((s) => (/\d/.test(s) || s.length > 30 ? ':id' : s))
    .join('/')
    .replace(/[^\w:/.-]/g, '')
    .slice(0, 120);
}

// De la pila solo las líneas con ubicación de archivo (función, archivo:línea:columna).
function limpiarPila(pila) {
  if (typeof pila !== 'string') return '';
  const lineas = [];
  for (const cruda of pila.slice(0, 8000).split('\n')) {
    const m = cruda.trim().match(/^(.*?)((?:https?:\/\/|\/)[^\s()@]+?):(\d+):(\d+)\)?$/);
    if (!m) continue;
    const funcion = m[1].replace(/^at\s+/, '').replace(/[^\w$.<> ]/g, '').trim().slice(0, 60);
    const archivo = m[2].split(/[?#]/)[0].split('/').pop().slice(-80);
    lineas.push(`${funcion} ${archivo}:${m[3]}:${m[4]}`.trim());
    if (lineas.length === 8) break;
  }
  return lineas.join('\n');
}

function registrar(datos = {}, { tenant = null } = {}) {
  const mensaje = limpiarTexto(datos.mensaje);
  if (!mensaje) return null;
  const tipo = TIPOS.has(datos.tipo) ? datos.tipo : 'error';
  const ruta = limpiarRuta(datos.ruta);
  const firma = `${tipo} ${ruta} ${mensaje}`;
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
    pila: limpiarPila(datos.pila),
    tenant: typeof tenant === 'string' && /^[a-z0-9_-]{1,50}$/i.test(tenant) ? tenant : null,
    veces: 1, primera: fecha, ultima: fecha,
  };
  registros.set(firma, registro);
  if (registros.size > MAX_REGISTROS) registros.delete(registros.keys().next().value);
  // Una línea por error nuevo: queda en el historial del servidor aunque se reinicie.
  console.warn(`[navegador] ${tipo} en ${ruta || '/'}: ${mensaje}`);
  return registro;
}

const resumen = () => [...registros.values()].reverse();

module.exports = { registrar, resumen, limpiarTexto, limpiarRuta, limpiarPila, _reiniciar: () => registros.clear() };
