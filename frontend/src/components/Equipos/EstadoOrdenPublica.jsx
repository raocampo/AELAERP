// Página pública (sin iniciar sesión) del estado de una orden de servicio
// (módulo Equipos, fase 5). El cliente llega escaneando el QR de su orden
// impresa o desde el enlace que le llegó por WhatsApp. Puede ver en qué va la
// reparación, si ya puede retirar el equipo y cuánto pagar, e imprimir o
// guardar en PDF su orden de ingreso.
// Igual que ComprobantePublico: axios propio (sin la sesión que pueda haber en
// el navegador) y el tenant por el slug de la URL.
import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import axios from 'axios';
import './EstadoOrdenPublica.css';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5600/api';

const TIPOS = { REPARACION: 'Reparación', MANTENIMIENTO: 'Mantenimiento', GARANTIA: 'Garantía' };

function fecha(valor, conHora = false) {
  if (!valor) return '';
  const d = new Date(valor);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('es-EC', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    ...(conHora ? { hour: '2-digit', minute: '2-digit' } : {}),
  });
}
const dinero = (n) => `$${(Number(n) || 0).toFixed(2)}`;

function numeroWa(telefono) {
  const t = String(telefono || '').replace(/\D/g, '');
  if (!t) return '';
  if (t.startsWith('593')) return t;
  if (t.startsWith('0')) return `593${t.slice(1)}`;
  return t;
}

function claseEstado(estado) {
  if (['LISTO', 'NO_REPARADO'].includes(estado)) return 'listo';
  if (estado === 'ENTREGADO') return 'entregado';
  if (estado === 'ANULADA') return 'anulada';
  if (['ESPERA_APROBACION', 'ESPERA_REPUESTO'].includes(estado)) return 'espera';
  return 'proceso';
}

function BuscarCodigo() {
  const navigate = useNavigate();
  const [codigo, setCodigo] = useState('');
  return (
    <div className="eop-pagina">
      <form
        className="eop-tarjeta eop-buscar"
        onSubmit={(e) => { e.preventDefault(); if (codigo.trim()) navigate(`/estado-orden/${codigo.trim().toUpperCase()}`); }}
      >
        <h1>Estado de su orden de servicio</h1>
        <p>Escriba el <strong>código de consulta</strong> que aparece en su orden impresa.</p>
        <input value={codigo} onChange={(e) => setCodigo(e.target.value)} placeholder="Ej.: SJSYGQ9DGE" autoFocus maxLength={20} />
        <button type="submit">Consultar</button>
      </form>
    </div>
  );
}

