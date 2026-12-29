import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
// Nueva orden de servicio (ingreso del equipo al taller). Mismos datos que la
// orden de mantenimiento en papel: fecha, cliente (cédula, teléfono), equipo
// (marca, modelo, serie), motivo, técnico y costos; más fallas comunes,
// accesorios, estado físico con fotos y clave. Al registrarla se abre la orden
// y se ofrece imprimirla para que el cliente firme.
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { useAuth } from '../../context/useAuth';
import BuscadorCliente from './BuscadorCliente';
import BotonEscaner from '../shared/BotonEscaner';
import Badge from './Badge';
import { FotosPendientes } from './FotosOrden';
import { subirFotos } from './fotosApi';
import {
  ESTADOS_EQUIPO, TIPOS_ORDEN, MARCAS_BASE, ACCESORIOS_COMUNES, PLAZOS_ENTREGA,
  descripcionEquipo, fallasComunes, componerTexto, fechaLocalISO, horaLocal, sumarDiasISO,
  combinarFechaHora, imeiValido, fecha,
} from './equiposUtils';
import PatronDesbloqueo from './PatronDesbloqueo';
import ItemsEditor from './ItemsOrden';
import { useBancos } from '../../hooks/useBancos';
import { patronDesdeTexto, textoDesdePatron } from './patronUtils';
import './Equipos.css';

const IDENT_GENERICO = [{ clave: 'serie', etiqueta: 'Serie', obligatorio: true, validacion: 'libre' }];

function Chips({ opciones, elegidos, onChange }) {
  const alternar = (o) => onChange(elegidos.includes(o) ? elegidos.filter((x) => x !== o) : [...elegidos, o]);
  return (
    <div className="eqp-chips">
      {opciones.map((o) => (
        <button type="button" key={o} className={`eqp-chip ${elegidos.includes(o) ? 'activo' : ''}`} onClick={() => alternar(o)}>{o}</button>
      ))}
    </div>
  );
}

// Garantía del equipo vendido por la empresa: tiempo que le queda, venta y
// compra al proveedor (para no preguntar a bodega).
export function ResumenGarantia({ equipo }) {
  if (!equipo || equipo.propietario !== 'EMPRESA') return null;
  const g = equipo.garantia;
  return (
    <div className={`eqp-aviso ${g?.vigente ? 'ok' : ''}`} style={{ marginTop: 10, marginBottom: 0 }}>
      <b>Garantía:</b> {g?.texto || 'Sin garantía registrada'}
      {equipo.venta && (
        <div>Vendido {equipo.venta.numero ? `con ${equipo.venta.documentoTipo === 'NOTA_VENTA' ? 'nota de venta' : 'factura'} ${equipo.venta.numero} ` : ''}el {fecha(equipo.venta.fecha)}{equipo.cliente ? ` a ${equipo.cliente.razonSocial}` : ''}</div>
      )}
      {equipo.compra && <div>Comprado a {equipo.compra.proveedor} (factura {equipo.compra.numero}, {fecha(equipo.compra.fecha)})</div>}
    </div>
  );
}

