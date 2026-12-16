// ====================================
// LectorCodigoProvider — celular vinculado como lector de códigos
// ====================================
// Mantiene la sesión con el celular (ver backend/routes/lectorRemoto.js) y
// entrega cada código leído a la pantalla abierta que lo pidió con
// useLectorCodigo (POS, factura, nota de venta, compra, etiquetas, activos).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../services/api';
import LectorCodigoContext from './lector-codigo-context';

const CLAVE = 'aela_lector_celular';
const ESPERA_MS = 25000;

function leerGuardada() {
  try { return JSON.parse(sessionStorage.getItem(CLAVE) || 'null'); } catch { return null; }
}

export default function LectorCodigoProvider({ children }) {
  const manejadores = useRef([]); // pila: el último registrado recibe los códigos
  const [cantidadPantallas, setCantidadPantallas] = useState(0);
  const [sesion, setSesion] = useState(leerGuardada);
  const [celularConectado, setCelularConectado] = useState(false);
  const [vinculando, setVinculando] = useState(false);

  const registrar = useCallback((fn) => {
    const entrada = { fn };
    manejadores.current.push(entrada);
    setCantidadPantallas(manejadores.current.length);
    return () => {
      manejadores.current = manejadores.current.filter((m) => m !== entrada);
      setCantidadPantallas(manejadores.current.length);
    };
  }, []);

  const entregar = useCallback((codigo) => {
    const destino = manejadores.current[manejadores.current.length - 1];
    if (destino) {
      destino.fn(codigo);
    } else {
      toast(`Código leído: ${codigo}. Abra el POS, una factura, una compra o las etiquetas para usarlo.`, { icon: '📱' });
    }
  }, []);

  const guardar = (s) => {
    setSesion(s);
    if (s) sessionStorage.setItem(CLAVE, JSON.stringify(s));
    else sessionStorage.removeItem(CLAVE);
  };

  const vincular = useCallback(async () => {
    setVinculando(true);
    try {
      const res = await api.post('/lector-remoto/sesiones', { origen: window.location.origin });
      guardar(res.data.data);
      setCelularConectado(false);
      return res.data.data;
    } catch (err) {
      toast.error(err.response?.data?.error || 'No se pudo preparar el lector con celular.');
      return null;
    } finally {
      setVinculando(false);
    }
  }, []);

  const desvincular = useCallback(async () => {
    const actual = sesion;
    guardar(null);
    setCelularConectado(false);
    if (actual?.id) await api.delete(`/lector-remoto/sesiones/${actual.id}`).catch(() => {});
  }, [sesion]);

  // Consulta larga: espera códigos nuevos mientras haya una sesión.
  useEffect(() => {
    if (!sesion?.id) return undefined;
    let activo = true;
    // El último código entregado se guarda para no repetirlos al recargar la página.
    let desde = leerGuardada()?.ultimo || 0;
    const avanzar = (n) => {
      desde = n;
      const g = leerGuardada();
      if (g?.id === sesion.id) sessionStorage.setItem(CLAVE, JSON.stringify({ ...g, ultimo: n }));
    };
    const controlador = new AbortController();
    let timer = null;

    const ciclo = async () => {
      if (!activo) return;
      try {
        const res = await api.get(`/lector-remoto/sesiones/${sesion.id}/codigos`, {
          params: { desde, espera: ESPERA_MS },
          signal: controlador.signal,
          timeout: ESPERA_MS + 15000,
        });
        if (!activo) return;
        const datos = res.data.data;
        setCelularConectado(Boolean(datos.celularConectado));
        for (const c of datos.codigos || []) {
          if (c.n > desde) { avanzar(c.n); entregar(c.codigo); }
        }
        timer = setTimeout(ciclo, 50);
      } catch (err) {
        if (!activo || controlador.signal.aborted) return;
        if (err.response?.status === 404) {
          guardar(null);
          setCelularConectado(false);
          toast('El celular se desvinculó (el enlace caducó o el servidor se actualizó). Vuelva a vincularlo si lo necesita.', { icon: '📱' });
          return;
        }
        // Sin conexión o servidor reiniciándose: reintentar.
        timer = setTimeout(ciclo, 3000);
      }
    };
    ciclo();

    return () => {
      activo = false;
      clearTimeout(timer);
      controlador.abort();
    };
  }, [sesion?.id, entregar]);

  const valor = useMemo(() => ({
    registrar,
    sesion,
    celularConectado,
    vinculando,
    vincular,
    desvincular,
    hayPantallaLectora: cantidadPantallas > 0,
  }), [registrar, sesion, celularConectado, vinculando, vincular, desvincular, cantidadPantallas]);

  return <LectorCodigoContext.Provider value={valor}>{children}</LectorCodigoContext.Provider>;
}
