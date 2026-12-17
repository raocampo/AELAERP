/**
 * Impresora de red desde la app.
 *
 * El celular está en la misma red WiFi que la impresora, así que puede
 * enviarle el ticket directo (TCP 9100) con el módulo nativo
 * `aela-impresora-red`. El servidor solo arma el ticket ESC/POS
 * (POST /api/impresora/recibo/:tipo/:id/generar), igual que para USB en la web.
 *
 * Si el envío directo no es posible (iOS, Expo Go, otra red), la app pide al
 * servidor que imprima: el servidor usa el Agente de impresión del local si
 * está conectado.
 */
import api from '../services/api';
import { disponible as moduloDisponible, enviar } from '../modules/aela-impresora-red';

export interface ConfigImpresora {
  impresoraHabilitada: boolean;
  impresoraIp: string;
  impresoraPuerto: number;
  impresoraAncho: number;
  cajaDineroHabilitada: boolean;
}

let cache: { cfg: ConfigImpresora | null; hasta: number } = { cfg: null, hasta: 0 };

export function invalidarConfigImpresora() {
  cache = { cfg: null, hasta: 0 };
}

export async function obtenerConfigImpresora(): Promise<ConfigImpresora | null> {
  if (cache.cfg && Date.now() < cache.hasta) return cache.cfg;
  try {
    const res = await api.get('/impresora/config');
    const d = res.data?.data || {};
    const cfg: ConfigImpresora = {
      impresoraHabilitada: Boolean(d.impresoraHabilitada),
      impresoraIp: String(d.impresoraIp || '').trim(),
      impresoraPuerto: Number(d.impresoraPuerto) || 9100,
      impresoraAncho: Number(d.impresoraAncho) || 80,
      cajaDineroHabilitada: Boolean(d.cajaDineroHabilitada),
    };
    cache = { cfg, hasta: Date.now() + 60_000 };
    return cfg;
  } catch {
    return null;
  }
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Base64 de bytes (React Native no trae Buffer). */
export function bytesABase64(datos: ArrayBuffer | Uint8Array): string {
  const b = datos instanceof Uint8Array ? datos : new Uint8Array(datos);
  let s = '';
  let i = 0;
  for (; i + 2 < b.length; i += 3) {
    const n = (b[i] << 16) | (b[i + 1] << 8) | b[i + 2];
    s += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + B64[n & 63];
  }
  const resto = b.length - i;
  if (resto === 1) {
    const n = b[i] << 16;
    s += `${B64[(n >> 18) & 63]}${B64[(n >> 12) & 63]}==`;
  } else if (resto === 2) {
    const n = (b[i] << 16) | (b[i + 1] << 8);
    s += `${B64[(n >> 18) & 63]}${B64[(n >> 12) & 63]}${B64[(n >> 6) & 63]}=`;
  }
  return s;
}

/** ¿Se puede imprimir directo desde este celular? */
export function puedeImprimirDirecto(cfg: ConfigImpresora | null): cfg is ConfigImpresora {
  return Boolean(cfg?.impresoraHabilitada && cfg.impresoraIp && moduloDisponible());
}

/** Pide al servidor los bytes (ruta .../generar) y los envía directo a la impresora. */
export async function imprimirDirecto(cfg: ConfigImpresora, ruta: string, metodo: 'get' | 'post' = 'post', params?: Record<string, unknown>) {
  const res = metodo === 'get'
    ? await api.get(ruta, { responseType: 'arraybuffer', params })
    : await api.post(ruta, undefined, { responseType: 'arraybuffer', params });
  await enviar(cfg.impresoraIp, cfg.impresoraPuerto, bytesABase64(res.data), 5000);
}
