// Al cobrar (POS o nueva factura): si el cliente tiene saldo a favor, se
// ofrece aplicarlo como forma de pago (SRI 15, compensación de deudas):
//   - el valor de un equipo usado que entregó (trade-in);
//   - un anticipo, p. ej. el que dejó al recibir su equipo en el taller
//     (2026-12-20).
// Los anticipos aparecen en cualquier empresa Medium/Pro; los trade-ins, con
// el módulo Equipos. No aparece con consumidor final.
import { useEffect, useState } from 'react';
import api from '../../services/api';
import { dinero } from './equiposUtils';
import { useSaldoCliente } from './tradeInUtils';

export default function PagoTradeIn({ identificacion, aplicados = [], onAplicar, restante = null }) {
  const ruta = useSaldoCliente();
  const habilitado = Boolean(ruta);
  const [lista, setLista] = useState([]);
  const id = String(identificacion || '').trim();
  const valido = /^\d{10}$|^\d{13}$|^[A-Za-z0-9]{5,20}$/.test(id) && id !== '9999999999999';

  useEffect(() => {
    if (!habilitado || !valido) { setLista([]); return undefined; }
    let vivo = true;
    const t = setTimeout(() => {
      api.get(ruta, { params: { identificacion: id } })
        .then((r) => { if (vivo) setLista(r.data.data || []); })
        .catch(() => { if (vivo) setLista([]); });
    }, 400);
    return () => { vivo = false; clearTimeout(t); };
  }, [habilitado, valido, id, ruta]);

  const clave = (t) => t.clave || `TI-${t.id}`;
  const disponibles = lista.filter((t) => !aplicados.includes(clave(t)));
  if (!habilitado || !disponibles.length) return null;
  return (
    <div className="pago-tradein" style={{ border: '1px solid #86efac', background: '#f0fdf4', borderRadius: 8, padding: '8px 10px', margin: '6px 0', fontSize: 13 }}>
      <b>El cliente tiene saldo a favor:</b>
      {disponibles.map((t) => {
        const monto = restante !== null && restante > 0 ? Math.min(t.saldo, restante) : t.saldo;
        const texto = t.tipo === 'ANTICIPO'
          ? `Anticipo ${t.numero}${t.ordenNumero ? ` · orden N.° ${t.ordenNumero}` : ''}`
          : `Equipo entregado N.° ${t.numero} · ${t.equipo || 'Equipo'}`;
        return (
          <div key={clave(t)} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 4 }}>
            <span>{texto} · saldo <b>{dinero(t.saldo)}</b></span>
            <button type="button" className="btn-secondary" style={{ padding: '4px 10px' }} onClick={() => onAplicar({ ...t, monto: Number(monto.toFixed(2)) })}>
              Aplicar {dinero(monto)}
            </button>
          </div>
        );
      })}
    </div>
  );
}
