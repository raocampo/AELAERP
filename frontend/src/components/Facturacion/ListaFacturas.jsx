import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
// ====================================
// COMPONENTE: LISTA DE FACTURAS
// frontend/src/components/Facturacion/ListaFacturas.jsx
// ====================================

import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/useAuth';
import api from '../../services/api';
import toast from 'react-hot-toast';
import { formatFechaCorta, ventanaLibreAnulacionVencida, fechaLimiteAnulacionSri } from '../../utils/fecha';
import { IcVer, IcPDF, IcDescargar, IcReenviar, IcAnular } from '../../utils/icons';
import { descargarExcel, descargarPdf, descargarXml, abrirBlobEnNuevaPestana } from '../../utils/exportCsv';
import './ListaFacturas.css';
import MenuSecciones from '../Layout/MenuSecciones';
import AccesoSinCorreo from './AccesoSinCorreo';

const fmtMoneda = (v) => `$${(Number(v) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// ─── Badge de estado SRI ─────────────────────────────────────────────────────
// Una factura anulada en AELA puede seguir vigente en el SRI: si se compensó
// con nota de crédito o si aún no se anuló en el portal del SRI.
const ANULACION_LABEL = {
  NOTA_CREDITO:  { label: 'Anulada con NC',  cls: 'anulado',   title: 'Venta anulada con nota de crédito. La factura sigue vigente en el SRI y se declara junto con la NC.' },
  SRI_PENDIENTE: { label: 'Anular en el SRI', cls: 'rechazado', title: 'Falta anularla en el portal del SRI y confirmarlo en AELA. Mientras tanto se declara como venta vigente.' },
  SRI:           { label: 'Anulada en el SRI', cls: 'anulado', title: 'Anulada en el portal del SRI.' },
};

const BadgeEstado = ({ estado, anulada, modo }) => {
  if (anulada && ANULACION_LABEL[modo]) {
    const a = ANULACION_LABEL[modo];
    return <span className={`sri-badge ${a.cls}`} title={a.title}>{a.label}</span>;
  }
  const conf = {
    PENDIENTE_FIRMA: { label: 'Pendiente firma', cls: 'pendiente-firma' },
    LISTO_ENVIAR:    { label: 'Listo enviar',    cls: 'listo-enviar'    },
    ENVIADO:         { label: 'Enviado',          cls: 'enviado'         },
    AUTORIZADO:      { label: 'Autorizado',       cls: 'autorizado'      },
    RECHAZADO:       { label: 'Rechazado',        cls: 'rechazado'       },
    ANULADO:         { label: 'Anulado',          cls: 'anulado'         },
    HISTORICO:       { label: 'Histórica',        cls: 'listo-enviar'    },
  };
  const c = conf[estado] || { label: estado, cls: 'pendiente-firma' };
  return <span className={`sri-badge ${c.cls}`}>{c.label}</span>;
};

// ─── Tab: Facturas ────────────────────────────────────────────────────────────
const TabFacturas = ({ navigate, onIrNC }) => {
  const [facturas, setFacturas]   = useState([]);
  const [resumen,  setResumen]    = useState(null);
  const [loading,  setLoading]    = useState(true);
  const [busqueda, setBusqueda]   = useState('');
  const [filtroEstado, setFiltroEstado] = useState('');
  const [fechaDesde, setFechaDesde] = useState('');
  const [fechaHasta, setFechaHasta] = useState('');
  const [modalAnular, setModalAnular]   = useState(null);
  const [motivoAnul,  setMotivoAnul]    = useState('');
  // Elección del emisor cuando la factura autorizada todavía está dentro de
  // la ventana libre (hasta el día 7 del mes siguiente a la emisión): crear
  // NC (recomendado, sobre todo con productos inventariables) o anular sin
  // NC avisando que debe anularla también en el portal del SRI. Fuera de esa
  // ventana no se pregunta — se fuerza NC como hace el sistema desde siempre.
  const [crearNCEleccion, setCrearNCEleccion] = useState(true);
  const [anulandoId,  setAnulandoId]    = useState(null);
  const [ncResultado, setNcResultado]   = useState(null);
  const [exportando,      setExportando]      = useState(false);
  const [imprimiendoPdf,  setImprimiendoPdf]  = useState(false);
  const [modalAsiento,    setModalAsiento]    = useState(null);
  const [regenerandoId,   setRegenerandoId]   = useState(null);
  // Paginación (2026-12-19): antes se traían todas las facturas de una vez.
  const [pagina,  setPagina]  = useState(1);
  const [porPagina, setPorPagina] = useState(50);
  const [total,   setTotal]   = useState(0);
  const [paginas, setPaginas] = useState(1);

  const buildParams = useCallback(() => {
    const p = {};
    if (filtroEstado) p.estado = filtroEstado;
    if (busqueda)     p.busqueda = busqueda;
    if (fechaDesde)   p.fechaDesde = fechaDesde;
    if (fechaHasta)   p.fechaHasta = fechaHasta;
    return p;
  }, [busqueda, filtroEstado, fechaDesde, fechaHasta]);

  const cargar = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get('/facturas', { params: { ...buildParams(), page: pagina, limit: porPagina } });
      setFacturas(res.data.data || []);
      setResumen(res.data.resumen || null);
      setTotal(res.data.total ?? (res.data.data || []).length);
      setPaginas(res.data.pages || 1);
    } catch {
      toast.error('Error al cargar facturas');
    } finally {
      setLoading(false);
    }
  }, [buildParams, pagina, porPagina]);

  // Al cambiar un filtro se vuelve a la primera página.
  useEffect(() => { setPagina(1); }, [busqueda, filtroEstado, fechaDesde, fechaHasta, porPagina]);

  useEffect(() => {
    const timer = setTimeout(() => { cargar(); }, busqueda ? 350 : 0);
    return () => clearTimeout(timer);
  }, [cargar, busqueda]);

  const paginador = (abajo = false) => (
    <div className={`fact-paginador${abajo ? ' abajo' : ''}`}>
      <button type="button" className="btn-secondary" disabled={pagina <= 1 || loading} onClick={() => setPagina(1)} title="Primera página">«</button>
      <button type="button" className="btn-secondary" disabled={pagina <= 1 || loading} onClick={() => setPagina((p) => p - 1)}>← Anterior</button>
      <span>Página <strong>{pagina}</strong> de <strong>{paginas}</strong> · {total} factura{total === 1 ? '' : 's'}</span>
      <button type="button" className="btn-secondary" disabled={pagina >= paginas || loading} onClick={() => setPagina((p) => p + 1)}>Siguiente →</button>
      <button type="button" className="btn-secondary" disabled={pagina >= paginas || loading} onClick={() => setPagina(paginas)} title="Última página">»</button>
      {!abajo && (
        <select className="fact-select" value={porPagina} onChange={(e) => setPorPagina(Number(e.target.value))} title="Facturas por página">
          {[25, 50, 100, 200].map((n) => <option key={n} value={n}>{n} por página</option>)}
        </select>
      )}
    </div>
  );

  const descargarPDF = async (factura) => {
    try {
      await abrirBlobEnNuevaPestana(api, `/facturas/${factura.id}/pdf`);
    } catch {
      toast.error('Error al generar PDF');
    }
  };

  const descargarXML = async (factura) => {
    try {
      await descargarXml(api, `/facturas/${factura.id}/xml`, {}, `factura-${factura.numeroFactura}.xml`);
    } catch {
      toast.error('Sin XML disponible aún');
    }
  };

  const reenviarSRI = async (factura) => {
    const tid = toast.loading('Reenviando al SRI...');
    try {
      const res = await api.post(`/facturas/${factura.id}/reenviar`);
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
      toast.error(err.response?.data?.error || 'Error al reenviar');
    }
  };

  const exportarExcel = async () => {
    setExportando(true);
    try {
      await descargarExcel(api, '/facturas/exportar/xlsx', buildParams(), `ventas-${new Date().toISOString().slice(0, 10)}.xlsx`);
      toast.success('Excel exportado correctamente');
    } catch {
      toast.error('No se pudo exportar el Excel');
    } finally {
      setExportando(false);
    }
  };

  const imprimirPdf = async () => {
    setImprimiendoPdf(true);
    try {
      await descargarPdf(api, '/facturas/exportar/pdf', buildParams(), `ventas-${new Date().toISOString().slice(0, 10)}.pdf`);
    } catch {
      toast.error('No se pudo generar el PDF');
    } finally {
      setImprimiendoPdf(false);
    }
  };

  const regenerarAsiento = async (factura) => {
    setRegenerandoId(factura.id);
    try {
      const res = await api.post(`/facturas/${factura.id}/regenerar-asiento`);
      toast.success(res.data.mensaje || 'Asiento generado correctamente');
    } catch (err) {
      toast.error(err.response?.data?.error || 'No se pudo generar el asiento');
    } finally {
      setRegenerandoId(null);
      setModalAsiento(null);
    }
  };

  const enVentanaLibreAnulacion = (factura) =>
    factura?.estadoSri === 'AUTORIZADO' && !ventanaLibreAnulacionVencida(factura.fechaEmision);

  const confirmarAnular = async () => {
    if (!motivoAnul.trim()) return toast.error('Escriba el motivo de anulación');
    setAnulandoId(modalAnular.id);
    try {
      const body = { motivo: motivoAnul };
      if (enVentanaLibreAnulacion(modalAnular)) body.crearNC = crearNCEleccion;
      const res = await api.post(`/facturas/${modalAnular.id}/anular`, body);
      toast.success(res.data.mensaje || 'Factura anulada', { duration: res.data.ncAnulacion ? 4000 : 7000 });
      if (res.data.ncAnulacion) {
        setNcResultado({ factura: modalAnular, nc: res.data.ncAnulacion });
      }
      setModalAnular(null);
      setMotivoAnul('');
      setCrearNCEleccion(true);
      await cargar();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Error al anular');
    } finally {
      setAnulandoId(null);
    }
  };

  const exportarResumenCsv = () => {
    if (!resumen) return;
    const t = resumen.totales;
    const lineas = [
      'Forma de cobro,Facturas,Base 0%,Base IVA,IVA,Total',
      ...resumen.grupos.map(g => `"${g.etiqueta}",${g.facturas},${g.base0.toFixed(2)},${g.baseIva.toFixed(2)},${g.iva.toFixed(2)},${g.total.toFixed(2)}`),
      `"TOTAL",${t.facturas},${t.base0.toFixed(2)},${t.baseIva.toFixed(2)},${t.iva.toFixed(2)},${t.total.toFixed(2)}`,
    ];
    const blob = new Blob(['\uFEFF' + lineas.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url  = URL.createObjectURL(blob);
    const a    = Object.assign(document.createElement('a'), { href: url, download: `resumen-ventas-${new Date().toISOString().slice(0, 10)}.csv` });
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const t = resumen?.totales;

  return (
    <>
      {/* KPIs de ventas (facturas vigentes: sin anuladas ni rechazadas) */}
      {t && (
        <section className="vent-summary">
          <article className="vent-summary-card"><span>Facturas vigentes</span><strong>{t.facturas}</strong></article>
          <article className="vent-summary-card"><span>Total vendido</span><strong>{fmtMoneda(t.total)}</strong></article>
          <article className="vent-summary-card"><span>Base 0% IVA</span><strong>{fmtMoneda(t.base0)}</strong></article>
          <article className="vent-summary-card"><span>Base con IVA</span><strong>{fmtMoneda(t.baseIva)}</strong></article>
          <article className="vent-summary-card vent-summary-card--iva"><span>IVA cobrado</span><strong>{fmtMoneda(t.iva)}</strong></article>
          <article className="vent-summary-card"><span>Anuladas / rechazadas</span><strong>{t.anuladas + t.rechazadas}</strong></article>
        </section>
      )}

      {t && resumen.grupos.length > 0 && (
        <section className="vent-resumen">
          <div className="vent-resumen-header">
            <h3>Resumen por forma de cobro</h3>
            <button className="btn-secondary" onClick={exportarResumenCsv}>📊 Descargar resumen CSV</button>
          </div>
          <div className="vent-resumen-scroll">
            <table className="vent-resumen-tabla">
              <thead>
                <tr>
                  <th>Forma de cobro</th><th className="num">Facturas</th>
                  <th className="num">Base 0%</th><th className="num">Base IVA</th>
                  <th className="num">IVA</th><th className="num">Total</th>
                </tr>
              </thead>
              <tbody>
                {resumen.grupos.map(g => (
                  <tr key={g.categoria}>
                    <td>{g.etiqueta}</td><td className="num">{g.facturas}</td>
                    <td className="num">{fmtMoneda(g.base0)}</td><td className="num">{fmtMoneda(g.baseIva)}</td>
                    <td className="num iva-cell">{fmtMoneda(g.iva)}</td><td className="num total-cell">{fmtMoneda(g.total)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td><strong>TOTAL</strong></td><td className="num"><strong>{t.facturas}</strong></td>
                  <td className="num"><strong>{fmtMoneda(t.base0)}</strong></td><td className="num"><strong>{fmtMoneda(t.baseIva)}</strong></td>
                  <td className="num iva-cell"><strong>{fmtMoneda(t.iva)}</strong></td><td className="num total-cell"><strong>{fmtMoneda(t.total)}</strong></td>
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="vent-resumen-nota">
            Según los filtros aplicados. Una factura con varias formas de pago se reparte en proporción a cada una
            (por eso la columna Facturas puede sumar más que el total).
          </p>
        </section>
      )}

      {/* Filtros */}
      <div className="fact-filtros">
        <input
          className="fact-busqueda"
          placeholder="Buscar por N° factura, cliente o RUC/CI..."
          value={busqueda}
          onChange={e => setBusqueda(e.target.value)}
        />
        <input type="date" className="fact-select" value={fechaDesde} onChange={e => setFechaDesde(e.target.value)} title="Desde" />
        <input type="date" className="fact-select" value={fechaHasta} onChange={e => setFechaHasta(e.target.value)} title="Hasta" />
        <select value={filtroEstado} onChange={e => setFiltroEstado(e.target.value)} className="fact-select">
          <option value="">Todos los estados</option>
          <option value="PENDIENTE_FIRMA">Pendiente firma</option>
          <option value="ENVIADO">Enviado</option>
          <option value="AUTORIZADO">Autorizado</option>
          <option value="RECHAZADO">Rechazado</option>
          <option value="ANULADO">Anulado</option>
          <option value="HISTORICO">Histórica</option>
        </select>
      </div>

      {/* Exportar */}
      <div className="fact-export-bar">
        <button className="btn-secondary" onClick={exportarExcel} disabled={exportando || facturas.length === 0}>
          {exportando ? 'Exportando…' : '⬇ Excel'}
        </button>
        <button className="btn-secondary" onClick={imprimirPdf} disabled={imprimiendoPdf || facturas.length === 0}>
          {imprimiendoPdf ? 'Generando…' : '🖨 PDF'}
        </button>
      </div>

      {/* Tabla */}
      {loading ? (
        <div className="loading">Cargando facturas...</div>
      ) : facturas.length === 0 ? (
        <div className="fact-vacio">
          <p>{busqueda || filtroEstado || fechaDesde || fechaHasta ? 'No hay facturas con esos filtros.' : 'No hay facturas registradas.'}</p>
          <AccionEscritura className="btn-primary" onClick={() => navigate('/facturas/nueva')}>
            + Emitir primera factura
          </AccionEscritura>
        </div>
      ) : (
        <>
        {paginador()}
        <div className="fact-table-wrap">
          <table className="fact-table">
            <thead>
              <tr>
                <th>N° Factura</th>
                <th>Fecha</th>
                <th>Cliente</th>
                <th>CI / RUC</th>
                <th className="text-right">Total</th>
                <th>Estado SRI</th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {facturas.map(f => (
                <tr key={f.id} className={f.anulada ? 'row-anulada' : ''}>
                  <td>
                    <button
                      className="fact-link"
                      onClick={() => navigate(`/facturas/${f.id}`)}
                    >
                      {f.numeroFactura}
                    </button>
                  </td>
                  <td>{formatFechaCorta(f.fechaEmision)}</td>
                  <td className="fact-cliente">{f.razonSocialComprador}</td>
                  <td>{f.identificacionComprador}</td>
                  <td className="text-right">
                    <strong>${parseFloat(f.importeTotal).toFixed(2)}</strong>
                  </td>
                  <td>
                    <BadgeEstado estado={f.estadoSri} anulada={f.anulada} modo={f.anulacionModo} />
                    {f.cobrada && (
                      <span
                        className="sri-badge cobrada"
                        title={f.fechaCobro ? `Cobrada el ${formatFechaCorta(f.fechaCobro)}` : 'Cobrada'}
                        style={{ marginLeft: 4 }}
                      >
                        💰 Cobrada
                      </span>
                    )}
                  </td>
                  <td>
                    <div className="tbl-acciones">
                      <button className="btn-icon ic-ver" title="Ver detalle"
                        onClick={() => navigate(`/facturas/${f.id}`)}>
                        <IcVer/>
                      </button>
                      <button className="btn-icon ic-pdf" title="Descargar RIDE PDF"
                        onClick={() => descargarPDF(f)}>
                        <IcPDF/>
                      </button>
                      {(f.estadoSri === 'AUTORIZADO' || f.xmlFirmado) && (
                        <button className="btn-icon ic-xml" title="Descargar XML"
                          onClick={() => descargarXML(f)}>
                          <IcDescargar/>
                        </button>
                      )}
                      {['PENDIENTE_FIRMA', 'RECHAZADO', 'ENVIADO', 'ERROR', 'FIRMADO_PENDIENTE_ENVIO'].includes(f.estadoSri) && !f.anulada && (
                        <AccionEscritura className="btn-icon ic-reenviar" title="Reenviar al SRI"
                          onClick={() => reenviarSRI(f)}>
                          <IcReenviar/>
                        </AccionEscritura>
                      )}
                      {!f.anulada && (
                        <button
                          className="btn-icon"
                          title="Contabilizar / Regenerar asiento"
                          style={{ fontSize: '0.9rem' }}
                          onClick={() => setModalAsiento(f)}
                        >
                          📒
                        </button>
                      )}
                      {!f.anulada && f.estadoSri !== 'ANULADO' && !(f.tipoIdentificacionComprador === '07' && f.estadoSri === 'AUTORIZADO') && (
                        <AccionEscritura className="btn-icon ic-anular" title="Anular factura"
                          onClick={() => { setModalAnular(f); setCrearNCEleccion(true); }}>
                          <IcAnular/>
                        </AccionEscritura>
                      )}
                      {f.anulada && f.anulacionModo === 'SRI_PENDIENTE' && (
                        <button className="btn-icon" title="Ver cómo completar la anulación en el SRI"
                          style={{ fontSize: '0.9rem' }} onClick={() => navigate(`/facturas/${f.id}`)}>
                          ⚠️
                        </button>
                      )}
                      {!f.anulada && f.estadoSri !== 'ANULADO' && f.tipoIdentificacionComprador === '07' && f.estadoSri === 'AUTORIZADO' && (
                        <span
                          className="btn-icon"
                          style={{ cursor: 'help', opacity: 0.5 }}
                          title="No anulable: factura a Consumidor Final ya autorizada (Res. SRI NAC-DGERCGC25-00000014, Art. 3)"
                        >
                          🔒
                        </span>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {paginas > 1 && paginador(true)}
        </>
      )}

      {/* Modal anular */}
      {modalAnular && (
        <div className="modal-overlay" onClick={() => setModalAnular(null)}>
          <div className="modal-content" onClick={e => e.stopPropagation()}>
            <h3>🚫 Anular Factura {modalAnular.numeroFactura}</h3>

            {modalAnular.estadoSri === 'AUTORIZADO' && enVentanaLibreAnulacion(modalAnular) ? (
              <div className="anular-warning">
                <p>⚠️ <strong>Esta factura ya fue autorizada por el SRI.</strong></p>
                <p style={{ marginTop: 8, marginBottom: 10 }}>
                  Puede anularla en el portal del SRI hasta el{' '}
                  <strong>{formatFechaCorta(fechaLimiteAnulacionSri(modalAnular.fechaEmision))}</strong>{' '}
                  (día 7 del mes siguiente, Res. NAC-DGERCGC25-00000014). Elija cómo proceder:
                </p>

                <label className="anular-opcion">
                  <input type="radio" name="crearNC" checked={crearNCEleccion === true}
                    onChange={() => setCrearNCEleccion(true)} />
                  <span>
                    <strong>Emitir Nota de Crédito</strong> — AELA la genera y la envía al SRI.
                    La factura <u>sigue vigente</u> en el SRI: en el F104 y el ATS se declaran
                    la factura y la nota de crédito, que se compensan.
                  </span>
                </label>
                <label className="anular-opcion">
                  <input type="radio" name="crearNC" checked={crearNCEleccion === false}
                    onChange={() => setCrearNCEleccion(false)} />
                  <span>
                    <strong>Anularla en el portal del SRI</strong> — para facturas emitidas con
                    errores o cuya venta no se realizó. No requiere aceptación del cliente.
                  </span>
                </label>

                {crearNCEleccion === false && (
                  <p className="anular-aviso-sri">
                    ⚠️ IMPORTANTE: AELA no puede anularla en el SRI por usted. Ingrese a
                    <strong> SRI en línea → Facturación electrónica → Anulación de comprobantes</strong>,
                    anúlela hasta la fecha indicada y luego pulse <strong>"Confirmar anulación en el SRI"</strong>{' '}
                    en el detalle de la factura. Hasta confirmarlo se sigue declarando como venta vigente.
                  </p>
                )}
              </div>
            ) : modalAnular.estadoSri === 'AUTORIZADO' ? (
              <div className="anular-warning">
                <p>⚠️ <strong>Esta factura ya fue autorizada por el SRI.</strong></p>
                <p style={{ marginTop: 8 }}>
                  Ya pasó el plazo para anularla en el SRI (día 7 del mes siguiente a la
                  emisión), así que la única vía es una{' '}
                  <strong>Nota de Crédito al 100%</strong>: AELA la emite con el motivo indicado
                  y la envía al SRI. La factura sigue vigente y se declara junto con la nota de
                  crédito en el mes en que esta se emite.
                </p>
              </div>
            ) : (
              <p style={{ color: '#64748b', fontSize: '0.88rem', margin: '8px 0 4px' }}>
                La factura no está autorizada por el SRI, se marcará como
                <strong> ANULADA</strong> internamente y se revertirán los movimientos
                de inventario y caja correspondientes.
              </p>
            )}

            <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, margin: '14px 0 6px' }}>
              Motivo de anulación *
            </label>
            <input
              className="modal-input"
              value={motivoAnul}
              onChange={e => setMotivoAnul(e.target.value)}
              placeholder="Ej: Error en datos del cliente, duplicada, etc."
            />

            <div className="modal-actions">
              <button className="btn-secondary" onClick={() => { setModalAnular(null); setMotivoAnul(''); setCrearNCEleccion(true); }}>
                Cancelar
              </button>
              <AccionEscritura
                className="btn-danger"
                onClick={confirmarAnular}
                disabled={!!anulandoId || !motivoAnul.trim()}
              >
                {anulandoId
                  ? 'Anulando...'
                  : modalAnular.estadoSri !== 'AUTORIZADO'
                    ? '🚫 Anular factura'
                    : (enVentanaLibreAnulacion(modalAnular) && crearNCEleccion === false)
                      ? '🚫 Anular (completar en el SRI)'
                      : '🚫 Anular + emitir NC'}
              </AccionEscritura>
            </div>
          </div>
        </div>
      )}

      {/* Modal resultado NC de anulación */}
      {/* Modal contabilizar / regenerar asiento */}
      {modalAsiento && (
        <div className="modal-overlay" onClick={() => setModalAsiento(null)}>
          <div className="modal-content" onClick={e => e.stopPropagation()}>
            <h3>📒 Contabilizar Factura {modalAsiento.numeroFactura}</h3>
            <p style={{ color: '#64748b', fontSize: '0.88rem', margin: '8px 0 12px' }}>
              Se generará (o regenerará) el asiento contable con las cuentas configuradas en
              <strong> Contabilidad › Configuración › Facturas</strong>.
              Si ya existe un asiento para esta factura y no está cerrado, será reemplazado.
            </p>
            <div className="modal-actions">
              <button className="btn-secondary" onClick={() => setModalAsiento(null)}>
                Cancelar
              </button>
              <button
                className="btn-primary"
                onClick={() => regenerarAsiento(modalAsiento)}
                disabled={regenerandoId === modalAsiento.id}
              >
                {regenerandoId === modalAsiento.id ? 'Generando...' : '📒 Generar asiento'}
              </button>
            </div>
          </div>
        </div>
      )}

      {ncResultado && (
        <div className="modal-overlay" onClick={() => setNcResultado(null)}>
          <div className="modal-content" onClick={e => e.stopPropagation()}>
            <h3>✅ Anulación procesada</h3>
            <p>
              La factura <strong>{ncResultado.factura.numeroFactura}</strong> fue anulada.
            </p>
            <div className="anular-nc-info">
              <p>📄 Nota de Crédito generada: <strong>{ncResultado.nc.numeroNC}</strong></p>
              <p style={{ color: '#64748b', fontSize: '0.85rem', marginTop: 6 }}>
                La NC está pendiente de firma y envío al SRI. Vaya a la pestaña
                <em> Notas de Crédito</em> o al buzón SRI para enviarla.
              </p>
            </div>
            <div className="modal-actions">
              <button className="btn-secondary" onClick={() => setNcResultado(null)}>Cerrar</button>
              <button className="btn-primary" onClick={() => { setNcResultado(null); onIrNC(); }}>
                Ver Notas de Crédito
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

// ─── Tab: Notas de Crédito ────────────────────────────────────────────────────
const TabNotasCredito = ({ navigate }) => {
  const [ncs, setNcs]       = useState([]);
  const [loading, setLoading] = useState(true);
  const [enviando, setEnviando] = useState(null);
  const [exportando, setExportando] = useState(false);
  const [imprimiendoPdf, setImprimiendoPdf] = useState(false);

  const recargar = () => {
    setLoading(true);
    api.get('/facturas/notas-credito/lista')
      .then(r => setNcs(r.data.data || []))
      .catch(() => toast.error('Error al cargar NC'))
      .finally(() => setLoading(false));
  };

  useEffect(() => { recargar(); }, []);

  const descargarPDFnc = async (nc) => {
    try {
      await abrirBlobEnNuevaPestana(api, `/facturas/notas-credito/${nc.id}/pdf`);
    } catch {
      toast.error('Error al generar PDF');
    }
  };

  const enviarSRI = async (nc) => {
    if (!window.confirm(`¿Reenviar la Nota de Crédito ${nc.numeroNC} al SRI para firma y autorización?`)) return;
    setEnviando(nc.id);
    try {
      const res = await api.post(`/facturas/notas-credito/${nc.id}/reenviar`);
      const estado = res.data?.data?.estadoSri || '';
      toast.success(`NC procesada. Estado: ${estado || 'actualizado'}`);
      recargar();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Error al reenviar al SRI');
    } finally {
      setEnviando(null);
    }
  };

  const exportarExcel = async () => {
    setExportando(true);
    try { await descargarExcel(api, '/facturas/notas-credito/exportar/xlsx', {}, `notas-credito-${new Date().toISOString().slice(0, 10)}.xlsx`); }
    catch { toast.error('No se pudo exportar el Excel'); }
    finally { setExportando(false); }
  };

  const exportarPdf = async () => {
    setImprimiendoPdf(true);
    try { await descargarPdf(api, '/facturas/notas-credito/exportar/pdf', {}, `notas-credito-${new Date().toISOString().slice(0, 10)}.pdf`); }
    catch { toast.error('No se pudo generar el PDF'); }
    finally { setImprimiendoPdf(false); }
  };

  if (loading) return <div className="loading">Cargando Notas de Crédito...</div>;

  return (
    <>
      <div className="fact-export-bar">
        <button className="btn-secondary" onClick={exportarExcel} disabled={exportando || ncs.length === 0}>
          {exportando ? 'Exportando…' : '⬇ Excel'}
        </button>
        <button className="btn-secondary" onClick={exportarPdf} disabled={imprimiendoPdf || ncs.length === 0}>
          {imprimiendoPdf ? 'Generando…' : '🖨 PDF'}
        </button>
      </div>
    <div className="fact-table-wrap">
      {ncs.length === 0 ? (
        <div className="fact-vacio"><p>No hay Notas de Crédito emitidas.</p></div>
      ) : (
        <table className="fact-table">
          <thead>
            <tr>
              <th>N° NC</th>
              <th>Fecha</th>
              <th>Factura afectada</th>
              <th>Cliente</th>
              <th className="text-right">Total</th>
              <th>Estado SRI</th>
              <th>Acciones</th>
            </tr>
          </thead>
          <tbody>
            {ncs.map(nc => (
              <tr key={nc.id}>
                <td>{nc.numeroNC}</td>
                <td>{formatFechaCorta(nc.fechaEmision)}</td>
                <td>
                  <button className="fact-link" onClick={() => navigate(`/facturas/${nc.facturaId}`)}>
                    {nc.numeroFacturaAfectada}
                  </button>
                </td>
                <td>{nc.razonSocialComprador}</td>
                <td className="text-right"><strong>${parseFloat(nc.importeTotal).toFixed(2)}</strong></td>
                <td><BadgeEstado estado={nc.estadoSri} /></td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <div className="tbl-acciones">
                    <button className="btn-icon ic-pdf" onClick={() => descargarPDFnc(nc)} title="Descargar RIDE NC">
                      <IcPDF/>
                    </button>
                    {['PENDIENTE_FIRMA', 'RECHAZADO', 'FIRMADO_PENDIENTE_ENVIO'].includes(nc.estadoSri) && (
                      <AccionEscritura
                        className="btn-icon ic-reenviar"
                        onClick={() => enviarSRI(nc)}
                        disabled={enviando === nc.id}
                        title="Enviar al SRI"
                      >
                        <IcReenviar/>
                      </AccionEscritura>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
    </>
  );
};

// ─── Componente principal ─────────────────────────────────────────────────────
const ListaFacturas = () => {
  const navigate = useNavigate();
  const { sistema } = useAuth();
  const [tab, setTab] = useState('facturas');

  return (
    <div className="lista-facturas-container">
      <div className="fact-header">
        <div>
          <h1>🧾 Facturación</h1>
          <p className="fact-subtitle">Comprobantes electrónicos autorizados por el SRI Ecuador</p>
        </div>
        <div className="fact-header-actions">
          {sistema?.planBasico === false && <AccesoSinCorreo />}
          <button className="btn-secondary" onClick={() => navigate('/productos')}>
            📦 Productos
          </button>
          <button className="btn-secondary" onClick={() => navigate('/configuracion-sri')}>
            ⚙️ Configuración SRI
          </button>
          {!sistema?.negocioPopular && (
            <AccionEscritura className="btn-primary" onClick={() => navigate('/facturas/nueva')}>
              + Nueva Factura
            </AccionEscritura>
          )}
        </div>
      </div>

      {sistema?.negocioPopular && (
        <p className="fact-aviso-popular" role="status">
          <strong>RIMPE Negocio Popular:</strong> ya no se emiten facturas; registre sus ventas con Nota de venta.
          Las facturas emitidas antes siguen aquí para consultarlas.
        </p>
      )}

      {/* Tabs */}
      <MenuSecciones>
        <div className="fact-tabs">
          <button
            className={`fact-tab ${tab === 'facturas' ? 'active' : ''}`}
            onClick={() => setTab('facturas')}
          >
            Facturas
          </button>
          <button
            className={`fact-tab ${tab === 'nc' ? 'active' : ''}`}
            onClick={() => setTab('nc')}
          >
            Notas de Crédito
          </button>
        </div>
      </MenuSecciones>

      {tab === 'facturas'
        ? <TabFacturas navigate={navigate} onIrNC={() => setTab('nc')} />
        : <TabNotasCredito navigate={navigate} />
      }
    </div>
  );
};

export default ListaFacturas;
