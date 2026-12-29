import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
// ====================================
// IMPORTAR FACTURAS HISTÓRICAS
// frontend/src/components/Facturacion/ImportarFacturasHistoricas.jsx
// ====================================

import { useRef, useState } from 'react';
import api from '../../services/api';
import './ImportarFacturasHistoricas.css';

const PASOS = ['Instrucciones', 'Cargar archivo', 'Vista previa', 'Resultado'];

function PasoIndicador({ paso }) {
  return (
    <div className="ifh-pasos">
      {PASOS.map((label, i) => (
        <div key={i} className={`ifh-paso ${i === paso ? 'activo' : i < paso ? 'completado' : ''}`}>
          <div className="ifh-paso-circulo">{i < paso ? '✓' : i + 1}</div>
          <span className="ifh-paso-label">{label}</span>
          {i < PASOS.length - 1 && <div className="ifh-paso-linea" />}
        </div>
      ))}
    </div>
  );
}

export default function ImportarFacturasHistoricas() {
  const [modo, setModo]         = useState('excel'); // 'excel' | 'xml' | 'claves'
  const [paso, setPaso]         = useState(0);
  const [archivo, setArchivo]   = useState(null);
  // Modo XML (2026-12-19): varios .xml sueltos y/o .zip a la vez.
  const [archivosXml, setArchivosXml] = useState([]);
  // Modo claves: texto con las claves de acceso (pegado o del .txt del SRI).
  const [textoClaves, setTextoClaves] = useState('');
  const txtRef = useRef();
  const [preview, setPreview]   = useState(null);
  const [resultado, setResultado] = useState(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError]       = useState('');
  const [reparando, setReparando]           = useState(false);
  const [resultadoReparacion, setResultadoReparacion] = useState(null);
  const inputRef = useRef();

  // Facturas históricas importadas ANTES del 2026-07-04 quedaron sin asiento
  // contable (bug ya corregido para importaciones nuevas). Esto genera los
  // asientos faltantes sobre las que YA existen, sin reimportar el Excel.
  const generarAsientosFaltantes = async () => {
    setReparando(true);
    setResultadoReparacion(null);
    try {
      const { data } = await api.post('/facturas/importar/generar-asientos-faltantes');
      setResultadoReparacion(data);
    } catch (err) {
      setResultadoReparacion({ ok: false, error: err.response?.data?.error || 'No se pudo completar la reparación' });
    } finally {
      setReparando(false);
    }
  };

  const descargarPlantilla = async () => {
    try {
      const resp = await api.get('/facturas/importar/plantilla', { responseType: 'blob' });
      const url  = window.URL.createObjectURL(new Blob([resp.data]));
      const a    = document.createElement('a');
      a.href     = url;
      a.setAttribute('download', 'plantilla-facturas-historicas.xlsx');
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch {
      setError('No se pudo descargar la plantilla');
    }
  };

  const agregarXml = (lista) => {
    const nuevos = Array.from(lista || []).filter((f) => /\.(xml|zip)$/i.test(f.name));
    if (!nuevos.length) { setError('Solo se aceptan archivos .xml o .zip'); return; }
    setArchivosXml((prev) => {
      const ya = new Set(prev.map((f) => `${f.name}|${f.size}`));
      return [...prev, ...nuevos.filter((f) => !ya.has(`${f.name}|${f.size}`))];
    });
    setError('');
  };

  const seleccionarArchivo = (e) => {
    if (modo === 'xml') { agregarXml(e.target.files); e.target.value = ''; return; }
    const f = e.target.files?.[0];
    if (f) { setArchivo(f); setError(''); }
  };

  const leerTxtClaves = async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const texto = await f.text();
    setTextoClaves((prev) => (prev ? `${prev}\n${texto}` : texto));
    e.target.value = '';
  };

  const hayEntrada = modo === 'xml' ? archivosXml.length > 0 : modo === 'claves' ? /\d{49}/.test(textoClaves) : Boolean(archivo);

  const formDatos = () => {
    const fd = new FormData();
    if (modo === 'xml') archivosXml.forEach((f) => fd.append('archivos', f));
    else fd.append('archivo', archivo);
    return fd;
  };

  const cargarPreview = async () => {
    if (!hayEntrada) { setError(modo === 'claves' ? 'Pegue al menos una clave de acceso (49 dígitos)' : 'Seleccione un archivo primero'); return; }
    setCargando(true);
    setError('');
    try {
      const { data } = modo === 'claves'
        ? await api.post('/facturas/importar/claves-preview', { texto: textoClaves })
        : await api.post(modo === 'xml' ? '/facturas/importar/xml-preview' : '/facturas/importar/preview', formDatos());
      setPreview(data);
      setPaso(2);
    } catch (err) {
      setError(err.response?.data?.error || 'Error al procesar el archivo');
    } finally {
      setCargando(false);
    }
  };

  const ejecutarImportacion = async () => {
    if (!hayEntrada) return;
    const aviso = modo === 'claves'
      ? `AELA descargará del SRI los XML de ${preview?.validas || 0} facturas y las importará. Puede tardar unos minutos. ¿Continuar?`
      : `¿Confirmar la importación de ${preview?.validas || 0} facturas válidas? Esta acción no se puede deshacer.`;
    if (!window.confirm(aviso)) return;

    setCargando(true);
    setError('');
    try {
      const { data } = modo === 'claves'
        ? await api.post('/facturas/importar/claves-ejecutar', { texto: textoClaves }, { timeout: 10 * 60 * 1000 })
        : await api.post(modo === 'xml' ? '/facturas/importar/xml-ejecutar' : '/facturas/importar/ejecutar', formDatos());
      setResultado(data);
      setPaso(3);
    } catch (err) {
      setError(err.response?.data?.error || 'Error durante la importación');
    } finally {
      setCargando(false);
    }
  };

  const reiniciar = () => {
    setPaso(modo === 'claves' ? 1 : 0);
    setArchivo(null);
    setArchivosXml([]);
    setTextoClaves('');
    setPreview(null);
    setResultado(null);
    setError('');
    if (inputRef.current) inputRef.current.value = '';
  };

  return (
    <div className="ifh-container">
      <div className="ifh-header">
        <h1 className="ifh-titulo">Importar Facturas Históricas</h1>
        <p className="ifh-subtitulo">
          Cargue facturas de venta emitidas fuera de AELA (años anteriores o el facturador del SRI, incluso las de hoy) desde Excel,
          desde sus XML o con sus claves de acceso, para llevar la contabilidad completa en AELA.
        </p>
      </div>

      <PasoIndicador paso={paso} />

      {(paso === 0 || paso === 1) && (
        <div className="ifh-modo-toggle" style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
          <button
            className={modo === 'excel' ? 'btn-primary' : 'btn-secondary'}
            onClick={() => { setModo('excel'); setPaso(0); }}
          >
            📊 Desde Excel (plantilla)
          </button>
          <button
            className={modo === 'xml' ? 'btn-primary' : 'btn-secondary'}
            onClick={() => { setModo('xml'); setPaso(0); }}
          >
            🗂 Desde XML autorizados (.xml o .zip)
          </button>
          <button
            className={modo === 'claves' ? 'btn-primary' : 'btn-secondary'}
            onClick={() => { setModo('claves'); setPaso(1); }}
          >
            🔑 Con claves de acceso (descarga del SRI)
          </button>
        </div>
      )}

      {error && <div className="ifh-alerta-error">{error}</div>}

      {/* ── PASO 0: Instrucciones ── */}
      {paso === 0 && modo === 'excel' && (
        <div className="ifh-card">
          <h2 className="ifh-card-titulo">¿Cómo funciona?</h2>

          <div className="ifh-info-grid">
            <div className="ifh-info-item">
              <span className="ifh-info-num">1</span>
              <div>
                <strong>Descargue la plantilla Excel</strong>
                <p>Contiene columnas predefinidas con ejemplos y una hoja de instrucciones detallada.</p>
              </div>
            </div>
            <div className="ifh-info-item">
              <span className="ifh-info-num">2</span>
              <div>
                <strong>Llene sus datos históricos</strong>
                <p>Una fila por factura. Solo necesita fecha, cliente, montos y forma de pago.</p>
              </div>
            </div>
            <div className="ifh-info-item">
              <span className="ifh-info-num">3</span>
              <div>
                <strong>Cargue y revise la vista previa</strong>
                <p>AELA valida cada fila y le muestra los errores antes de importar nada.</p>
              </div>
            </div>
            <div className="ifh-info-item">
              <span className="ifh-info-num">4</span>
              <div>
                <strong>Confirme la importación</strong>
                <p>Solo se importan las filas válidas. Las históricas aparecen en reportes y declaraciones.</p>
              </div>
            </div>
          </div>

          <div className="ifh-estados-info">
            <h3>Estados que se asignan automáticamente</h3>
            <div className="ifh-estado-row">
              <span className="ifh-badge ifh-badge-autorizado">Autorizado</span>
              <span>Si proporcionas el <strong>número de autorización SRI</strong> (49 dígitos) — la factura ya fue autorizada en su momento.</span>
            </div>
            <div className="ifh-estado-row">
              <span className="ifh-badge ifh-badge-historico">Histórica</span>
              <span>Sin número de autorización — solo para registros contables internos. <strong>No se envía al SRI.</strong></span>
            </div>
          </div>

          <div className="ifh-nota">
            <strong>Tasas de IVA históricas soportadas:</strong> 0% · 5% · 12% (2002–2021) · 14% (2016) · 15% (2016, 2022–presente)
          </div>

          <div className="ifh-acciones">
            <button className="btn-secondary" onClick={descargarPlantilla}>
              Descargar plantilla Excel
            </button>
            <button className="btn-primary" onClick={() => setPaso(1)}>
              Continuar → Cargar archivo
            </button>
          </div>
        </div>
      )}

      {/* ── PASO 0 (modo XML): Instrucciones ── */}
      {paso === 0 && modo === 'xml' && (
        <div className="ifh-card">
          <h2 className="ifh-card-titulo">¿Cómo funciona?</h2>

          <div className="ifh-info-grid">
            <div className="ifh-info-item">
              <span className="ifh-info-num">1</span>
              <div>
                <strong>Descargue los XML del SRI</strong>
                <p>En srienlinea.sri.gob.ec → Facturación electrónica → Comprobantes emitidos. Súbalos tal cual (sueltos o en un .zip): no hace falta editarlos ni llenar ninguna plantilla. Sirven también las facturas de hoy.</p>
              </div>
            </div>
            <div className="ifh-info-item">
              <span className="ifh-info-num">2</span>
              <div>
                <strong>Suba los archivos</strong>
                <p>AELA lee cada XML: clave de acceso, cliente, ítems y totales — todo viene del comprobante autorizado.</p>
              </div>
            </div>
            <div className="ifh-info-item">
              <span className="ifh-info-num">3</span>
              <div>
                <strong>Revise la vista previa</strong>
                <p>Si un XML no se puede leer (formato distinto, dañado) se marca con el error específico y no bloquea al resto.</p>
              </div>
            </div>
            <div className="ifh-info-item">
              <span className="ifh-info-num">4</span>
              <div>
                <strong>Confirme la importación</strong>
                <p>Cada factura queda como "Autorizado" (ya lo estaba en el SRI) y genera su asiento contable con la fecha real.</p>
              </div>
            </div>
          </div>

          <div className="ifh-nota">
            <strong>Importante:</strong> estas facturas ya fueron autorizadas por el SRI en su
            momento — AELA no las vuelve a firmar ni enviar, solo las registra para su contabilidad.
            Si la clave de acceso de un XML ya existe en el sistema, esa factura se omite (no se duplica).
          </div>

          <div className="ifh-acciones">
            <button className="btn-primary" onClick={() => setPaso(1)}>
              Continuar → Cargar archivo
            </button>
          </div>
        </div>
      )}

      {/* ── ¿Ya importaste facturas antes de esta corrección? Repara sin reimportar ── */}
      {paso === 0 && (
        <div className="ifh-card">
          <h2 className="ifh-card-titulo">¿Ya importó facturas históricas antes?</h2>
          <p className="ifh-card-desc">
            Las facturas históricas importadas antes del <strong>4 de julio de 2026</strong> no
            generaron su asiento contable (era un bug — ya corregido para nuevas importaciones).
            No necesita volver a subir el Excel: este botón genera el asiento faltante
            directamente sobre las facturas que ya tiene registradas, usando la fecha
            histórica original de cada una.
          </p>
          <div className="ifh-acciones">
            <button className="btn-secondary" onClick={generarAsientosFaltantes} disabled={reparando}>
              {reparando ? 'Generando asientos...' : 'Generar asientos faltantes'}
            </button>
          </div>
          {resultadoReparacion && (
            resultadoReparacion.ok ? (
              <div className="ifh-nota" style={{ marginTop: 12 }}>
                Revisadas <strong>{resultadoReparacion.totalFacturasHistoricas}</strong> facturas
                históricas — <strong>{resultadoReparacion.asientosCreados}</strong> asientos nuevos
                generados, <strong>{resultadoReparacion.yaTeniaAsiento}</strong> ya los tenían.
                {resultadoReparacion.errores?.length > 0 && (
                  <> {resultadoReparacion.errores.length} con error (revise el Plan de Cuentas):{' '}
                    {resultadoReparacion.errores.map(e => e.numeroFactura).join(', ')}</>
                )}
              </div>
            ) : (
              <div className="ifh-alerta-error" style={{ marginTop: 12 }}>{resultadoReparacion.error}</div>
            )
          )}
        </div>
      )}

      {/* ── PASO 1 (modo claves): pegar las claves de acceso ── */}
      {paso === 1 && modo === 'claves' && (
        <div className="ifh-card">
          <h2 className="ifh-card-titulo">Claves de acceso</h2>
          <p className="ifh-card-desc">
            Pegue las claves de acceso (49 dígitos) de las facturas emitidas, una por línea o como vengan, o cargue el
            archivo <strong>.txt</strong> del reporte de comprobantes del SRI. AELA descarga cada XML autorizado del servicio
            del SRI y la registra. Solo se importan facturas emitidas con el RUC de esta empresa. Máximo 200 por vez.
          </p>
          <textarea
            className="ifh-claves"
            rows={8}
            value={textoClaves}
            onChange={(e) => setTextoClaves(e.target.value)}
            placeholder="1912202601110381708400110010010000001231234567811"
          />
          <div className="ifh-acciones" style={{ justifyContent: 'space-between' }}>
            <span className="ifh-card-desc" style={{ margin: 0 }}>{(textoClaves.match(/(?<!\d)\d{49}(?!\d)/g) || []).length} clave(s) encontradas</span>
            <span>
              <button className="btn-secondary" onClick={() => txtRef.current?.click()}>Cargar .txt del SRI</button>
              <input ref={txtRef} type="file" accept=".txt,.csv" style={{ display: 'none' }} onChange={leerTxtClaves} />
            </span>
          </div>
          <div className="ifh-acciones">
            <button className="btn-secondary" onClick={() => setModo('xml')}>← Usar archivos XML</button>
            <button className="btn-primary" onClick={cargarPreview} disabled={!hayEntrada || cargando}>
              {cargando ? 'Revisando...' : 'Revisar claves →'}
            </button>
          </div>
        </div>
      )}

      {/* ── PASO 1: Cargar archivo ── */}
      {paso === 1 && modo !== 'claves' && (
        <div className="ifh-card">
          <h2 className="ifh-card-titulo">Seleccionar archivo</h2>
          <p className="ifh-card-desc">
            {modo === 'xml'
              ? <>Formatos aceptados: <strong>.xml</strong> (puede elegir varios a la vez) y <strong>.zip</strong> con los XML adentro, con o sin el sobre de autorización del SRI — máximo 1000 facturas por importación.</>
              : <>Formatos aceptados: <strong>.xlsx, .xls</strong> — Máximo 1000 filas por importación.</>
            }
          </p>

          <div
            className={`ifh-dropzone ${archivo ? 'ifh-dropzone-ok' : ''}`}
            onClick={() => inputRef.current?.click()}
            onDragOver={e => e.preventDefault()}
            onDrop={e => {
              e.preventDefault();
              if (modo === 'xml') { agregarXml(e.dataTransfer.files); return; }
              const f = e.dataTransfer.files?.[0];
              if (f) { setArchivo(f); setError(''); }
            }}
          >
            {modo === 'xml' && archivosXml.length > 0 ? (
              <>
                <span className="ifh-dropzone-icon">✓</span>
                <span className="ifh-dropzone-nombre">{archivosXml.length} archivo(s): {archivosXml.slice(0, 3).map((f) => f.name).join(', ')}{archivosXml.length > 3 ? '…' : ''}</span>
                <span className="ifh-dropzone-size">Haga clic para agregar más</span>
              </>
            ) : archivo && modo !== 'xml' ? (
              <>
                <span className="ifh-dropzone-icon">✓</span>
                <span className="ifh-dropzone-nombre">{archivo.name}</span>
                <span className="ifh-dropzone-size">({(archivo.size / 1024).toFixed(1)} KB)</span>
              </>
            ) : (
              <>
                <span className="ifh-dropzone-icon">{modo === 'xml' ? '🗂' : '📂'}</span>
                <span>Haga clic o arrastre su archivo aquí</span>
              </>
            )}
          </div>
          <input
            ref={inputRef}
            type="file"
            accept={modo === 'xml' ? '.xml,.zip' : '.xlsx,.xls'}
            multiple={modo === 'xml'}
            style={{ display: 'none' }}
            onChange={seleccionarArchivo}
          />

          <div className="ifh-acciones">
            <button className="btn-secondary" onClick={() => setPaso(0)}>← Volver</button>
            {modo === 'excel' && <button className="btn-secondary" onClick={descargarPlantilla}>Descargar plantilla</button>}
            {modo === 'xml' && archivosXml.length > 0 && <button className="btn-secondary" onClick={() => setArchivosXml([])}>Quitar archivos</button>}
            <button className="btn-primary" onClick={cargarPreview} disabled={!hayEntrada || cargando}>
              {cargando ? 'Procesando...' : 'Validar archivo →'}
            </button>
          </div>
        </div>
      )}

      {/* ── PASO 2 (modo claves): claves revisadas ── */}
      {paso === 2 && preview && modo === 'claves' && (
        <div className="ifh-card">
          <div className="ifh-preview-header">
            <h2 className="ifh-card-titulo">Claves revisadas</h2>
            <div className="ifh-preview-stats">
              <span className="ifh-stat ifh-stat-ok">{preview.validas} por descargar</span>
              {preview.invalidas > 0 && <span className="ifh-stat ifh-stat-err">{preview.invalidas} se omiten</span>}
              <span className="ifh-stat">{preview.total} total</span>
            </div>
          </div>
          <div className="ifh-tabla-wrap">
            <table className="ifh-tabla">
              <thead><tr><th>#</th><th>Fecha</th><th>N° Factura</th><th>Clave de acceso</th><th>Estado</th></tr></thead>
              <tbody>
                {preview.claves.map((c) => (
                  <tr key={c.clave} className={c.error ? 'ifh-fila-error' : ''}>
                    <td>{c.fila}</td>
                    <td>{c.fecha.split('-').reverse().join('/')}</td>
                    <td>{c.numero}</td>
                    <td style={{ fontFamily: 'monospace', fontSize: 11 }}>{c.clave}</td>
                    <td>{c.error ? <span className="ifh-errores-celda">{c.error}</span> : <span className="ifh-badge ifh-badge-ok">OK</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="ifh-nota">Los montos, el cliente y los ítems se toman del XML autorizado que entrega el SRI al importar.</div>
          <div className="ifh-acciones">
            <button className="btn-secondary" onClick={() => setPaso(1)}>← Cambiar claves</button>
            {preview.validas > 0 && (
              <button className="btn-primary" onClick={ejecutarImportacion} disabled={cargando}>
                {cargando ? 'Descargando del SRI e importando…' : `Descargar e importar ${preview.validas} facturas →`}
              </button>
            )}
          </div>
        </div>
      )}

      {/* ── PASO 2: Vista previa ── */}
      {paso === 2 && preview && modo !== 'claves' && (
        <div className="ifh-card">
          <div className="ifh-preview-header">
            <h2 className="ifh-card-titulo">Vista previa</h2>
            <div className="ifh-preview-stats">
              <span className="ifh-stat ifh-stat-ok">{preview.validas} válidas</span>
              {preview.invalidas > 0 && (
                <span className="ifh-stat ifh-stat-err">{preview.invalidas} con errores</span>
              )}
              <span className="ifh-stat">{preview.total} total</span>
            </div>
          </div>

          {preview.invalidas > 0 && (
            <div className="ifh-alerta-warning">
              Se encontraron {preview.invalidas} filas con errores. Solo se importarán las filas válidas.
              Puede corregir el archivo y volver a cargarlo.
            </div>
          )}

          <div className="ifh-tabla-wrap">
            <table className="ifh-tabla">
              <thead>
                <tr>
                  <th>Fila</th>
                  <th>Estado</th>
                  <th>Fecha</th>
                  <th>Cliente</th>
                  <th>Descripción</th>
                  <th>Exento</th>
                  <th>Gravado</th>
                  <th>IVA</th>
                  <th>Total</th>
                  <th>N° Factura</th>
                  <th>SRI</th>
                </tr>
              </thead>
              <tbody>
                {preview.filas.map((f) => (
                  <tr key={f.fila} className={f.valida ? '' : 'ifh-fila-error'}>
                    <td>{f.fila}</td>
                    <td>
                      {f.valida
                        ? <span className="ifh-badge ifh-badge-ok">OK</span>
                        : <span className="ifh-badge ifh-badge-err">Error</span>
                      }
                    </td>
                    {f.valida ? (
                      <>
                        <td>{f.datos.fecha ? new Date(f.datos.fecha).toLocaleDateString('es-EC') : '-'}</td>
                        <td className="ifh-td-cliente" title={f.datos.razonSocial}>{f.datos.razonSocial}</td>
                        <td className="ifh-td-desc" title={f.datos.descripcion}>{f.datos.descripcion}</td>
                        <td>{f.datos.subtotalExento > 0 ? `$${f.datos.subtotalExento.toFixed(2)}` : '-'}</td>
                        <td>{f.datos.subtotalGravado > 0 ? `$${f.datos.subtotalGravado.toFixed(2)}` : '-'}</td>
                        <td>{f.datos.ivaTotal > 0 ? `$${f.datos.ivaTotal.toFixed(2)}` : '-'}</td>
                        <td className="ifh-td-total">${f.datos.importeTotal.toFixed(2)}</td>
                        <td>{f.datos.parsedNum ? `${f.datos.parsedNum.estab}-${f.datos.parsedNum.ptoEmi}-${f.datos.parsedNum.secuencial}` : '(auto)'}</td>
                        <td>
                          {f.datos.numeroAutorizacion
                            ? <span className="ifh-badge ifh-badge-autorizado" title={f.datos.numeroAutorizacion}>Autorizado</span>
                            : <span className="ifh-badge ifh-badge-historico">Histórica</span>
                          }
                        </td>
                      </>
                    ) : (
                      <td colSpan={9} className="ifh-errores-celda">
                        {f.errores.join(' · ')}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {preview.validas > 0 && (
            <div className="ifh-resumen-totales">
              <strong>Total a importar:</strong>{' '}
              ${preview.filas.filter(f => f.valida).reduce((s, f) => s + (f.datos.importeTotal || 0), 0).toFixed(2)}{' '}
              en {preview.validas} facturas
            </div>
          )}

          <div className="ifh-acciones">
            <button className="btn-secondary" onClick={() => setPaso(1)}>← Cambiar archivo</button>
            {preview.validas > 0 && (
              <button className="btn-primary" onClick={ejecutarImportacion} disabled={cargando}>
                {cargando ? 'Importando...' : `Importar ${preview.validas} facturas →`}
              </button>
            )}
          </div>
        </div>
      )}

      {/* ── PASO 3: Resultado ── */}
      {paso === 3 && resultado && (
        <div className="ifh-card">
          <div className={`ifh-resultado-header ${resultado.importadas > 0 ? 'ifh-resultado-ok' : 'ifh-resultado-err'}`}>
            <span className="ifh-resultado-icon">{resultado.importadas > 0 ? '✓' : '⚠'}</span>
            <div>
              <h2>{resultado.importadas > 0 ? 'Importación completada' : 'Sin facturas importadas'}</h2>
              <p>
                {resultado.importadas > 0 && <><strong>{resultado.importadas}</strong> facturas importadas exitosamente. </>}
                {resultado.errores > 0 && <><strong>{resultado.errores}</strong> filas con errores no importadas.</>}
              </p>
            </div>
          </div>

          {resultado.detalle?.importadas?.length > 0 && (
            <div className="ifh-resultado-seccion">
              <h3>Facturas importadas</h3>
              <table className="ifh-tabla ifh-tabla-compact">
                <thead>
                  <tr><th>Fila</th><th>N° Factura</th><th>Total</th><th>Estado</th><th>Libro Diario</th></tr>
                </thead>
                <tbody>
                  {resultado.detalle.importadas.map(r => (
                    <tr key={r.id}>
                      <td>{r.fila}</td>
                      <td>{r.numeroFactura}</td>
                      <td>${parseFloat(r.total).toFixed(2)}</td>
                      <td>
                        {r.estadoSri === 'AUTORIZADO'
                          ? <span className="ifh-badge ifh-badge-autorizado">Autorizado</span>
                          : <span className="ifh-badge ifh-badge-historico">Histórica</span>
                        }
                      </td>
                      <td>
                        {r.asientoOk
                          ? <span className="ifh-badge ifh-badge-autorizado" title="Se generó el asiento de venta en el Libro Diario">✓ Enlazada</span>
                          : <span className="ifh-badge ifh-badge-historico" title="No se pudo generar el asiento contable — revise el Plan de Cuentas o cree el asiento manualmente en Contabilidad">⚠ Sin asiento</span>
                        }
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="ifh-nota-diario">
                💡 Cada factura importada genera automáticamente su asiento de venta en el
                <strong> Libro Diario</strong> (Contabilidad → Libro Diario). Si un producto es
                inventariable, el costo de venta y el stock <strong>no</strong> se ajustan
                automáticamente para facturas históricas (para no alterar su inventario actual) —
                regístrelos manualmente si corresponde.
              </p>
            </div>
          )}

          {resultado.detalle?.errores?.length > 0 && (
            <div className="ifh-resultado-seccion">
              <h3>Filas con errores (no importadas)</h3>
              <table className="ifh-tabla ifh-tabla-compact">
                <thead>
                  <tr><th>Fila</th><th>Errores</th></tr>
                </thead>
                <tbody>
                  {resultado.detalle.errores.map((e, i) => (
                    <tr key={i} className="ifh-fila-error">
                      <td>{e.fila}</td>
                      <td>{Array.isArray(e.errores) ? e.errores.join(' · ') : e.errores}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="ifh-acciones">
            <AccionEscritura className="btn-secondary" onClick={reiniciar}>Nueva importación</AccionEscritura>
            <a href={modo === 'excel' ? '/facturas?estado=HISTORICO' : '/facturas'} className="btn-primary">{modo === 'excel' ? 'Ver facturas históricas →' : 'Ver facturas →'}</a>
          </div>
        </div>
      )}
    </div>
  );
}