export default function NuevaOrdenServicio() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { sistema } = useAuth();
  const opciones = sistema?.equiposOpciones || {};
  const [tipos, setTipos] = useState([]);
  const [marcasEmpresa, setMarcasEmpresa] = useState([]);
  const [modelos, setModelos] = useState([]);
  const [tecnicos, setTecnicos] = useState([]);
  const [cliente, setCliente] = useState(null);
  const [equiposCliente, setEquiposCliente] = useState([]);
  const [equipo, setEquipo] = useState(null); // ya registrado
  const [nuevoEquipo, setNuevoEquipo] = useState(null); // datos para registrarlo
  const [busqueda, setBusqueda] = useState('');
  const [buscandoEq, setBuscandoEq] = useState(false);
  const ahora = new Date();
  const [f, setF] = useState({
    tipo: 'REPARACION', prioridad: 'NORMAL', tecnicoId: '',
    recibidoFecha: fechaLocalISO(ahora), recibidoHora: horaLocal(ahora),
    plazo: null, promesaFecha: '', promesaHora: '17:00',
    detalleFalla: '', accesoriosOtros: '', estadoFisico: '', claveDesbloqueo: '',
    presupuesto: '', observaciones: '',
    anticipoMonto: '', anticipoMetodo: 'efectivo', anticipoReferencia: '', anticipoBancoId: '',
  });
  const [fallasSel, setFallasSel] = useState([]);
  const [accesSel, setAccesSel] = useState([]);
  const [fotos, setFotos] = useState([]);
  const [guardando, setGuardando] = useState(false);
  const set = (campo, valor) => setF((prev) => ({ ...prev, [campo]: valor }));
  const [tipoClave, setTipoClave] = useState('texto');
  // Servicio y repuestos ya cotizados al recibir (2026-12-20).
  const [items, setItems] = useState([]);
  const [valorAceptado, setValorAceptado] = useState(false);
  const bancos = useBancos();

  useEffect(() => {
    api.get('/equipos/tipos').then((r) => setTipos(r.data.data || [])).catch(() => {});
    api.get('/equipos/marcas').then((r) => setMarcasEmpresa(r.data.data || [])).catch(() => {});
    api.get('/servicio-tecnico/tecnicos').then((r) => setTecnicos(r.data.data || [])).catch(() => {});
    const equipoId = params.get('equipoId');
    if (equipoId) {
      api.get(`/equipos/${equipoId}`).then((r) => {
        const e = r.data.data;
        setEquipo(e);
        if (e.cliente) setCliente(e.cliente);
        if (e.propietario === 'EMPRESA' && e.estado === 'VENDIDO') {
          setF((prev) => ({ ...prev, tipo: e.garantia?.vigente ? 'GARANTIA' : 'REPARACION' }));
        }
      }).catch(() => {});
    }
  }, [params]);

  useEffect(() => {
    if (!cliente?.id) { setEquiposCliente([]); return; }
    api.get('/equipos', { params: { clienteId: cliente.id, porPagina: 50 } })
      .then((r) => setEquiposCliente(r.data.data || []))
      .catch(() => setEquiposCliente([]));
  }, [cliente?.id]);

  // Modelos ya registrados de la marca elegida (para escoger en vez de escribir).
  const marcaNueva = nuevoEquipo?.marca || '';
  useEffect(() => {
    if (!marcaNueva.trim()) { setModelos([]); return undefined; }
    const t = setTimeout(() => {
      api.get('/equipos/sugerir-modelo', { params: { marca: marcaNueva.trim() } })
        .then((r) => setModelos(r.data.data?.modelos || []))
        .catch(() => setModelos([]));
    }, 300);
    return () => clearTimeout(t);
  }, [marcaNueva]);

  const marcas = useMemo(() => {
    const todas = new Map();
    [...marcasEmpresa, ...MARCAS_BASE].forEach((m) => { if (!todas.has(m.toLowerCase())) todas.set(m.toLowerCase(), m); });
    return [...todas.values()].sort((a, b) => a.localeCompare(b, 'es'));
  }, [marcasEmpresa]);

  const tipoNuevo = tipos.find((t) => t.id === Number(nuevoEquipo?.equipoTipoId)) || null;
  const plantilla = equipo?.tipo?.plantilla || tipoNuevo?.plantilla || 'generico';
  const opcionesFalla = fallasComunes(f.tipo, plantilla);
  const identsNuevo = Array.isArray(tipoNuevo?.identificadores) && tipoNuevo.identificadores.length ? tipoNuevo.identificadores : IDENT_GENERICO;

  const cambiarTipoTrabajo = (tipo) => { set('tipo', tipo); setFallasSel([]); };

  const empezarRegistro = (valor, sinSerie = false) => {
    const v = String(valor || '').trim().toUpperCase();
    setEquipo(null);
    setNuevoEquipo({ equipoTipoId: '', marca: '', modelo: '', pn: '', identificadores: v ? { serie: v } : {}, _buscado: v, sinSerie });
  };

  const buscarEquipo = async (valor) => {
    const v = String(valor ?? busqueda).trim();
    if (!v) return;
    setBuscandoEq(true);
    try {
      const r = await api.get('/equipos/buscar', { params: { valor: v } });
      const e = r.data.data;
      setEquipo(e);
      setNuevoEquipo(null);
      if (e.cliente && !cliente) setCliente(e.cliente);
      if (e.propietario === 'EMPRESA' && e.estado === 'VENDIDO') {
        if (e.garantia?.vigente) {
          cambiarTipoTrabajo('GARANTIA');
          toast.success('Equipo vendido por nosotros, con garantía vigente');
        } else {
          toast('Equipo vendido por nosotros: la garantía ya venció', { icon: 'ℹ️' });
        }
      }
    } catch {
      toast('No está registrado: complete sus datos (se guardan con la orden)', { icon: '📝' });
      empezarRegistro(v);
    } finally {
      setBuscandoEq(false);
    }
  };

  // El valor buscado va al primer identificador del tipo elegido.
  const elegirTipoNuevo = (id) => {
    const tipo = tipos.find((t) => t.id === Number(id));
    const defs = Array.isArray(tipo?.identificadores) && tipo.identificadores.length ? tipo.identificadores : IDENT_GENERICO;
    const previo = Object.values(nuevoEquipo.identificadores || {}).find(Boolean) || nuevoEquipo._buscado || '';
    setNuevoEquipo({ ...nuevoEquipo, equipoTipoId: id ? Number(id) : '', identificadores: previo ? { [defs[0].clave]: previo } : {} });
  };

  // P/N (número de parte): si ya se registró antes o es un código del
  // catálogo, se completa el modelo solo.
  const buscarPorPn = async () => {
    const pn = String(nuevoEquipo?.pn || '').trim();
    if (!pn) return;
    try {
      const r = await api.get('/equipos/sugerir-modelo', { params: { pn, marca: nuevoEquipo.marca || '' } });
      const s = r.data.data?.porPn;
      if (!s) return;
      setNuevoEquipo((p) => ({
        ...p,
        marca: p.marca || s.marca || '',
        modelo: p.modelo || s.modelo || '',
        equipoTipoId: p.equipoTipoId || s.equipoTipoId || '',
      }));
      toast.success(`Modelo encontrado por el P/N${s.fuente === 'producto' ? ' (catálogo de productos)' : ''}`);
    } catch { /* nada */ }
  };

  const plazo = (dias) => {
    setF((prev) => ({ ...prev, plazo: dias, promesaFecha: dias === 'otra' ? prev.promesaFecha : sumarDiasISO(dias) }));
  };

  const fallaTexto = componerTexto(fallasSel, f.detalleFalla, f.tipo === 'MANTENIMIENTO' && fallasSel.length ? 'Mantenimiento ' : '');
  const accesoriosTexto = componerTexto(accesSel, f.accesoriosOtros);

  const guardar = async () => {
    if (!cliente) return toast.error('Seleccione el cliente');
    if (!equipo && !nuevoEquipo) return toast.error('Busque el equipo por su serie o IMEI');
    if (Number(f.anticipoMonto) > 0 && f.anticipoMetodo !== 'efectivo' && bancos.length > 0 && !f.anticipoBancoId) {
      return toast.error('Elija la cuenta bancaria donde entró el anticipo');
    }
    if (nuevoEquipo) {
      if (!nuevoEquipo.marca?.trim()) return toast.error('Indique la marca del equipo');
      const faltante = !nuevoEquipo.sinSerie && identsNuevo.find((d) => d.obligatorio && !String(nuevoEquipo.identificadores?.[d.clave] || '').trim());
      if (faltante) return toast.error(`Ingrese ${faltante.etiqueta}, o marque «No tiene número de serie»`);
    }
    if (!fallaTexto.trim()) return toast.error('Indique la falla o el trabajo solicitado');
    setGuardando(true);
    try {
      const datosEquipo = nuevoEquipo ? {
        equipoTipoId: nuevoEquipo.equipoTipoId || null,
        marca: nuevoEquipo.marca.trim(),
        modelo: nuevoEquipo.modelo.trim(),
        identificadores: nuevoEquipo.identificadores,
        sinSerie: Boolean(nuevoEquipo.sinSerie),
        atributos: { ...(nuevoEquipo.atributos || {}), ...(nuevoEquipo.pn?.trim() ? { pn: nuevoEquipo.pn.trim().toUpperCase() } : {}) },
      } : null;
      const body = {
        clienteId: cliente.id,
        tipo: f.tipo,
        prioridad: f.prioridad,
        tecnicoId: f.tecnicoId || null,
        recibidoEn: combinarFechaHora(f.recibidoFecha, f.recibidoHora),
        fechaPromesa: combinarFechaHora(f.promesaFecha, f.promesaHora),
        fallaReportada: fallaTexto,
        accesoriosRecibidos: accesoriosTexto,
        estadoFisico: f.estadoFisico,
        claveDesbloqueo: f.claveDesbloqueo,
        presupuesto: f.presupuesto,
        observaciones: f.observaciones,
        ...(items.length > 0 && {
          items: items.map(({ tipo, descripcion, cantidad, precioUnitario, ivaPorcentaje, codigoPrincipal, productoId, porCotizar }) => ({
            tipo, descripcion, cantidad, precioUnitario, ivaPorcentaje, codigoPrincipal, productoId, porCotizar,
          })),
          valorAceptado,
        }),
        // Anticipo cobrado al recibir (2026-12-20): se descuenta al cobrar.
        ...(Number(f.anticipoMonto) > 0 && {
          anticipo: {
            monto: Number(f.anticipoMonto), metodoPago: f.anticipoMetodo, referencia: f.anticipoReferencia,
            ...(f.anticipoMetodo !== 'efectivo' && f.anticipoBancoId ? { bancoId: Number(f.anticipoBancoId) } : {}),
          },
        }),
        ...(equipo ? { equipoId: equipo.id } : { equipo: datosEquipo }),
      };
      const r = await api.post('/servicio-tecnico/ordenes', body);
      const orden = r.data.data;
      if (fotos.length) {
        const n = await subirFotos(orden.id, fotos, 'RECEPCION');
        if (n < fotos.length) toast.error(`Se subieron ${n} de ${fotos.length} fotos; puede volver a intentarlo en la orden`);
      }
      toast.success(r.data.mensaje || 'Orden registrada');
      navigate(`/servicio-tecnico/${orden.id}?imprimir=1`, { replace: true });
    } catch (e) {
      toast.error(e.response?.data?.mensaje || 'No se pudo registrar la orden');
    } finally {
      setGuardando(false);
    }
  };

  const equipoNoAdmitido = equipo && equipo.propietario === 'EMPRESA' && equipo.estado !== 'VENDIDO';
  const inputBase = { padding: '8px 10px', border: '1px solid #cbd5e1', borderRadius: 8 };

  return (
    <div className="eqp-page" style={{ maxWidth: 980 }}>
      <div className="eqp-header">
        <div>
          <button type="button" className="btn-secondary" onClick={() => navigate('/servicio-tecnico')} style={{ marginBottom: 8 }}>← Órdenes de servicio</button>
          <h1>Nueva orden de servicio</h1>
          <p>Ingreso del equipo al taller. Al registrarla podrá imprimir la orden para que el cliente la firme.</p>
        </div>
      </div>

      <div className="eqp-card">
        <h2>1. Cliente</h2>
        <BuscadorCliente cliente={cliente} onElegir={setCliente} />
      </div>

      <div className="eqp-card">
        <h2>2. Equipo</h2>
        {equipo ? (
          <>
            <div className="eqp-fila" style={{ justifyContent: 'space-between' }}>
              <div className="eqp-dato">
                <b>Equipo registrado</b>
                {[equipo.tipo?.nombre, descripcionEquipo(equipo)].filter(Boolean).join(' — ')} · <span className="eqp-mono">{equipo.identificadorPrincipal}</span>{' '}
                <Badge mapa={ESTADOS_EQUIPO} valor={equipo.estado} />
              </div>
              <button type="button" className="btn-secondary" onClick={() => { setEquipo(null); setBusqueda(''); }}>Cambiar</button>
            </div>
            <ResumenGarantia equipo={equipo} />
          </>
        ) : (
          <>
            {equiposCliente.length > 0 && !nuevoEquipo && (
              <div style={{ marginBottom: 12 }}>
                <div className="eqp-muted" style={{ marginBottom: 6 }}>Equipos de este cliente:</div>
                <div className="eqp-fila">
                  {equiposCliente.map((e) => (
                    <button type="button" key={e.id} className="btn-secondary" onClick={() => setEquipo(e)}>
                      {descripcionEquipo(e)} · <span className="eqp-mono">{e.identificadorPrincipal}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {!nuevoEquipo && (
              <>
                <div className="eqp-fila">
                  <input
                    className="eqp-mono"
                    style={{ ...inputBase, flex: 1, minWidth: 220 }}
                    value={busqueda}
                    onChange={(e) => setBusqueda(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') buscarEquipo(); }}
                    placeholder="Número de serie o IMEI del equipo"
                  />
                  <button type="button" className="btn-secondary" disabled={buscandoEq} onClick={() => buscarEquipo()}>{buscandoEq ? 'Buscando…' : 'Buscar'}</button>
                  <BotonEscaner texto="Leer código" continuo={false} titulo="Leer el código de barras del IMEI o de la serie" onCodigo={(c) => { setBusqueda(c); buscarEquipo(c); }} />
                </div>
                <small className="eqp-muted">
                  Si el equipo ya vino antes (o se lo vendimos), aparece con su historial y garantía. Si no, se activan los campos para registrarlo.
                  «Leer código» usa la cámara para leer el código de barras de la etiqueta (caja o equipo).
                </small>
                <div>
                  <button type="button" className="btn-secondary" onClick={() => empezarRegistro('', true)}>
                    🏷️ El equipo no tiene número de serie
                  </button>
                </div>
              </>
            )}
            {nuevoEquipo && (
              <div style={{ display: 'grid', gap: 12 }}>
                <div className="eqp-aviso info" style={{ marginBottom: 0 }}>
                  Equipo nuevo en el sistema{nuevoEquipo._buscado ? ` (${nuevoEquipo._buscado})` : ''}: complete sus datos; se guardan con la orden y la próxima vez se encuentra por su serie.
                </div>
                <label className="eqp-check-linea">
                  <input type="checkbox" checked={Boolean(nuevoEquipo.sinSerie)} onChange={(e) => setNuevoEquipo({ ...nuevoEquipo, sinSerie: e.target.checked })} />
                  <span>
                    <strong>No tiene número de serie</strong> (se borró la etiqueta o nunca tuvo). AELA genera un <strong>código interno</strong> (SS-…) que sale en la orden
                    y sirve para encontrarlo la próxima vez. Si conoce el IMEI u otro dato, escríbalo igual.
                  </span>
                </label>
                <div className="eqp-grid">
                  <label className="eqp-campo"><span>Tipo de equipo</span>
                    <select value={nuevoEquipo.equipoTipoId || ''} onChange={(e) => elegirTipoNuevo(e.target.value)}>
                      <option value="">— Elija el tipo —</option>
                      {tipos.filter((t) => t.activo !== false).map((t) => <option key={t.id} value={t.id}>{t.nombre}</option>)}
                    </select>
                  </label>
                  <label className="eqp-campo"><span>Marca *</span>
                    <input list="eqp-marcas" value={nuevoEquipo.marca} onChange={(e) => setNuevoEquipo({ ...nuevoEquipo, marca: e.target.value })} placeholder="Elija o escriba" />
                    <datalist id="eqp-marcas">{marcas.map((m) => <option key={m} value={m} />)}</datalist>
                  </label>
                  <label className="eqp-campo"><span>Modelo</span>
                    <input list="eqp-modelos" value={nuevoEquipo.modelo} onChange={(e) => setNuevoEquipo({ ...nuevoEquipo, modelo: e.target.value })} placeholder="Opcional: Galaxy A15, Pavilion 15…" />
                    <datalist id="eqp-modelos">{modelos.map((m) => <option key={m} value={m} />)}</datalist>
                  </label>
                  <label className="eqp-campo"><span>P/N (número de parte)</span>
                    <input className="eqp-mono" value={nuevoEquipo.pn} onChange={(e) => setNuevoEquipo({ ...nuevoEquipo, pn: e.target.value })} onBlur={buscarPorPn} placeholder="Opcional" />
                    <small>Si ya se registró antes, complete el modelo.</small>
                  </label>
                </div>
                <div className="eqp-grid">
                  {identsNuevo.map((d) => {
                    const val = nuevoEquipo.identificadores?.[d.clave] || '';
                    const malo = d.validacion === 'imei' && val && !imeiValido(val);
                    return (
                      <label className="eqp-campo" key={d.clave}><span>{d.etiqueta}{d.obligatorio && !nuevoEquipo.sinSerie ? ' *' : ''}</span>
                        <input className="eqp-mono" value={val} inputMode={d.validacion === 'imei' ? 'numeric' : 'text'}
                          onChange={(e) => setNuevoEquipo({ ...nuevoEquipo, identificadores: { ...nuevoEquipo.identificadores, [d.clave]: e.target.value } })}
                          placeholder={d.validacion === 'imei' ? '15 dígitos (*#06#)' : ''} />
                        {malo && <small className="eqp-error">IMEI no válido: revise los 15 dígitos.</small>}
                      </label>
                    );
                  })}
                  {(Array.isArray(tipoNuevo?.atributos) ? tipoNuevo.atributos : []).map((a) => (
                    <label className="eqp-campo" key={a.clave}><span>{a.etiqueta}</span>
                      {a.tipo === 'opciones' ? (
                        <select value={nuevoEquipo.atributos?.[a.clave] || ''} onChange={(e) => setNuevoEquipo({ ...nuevoEquipo, atributos: { ...(nuevoEquipo.atributos || {}), [a.clave]: e.target.value } })}>
                          <option value="">—</option>
                          {(a.opciones || []).map((o) => <option key={o} value={o}>{o}</option>)}
                        </select>
                      ) : (
                        <input value={nuevoEquipo.atributos?.[a.clave] || ''} onChange={(e) => setNuevoEquipo({ ...nuevoEquipo, atributos: { ...(nuevoEquipo.atributos || {}), [a.clave]: e.target.value } })} />
                      )}
                    </label>
                  ))}
                </div>
                <div>
                  <button type="button" className="btn-secondary" onClick={() => { setNuevoEquipo(null); setBusqueda(''); }}>← Buscar otra serie</button>
                </div>
              </div>
            )}
          </>
        )}
        {equipoNoAdmitido && (
          <div className="eqp-aviso" style={{ marginTop: 12, marginBottom: 0 }}>
            Este equipo es parte del stock de la empresa ({ESTADOS_EQUIPO[equipo.estado]?.label}). Solo ingresa al taller después de venderlo.
          </div>
        )}
      </div>

      <div className="eqp-card">
        <h2>3. Trabajo solicitado</h2>
        <div className="eqp-grid">
          <label className="eqp-campo"><span>Tipo</span>
            <select value={f.tipo} onChange={(e) => cambiarTipoTrabajo(e.target.value)}>
              {Object.entries(TIPOS_ORDEN).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
          <label className="eqp-campo"><span>Prioridad</span>
            <select value={f.prioridad} onChange={(e) => set('prioridad', e.target.value)}>
              <option value="BAJA">Baja</option><option value="NORMAL">Normal</option><option value="ALTA">Alta</option><option value="URGENTE">Urgente</option>
            </select>
          </label>
          <label className="eqp-campo"><span>Técnico</span>
            <select value={f.tecnicoId} onChange={(e) => set('tecnicoId', e.target.value)}>
              <option value="">Sin asignar</option>
              {tecnicos.map((t) => <option key={t.id} value={t.id}>{t.nombre}</option>)}
            </select>
          </label>
          <div className="eqp-campo"><span>Recibido (fecha y hora)</span>
            <div className="eqp-fila" style={{ flexWrap: 'nowrap' }}>
              <input type="date" style={{ ...inputBase, flex: 1 }} value={f.recibidoFecha} max={fechaLocalISO()} onChange={(e) => set('recibidoFecha', e.target.value)} />
              <input type="time" style={{ ...inputBase, width: 110 }} value={f.recibidoHora} onChange={(e) => set('recibidoHora', e.target.value)} />
            </div>
          </div>
        </div>

        <div className="eqp-campo" style={{ marginTop: 12 }}><span>Entrega estimada</span>
          <div className="eqp-fila">
            {PLAZOS_ENTREGA.map((p) => (
              <button type="button" key={p.dias} className={`eqp-chip ${f.plazo === p.dias ? 'activo' : ''}`} onClick={() => plazo(p.dias)}>{p.label}</button>
            ))}
            <button type="button" className={`eqp-chip ${f.plazo === 'otra' ? 'activo' : ''}`} onClick={() => plazo('otra')}>Otra fecha</button>
            {f.plazo !== null && (
              <>
                <input type="date" style={inputBase} value={f.promesaFecha} min={fechaLocalISO()} onChange={(e) => setF((p) => ({ ...p, promesaFecha: e.target.value, plazo: 'otra' }))} />
                <input type="time" style={{ ...inputBase, width: 110 }} value={f.promesaHora} onChange={(e) => set('promesaHora', e.target.value)} />
                <button type="button" className="btn-secondary" onClick={() => setF((p) => ({ ...p, plazo: null, promesaFecha: '' }))}>Sin fecha</button>
              </>
            )}
          </div>
        </div>

        <div className="eqp-campo" style={{ marginTop: 12 }}>
          <span>{f.tipo === 'MANTENIMIENTO' ? 'Mantenimiento *' : f.tipo === 'GARANTIA' ? 'Falla por garantía *' : 'Falla reportada *'}</span>
          <Chips opciones={opcionesFalla} elegidos={fallasSel} onChange={setFallasSel} />
          <textarea rows={2} style={{ ...inputBase, marginTop: 6, fontFamily: 'inherit' }} value={f.detalleFalla} onChange={(e) => set('detalleFalla', e.target.value)}
            placeholder="Observaciones / adiciones: lo que indica el cliente y no está en la lista" />
          {fallaTexto && <small>Se registrará: «{fallaTexto}»</small>}
        </div>

        <div className="eqp-campo" style={{ marginTop: 12 }}><span>Accesorios recibidos</span>
          <Chips opciones={ACCESORIOS_COMUNES} elegidos={accesSel} onChange={setAccesSel} />
          <input style={{ ...inputBase, marginTop: 6 }} value={f.accesoriosOtros} onChange={(e) => set('accesoriosOtros', e.target.value)} placeholder="Otros accesorios (opcional)" />
        </div>

        <div className="eqp-campo" style={{ marginTop: 12 }}><span>Estado físico al recibir</span>
          <input style={inputBase} value={f.estadoFisico} onChange={(e) => set('estadoFisico', e.target.value)} placeholder="Rayones, golpes, pantalla trizada, tapa floja…" />
          <div style={{ marginTop: 6 }}><FotosPendientes archivos={fotos} onChange={setFotos} /></div>
        </div>

        <div className="eqp-grid" style={{ marginTop: 12 }}>
          {opciones.pedirClaveDesbloqueo !== false && (
            <div className="eqp-campo"><span>Clave o patrón de desbloqueo</span>
              <div className="eqp-clave-tipo" role="group" aria-label="Tipo de clave">
                <button type="button" className={tipoClave === 'texto' ? 'activo' : ''} onClick={() => { setTipoClave('texto'); set('claveDesbloqueo', ''); }}>PIN / contraseña</button>
                <button type="button" className={tipoClave === 'patron' ? 'activo' : ''} onClick={() => { setTipoClave('patron'); set('claveDesbloqueo', ''); }}>Patrón</button>
              </div>
              {tipoClave === 'patron' ? (
                <PatronDesbloqueo valor={patronDesdeTexto(f.claveDesbloqueo) || []} onChange={(p) => set('claveDesbloqueo', textoDesdePatron(p))} />
              ) : (
                <input value={f.claveDesbloqueo} autoComplete="off" onChange={(e) => set('claveDesbloqueo', e.target.value)} placeholder="Ej. 1234" />
              )}
              <small>Se guarda cifrada, solo el técnico la ve y se borra al entregar.</small>
            </div>
          )}
          <label className="eqp-campo"><span>Valor estimado ($)</span>
            <input type="number" min="0" step="0.01" value={f.presupuesto} onChange={(e) => set('presupuesto', e.target.value)} placeholder="Opcional" />
            <small>El detalle de servicio y repuestos se completa en la orden.</small>
          </label>
          <label className="eqp-campo"><span>Anticipo que deja el cliente ($)</span>
            <input type="number" min="0" step="0.01" value={f.anticipoMonto} onChange={(e) => set('anticipoMonto', e.target.value)} placeholder="Opcional" />
            <small>Se descuenta solo al cobrar la orden en el POS.</small>
          </label>
          {Number(f.anticipoMonto) > 0 && (
            <label className="eqp-campo"><span>Forma de pago del anticipo</span>
              <select value={f.anticipoMetodo} onChange={(e) => set('anticipoMetodo', e.target.value)}>
                <option value="efectivo">Efectivo</option>
                <option value="transferencia">Transferencia</option>
                <option value="tarjeta">Tarjeta</option>
                <option value="cheque">Cheque</option>
              </select>
              {f.anticipoMetodo !== 'efectivo' && bancos.length > 0 && (
                <select style={{ marginTop: 4 }} value={f.anticipoBancoId} onChange={(e) => set('anticipoBancoId', e.target.value)}>
                  <option value="">Cuenta bancaria donde entró *</option>
                  {bancos.map((b) => <option key={b.id} value={b.id}>{b.nombre}</option>)}
                </select>
              )}
              {f.anticipoMetodo !== 'efectivo' && (
                <input style={{ marginTop: 4 }} value={f.anticipoReferencia} maxLength={100} onChange={(e) => set('anticipoReferencia', e.target.value)} placeholder="Referencia (opcional)" />
              )}
            </label>
          )}
        </div>
        <div className="eqp-campo" style={{ marginTop: 12 }}>
          <span>Servicio y repuestos (si ya se le indicó el costo al cliente)</span>
          <ItemsEditor items={items} guardados={[]} onChange={setItems} />
          {items.length > 0 && (
            <label className="eqp-check-linea" style={{ marginTop: 6 }}>
              <input type="checkbox" checked={valorAceptado} onChange={(e) => setValorAceptado(e.target.checked)} />
              <span>El cliente aceptó este valor al dejar el equipo{items.some((it) => it.porCotizar) ? ' (con repuestos por cotizar queda pendiente de su confirmación)' : ''}</span>
            </label>
          )}
          <small>Opcional. Los repuestos se buscan en productos: bodega recibe el aviso de qué entregar y qué pedir. Marque «Precio por confirmar» si falta consultar el precio.</small>
        </div>
        <label className="eqp-campo" style={{ marginTop: 12 }}><span>Observaciones internas</span>
          <input value={f.observaciones} onChange={(e) => set('observaciones', e.target.value)} placeholder="Solo para el taller (no sale en la orden impresa)" />
        </label>
      </div>

      <div className="eqp-fila" style={{ justifyContent: 'flex-end' }}>
        <button type="button" className="btn-secondary" onClick={() => navigate('/servicio-tecnico')}>Cancelar</button>
        <AccionEscritura type="button" className="btn-primary" disabled={guardando || equipoNoAdmitido} onClick={guardar}>{guardando ? 'Guardando…' : 'Registrar orden'}</AccionEscritura>
      </div>
    </div>
  );
}
