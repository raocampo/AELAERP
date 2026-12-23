// ============================================================
//  Stock por sucursal (Sucursales fase 3, 2026-12-21).
//  Tabla producto × sucursal y transferencias entre sucursales. La Matriz
//  tiene el resto del total (ver backend/utils/stockSucursal.js).
// ============================================================
import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { normalizarDecimal } from '../../utils/formato';

const fmt = (n) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 3 });

export default function StockPorSucursal({ busqueda = '', onCambio }) {
  const [datos, setDatos] = useState(null);
  const [page, setPage] = useState(1);
  const [cargando, setCargando] = useState(false);
  const [transferir, setTransferir] = useState(null); // { producto, desde, hacia, cantidad, observacion }
  const [enviando, setEnviando] = useState(false);

  const cargar = useCallback(async () => {
    setCargando(true);
    try {
      const { data } = await api.get('/inventario/stock-sucursales', { params: { busqueda: busqueda || undefined, page, limit: 50 } });
      setDatos(data?.data || null);
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'No se pudo cargar el stock por sucursal');
    } finally {
      setCargando(false);
    }
  }, [busqueda, page]);

  useEffect(() => { cargar(); }, [cargar]);
  useEffect(() => { setPage(1); }, [busqueda]);

  const sucursales = datos?.sucursales || [];
  const activas = sucursales.filter((s) => s.activo);
  const totalPaginas = Math.max(1, Math.ceil((datos?.total || 0) / 50));

  const abrirTransferencia = (producto) => {
    // Por defecto, desde la sucursal con más stock hacia la primera otra.
    const conStock = [...activas].sort((a, b) => (producto.porSucursal[b.id] || 0) - (producto.porSucursal[a.id] || 0));
    const desde = conStock[0]?.id || '';
    const hacia = activas.find((s) => s.id !== desde)?.id || '';
    setTransferir({ producto, desde, hacia, cantidad: '', observacion: '' });
  };

  const enviarTransferencia = async (e) => {
    e.preventDefault();
    setEnviando(true);
    try {
      const { data } = await api.post('/inventario/transferencias', {
        productoId: transferir.producto.id,
        desdeSucursalId: Number(transferir.desde),
        haciaSucursalId: Number(transferir.hacia),
        cantidad: Number(transferir.cantidad),
        observacion: transferir.observacion || undefined,
      });
      toast.success(data?.mensaje || 'Transferencia registrada');
      setTransferir(null);
      await cargar();
      onCambio?.();
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'No se pudo registrar la transferencia');
    } finally {
      setEnviando(false);
    }
  };

  const disponibleOrigen = transferir ? Number(transferir.producto.porSucursal[transferir.desde] || 0) : 0;

  return (
    <section className="prod-card">
      <div className="prod-section-head">
        <div>
          <h2 style={{ margin: 0 }}>Stock por sucursal <span className="prod-count">({datos?.total ?? 0})</span></h2>
          <small style={{ color: '#64748b' }}>
            Cada venta, compra o ajuste descuenta o suma en la sucursal de la caja donde se registra. La Matriz tiene el resto del total.
          </small>
        </div>
        <button className="btn-secondary" onClick={cargar} disabled={cargando}>{cargando ? 'Cargando…' : 'Actualizar'}</button>
      </div>

      <div className="prod-table-wrap">
        <table className="prod-table">
          <thead>
            <tr>
              <th>Código</th>
              <th>Producto</th>
              {sucursales.map((s) => (
                <th key={s.id} className="text-right" title={`Establecimiento ${s.establecimiento}`}>
                  {s.nombre}{s.esMatriz ? ' ★' : ''}{!s.activo ? ' (inactiva)' : ''}
                </th>
              ))}
              <th className="text-right">Total</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {(datos?.items || []).map((p) => (
              <tr key={p.id}>
                <td style={{ fontSize: '.82rem' }}>{p.codigoPrincipal}</td>
                <td>{p.nombre}</td>
                {sucursales.map((s) => {
                  const v = Number(p.porSucursal[s.id] || 0);
                  return (
                    <td key={s.id} className="text-right" style={{ color: v < 0 ? '#dc2626' : v === 0 ? '#94a3b8' : undefined }}>
                      {fmt(v)}
                    </td>
                  );
                })}
                <td className="text-right"><strong>{fmt(p.stockActual)}</strong></td>
                <td>
                  {activas.length > 1 && (
                    <button type="button" className="btn-secondary" style={{ padding: '.25rem .6rem', fontSize: '.8rem' }} onClick={() => abrirTransferencia(p)}>
                      ⇄ Transferir
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {datos && datos.items.length === 0 && (
              <tr><td colSpan={sucursales.length + 4} className="prod-empty">
                {busqueda ? `Ningún producto con control de stock coincide con "${busqueda}".` : 'No hay productos con control de stock.'}
              </td></tr>
            )}
          </tbody>
        </table>
      </div>
      {totalPaginas > 1 && (
        <div className="prod-pagination">
          <button className="btn-secondary" disabled={page <= 1} onClick={() => setPage((x) => x - 1)}>← Ant.</button>
          <span className="prod-pag-info">Pág. <strong>{page}</strong> / <strong>{totalPaginas}</strong></span>
          <button className="btn-secondary" disabled={page >= totalPaginas} onClick={() => setPage((x) => x + 1)}>Sig. →</button>
        </div>
      )}
      {activas.length < 2 && datos && (
        <p style={{ color: '#64748b', fontSize: '.85rem' }}>
          Para transferir stock cree otra sucursal en Configuración → Sucursales y puntos de venta.
        </p>
      )}

      {transferir && (
        <div className="prod-modal-overlay" onClick={() => setTransferir(null)}>
          <div className="prod-modal" onClick={(e) => e.stopPropagation()}>
            <div className="prod-modal-head">
              <h2>Transferir entre sucursales</h2>
              <button className="prod-modal-close" onClick={() => setTransferir(null)}>✕</button>
            </div>
            <form className="prod-form prod-modal-body" onSubmit={enviarTransferencia}>
              <p className="full" style={{ margin: 0 }}><strong>{transferir.producto.codigoPrincipal}</strong> — {transferir.producto.nombre}</p>
              <label>
                <span>Desde</span>
                <select value={transferir.desde} onChange={(e) => {
                  const desde = Number(e.target.value);
                  setTransferir((t) => ({
                    ...t,
                    desde,
                    hacia: Number(t.hacia) === desde ? (activas.find((s) => s.id !== desde)?.id || '') : t.hacia,
                  }));
                }} required>
                  {sucursales.map((s) => (
                    <option key={s.id} value={s.id}>{s.nombre} ({fmt(transferir.producto.porSucursal[s.id])})</option>
                  ))}
                </select>
              </label>
              <label>
                <span>Hacia</span>
                <select value={transferir.hacia} onChange={(e) => setTransferir((t) => ({ ...t, hacia: Number(e.target.value) }))} required>
                  {activas.filter((s) => s.id !== Number(transferir.desde)).map((s) => (
                    <option key={s.id} value={s.id}>{s.nombre} ({fmt(transferir.producto.porSucursal[s.id])})</option>
                  ))}
                </select>
              </label>
              <label>
                <span>Cantidad (disponible {fmt(disponibleOrigen)})</span>
                <input type="text" inputMode="decimal" value={transferir.cantidad} required
                  onChange={(e) => setTransferir((t) => ({ ...t, cantidad: normalizarDecimal(e.target.value) }))} />
              </label>
              <label>
                <span>Observación</span>
                <input value={transferir.observacion} maxLength={300}
                  onChange={(e) => setTransferir((t) => ({ ...t, observacion: e.target.value }))} />
              </label>
              <div className="prod-actions full">
                <button type="button" className="btn-secondary" onClick={() => setTransferir(null)}>Cancelar</button>
                <button type="submit" className="btn-primary" disabled={enviando || !transferir.hacia || Number(transferir.desde) === Number(transferir.hacia)}>
                  {enviando ? 'Transfiriendo…' : 'Transferir'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
