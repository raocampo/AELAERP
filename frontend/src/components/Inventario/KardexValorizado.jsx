import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { useAuth } from '../../context/useAuth';
import { descargarExcel, descargarPdf } from '../../utils/exportCsv';
import '../Facturacion/FacturasSinCorreo.css';
const dinero = n => n == null ? '—' : `$${Number(n).toFixed(2)}`;
export default function KardexValorizado() {
  const { id } = useParams(), navigate = useNavigate(), { sistema } = useAuth();
  const [busqueda, setBusqueda] = useState(''), [productos, setProductos] = useState([]), [periodo, setPeriodo] = useState({ desde: '', hasta: '' }), [datos, setDatos] = useState(null);
  const habilitado = sistema?.planBasico === false;
  useEffect(() => {
    if (!habilitado || busqueda.trim().length < 2) { setProductos([]); return; }
    const controlador = new AbortController();
    const timer = setTimeout(() => api.get('/productos/buscar', { params: { q: busqueda }, signal: controlador.signal }).then(({ data }) => setProductos(data.data || [])).catch(e => { if (e.code !== 'ERR_CANCELED') toast.error('No se pudo buscar el producto.'); }), 350);
    return () => { clearTimeout(timer); controlador.abort(); };
  }, [busqueda, habilitado]);
  useEffect(() => {
    setDatos(null);
    if (!id || !habilitado) return;
    const controlador = new AbortController();
    api.get(`/kardex/${id}`, { params: periodo, signal: controlador.signal }).then(({ data }) => setDatos(data.data)).catch(e => { if (e.code !== 'ERR_CANCELED') toast.error(e.response?.data?.mensaje || 'No se pudo consultar el Kardex.'); });
    return () => controlador.abort();
  }, [id, periodo, habilitado]);
  if (!habilitado) return <p>Esta función requiere un plan con operación avanzada.</p>;
  const descargar = formato => (formato === 'xlsx' ? descargarExcel : descargarPdf)(api, `/kardex/${id}`, { ...periodo, formato }, `kardex-${id}.${formato}`).catch(() => toast.error('No se pudo descargar el Kardex.'));
  return <section className="sin-correo"><div className="pagina-cabecera"><h1>Kardex valorizado</h1></div>
    <label>Buscar producto por código o nombre <input value={busqueda} onChange={e => setBusqueda(e.target.value)} placeholder="Escriba al menos dos letras" /></label>
    <div className="sin-correo-filtros">{productos.map(p => <button key={p.id} className="btn-secondary" onClick={() => { setBusqueda(''); navigate(`/inventario/kardex/${p.id}`); }}>{p.codigoPrincipal} · {p.nombre}</button>)}</div>
    <div className="sin-correo-filtros"><label>Desde <input type="date" value={periodo.desde} onChange={e => setPeriodo(p => ({ ...p, desde: e.target.value }))} /></label><label>Hasta <input type="date" value={periodo.hasta} onChange={e => setPeriodo(p => ({ ...p, hasta: e.target.value }))} /></label>
      <button className="btn-secondary" disabled={!datos} onClick={() => descargar('xlsx')}>Excel</button><button className="btn-secondary" disabled={!datos} onClick={() => descargar('pdf')}>PDF</button>
    </div>
    {!id ? <p>Seleccione un producto para consultar todos sus movimientos.</p> : !datos ? <p>Consultando movimientos…</p> : <>
      <h2>{datos.producto.codigoPrincipal} · {datos.producto.nombre}</h2><p>{datos.metodo}</p>
      {datos.advertencias.map(a => <p key={a} role="status">{a}</p>)}
      <p>Apertura: {datos.apertura.stock ?? '—'} unidades · {dinero(datos.apertura.valor)}</p>
      <div className="sin-correo-lista">{datos.filas.map(f => <article key={f.id}><strong>{f.fechaLocal} · {f.tipo}</strong><span>{f.referencia}</span><span>Entrada: {f.entrada} · Salida: {f.salida}</span><span>Costo unitario: {f.costo ?? '—'} · Valor entrada: {dinero(f.valorEntrada)} · Valor salida: {dinero(f.valorSalida)}</span><strong>Saldo según movimientos: {f.saldoStock} unidades · {dinero(f.saldoValor)}</strong></article>)}</div>
      <p>Cierre según movimientos: {datos.cierre.stock ?? '—'} unidades · {dinero(datos.cierre.valor)}</p>
    </>}
  </section>;
}
