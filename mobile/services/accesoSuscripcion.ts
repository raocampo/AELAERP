import { useSyncExternalStore } from 'react';
import * as SecureStore from 'expo-secure-store';

export type AccesoSuscripcion = { modo: 'normal' | 'lectura' | 'suspendido'; fechaVencimiento: string | null };
export const CLAVE_ACCESO = 'aela_acceso_suscripcion';
const normal: AccesoSuscripcion = { modo: 'normal', fechaVencimiento: null };
let estado: AccesoSuscripcion = normal;
const oyentes = new Set<() => void>();
export function publicarAcceso(acceso: AccesoSuscripcion) {
  if (!['normal','lectura','suspendido'].includes(acceso.modo)) return;
  if (JSON.stringify(estado) === JSON.stringify(acceso)) return;
  estado = acceso;
  SecureStore.setItemAsync(CLAVE_ACCESO, JSON.stringify(acceso)).catch(() => {});
  oyentes.forEach((fn) => fn());
}
export function reiniciarAcceso() { estado = normal; SecureStore.deleteItemAsync(CLAVE_ACCESO).catch(() => {}); oyentes.forEach((fn) => fn()); }
function suscribir(fn: () => void) {
  oyentes.add(fn);
  const timer = setInterval(() => { if (estado.modo === 'normal' && estado.fechaVencimiento && Date.now() > new Date(estado.fechaVencimiento).getTime()) publicarAcceso({ ...estado, modo: 'lectura' }); }, 30000);
  return () => { oyentes.delete(fn); clearInterval(timer); };
}
export function recibirAcceso(res: any) {
  if (res?.data?.accesoSuscripcion) publicarAcceso(res.data.accesoSuscripcion);
  else if (res?.headers?.['x-aela-acceso']) publicarAcceso({ modo: res.headers['x-aela-acceso'], fechaVencimiento: res.headers['x-aela-vencimiento'] || null });
  return res;
}
export function useAccesoSuscripcion() { return useSyncExternalStore(suscribir, () => estado, () => normal); }
