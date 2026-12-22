/**
 * Caja de ESTE equipo (Sucursales, 2026-12-22). Igual que el selector «Caja:»
 * de la web: cada celular o terminal trabaja en una caja física (sucursal,
 * establecimiento y punto de emisión). Se guarda en SecureStore —no se borra
 * al cerrar sesión, es una preferencia del equipo— y se envía en la cabecera
 * X-Caja-Id de cada petición (services/api.ts). Con eso el servidor:
 *   • emite facturas y notas de venta con el número de ese punto (002-001…);
 *   • registra el cobro en la caja diaria de esa caja.
 * El servidor comprueba que la caja exista, esté activa y sea de la empresa;
 * si no, usa el establecimiento de la configuración SRI.
 */
import * as SecureStore from 'expo-secure-store';

const CLAVE = 'aela_caja_activa';

export interface CajaActiva {
  id: number;
  nombre: string;
  establecimiento: string;
  puntoEmision: string;
  sucursal?: string | null;
  /** id de la sucursal (local) de la caja: el restaurante muestra sus mesas. */
  sucursalId?: number | null;
}

/** Caja tal como llega de GET /cajas/activas. */
export interface CajaServidor {
  id: number;
  nombre: string;
  puntoEmision?: {
    establecimiento?: string;
    puntoEmision?: string;
    sucursalId?: number | null;
    sucursal?: { id?: number; nombre?: string | null } | null;
  } | null;
}

let cache: CajaActiva | null | undefined;

export function aplanarCaja(c: CajaServidor): CajaActiva {
  return {
    id: c.id,
    nombre: c.nombre,
    establecimiento: String(c.puntoEmision?.establecimiento || '001'),
    puntoEmision: String(c.puntoEmision?.puntoEmision || '001'),
    sucursal: c.puntoEmision?.sucursal?.nombre || null,
    sucursalId: c.puntoEmision?.sucursalId ?? c.puntoEmision?.sucursal?.id ?? null,
  };
}

export function etiquetaCaja(c: CajaActiva): string {
  return `${c.sucursal || 'Sucursal'} — ${c.nombre} (${c.establecimiento}-${c.puntoEmision})`;
}

export async function obtenerCajaActiva(): Promise<CajaActiva | null> {
  if (cache !== undefined) return cache;
  try {
    const texto = await SecureStore.getItemAsync(CLAVE);
    const c = texto ? JSON.parse(texto) : null;
    cache = c && Number.isInteger(c.id) && c.id > 0 ? c : null;
  } catch {
    cache = null;
  }
  return cache ?? null;
}

export async function guardarCajaActiva(c: CajaActiva | null): Promise<void> {
  cache = c;
  if (c) await SecureStore.setItemAsync(CLAVE, JSON.stringify(c));
  else await SecureStore.deleteItemAsync(CLAVE);
}

/**
 * Mesas que ve este equipo: las de su local y las que no tienen local. Sin
 * caja con local (o «ver todas») se ven todas.
 */
export function mesasDelLocal<T extends { sucursalId?: number | null }>(mesas: T[], sucursalId: number | null | undefined, verTodas = false): T[] {
  if (verTodas || !sucursalId) return mesas;
  return mesas.filter((m) => !m.sucursalId || m.sucursalId === sucursalId);
}

/**
 * La caja guardada si sigue en la lista; si no, la primera. Pura (sin
 * SecureStore) para poder probarla.
 */
export function elegirCaja(lista: CajaServidor[], guardadaId: number | null | undefined): CajaActiva | null {
  if (!lista.length) return null;
  const encontrada = lista.find((c) => c.id === guardadaId) || lista[0];
  return aplanarCaja(encontrada);
}
