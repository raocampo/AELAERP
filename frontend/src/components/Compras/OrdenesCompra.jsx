import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../services/api';
import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
import { useAuth } from '../../context/useAuth';
import { hoyLocal } from '../../utils/fecha';
import './OrdenesCompra.css';

const mensaje = (e, porDefecto) => e.response?.data?.mensaje || porDefecto;
const dinero = (n) => `$${Number(n || 0).toFixed(2)}`;
const dia = (v) => String(v || '').slice(0, 10).split('-').reverse().join('/');
const ESTADOS = { BORRADOR: 'Borrador', APROBADA: 'Aprobada', RECIBIDA: 'Recibida', ANULADA: 'Anulada' };
const lineaVacia = () => ({ codigo: '', descripcion: '', cantidad: '1', precio: '' });
const nueva = () => ({ id: null, proveedorId: null, proveedorNombre: '', fecha: hoyLocal(), fechaEntrega: '', observaciones: '', items: [lineaVacia()] });

function Formulario({ inicial, onCerrar }) {
  const [form, setForm] = useState(inicial);
  const [busqueda, setBusqueda] = useState('');
  const [proveedores, setProveedores] = useState([]);
  const [ocupado, setOcupado] = useState(false);
  const linea = (n, campo, valor) => setForm((f) => ({ ...f, items: f.items.map((i, k) => (k === n ? { ...i, [campo]: valor } : i)) }));

  useEffect(() => {
    if (busqueda.trim().length < 2) return undefined;
    const espera = setTimeout(() => {
      api.get('/proveedores/buscar', { params: { q: busqueda.trim() } }).then(({ data }) => setProveedores(data.data || [])).catch(() => {});
    }, 300);
    return () => clearTimeout(espera);
  }, [busqueda]);

  const guardar = async (e) => {
    e.preventDefault();
    if (!form.proveedorId) { toast.error('Seleccione un proveedor.'); return; }
    setOcupado(true);
    try {
      if (form.id) await api.put(`/ordenes-compra/${form.id}`, form); else await api.post('/ordenes-compra', form);
      toast.success('Orden guardada.');
      onCerrar(true);
    } catch (err) {
      toast.error(mensaje(err, 'No se pudo guardar la orden.'));
    } finally {
      setOcupado(false);
    }
  };
  const total = form.items.reduce((s, i) => s + Number(i.cantidad || 0) * Number(i.precio || 0), 0);

  return (
    <form className="oc-card" onSubmit={guardar}>
      <h2>{form.id ? 'Editar orden' : 'Nueva orden de compra'}</h2>
      {form.proveedorId ? (
        <p className="oc-proveedor">Proveedor: <strong>{form.proveedorNombre}</strong> <button type="button" className="btn-secondary" onClick={() => setForm({ ...form, proveedorId: null })}>Cambiar</button></p>
      ) : (
        <div>
          <label>Proveedor<input value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Nombre o RUC" /></label>
          {busqueda.trim().length >= 2 && proveedores.map((p) => (
            <button key={p.id} type="button" className="oc-opcion" onClick={() => { setForm({ ...form, proveedorId: p.id, proveedorNombre: p.razonSocial }); setBusqueda(''); }}>{p.razonSocial} · {p.identificacion}</button>
          ))}
        </div>
      )}
      <div className="oc-barra">
        <label>Fecha<input type="date" value={form.fecha} onChange={(e) => setForm({ ...form, fecha: e.target.value })} /></label>
        <label>Entrega esperada<input type="date" value={form.fechaEntrega} onChange={(e) => setForm({ ...form, fechaEntrega: e.target.value })} /></label>
      </div>
      {form.items.map((i, n) => (
        <div key={n} className="oc-linea">
          <input aria-label="Código" placeholder="Código" value={i.codigo} onChange={(e) => linea(n, 'codigo', e.target.value)} />
          <input aria-label="Descripción" placeholder="Descripción" className="oc-descripcion" required value={i.descripcion} onChange={(e) => linea(n, 'descripcion', e.target.value)} />
          <input aria-label="Cantidad" placeholder="Cant." type="number" min="0" step="any" required value={i.cantidad} onChange={(e) => linea(n, 'cantidad', e.target.value)} />
          <input aria-label="Precio referencial" placeholder="Precio" type="number" min="0" step="any" value={i.precio} onChange={(e) => linea(n, 'precio', e.target.value)} />
          <button type="button" aria-label="Quitar línea" className="btn-secondary" disabled={form.items.length === 1} onClick={() => setForm({ ...form, items: form.items.filter((_, k) => k !== n) })}>✕</button>
        </div>
      ))}
      <button type="button" className="btn-secondary" onClick={() => setForm({ ...form, items: [...form.items, lineaVacia()] })}>Agregar línea</button>
      <label>Observaciones<input value={form.observaciones} maxLength={500} onChange={(e) => setForm({ ...form, observaciones: e.target.value })} /></label>
      <p className="oc-total">Total referencial, sin impuestos: <strong>{dinero(total)}</strong></p>
      <div className="oc-acciones">
        <button type="button" className="btn-secondary" onClick={() => onCerrar(false)}>Cancelar</button>
        <AccionEscritura type="submit" className="btn-primary" disabled={ocupado}>Guardar borrador</AccionEscritura>
      </div>
    </form>
  );
}

