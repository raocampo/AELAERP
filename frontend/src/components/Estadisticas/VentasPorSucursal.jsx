// ============================================================
//  Ventas por sucursal y punto de venta (Sucursales fase 4, 2026-12-21).
//  Rango de fechas libre; con stock por sucursal, también el valor del
//  inventario de cada sucursal. Se oculta si la empresa factura desde un
//  solo punto de venta y no lleva stock por sucursal (no aportaría nada).
// ============================================================
import { Fragment, useCallback, useEffect, useState } from 'react';
import api from '../../services/api';
import { hoyLocal } from '../../utils/fecha';
import { descargarCsvLocal } from '../../utils/exportCsv';

const fmt = (n) => new Intl.NumberFormat('es-EC', { style: 'currency', currency: 'USD' }).format(Number(n || 0));

export default function VentasPorSucursal() {
  const hoy = hoyLocal();
  const [desde, setDesde] = useState(`${hoy.slice(0, 7)}-01`);
  const [hasta, setHasta] = useState(hoy);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [abiertas, setAbiertas] = useState({});

  const cargar = useCallback(async () => {
    setError('');
    try {
      const res = await api.get('/estadisticas/ventas-por-sucursal', { params: { desde, hasta } });
      setData(res.data?.data || null);
    } catch (e) {
      setError(e.response?.data?.mensaje || 'No se pudieron cargar las ventas por sucursal');
    }
  }, [desde, hasta]);

  useEffect(() => { cargar(); }, [cargar]);

  if (!data && !error) return null;
  const puntos = (data?.sucursales || []).reduce((acc, s) => acc + s.puntos.length, 0);
  if (data && !data.inventario && (data.sucursales || []).length <= 1 && puntos <= 1) return null;

  const exportar = () => {
    const filas = [['Sucursal', 'Punto de venta', 'Facturas', 'Notas de venta', 'Total facturas', 'Total notas', 'IVA', 'Total', 'Ticket promedio']];
    for (const s of data.sucursales) {
      for (const p of s.puntos) {
        filas.push([s.nombre, p.codigo + (p.descripcion ? ` ${p.descripcion}` : ''), p.facturas, p.notas, p.totalFacturas, p.totalNotas, p.iva, p.total, p.ticketPromedio]);
      }
    }
    descargarCsvLocal(filas, `ventas-por-sucursal-${data.desde}-a-${data.hasta}.csv`);
  };

  return (
    <div className="est-card">
      <div className="est-suc-head">
        <h2>Ventas por sucursal y punto de venta</h2>
        <div className="est-suc-filtros">
          <label>Desde <input type="date" value={desde} max={hasta} onChange={(e) => setDesde(e.target.value)} /></label>
          <label>Hasta <input type="date" value={hasta} min={desde} onChange={(e) => setHasta(e.target.value)} /></label>
          {data?.sucursales?.length > 0 && <button type="button" className="btn-secondary" onClick={exportar}>⬇ CSV</button>}
        </div>
      </div>
      {error && <div className="est-error">{error}</div>}
      {data && (
        <>
          {data.sucursales.length === 0 ? (
            <div className="est-empty">Sin ventas en el período.</div>
          ) : (
            <div className="est-table-wrap">
              <table className="est-table">
                <thead>
                  <tr>
                    <th>Sucursal / punto de venta</th>
                    <th>Facturas</th>
                    <th>Notas de venta</th>
                    <th>IVA</th>
                    <th>Total</th>
                    <th>Comprobantes</th>
                    <th>Ticket promedio</th>
                    <th>Participación</th>
                  </tr>
                </thead>
                <tbody>
                  {data.sucursales.map((s) => (
                    <Fragment key={s.establecimiento}>
                      <tr className="est-suc-fila" onClick={() => setAbiertas((a) => ({ ...a, [s.establecimiento]: !a[s.establecimiento] }))}>
                        <td>
                          <strong>{abiertas[s.establecimiento] ? '▾' : '▸'} {s.nombre}{s.esMatriz ? ' ★' : ''}</strong>
                          <small className="est-suc-cod"> {s.establecimiento}</small>
                        </td>
                        <td>{fmt(s.totalFacturas)}</td>
                        <td>{fmt(s.totalNotas)}</td>
                        <td>{fmt(s.iva)}</td>
                        <td className="est-td-total">{fmt(s.total)}</td>
                        <td>{s.comprobantes}</td>
                        <td>{fmt(s.ticketPromedio)}</td>
                        <td>
                          <div className="est-suc-barra" title={`${s.participacionPct}%`}>
                            <i style={{ width: `${Math.max(0, Math.min(100, s.participacionPct))}%` }} />
                            <span>{s.participacionPct}%</span>
                          </div>
                        </td>
                      </tr>
                      {abiertas[s.establecimiento] && s.puntos.map((p) => (
                        <tr key={p.codigo} className="est-suc-punto">
                          <td>{p.codigo}{p.descripcion ? ` · ${p.descripcion}` : ''}</td>
                          <td>{fmt(p.totalFacturas)}</td>
                          <td>{fmt(p.totalNotas)}</td>
                          <td>{fmt(p.iva)}</td>
                          <td>{fmt(p.total)}</td>
                          <td>{p.comprobantes}</td>
                          <td>{fmt(p.ticketPromedio)}</td>
                          <td />
                        </tr>
                      ))}
                    </Fragment>
                  ))}
                  <tr className="est-suc-total">
                    <td>Total</td>
                    <td colSpan={3} />
                    <td className="est-td-total">{fmt(data.total)}</td>
                    <td>{data.comprobantes}</td>
                    <td colSpan={2} />
                  </tr>
                </tbody>
              </table>
            </div>
          )}
          <small className="est-suc-nota">
            Facturas autorizadas y notas de venta no anuladas, por la sucursal (establecimiento) y punto de venta con que se numeraron.
          </small>

          {data.inventario && (
            <>
              <h3 className="est-suc-sub">Valor del inventario por sucursal (hoy)</h3>
              <div className="est-table-wrap">
                <table className="est-table">
                  <thead>
                    <tr><th>Sucursal</th><th>Unidades</th><th>Valor al costo</th><th>Productos sin stock</th></tr>
                  </thead>
                  <tbody>
                    {data.inventario.map((v) => (
                      <tr key={v.sucursalId}>
                        <td>{v.nombre}{v.esMatriz ? ' ★' : ''}</td>
                        <td>{Number(v.unidades).toLocaleString('es-EC')}</td>
                        <td className="est-td-total">{fmt(v.valor)}</td>
                        <td>{v.productosSinStock}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
