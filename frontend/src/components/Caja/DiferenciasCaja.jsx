import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { useAuth } from '../../context/useAuth';
import { tienePermiso } from '../../utils/roles';
import { formatFechaCorta } from '../../utils/fecha';
import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
import ArqueoDenominaciones from './ArqueoDenominaciones';
import './Arqueo.css';

const texto = (dif) => `${dif > 0 ? 'Sobrante' : 'Faltante'} de $${Math.abs(dif).toFixed(2)}`;
const FALTANTE = { tipo: 'EGRESO', monto: '', motivo: '' };

/**
 * Cierres con diferencia de efectivo. No se pueden descartar: desaparecen al
 * cuadrar. `soloAviso` muestra el resumen con un enlace a Caja Diaria.
 */
export default function DiferenciasCaja({ soloAviso = false, version = 0, onCambio }) {
  const { usuario } = useAuth();
  const puedeCuadrar = tienePermiso(usuario?.rol, 'caja.gestionar', usuario?.permisosExtra);
  const [cajas, setCajas] = useState([]);
  const [abierta, setAbierta] = useState(null);
  const [modo, setModo] = useState('recuento');
  const [detalle, setDetalle] = useState({});
  const [motivo, setMotivo] = useState('');
  const [faltante, setFaltante] = useState(FALTANTE);
  const [guardando, setGuardando] = useState(false);

  const cargar = useCallback(async () => {
    try {
      const { data } = await api.get('/caja/diferencias');
      setCajas(data.data || []);
    } catch { /* El aviso es complementario: la pantalla sigue funcionando. */ }
  }, []);
  useEffect(() => { cargar(); }, [cargar, version]);

  const elegir = (caja) => {
    const ultimo = caja.arqueoCierre.revisiones.at(-1) || caja.arqueoCierre.original;
    setAbierta(caja.id);
    setModo('recuento');
    setDetalle(ultimo.cantidades || {});
    setMotivo('');
    setFaltante({ ...FALTANTE, tipo: caja.diferencia < 0 ? 'EGRESO' : 'INGRESO', monto: Math.abs(caja.diferencia).toFixed(2) });
  };

  const guardar = async (e, ruta, cuerpo) => {
    e.preventDefault();
    setGuardando(true);
    try {
      const { data } = await api.post(ruta, cuerpo);
      const diferencia = Number(data.data.diferenciaCierre);
      toast.success(diferencia ? `Guardado. Queda un ${texto(diferencia).toLowerCase()}.` : 'Caja cuadrada.');
      setAbierta(null);
      await cargar();
      onCambio?.();
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'No se pudo guardar el cuadre.');
    } finally {
      setGuardando(false);
    }
  };

  if (!cajas.length) return null;
  if (soloAviso) {
    return (
      <div className="arqueo-aviso" role="alert">
        <strong>{cajas.length === 1 ? 'Hay una caja cerrada con diferencia' : `Hay ${cajas.length} cajas cerradas con diferencia`}</strong>
        <span>{cajas.slice(0, 3).map((c) => `${formatFechaCorta(c.fechaOperacion)}: ${texto(c.diferencia)}`).join(' · ')}</span>
        <Link to="/caja">Cuadrar en Caja Diaria</Link>
      </div>
    );
  }

  return (
    <section className="arqueo-aviso" role="alert">
      <strong>Cajas cerradas con diferencia</strong>
      {cajas.map((caja) => (
        <div key={caja.id} className="arqueo-pendiente">
          <div className="arqueo-pendiente-fila">
            <span>{formatFechaCorta(caja.fechaOperacion)} · {caja.nombreCaja} · {texto(caja.diferencia)}</span>
            {puedeCuadrar && (
              <button type="button" className="btn-secondary" onClick={() => (abierta === caja.id ? setAbierta(null) : elegir(caja))}>
                {abierta === caja.id ? 'Cancelar' : 'Cuadrar'}
              </button>
            )}
          </div>
          {abierta === caja.id && (
            <>
              <label className="arqueo-campo">
                <span>Cómo cuadrar</span>
                <select value={modo} onChange={(e) => setModo(e.target.value)}>
                  <option value="recuento">Volver a contar el efectivo</option>
                  <option value="movimiento">Registrar el movimiento que faltaba</option>
                </select>
              </label>
              {modo === 'recuento' ? (
                <form onSubmit={(e) => guardar(e, `/caja/${caja.id}/recuento`, { arqueo: detalle, observacion: motivo })}>
                  <ArqueoDenominaciones detalle={detalle} esperado={caja.esperado} onChange={setDetalle} />
                  <label className="arqueo-campo">
                    <span>Motivo</span>
                    <textarea rows="2" required value={motivo} onChange={(e) => setMotivo(e.target.value)} />
                  </label>
                  <AccionEscritura type="submit" className="btn-primary" disabled={guardando}>Guardar recuento</AccionEscritura>
                </form>
              ) : (
                <form onSubmit={(e) => guardar(e, `/caja/${caja.id}/movimiento-faltante`, faltante)}>
                  <label className="arqueo-campo">
                    <span>Tipo</span>
                    <select value={faltante.tipo} onChange={(e) => setFaltante((p) => ({ ...p, tipo: e.target.value }))}>
                      <option value="INGRESO">Ingreso que no se registró</option>
                      <option value="EGRESO">Egreso que no se registró</option>
                    </select>
                  </label>
                  <label className="arqueo-campo">
                    <span>Monto</span>
                    <input type="number" min="0.01" step="0.01" required value={faltante.monto} onChange={(e) => setFaltante((p) => ({ ...p, monto: e.target.value }))} />
                  </label>
                  <label className="arqueo-campo">
                    <span>Motivo</span>
                    <textarea rows="2" required value={faltante.motivo} onChange={(e) => setFaltante((p) => ({ ...p, motivo: e.target.value }))} />
                  </label>
                  <AccionEscritura type="submit" className="btn-primary" disabled={guardando}>Registrar movimiento</AccionEscritura>
                </form>
              )}
            </>
          )}
        </div>
      ))}
    </section>
  );
}
