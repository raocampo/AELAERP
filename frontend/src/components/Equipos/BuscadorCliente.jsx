// Busca un cliente por nombre o identificación; si no existe, permite
// crearlo en el momento (mismo POST /clientes de la pantalla de Clientes).
import { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../services/api';

function tipoPorIdentificacion(id) {
  const s = String(id || '').trim();
  if (/^\d{13}$/.test(s)) return '04';
  if (/^\d{10}$/.test(s)) return '05';
  return '06';
}

export default function BuscadorCliente({ cliente, onElegir }) {
  const [q, setQ] = useState('');
  const [res, setRes] = useState([]);
  const [nuevo, setNuevo] = useState(null);
  const [guardando, setGuardando] = useState(false);
  const t = useRef(null);
  useEffect(() => () => clearTimeout(t.current), []);

  const buscar = (texto) => {
    setQ(texto);
    clearTimeout(t.current);
    if (texto.trim().length < 2) { setRes([]); return; }
    t.current = setTimeout(() => {
      api.get('/clientes/buscar', { params: { q: texto.trim() } })
        .then((r) => setRes(r.data?.data || []))
        .catch(() => setRes([]));
    }, 250);
  };

  const crear = async () => {
    if (!nuevo.identificacion?.trim() || !nuevo.razonSocial?.trim()) {
      toast.error('Ingrese identificación y nombre');
      return;
    }
    setGuardando(true);
    try {
      const r = await api.post('/clientes', { ...nuevo, tipoIdentificacion: tipoPorIdentificacion(nuevo.identificacion) });
      onElegir(r.data.data);
      setNuevo(null);
      toast.success('Cliente creado');
    } catch (e) {
      toast.error(e.response?.data?.mensaje || 'No se pudo crear el cliente');
    } finally {
      setGuardando(false);
    }
  };

  if (cliente) {
    return (
      <div className="eqp-fila">
        <div className="eqp-dato">
          <b>Cliente</b>
          {cliente.razonSocial} — <span className="eqp-mono">{cliente.identificacion}</span>
          {cliente.telefono ? <span className="eqp-muted"> · {cliente.telefono}</span> : null}
        </div>
        <button type="button" className="btn-secondary" onClick={() => onElegir(null)}>Cambiar</button>
      </div>
    );
  }

  if (nuevo) {
    return (
      <div style={{ display: 'grid', gap: 10 }}>
        <div className="eqp-grid">
          <label className="eqp-campo"><span>Cédula / RUC / pasaporte *</span>
            <input value={nuevo.identificacion} onChange={(e) => setNuevo({ ...nuevo, identificacion: e.target.value })} />
          </label>
          <label className="eqp-campo"><span>Nombre *</span>
            <input value={nuevo.razonSocial} onChange={(e) => setNuevo({ ...nuevo, razonSocial: e.target.value.toUpperCase() })} />
          </label>
          <label className="eqp-campo"><span>Teléfono</span>
            <input value={nuevo.telefono} onChange={(e) => setNuevo({ ...nuevo, telefono: e.target.value })} />
          </label>
          <label className="eqp-campo"><span>Correo</span>
            <input type="email" value={nuevo.email} onChange={(e) => setNuevo({ ...nuevo, email: e.target.value })} />
          </label>
        </div>
        <div className="eqp-fila">
          <button type="button" className="btn-primary" disabled={guardando} onClick={crear}>{guardando ? 'Guardando…' : 'Crear cliente'}</button>
          <button type="button" className="btn-secondary" onClick={() => setNuevo(null)}>Cancelar</button>
        </div>
      </div>
    );
  }

  return (
    <div style={{ position: 'relative' }}>
      <div className="eqp-fila">
        <input
          style={{ flex: 1, minWidth: 220, padding: '8px 10px', border: '1px solid #cbd5e1', borderRadius: 8 }}
          value={q}
          onChange={(e) => buscar(e.target.value)}
          placeholder="Buscar cliente por nombre, cédula o RUC"
        />
        <button type="button" className="btn-secondary" onClick={() => setNuevo({ identificacion: /^\d+$/.test(q.trim()) ? q.trim() : '', razonSocial: /^\d+$/.test(q.trim()) ? '' : q.trim().toUpperCase(), telefono: '', email: '' })}>
          + Cliente nuevo
        </button>
      </div>
      {res.length > 0 && (
        <div className="eqp-sugerencias">
          {res.map((c) => (
            <button type="button" key={c.id} onClick={() => { onElegir(c); setRes([]); setQ(''); }}>
              <b>{c.razonSocial}</b> — {c.identificacion}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
