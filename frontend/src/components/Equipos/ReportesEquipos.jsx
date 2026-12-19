// Reportes del módulo Equipos y Servicio Técnico (fase 5): stock por
// producto/condición/grado, antigüedad, cuadre, margen por unidad, garantías,
// órdenes por estado y técnico, y trade-ins. Se exportan a Excel y PDF.
import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { descargarExcel, abrirBlobEnNuevaPestana } from '../../utils/exportCsv';
import { fechaLocalISO } from './equiposUtils';
import './Equipos.css';

const NUMERICOS = new Set(['dinero', 'entero', 'porcentaje']);

function celda(valor, tipo) {
  if (valor === null || valor === undefined || valor === '') return '';
  if (tipo === 'dinero') return `$${(Number(valor) || 0).toFixed(2)}`;
  if (tipo === 'porcentaje') return `${(Number(valor) || 0).toFixed(2)} %`;
  if (tipo === 'fecha') {
    const d = new Date(valor);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('es-EC', { day: '2-digit', month: '2-digit', year: 'numeric' });
  }
  return String(valor);
}

function inicioMes() {
  const d = new Date();
  return fechaLocalISO(new Date(d.getFullYear(), d.getMonth(), 1));
}

export default function ReportesEquipos() {
  const [lista, setLista] = useState([]);
  const [clave, setClave] = useState('stock');
  const [desde, setDesde] = useState(inicioMes);
  const [hasta, setHasta] = useState(() => fechaLocalISO(new Date()));
  const [datos, setDatos] = useState(null);
  const [cargando, setCargando] = useState(false);

  useEffect(() => {
    api.get('/equipos-reportes').then((r) => setLista(r.data.data || [])).catch(() => {});
  }, []);

  const actual = lista.find((r) => r.clave === clave);
  const conPeriodo = Boolean(actual?.conPeriodo);
  const params = conPeriodo ? { desde, hasta } : {};

  const cargar = useCallback(() => {
    setCargando(true);
    api.get(`/equipos-reportes/${clave}`, { params: conPeriodo ? { desde, hasta } : {} })
      .then((r) => setDatos(r.data.data))
      .catch((e) => { toast.error(e.response?.data?.mensaje || 'No se pudo generar el reporte'); setDatos(null); })
      .finally(() => setCargando(false));
  }, [clave, conPeriodo, desde, hasta]);

  useEffect(() => { cargar(); }, [cargar]);

  const excel = async () => {
    try {
      await descargarExcel(api, `/equipos-reportes/${clave}/xlsx`, params, `equipos-${clave}-${fechaLocalISO(new Date())}.xlsx`);
    } catch {
      toast.error('No se pudo exportar el Excel');
    }
  };
  const pdf = async () => {
    try {
      await abrirBlobEnNuevaPestana(api, `/equipos-reportes/${clave}/pdf`, params);
    } catch {
      toast.error('No se pudo generar el PDF');
    }
  };

  return (
    <div className="eqp-page">
      <div className="eqp-header">
        <div>
          <h1>Reportes de equipos</h1>
          <p>Stock por unidad, garantías, taller y trade-in. Exporte a Excel o PDF.</p>
        </div>
        <div className="eqp-acciones">
          <button type="button" className="btn-secondary" onClick={excel} disabled={!datos?.filas?.length}>📊 Excel</button>
          <button type="button" className="btn-secondary" onClick={pdf} disabled={!datos}>📄 PDF</button>
        </div>
      </div>

      <div className="eqp-filtros">
        <select value={clave} onChange={(e) => setClave(e.target.value)}>
          {lista.map((r) => <option key={r.clave} value={r.clave}>{r.titulo}</option>)}
        </select>
        {conPeriodo && (
          <>
            <label>Desde <input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} /></label>
            <label>Hasta <input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} /></label>
          </>
        )}
        <button type="button" className="btn-secondary" onClick={cargar} disabled={cargando}>{cargando ? 'Generando…' : 'Actualizar'}</button>
      </div>

      {!datos ? <div className="eqp-vacio">{cargando ? 'Generando…' : 'Sin datos'}</div> : (
        <>
          {datos.resumen?.length > 0 && (
            <div className="eqp-card">
              <h2>{datos.titulo}</h2>
              <div className="eqp-resumen-rep">
                {datos.resumen.map(([k, v]) => (
                  <div key={k}><span>{k}</span><strong>{v}</strong></div>
                ))}
              </div>
            </div>
          )}
          {datos.filas.length === 0 ? <div className="eqp-vacio">No hay registros{conPeriodo ? ' en ese período' : ''}.</div> : (
            <div className="eqp-card" style={{ padding: 0, overflowX: 'auto' }}>
              <table className="eqp-tabla">
                <thead>
                  <tr>{datos.columnas.map((c) => <th key={c.clave} style={NUMERICOS.has(c.tipo) ? { textAlign: 'right' } : undefined}>{c.titulo}</th>)}</tr>
                </thead>
                <tbody>
                  {datos.filas.map((f, i) => (
                    <tr key={i}>
                      {datos.columnas.map((c) => (
                        <td key={c.clave} className={c.clave === 'identificador' ? 'eqp-mono' : undefined} style={NUMERICOS.has(c.tipo) ? { textAlign: 'right' } : undefined}>
                          {celda(f[c.clave], c.tipo)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
