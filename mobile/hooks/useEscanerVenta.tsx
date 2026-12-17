/**
 * useEscanerVenta — cámara para agregar productos a una venta, pedido o
 * comanda, igual que la web:
 *  - lee el código y agrega el producto (la cámara sigue abierta);
 *  - si el código no existe y el usuario puede crear productos, abre
 *    "Crear producto" con el código cargado y, al guardar, lo agrega;
 *  - si no puede crear productos, solo avisa.
 *
 * Uso:
 *   const escaner = useEscanerVenta(agregarProducto);
 *   <TouchableOpacity onPress={escaner.abrir}>…</TouchableOpacity>
 *   {escaner.elementos}
 */
import { useCallback, useState } from 'react';
import EscanerCamara from '../components/EscanerCamara';
import CrearProductoRapido from '../components/CrearProductoRapido';
import { useAuth } from '../context/AuthContext';
import { buscarProductoPorCodigo } from '../utils/lectorCodigos';
import type { Producto } from '../types';

export function useEscanerVenta(
  agregar: (producto: Producto) => void,
  { titulo = 'Agregar productos con la cámara', continuo = true }: { titulo?: string; continuo?: boolean } = {},
) {
  const { puede } = useAuth();
  const [visible, setVisible] = useState(false);
  const [codigoNuevo, setCodigoNuevo] = useState<string | null>(null);
  const puedeCrear = puede('productos.gestionar');

  const alLeer = useCallback(async (codigo: string) => {
    let producto: Producto | null;
    try {
      producto = await buscarProductoPorCodigo(codigo);
    } catch {
      throw new Error('Sin conexión: no se pudo buscar el producto.');
    }
    if (producto) {
      agregar(producto);
      return `✓ ${producto.nombre} agregado`;
    }
    if (puedeCrear) {
      setVisible(false);
      setCodigoNuevo(codigo);
      return undefined;
    }
    throw new Error(`El código ${codigo} no está en el catálogo.`);
  }, [agregar, puedeCrear]);

  const elementos = (
    <>
      <EscanerCamara
        visible={visible}
        titulo={titulo}
        continuo={continuo}
        onCodigo={alLeer}
        onCerrar={() => setVisible(false)}
      />
      <CrearProductoRapido
        codigo={codigoNuevo}
        onCerrar={() => setCodigoNuevo(null)}
        onCreado={(producto) => {
          setCodigoNuevo(null);
          if (producto) agregar(producto);
        }}
      />
    </>
  );

  return { abrir: () => setVisible(true), elementos };
}