export default function OrdenesCompra() {
  const { sistema } = useAuth();
  const disponible = sistema?.planBasico === false;
  const [ordenes, setOrdenes] = useState([]);
  const [form, setForm] = useState(null);
  const [recibiendo, setRecibiendo] = useState(null);
  const [ocupado, setOcupado] = useState(false);

  const cargar = useCallback(() => api.get('/ordenes-compra').then(({ data }) => setOrdenes(data.data || []))
    .catch((e) => toast.error(mensaje(e, 'No se pudieron cargar las órdenes.'))), []);
  useEffect(() => { if (disponible) cargar(); }, [disponible, cargar]);

  const ejecutar = async (fn) => {
    setOcupado(true);
    try { await fn(); await cargar(); } catch (e) { toast.error(mensaje(e, 'No se pudo completar la operación.')); } finally { setOcupado(false); }
  };
  const editar = (o) => setForm({
    id: o.id, proveedorId: o.proveedorId, proveedorNombre: o.proveedor.razonSocial, observaciones: o.observaciones || '',
    fecha: o.fecha.slice(0, 10), fechaEntrega: o.fechaEntrega?.slice(0, 10) || '',
    items: o.items.map((i) => ({ ...i, cantidad: String(i.cantidad), precio: String(i.precio) })),
  });
  const verPdf = async (o) => {
    try {
      const r = await api.get(`/ordenes-compra/${o.id}/pdf`, { responseType: 'blob' });
      const url = URL.createObjectURL(r.data);
      const enlace = document.createElement('a');
      enlace.href = url;
      enlace.download = `${o.numero}.pdf`;
      enlace.click();
      URL.revokeObjectURL(url);
    } catch { toast.error('No se pudo generar el PDF.'); }
  };
  const recibir = (o) => ejecutar(async () => {
    const { data } = await api.get(`/ordenes-compra/${o.id}/facturas`);
    setRecibiendo({ id: o.id, facturas: data.data || [] });
  });

  if (!disponible) return <div className="ordenes"><p>Las órdenes de compra requieren un plan Medium o Pro.</p></div>;

  return (
    <div className="ordenes">
      <div className="oc-acciones">
        <h1>Órdenes de compra</h1>
        {!form && <AccionEscritura type="button" className="btn-primary" onClick={() => setForm(nueva())}>Nueva orden</AccionEscritura>}
      </div>
      {form && <Formulario inicial={form} onCerrar={(guardada) => { setForm(null); if (guardada) cargar(); }} />}
      {!form && ordenes.length === 0 && <p>Todavía no hay órdenes. La orden no mueve inventario: eso ocurre al registrar la factura.</p>}
      {!form && ordenes.map((o) => (
        <div key={o.id} className="oc-card">
          <div className="oc-cabecera">
            <span><strong>{o.numero}</strong>{o.proveedor.razonSocial}<small>{dia(o.fecha)}{o.fechaEntrega ? ` · entrega ${dia(o.fechaEntrega)}` : ''}{o.compra ? ` · factura ${o.compra.numeroFactura} por ${dinero(o.compra.importeTotal)}` : ''}</small></span>
            <span className="oc-derecha"><strong>{dinero(o.total)}</strong><small className={`oc-estado ${o.estado}`}>{ESTADOS[o.estado]}</small></span>
          </div>
          <div className="oc-acciones">
            <button type="button" className="btn-secondary" onClick={() => verPdf(o)}>PDF</button>
            {o.estado === 'BORRADOR' && <AccionEscritura type="button" className="btn-secondary" disabled={ocupado} onClick={() => editar(o)}>Editar</AccionEscritura>}
            {o.estado === 'BORRADOR' && <AccionEscritura type="button" className="btn-primary" disabled={ocupado} onClick={() => ejecutar(() => api.post(`/ordenes-compra/${o.id}/aprobar`))}>Aprobar</AccionEscritura>}
            {o.estado === 'APROBADA' && <AccionEscritura type="button" className="btn-primary" disabled={ocupado} onClick={() => recibir(o)}>Llegó: ligar factura</AccionEscritura>}
            {(o.estado === 'BORRADOR' || o.estado === 'APROBADA') && <AccionEscritura type="button" className="btn-secondary" disabled={ocupado} onClick={() => { if (window.confirm(`¿Anular la orden ${o.numero}?`)) ejecutar(() => api.post(`/ordenes-compra/${o.id}/anular`)); }}>Anular</AccionEscritura>}
          </div>
          {recibiendo?.id === o.id && o.estado === 'APROBADA' && (
            <div>
              {recibiendo.facturas.length === 0 && <p>Registre primero la factura de este proveedor en Compras.</p>}
              {recibiendo.facturas.map((f) => (
                <button key={f.id} type="button" className="oc-opcion" disabled={ocupado} onClick={() => ejecutar(() => api.post(`/ordenes-compra/${o.id}/recibir`, { compraId: f.id }))}>
                  {f.numeroFactura} · {dia(f.fechaEmision)} · {dinero(f.importeTotal)}
                </button>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
