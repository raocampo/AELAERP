/**
 * useEscanerVenta — cámara para agregar productos a una venta, pedido o
 * comanda, igual que la web:
 *  - lee el código y agrega el producto (la cámara sigue abierta);
 *  - si el código no existe y el usuario puede crear productos, abre
 *    "Crear producto" con el código cargado y, al guardar, lo agrega;
 *  - si no puede crear productos, solo avisa.
 *
 * Lector integrado (2026-12-21): en terminales Sunmi o Zebra con el lector
 * activado en Configuración → Terminal, cada código leído con el gatillo se
 * agrega igual que con la cámara, solo mientras la pantalla está a la vista.
 *
 * Uso:
 *   const escaner = useEscanerVenta(agregarProducto);
 *   <TouchableOpacity onPress={escaner.abrir}>…</TouchableOpacity>
 *   {escaner.elementos}
 */
import { useCallback, useRef, useState } from 'react';
import { Alert, Vibration } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { escucharLector } from '../modules/aela-terminal';
import { alCambiarConfigTerminal, obtenerConfigTerminal } from '../utils/terminal';
import { normalizarCodigo } from '../utils/lectorCodigos';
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

  // ── Lector integrado (gatillo de la terminal) ──
  const alLeerRef = useRef(alLeer);
  alLeerRef.current = alLeer;
  const ocupado = useRef(false);
  useFocusEffect(useCallback(() => {
    let quitar: () => void = () => {};
    let activo = true;
    const conectar = (lector: boolean) => {
      quitar();
      quitar = () => {};
      if (!lector || !activo) return;
      quitar = escucharLector(async ({ codigo }) => {
        const c = normalizarCodigo(codigo);
        if (!c || ocupado.current) return;
        ocupado.current = true;
        try {
          await alLeerRef.current(c);
        } catch (e: any) {
          Vibration.vibrate(300);
          Alert.alert('Código', e?.message || `No se pudo agregar el código ${c}`);
        } finally {
          ocupado.current = false;
        }
      });
    };
    obtenerConfigTerminal().then((cfg) => conectar(cfg.lector));
    const dejar = alCambiarConfigTerminal((cfg) => conectar(cfg.lector));
    return () => { activo = false; dejar(); quitar(); };
  }, []));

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
