import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
// Trade-in: equipos usados recibidos como parte de pago, con su saldo a favor.
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { useAuth } from '../../context/useAuth';
import { tienePermiso } from '../../utils/roles';
import Badge from './Badge';
import { dinero, fecha } from './equiposUtils';
import { ESTADOS_TRADEIN } from './tradeInUtils';
import './Equipos.css';

export default function ListaTradeIn() {
  const navigate = useNavigate();
  const { usuario } = useAuth();
  const puedeRecibir = tienePermiso(usuario?.rol, 'tradein.aprobar', usuario?.permisosExtra);
  const [lista, setLista] = useState(null);
  const [estado, setEstado] = useState('');
  const [q, setQ] = useState('');

  const cargar = useCallback(() => {
    api.get('/trade-in', { params: { estado: estado || undefined, q: q.trim() || undefined } })
      .then((r) => setLista(r.data.data || []))
      .catch((e) => { toast.error(e.response?.data?.mensaje || 'No se pudo cargar'); setLista([]); });
  }, [estado, q]);

  useEffect(() => {
    const t = setTimeout(cargar, 300);
    return () => clearTimeout(t);
  }, [cargar]);

  const saldoTotal = (lista || []).filter((t) => t.estado !== 'ANULADO').reduce((s, t) => s + (Number(t.saldo) || 0), 0);

  return (
    <div className="eqp-page">
      <div className="eqp-header">
        <div>
          <h1>Trade-in</h1>
          <p className="eqp-muted">Equipos usados recibidos como parte de pago. El valor queda a favor del cliente y se aplica al facturarle (POS o nueva factura, forma de pago "Equipo recibido").</p>
        </div>
        {puedeRecibir && (
          <div className="eqp-acciones">
            <AccionEscritura type="button" className="btn-primary" onClick={() => navigate('/equipos/trade-in/nuevo')}>+ Recibir equipo usado</AccionEscritura>
          </div>
        )}
      </div>

      <div className="eqp-filtros">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cliente, cédula, IMEI o N.°" />
        <select value={estado} onChange={(e) => setEstado(e.target.value)}>
          <option value="">Todos</option>
          {Object.entries(ESTADOS_TRADEIN).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </select>
      </div>

      {lista === null ? <div className="eqp-vacio">Cargando…</div> : lista.length === 0 ? (
        <div className="eqp-vacio">No hay trade-in registrados{estado || q ? ' con ese filtro' : ''}.</div>
      ) : (
        <div className="eqp-card" style={{ padding: 0 }}>
          <table className="eqp-tabla">
            <thead>
              <tr><th>N.°</th><th className="eqp-ocultar-movil">Fecha</th><th>Cliente</th><th>Equipo</th><th>Valor</th><th>Saldo</th><th>Estado</th></tr>
            </thead>
            <tbody>
              {lista.map((t) => (
                <tr key={t.id} className="eqp-click" onClick={() => navigate(`/equipos/trade-in/${t.id}`)}>
                  <td>{t.numero}</td>
                  <td className="eqp-ocultar-movil">{fecha(t.fecha)}</td>
                  <td>{t.cliente?.razonSocial || '—'}<div className="eqp-muted">{t.cliente?.identificacion}</div></td>
                  <td>{t.equipo?.modelo || t.producto?.nombre || '—'}<div className="eqp-muted eqp-mono">{t.equipo?.identificadorPrincipal}</div></td>
                  <td>{dinero(t.valorAcordado)}</td>
                  <td>{t.estado === 'ANULADO' ? '—' : dinero(t.saldo)}</td>
                  <td><Badge mapa={ESTADOS_TRADEIN} valor={t.estado} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="eqp-muted" style={{ padding: '8px 12px', margin: 0 }}>Saldo a favor de clientes en esta lista: <b>{dinero(saldoTotal)}</b></p>
        </div>
      )}
    </div>
  );
}
