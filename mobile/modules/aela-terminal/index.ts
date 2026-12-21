/**
 * aela-terminal — terminales POS Android (módulo nativo propio).
 *  - Impresora interna Sunmi (bytes ESC/POS del servidor).
 *  - Lector integrado Sunmi y Zebra (DataWedge): evento onCodigo.
 *  - Impresoras Bluetooth ESC/POS emparejadas.
 * En iOS, Expo Go o la web no existe: `disponible()` devuelve false.
 * PAX no está incluido (su SDK no es público).
 */
import { requireOptionalNativeModule } from 'expo';

export type TipoEquipo = 'sunmi' | 'zebra' | 'pax' | 'otro';
export interface InfoEquipo { fabricante: string; marca: string; modelo: string; android: number; tipo: TipoEquipo }
export interface CodigoLeido { codigo: string; origen: 'sunmi' | 'zebra'; tipo: string }
export interface EquipoBluetooth { nombre: string; direccion: string }

type Suscripcion = { remove(): void };
type ModuloNativo = {
  info(): InfoEquipo;
  sunmiDisponible(): Promise<boolean>;
  sunmiEstado(): Promise<{ estado: number; papel: number }>;
  imprimirSunmi(datosBase64: string): Promise<boolean>;
  configurarDataWedge(): Promise<boolean>;
  listarBluetooth(): Promise<EquipoBluetooth[]>;
  imprimirBluetooth(direccion: string, datosBase64: string): Promise<boolean>;
  addListener(evento: 'onCodigo', fn: (e: CodigoLeido) => void): Suscripcion;
};

const nativo = requireOptionalNativeModule<ModuloNativo>('AelaTerminal');

function exigir(): ModuloNativo {
  if (!nativo) throw new Error('Esta función necesita la app instalada (APK) en un equipo Android.');
  return nativo;
}

export function disponible(): boolean {
  return nativo != null;
}

export function infoEquipo(): InfoEquipo | null {
  try { return nativo ? nativo.info() : null; } catch { return null; }
}

export async function sunmiDisponible(): Promise<boolean> {
  if (!nativo) return false;
  try { return await nativo.sunmiDisponible(); } catch { return false; }
}

/** Texto del estado de la impresora Sunmi (códigos de la documentación de Sunmi). */
export function textoEstadoSunmi(estado: number): string {
  const textos: Record<number, string> = {
    1: 'Lista', 2: 'Preparándose', 3: 'Error de comunicación', 4: 'Sin papel', 5: 'Sobrecalentada',
    6: 'Tapa abierta', 7: 'Error de la cuchilla', 8: 'Cuchilla recuperada', 9: 'Sin marca negra', 505: 'Sin impresora', 507: 'Actualizando',
  };
  return textos[estado] || (estado < 0 ? 'No disponible' : `Estado ${estado}`);
}

export async function sunmiEstado() { return exigir().sunmiEstado(); }
export async function imprimirSunmi(datosBase64: string) { await exigir().imprimirSunmi(datosBase64); }
export async function configurarDataWedge() { await exigir().configurarDataWedge(); }
export async function listarBluetooth() { return exigir().listarBluetooth(); }
export async function imprimirBluetooth(direccion: string, datosBase64: string) { await exigir().imprimirBluetooth(direccion, datosBase64); }

/** Escucha el lector integrado. Devuelve la función para dejar de escuchar. */
export function escucharLector(fn: (e: CodigoLeido) => void): () => void {
  if (!nativo) return () => {};
  const s = nativo.addListener('onCodigo', fn);
  return () => s.remove();
}
