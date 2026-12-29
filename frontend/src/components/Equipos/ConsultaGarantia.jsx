import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
// Consulta rápida de garantía por IMEI o serie: cuánto tiempo le queda, con
// qué documento se vendió y a qué proveedor se compró (sin preguntar a bodega).
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../../services/api';
import BotonEscaner from '../shared/BotonEscaner';
import Badge from './Badge';
import { ResumenGarantia } from './NuevaOrdenServicio';
import { ESTADOS_EQUIPO, descripcionEquipo } from './equiposUtils';

export default function ConsultaGarantia({ onCerrar, puedeRecibir }) {
  const navigate = useNavigate();
  const [valor, setValor] = useState('');
  const [equipo, setEquipo] = useState(null);
  const [error, setError] = useState('');
  const [buscando, setBuscando] = useState(false);

  const buscar = async (v = valor) => {
    const texto = String(v || '').trim();
    if (!texto) return;
    setBuscando(true);
    setError('');
    try {
      const r = await api.get('/equipos/buscar', { params: { valor: texto } });
      setEquipo(r.data.data);
    } catch (e) {
      setEquipo(null);
      setError(e.response?.status === 404 ? `No hay ningún equipo con ${texto}: no fue vendido ni atendido aquí.` : 'No se pudo consultar');
    } finally {
      setBuscando(false);
    }
  };

  return (
    <div className="eqp-modal-fondo" onClick={onCerrar}>
      <div className="eqp-modal" onClick={(e) => e.stopPropagation()}>
        <h2>Consultar garantía</h2>
        <div className="eqp-fila">
          <input
            className="eqp-mono"
            autoFocus
            style={{ flex: 1, minWidth: 200, padding: '8px 10px', border: '1px solid #cbd5e1', borderRadius: 8 }}
            value={valor}
            onChange={(e) => setValor(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') buscar(); }}
            placeholder="IMEI o número de serie"
          />
          <button type="button" className="btn-secondary" disabled={buscando} onClick={() => buscar()}>{buscando ? 'Buscando…' : 'Buscar'}</button>
          <BotonEscaner texto="" continuo={false} titulo="Leer IMEI o serie" onCodigo={(c) => { setValor(c); buscar(c); }} />
        </div>
        {error && <div className="eqp-aviso" style={{ marginTop: 12 }}>{error}</div>}
        {equipo && (
          <div style={{ marginTop: 12 }}>
            <div className="eqp-dato">
              <b>Equipo</b>
              {[equipo.tipo?.nombre, descripcionEquipo(equipo)].filter(Boolean).join(' — ')} · <span className="eqp-mono">{equipo.identificadorPrincipal}</span>{' '}
              <Badge mapa={ESTADOS_EQUIPO} valor={equipo.estado} />
              {equipo.cliente && <div className="eqp-muted">Cliente: {equipo.cliente.razonSocial}</div>}
            </div>
            {equipo.propietario === 'EMPRESA'
              ? <ResumenGarantia equipo={equipo} />
              : <div className="eqp-aviso info" style={{ marginTop: 10 }}>Equipo de un cliente (no lo vendimos): no tiene garantía de venta.</div>}
          </div>
        )}
        <div className="eqp-modal-pie">
          {equipo && <button type="button" className="btn-secondary" onClick={() => navigate(`/equipos/${equipo.id}`)}>Ver ficha</button>}
          {equipo && puedeRecibir && equipo.estado !== 'EN_TALLER' && (equipo.propietario === 'CLIENTE' || equipo.estado === 'VENDIDO') && (
            <AccionEscritura type="button" className="btn-primary" onClick={() => navigate(`/servicio-tecnico/nueva?equipoId=${equipo.id}`)}>Crear orden de servicio</AccionEscritura>
          )}
          <button type="button" className="btn-secondary" onClick={onCerrar}>Cerrar</button>
        </div>
      </div>
    </div>
  );
}
