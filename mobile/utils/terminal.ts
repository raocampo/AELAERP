/**
 * Configuración de la terminal en ESTE equipo (2026-12-21): qué impresora
 * usa (impresora de red de la empresa, la interna de Sunmi o una Bluetooth)
 * y si escucha el lector integrado (Sunmi / Zebra). Se guarda en el equipo
 * con SecureStore: cada terminal tiene la suya.
 */
import * as SecureStore from 'expo-secure-store';
import api from '../services/api';
import { bytesABase64 } from './impresoraRed';
import { disponible, imprimirBluetooth, imprimirSunmi } from '../modules/aela-terminal';

export type ImpresoraTerminal = 'red' | 'sunmi' | 'bluetooth';
export interface ConfigTerminal {
  impresora: ImpresoraTerminal;
  ancho: 58 | 80;
  btDireccion: string;
  btNombre: string;
  lector: boolean;
}

const CLAVE = 'aela_terminal';
export const CONFIG_INICIAL: ConfigTerminal = { impresora: 'red', ancho: 58, btDireccion: '', btNombre: '', lector: false };

let cache: ConfigTerminal | null = null;
const oyentes = new Set<(c: ConfigTerminal) => void>();

/** Lee la configuración guardada, completando campos que falten. */
export function normalizarConfig(datos: unknown): ConfigTerminal {
  const d = (datos && typeof datos === 'object' ? datos : {}) as Partial<ConfigTerminal>;
  return {
    impresora: d.impresora === 'sunmi' || d.impresora === 'bluetooth' ? d.impresora : 'red',
    ancho: d.ancho === 80 ? 80 : 58,
    btDireccion: typeof d.btDireccion === 'string' ? d.btDireccion : '',
    btNombre: typeof d.btNombre === 'string' ? d.btNombre : '',
    lector: Boolean(d.lector),
  };
}

export async function obtenerConfigTerminal(): Promise<ConfigTerminal> {
  if (cache) return cache;
  try {
    const texto = await SecureStore.getItemAsync(CLAVE);
    cache = normalizarConfig(texto ? JSON.parse(texto) : null);
  } catch {
    cache = { ...CONFIG_INICIAL };
  }
  return cache;
}

export async function guardarConfigTerminal(cfg: ConfigTerminal) {
  cache = normalizarConfig(cfg);
  await SecureStore.setItemAsync(CLAVE, JSON.stringify(cache));
  oyentes.forEach((fn) => fn(cache as ConfigTerminal));
}

export function alCambiarConfigTerminal(fn: (c: ConfigTerminal) => void): () => void {
  oyentes.add(fn);
  return () => { oyentes.delete(fn); };
}

/** ¿Imprime por la propia terminal (Sunmi o Bluetooth) en vez de la impresora de red? */
export function usaImpresoraDeTerminal(cfg: ConfigTerminal): boolean {
  if (!disponible()) return false;
  if (cfg.impresora === 'sunmi') return true;
  return cfg.impresora === 'bluetooth' && Boolean(cfg.btDireccion);
}

/** Envía bytes ESC/POS a la impresora de la terminal. */
export async function enviarATerminal(cfg: ConfigTerminal, datos: ArrayBuffer | Uint8Array) {
  const b64 = bytesABase64(datos);
  if (cfg.impresora === 'sunmi') await imprimirSunmi(b64);
  else await imprimirBluetooth(cfg.btDireccion, b64);
}

/**
 * Pide al servidor el ticket (ruta …/generar) al ancho del papel de esta
 * terminal y lo imprime en ella. `destino=terminal`: no exige que la
 * impresora de red de la empresa esté habilitada.
 */
export async function imprimirEnTerminal(cfg: ConfigTerminal, ruta: string) {
  const res = await api.post(ruta, undefined, {
    responseType: 'arraybuffer',
    params: { destino: 'terminal', ancho: cfg.ancho },
  });
  await enviarATerminal(cfg, res.data);
}

/** Ticket corto de prueba en la impresora de la terminal. */
export async function imprimirPruebaEnTerminal(cfg: ConfigTerminal) {
  const res = await api.get('/impresora/prueba/generar', { responseType: 'arraybuffer', params: { ancho: cfg.ancho } });
  await enviarATerminal(cfg, res.data);
}
