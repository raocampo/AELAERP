// Ventana para elegir el IMEI/serie de cada unidad que se vende (POS,
// Factura, Nota de venta). Se puede escanear/digitar el IMEI o marcarlo en
// la lista de unidades en stock del producto. Al aceptar devuelve la lista
// de identificadores; la cantidad de la línea pasa a ser ese número.
import { useEffect, useMemo, useRef, useState } from 'react';
import api from '../../services/api';
import { identificadoresUnidad } from './seriesVenta';
import './Equipos.css';

const CONDICION = { NUEVO: 'Nuevo', REACONDICIONADO: 'Reacondicionado', USADO: 'Usado' };

export default function SelectorSeries({ linea, onAceptar, onCerrar }) {
  const [unidades, setUnidades] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [elegidos, setElegidos] = useState(() => (Array.isArray(linea?.series) ? linea.series : []));
  const [texto, setTexto] = useState('');
  const [aviso, setAviso] = useState('');
  const entrada = useRef(null);

  useEffect(() => {
    let vivo = true;
    api.get('/equipos/disponibles', { params: { codigo: linea?.codigoPrincipal || undefined } })
      .then((r) => { if (vivo) setUnidades(r.data?.data || []); })
      .catch((e) => { if (vivo) setAviso(e.response?.data?.mensaje || 'No se pudo cargar las unidades en stock'); })
      .finally(() => { if (vivo) setCargando(false); });
    entrada.current?.focus();
    return () => { vivo = false; };
  }, [linea?.codigoPrincipal]);

  // Unidad por cualquiera de sus identificadores (IMEI 1, IMEI 2, serie).
  const porValor = useMemo(() => {
    const m = new Map();
    unidades.forEach((u) => {
      m.set(u.identificadorPrincipal, u);
      (u.idents || []).forEach((i) => m.set(i.valor, u));
    });
    return m;
  }, [unidades]);

  const alternar = (u) => {
    setAviso('');
    setElegidos((prev) => (prev.includes(u.identificadorPrincipal)
      ? prev.filter((x) => x !== u.identificadorPrincipal)
      : [...prev, u.identificadorPrincipal]));
  };

  const agregarTexto = async () => {
    const valor = texto.trim().toUpperCase().replace(/\s+/g, '');
    if (!valor) return;
    setTexto('');
    const local = porValor.get(valor) || porValor.get(valor.replace(/\D/g, ''));
    if (local) {
      if (elegidos.includes(local.identificadorPrincipal)) { setAviso(`${valor} ya está en la lista.`); return; }
      setAviso('');
      setElegidos((prev) => [...prev, local.identificadorPrincipal]);
      return;
    }
    // No está en el stock de este producto: decir por qué.
    try {
      const r = await api.get('/equipos/buscar', { params: { valor } });
      const eq = r.data?.data;
      if (eq?.propietario === 'CLIENTE') setAviso(`${valor} es un equipo de cliente (taller), no se puede vender.`);
      else if (eq && !['EN_STOCK', 'RESERVADO'].includes(eq.estado)) setAviso(`${valor} no está disponible (estado: ${eq.estado}).`);
      else if (eq) setAviso(`${valor} está registrado en otro producto (${eq.modelo || eq.producto?.nombre || 'otro modelo'}).`);
      else setAviso(`${valor} no está registrado.`);
    } catch {
      setAviso(`${valor} no está registrado en Equipos. Regístrelo desde la compra o en Equipos → Nuevo.`);
    }
    entrada.current?.focus();
  };

  return (
    <div className="eqp-modal-fondo" onClick={onCerrar}>
      <div className="eqp-modal" style={{ maxWidth: 720 }} onClick={(e) => e.stopPropagation()}>
        <h3 style={{ marginTop: 0 }}>IMEI / serie — {linea?.descripcion || linea?.codigoPrincipal}</h3>
        <p className="eqp-muted" style={{ marginTop: 0 }}>
          El SRI exige que la factura o nota de venta indique el IMEI o número de serie de cada equipo vendido.
          Escanee o digite el IMEI, o márquelo en la lista.
        </p>

        <div className="eqp-fila" style={{ marginBottom: 10 }}>
          <input
            ref={entrada}
            className="eqp-mono"
            style={{ flex: 1, minWidth: 220 }}
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); agregarTexto(); } }}
            placeholder="Escanee o digite el IMEI / serie y presione Enter"
          />
          <button type="button" className="btn-secondary" onClick={agregarTexto}>Agregar</button>
        </div>
        {aviso && <div className="eqp-aviso">{aviso}</div>}

        {elegidos.length > 0 && (
          <div style={{ marginBottom: 12 }}>
            <strong>Elegidos ({elegidos.length}):</strong>{' '}
            {elegidos.map((v) => (
              <span key={v} className="eqp-badge eqp-mono" style={{ margin: '2px 4px 2px 0' }}>
                {v}{' '}
                <button type="button" className="btn-link danger" onClick={() => setElegidos((p) => p.filter((x) => x !== v))} aria-label={`Quitar ${v}`}>×</button>
              </span>
            ))}
          </div>
        )}

        {cargando ? (
          <div className="eqp-vacio">Cargando unidades en stock…</div>
        ) : unidades.length === 0 ? (
          <div className="eqp-vacio">No hay unidades en stock de este producto. Registre los IMEI desde la compra (Compras → detalle → "Registrar IMEI/series").</div>
        ) : (
          <div style={{ maxHeight: 320, overflowY: 'auto' }}>
            <table className="eqp-tabla">
              <thead>
                <tr><th></th><th>IMEI / serie</th><th>Modelo</th><th>Condición</th></tr>
              </thead>
              <tbody>
                {unidades.map((u) => (
                  <tr key={u.id} onClick={() => alternar(u)} style={{ cursor: 'pointer' }}>
                    <td><input type="checkbox" readOnly checked={elegidos.includes(u.identificadorPrincipal)} /></td>
                    <td className="eqp-mono">{identificadoresUnidad(u)}</td>
                    <td>{[u.marca, u.modelo].filter(Boolean).join(' ') || '—'}</td>
                    <td>{CONDICION[u.condicion] || u.condicion}{u.grado ? ` (${u.grado})` : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="eqp-modal-pie">
          <button type="button" className="btn-secondary" onClick={onCerrar}>Cancelar</button>
          <button type="button" className="btn-primary" onClick={() => onAceptar(elegidos)} disabled={!elegidos.length}>
            Usar {elegidos.length} unidad(es)
          </button>
        </div>
      </div>
    </div>
  );
}
