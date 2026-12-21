// ============================================================
//  Catálogos para trabajar sin conexión (2026-12-21).
//  Con internet se guarda en este equipo (IndexedDB, 7 días) la lista de
//  proveedores y productos activos de la empresa; sin internet, las
//  búsquedas de Compras usan esa copia.
// ============================================================
import api from '../services/api';
import { guardarEnCache, leerDeCache } from './offlineDB';
import { claveCacheEmpresa, filtrarCatalogo } from './offlineUtils';

const TTL = 7 * 24 * 3600;
const REFRESCAR_CADA_MS = 60 * 60 * 1000; // como mucho una descarga por hora
const MAXIMO = 5000;

const CATALOGOS = {
  proveedores: {
    url: '/proveedores',
    params: { limit: MAXIMO },
    lista: (data) => data?.data || [],
    campos: ['identificacion', 'razonSocial', 'nombreComercial'],
  },
  productos: {
    url: '/productos',
    params: { limit: MAXIMO, activo: 'true' },
    lista: (data) => data?.data || [],
    campos: ['codigoPrincipal', 'codigoAuxiliar', 'nombre'],
  },
};

const enCurso = {};

/** Descarga y guarda los catálogos (si no se hizo en la última hora). */
export async function precargarCatalogos(nombres = Object.keys(CATALOGOS)) {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  await Promise.all(nombres.map(async (nombre) => {
    const def = CATALOGOS[nombre];
    const clave = claveCacheEmpresa(`catalogo:${nombre}`);
    const marca = `aela_catalogo_${clave}`;
    const ultima = Number(sessionStorage.getItem(marca) || 0);
    if (Date.now() - ultima < REFRESCAR_CADA_MS || enCurso[clave]) return;
    enCurso[clave] = true;
    try {
      const { data } = await api.get(def.url, { params: def.params });
      await guardarEnCache(clave, def.lista(data), TTL);
      sessionStorage.setItem(marca, String(Date.now()));
    } catch {
      // Sin permiso o sin red: simplemente no queda copia para trabajar sin conexión.
    } finally {
      delete enCurso[clave];
    }
  }));
}

/** Busca en la copia guardada. Devuelve [] si no hay copia. */
export async function buscarEnCatalogo(nombre, q, max = 10) {
  const def = CATALOGOS[nombre];
  const lista = await leerDeCache(claveCacheEmpresa(`catalogo:${nombre}`)).catch(() => null);
  return filtrarCatalogo(lista || [], q, def.campos, max);
}
