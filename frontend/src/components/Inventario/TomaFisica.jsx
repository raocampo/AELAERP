import { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../services/api';
import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
import BotonEscaner from '../shared/BotonEscaner';
import { useAuth } from '../../context/useAuth';
import './TomaFisica.css';

const URL = '/inventario/tomas';
const mensaje = (e, porDefecto) => e.response?.data?.mensaje || porDefecto;
const dinero = (n) => `$${Number(n || 0).toFixed(2)}`;
const fecha = (v) => new Date(v).toLocaleDateString('es-EC');
const ESTADOS = { ABIERTA: 'Abierta', APLICADA: 'Aplicada', ANULADA: 'Anulada' };
const VISIBLES = 60;

function Conteo({ item, onGuardar }) {
  const inicial = item.contado ?? '';
  const [valor, setValor] = useState(inicial);
  const guardar = () => { if (String(valor) !== String(inicial)) onGuardar(item, valor); };
  return (
    <input type="number" inputMode="decimal" min="0" step="0.001" aria-label={`Cantidad contada de ${item.nombre}`} value={valor}
      onChange={(e) => setValor(e.target.value)} onBlur={guardar} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
  );
}

export default function TomaFisica() {
  const { sistema } = useAuth();
  const disponible = sistema?.planBasico === false;
  const [tomas, setTomas] = useState([]);
  const [sucursales, setSucursales] = useState([]);
  const [sucursalId, setSucursalId] = useState('');
  const [toma, setToma] = useState(null);
  const [revision, setRevision] = useState(false);
  const [busqueda, setBusqueda] = useState('');
  const [soloPendientes, setSoloPendientes] = useState(false);
  const [codigo, setCodigo] = useState('');
  const [plan, setPlan] = useState(null);
  const [cuentas, setCuentas] = useState({});
  const [ocupado, setOcupado] = useState(false);
  const guardando = useRef(Promise.resolve()); // conteos aún sin confirmar

  const cargar = useCallback(() => api.get(URL).then(({ data }) => { setTomas(data.data); setSucursales(data.sucursales || []); })
    .catch((e) => toast.error(mensaje(e, 'No se pudieron cargar las tomas.'))), []);
  useEffect(() => { if (disponible) cargar(); }, [cargar, disponible]);

  const abrir = async (id, conRevision = false) => {
    try {
      await guardando.current;
      const { data } = await api.get(`${URL}/${id}`, { params: conRevision ? { revision: 1 } : {} });
      setToma(data.data);
      setRevision(conRevision);
      if (conRevision && data.data.estado === 'ABIERTA' && sistema?.contabilidadHabilitada) {
        const r = await api.get(`${URL}/${id}/cuentas`);
        setPlan(r.data.data.cuentas);
        setCuentas((c) => ({ inventarioId: r.data.data.sugeridas.inventario?.id || '', faltanteId: r.data.data.sugeridas.gasto?.id || '', sobranteId: '', ...c }));
      }
    } catch (e) { toast.error(mensaje(e, 'No se pudo abrir la toma.')); }
  };
  const volver = () => { setToma(null); setBusqueda(''); setCuentas({}); cargar(); };

  const accion = async (fn, porDefecto) => {
    setOcupado(true);
    try { await fn(); } catch (e) { toast.error(mensaje(e, porDefecto)); } finally { setOcupado(false); }
  };
  const crear = () => accion(async () => {
    const { data } = await api.post(URL, { sucursalId: sucursalId || undefined });
    await abrir(data.data.id);
  }, 'No se pudo crear la toma.');

  const enviar = async (cuerpo) => {
    try {
      const { data } = await api.put(`${URL}/${toma.id}/conteo`, cuerpo);
      setToma((t) => ({ ...t, items: t.items.map((i) => (i.id === data.data.id ? { ...i, contado: data.data.contado } : i)) }));
      return data.data;
    } catch (e) { toast.error(mensaje(e, 'No se guardó el conteo. Vuelva a escribirlo.')); return null; }
  };
  const anotar = (cuerpo) => {
    const envio = enviar(cuerpo);
    guardando.current = Promise.all([guardando.current, envio]);
    return envio;
  };
  const leer = async (valor) => {
    const limpio = String(valor || '').trim();
    if (!limpio) return;
    setCodigo('');
    const item = await anotar({ codigo: limpio, sumar: 1 });
    if (item) toast.success(`${item.nombre}: ${item.contado}`);
  };

  const aplicar = () => {
    if (!window.confirm('Se ajustará el inventario de los productos contados. Esta acción no se puede deshacer. ¿Continuar?')) return;
    accion(async () => {
      const { data } = await api.post(`${URL}/${toma.id}/aplicar`, cuentas);
      toast.success(`Inventario ajustado: ${data.data.ajustados} producto(s).${data.data.asiento ? ` Asiento ${data.data.asiento}.` : ''}`);
      await abrir(toma.id, true);
    }, 'No se pudo aplicar la toma.');
  };
  const anular = () => {
    if (!window.confirm('Se descartará esta toma sin cambiar el inventario. ¿Continuar?')) return;
    accion(async () => { await api.post(`${URL}/${toma.id}/anular`); volver(); }, 'No se pudo anular.');
  };

  if (!disponible) return <div className="toma-fisica"><p>La toma física no está incluida en su plan.</p></div>;

  if (!toma) {
    return (
      <div className="toma-fisica">
        <h1>Toma física de inventario</h1>
        <p>Cuente lo que hay en percha y bodega; AELA compara con el sistema y ajusta solo lo contado.</p>
        <div className="toma-card toma-barra">
          {sucursales.length > 0 && (
            <select aria-label="Sucursal" value={sucursalId} onChange={(e) => setSucursalId(e.target.value)}>
              <option value="">Elija la sucursal</option>
              {sucursales.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
            </select>
          )}
          <AccionEscritura type="button" className="btn-primary" disabled={ocupado} onClick={crear}>Nueva toma</AccionEscritura>
        </div>
        {tomas.map((t) => (
          <button key={t.id} type="button" className="toma-card toma-fila" onClick={() => abrir(t.id, t.estado !== 'ABIERTA')}>
            <strong>{t.numero}</strong>
            <span>{fecha(t.createdAt)}{t.sucursal ? ` · ${t.sucursal.nombre}` : ''} · {t._count.items} productos</span>
            <span className={`toma-estado ${t.estado.toLowerCase()}`}>{ESTADOS[t.estado]}</span>
          </button>
        ))}
        {tomas.length === 0 && <p>Todavía no hay tomas.</p>}
      </div>
    );
  }

  const contados = toma.items.filter((i) => i.contado !== null);
  const texto = busqueda.trim().toLowerCase();
  const filtrados = toma.items.filter((i) => (!soloPendientes || i.contado === null)
    && (!texto || `${i.codigo} ${i.codigoAuxiliar || ''} ${i.nombre}`.toLowerCase().includes(texto)));
  const diferencias = revision ? toma.items.filter((i) => i.diferencia) : [];
  const abierta = toma.estado === 'ABIERTA';
  const selector = (campo, etiqueta) => (
    <label>{etiqueta}
      <select value={cuentas[campo] || ''} onChange={(e) => setCuentas((c) => ({ ...c, [campo]: e.target.value }))}>
        <option value="">Seleccione la cuenta</option>
        {(plan || []).map((c) => <option key={c.id} value={c.id}>{c.codigo} · {c.nombre}</option>)}
      </select>
    </label>
  );

  return (
    <div className="toma-fisica">
      <div className="toma-barra">
        <button type="button" className="btn-secondary" onClick={volver}>← Tomas</button>
        <h1>{toma.numero} <span className={`toma-estado ${toma.estado.toLowerCase()}`}>{ESTADOS[toma.estado]}</span></h1>
      </div>
      <p>Contados {contados.length} de {toma.items.length} productos{toma.sucursal ? ` en ${toma.sucursal.nombre}` : ''}.</p>
      {abierta && (
        <div className="toma-barra">
          <button type="button" className={revision ? 'btn-secondary' : 'btn-primary'} onClick={() => abrir(toma.id)}>Contar</button>
          <button type="button" className={revision ? 'btn-primary' : 'btn-secondary'} onClick={() => abrir(toma.id, true)}>Revisar diferencias</button>
        </div>
      )}

      {!revision && (
        <>
          <form className="toma-card toma-barra" onSubmit={(e) => { e.preventDefault(); leer(codigo); }}>
            <input value={codigo} onChange={(e) => setCodigo(e.target.value)} placeholder="Código de barras (suma 1)" aria-label="Código de barras" />
            <button type="submit" className="btn-secondary">Sumar</button>
            <BotonEscaner onCodigo={leer} titulo="Contar con la cámara" />
          </form>
          <div className="toma-barra">
            <input value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Buscar por código o nombre" aria-label="Buscar producto" />
            <label className="toma-check"><input type="checkbox" checked={soloPendientes} onChange={(e) => setSoloPendientes(e.target.checked)} /> Solo sin contar</label>
          </div>
          {filtrados.slice(0, VISIBLES).map((i) => (
            <div key={`${i.id}-${i.contado}`} className="toma-card toma-item">
              <span><strong>{i.nombre}</strong><small>{i.codigo}</small></span>
              <Conteo item={i} onGuardar={(item, valor) => anotar({ itemId: item.id, contado: valor })} />
            </div>
          ))}
          {filtrados.length > VISIBLES && <p>Se muestran {VISIBLES} de {filtrados.length}. Use la búsqueda para ver los demás.</p>}
        </>
      )}

      {revision && (
        <>
          <div className="toma-card toma-totales">
            <span>Faltante al costo<strong className="menos">{dinero(abierta ? toma.valores?.faltante : toma.totalFaltante)}</strong></span>
            <span>Sobrante al costo<strong className="mas">{dinero(abierta ? toma.valores?.sobrante : toma.totalSobrante)}</strong></span>
          </div>
          {diferencias.map((i) => (
            <div key={i.id} className="toma-card toma-item">
              <span><strong>{i.nombre}</strong><small>Sistema {i.esperado} · contado {i.contado}</small></span>
              <strong className={i.diferencia < 0 ? 'menos' : 'mas'}>{i.diferencia > 0 ? '+' : ''}{i.diferencia}</strong>
            </div>
          ))}
          {diferencias.length === 0 && <p>Lo contado coincide con el sistema.</p>}
          {abierta && (
            <div className="toma-card toma-cierre">
              <p>Lo que no se contó queda como está. El faltante no es deducible por sí solo: para deducirlo, regístrelo como baja con su declaración.</p>
              {sistema?.contabilidadHabilitada && (
                <>
                  {selector('inventarioId', 'Cuenta de inventario')}
                  {toma.valores?.faltante > 0 && selector('faltanteId', 'Cuenta de faltantes')}
                  {toma.valores?.sobrante > 0 && selector('sobranteId', 'Cuenta de sobrantes (confirme con su contador)')}
                </>
              )}
              <div className="toma-barra">
                <AccionEscritura type="button" className="btn-primary" disabled={ocupado || contados.length === 0} onClick={aplicar}>Aplicar ajuste</AccionEscritura>
                <AccionEscritura type="button" className="btn-secondary" disabled={ocupado} onClick={anular}>Anular toma</AccionEscritura>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
