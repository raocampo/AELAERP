import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
// Fotos del equipo en la orden de servicio: desde este computador (archivo o
// cámara) o desde el celular escaneando un QR (sin iniciar sesión en el
// celular; el enlace vale 2 horas y solo sirve para subir fotos a esta orden).
import { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { ETAPAS_FOTO, fecha } from './equiposUtils';
import { subirFotos, urlFoto } from './fotosApi';

// Fotos elegidas antes de guardar la orden (se suben al registrarla).
export function FotosPendientes({ archivos, onChange, nota }) {
  const [vistas, setVistas] = useState([]);
  useEffect(() => {
    const urls = archivos.map((a) => URL.createObjectURL(a));
    setVistas(urls);
    return () => urls.forEach((u) => URL.revokeObjectURL(u));
  }, [archivos]);
  return (
    <div>
      <div className="eqp-fila">
        <label className="btn-secondary" style={{ cursor: 'pointer' }}>
          📷 Agregar fotos
          <input type="file" accept="image/*" multiple capture="environment" style={{ display: 'none' }}
            onChange={(e) => { onChange([...archivos, ...Array.from(e.target.files || [])].slice(0, 20)); e.target.value = ''; }} />
        </label>
        <small className="eqp-muted">{nota || 'Se suben al registrar la orden. Desde el celular podrá agregar más en la orden guardada.'}</small>
      </div>
      {vistas.length > 0 && (
        <div className="eqp-fotos">
          {vistas.map((u, i) => (
            <figure key={u}>
              <img src={u} alt="" />
              <button type="button" className="btn-secondary" onClick={() => onChange(archivos.filter((_, j) => j !== i))}>Quitar</button>
            </figure>
          ))}
        </div>
      )}
    </div>
  );
}

export default function FotosOrden({ ordenId, puedeBorrar = false, onCambio }) {
  const [fotos, setFotos] = useState([]);
  const [urls, setUrls] = useState({});
  const [etapa, setEtapa] = useState('RECEPCION');
  const [subiendo, setSubiendo] = useState(false);
  const [qr, setQr] = useState(null);
  const [ampliada, setAmpliada] = useState(null);
  const urlsRef = useRef({});

  const cargar = useCallback(async () => {
    try {
      const r = await api.get(`/servicio-tecnico/ordenes/${ordenId}/fotos`);
      const lista = r.data.data || [];
      setFotos(lista);
      onCambio?.(lista);
      for (const f of lista) {
        if (urlsRef.current[f.id]) continue;
        urlsRef.current[f.id] = 'cargando';
        urlFoto(f.id).then((u) => {
          urlsRef.current[f.id] = u;
          setUrls((prev) => ({ ...prev, [f.id]: u }));
        }).catch(() => { delete urlsRef.current[f.id]; });
      }
    } catch { /* sin fotos */ }
  }, [ordenId, onCambio]);

  useEffect(() => { cargar(); }, [cargar]);
  useEffect(() => () => Object.values(urlsRef.current).forEach((u) => { if (u && u !== 'cargando') URL.revokeObjectURL(u); }), []);

  // Mientras el QR está abierto se revisa si llegaron fotos del celular.
  useEffect(() => {
    if (!qr) return undefined;
    const id = setInterval(cargar, 4000);
    return () => clearInterval(id);
  }, [qr, cargar]);

  const subir = async (lista) => {
    if (!lista.length) return;
    setSubiendo(true);
    const n = await subirFotos(ordenId, lista, etapa);
    setSubiendo(false);
    if (n) toast.success(`${n} foto(s) guardada(s)`);
    cargar();
  };

  const abrirCelular = async () => {
    try {
      const r = await api.post(`/servicio-tecnico/ordenes/${ordenId}/fotos/celular`, { origen: window.location.origin });
      setQr(r.data.data);
    } catch (e) {
      toast.error(e.response?.data?.mensaje || 'No se pudo preparar el enlace del celular');
    }
  };

  const borrar = async (f) => {
    if (!window.confirm('¿Eliminar esta foto?')) return;
    try {
      await api.delete(`/servicio-tecnico/fotos/${f.id}`);
      cargar();
    } catch (e) {
      toast.error(e.response?.data?.mensaje || 'No se pudo eliminar');
    }
  };

  return (
    <div>
      <div className="eqp-fila">
        <select value={etapa} onChange={(e) => setEtapa(e.target.value)} style={{ padding: '8px 10px', border: '1px solid #cbd5e1', borderRadius: 8 }}>
          {Object.entries(ETAPAS_FOTO).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <label className="btn-secondary" style={{ cursor: 'pointer' }}>
          {subiendo ? 'Subiendo…' : '🖼️ Subir desde este equipo'}
          <input type="file" accept="image/*" multiple style={{ display: 'none' }} disabled={subiendo}
            onChange={(e) => { subir(Array.from(e.target.files || [])); e.target.value = ''; }} />
        </label>
        <button type="button" className="btn-secondary" onClick={abrirCelular}>📱 Tomar fotos con el celular</button>
      </div>
      {fotos.length === 0 ? (
        <p className="eqp-muted">Sin fotos todavía. Registre cómo llegó el equipo: rayones, golpes, pantalla, etiqueta con la serie.</p>
      ) : (
        <div className="eqp-fotos">
          {fotos.map((f) => (
            <figure key={f.id}>
              {urls[f.id] ? <img src={urls[f.id]} alt="" onClick={() => setAmpliada(urls[f.id])} style={{ cursor: 'zoom-in' }} /> : <div className="eqp-foto-cargando">…</div>}
              <figcaption>
                {ETAPAS_FOTO[f.etapa] || f.etapa}{f.origen === 'CELULAR' ? ' · 📱' : ''}
                <br /><span className="eqp-muted">{fecha(f.createdAt, true)}</span>
              </figcaption>
              {puedeBorrar && <AccionEscritura type="button" className="btn-secondary" onClick={() => borrar(f)}>Eliminar</AccionEscritura>}
            </figure>
          ))}
        </div>
      )}

      {qr && (
        <div className="eqp-modal-fondo" onClick={() => setQr(null)}>
          <div className="eqp-modal" style={{ maxWidth: 420, textAlign: 'center' }} onClick={(e) => e.stopPropagation()}>
            <h2>Fotos con el celular</h2>
            <p className="eqp-muted">Escanee este código con la cámara del celular. Se abre una página para tomar las fotos; aparecen aquí solas. El enlace vale 2 horas.</p>
            <img src={qr.qr} alt="Código QR" style={{ width: 260, height: 260 }} />
            <p className="eqp-muted" style={{ wordBreak: 'break-all', fontSize: 11 }}>{qr.url}</p>
            <p><b>{fotos.length}</b> foto(s) en la orden</p>
            <div className="eqp-modal-pie" style={{ justifyContent: 'center' }}>
              <button type="button" className="btn-primary" onClick={() => setQr(null)}>Listo</button>
            </div>
          </div>
        </div>
      )}
      {ampliada && (
        <div className="eqp-modal-fondo" onClick={() => setAmpliada(null)}>
          <img src={ampliada} alt="" style={{ maxWidth: '95vw', maxHeight: '92vh', borderRadius: 8 }} />
        </div>
      )}
    </div>
  );
}
