// Locales (sucursales) de cada plato del menú digital (2026-12-22).
// En la base, sucursalesMenu vacío = el plato sale en TODOS los locales.
// En pantalla se muestran los locales marcados; estas funciones traducen
// entre las dos formas.

/** ids de los locales donde sale el plato (vacío en la base = todos). */
export function localesMarcados(sucursalesMenu, locales) {
  const ids = Array.isArray(sucursalesMenu) ? sucursalesMenu : [];
  return ids.length ? locales.map((l) => l.id).filter((id) => ids.includes(id)) : locales.map((l) => l.id);
}

/**
 * Nuevo sucursalesMenu al marcar o desmarcar un local.
 * Devuelve null si quedaría sin ningún local (para ocultarlo se usa el interruptor).
 * Si quedan todos marcados, devuelve [] (= todos, también los locales que se abran después).
 */
export function alternarLocal(sucursalesMenu, localId, locales) {
  const marcados = new Set(localesMarcados(sucursalesMenu, locales));
  if (marcados.has(localId)) marcados.delete(localId);
  else marcados.add(localId);
  if (marcados.size === 0) return null;
  if (locales.every((l) => marcados.has(l.id))) return [];
  return [...marcados].sort((a, b) => a - b);
}

/** ¿Sale el plato en el menú de ese local? (localId vacío = cualquiera). */
export function platoEnLocal(plato, localId) {
  if (!localId) return true;
  const ids = Array.isArray(plato?.sucursalesMenu) ? plato.sucursalesMenu : [];
  return ids.length === 0 || ids.includes(Number(localId));
}
