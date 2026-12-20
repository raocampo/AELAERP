// Tabla de servicio y repuestos de una orden de servicio (detalle y
// recepción). Busca en productos con su stock; cada repuesto guardado muestra
// si está en bodega o hay que pedirlo (2026-12-20).
import { useEffect, useRef, useState } from 'react';
import api from '../../services/api';
import { dinero, fecha } from './equiposUtils';

// Estado de abastecimiento de un repuesto ya guardado (2026-12-20).
function EstadoRepuesto({ it, ab, puedeBodega, cerrada, onPedido }) {
  if (!ab || it.bodega) return null;
  const pedido = it.pedido?.estado;
  let texto;
  let clase = 'info';
  if (pedido === 'RECIBIDO') texto = '✅ Llegó a bodega: listo para entregar al técnico';
  else if (pedido === 'PEDIDO') { texto = `🛒 Pedido al proveedor${it.pedido.pedidoEn ? ` el ${fecha(it.pedido.pedidoEn)}` : ''}`; clase = 'espera'; }
  else if (ab.estado === 'EN_BODEGA') texto = `📦 En bodega (stock ${Number(ab.stock)})`;
  else if (ab.estado === 'SIN_STOCK') { texto = `⚠️ Sin stock suficiente (hay ${Number(ab.stock)}) — bodega debe pedirlo`; clase = 'falta'; }
  else if (ab.estado === 'NO_REGISTRADO') { texto = '⚠️ No está en productos — bodega debe pedirlo'; clase = 'falta'; }
  else return null;
  return (
    <div className={`eqp-abast eqp-abast-${clase}`}>
      {texto}
      {puedeBodega && !cerrada && pedido !== 'RECIBIDO' && (ab.estado !== 'EN_BODEGA' || pedido) && (
        <>
          {' · '}
          {pedido !== 'PEDIDO' && <button type="button" className="btn-link" onClick={() => onPedido(it, 'PEDIDO')}>Marcar pedido</button>}
          {pedido === 'PEDIDO' && <button type="button" className="btn-link" onClick={() => onPedido(it, 'RECIBIDO')}>Marcar que llegó</button>}
        </>
      )}
    </div>
  );
}

