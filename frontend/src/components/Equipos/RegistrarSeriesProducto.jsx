import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
// Registrar los IMEI/series del stock que ya existe de un producto (inventario
// inicial o mercadería sin compra registrada). No mueve el inventario: solo
// identifica las unidades que ya están contadas en el stock. La mercadería
// nueva se registra desde la compra.
import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { identificadoresUnidad } from './seriesVenta';
import './Equipos.css';

const ESTADOS = { EN_STOCK: 'En stock', RESERVADO: 'Reservado' };

export default function RegistrarSeriesProducto({ productoId, onCerrar }) {
  const [datos, setDatos] = useState(null);
  const [texto, setTexto] = useState('');
  const [condicion, setCondicion] = useState('NUEVO');
  const [grado, setGrado] = useState('');
  const [guardando, setGuardando] = useState(false);

  const cargar = useCallback(() => {
    api.get(`/equipos/producto/${productoId}`)
      .then((r) => setDatos(r.data.data))
      .catch((e) => { toast.error(e.response?.data?.mensaje || 'No se pudo cargar el producto'); onCerrar(); });
  }, [productoId, onCerrar]);
  useEffect(() => { cargar(); }, [cargar]);

  const renglones = texto.split('\n').map((s) => s.trim()).filter(Boolean);
  const faltan = datos?.faltan;
  const dosImei = Array.isArray(datos?.tipo?.identificadores) && datos.tipo.identificadores.length > 1;

  const guardar = async () => {
    if (!renglones.length) { toast.error('Escriba o escanee al menos un IMEI / serie'); return; }
    if (faltan !== null && faltan !== undefined && renglones.length > faltan) { toast.error(`Según el stock puede registrar ${faltan} unidad(es) más`); return; }
    setGuardando(true);
    try {
      const r = await api.post('/equipos/ingreso-producto', {
        productoId, series: renglones, condicion, grado: condicion === 'NUEVO' ? undefined : (grado || undefined),
      });
      toast.success(r.data?.mensaje || 'Unidades registradas');
      setTexto('');
      cargar();
    } catch (e) {
      toast.error(e.response?.data?.mensaje || 'No se pudieron registrar');
    } finally {
      setGuardando(false);
    }
  };

  return (
    <div className="eqp-modal-fondo" onClick={onCerrar}>
      <div className="eqp-modal" style={{ maxWidth: 680 }} onClick={(e) => e.stopPropagation()}>
        {!datos ? <div className="eqp-vacio">Cargando…</div> : (
          <>
            <h2>IMEI / series — {datos.producto.nombre}</h2>
            {!datos.producto.controlSerie || !datos.tipo ? (
              <div className="eqp-aviso">Edite el producto: marque «Se vende con IMEI / serie» y elija el tipo de equipo.</div>
            ) : (
              <>
                <p className="eqp-muted" style={{ marginTop: 0 }}>
                  {datos.producto.inventariable
                    ? <>Stock: <b>{datos.producto.stockActual}</b> · con IMEI/serie: <b>{datos.unidades.length}</b> · faltan: <b>{faltan}</b>. </>
                    : <>Con IMEI/serie: <b>{datos.unidades.length}</b>. </>}
                  Aquí se registra el stock que ya tiene. La mercadería nueva se registra desde la compra (botón «IMEI» en el detalle de la compra).
                </p>
                {datos.unidades.length > 0 && (
                  <div style={{ maxHeight: 160, overflowY: 'auto', marginBottom: 12 }}>
                    <table className="eqp-tabla">
                      <thead><tr><th>IMEI / serie</th><th>Estado</th></tr></thead>
                      <tbody>
                        {datos.unidades.map((u) => (
                          <tr key={u.id}><td className="eqp-mono">{identificadoresUnidad(u)}</td><td>{ESTADOS[u.estado] || u.estado}</td></tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {faltan === 0 ? (
                  <div className="eqp-aviso ok">Todas las unidades del stock ya tienen su IMEI / serie.</div>
                ) : (
                  <>
                    <label className="eqp-campo">
                      <span>{datos.tipo.nombre}: un renglón por equipo{dosImei ? ' (dos IMEI separados por "/")' : ''}</span>
                      <textarea className="eqp-mono" rows={6} value={texto} onChange={(e) => setTexto(e.target.value)} autoFocus
                        placeholder={dosImei ? '356938035643809 / 356938035643817\n356938035643825' : 'SN123456\nSN123457'} />
                      <small className="eqp-muted">{renglones.length}{faltan !== null && faltan !== undefined ? ` de ${faltan}` : ''} renglón(es). Con lector: escanee y presione Enter después de cada equipo.</small>
                    </label>
                    <div className="eqp-grid" style={{ marginTop: 10 }}>
                      <label className="eqp-campo"><span>Condición</span>
                        <select value={condicion} onChange={(e) => setCondicion(e.target.value)}>
                          <option value="NUEVO">Nuevo</option>
                          <option value="REACONDICIONADO">Reacondicionado</option>
                          <option value="USADO">Usado</option>
                        </select>
                      </label>
                      {condicion !== 'NUEVO' && (
                        <label className="eqp-campo"><span>Grado</span>
                          <select value={grado} onChange={(e) => setGrado(e.target.value)}>
                            <option value="">—</option><option value="A">A</option><option value="B">B</option><option value="C">C</option>
                          </select>
                        </label>
                      )}
                    </div>
                  </>
                )}
              </>
            )}
            <div className="eqp-modal-pie">
              <button type="button" className="btn-secondary" onClick={onCerrar}>Cerrar</button>
              {datos.producto.controlSerie && datos.tipo && faltan !== 0 && (
                <AccionEscritura type="button" className="btn-primary" onClick={guardar} disabled={guardando || !renglones.length}>
                  {guardando ? 'Registrando…' : `Registrar ${renglones.length || ''} unidad(es)`}
                </AccionEscritura>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
