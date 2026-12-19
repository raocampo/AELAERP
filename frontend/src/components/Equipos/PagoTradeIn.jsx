// Al cobrar (POS o nueva factura): si el cliente entregó un equipo usado
// (trade-in) y le queda saldo, se ofrece aplicarlo como forma de pago
// "Equipo recibido" (SRI 15, compensación de deudas). No aparece sin el
// módulo, con consumidor final o con el trade-in desactivado.
import { useEffect, useState } from 'react';
import api from '../../services/api';
import { dinero } from './equiposUtils';
import { useTradeInHabilitado } from './tradeInUtils';

export default function PagoTradeIn({ identificacion, aplicados = [], onAplicar, restante = null }) {
  const habilitado = useTradeInHabilitado();
  const [lista, setLista] = useState([]);
  const id = String(identificacion || '').trim();
  const valido = /^\d{10}$|^\d{13}$|^[A-Za-z0-9]{5,20}$/.test(id) && id !== '9999999999999';

  useEffect(() => {
    if (!habilitado || !valido) { setLista([]); return undefined; }
    let vivo = true;
    const t = setTimeout(() => {
      api.get('/trade-in/pendientes', { params: { identificacion: id } })
        .then((r) => { if (vivo) setLista(r.data.data || []); })
        .catch(() => { if (vivo) setLista([]); });
    }, 400);
    return () => { vivo = false; clearTimeout(t); };
  }, [habilitado, valido, id]);

  const disponibles = lista.filter((t) => !aplicados.includes(t.id));
  if (!habilitado || !disponibles.length) return null;
  return (
    <div className="pago-tradein" style={{ border: '1px solid #86efac', background: '#f0fdf4', borderRadius: 8, padding: '8px 10px', margin: '6px 0', fontSize: 13 }}>
      <b>El cliente tiene saldo por un equipo entregado:</b>
      {disponibles.map((t) => {
        const monto = restante !== null && restante > 0 ? Math.min(t.saldo, restante) : t.saldo;
        return (
          <div key={t.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 4 }}>
            <span>N.° {t.numero} · {t.equipo || 'Equipo'} · saldo <b>{dinero(t.saldo)}</b></span>
            <button type="button" className="btn-secondary" style={{ padding: '4px 10px' }} onClick={() => onAplicar({ ...t, monto: Number(monto.toFixed(2)) })}>
              Aplicar {dinero(monto)}
            </button>
          </div>
        );
      })}
    </div>
  );
}
