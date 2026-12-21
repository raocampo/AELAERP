// ============================================================
//  Pendientes sin conexión (2026-12-21): lo que se registró sin internet
//  (ventas del POS, compras, movimientos de caja) y aún no llegó al
//  servidor, o que el servidor rechazó al sincronizar (con su motivo).
//  Las rechazadas se pueden reintentar (tras corregir la causa, p. ej.
//  abrir la caja) o descartar.
// ============================================================
import { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { listarOperaciones, reintentarOperacion, eliminarOperacion } from '../../utils/offlineDB';
import { procesarCola } from '../../utils/syncQueue';
import './ColaSinConexion.css';

const ENTIDADES = {
  factura: 'Factura',
  nota_venta: 'Nota de venta',
  compra: 'Compra',
  caja_movimiento: 'Movimiento de caja',
  caja_apertura: 'Apertura de caja',
};

export default function ColaSinConexion({ onClose, onCambio }) {
  const [ops, setOps] = useState(null);
  const [trabajando, setTrabajando] = useState(false);
  // En una ref: el padre pasa una función nueva en cada render y no debe
  // volver a disparar la carga.
  const avisarCambio = useRef(onCambio);
  useEffect(() => { avisarCambio.current = onCambio; }, [onCambio]);

  const cargar = useCallback(async () => {
    try { setOps(await listarOperaciones()); } catch { setOps([]); }
    avisarCambio.current?.();
  }, []);

  useEffect(() => { cargar(); }, [cargar]);

  const reintentar = async (op) => {
    setTrabajando(true);
    try {
      await reintentarOperacion(op.id);
      await procesarCola();
    } finally {
      setTrabajando(false);
      cargar();
    }
  };

  const descartar = async (op) => {
    if (!window.confirm(`Se descartará «${op.descripcion || ENTIDADES[op.entidad] || 'la operación'}» y no se enviará al servidor. ¿Continuar?`)) return;
    await eliminarOperacion(op.id);
    toast.success('Operación descartada');
    cargar();
  };

  return (
    <div className="csc-fondo" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="csc-modal" onClick={(e) => e.stopPropagation()}>
        <header>
          <h3>Pendientes sin conexión</h3>
          <button type="button" className="csc-cerrar" onClick={onClose} aria-label="Cerrar">×</button>
        </header>
        <p className="csc-nota">
          Se registraron sin internet en este navegador. Las pendientes se envían solas al volver la conexión;
          las rechazadas muestran el motivo: corríjalo y pulse «Reintentar», o descártelas.
        </p>
        {!ops ? (
          <p className="csc-vacio">Cargando…</p>
        ) : ops.length === 0 ? (
          <p className="csc-vacio">No hay nada pendiente. ✓</p>
        ) : (
          <ul className="csc-lista">
            {ops.map((op) => (
              <li key={op.id} className={op.estado === 'fallido' ? 'csc-fallido' : ''}>
                <div className="csc-linea">
                  <strong>{ENTIDADES[op.entidad] || op.entidad}</strong>
                  <span className="csc-estado">{op.estado === 'fallido' ? '✗ Rechazada' : '⏳ Pendiente'}</span>
                </div>
                <div>{op.descripcion}</div>
                <small>{new Date(op.timestamp).toLocaleString('es-EC')}{op.intentos ? ` · ${op.intentos} intento(s)` : ''}</small>
                {op.error && <div className="csc-error">{op.error}</div>}
                {op.estado === 'fallido' && (
                  <div className="csc-acciones">
                    <button type="button" className="btn-secondary" disabled={trabajando} onClick={() => reintentar(op)}>Reintentar</button>
                    <button type="button" className="btn-secondary" disabled={trabajando} onClick={() => descartar(op)}>Descartar</button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
