import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
// Cuadrícula 3×3 para dibujar (o ver) el patrón de desbloqueo del celular
// del cliente (2026-12-20). Funciona con el mouse y con el dedo (pointer
// events). En modo solo lectura muestra el recorrido con el orden de cada
// punto: el inicio en verde.
import { useRef, useState } from 'react';
import { agregarPunto } from './patronUtils';

const TAM = 180;
const PASO = TAM / 3;
const centro = (n) => ({ x: ((n - 1) % 3) * PASO + PASO / 2, y: Math.floor((n - 1) / 3) * PASO + PASO / 2 });
const RADIO_TOQUE = PASO * 0.34;

export default function PatronDesbloqueo({ valor = [], onChange, soloLectura = false }) {
  const svgRef = useRef(null);
  const [dibujando, setDibujando] = useState(false);
  const [cursor, setCursor] = useState(null);

  const puntoEn = (e) => {
    const r = svgRef.current.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * TAM;
    const y = ((e.clientY - r.top) / r.height) * TAM;
    for (let n = 1; n <= 9; n++) {
      const c = centro(n);
      if (Math.hypot(c.x - x, c.y - y) <= RADIO_TOQUE) return { n, x, y };
    }
    return { n: null, x, y };
  };

  const empezar = (e) => {
    if (soloLectura) return;
    const p = puntoEn(e);
    if (!p.n) return;
    e.preventDefault();
    svgRef.current.setPointerCapture?.(e.pointerId);
    setDibujando(true);
    setCursor({ x: p.x, y: p.y });
    onChange?.([p.n]);
  };
  const mover = (e) => {
    if (!dibujando) return;
    e.preventDefault();
    const p = puntoEn(e);
    setCursor({ x: p.x, y: p.y });
    if (p.n && !valor.includes(p.n)) onChange?.(agregarPunto(valor, p.n));
  };
  const terminar = () => { setDibujando(false); setCursor(null); };

  const ultimo = valor.length ? centro(valor[valor.length - 1]) : null;
  return (
    <div className="eqp-patron">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${TAM} ${TAM}`}
        width={TAM}
        height={TAM}
        role="img"
        aria-label={valor.length ? `Patrón ${valor.join('-')}` : 'Patrón vacío'}
        style={{ touchAction: 'none', cursor: soloLectura ? 'default' : 'crosshair', userSelect: 'none' }}
        onPointerDown={empezar}
        onPointerMove={mover}
        onPointerUp={terminar}
        onPointerCancel={terminar}
      >
        <rect x="0" y="0" width={TAM} height={TAM} rx="12" fill="#f8fafc" stroke="#cbd5e1" />
        {valor.length > 1 && (
          <polyline
            points={valor.map((n) => `${centro(n).x},${centro(n).y}`).join(' ')}
            fill="none" stroke="#2563eb" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" opacity="0.75"
          />
        )}
        {dibujando && ultimo && cursor && (
          <line x1={ultimo.x} y1={ultimo.y} x2={cursor.x} y2={cursor.y} stroke="#2563eb" strokeWidth="4" strokeLinecap="round" opacity="0.35" />
        )}
        {Array.from({ length: 9 }, (_, i) => i + 1).map((n) => {
          const c = centro(n);
          const orden = valor.indexOf(n);
          const activo = orden >= 0;
          return (
            <g key={n}>
              <circle cx={c.x} cy={c.y} r={activo ? 13 : 7} fill={orden === 0 ? '#16a34a' : activo ? '#2563eb' : '#94a3b8'} />
              {activo && <text x={c.x} y={c.y + 4} textAnchor="middle" fontSize="11" fontWeight="bold" fill="#fff">{orden + 1}</text>}
            </g>
          );
        })}
      </svg>
      {!soloLectura && (
        <div className="eqp-patron-pie">
          <span className="eqp-muted">{valor.length ? `${valor.join('-')} (${valor.length} puntos)` : 'Dibuje el patrón desde el primer punto'}</span>
          {valor.length > 0 && <AccionEscritura type="button" className="btn-link" onClick={() => onChange?.([])}>Borrar</AccionEscritura>}
        </div>
      )}
    </div>
  );
}
