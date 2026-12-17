/**
 * aela-impresora-red — envío directo de tickets ESC/POS por TCP.
 * Módulo nativo propio (solo Android). En iOS, Expo Go o la web no existe:
 * `disponible()` devuelve false y la app usa el servidor/agente o el PDF.
 */
import { requireOptionalNativeModule } from 'expo';

type ModuloNativo = {
  enviar(host: string, puerto: number, datosBase64: string, timeoutMs: number): Promise<boolean>;
};

const nativo = requireOptionalNativeModule<ModuloNativo>('AelaImpresoraRed');

export function disponible(): boolean {
  return nativo != null;
}

export async function enviar(host: string, puerto: number, datosBase64: string, timeoutMs = 5000): Promise<void> {
  if (!nativo) throw new Error('La impresión directa por red no está disponible en este dispositivo.');
  await nativo.enviar(host, puerto, datosBase64, timeoutMs);
}
