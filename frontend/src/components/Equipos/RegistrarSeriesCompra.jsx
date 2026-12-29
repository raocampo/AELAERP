import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
// Registrar los IMEI/series de una línea de compra (módulo Equipos, fase 1).
// Cada renglón es una unidad; si el equipo tiene dos IMEI (dual SIM) se
// escriben en el mismo renglón separados por "/". El costo de cada unidad es
// el de la línea de la compra.
import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { identificadoresUnidad } from './seriesVenta';
import './Equipos.css';

const ESTADOS = { EN_STOCK: 'En stock', VENDIDO: 'Vendido', BAJA: 'De baja', RESERVADO: 'Reservado' };

// `total` (opcional) son las unidades de la línea calculadas por el servidor
// (incluye la venta por paquete de un alias del proveedor).
export default function RegistrarSeriesCompra({ compraId, lineaIndex, linea, total, unidades = [], anulada = false, onCerrar, onListo }) {
  const [texto, setTexto] = useState('');
  const [condicion, setCondicion] = useState('NUEVO');
  const [grado, setGrado] = useState('');
  const [marca, setMarca] = useState('');
  const [guardando, setGuardando] = useState(false);

  const porPaquete = Math.max(1, parseInt(linea?.unidadesPorPaquete ?? 1, 10) || 1);
  const cantidad = Number.isFinite(Number(total)) && total !== undefined && total !== null
    ? Number(total)
    : Math.floor((Number(linea?.cantidad) || 0) * porPaquete);
  // En una compra vigente cuentan todas sus unidades, también las que después
  // se dieron de baja del inventario; en una anulada, ninguna.
  const activas = anulada ? unidades.filter((u) => u.estado !== 'BAJA') : unidades;
  const faltan = Math.max(0, cantidad - activas.length);
  const renglones = texto.split('\n').map((s) => s.trim()).filter(Boolean);

  const guardar = async () => {
    if (!renglones.length) { toast.error('Escriba o escanee al menos un IMEI / serie'); return; }
    if (renglones.length > faltan) { toast.error(`Esta línea admite ${faltan} unidad(es) más`); return; }
    setGuardando(true);
    try {
      const r = await api.post('/equipos/ingreso-compra', {
        compraId, lineaIndex, series: renglones,
        condicion, grado: condicion === 'NUEVO' ? undefined : (grado || undefined),
        marca: marca || undefined,
      });
      toast.success(r.data?.mensaje || 'Equipos registrados');
      onListo?.();
    } catch (e) {
      toast.error(e.response?.data?.mensaje || 'No se pudieron registrar los equipos');
    } finally {
      setGuardando(false);
    }
  };

  return (
    <div className="eqp-modal-fondo" onClick={onCerrar}>
      <div className="eqp-modal" style={{ maxWidth: 680 }} onClick={(e) => e.stopPropagation()}>
        <h3 style={{ marginTop: 0 }}>Registrar IMEI / series — {linea?.descripcion}</h3>
        <p className="eqp-muted" style={{ marginTop: 0 }}>
          Unidades de la línea: <strong>{cantidad}</strong> · registradas: <strong>{activas.length}</strong> · faltan: <strong>{faltan}</strong>.
          Un renglón por equipo; si tiene dos IMEI escríbalos en el mismo renglón separados por "/".
        </p>

        {activas.length > 0 && (
          <div style={{ maxHeight: 160, overflowY: 'auto', marginBottom: 12 }}>
            <table className="eqp-tabla">
              <thead><tr><th>IMEI / serie</th><th>Estado</th></tr></thead>
              <tbody>
                {activas.map((u) => (
                  <tr key={u.id}><td className="eqp-mono">{identificadoresUnidad(u)}</td><td>{ESTADOS[u.estado] || u.estado}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {anulada ? (
          <div className="eqp-aviso">La compra está anulada; sus unidades quedaron de baja.</div>
        ) : faltan > 0 ? (
          <>
            <label className="eqp-campo">
              <span>IMEI / series (uno por renglón)</span>
              <textarea
                className="eqp-mono"
                rows={Math.min(10, Math.max(4, faltan))}
                value={texto}
                onChange={(e) => setTexto(e.target.value)}
                placeholder={'356938035643809 / 356938035643817\n356938035643825'}
                autoFocus
              />
              <small className="eqp-muted">{renglones.length} de {faltan} renglón(es). Con lector de códigos: escanee y presione Enter después de cada equipo.</small>
            </label>
            <div className="eqp-grid" style={{ marginTop: 10 }}>
              <label className="eqp-campo">
                <span>Condición</span>
                <select value={condicion} onChange={(e) => setCondicion(e.target.value)}>
                  <option value="NUEVO">Nuevo</option>
                  <option value="REACONDICIONADO">Reacondicionado</option>
                  <option value="USADO">Usado</option>
                </select>
              </label>
              {condicion !== 'NUEVO' && (
                <label className="eqp-campo">
                  <span>Grado</span>
                  <select value={grado} onChange={(e) => setGrado(e.target.value)}>
                    <option value="">—</option>
                    <option value="A">A</option>
                    <option value="B">B</option>
                    <option value="C">C</option>
                  </select>
                </label>
              )}
              <label className="eqp-campo">
                <span>Marca (opcional)</span>
                <input value={marca} onChange={(e) => setMarca(e.target.value)} placeholder="Samsung, Apple…" />
              </label>
            </div>
          </>
        ) : (
          <div className="eqp-aviso">Todas las unidades de esta línea ya tienen su IMEI / serie registrado.</div>
        )}

        <div className="eqp-modal-pie">
          <button type="button" className="btn-secondary" onClick={onCerrar}>Cerrar</button>
          {faltan > 0 && !anulada && (
            <AccionEscritura type="button" className="btn-primary" onClick={guardar} disabled={guardando || !renglones.length}>
              {guardando ? 'Registrando…' : `Registrar ${renglones.length || ''} equipo(s)`}
            </AccionEscritura>
          )}
        </div>
      </div>
    </div>
  );
}

// Abre el registro con solo la compra y la línea (desde Equipos, el buzón o
// Ítems por revisar): carga las unidades y la línea desde el servidor.
export function RegistrarSeriesCompraLinea({ compraId, lineaIndex, onCerrar, onListo }) {
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let vivo = true;
    api.get(`/equipos/compra/${compraId}`)
      .then((r) => { if (vivo) setDatos(r.data || {}); })
      .catch((e) => { if (vivo) setError(e.response?.data?.mensaje || 'No se pudo cargar la compra'); });
    return () => { vivo = false; };
  }, [compraId]);

  if (error || !datos) {
    return (
      <div className="eqp-modal-fondo" onClick={onCerrar}>
        <div className="eqp-modal" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
          <p>{error || 'Cargando…'}</p>
          <div className="eqp-modal-pie"><button type="button" className="btn-secondary" onClick={onCerrar}>Cerrar</button></div>
        </div>
      </div>
    );
  }
  const linea = (datos.lineas || []).find((l) => l.index === lineaIndex);
  if (!linea) {
    return (
      <div className="eqp-modal-fondo" onClick={onCerrar}>
        <div className="eqp-modal" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
          <p>Esta línea de la compra no corresponde a un producto que se venda con IMEI / serie.</p>
          <div className="eqp-modal-pie"><button type="button" className="btn-secondary" onClick={onCerrar}>Cerrar</button></div>
        </div>
      </div>
    );
  }
  return (
    <RegistrarSeriesCompra
      compraId={compraId}
      lineaIndex={lineaIndex}
      linea={{ descripcion: linea.descripcion }}
      total={linea.total}
      anulada={datos.anulada}
      unidades={(datos.data || []).filter((u) => u.compraLinea === lineaIndex)}
      onCerrar={onCerrar}
      onListo={onListo}
    />
  );
}
