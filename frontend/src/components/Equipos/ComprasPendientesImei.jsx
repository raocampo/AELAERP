import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
// Compras con equipos a los que les falta el IMEI / serie (sobre todo las que
// llegan del buzón del SRI). Desde aquí se registran sin abrir cada compra.
import { useCallback, useEffect, useState } from 'react';
import api from '../../services/api';
import { RegistrarSeriesCompraLinea } from './RegistrarSeriesCompra';
import { fecha } from './equiposUtils';
import './Equipos.css';

const ORIGENES = { BUZON_SRI: 'Buzón SRI', MANUAL: 'Manual' };

export default function ComprasPendientesImei({ onCerrar, onCambio }) {
  const [datos, setDatos] = useState(null);
  const [soloBuzon, setSoloBuzon] = useState(false);
  const [linea, setLinea] = useState(null); // { compraId, lineaIndex }

  const cargar = useCallback(() => {
    setDatos(null);
    api.get('/equipos/compras-pendientes', { params: { origen: soloBuzon ? 'BUZON_SRI' : undefined } })
      .then((r) => setDatos(r.data?.data || { compras: [] }))
      .catch(() => setDatos({ compras: [], error: true }));
  }, [soloBuzon]);
  useEffect(() => { cargar(); }, [cargar]);

  return (
    <>
    <div className="eqp-modal-fondo" onClick={onCerrar}>
      <div className="eqp-modal" style={{ maxWidth: 860 }} onClick={(e) => e.stopPropagation()}>
        <h2 style={{ marginTop: 0 }}>Equipos de compras sin IMEI / serie</h2>
        <p className="eqp-muted" style={{ marginTop: 0 }}>
          Compras del último año (también las importadas del buzón del SRI) con productos que se venden con IMEI y que aún no tienen
          registradas todas sus unidades. Sin el IMEI no se pueden vender por el POS ni la factura.
        </p>
        <label className="eqp-fila" style={{ gap: 6, marginBottom: 10 }}>
          <input type="checkbox" checked={soloBuzon} onChange={(e) => setSoloBuzon(e.target.checked)} />
          <span>Solo compras del buzón del SRI</span>
        </label>

        {!datos ? <div className="eqp-vacio">Cargando…</div>
          : datos.error ? <div className="eqp-aviso">No se pudo cargar la lista.</div>
            : datos.sinProductosSerie ? (
              <div className="eqp-aviso info">Ningún producto está marcado como «Se vende con IMEI / número de serie» en Gestión de Productos.</div>
            ) : datos.compras.length === 0 ? (
              <div className="eqp-aviso ok">Todas las compras tienen registrados los IMEI / series de sus equipos.</div>
            ) : (
              <div style={{ maxHeight: '60vh', overflowY: 'auto' }}>
                <table className="eqp-tabla">
                  <thead><tr><th>Compra</th><th>Producto</th><th>Faltan</th><th /></tr></thead>
                  <tbody>
                    {datos.compras.flatMap((c) => c.lineas.map((l, i) => (
                      <tr key={`${c.compraId}-${l.index}`}>
                        <td>
                          {i === 0 && (
                            <>
                              <div><b>{c.numeroFactura}</b> · {fecha(c.fechaEmision)}</div>
                              <div className="eqp-muted">{c.proveedor} · {ORIGENES[c.origen] || c.origen}</div>
                            </>
                          )}
                        </td>
                        <td>
                          {l.descripcion}
                          {!l.enlazado && <div className="eqp-muted">Reconocido como {l.productoNombre} (por código del proveedor)</div>}
                        </td>
                        <td>{l.faltan} de {l.total}</td>
                        <td>
                          <AccionEscritura type="button" className="btn-primary" style={{ padding: '3px 10px' }}
                            onClick={() => setLinea({ compraId: c.compraId, lineaIndex: l.index })}>
                            Registrar IMEI
                          </AccionEscritura>
                        </td>
                      </tr>
                    )))}
                  </tbody>
                </table>
                {datos.tope && <p className="eqp-muted">Se revisaron las {datos.revisadas} compras más recientes.</p>}
              </div>
            )}

        <div className="eqp-modal-pie">
          <button type="button" className="btn-secondary" onClick={onCerrar}>Cerrar</button>
        </div>
      </div>
    </div>

      {linea && (
        <RegistrarSeriesCompraLinea
          compraId={linea.compraId}
          lineaIndex={linea.lineaIndex}
          onCerrar={() => setLinea(null)}
          onListo={() => { setLinea(null); cargar(); onCambio?.(); }}
        />
      )}
    </>
  );
}
