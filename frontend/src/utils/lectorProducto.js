// Ayudas para crear productos con el lector (cámara o celular vinculado).

export const NOMBRE_CAMPO_CODIGO = {
  codigoPrincipal: 'Código principal',
  codigoAuxiliar: 'Código auxiliar',
};

/**
 * Campo del formulario de producto que llenará el próximo código leído:
 * el que eligió el usuario o, en automático, el primero vacío
 * (principal → auxiliar). Con ambos llenos, reemplaza el principal.
 */
export function campoDestinoLector(form, elegido) {
  if (elegido) return elegido;
  if (!String(form?.codigoPrincipal || '').trim()) return 'codigoPrincipal';
  if (!String(form?.codigoAuxiliar || '').trim()) return 'codigoAuxiliar';
  return 'codigoPrincipal';
}

/** Dirección para crear un producto con el código ya cargado. */
export function urlCrearProducto(codigo) {
  return `/productos?nuevo=${encodeURIComponent(String(codigo || '').trim())}`;
}
