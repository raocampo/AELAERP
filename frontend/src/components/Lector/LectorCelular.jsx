// ====================================
// LectorCelular — página que se abre en el celular al escanear el QR
// /lector/:token  (pública: el token del enlace es la credencial)
// ====================================
// Lee códigos de barras con la cámara y los envía al computador vinculado.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import EscanerCamara from '../shared/EscanerCamara';
import './LectorCelular.css';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5600/api';
const SENAL_MS = 20000;

export default function LectorCelular() {
  const { token } = useParams();
  const base = `${API_URL}/lector-remoto/t/${encodeURIComponent(token || '')}`;
  const [estado, setEstado] = useState('comprobando'); // comprobando | listo | caducado | sin-red
  const [usuario, setUsuario] = useState('');
  const [escaneando, setEscaneando] = useState(false);
  const [enviados, setEnviados] = useState([]); // { id, codigo, estado: enviando|ok|error }
  const [manual, setManual] = useState('');
  const wakeLock = useRef(null);
  const contador = useRef(0);

  const comprobar = useCallback(async () => {
    try {
      const r = await fetch(base);
      if (r.status === 404) { setEstado('caducado'); setEscaneando(false); return false; }
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      setUsuario(j.data?.usuario || '');
      setEstado('listo');
      return true;
    } catch {
      setEstado((e) => (e === 'caducado' ? e : 'sin-red'));
      return false;
    }
  }, [base]);

  // Comprobar el enlace y avisar periódicamente que el celular sigue conectado.
  useEffect(() => {
    comprobar();
    const id = setInterval(comprobar, SENAL_MS);
    return () => clearInterval(id);
  }, [comprobar]);

  // Mantener la pantalla encendida mientras se escanea (si el navegador lo permite).
  useEffect(() => {
    if (!escaneando || !navigator.wakeLock?.request) return undefined;
    let liberado = false;
    navigator.wakeLock.request('screen').then((w) => {
      if (liberado) w.release(); else wakeLock.current = w;
    }).catch(() => {});
    return () => { liberado = true; wakeLock.current?.release?.().catch?.(() => {}); wakeLock.current = null; };
  }, [escaneando]);

  const enviar = useCallback(async (codigo) => {
    contador.current += 1;
    const id = contador.current;
    setEnviados((prev) => [{ id, codigo, estado: 'enviando' }, ...prev].slice(0, 30));
    const marcar = (e) => setEnviados((prev) => prev.map((x) => (x.id === id ? { ...x, estado: e } : x)));
    for (let intento = 0; intento < 3; intento += 1) {
      try {
        const r = await fetch(`${base}/codigos`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ codigo }),
        });
        if (r.status === 404) { marcar('error'); setEstado('caducado'); setEscaneando(false); return; }
        if (r.ok) { marcar('ok'); return; }
      } catch { /* reintentar */ }
      await new Promise((res) => setTimeout(res, 800 * (intento + 1)));
    }
    marcar('error');
  }, [base]);

  const enviarManual = (e) => {
    e.preventDefault();
    const codigo = manual.trim();
    if (!codigo) return;
    enviar(codigo);
    setManual('');
  };

  return (
    <div className="lc-pagina">
      <header className="lc-cab">
        <div className="lc-marca">AELA <span>Lector de códigos</span></div>
        {estado === 'listo' && <div className="lc-conexion">● Conectado{usuario ? ` con ${usuario}` : ''}</div>}
      </header>

      {estado === 'comprobando' && <p className="lc-msg">Conectando con el computador…</p>}

      {estado === 'caducado' && (
        <div className="lc-alerta lc-alerta-error">
          <strong>El enlace caducó o fue cerrado.</strong>
          <p>En el computador, abra <em>📱 Lector celular</em> y escanee de nuevo el código QR.</p>
        </div>
      )}

      {estado === 'sin-red' && (
        <div className="lc-alerta">
          <strong>Sin conexión con el servidor.</strong>
          <p>Revise el internet del celular. Se reintenta automáticamente.</p>
          <button type="button" className="lc-btn" onClick={comprobar}>Reintentar ahora</button>
        </div>
      )}

      {estado === 'listo' && (
        <>
          {escaneando ? (
            <section className="lc-visor">
              <EscanerCamara incrustado continuo onCodigo={enviar} onCerrar={() => setEscaneando(false)} />
              <button type="button" className="lc-btn lc-btn-sec" onClick={() => setEscaneando(false)}>Pausar cámara</button>
            </section>
          ) : (
            <section className="lc-inicio">
              <p>Cada código que lea aparecerá en la pantalla abierta del computador (POS, factura, compra, etiquetas…).</p>
              <button type="button" className="lc-btn lc-btn-grande" onClick={() => setEscaneando(true)}>
                📷 Comenzar a escanear
              </button>
            </section>
          )}

          <form className="lc-manual" onSubmit={enviarManual}>
            <input
              value={manual}
              onChange={(e) => setManual(e.target.value)}
              placeholder="O escriba el código y envíelo"
              inputMode="text"
              autoComplete="off"
            />
            <button type="submit" className="lc-btn">Enviar</button>
          </form>
        </>
      )}

      {enviados.length > 0 && (
        <section className="lc-lista">
          <h2>Enviados</h2>
          <ul>
            {enviados.map((x) => (
              <li key={x.id} className={`lc-item lc-item-${x.estado}`}>
                <span className="lc-codigo">{x.codigo}</span>
                <span className="lc-est">
                  {x.estado === 'ok' ? '✔ Enviado' : x.estado === 'error' ? '✖ No se envió' : 'Enviando…'}
                </span>
                {x.estado === 'error' && estado === 'listo' && (
                  <button type="button" className="lc-reenviar" onClick={() => enviar(x.codigo)}>Reenviar</button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
