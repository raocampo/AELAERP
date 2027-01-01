import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
// Cliente de la orden: se busca en los clientes del sistema y en el catastro
// del SRI (por nombre o por cédula/RUC) para relacionarlo, no para duplicarlo.
// Solo si no existe en ninguna parte se abre el formulario (ventana) y se
// crea con el mismo POST /clientes que usa Facturación.
import { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../services/api';

function tipoPorIdentificacion(id) {
  const s = String(id || '').trim();
  if (/^\d{13}$/.test(s)) return '04';
  if (/^\d{10}$/.test(s)) return '05';
  return '06';
}

const esIdentificacion = (s) => /^\d{10}$|^\d{13}$/.test(String(s || '').trim());

function ModalCliente({ inicial, onCerrar, onCreado }) {
  const [c, setC] = useState(inicial);
  const [guardando, setGuardando] = useState(false);
  const [consultando, setConsultando] = useState(false);

  // Al completar la cédula/RUC se consulta el SRI: si existe, ya queda creado.
  const consultarSri = async (id) => {
    if (!esIdentificacion(id)) return;
    setConsultando(true);
    try {
      const r = await api.get(`/clientes/sri/${id.trim()}`);
      const d = r.data?.data;
      if (d?.id) {
        toast.success(r.data.fuente === 'bd' ? 'El cliente ya estaba registrado' : 'Datos tomados del SRI');
        onCreado(d);
        return;
      }
      if (r.data?.mensaje) toast(r.data.mensaje, { icon: 'ℹ️' });
    } catch {
      /* se llenan a mano */
    } finally {
      setConsultando(false);
    }
  };

  const crear = async () => {
    if (!c.identificacion?.trim() || !c.razonSocial?.trim()) {
      toast.error('Ingrese la identificación y el nombre');
      return;
    }
    if (!c.telefono?.trim()) {
      toast.error('Ingrese el teléfono: se usa para avisarle por WhatsApp');
      return;
    }
    setGuardando(true);
    try {
      const r = await api.post('/clientes', { ...c, tipoIdentificacion: tipoPorIdentificacion(c.identificacion) });
      toast.success('Cliente registrado');
      onCreado(r.data.data);
    } catch (e) {
      toast.error(e.response?.data?.mensaje || 'No se pudo registrar el cliente');
    } finally {
      setGuardando(false);
    }
  };

  return (
    <div className="eqp-modal-fondo" onClick={onCerrar}>
      <div className="eqp-modal" onClick={(e) => e.stopPropagation()}>
        <h2>Registrar cliente</h2>
        <p className="eqp-muted" style={{ marginTop: 0 }}>
          No está en sus clientes ni en el catastro del SRI. Queda guardado en Clientes y sirve también para facturarle.
        </p>
        <div className="eqp-grid">
          <label className="eqp-campo"><span>Cédula / RUC / pasaporte *</span>
            <input
              value={c.identificacion}
              onChange={(e) => setC({ ...c, identificacion: e.target.value.trim() })}
              onBlur={(e) => consultarSri(e.target.value)}
            />
            {consultando && <small>Consultando en el SRI…</small>}
          </label>
          <label className="eqp-campo"><span>Nombre completo *</span>
            <input value={c.razonSocial} onChange={(e) => setC({ ...c, razonSocial: e.target.value.toUpperCase() })} />
          </label>
          <label className="eqp-campo"><span>Teléfono / WhatsApp *</span>
            <input value={c.telefono} inputMode="tel" onChange={(e) => setC({ ...c, telefono: e.target.value })} placeholder="0991234567" />
          </label>
          <label className="eqp-campo"><span>Correo</span>
            <input type="email" value={c.email} onChange={(e) => setC({ ...c, email: e.target.value })} />
          </label>
        </div>
        <label className="eqp-campo" style={{ marginTop: 12 }}><span>Dirección</span>
          <input value={c.direccion} onChange={(e) => setC({ ...c, direccion: e.target.value })} />
        </label>
        <div className="eqp-modal-pie">
          <button type="button" className="btn-secondary" onClick={onCerrar}>Cancelar</button>
          <AccionEscritura type="button" className="btn-primary" disabled={guardando || consultando} onClick={crear}>{guardando ? 'Guardando…' : 'Registrar cliente'}</AccionEscritura>
        </div>
      </div>
    </div>
  );
}

export default function BuscadorCliente({ cliente, onElegir }) {
  const [q, setQ] = useState('');
  const [locales, setLocales] = useState([]);
  const [catastro, setCatastro] = useState([]);
  const [buscando, setBuscando] = useState(false);
  const [buscado, setBuscado] = useState(false);
  const [modal, setModal] = useState(null);
  const [telefono, setTelefono] = useState('');
  const t = useRef(null);
  const turno = useRef(0);
  useEffect(() => () => clearTimeout(t.current), []);

  const limpiar = () => { setQ(''); setLocales([]); setCatastro([]); setBuscado(false); };

  const elegir = (c) => { onElegir(c); limpiar(); };

  const buscar = (texto) => {
    setQ(texto);
    clearTimeout(t.current);
    const v = texto.trim();
    setBuscado(false);
    if (v.length < 2) { setLocales([]); setCatastro([]); return; }
    t.current = setTimeout(async () => {
      const yo = ++turno.current;
      setBuscando(true);
      try {
        const r = await api.get('/clientes/buscar', { params: { q: v } });
        if (yo !== turno.current) return;
        const lista = r.data?.data || [];
        setLocales(lista);
        // Por nombre: también los contribuyentes del catastro del SRI.
        if (!/^\d+$/.test(v) && v.length >= 4 && lista.length < 5) {
          const c = await api.get('/clientes/buscar-catastro', { params: { q: v, limit: 8 } }).catch(() => null);
          if (yo !== turno.current) return;
          const ya = new Set(lista.map((x) => x.identificacion));
          setCatastro((c?.data?.data || []).filter((x) => !ya.has(x.ruc)));
        } else {
          setCatastro([]);
        }
      } catch {
        setLocales([]);
        setCatastro([]);
      } finally {
        if (yo === turno.current) { setBuscando(false); setBuscado(true); }
      }
    }, 300);
  };

  // Cédula/RUC: sus clientes → catastro local del SRI → SRI en línea.
  const buscarPorIdentificacion = async (id) => {
    setBuscando(true);
    try {
      const r = await api.get(`/clientes/sri/${id}`);
      const d = r.data?.data;
      if (d?.id) {
        if (r.data.fuente !== 'bd') toast.success('Cliente tomado del SRI y registrado');
        elegir(d);
        return;
      }
      setModal({ identificacion: id, razonSocial: '', telefono: '', email: '', direccion: '' });
    } catch (e) {
      toast.error(e.response?.data?.mensaje || 'No se pudo consultar');
    } finally {
      setBuscando(false);
    }
  };

  const elegirCatastro = async (c) => {
    setBuscando(true);
    try {
      const r = await api.get(`/clientes/sri/${c.ruc}`);
      if (r.data?.data?.id) { elegir(r.data.data); return; }
      setModal({ identificacion: c.ruc, razonSocial: c.razonSocial || '', telefono: '', email: '', direccion: '' });
    } catch (e) {
      toast.error(e.response?.data?.mensaje || 'No se pudo consultar');
    } finally {
      setBuscando(false);
    }
  };

  const guardarTelefono = async () => {
    try {
      const r = await api.put(`/clientes/${cliente.id}`, { telefono });
      onElegir({ ...cliente, telefono: r.data.data.telefono });
      setTelefono('');
      toast.success('Teléfono guardado en el cliente');
    } catch (e) {
      toast.error(e.response?.data?.mensaje || 'No se pudo guardar el teléfono');
    }
  };

  if (cliente) {
    return (
      <div style={{ display: 'grid', gap: 8 }}>
        <div className="eqp-fila" style={{ justifyContent: 'space-between' }}>
          <div className="eqp-dato">
            <b>Cliente</b>
            {cliente.razonSocial} — <span className="eqp-mono">{cliente.identificacion}</span>
            <div className="eqp-muted">
              {cliente.telefono ? `Tel. ${cliente.telefono}` : 'Sin teléfono'}{cliente.email ? ` · ${cliente.email}` : ''}
            </div>
          </div>
          <button type="button" className="btn-secondary" onClick={() => onElegir(null)}>Cambiar</button>
        </div>
        {!cliente.telefono && (
          <div className="eqp-fila">
            <input
              style={{ flex: 1, minWidth: 200, padding: '8px 10px', border: '1px solid #cbd5e1', borderRadius: 8 }}
              value={telefono}
              inputMode="tel"
              onChange={(e) => setTelefono(e.target.value)}
              placeholder="Agregue el celular del cliente para avisarle por WhatsApp"
            />
            <AccionEscritura type="button" className="btn-secondary" disabled={!telefono.trim()} onClick={guardarTelefono}>Guardar teléfono</AccionEscritura>
          </div>
        )}
      </div>
    );
  }

  const v = q.trim();
  const nada = buscado && !buscando && !locales.length && !catastro.length;

  return (
    <div style={{ position: 'relative' }}>
      <input
        style={{ width: '100%', padding: '8px 10px', border: '1px solid #cbd5e1', borderRadius: 8, boxSizing: 'border-box' }}
        value={q}
        onChange={(e) => buscar(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && esIdentificacion(v) && !locales.length) buscarPorIdentificacion(v); }}
        placeholder="Buscar cliente por nombre, cédula o RUC (clientes del sistema y catastro del SRI)"
      />
      {buscando && <small className="eqp-muted">Buscando…</small>}
      {(locales.length > 0 || catastro.length > 0) && (
        <div className="eqp-sugerencias" style={{ width: '100%' }}>
          {locales.map((c) => (
            <button type="button" key={`c${c.id}`} onClick={() => elegir(c)}>
              <b>{c.razonSocial}</b> — {c.identificacion}{c.telefono ? <span className="eqp-muted"> · {c.telefono}</span> : null}
            </button>
          ))}
          {catastro.length > 0 && <div className="eqp-muted" style={{ padding: '6px 10px', background: '#f8fafc' }}>Del catastro del SRI</div>}
          {catastro.map((c) => (
            <button type="button" key={`s${c.ruc}`} onClick={() => elegirCatastro(c)}>
              <b>{c.razonSocial}</b> — {c.ruc}{c.canton ? <span className="eqp-muted"> · {c.canton}</span> : null}
            </button>
          ))}
        </div>
      )}
      {nada && esIdentificacion(v) && (
        <div className="eqp-aviso info" style={{ marginTop: 8, marginBottom: 0 }}>
          No está entre sus clientes.{' '}
          <button type="button" className="btn-secondary" onClick={() => buscarPorIdentificacion(v)}>Buscar {v} en el SRI</button>
        </div>
      )}
      {nada && !esIdentificacion(v) && (
        <div className="eqp-aviso" style={{ marginTop: 8, marginBottom: 0 }}>
          No se encontró "{v}". Pruebe con la cédula o el RUC, o{' '}
          <button type="button" className="btn-secondary" onClick={() => setModal({ identificacion: '', razonSocial: v.toUpperCase(), telefono: '', email: '', direccion: '' })}>
            registre al cliente
          </button>
        </div>
      )}
      {modal && <ModalCliente inicial={modal} onCerrar={() => setModal(null)} onCreado={(c) => { setModal(null); elegir(c); }} />}
    </div>
  );
}
