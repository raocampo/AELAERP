// ====================================
// FotosTallerCelular — página que se abre en el celular al escanear el QR
// de una orden de servicio: /fotos-taller/:token (pública; el token del
// enlace es la credencial, vale 2 horas y solo permite subir fotos).
// ====================================
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { ETAPAS_FOTO, reducirFoto } from './equiposUtils';
import '../Lector/LectorCelular.css';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5600/api';

export default function FotosTallerCelular() {
  const { token } = useParams();
  const base = `${API_URL}/taller-celular/t/${encodeURIComponent(token || '')}`;
  const [estado, setEstado] = useState('cargando'); // cargando | listo | caducado | sin-red
  const [orden, setOrden] = useState(null);
  const [etapa, setEtapa] = useState('RECEPCION');
  const [descripcion, setDescripcion] = useState('');
  const [envios, setEnvios] = useState([]); // { id, nombre, estado: subiendo|ok|error, vista }

  const cargar = useCallback(async () => {
    try {
      const r = await fetch(base);
      if (r.status === 404) { setEstado('caducado'); return; }
      const j = await r.json();
      if (!r.ok) throw new Error(j.mensaje);
      setOrden(j.data);
      setEstado('listo');
    } catch {
      setEstado((e) => (e === 'caducado' ? e : 'sin-red'));
    }
  }, [base]);

  useEffect(() => { cargar(); }, [cargar]);

  const subir = async (archivos) => {
    for (const original of archivos) {
      const id = `${Date.now()}-${Math.random()}`;
      const vista = URL.createObjectURL(original);
      setEnvios((prev) => [{ id, nombre: original.name, estado: 'subiendo', vista }, ...prev]);
      try {
        const archivo = await reducirFoto(original);
        const fd = new FormData();
        fd.append('foto', archivo);
        fd.append('etapa', etapa);
        if (descripcion.trim()) fd.append('descripcion', descripcion.trim());
        const r = await fetch(`${base}/fotos`, { method: 'POST', body: fd });
        if (r.status === 404) { setEstado('caducado'); throw new Error('caducado'); }
        if (!r.ok) {
          const j = await r.json().catch(() => ({}));
          throw new Error(j.mensaje || 'error');
        }
        setEnvios((prev) => prev.map((e) => (e.id === id ? { ...e, estado: 'ok' } : e)));
        setOrden((o) => (o ? { ...o, fotos: o.fotos + 1 } : o));
      } catch (err) {
        setEnvios((prev) => prev.map((e) => (e.id === id ? { ...e, estado: 'error', error: err.message } : e)));
      }
    }
  };

  if (estado === 'cargando') return <div className="lc-pagina"><p className="lc-msg">Cargando…</p></div>;
  if (estado === 'caducado') {
    return (
      <div className="lc-pagina">
        <div className="lc-alerta lc-alerta-error">
          <b>El enlace caducó</b>
          <p>Pida un código QR nuevo en la orden de servicio (botón «Tomar fotos con el celular»).</p>
        </div>
      </div>
    );
  }
  if (estado === 'sin-red') {
    return (
      <div className="lc-pagina">
        <div className="lc-alerta">
          <b>Sin conexión</b>
          <p>Revise el internet del celular e intente de nuevo.</p>
          <button type="button" className="btn-primary" onClick={cargar}>Reintentar</button>
        </div>
      </div>
    );
  }

  return (
    <div className="lc-pagina">
      <div className="lc-cab">
        <div className="lc-marca">AELA <span>Fotos del taller</span></div>
      </div>
      <div className="lc-inicio">
        <div style={{ fontSize: '1.05rem', fontWeight: 700 }}>Orden N.° {orden.numero}</div>
        <div>{orden.equipo}{orden.identificador ? ` · ${orden.identificador}` : ''}</div>
        {orden.cliente && <div style={{ color: '#64748b' }}>Cliente: {orden.cliente}</div>}
        <div style={{ color: '#64748b', marginTop: 4 }}>{orden.fotos} de {orden.maxFotos} fotos</div>
      </div>

      <label style={{ display: 'grid', gap: 4 }}>
        <span style={{ fontWeight: 600 }}>Momento</span>
        <select value={etapa} onChange={(e) => setEtapa(e.target.value)} style={{ padding: 10, borderRadius: 10, border: '1px solid #cbd5e1', fontSize: 16 }}>
          {Object.entries(ETAPAS_FOTO).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </label>
      <label style={{ display: 'grid', gap: 4 }}>
        <span style={{ fontWeight: 600 }}>Nota (opcional)</span>
        <input value={descripcion} onChange={(e) => setDescripcion(e.target.value)} placeholder="Ej. rayón en la tapa, etiqueta de la serie" style={{ padding: 10, borderRadius: 10, border: '1px solid #cbd5e1', fontSize: 16 }} />
      </label>

      <label className="btn-primary" style={{ textAlign: 'center', padding: '16px 12px', fontSize: '1.1rem', borderRadius: 14, cursor: 'pointer' }}>
        📷 Tomar foto
        <input type="file" accept="image/*" capture="environment" style={{ display: 'none' }}
          onChange={(e) => { subir(Array.from(e.target.files || [])); e.target.value = ''; }} />
      </label>
      <label className="btn-secondary" style={{ textAlign: 'center', padding: '12px', borderRadius: 14, cursor: 'pointer' }}>
        🖼️ Elegir de la galería
        <input type="file" accept="image/*" multiple style={{ display: 'none' }}
          onChange={(e) => { subir(Array.from(e.target.files || [])); e.target.value = ''; }} />
      </label>

      {envios.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
          {envios.map((e) => (
            <div key={e.id} style={{ border: '1px solid #e2e8f0', borderRadius: 10, padding: 4, background: '#fff', textAlign: 'center', fontSize: 12 }}>
              <img src={e.vista} alt="" style={{ width: '100%', height: 90, objectFit: 'cover', borderRadius: 6 }} />
              {e.estado === 'subiendo' && <div>Subiendo…</div>}
              {e.estado === 'ok' && <div style={{ color: '#16a34a' }}>✓ Guardada</div>}
              {e.estado === 'error' && <div style={{ color: '#b91c1c' }}>✕ {e.error === 'caducado' ? 'Enlace caducado' : 'No se subió'}</div>}
            </div>
          ))}
        </div>
      )}
      <p className="lc-msg" style={{ marginTop: 8 }}>Las fotos aparecen solas en la orden abierta en el computador.</p>
    </div>
  );
}
