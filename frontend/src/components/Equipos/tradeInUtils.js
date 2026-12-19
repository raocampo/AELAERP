// Trade-in (módulo Equipos, fase 4): textos compartidos.
import api from '../../services/api';
import { useAuth } from '../../context/useAuth';
import { tienePermiso } from '../../utils/roles';
import { reducirFoto } from './equiposUtils';

// ¿Se ofrece "Equipo recibido" al cobrar? (módulo, opción y permiso).
const PERMISOS_PAGO = ['tradein.aprobar', 'equipos.gestionar', 'facturacion.emitir', 'pos.usar'];
export function useTradeInHabilitado() {
  const { sistema, usuario } = useAuth();
  return Boolean(sistema?.equiposHabilitado)
    && sistema?.equiposOpciones?.tradeInHabilitado !== false
    && PERMISOS_PAGO.some((p) => tienePermiso(usuario?.rol, p, usuario?.permisosExtra));
}

// Etiqueta de la línea de pago con el valor de un equipo recibido.
export const etiquetaPagoTradeIn = (numero) => `Equipo recibido (trade-in N.° ${numero})`;

export const ESTADOS_TRADEIN = {
  REGISTRADO: { label: 'Con saldo', color: 'verde' },
  APLICADO: { label: 'Aplicado en venta', color: 'azul' },
  ANULADO: { label: 'Anulado', color: 'rojo' },
};

export const RESPUESTAS_REVISION = {
  OK: 'Bien',
  FALLA: 'Con falla',
  NA: 'No aplica',
};

// Fotos del equipo recibido (se reducen antes de subir, como en el taller).
export async function subirFotosTradeIn(id, archivos) {
  let ok = 0;
  for (const original of archivos) {
    const archivo = await reducirFoto(original);
    const fd = new FormData();
    fd.append('foto', archivo);
    try {
      await api.post(`/trade-in/${id}/fotos`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      ok++;
    } catch {
      /* se informa el total subido */
    }
  }
  return ok;
}

export async function urlFotoTradeIn(fid) {
  const r = await api.get(`/trade-in/fotos/${fid}`, { responseType: 'blob' });
  return URL.createObjectURL(r.data);
}

export async function abrirActaTradeIn(id) {
  const r = await api.get(`/trade-in/${id}/acta`, { responseType: 'blob' });
  const url = URL.createObjectURL(new Blob([r.data], { type: 'application/pdf' }));
  window.open(url, '_blank');
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
