import { useSyncExternalStore } from 'react';

export const CLAVE_ACCESO = 'aela_acceso_suscripcion';
const normal = { modo: 'normal', fechaVencimiento: null };
const oyentes = new Set();
let estado;

export function leerAcceso(storage = globalThis.localStorage, ahora = Date.now()) {
  try {
    const valor = JSON.parse(storage?.getItem(CLAVE_ACCESO) || 'null') || normal;
    if (valor.modo === 'normal' && valor.fechaVencimiento && ahora > new Date(valor.fechaVencimiento).getTime()) return { ...valor, modo: 'lectura' };
    return valor;
  } catch { return normal; }
}

function getSnapshot() { return estado ||= leerAcceso(); }
export function publicarAcceso(acceso, storage = globalThis.localStorage) {
  if (!acceso || !['normal', 'lectura', 'suspendido'].includes(acceso.modo)) return;
  if (JSON.stringify(getSnapshot()) === JSON.stringify(acceso)) return;
  estado = acceso;
  storage?.setItem(CLAVE_ACCESO, JSON.stringify(acceso));
  oyentes.forEach((fn) => fn());
}
export function reiniciarAcceso() { estado = normal; globalThis.localStorage?.removeItem(CLAVE_ACCESO); oyentes.forEach((fn) => fn()); }
export function recibirAcceso(respuesta) {
  const acceso = respuesta?.data?.accesoSuscripcion;
  const modo = respuesta?.headers?.['x-aela-acceso'];
  if (acceso) publicarAcceso(acceso);
  else if (modo) publicarAcceso({ modo, fechaVencimiento: respuesta.headers['x-aela-vencimiento'] || null });
  return respuesta;
}
function suscribir(fn) {
  oyentes.add(fn);
  const timer = setInterval(() => { const actual = leerAcceso(); if (actual.modo === 'lectura' && getSnapshot().modo === 'normal') publicarAcceso(actual); }, 30000);
  return () => { oyentes.delete(fn); clearInterval(timer); };
}
export function useAccesoSuscripcion() { return useSyncExternalStore(suscribir, getSnapshot, () => normal); }

export function fechaVencimientoEC(fecha) {
  return fecha ? fechaCivilSuscripcion(fecha).split('-').reverse().join('/') : 'sin fecha registrada';
}

export function fechaCivilSuscripcion(fecha) {
  if (!fecha) return '';
  const valor = new Date(fecha).toISOString();
  return valor.endsWith('T00:00:00.000Z') ? valor.slice(0, 10) : new Date(new Date(fecha).getTime() - 5 * 3600000).toISOString().slice(0, 10);
}
