// ====================================
// EscanerCamara — lee códigos de barras con la cámara del equipo
// ====================================
// Se usa como ventana (modal) junto a los campos de código del POS, factura,
// compra, etiquetas, etc., y también incrustado en la página del celular que
// hace de lector del computador (LectorCelular).
//
//   onCodigo(codigo)   se llama con cada código leído
//   continuo           sigue leyendo (POS, compras); si es false se cierra al primero
//   incrustado         sin ventana: se dibuja dentro de la página
import { useEffect, useRef, useState } from 'react';
import {
  abrirCamara, avisarLectura, camaraDisponible, crearDetector,
  crearFiltroRepetidos, esEnlaceVinculacion, mensajeErrorCamara,
} from '../../utils/lectorCamara';
import './EscanerCamara.css';

const INTERVALO_MS = 120;

export default function EscanerCamara({
  onCodigo, onCerrar, continuo = true, incrustado = false,
  titulo = 'Escanear con la cámara',
  ignorar, // (codigo) => true para descartar en silencio (p. ej. el QR de vinculación)
}) {
  const videoRef = useRef(null);
  const onCodigoRef = useRef(onCodigo);
  const onCerrarRef = useRef(onCerrar);
  const ignorarRef = useRef(ignorar);
  const [estado, setEstado] = useState('abriendo'); // abriendo | leyendo | error
  const [error, setError] = useState('');
  const [camaras, setCamaras] = useState([]);
  const [camaraId, setCamaraId] = useState('');
  const [leidos, setLeidos] = useState([]);
  const [destello, setDestello] = useState(false);

  useEffect(() => { onCodigoRef.current = onCodigo; onCerrarRef.current = onCerrar; ignorarRef.current = ignorar; });

  useEffect(() => {
    if (!camaraDisponible()) {
      setEstado('error');
      setError('Este navegador no permite usar la cámara (se necesita una conexión segura https).');
      return undefined;
    }
    let activo = true;
    let stream = null;
    let timer = null;
    const aceptar = crearFiltroRepetidos();

    (async () => {
      try {
        setEstado('abriendo');
        stream = await abrirCamara(camaraId || undefined);
        if (!activo) { stream.getTracks().forEach((t) => t.stop()); return; }
        const video = videoRef.current;
        video.srcObject = stream;
        await video.play().catch(() => {});
        // Las cámaras solo tienen nombre después de dar el permiso.
        navigator.mediaDevices.enumerateDevices?.()
          .then((d) => { if (activo) setCamaras(d.filter((x) => x.kind === 'videoinput')); })
          .catch(() => {});
        const detector = await crearDetector();
        if (!activo) return;
        setEstado('leyendo');

        const ciclo = async () => {
          if (!activo) return;
          let codigo = null;
          if (video.readyState >= 2) {
            try { codigo = await detector.leer(video); } catch { codigo = null; }
          }
          if (!activo) return;
          // El QR de vinculación del celular nunca es un producto: se descarta sin pitido.
          if (codigo && (esEnlaceVinculacion(codigo) || ignorarRef.current?.(codigo))) codigo = null;
          if (codigo && aceptar(codigo)) {
            avisarLectura();
            setDestello(true);
            setTimeout(() => setDestello(false), 250);
            setLeidos((prev) => [{ codigo, t: Date.now() }, ...prev].slice(0, 6));
            onCodigoRef.current?.(codigo);
            if (!continuo) { onCerrarRef.current?.(); return; }
          }
          timer = setTimeout(ciclo, INTERVALO_MS);
        };
        ciclo();
      } catch (err) {
        if (!activo) return;
        setEstado('error');
        setError(mensajeErrorCamara(err));
      }
    })();

    return () => {
      activo = false;
      clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [camaraId, continuo]);

  // Esc cierra la ventana.
  useEffect(() => {
    if (incrustado) return undefined;
    const h = (e) => { if (e.key === 'Escape') onCerrarRef.current?.(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [incrustado]);

  const cuerpo = (
    <div className={`esc-cam ${incrustado ? 'esc-cam-incrustado' : ''}`}>
      {!incrustado && (
        <div className="esc-cam-cab">
          <strong>📷 {titulo}</strong>
          <button type="button" className="esc-cam-cerrar" onClick={() => onCerrarRef.current?.()} aria-label="Cerrar">✕</button>
        </div>
      )}

      <div className={`esc-cam-visor ${destello ? 'esc-cam-ok' : ''}`}>
        <video ref={videoRef} playsInline muted autoPlay />
        {estado === 'leyendo' && <div className="esc-cam-guia" aria-hidden="true"><span /></div>}
        {estado === 'abriendo' && <div className="esc-cam-msg">Abriendo la cámara…</div>}
        {estado === 'error' && <div className="esc-cam-msg esc-cam-error">{error}</div>}
      </div>

      {estado === 'leyendo' && (
        <p className="esc-cam-ayuda">
          Coloque el código de barras dentro del recuadro, a unos 15 cm. Con poca luz, acérquese a una ventana o lámpara.
        </p>
      )}

      {camaras.length > 1 && (
        <label className="esc-cam-selector">
          Cámara:
          <select value={camaraId} onChange={(e) => setCamaraId(e.target.value)}>
            <option value="">Trasera (automática)</option>
            {camaras.map((c, i) => <option key={c.deviceId || i} value={c.deviceId}>{c.label || `Cámara ${i + 1}`}</option>)}
          </select>
        </label>
      )}

      {continuo && !incrustado && leidos.length > 0 && (
        <ul className="esc-cam-leidos">
          {leidos.map((l) => <li key={l.t}><span>✔</span> {l.codigo}</li>)}
        </ul>
      )}

      {!incrustado && (
        <div className="esc-cam-pie">
          <button type="button" className="btn-secondary" onClick={() => onCerrarRef.current?.()}>
            {continuo && leidos.length ? 'Terminar' : 'Cancelar'}
          </button>
        </div>
      )}
    </div>
  );

  if (incrustado) return cuerpo;
  return (
    <div className="esc-cam-fondo" onMouseDown={(e) => { if (e.target === e.currentTarget) onCerrarRef.current?.(); }}>
      {cuerpo}
    </div>
  );
}