export default function ItemsEditor({ items, guardados, onChange, deshabilitado, puedeBodega, cerrada, onBodega, abastecimiento = {}, onPedido }) {
  const [busq, setBusq] = useState({ i: null, res: [], texto: '' });
  const t = useRef(null);
  useEffect(() => () => clearTimeout(t.current), []);
  const set = (i, campo, val) => onChange(items.map((it, j) => (j === i ? { ...it, [campo]: val } : it)));
  const buscar = (i, texto) => {
    onChange(items.map((it, j) => (j === i ? { ...it, descripcion: texto, ...(it.bodega ? {} : { productoId: null }) } : it)));
    clearTimeout(t.current);
    if (texto.trim().length < 2) { setBusq({ i: null, res: [], texto: '' }); return; }
    t.current = setTimeout(() => {
      api.get('/productos/buscar', { params: { q: texto.trim() } })
        .then((r) => setBusq({ i, res: r.data?.data || [], texto: texto.trim() }))
        .catch(() => setBusq({ i, res: [], texto: texto.trim(), error: true }));
    }, 250);
  };
  const elegir = (i, p) => {
    onChange(items.map((it, j) => (j === i ? {
      ...it,
      tipo: p.tipo === 'SERVICIO' || p.inventariable === false ? it.tipo : 'REPUESTO',
      productoId: p.id,
      codigoPrincipal: p.codigoPrincipal,
      descripcion: p.nombre,
      precioUnitario: Number(p.precioUnitario) || 0,
      ivaPorcentaje: Number(p.tarifaIva ?? 15),
    } : it)));
    setBusq({ i: null, res: [], texto: '' });
  };
  const base = (it) => (Number(it.cantidad) || 0) * (Number(it.precioUnitario) || 0);
  const manoObra = items.filter((it) => it.tipo !== 'REPUESTO').reduce((s, it) => s + base(it), 0);
  const repuestos = items.filter((it) => it.tipo === 'REPUESTO').reduce((s, it) => s + base(it), 0);
  const iva = items.reduce((s, it) => s + base(it) * ((Number(it.ivaPorcentaje) || 0) / 100), 0);
  const guardado = (it) => guardados.find((g) => g.uid && g.uid === it.uid);

  return (
    <>
      <div style={{ overflowX: 'auto' }}>
        <table className="eqp-tabla eqp-items">
          <thead><tr><th style={{ width: 130 }}>Tipo</th><th>Descripción (busque en productos / bodega)</th><th style={{ width: 80 }}>Cant.</th><th style={{ width: 100 }}>Precio</th><th style={{ width: 80 }}>IVA %</th><th style={{ width: 90 }}>Total</th><th /></tr></thead>
          <tbody>
            {items.map((it, i) => {
              const entregado = Boolean(it.bodega);
              const g = guardado(it);
              return (
                <tr key={it.uid || `n${i}`}>
                  <td>
                    <select disabled={deshabilitado || entregado} value={it.tipo} onChange={(e) => set(i, 'tipo', e.target.value)} style={{ width: '100%', padding: 6 }}>
                      <option value="REPUESTO">Repuesto</option>
                      <option value="MANO_OBRA">Servicio / mano de obra</option>
                    </select>
                  </td>
                  <td style={{ position: 'relative' }}>
                    <input disabled={deshabilitado || entregado} value={it.descripcion} onChange={(e) => buscar(i, e.target.value)} />
                    {it.codigoPrincipal && <small className="eqp-muted">Código {it.codigoPrincipal}</small>}
                    {entregado && (
                      <div className="eqp-bodega">
                        ✅ Entregado por bodega{it.bodega.tecnicoNombre ? ` a ${it.bodega.tecnicoNombre}` : ''} el {fecha(it.bodega.fecha, true)} (ya descontado del inventario)
                        {puedeBodega && !cerrada && <> · <button type="button" className="btn-secondary" style={{ padding: '0 6px' }} onClick={() => onBodega('devolver', it)}>Devolver a bodega</button></>}
                      </div>
                    )}
                    {!entregado && it.tipo === 'REPUESTO' && it.codigoPrincipal && puedeBodega && !cerrada && g && (
                      <div><button type="button" className="btn-secondary" style={{ padding: '2px 8px', marginTop: 4, fontSize: 12 }} onClick={() => onBodega('entregar', it)}>📦 Entregar desde bodega al técnico</button></div>
                    )}
                    {busq.i === i && busq.res.length > 0 && (
                      <div className="eqp-sugerencias">
                        {busq.res.map((p) => (
                          <button type="button" key={p.id} onClick={() => elegir(i, p)}>
                            <b>{p.codigoPrincipal}</b> — {p.nombre} · {dinero(p.precioUnitario)}
                            {p.inventariable && (
                              <span className={Number(p.stockActual) > 0 ? 'eqp-stock-ok' : 'eqp-stock-no'}> · {Number(p.stockActual) > 0 ? `stock ${Number(p.stockActual)}` : 'sin stock'}</span>
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                    {busq.i === i && busq.texto && busq.res.length === 0 && !it.productoId && (
                      <div className="eqp-muted" style={{ fontSize: 12, marginTop: 2 }}>
                        {busq.error ? 'No se pudo buscar en productos.' : `No hay productos con «${busq.texto}».`}
                        {it.tipo === 'REPUESTO' ? ' Se guardará como repuesto por pedir y bodega recibirá el aviso.' : ''}
                      </div>
                    )}
                    {it.tipo === 'REPUESTO' && !entregado && (
                      <label className="eqp-check-linea" style={{ fontSize: 12, marginTop: 2 }}>
                        <input type="checkbox" disabled={deshabilitado} checked={Boolean(it.porCotizar)} onChange={(e) => set(i, 'porCotizar', e.target.checked)} />
                        <span>Precio por confirmar (avisar al cliente)</span>
                      </label>
                    )}
                    {g && <EstadoRepuesto it={g} ab={abastecimiento[g.uid]} puedeBodega={puedeBodega} cerrada={cerrada} onPedido={onPedido} />}
                  </td>
                  <td><input disabled={deshabilitado || entregado} type="number" min="0" step="1" value={it.cantidad} onChange={(e) => set(i, 'cantidad', e.target.value)} /></td>
                  <td><input disabled={deshabilitado} type="number" min="0" step="0.01" value={it.precioUnitario} onChange={(e) => set(i, 'precioUnitario', e.target.value)} /></td>
                  <td>
                    <select disabled={deshabilitado} value={it.ivaPorcentaje} onChange={(e) => set(i, 'ivaPorcentaje', Number(e.target.value))} style={{ width: '100%', padding: 6 }}>
                      {[0, 5, 15].map((p) => <option key={p} value={p}>{p}%</option>)}
                    </select>
                  </td>
                  <td>{dinero(base(it))}</td>
                  <td>{!deshabilitado && !entregado && <button type="button" className="btn-secondary" onClick={() => onChange(items.filter((_, j) => j !== i))}>✕</button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!deshabilitado && (
        <div className="eqp-fila" style={{ marginTop: 8 }}>
          <button type="button" className="btn-secondary" onClick={() => onChange([...items, { tipo: 'MANO_OBRA', descripcion: 'Servicio técnico', cantidad: 1, precioUnitario: 0, ivaPorcentaje: 15 }])}>+ Servicio</button>
          <button type="button" className="btn-secondary" onClick={() => onChange([...items, { tipo: 'REPUESTO', descripcion: '', cantidad: 1, precioUnitario: 0, ivaPorcentaje: 15 }])}>+ Repuesto</button>
        </div>
      )}
      <div className="eqp-totales">
        Servicio {dinero(manoObra)} · Repuestos {dinero(repuestos)} · IVA {dinero(iva)} · <b>Total {dinero(manoObra + repuestos + iva)}</b>
      </div>
    </>
  );
}
