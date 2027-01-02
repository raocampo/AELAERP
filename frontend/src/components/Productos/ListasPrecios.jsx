import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../services/api';
import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
import { useAuth } from '../../context/useAuth';
import './ListasPrecios.css';

const mensaje = (e, porDefecto) => e.response?.data?.mensaje || porDefecto;
const dinero = (n) => `$${Number(n || 0).toFixed(2)}`;

function Buscador({ etiqueta, url, minimo, texto, onElegir }) {
  const [q, setQ] = useState('');
  const [resultados, setResultados] = useState([]);
  useEffect(() => {
    if (q.trim().length < minimo) return undefined;
    let vigente = true;
    const espera = setTimeout(() => {
      api.get(url, { params: { q: q.trim() } }).then(({ data }) => { if (vigente) setResultados(data.data || []); }).catch(() => {});
    }, 300);
    return () => { vigente = false; clearTimeout(espera); };
  }, [q, url, minimo]);
  return (
    <div className="listas-buscador">
      <label>{etiqueta}<input value={q} onChange={(e) => setQ(e.target.value)} /></label>
      {q.trim().length >= minimo && resultados.length > 0 && (
        <ul>{resultados.map((r) => (
          <li key={r.id}><button type="button" onClick={() => { onElegir(r); setQ(''); }}>{texto(r)}</button></li>
        ))}</ul>
      )}
    </div>
  );
}

function PrecioFijo({ valor, onGuardar }) {
  const [texto, setTexto] = useState(valor);
  return (
    <span className="listas-precio">
      <input type="number" min="0" step="0.0001" aria-label="Precio fijo" value={texto} onChange={(e) => setTexto(e.target.value)} />
      <AccionEscritura type="button" className="btn-secondary" onClick={() => onGuardar(texto)}>Guardar</AccionEscritura>
    </span>
  );
}

export default function ListasPrecios() {
  const { sistema } = useAuth();
  const disponible = sistema?.planBasico === false;
  const [listas, setListas] = useState([]);
  const [detalle, setDetalle] = useState(null);
  const [form, setForm] = useState({ nombre: '', descuentoPct: '' });

  const cargar = useCallback(() => api.get('/listas-precios').then(({ data }) => setListas(data.data))
    .catch((e) => toast.error(mensaje(e, 'No se pudieron cargar las listas.'))), []);
  useEffect(() => { if (disponible) cargar(); }, [cargar, disponible]);

  const abrir = (id) => api.get(`/listas-precios/${id}`).then(({ data }) => {
    setDetalle(data.data);
    setForm({ nombre: data.data.nombre, descuentoPct: String(Number(data.data.descuentoPct)) });
  }).catch((e) => toast.error(mensaje(e, 'No se pudo abrir la lista.')));
  const nueva = () => { setDetalle(null); setForm({ nombre: '', descuentoPct: '' }); };

  const ejecutar = async (peticion, listo, id = detalle?.id) => {
    try {
      const { data } = await peticion();
      if (listo) toast.success(listo);
      await cargar();
      if (id || data.data?.id) await abrir(id || data.data.id);
    } catch (e) { toast.error(mensaje(e, 'No se pudo guardar.')); }
  };
  const guardar = (e) => {
    e.preventDefault();
    ejecutar(() => (detalle ? api.put(`/listas-precios/${detalle.id}`, form) : api.post('/listas-precios', form)), 'Lista guardada.');
  };
  const precio = (productoId, valor) => ejecutar(() => api.put(`/listas-precios/${detalle.id}/precios/${productoId}`, { precio: valor }), valor === '' ? 'Precio fijo quitado.' : 'Precio guardado.');
  const asignar = (clienteId, listaPrecioId) => ejecutar(() => api.put(`/listas-precios/clientes/${clienteId}`, { listaPrecioId }), listaPrecioId ? 'Cliente agregado.' : 'Cliente quitado.');

  if (!disponible) return <div className="listas-precios"><p>Las listas de precios no están incluidas en su plan.</p></div>;

  return (
    <div className="listas-precios">
      <h1>Listas de precios</h1>
      <p>Cree una lista, asígnela a sus clientes y al venderles los productos saldrán con ese precio.
        {sistema?.negocioPopular ? ' Los precios fijos incluyen IVA.' : ' Los precios fijos son sin IVA, como en el catálogo.'}</p>

      <div className="listas-selector">
        {listas.map((l) => (
          <button key={l.id} type="button" className={detalle?.id === l.id ? 'activa' : ''} onClick={() => abrir(l.id)}>
            {l.nombre}{l.activo ? '' : ' (inactiva)'} · {l._count.clientes} cliente(s)
          </button>
        ))}
        <button type="button" onClick={nueva}>+ Nueva lista</button>
      </div>

      <form className="listas-card listas-form" onSubmit={guardar}>
        <label>Nombre<input required maxLength={80} value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} /></label>
        <label>Descuento general (%)<input type="number" min="0" max="99.99" step="0.01" value={form.descuentoPct} onChange={(e) => setForm({ ...form, descuentoPct: e.target.value })} /></label>
        <AccionEscritura type="submit" className="btn-primary">{detalle ? 'Guardar lista' : 'Crear lista'}</AccionEscritura>
        {detalle && (
          <AccionEscritura type="button" className="btn-secondary" onClick={() => ejecutar(() => api.put(`/listas-precios/${detalle.id}`, { ...form, activo: !detalle.activo }), detalle.activo ? 'Lista desactivada.' : 'Lista activada.')}>
            {detalle.activo ? 'Desactivar' : 'Activar'}
          </AccionEscritura>
        )}
      </form>

      {detalle && (
        <>
          <section className="listas-card">
            <h2>Precios fijos</h2>
            <Buscador etiqueta="Agregar producto" url="/productos/buscar" minimo={1} texto={(p) => `${p.codigoPrincipal} · ${p.nombre}`}
              onElegir={(p) => precio(p.id, String(Number(p.precioUnitario)))} />
            {detalle.precios.length === 0 && <p>Sin precios fijos: se aplica solo el descuento general.</p>}
            {detalle.precios.map((p) => (
              <div key={`${p.id}-${p.precio}`} className="listas-fila">
                <span>{p.producto.nombre}<small>Catálogo: {dinero(p.producto.precioUnitario)}</small></span>
                <PrecioFijo valor={String(Number(p.precio))} onGuardar={(v) => precio(p.producto.id, v)} />
                <AccionEscritura type="button" className="btn-secondary" onClick={() => precio(p.producto.id, '')}>Quitar</AccionEscritura>
              </div>
            ))}
          </section>

          <section className="listas-card">
            <h2>Clientes de esta lista</h2>
            <Buscador etiqueta="Agregar cliente" url="/clientes/buscar" minimo={2} texto={(c) => `${c.identificacion} · ${c.razonSocial}`}
              onElegir={(c) => asignar(c.id, detalle.id)} />
            {detalle.clientes.length === 0 && <p>Todavía no hay clientes.</p>}
            {detalle.clientes.map((c) => (
              <div key={c.id} className="listas-fila">
                <span>{c.razonSocial}<small>{c.identificacion}</small></span>
                <AccionEscritura type="button" className="btn-secondary" onClick={() => asignar(c.id, null)}>Quitar</AccionEscritura>
              </div>
            ))}
          </section>
        </>
      )}
    </div>
  );
}
