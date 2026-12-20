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

// ¿Se ofrece el saldo a favor del cliente al cobrar? (2026-12-20). Incluye
// los anticipos (módulo Anticipos de Cuentas por Cobrar, o el que dejó al
// recibir su equipo en el taller): en cualquier empresa Medium/Pro, o con el
// módulo Equipos (que suma los trade-ins). Devuelve la ruta a consultar o null.
export function useSaldoCliente() {
  const { sistema, usuario, esLite } = useAuth();
  const conPermiso = PERMISOS_PAGO.some((p) => tienePermiso(usuario?.rol, p, usuario?.permisosExtra));
  if (!conPermiso) return null;
  if (sistema?.equiposHabilitado) return '/trade-in/pendientes';
  return esLite ? null : '/anticipos/clientes/saldo';
}

// Saldo a favor (trade-in o anticipo) tal como lo devuelve
// GET /trade-in/pendientes → datos comunes de la línea de pago. Los dos se
// envían como forma de pago SRI 15 (compensación de deudas).
export function datosPagoSaldo(t) {
  const esAnticipo = t.tipo === 'ANTICIPO';
  return {
    saldoClave: t.clave || (esAnticipo ? `ANT-${t.anticipoId}` : `TI-${t.id}`),
    ...(esAnticipo ? { anticipoId: t.anticipoId } : { tradeInId: t.id }),
    saldoNumero: t.numero,
    saldoDisponible: t.saldo,
    etiqueta: esAnticipo ? etiquetaPagoAnticipo(t.numero, t.ordenNumero) : etiquetaPagoTradeIn(t.numero),
  };
}

export const etiquetaPagoAnticipo = (numero, ordenNumero = null) => `Anticipo ${numero}${ordenNumero ? ` (orden N.° ${ordenNumero})` : ''}`;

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
