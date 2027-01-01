import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
// ====================================
// COMPONENTE: DETALLE DE FACTURA
// frontend/src/components/Facturacion/DetalleFactura.jsx
// ====================================

import { useCallback, useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import api from '../../services/api';
import toast from 'react-hot-toast';
import { formatFechaLarga, formatFechaHora, formatFechaCorta, fechaLimiteAnulacionSri, ventanaLibreAnulacionVencida } from '../../utils/fecha';
import { abrirBlobEnNuevaPestana, descargarXml } from '../../utils/exportCsv';
import { errorIvaFactura } from '../../utils/ivaFactura';
import { useAuth } from '../../context/useAuth';
import { nombreFormaPago } from '../../utils/formasPago';
import { fmtMoneda } from '../../utils/formato';
import './DetalleFactura.css';
// ─── Timeline de estado SRI ───────────────────────────────────────────────────
const PASOS_SRI = [
  { key: 'PENDIENTE_FIRMA', label: 'Generado',  icon: '📄' },
  { key: 'ENVIADO',         label: 'Enviado',   icon: '📤' },
  { key: 'AUTORIZADO',      label: 'Autorizado', icon: '✅' },
];

const TimelineSRI = ({ estado }) => {
  const orden = { PENDIENTE_FIRMA: 0, LISTO_ENVIAR: 0, ENVIADO: 1, AUTORIZADO: 2, RECHAZADO: -1, ANULADO: -1 };
  const paso  = orden[estado] ?? 0;
  const rechazado = estado === 'RECHAZADO';
  const anulado   = estado === 'ANULADO';

  return (
    <div className="sri-timeline">
      {PASOS_SRI.map((p, i) => {
        const done    = i <= paso && !rechazado && !anulado;
        const current = i === paso && !rechazado && !anulado;
        return (
          <div key={p.key} className={`timeline-paso ${done ? 'done' : ''} ${current ? 'current' : ''}`}>
            <div className="timeline-icon">{rechazado && i === 1 ? '❌' : anulado && i === 0 ? '🚫' : p.icon}</div>
            <span className="timeline-label">{p.label}</span>
            {i < PASOS_SRI.length - 1 && <div className={`timeline-linea ${i < paso && !rechazado ? 'done' : ''}`} />}
          </div>
        );
      })}
    </div>
  );
};

// ─── Componente principal ─────────────────────────────────────────────────────
const DetalleFactura = () => {
  const { id } = useParams();
  const navigate = useNavigate();

  const [factura,    setFactura]    = useState(null);
  const [loading,    setLoading]    = useState(true);

  // Modal Nota de Crédito
  const [modalNC,    setModalNC]    = useState(false);
  const [ncMotivo,   setNcMotivo]   = useState('');
  const [ncDetalles, setNcDetalles] = useState([]);
  // Equipos con IMEI/serie vendidos en la factura (módulo Equipos): en una
  // devolución parcial se eligen los que vuelven a stock.
  const { sistema } = useAuth();
  const [ncEquipos, setNcEquipos] = useState([]);
  const [enviandoNC, setEnviandoNC] = useState(false);

  // Modal Anular
  const [modalAnular,  setModalAnular]  = useState(false);
  const [motivoAnular, setMotivoAnular] = useState('');
  const [anulando,     setAnulando]     = useState(false);
  const [ncAnulacion,  setNcAnulacion]  = useState(null);
  // Dentro del plazo del SRI: emitir NC (por defecto) o anularla en el portal.
  const [crearNCEleccion, setCrearNCEleccion] = useState(true);
  const [procesandoSri, setProcesandoSri] = useState(false);

  const cargar = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get(`/facturas/${id}`);
      const f   = res.data.data;
      setFactura(f);
      // Inicializar detalles NC con los mismos detalles de la factura
      const dets = typeof f.detalles === 'string' ? JSON.parse(f.detalles) : f.detalles;
      setNcDetalles(dets.map(d => ({ ...d, incluir: true, cantidadOriginal: d.cantidad, devolver: [] })));
    } catch {
      toast.error('Error al cargar la factura');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => { cargar(); }, [cargar]);

  const abrirPDF = async (endpoint) => {
    try {
      await abrirBlobEnNuevaPestana(api, endpoint);
    } catch {
      toast.error('No se pudo generar el documento');
    }
  };

  const descargarPDF  = () => abrirPDF(`/facturas/${id}/pdf`);
  const imprimirRecibo = () => abrirPDF(`/facturas/${id}/recibo`);

  const descargarXML = async () => {
    try {
      await descargarXml(api, `/facturas/${id}/xml`, {}, `factura-${factura.numeroFactura}.xml`);
    } catch {
      toast.error('Sin XML disponible');
    }
  };

  const reenviar = async () => {
    const tid = toast.loading('Reenviando al SRI...');
    try {
      const res = await api.post(`/facturas/${id}/reenviar`);
      toast.dismiss(tid);
      const estadoFinal = res.data.data?.estadoSri || '';
      if (estadoFinal === 'AUTORIZADO') {
        toast.success('¡Factura autorizada por el SRI!');
      } else if (estadoFinal === 'RECHAZADO') {
        toast.error(res.data.mensaje || 'Rechazado por el SRI');
      } else {
        toast.success(res.data.mensaje || 'Procesado');
      }
      await cargar();
    } catch (err) {
      toast.dismiss(tid);
      toast.error(err.response?.data?.error || 'Error');
    }
  };

  // Reenvía el RIDE por correo (al comprador o a otro correo) y registra el resultado.
  const enviarCorreo = async () => {
    const destino = window.prompt('Enviar la factura al correo:', factura.correoDestinatario || factura.emailComprador || '');
    if (destino === null) return;
    const tid = toast.loading('Enviando correo...');
    try {
      const res = await api.post(`/facturas/${id}/reenviar-correo`, { email: destino.trim() });
      toast.dismiss(tid);
      toast.success(res.data.mensaje || 'Correo enviado');
    } catch (err) {
      toast.dismiss(tid);
      toast.error(err.response?.data?.error || 'No se pudo enviar el correo');
    } finally {
      cargar();
    }
  };

  useEffect(() => {
    if (!modalNC || !sistema?.equiposHabilitado || !factura?.id) return;
    const conEquipos = (Array.isArray(factura.detalles) ? factura.detalles : []).some((d) => Array.isArray(d?.equiposVendidos) && d.equiposVendidos.length);
    if (!conEquipos) { setNcEquipos([]); return; }
    api.get(`/equipos/factura/${factura.id}`).then((r) => setNcEquipos(r.data.data || [])).catch(() => setNcEquipos([]));
  }, [modalNC, sistema?.equiposHabilitado, factura]);

  const alternarDevolucion = (i, equipoId) => {
    setNcDetalles(prev => prev.map((x, j) => {
      if (j !== i) return x;
      const devolver = x.devolver.includes(equipoId) ? x.devolver.filter((v) => v !== equipoId) : [...x.devolver, equipoId];
      return { ...x, devolver, incluir: devolver.length ? true : x.incluir, cantidad: devolver.length ? devolver.length : x.cantidadOriginal };
    }));
  };

  const emitirNC = async () => {
    const detallesFiltrados = ncDetalles.filter(d => d.incluir);
    if (!ncMotivo) return toast.error('Escriba el motivo de la Nota de Crédito');
    if (!detallesFiltrados.length) return toast.error('Seleccione al menos un ítem');
    const malaCantidad = detallesFiltrados.find(d => !(Number(d.cantidad) > 0) || Number(d.cantidad) > Number(d.cantidadOriginal));
    if (malaCantidad) return toast.error(`Revise la cantidad de "${malaCantidad.descripcion}" (máximo ${malaCantidad.cantidadOriginal})`);
    setEnviandoNC(true);
    try {
      const res = await api.post('/facturas/notas-credito', {
        facturaId: factura.id,
        motivoModificacion: ncMotivo,
        detalles: detallesFiltrados.map(d => ({
          descripcion:    d.descripcion,
          cantidad:       d.cantidad,
          precioUnitario: d.precioUnitario,
          ivaPorcentaje:  d.ivaPorcentaje,
          ...(d.devolver?.length ? { devolverEquipos: d.devolver } : {}),
        })),
      });
      toast.success(`Nota de Crédito ${res.data.data.numeroNC} emitida`);
      setModalNC(false);
      cargar();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Error al emitir NC');
    } finally {
      setEnviandoNC(false);
    }
  };

  const anularFactura = async () => {
    if (!motivoAnular.trim()) return toast.error('Escriba el motivo de anulación');
    setAnulando(true);
    try {
      const body = { motivo: motivoAnular };
      if (enPlazoSri) body.crearNC = crearNCEleccion;
      const res = await api.post(`/facturas/${id}/anular`, body);
      toast.success(res.data.mensaje || 'Factura anulada', { duration: res.data.ncAnulacion ? 5000 : 9000 });
      setModalAnular(false);
      setCrearNCEleccion(true);
      setMotivoAnular('');
      if (res.data.ncAnulacion) setNcAnulacion(res.data.ncAnulacion);
      await cargar();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Error al anular');
    } finally {
      setAnulando(false);
    }
  };

  // Anulación pendiente en el portal del SRI: el usuario confirma que la hizo
  // o, si ya no puede (plazo vencido), emite la nota de crédito.
  const confirmarAnulacionSri = async () => {
    if (!window.confirm(`¿Confirma que la factura ${factura.numeroFactura} ya fue ANULADA en el portal del SRI? Dejará de declararse como venta y se informará como anulada en el ATS.`)) return;
    setProcesandoSri(true);
    try {
      const res = await api.post(`/facturas/${id}/confirmar-anulacion-sri`);
      toast.success(res.data.mensaje || 'Anulación confirmada');
      await cargar();
    } catch (err) {
      toast.error(err.response?.data?.error || 'No se pudo confirmar');
    } finally {
      setProcesandoSri(false);
    }
  };

  const anularConNC = async () => {
    if (!window.confirm(`Se emitirá una Nota de Crédito al 100% de la factura ${factura.numeroFactura} y se enviará al SRI. La factura seguirá vigente y se declarará junto con la NC. ¿Continuar?`)) return;
    setProcesandoSri(true);
    try {
      const res = await api.post(`/facturas/${id}/anular-con-nc`);
      toast.success(res.data.mensaje || 'Nota de crédito emitida', { duration: 6000 });
      if (res.data.ncAnulacion) setNcAnulacion(res.data.ncAnulacion);
      await cargar();
    } catch (err) {
      toast.error(err.response?.data?.error || 'No se pudo emitir la nota de crédito');
    } finally {
      setProcesandoSri(false);
    }
  };

  if (loading) return <div className="loading">Cargando factura...</div>;
  if (!factura) return <div className="error">Factura no encontrada</div>;

  const detalles = typeof factura.detalles === 'string' ? JSON.parse(factura.detalles) : factura.detalles;
  const errorIva = !factura.anulada && !['AUTORIZADO', 'ANULADO', 'HISTORICO'].includes(factura.estadoSri)
    ? errorIvaFactura(detalles || [], factura.fechaEmision) : '';
  const pagos    = typeof factura.pagos    === 'string' ? JSON.parse(factura.pagos)    : factura.pagos;
  const mensajes = factura.mensajesSri;
  const mensajesReales = mensajes?.mensajes || mensajes?.recepcion?.mensajes;
  // Sin mensajes reales de rechazo: el SRI nunca llegó a revisar el
  // contenido de la factura, fue un problema técnico/de conectividad (ej.
  // el SRI devolvió una página HTML en vez de su respuesta normal) — no
  // amerita el mismo tono de alarma que un rechazo real de contenido.
  const esProblemaTecnico = mensajes && !(Array.isArray(mensajesReales) && mensajesReales.length > 0) && (
    mensajes.estado === 'DESCONOCIDO' || Boolean(mensajes.error) || Boolean(mensajes.code)
    || /<!DOCTYPE\s+HTML|<html[\s>]/i.test(JSON.stringify(mensajes))
  );

  // Res. SRI NAC-DGERCGC25-00000014, Art. 3 (vigente desde 2026-01-01): las
  // facturas a "Consumidor Final" (tipo '07') ya autorizadas por el SRI no se
  // pueden anular ni tener Nota de Crédito — es una restricción legal.
  const bloqueadoConsumidorFinal = factura.tipoIdentificacionComprador === '07' && factura.estadoSri === 'AUTORIZADO';
  const limiteSri = fechaLimiteAnulacionSri(factura.fechaEmision);
  const enPlazoSri = factura.estadoSri === 'AUTORIZADO' && !ventanaLibreAnulacionVencida(factura.fechaEmision);
  const pendienteSri = factura.anulada && factura.anulacionModo === 'SRI_PENDIENTE';
  const etiquetaAnulada = {
    NOTA_CREDITO: 'ANULADA CON NOTA DE CRÉDITO',
    SRI_PENDIENTE: 'ANULACIÓN PENDIENTE EN EL SRI',
    SRI: 'ANULADA EN EL SRI',
  }[factura.anulacionModo] || 'ANULADA';

  return (
    <div className="detalle-factura-container">
      {/* Header */}
      <div className="det-fact-header">
        <div>
          <h1>Factura {factura.numeroFactura}</h1>
          <p className="det-fact-fecha">
            Emitida el {formatFechaLarga(factura.fechaEmision)}
            {factura.anulada && <span className="badge-anulada">{etiquetaAnulada}</span>}
          </p>
        </div>
        <div className="det-fact-acciones">
          <button className="btn-secondary" onClick={() => navigate('/facturas')}>← Volver</button>
          <button className="btn-secondary" onClick={descargarPDF}>📄 RIDE PDF</button>
          <button className="btn-secondary" onClick={imprimirRecibo}>🖨️ Recibo POS</button>
          <button className="btn-secondary" onClick={descargarXML}>📥 XML</button>
          {factura.estadoSri === 'AUTORIZADO' && !factura.anulada && (
            <AccionEscritura className="btn-secondary" onClick={enviarCorreo}>✉️ Enviar por correo</AccionEscritura>
          )}
          {['PENDIENTE_FIRMA', 'RECHAZADO', 'ERROR', 'FIRMADO_PENDIENTE_ENVIO'].includes(factura.estadoSri) && !factura.anulada && !errorIva && (
            <AccionEscritura className="btn-secondary" onClick={reenviar}>{factura.estadoSri === 'PENDIENTE_FIRMA' ? '🧾 Firmar y enviar' : '🔄 Reenviar SRI'}</AccionEscritura>
          )}
          {!factura.anulada && factura.estadoSri !== 'ANULADO' && !bloqueadoConsumidorFinal && (
            <AccionEscritura className="btn-danger-outline" onClick={() => setModalAnular(true)}>
              🚫 Anular factura
            </AccionEscritura>
          )}
          {!factura.anulada && factura.estadoSri !== 'ANULADO' && !bloqueadoConsumidorFinal && (
            <button className="btn-nc" onClick={() => setModalNC(true)}>
              📝 Nota de Crédito
            </button>
          )}
          {bloqueadoConsumidorFinal && (
            <span
              className="badge-bloqueo-cf"
              title="Resolución SRI NAC-DGERCGC25-00000014, Art. 3 (vigente desde 2026-01-01): las facturas a Consumidor Final ya autorizadas no se pueden anular ni tener Nota de Crédito."
            >
              🔒 No anulable (Consumidor Final)
            </span>
          )}
        </div>
      </div>

      {pendienteSri && (
        <div className="det-card det-anulacion-pendiente" role="alert">
          <h2>⚠️ Falta anularla en el SRI</h2>
          <p>
            La venta se anuló en AELA, pero ante el SRI la factura <strong>sigue vigente</strong> y por eso
            se sigue declarando en el F104 y el ATS. AELA no puede anularla en el SRI por usted.
          </p>
          {enPlazoSri ? (
            <p>
              Ingrese a <strong>SRI en línea → Facturación electrónica → Anulación de comprobantes</strong> y
              anúlela hasta el <strong>{formatFechaCorta(limiteSri)}</strong>. Luego confirme aquí.
            </p>
          ) : (
            <p>
              El plazo para anularla en el SRI venció el <strong>{formatFechaCorta(limiteSri)}</strong>. Si no
              alcanzó a anularla, emita la nota de crédito: es la única vía que queda.
            </p>
          )}
          <div className="det-anulacion-acciones">
            <AccionEscritura className="btn-primary" onClick={confirmarAnulacionSri} disabled={procesandoSri}>
              ✅ Confirmar anulación en el SRI
            </AccionEscritura>
            <AccionEscritura className="btn-secondary" onClick={anularConNC} disabled={procesandoSri}>
              📝 Emitir nota de crédito
            </AccionEscritura>
          </div>
        </div>
      )}
      {factura.anulada && factura.anulacionModo === 'NOTA_CREDITO' && (
        <div className="det-card det-anulacion-nc">
          <p>
            Venta anulada con nota de crédito. La factura <strong>sigue vigente en el SRI</strong>: se declara
            como venta de su mes y la nota de crédito se descuenta en el mes en que se emitió.
          </p>
        </div>
      )}

      {/* Timeline SRI */}
      <div className="det-card">
        <h2>Estado SRI</h2>
        <TimelineSRI estado={factura.estadoSri} />
        {errorIva && (
          <div role="alert" className="det-errores">
            <strong>La factura contiene una tarifa de IVA inválida.</strong>
            <p>{errorIva}</p>
            <p>Anula localmente esta factura no autorizada y emite una nueva con los datos correctos.
              Reenviar el mismo XML repetirá el rechazo.</p>
          </div>
        )}
        {factura.numeroAutorizacion && (
          <div className="det-autorizacion">
            <span className="det-label">N° Autorización:</span>
            <code className="det-codigo">{factura.numeroAutorizacion}</code>
          </div>
        )}
        {factura.fechaAutorizacion && (
          <div className="det-autorizacion">
            <span className="det-label">Fecha Autorización:</span>
            <span>{formatFechaHora(factura.fechaAutorizacion)}</span>
          </div>
        )}
        {factura.estadoSri === 'RECHAZADO' && mensajes && (
          <div className={esProblemaTecnico ? 'det-errores det-errores--tecnico' : 'det-errores'}>
            <strong>{esProblemaTecnico ? 'Aviso:' : 'Mensajes del SRI:'}</strong>
            {esProblemaTecnico ? (
              <p className="sri-error-tecnico">
                Hubo un problema temporal de comunicación con el servidor del SRI — esto{' '}
                <strong>no significa que la factura tenga un error</strong>. Hacé clic en
                "🔄 Reenviar SRI" para intentarlo de nuevo.
              </p>
            ) : Array.isArray(mensajesReales) && mensajesReales.length > 0 ? (
              <ul className="sri-error-list">
                {mensajesReales.map((m, i) => (
                  <li key={i}>
                    {m.identificador && <code className="sri-error-code">{m.identificador}</code>}
                    {m.identificador ? ' ' : ''}{m.mensaje}
                    {m.informacionAdicional && (
                      <small className="sri-error-info"> — {m.informacionAdicional}</small>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <pre>{JSON.stringify(mensajes, null, 2)}</pre>
            )}
          </div>
        )}
        <div className="det-clave">
          <span className="det-label">Clave de Acceso:</span>
          <code className="det-codigo small">{factura.claveAcceso}</code>
        </div>
      </div>

      {/* Datos del comprador */}
      <div className="det-grid-2">
        <div className="det-card">
          <h2>🏢 Emisor</h2>
          <div className="det-row"><span>RUC:</span><strong>{factura.rucEmisor}</strong></div>
          <div className="det-row"><span>Razón Social:</span><strong>{factura.razonSocialEmisor}</strong></div>
        </div>
        <div className="det-card">
          <h2>👤 Receptor</h2>
          <div className="det-row"><span>Identificación:</span><strong>{factura.identificacionComprador}</strong></div>
          <div className="det-row"><span>Razón Social:</span><strong>{factura.razonSocialComprador}</strong></div>
          {factura.direccionComprador && (
            <div className="det-row"><span>Dirección:</span><span>{factura.direccionComprador}</span></div>
          )}
          {factura.emailComprador && (
            <div className="det-row"><span>Email:</span><span>{factura.emailComprador}</span></div>
          )}
          {factura.estadoSri === 'AUTORIZADO' && (
            <div className="det-row">
              <span>Envío por correo:</span>
              <span>
                {factura.correoEstado === 'ENVIADO' && <>✅ Enviado a {factura.correoDestinatario}{factura.correoEnviadoEn ? ` el ${formatFechaHora(factura.correoEnviadoEn)}` : ''}</>}
                {factura.correoEstado === 'ERROR' && <>⚠️ No se pudo enviar{factura.correoError ? `: ${factura.correoError}` : ''}</>}
                {factura.correoEstado === 'SIN_DESTINATARIO' && <>Sin correo del comprador</>}
                {!factura.correoEstado && <>Sin registro de envío</>}
                {factura.correoIntentos > 1 && <> · {factura.correoIntentos} intentos</>}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Detalles */}
      <div className="det-card">
        <h2>📋 Detalles</h2>
        <div className="det-tabla-wrap">
          <table className="det-tabla">
            <thead>
              <tr>
                <th>Código</th>
                <th>Descripción</th>
                <th className="text-right">Cant.</th>
                <th className="text-right">P. Unit.</th>
                <th className="text-right">Desc.</th>
                <th>IVA</th>
                <th className="text-right">Subtotal</th>
              </tr>
            </thead>
            <tbody>
              {detalles.map((d, i) => {
                const cant  = parseFloat(d.cantidad)        || 0;
                const prec  = parseFloat(d.precioUnitario)  || 0;
                const desc  = parseFloat(d.descuento)       || 0;
                const sub   = (cant * prec - desc).toFixed(2);
                return (
                  <tr key={i}>
                    <td data-label="Código">{d.codigoPrincipal || '—'}</td>
                    <td data-label="Descripción">{d.descripcion}</td>
                    <td data-label="Cant." className="text-right">{cant}</td>
                    <td data-label="P. Unit." className="text-right">${prec.toFixed(2)}</td>
                    <td data-label="Desc." className="text-right">${desc.toFixed(2)}</td>
                    <td data-label="IVA"><span className="iva-badge">{d.ivaPorcentaje || 0}%</span></td>
                    <td data-label="Subtotal" className="text-right"><strong>${sub}</strong></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Totales */}
        <div className="det-totales">
          <div className="det-total-fila"><span>Subtotal 0%:</span><span>{fmtMoneda(factura.subtotal0 || 0)}</span></div>
          {Number(factura.subtotal8 || 0) > 0 && <div className="det-total-fila"><span>Subtotal 8% turismo:</span><span>{fmtMoneda(factura.subtotal8)}</span></div>}
          <div className="det-total-fila"><span>Subtotal 15%:</span><span>{fmtMoneda(factura.subtotal15 || 0)}</span></div>
          <div className="det-total-fila"><span>Total Descuento:</span><span>-{fmtMoneda(factura.totalDescuento || 0)}</span></div>
          <div className="det-total-fila"><span>IVA:</span><span>{fmtMoneda(factura.totalIva || 0)}</span></div>
          {parseFloat(factura.propina) > 0 && (
            <div className="det-total-fila"><span>Propina:</span><span>{fmtMoneda(factura.propina || 0)}</span></div>
          )}
          <div className="det-total-fila principal"><span>TOTAL:</span><span>{fmtMoneda(factura.importeTotal || 0)}</span></div>
        </div>
      </div>

      {/* Pago */}
      <div className="det-card">
        <h2>💳 Forma de Pago</h2>
        {pagos?.map((p, i) => (
          <div key={i} className="det-row">
            <span>{nombreFormaPago(p)}{p.referencia ? ` · ${p.referencia}` : ''}:</span>
            <strong>{fmtMoneda(p.total || 0)}</strong>
          </div>
        ))}
      </div>

      {/* Modal Anular factura */}
      {modalAnular && (
        <div className="modal-overlay" onClick={() => setModalAnular(false)}>
          <div className="modal-content nc-modal" onClick={e => e.stopPropagation()}>
            <h3>🚫 Anular Factura {factura.numeroFactura}</h3>

            {factura.estadoSri === 'AUTORIZADO' && enPlazoSri ? (
              <div className="anular-warning">
                <p>⚠️ <strong>Esta factura ya fue autorizada por el SRI.</strong></p>
                <p style={{ marginTop: 8, marginBottom: 10 }}>
                  Puede anularla en el portal del SRI hasta el <strong>{formatFechaCorta(limiteSri)}</strong>{' '}
                  (día 7 del mes siguiente, Res. NAC-DGERCGC25-00000014). Elija cómo proceder:
                </p>
                <label className="anular-opcion">
                  <input type="radio" name="crearNCdet" checked={crearNCEleccion === true}
                    onChange={() => setCrearNCEleccion(true)} />
                  <span>
                    <strong>Emitir Nota de Crédito</strong> — AELA la genera y la envía al SRI. La factura
                    <u> sigue vigente</u> y se declara junto con la nota de crédito.
                  </span>
                </label>
                <label className="anular-opcion">
                  <input type="radio" name="crearNCdet" checked={crearNCEleccion === false}
                    onChange={() => setCrearNCEleccion(false)} />
                  <span>
                    <strong>Anularla en el portal del SRI</strong> — para facturas con errores o ventas no
                    realizadas. Después de anularla allí, confírmelo en esta pantalla.
                  </span>
                </label>
              </div>
            ) : factura.estadoSri === 'AUTORIZADO' ? (
              <div className="anular-warning">
                <p>⚠️ <strong>Esta factura ya fue autorizada por el SRI.</strong></p>
                <p style={{ marginTop: 8 }}>
                  Ya pasó el plazo para anularla en el SRI (día 7 del mes siguiente). AELA emitirá una{' '}
                  <strong>Nota de Crédito al 100%</strong> con el motivo indicado y la enviará al SRI. La
                  factura sigue vigente y se declara junto con la nota de crédito.
                </p>
              </div>
            ) : (
              <p style={{ color: '#64748b', fontSize: '0.88rem', margin: '8px 0 12px' }}>
                La factura no está autorizada por el SRI. Se marcará como
                <strong> ANULADA</strong> localmente y se revertirán los movimientos
                de inventario y caja.
              </p>
            )}

            <div className="nc-field">
              <label>Motivo de anulación *</label>
              <input
                value={motivoAnular}
                onChange={e => setMotivoAnular(e.target.value)}
                placeholder="Ej: Error en datos del cliente, factura duplicada..."
              />
            </div>

            <div className="modal-actions">
              <button className="btn-secondary" onClick={() => { setModalAnular(false); setMotivoAnular(''); setCrearNCEleccion(true); }}>
                Cancelar
              </button>
              <AccionEscritura
                className="btn-danger"
                onClick={anularFactura}
                disabled={anulando || !motivoAnular.trim()}
              >
                {anulando
                  ? 'Anulando...'
                  : factura.estadoSri !== 'AUTORIZADO'
                    ? '🚫 Anular factura'
                    : (enPlazoSri && crearNCEleccion === false) ? '🚫 Anular (completar en el SRI)' : '🚫 Anular + emitir NC'}
              </AccionEscritura>
            </div>
          </div>
        </div>
      )}

      {/* Resultado NC de anulación */}
      {ncAnulacion && (
        <div className="modal-overlay" onClick={() => setNcAnulacion(null)}>
          <div className="modal-content" onClick={e => e.stopPropagation()}>
            <h3>✅ Anulación procesada</h3>
            <div className="anular-nc-info">
              <p>📄 Nota de Crédito emitida: <strong>{ncAnulacion.numeroNC}</strong></p>
              <p style={{ color: '#64748b', fontSize: '0.85rem', marginTop: 6 }}>
                La NC está pendiente de firma y envío al SRI.
                Vaya al <strong>Buzón SRI</strong> para enviarla y obtener la autorización.
              </p>
            </div>
            <div className="modal-actions">
              <button className="btn-secondary" onClick={() => setNcAnulacion(null)}>Cerrar</button>
              <button className="btn-primary" onClick={() => navigate('/buzon-sri')}>
                📤 Ir al Buzón SRI
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Nota de Crédito */}
      {modalNC && (
        <div className="modal-overlay">
          <div className="modal-content nc-modal" onClick={e => e.stopPropagation()}>
            <h3>📝 Emitir Nota de Crédito</h3>
            <p className="nc-desc">
              La NC se emite contra la factura <strong>{factura.numeroFactura}</strong>.
              Seleccione los ítems a acreditar y escriba el motivo.
            </p>

            <div className="nc-field">
              <label>Motivo de la Nota de Crédito *</label>
              <input
                value={ncMotivo}
                onChange={e => setNcMotivo(e.target.value)}
                placeholder="Ej: Anulación por error en datos, devolución de servicio..."
              />
            </div>

            <div className="nc-detalles-lista">
              <label>Ítems a incluir en la NC</label>
              {ncDetalles.map((d, i) => (
                <label key={i} className="nc-det-item">
                  <input
                    type="checkbox"
                    checked={d.incluir}
                    onChange={e => setNcDetalles(prev => prev.map((x, j) => j === i ? { ...x, incluir: e.target.checked } : x))}
                  />
                  <span style={{ flex: 1 }}>{d.descripcion} — ${parseFloat(d.precioUnitario).toFixed(2)} c/u</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    max={d.cantidadOriginal}
                    value={d.cantidad}
                    disabled={!d.incluir || d.devolver.length > 0}
                    title={`Cantidad a acreditar (máximo ${d.cantidadOriginal})`}
                    style={{ width: 70 }}
                    onChange={e => setNcDetalles(prev => prev.map((x, j) => j === i ? { ...x, cantidad: e.target.value } : x))}
                  />
                </label>
              ))}
              {ncEquipos.length > 0 && (
                <div style={{ marginTop: 10, padding: 10, background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 8 }}>
                  <strong>Equipos devueltos (vuelven a stock)</strong>
                  <p style={{ margin: '4px 0 8px', fontSize: 13, color: '#475569' }}>
                    Marque los IMEI/series que el cliente devuelve: la cantidad de la línea se ajusta sola, el IMEI va en la nota de crédito
                    y el equipo regresa al inventario. Si solo es un descuento, no marque ninguno.
                  </p>
                  {ncDetalles.map((d, i) => {
                    const unidades = ncEquipos.filter((u) => u.linea === i);
                    if (!unidades.length) return null;
                    return (
                      <div key={i} style={{ marginBottom: 6 }}>
                        <div style={{ fontSize: 13, fontWeight: 600 }}>{d.descripcion}</div>
                        {unidades.map((u) => (
                          <label key={u.id} style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13, opacity: u.devolvible ? 1 : 0.6 }}>
                            <input type="checkbox" disabled={!u.devolvible} checked={d.devolver.includes(u.id)} onChange={() => alternarDevolucion(i, u.id)} />
                            <span style={{ fontFamily: 'monospace' }}>{u.identificador}</span>
                            {!u.devolvible && <span>({u.estado === 'EN_STOCK' ? 'ya devuelto' : u.estado})</span>}
                          </label>
                        ))}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="modal-actions">
              <button className="btn-secondary" onClick={() => setModalNC(false)}>Cancelar</button>
              <AccionEscritura className="btn-primary" onClick={emitirNC} disabled={enviandoNC}>
                {enviandoNC ? 'Emitiendo...' : '✅ Emitir NC'}
              </AccionEscritura>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default DetalleFactura;
