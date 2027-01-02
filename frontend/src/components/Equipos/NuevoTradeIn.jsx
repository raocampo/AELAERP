import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
// Nuevo trade-in: equipo usado que un cliente entrega como parte de pago.
// Pasos: quién lo entrega → equipo (IMEI, producto con el que entra al
// stock) → revisión → consulta de IMEI bloqueado → valor → declaración y
// fotos. Al guardar, el equipo entra al stock y el cliente queda con el valor
// a favor para usarlo al facturarle (POS o nueva factura).
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import api from '../../services/api';
import BuscadorCliente from './BuscadorCliente';
import { FotosPendientes } from './FotosOrden';
import { MARCAS_BASE, imeiValido } from './equiposUtils';
import { RESPUESTAS_REVISION, subirFotosTradeIn } from './tradeInUtils';
import './Equipos.css';

const IDENT_GENERICO = [{ clave: 'serie', etiqueta: 'Serie', obligatorio: true, validacion: 'libre' }];

export default function NuevoTradeIn() {
  const navigate = useNavigate();
  const [op, setOp] = useState(null);
  const [cliente, setCliente] = useState(null);
  const [f, setF] = useState({
    productoId: '', marca: '', modelo: '', grado: '', valorAcordado: '', precioSugerido: '', destino: 'STOCK',
    resultado: 'LIMPIO', fuente: 'Lista de equipos bloqueados (ARCOTEL)', referencia: '', observaciones: '',
  });
  const [idents, setIdents] = useState({});
  const [atributos, setAtributos] = useState({});
  const [revision, setRevision] = useState({});
  const [acepta, setAcepta] = useState(false);
  const [fotos, setFotos] = useState([]);
  const [guardando, setGuardando] = useState(false);
  const set = (campo, valor) => setF((prev) => ({ ...prev, [campo]: valor }));

  useEffect(() => {
    api.get('/trade-in/opciones')
      .then((r) => setOp(r.data.data))
      .catch((e) => { toast.error(e.response?.data?.mensaje || 'No se pudo abrir el trade-in'); navigate('/equipos/trade-in'); });
  }, [navigate]);

  const producto = useMemo(() => op?.productos?.find((p) => String(p.id) === String(f.productoId)) || null, [op, f.productoId]);
  const tipo = useMemo(() => op?.tipos?.find((t) => t.id === producto?.equipoTipoId) || null, [op, producto]);
  const defsIdent = Array.isArray(tipo?.identificadores) && tipo.identificadores.length ? tipo.identificadores : IDENT_GENERICO;
  const defsAttr = Array.isArray(tipo?.atributos) ? tipo.atributos : [];
  const conImei = defsIdent.some((d) => d.validacion === 'imei');

  const consumidorFinal = cliente?.identificacion === '9999999999999';
  const faltanRevision = (op?.revision || []).filter((r) => !revision[r.clave]);
  const cuentaActiva = revision.cuentaLiberada === 'FALLA';

  const guardar = async () => {
    if (!cliente) return toast.error('Elija quién entrega el equipo');
    if (consumidorFinal) return toast.error('El trade-in exige la cédula, RUC o pasaporte de quien entrega el equipo');
    if (!producto) return toast.error('Elija el producto con el que entra al stock');
    const imeiMal = defsIdent.find((d) => d.validacion === 'imei' && idents[d.clave] && !imeiValido(idents[d.clave]));
    if (imeiMal) return toast.error(`${imeiMal.etiqueta} no es válido: revise que esté bien digitado`);
    if (faltanRevision.length) return toast.error(`Revisión: falta "${faltanRevision[0].etiqueta}"`);
    if (cuentaActiva) return toast.error('Con la cuenta iCloud / Google activa no se puede recibir el equipo');
    if (!(Number(f.valorAcordado) > 0)) return toast.error('Indique el valor acordado');
    if (!acepta) return toast.error('Quien entrega el equipo debe aceptar la declaración de procedencia');
    setGuardando(true);
    try {
      const r = await api.post('/trade-in', {
        clienteId: cliente.id,
        productoId: producto.id,
        identificadores: idents,
        atributos,
        marca: f.marca, modelo: f.modelo, grado: f.grado || undefined,
        valorAcordado: f.valorAcordado,
        precioSugerido: f.precioSugerido,
        destino: f.destino,
        revision,
        verificacion: { resultado: f.resultado, fuente: f.fuente, referencia: f.referencia },
        declaracion: { aceptada: true },
        observaciones: f.observaciones,
      });
      const { id } = r.data.data;
      if (fotos.length) {
        const n = await subirFotosTradeIn(id, fotos);
        if (n < fotos.length) toast.error(`Se subieron ${n} de ${fotos.length} fotos; agréguelas de nuevo en el trade-in`);
      }
      toast.success(r.data.mensaje || 'Trade-in registrado');
      navigate(`/equipos/trade-in/${id}`);
    } catch (e) {
      toast.error(e.response?.data?.mensaje || 'No se pudo registrar el trade-in');
    } finally {
      setGuardando(false);
    }
  };

  if (!op) return <div className="eqp-page"><div className="eqp-vacio">Cargando…</div></div>;

  return (
    <div className="eqp-page">
      <div className="eqp-header">
        <div>
          <button type="button" className="btn-secondary" onClick={() => navigate('/equipos/trade-in')} style={{ marginBottom: 8 }}>← Trade-in</button>
          <h1>Recibir equipo usado (trade-in)</h1>
          <p className="eqp-muted">El equipo entra al stock como usado y el cliente queda con el valor a favor para su compra.</p>
        </div>
      </div>

      <div className="eqp-card">
        <h2>1. Quién entrega el equipo</h2>
        <BuscadorCliente cliente={cliente} onElegir={setCliente} />
        {consumidorFinal && <div className="eqp-aviso" style={{ marginTop: 8 }}>Registre al cliente con su cédula, RUC o pasaporte: hay que identificar a quien entrega el equipo.</div>}
      </div>

      <div className="eqp-card">
        <h2>2. Equipo</h2>
        <div className="eqp-grid">
          <label className="eqp-campo"><span>Entra al stock como (producto)</span>
            <select value={f.productoId} onChange={(e) => { set('productoId', e.target.value); setIdents({}); setAtributos({}); }}>
              <option value="">— Elegir —</option>
              {op.productos.map((p) => <option key={p.id} value={p.id}>{p.codigoPrincipal} — {p.nombre}</option>)}
            </select>
            <small>Conviene un producto propio para usados (p. ej. "iPhone 12 usado"), aparte del nuevo.</small>
          </label>
          <label className="eqp-campo"><span>Marca</span>
            <input list="tradein-marcas" value={f.marca} onChange={(e) => set('marca', e.target.value)} />
            <datalist id="tradein-marcas">{MARCAS_BASE.map((m) => <option key={m} value={m} />)}</datalist>
          </label>
          <label className="eqp-campo"><span>Modelo</span>
            <input value={f.modelo} placeholder={producto?.nombre || ''} onChange={(e) => set('modelo', e.target.value)} />
          </label>
          {producto && defsIdent.map((d) => {
            const v = idents[d.clave] || '';
            const mal = d.validacion === 'imei' && v && !imeiValido(v);
            return (
              <label className="eqp-campo" key={d.clave}><span>{d.etiqueta}{d.obligatorio ? ' *' : ''}</span>
                <input className="eqp-mono" value={v} inputMode={d.validacion === 'imei' ? 'numeric' : undefined}
                  onChange={(e) => setIdents({ ...idents, [d.clave]: e.target.value })} />
                {mal && <small className="eqp-error">IMEI no válido (15 dígitos con dígito verificador)</small>}
              </label>
            );
          })}
          {producto && defsAttr.map((a) => (
            <label className="eqp-campo" key={a.clave}><span>{a.etiqueta}</span>
              {a.tipo === 'opciones' ? (
                <select value={atributos[a.clave] || ''} onChange={(e) => setAtributos({ ...atributos, [a.clave]: e.target.value })}>
                  <option value="">—</option>
                  {(a.opciones || []).map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              ) : (
                <input value={atributos[a.clave] || ''} onChange={(e) => setAtributos({ ...atributos, [a.clave]: e.target.value })} />
              )}
            </label>
          ))}
          <label className="eqp-campo"><span>Grado (estado estético)</span>
            <select value={f.grado} onChange={(e) => set('grado', e.target.value)}>
              <option value="">—</option><option value="A">A — como nuevo</option><option value="B">B — detalles leves</option><option value="C">C — desgaste visible</option>
            </select>
          </label>
        </div>
      </div>

      <div className="eqp-card">
        <h2>3. Revisión</h2>
        <table className="eqp-tabla">
          <tbody>
            {op.revision.map((r) => (
              <tr key={r.clave}>
                <td>{r.etiqueta}{r.critico ? ' *' : ''}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {Object.entries(RESPUESTAS_REVISION).map(([k, l]) => (
                    <label key={k} style={{ marginRight: 12, cursor: 'pointer' }}>
                      <input type="radio" name={`rev-${r.clave}`} checked={revision[r.clave] === k} onChange={() => setRevision({ ...revision, [r.clave]: k })} /> {l}
                    </label>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="eqp-fila" style={{ marginTop: 8 }}>
          <button type="button" className="btn-secondary" onClick={() => setRevision(Object.fromEntries(op.revision.map((r) => [r.clave, 'OK'])))}>Marcar todo "Bien"</button>
        </div>
        {cuentaActiva && <div className="eqp-aviso" style={{ marginTop: 8 }}>Con la cuenta iCloud / Google activa no se puede recibir: pida al cliente que la cierre y desvincule el equipo.</div>}
        <label className="eqp-campo" style={{ marginTop: 10 }}><span>Observaciones de la revisión</span>
          <textarea rows={2} value={f.observaciones} onChange={(e) => set('observaciones', e.target.value)} placeholder="Rayones, golpes, salud de la batería…" />
        </label>
      </div>

      <div className="eqp-card">
        <h2>4. Consulta de IMEI bloqueado</h2>
        <p className="eqp-muted" style={{ marginTop: 0 }}>Consulte el IMEI en la lista de equipos reportados como robados, perdidos o bloqueados antes de recibirlo. Si figura como reportado, no reciba el equipo.</p>
        <div className="eqp-grid">
          <label className="eqp-campo"><span>Resultado</span>
            <select value={f.resultado} onChange={(e) => set('resultado', e.target.value)}>
              <option value="LIMPIO">No está reportado</option>
              {!conImei && <option value="NO_APLICA">No aplica (equipo sin IMEI)</option>}
              <option value="REPORTADO">Está reportado (no recibir)</option>
            </select>
          </label>
          <label className="eqp-campo"><span>Dónde se consultó</span>
            <input value={f.fuente} onChange={(e) => set('fuente', e.target.value)} />
          </label>
          <label className="eqp-campo"><span>Referencia (opcional)</span>
            <input value={f.referencia} onChange={(e) => set('referencia', e.target.value)} placeholder="Captura, código de consulta…" />
          </label>
        </div>
        {f.resultado === 'REPORTADO' && <div className="eqp-aviso" style={{ marginTop: 8 }}>El equipo está reportado: no se puede recibir.</div>}
      </div>

      <div className="eqp-card">
        <h2>5. Valor y destino</h2>
        <div className="eqp-grid">
          <label className="eqp-campo"><span>Valor acordado ($) *</span>
            <input type="number" min="0" step="0.01" value={f.valorAcordado} onChange={(e) => set('valorAcordado', e.target.value)} />
            <small>Es el costo del equipo en el stock y el saldo a favor del cliente.</small>
          </label>
          <label className="eqp-campo"><span>Precio de venta sugerido ($)</span>
            <input type="number" min="0" step="0.01" value={f.precioSugerido} onChange={(e) => set('precioSugerido', e.target.value)} />
          </label>
          <label className="eqp-campo"><span>Destino</span>
            <select value={f.destino} onChange={(e) => set('destino', e.target.value)}>
              <option value="STOCK">Stock para la venta</option>
              <option value="REACONDICIONAMIENTO">Reacondicionamiento (no se vende hasta terminar)</option>
            </select>
          </label>
        </div>
      </div>

      <div className="eqp-card">
        <h2>6. Declaración y fotos</h2>
        <div className="eqp-aviso info" style={{ whiteSpace: 'pre-line' }}>{op.textoDeclaracion}</div>
        <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', cursor: 'pointer', margin: '8px 0 14px' }}>
          <input type="checkbox" checked={acepta} onChange={(e) => setAcepta(e.target.checked)} />
          <span>{cliente ? `${cliente.razonSocial} (${cliente.identificacion})` : 'Quien entrega el equipo'} acepta esta declaración. Firmará el acta impresa.</span>
        </label>
        <FotosPendientes archivos={fotos} onChange={setFotos} nota="Se suben al registrar el trade-in: el equipo, el IMEI en pantalla (*#06#) y los detalles." />
      </div>

      <div className="eqp-fila" style={{ justifyContent: 'flex-end' }}>
        <button type="button" className="btn-secondary" onClick={() => navigate('/equipos/trade-in')}>Cancelar</button>
        <AccionEscritura type="button" className="btn-primary" disabled={guardando || f.resultado === 'REPORTADO' || cuentaActiva} onClick={guardar}>
          {guardando ? 'Guardando…' : 'Registrar trade-in'}
        </AccionEscritura>
      </div>
    </div>
  );
}
