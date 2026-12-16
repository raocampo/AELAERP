import { useContext, useEffect, useRef } from 'react';
import LectorCodigoContext from './lector-codigo-context';

/**
 * La pantalla que lo usa recibe los códigos leídos con el celular vinculado
 * como lector (botón 📱 Lector celular). Si hay varias pantallas registradas,
 * los recibe la última que se abrió (p. ej. una ventana sobre el formulario).
 *
 *   useLectorCodigo((codigo) => agregarPorCodigo(codigo));
 *   useLectorCodigo(handler, { activo: !guardando });
 */
export function useLectorCodigo(manejador, { activo = true } = {}) {
  const { registrar } = useContext(LectorCodigoContext);
  const ref = useRef(manejador);
  useEffect(() => { ref.current = manejador; });
  useEffect(() => {
    if (!activo) return undefined;
    return registrar((codigo) => ref.current?.(codigo));
  }, [registrar, activo]);
}

export function useLectorRemoto() {
  return useContext(LectorCodigoContext);
}
