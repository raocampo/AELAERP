/**
 * Lector de códigos con la cámara — mismas reglas que la web
 * (frontend/src/utils/lectorCamara.js):
 *  - formatos habituales de productos y etiquetas;
 *  - el QR de vinculación (…/lector/<token>) NO es un producto;
 *  - códigos de hasta 300 caracteres.
 */
import api from '../services/api';
import type { Producto } from '../types';

/** Formatos para expo-camera (nombres de BarcodeType). */
export const FORMATOS_CAMARA = [
  'ean13', 'ean8', 'upc_a', 'upc_e', 'code128', 'code39', 'code93', 'itf14', 'codabar', 'qr',
] as const;

export const LARGO_MAXIMO = 300;

/** ¿Es el QR de vinculación del propio AELA (…/lector/<token>)? */
export function esEnlaceVinculacion(codigo: string): boolean {
  return /\/lector\/[\w-]{20,}/.test(String(codigo || ''));
}

/** Token del QR de vinculación, o null si no lo es. */
export function tokenDeEnlace(codigo: string): string | null {
  const m = String(codigo || '').match(/\/lector\/([\w-]{20,})/);
  return m ? m[1] : null;
}

/** Limpia el texto leído: sin espacios ni saltos al borde, máximo 300. */
export function normalizarCodigo(codigo: string): string {
  return String(codigo || '').replace(/[\r\n\t]+/g, '').trim().slice(0, LARGO_MAXIMO);
}

/** Producto cuyo código principal o auxiliar coincide exactamente (sin mayúsculas/minúsculas). */
export function elegirPorCodigo(lista: Producto[], codigo: string): Producto | null {
  const c = normalizarCodigo(codigo).toLowerCase();
  if (!c) return null;
  return lista.find((p) =>
    String(p.codigoPrincipal || '').toLowerCase() === c
    || String(p.codigoAuxiliar || '').toLowerCase() === c,
  ) || null;
}

/** Busca en el catálogo el producto con ese código exacto. */
export async function buscarProductoPorCodigo(codigo: string): Promise<Producto | null> {
  const c = normalizarCodigo(codigo);
  if (!c) return null;
  const res = await api.get('/productos/buscar', { params: { q: c } });
  return elegirPorCodigo(res.data?.data || [], c);
}
