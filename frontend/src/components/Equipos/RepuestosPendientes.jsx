import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
// Repuestos pendientes de las órdenes de servicio abiertas (2026-12-20): lo
// que bodega debe entregar al técnico y lo que hay que pedir al proveedor.
// Llegan aquí los avisos de la campana.
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { useAuth } from '../../context/useAuth';
import { tienePermiso } from '../../utils/roles';
import { ESTADOS_ORDEN, fecha } from './equiposUtils';
import './Equipos.css';

const GRUPOS = [
  { clave: 'entregar', titulo: '📦 Por entregar al técnico', ayuda: 'Hay stock en bodega: al entregarlo sale del inventario ligado a la orden.' },
  { clave: 'pedir', titulo: '⚠️ Por pedir', ayuda: 'Sin stock suficiente o no registrados en productos.' },
  { clave: 'pedidos', titulo: '🛒 Pedidos al proveedor', ayuda: 'Marque «Llegó» cuando ingrese a bodega: se avisa al técnico y a recepción.' },
];

function grupo(f) {
  if (f.pedido?.estado === 'PEDIDO') return 'pedidos';
  if (f.abastecimiento === 'EN_BODEGA' || f.pedido?.estado === 'RECIBIDO') return 'entregar';
  return 'pedir';
}

export default function RepuestosPendientes() {
  const navigate = useNavigate();
  const { usuario } = useAuth();
  const puede = (p) => tienePermiso(usuario?.rol, p, usuario?.permisosExtra);
  const puedeBodega = puede('inventario.gestionar') || puede('equipos.gestionar');
  const puedeVerOrden = ['servicio.recepcion', 'servicio.tecnico', 'servicio.entregar', 'equipos.gestionar'].some(puede);
  const [filas, setFilas] = useState(null);
  const [ocupado, setOcupado] = useState(null);

  const cargar = useCallback(() => {
    api.get('/servicio-tecnico/repuestos-pendientes')
      .then((r) => setFilas(r.data.data || []))
      .catch((e) => { setFilas([]); toast.error(e.response?.data?.mensaje || 'No se pudieron cargar los repuestos'); });
  }, []);
  useEffect(() => { cargar(); }, [cargar]);

  const accion = async (f, tipo) => {
    setOcupado(`${f.ordenId}-${f.uid}`);
    try {
      if (tipo === 'entregar') {
        await api.post(`/servicio-tecnico/ordenes/${f.ordenId}/bodega/entregar`, { uid: f.uid });
        toast.success(`Entregado: ${f.descripcion}`);
      } else {
        const r = await api.post(`/servicio-tecnico/ordenes/${f.ordenId}/repuestos/${f.uid}/pedido`, { estado: tipo });
        toast.success(r.data.mensaje || 'Actualizado');
      }
      cargar();
    } catch (e) {
      toast.error(e.response?.data?.mensaje || 'No se pudo completar');
    } finally {
      setOcupado(null);
    }
  };

  return (
    <div className="eqp-page">
      <div className="eqp-header">
        <div>
          <h1>📦 Repuestos pendientes</h1>
          <p>Repuestos de las órdenes de servicio abiertas que bodega debe entregar o pedir.</p>
        </div>
        <div className="eqp-acciones">
          {puedeVerOrden && <button type="button" className="btn-secondary" onClick={() => navigate('/servicio-tecnico')}>← Órdenes de servicio</button>}
          <button type="button" className="btn-secondary" onClick={cargar}>↻ Actualizar</button>
        </div>
      </div>
      {filas === null ? <p>Cargando…</p> : filas.length === 0 ? (
        <div className="eqp-card"><p className="eqp-muted">No hay repuestos pendientes en las órdenes abiertas.</p></div>
      ) : GRUPOS.map((g) => {
        const lista = filas.filter((f) => grupo(f) === g.clave);
        if (!lista.length) return null;
        return (
          <div className="eqp-card" key={g.clave}>
            <h2>{g.titulo} ({lista.length})</h2>
            <p className="eqp-muted" style={{ marginTop: 0 }}>{g.ayuda}</p>
            <div style={{ overflowX: 'auto' }}>
              <table className="eqp-tabla">
                <thead><tr><th>Orden</th><th>Repuesto</th><th>Cant.</th><th>Stock</th><th className="eqp-ocultar-movil">Cliente</th><th>Técnico</th><th /></tr></thead>
                <tbody>
                  {lista.map((f) => {
                    const clave = `${f.ordenId}-${f.uid}`;
                    return (
                      <tr key={clave}>
                        <td>
                          {puedeVerOrden ? <button type="button" className="btn-link" onClick={() => navigate(`/servicio-tecnico/${f.ordenId}`)}>N.° {f.numero}</button> : `N.° ${f.numero}`}
                          <div className="eqp-muted" style={{ fontSize: 11 }}>{ESTADOS_ORDEN[f.estadoOrden]?.label || f.estadoOrden}</div>
                        </td>
                        <td>
                          {f.descripcion}{f.codigoPrincipal ? <span className="eqp-muted"> · {f.codigoPrincipal}</span> : ''}
                          {f.porCotizar && <div className="eqp-muted" style={{ fontSize: 11 }}>Precio por confirmar</div>}
                          {f.pedido?.estado === 'PEDIDO' && f.pedido.pedidoEn && <div className="eqp-muted" style={{ fontSize: 11 }}>Pedido el {fecha(f.pedido.pedidoEn)}</div>}
                          {f.pedido?.estado === 'RECIBIDO' && <div className="eqp-muted" style={{ fontSize: 11 }}>Llegó el {fecha(f.pedido.recibidoEn)}</div>}
                        </td>
                        <td>{f.cantidad}</td>
                        <td>{f.abastecimiento === 'NO_REGISTRADO' ? <span className="eqp-stock-no">No registrado</span> : <span className={f.abastecimiento === 'EN_BODEGA' ? 'eqp-stock-ok' : 'eqp-stock-no'}>{f.stock ?? '—'}</span>}</td>
                        <td className="eqp-ocultar-movil">{f.cliente}</td>
                        <td>{f.tecnico || <span className="eqp-muted">Sin asignar</span>}</td>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          {puedeBodega && g.clave === 'entregar' && f.codigoPrincipal && f.abastecimiento === 'EN_BODEGA' && (
                            <AccionEscritura type="button" className="btn-primary" disabled={ocupado === clave} onClick={() => accion(f, 'entregar')}>Entregar</AccionEscritura>
                          )}
                          {puedeBodega && g.clave === 'pedir' && <button type="button" className="btn-secondary" disabled={ocupado === clave} onClick={() => accion(f, 'PEDIDO')}>Marcar pedido</button>}
                          {puedeBodega && g.clave === 'pedidos' && <button type="button" className="btn-secondary" disabled={ocupado === clave} onClick={() => accion(f, 'RECIBIDO')}>Llegó</button>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {g.clave === 'entregar' && lista.some((f) => f.pedido?.estado === 'RECIBIDO' && f.abastecimiento !== 'EN_BODEGA') && (
              <p className="eqp-muted">Si un repuesto que llegó todavía no tiene stock, registre primero la compra (o regístrelo en productos) para poder entregarlo.</p>
            )}
          </div>
        );
      })}
    </div>
  );
}
