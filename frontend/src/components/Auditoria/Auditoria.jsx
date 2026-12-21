// Auditoría (2026-12-21): quién hizo qué y cuándo. Lee GET /api/auditoria
// (permiso auditoria.ver: administrador y contador).
import { Fragment, useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { ACCIONES, etiquetaAccion, etiquetaCampo, etiquetaModulo, resumenDetalle, valorTexto } from './auditoriaUtils';
import './Auditoria.css';

const hoyEc = (dias = 0) => {
  const d = new Date(Date.now() - 5 * 3600 * 1000 - dias * 86400000);
  return d.toISOString().slice(0, 10);
};
const FILTROS_INICIALES = () => ({ desde: hoyEc(7), hasta: hoyEc(0), usuarioId: '', modulo: '', accion: '', registroId: '' });
const LIMITE = 50;

const fechaHora = (f) => new Date(f).toLocaleString('es-EC', {
  timeZone: 'America/Guayaquil', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
});

function Detalle({ registro }) {
  const n = registro.datosNuevos || {};
  const cambios = n.cambios && registro.datosAntes ? Object.keys(n.cambios) : [];
  const otros = { ...n };
  delete otros.ruta; delete otros.cambios; delete otros.descripcion; delete otros.cuerpo;
  const cuerpo = n.cuerpo || (Object.keys(otros).length ? otros : null);
  return (
    <div className="aud-detalle">
      <dl className="aud-meta">
        {n.ruta && <><dt>Operación</dt><dd><code>{n.ruta}</code></dd></>}
        {n.descripcion && <><dt>Nota</dt><dd>{n.descripcion}</dd></>}
        {registro.ip && <><dt>IP</dt><dd>{registro.ip}</dd></>}
        {registro.userAgent && <><dt>Navegador</dt><dd className="aud-ua">{registro.userAgent}</dd></>}
      </dl>
      {cambios.length > 0 && (
        <table className="aud-cambios">
          <thead><tr><th>Campo</th><th>Antes</th><th>Después</th></tr></thead>
          <tbody>
            {cambios.map((k) => (
              <tr key={k}>
                <td>{etiquetaCampo(k)}</td>
                <td className="aud-antes">{valorTexto(registro.datosAntes[k])}</td>
                <td className="aud-despues">{valorTexto(n.cambios[k])}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {n.cambios && cambios.length === 0 && <p className="aud-nota">Se guardó sin cambios en los datos.</p>}
      {cuerpo && (
        <div className="aud-cuerpo">
          <div className="aud-cuerpo-titulo">Datos enviados</div>
          <dl>
            {Object.entries(cuerpo).map(([k, v]) => (
              <Fragment key={k}><dt>{etiquetaCampo(k)}</dt><dd>{valorTexto(v)}</dd></Fragment>
            ))}
          </dl>
        </div>
      )}
    </div>
  );
}

export default function Auditoria() {
  const [filtros, setFiltros] = useState(FILTROS_INICIALES);
  const [opciones, setOpciones] = useState({ modulos: [], acciones: [], usuarios: [] });
  const [datos, setDatos] = useState({ registros: [], total: 0 });
  const [pagina, setPagina] = useState(1);
  const [cargando, setCargando] = useState(true);
  const [abierto, setAbierto] = useState(null);
  const [exportando, setExportando] = useState(false);

  const params = useCallback(() => Object.fromEntries(Object.entries(filtros).filter(([, v]) => v !== '')), [filtros]);

  useEffect(() => {
    api.get('/auditoria/filtros')
      .then((r) => setOpciones(r.data.data))
      .catch(() => {});
  }, []);

  useEffect(() => {
    let vigente = true;
    setCargando(true);
    api.get('/auditoria', { params: { ...params(), pagina, limite: LIMITE } })
      .then((r) => { if (vigente) { setDatos({ registros: r.data.data, total: r.data.total }); setAbierto(null); } })
      .catch(() => { if (vigente) toast.error('No se pudo cargar la auditoría'); })
      .finally(() => { if (vigente) setCargando(false); });
    return () => { vigente = false; };
  }, [params, pagina]);

  const cambiar = (campo, valor) => { setFiltros((f) => ({ ...f, [campo]: valor })); setPagina(1); };
  const limpiar = () => { setFiltros(FILTROS_INICIALES()); setPagina(1); };

  const exportar = async () => {
    setExportando(true);
    try {
      const r = await api.get('/auditoria/exportar', { params: params(), responseType: 'blob' });
      const url = URL.createObjectURL(new Blob([r.data], { type: 'text/csv' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `auditoria-${filtros.desde || 'inicio'}-a-${filtros.hasta || 'hoy'}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      toast.error('No se pudo exportar');
    } finally {
      setExportando(false);
    }
  };

  const paginas = Math.max(1, Math.ceil(datos.total / LIMITE));

  return (
    <div className="aud-pagina">
      <header className="aud-cabecera">
        <div>
          <h1>Auditoría</h1>
          <p>Quién hizo qué y cuándo: ventas, anulaciones, cambios de precios, usuarios, configuración e ingresos al sistema.</p>
        </div>
        <button type="button" className="btn-secondary" onClick={exportar} disabled={exportando || !datos.total}>
          {exportando ? 'Exportando…' : '⬇ Exportar CSV'}
        </button>
      </header>

      <section className="aud-filtros" aria-label="Filtros">
        <label>Desde<input type="date" value={filtros.desde} max={filtros.hasta || undefined} onChange={(e) => cambiar('desde', e.target.value)} /></label>
        <label>Hasta<input type="date" value={filtros.hasta} min={filtros.desde || undefined} onChange={(e) => cambiar('hasta', e.target.value)} /></label>
        <label>Usuario
          <select value={filtros.usuarioId} onChange={(e) => cambiar('usuarioId', e.target.value)}>
            <option value="">Todos</option>
            {opciones.usuarios.map((u) => <option key={u.id} value={u.id}>{u.nombre}</option>)}
          </select>
        </label>
        <label>Módulo
          <select value={filtros.modulo} onChange={(e) => cambiar('modulo', e.target.value)}>
            <option value="">Todos</option>
            {opciones.modulos.map((m) => <option key={m} value={m}>{etiquetaModulo(m)}</option>)}
          </select>
        </label>
        <label>Acción
          <select value={filtros.accion} onChange={(e) => cambiar('accion', e.target.value)}>
            <option value="">Todas</option>
            {opciones.acciones.map((a) => <option key={a} value={a}>{etiquetaAccion(a)}</option>)}
          </select>
        </label>
        <label>N.º de registro<input type="number" min="1" inputMode="numeric" value={filtros.registroId} placeholder="Ej. 125" onChange={(e) => cambiar('registroId', e.target.value)} /></label>
        <button type="button" className="aud-limpiar" onClick={limpiar}>Limpiar</button>
      </section>

      <div className="aud-tabla-caja">
        <table className="aud-tabla">
          <thead>
            <tr><th>Fecha y hora</th><th>Usuario</th><th>Acción</th><th>Módulo</th><th>Registro</th><th>Detalle</th></tr>
          </thead>
          <tbody>
            {cargando && <tr><td colSpan="6" className="aud-vacio">Cargando…</td></tr>}
            {!cargando && datos.registros.length === 0 && (
              <tr><td colSpan="6" className="aud-vacio">No hay movimientos con estos filtros. Pruebe con un rango de fechas más amplio.</td></tr>
            )}
            {!cargando && datos.registros.map((r) => {
              const tipo = ACCIONES[r.accion]?.tono || 'neutro';
              const estaAbierto = abierto === r.id;
              return (
                <Fragment key={r.id}>
                  <tr className={`aud-fila${estaAbierto ? ' abierta' : ''}`} onClick={() => setAbierto(estaAbierto ? null : r.id)}
                    tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setAbierto(estaAbierto ? null : r.id); } }}
                    aria-expanded={estaAbierto}>
                    <td className="aud-fecha" data-label="Fecha">{fechaHora(r.fecha)}</td>
                    <td data-label="Usuario">{r.usuario ? <span><strong>{r.usuario.nombre}</strong><small>{r.usuario.username}</small></span> : <span className="aud-tenue">—</span>}</td>
                    <td data-label="Acción"><span className={`aud-chip aud-${tipo}`}>{etiquetaAccion(r.accion)}</span></td>
                    <td data-label="Módulo">{etiquetaModulo(r.tabla)}</td>
                    <td data-label="Registro">{r.registroId ? `#${r.registroId}` : <span className="aud-tenue">—</span>}</td>
                    <td className="aud-resumen" data-label="Detalle">{resumenDetalle(r)}<span className="aud-flecha" aria-hidden="true">{estaAbierto ? '▴' : '▾'}</span></td>
                  </tr>
                  {estaAbierto && <tr className="aud-fila-detalle"><td colSpan="6"><Detalle registro={r} /></td></tr>}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      <footer className="aud-paginacion">
        <span>{datos.total.toLocaleString('es-EC')} movimiento{datos.total === 1 ? '' : 's'}</span>
        <div>
          <button type="button" className="btn-secondary" disabled={pagina <= 1 || cargando} onClick={() => setPagina((p) => p - 1)}>‹ Anterior</button>
          <span>Página {pagina} de {paginas}</span>
          <button type="button" className="btn-secondary" disabled={pagina >= paginas || cargando} onClick={() => setPagina((p) => p + 1)}>Siguiente ›</button>
        </div>
      </footer>
    </div>
  );
}