export default function EstadoOrdenPublica() {
  const { slug, codigo } = useParams();
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState('');
  const [cargando, setCargando] = useState(false);

  const cargar = useCallback(async () => {
    if (!codigo) return;
    setCargando(true);
    setError('');
    try {
      const r = await axios.get(`${API_URL}/consulta-orden/${encodeURIComponent(codigo)}`, {
        headers: slug ? { 'X-Tenant-Slug': slug } : {},
      });
      setDatos(r.data.data);
    } catch (e) {
      setDatos(null);
      setError(e.response?.data?.mensaje || 'No se pudo consultar la orden. Revise su conexión e intente de nuevo.');
    } finally {
      setCargando(false);
    }
  }, [codigo, slug]);

  useEffect(() => { cargar(); }, [cargar]);

  useEffect(() => {
    if (datos?.orden) document.title = `Orden N.° ${datos.orden.numero} · ${datos.empresa?.nombre || ''}`;
  }, [datos]);

  if (!codigo) return <BuscarCodigo />;

  if (!datos) {
    return (
      <div className="eop-pagina">
        <div className="eop-tarjeta eop-centro">
          {cargando ? <p>Consultando su orden…</p> : (
            <>
              <h1>Orden no encontrada</h1>
              <p>{error || 'No encontramos una orden con ese código.'}</p>
              <button type="button" onClick={cargar}>Intentar de nuevo</button>
            </>
          )}
        </div>
      </div>
    );
  }

  const { empresa, orden, cliente, equipo, pasos, terminos } = datos;
  const wa = numeroWa(empresa.whatsapp);
  const textoWa = encodeURIComponent(`Hola, consulto por mi orden de servicio N.° ${orden.numero} (código ${orden.codigoConsulta}).`);
  // Solo marca y modelo (sin el tipo); si no hay ninguno, el tipo.
  const equipoTxt = [equipo.marca, equipo.modelo].filter(Boolean).join(' ') || equipo.tipo;

  return (
    <div className="eop-pagina">
      <header className="eop-empresa">
        {empresa.logoUrl && <img src={empresa.logoUrl} alt="" className="eop-logo" />}
        <div>
          <h1>{empresa.nombre}</h1>
          {empresa.razonSocial && empresa.razonSocial !== empresa.nombre && <div className="eop-sub">{empresa.razonSocial}</div>}
          <div className="eop-sub">
            {[empresa.ruc ? `RUC ${empresa.ruc}` : '', empresa.direccion, empresa.telefono ? `Tel. ${empresa.telefono}` : ''].filter(Boolean).join(' · ')}
          </div>
        </div>
      </header>

      <section className={`eop-tarjeta eop-estado ${claseEstado(orden.estado)}`}>
        <div className="eop-num">Orden de servicio N.° {String(orden.numero).padStart(9, '0')} · {TIPOS[orden.tipo] || orden.tipo}</div>
        <h2>{orden.titulo}</h2>
        <p>{orden.texto}</p>
        {orden.puedeRetirar && (
          <div className="eop-retiro">
            {orden.total > 0 && <div>Valor a pagar: <strong>{dinero(orden.total)}</strong></div>}
            {orden.retirarAntesDe && <div>Retírelo antes del <strong>{fecha(orden.retirarAntesDe)}</strong>.</div>}
          </div>
        )}
        {orden.estado === 'ESPERA_APROBACION' && orden.presupuesto !== null && !orden.presupuestoDetalle && (
          <div className="eop-retiro">Presupuesto: <strong>{dinero(orden.presupuesto)}</strong></div>
        )}
        {orden.presupuestoDetalle && (
          <div className="eop-presupuesto">
            <h2>{orden.estado === 'ESPERA_APROBACION' ? 'Presupuesto para su aprobación' : 'Presupuesto aprobado'}</h2>
            <table>
              <tbody>
                {orden.presupuestoDetalle.lineas.map((l, k) => (
                  <tr key={k}>
                    <td>{l.descripcion}{l.cantidad !== 1 ? ` × ${l.cantidad}` : ''}{l.porCotizar ? ' (*)' : ''}<div className="eop-tipo">{l.tipo}</div></td>
                    <td className="eop-n">{dinero(l.total)}</td>
                  </tr>
                ))}
                <tr><td>Subtotal</td><td className="eop-n">{dinero(orden.presupuestoDetalle.subtotal)}</td></tr>
                <tr><td>IVA</td><td className="eop-n">{dinero(orden.presupuestoDetalle.iva)}</td></tr>
                <tr className="eop-total"><td>Total</td><td className="eop-n">{dinero(orden.presupuestoDetalle.total)}</td></tr>
              </tbody>
            </table>
            {orden.presupuestoDetalle.lineas.some((l) => l.porCotizar) && <p className="eop-nota">(*) Precio por confirmar: le avisaremos el valor final.</p>}
            {orden.estado === 'ESPERA_APROBACION' && <p className="eop-nota">Comuníquese con nosotros para aprobar o rechazar la reparación.</p>}
          </div>
        )}
        {orden.estado === 'ENTREGADO' && orden.garantiaHasta && (
          <div className="eop-retiro">Garantía del servicio hasta el <strong>{fecha(orden.garantiaHasta)}</strong> ({orden.garantiaServicioDias} días).</div>
        )}
      </section>

      {orden.estado !== 'ANULADA' && (
        <ol className="eop-pasos">
          {pasos.map((p) => (
            <li key={p.clave} className={`${p.hecho ? 'hecho' : ''} ${p.actual ? 'actual' : ''}`}>
              <span className="eop-punto">{p.hecho ? '✓' : ''}</span>
              <span className="eop-paso-txt">
                <b>{p.label}</b>
                {p.fecha && <small>{fecha(p.fecha, true)}</small>}
              </span>
            </li>
          ))}
        </ol>
      )}

      <div className="eop-acciones">
        <button type="button" onClick={() => window.print()}>🖨️ Imprimir / guardar PDF</button>
        <button type="button" className="sec" onClick={cargar} disabled={cargando}>{cargando ? 'Actualizando…' : '🔄 Actualizar'}</button>
        {wa && <a className="sec" href={`https://wa.me/${wa}?text=${textoWa}`} target="_blank" rel="noopener noreferrer">💬 Escribir por WhatsApp</a>}
      </div>

      <section className="eop-tarjeta">
        <h3>Orden de ingreso</h3>
        <table className="eop-datos">
          <tbody>
            <tr><th>Recibido</th><td>{fecha(orden.recibidoEn, true)}</td></tr>
            {orden.fechaPromesa && <tr><th>Entrega estimada</th><td>{fecha(orden.fechaPromesa, true)}</td></tr>}
            <tr><th>Cliente</th><td>{cliente.nombre}</td></tr>
            {cliente.identificacion && <tr><th>Cédula / RUC</th><td>{cliente.identificacion}</td></tr>}
            <tr><th>Equipo</th><td>{equipoTxt || '—'}</td></tr>
            <tr><th>{equipo.sinSerie ? 'Código interno' : 'Serie / IMEI'}</th><td>{equipo.identificador}</td></tr>
            <tr><th>Motivo</th><td>{orden.fallaReportada}</td></tr>
            <tr><th>Accesorios</th><td>{orden.accesoriosRecibidos || 'Ninguno'}</td></tr>
            {orden.estadoFisico && <tr><th>Estado físico</th><td>{orden.estadoFisico}</td></tr>}
            {orden.diagnostico && <tr><th>Diagnóstico</th><td>{orden.diagnostico}</td></tr>}
            {orden.presupuesto !== null && <tr><th>Valor estimado</th><td>{dinero(orden.presupuesto)}</td></tr>}
            {orden.tecnicoNombre && <tr><th>Técnico</th><td>{orden.tecnicoNombre}</td></tr>}
            <tr><th>Código de consulta</th><td className="eop-mono">{orden.codigoConsulta}</td></tr>
          </tbody>
        </table>
        {orden.diasAbandono > 0 && (
          <p className="eop-nota">
            <b>NOTA:</b> pasados {orden.diasAbandono} días de permanencia del equipo en el departamento técnico después del aviso de «listo», la empresa no se responsabiliza.
          </p>
        )}
        {terminos.length > 0 && <ol className="eop-terminos">{terminos.map((t) => <li key={t}>{t}</li>)}</ol>}
        <div className="eop-firmas solo-impresion">
          <div>Firma del cliente</div>
          <div>Recibido por: {orden.recibidoPorNombre || ''}</div>
        </div>
      </section>

      <footer className="eop-pie">Consulta en línea generada por AELA ERP · {fecha(new Date(), true)}</footer>
    </div>
  );
}
