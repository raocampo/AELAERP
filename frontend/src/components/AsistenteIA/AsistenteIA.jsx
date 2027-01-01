import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../services/api';
import './AsistenteIA.css';
import MenuSecciones from '../Layout/MenuSecciones';

// Conecta AELA con asistentes de IA (Claude, ChatGPT, Cursor…) por MCP.
// Cada usuario crea sus claves; el asistente solo puede CONSULTAR, con los
// mismos permisos del rol de quien creó la clave.

const HERRAMIENTAS = [
  ['📊', 'Resumen de ventas', 'Ventas, IVA, formas de cobro, notas de crédito y mejores clientes del período.'],
  ['🧾', 'Facturas y su estado', 'Listar facturas y ver si están autorizadas, rechazadas (con el error del SRI), enviadas por correo o cobradas.'],
  ['👥', 'Clientes y cartera', 'Buscar clientes, saldo pendiente y estado de cuenta; quién debe más.'],
  ['📦', 'Productos e inventario', 'Precios, códigos de barras, existencias y productos con stock bajo para reponer.'],
  ['🛒', 'Compras y declaración', 'Totales de compras, IVA pagado, cuáles cuentan en la declaración y cuáles esperan el check del contador.'],
];

const EJEMPLOS = [
  '¿Cuánto vendí este mes y cuánto IVA cobré?',
  '¿Qué facturas fueron rechazadas por el SRI y por qué?',
  '¿Quiénes me deben más y cuánto?',
  '¿Qué productos tengo que reponer esta semana?',
  '¿Qué compras de noviembre esperan el check del contador y cuánto IVA estoy dejando de usar?',
];

const ACCIONES = [
  ['📝', 'Preparar proformas', 'Arma una cotización con productos del catálogo o líneas libres. Queda en borrador para editarla, enviarla o facturarla.'],
  ['💵', 'Registrar cobros', 'Registra un abono o el pago total de una factura (efectivo, transferencia o tarjeta) con su recibo y asiento contable.'],
  ['📧', 'Enviar proformas por correo', 'Envía una proforma con su PDF al correo del cliente o a otro que indique (también al crearla).'],
  ['✅', 'Aprobar compras para la declaración', 'El check del contador por proveedor o por fechas: las compras a cédula pasan a contar en el F104/F101.'],
  ['🧾', 'Facturar una proforma', 'Emite la factura electrónica real (va al SRI) desde una proforma: muestra ambiente, totales, forma de pago, stock y correo antes de confirmar.'],
];

const EJEMPLOS_ACCION = [
  'Hazme una proforma para el cliente 1712345678 con 3 cajas de leche y 2 de arroz, válida 10 días, y envíasela por correo.',
  'Registra que María pagó $50 por transferencia al Pichincha de la factura 1234.',
  'Reenvía la proforma 12 a compras@cliente.com.',
  'Aprueba para la declaración las compras de noviembre de la Ferretería El Clavo.',
  'Factura la proforma 12; me paga por transferencia al Pichincha.',
];

const TIPO_OP = {
  PROFORMA: '📝 Proforma',
  COBRO: '💵 Cobro',
  ENVIO_PROFORMA: '📧 Envío de proforma',
  APROBAR_COMPRAS: '✅ Aprobar compras',
  FACTURA_PROFORMA: '🧾 Factura desde proforma',
};

function detalleOperacion(tipo, r = {}) {
  if (tipo === 'PROFORMA') return `${r.cliente || ''} · $${r.total ?? ''}${r.seEnviaraA ? ` · enviar a ${r.seEnviaraA}` : ''}`;
  if (tipo === 'COBRO') return `${r.factura || ''} · $${r.monto ?? ''} (${r.metodo || ''})`;
  if (tipo === 'ENVIO_PROFORMA') return `${r.proforma || ''} → ${r.destinatario || ''}`;
  if (tipo === 'APROBAR_COMPRAS') return `${r.facturas ?? ''} factura(s) · $${r.total ?? ''} · IVA $${r.ivaQueSeVaAUsar ?? ''} (${r.periodo || ''})`;
  if (tipo === 'FACTURA_PROFORMA') return `${r.proforma || ''} · ${r.cliente || ''} · $${r.total ?? ''} (${r.formaPago || ''})`;
  return r.accion || '';
}

const ESTADO_OP = {
  PENDIENTE: ['⏳', 'Esperando confirmación'],
  EJECUTANDO: ['⚙️', 'Ejecutando'],
  CONFIRMADA: ['✅', 'Confirmada'],
  CANCELADA: ['🚫', 'Cancelada'],
  FALLIDA: ['⚠️', 'No se completó'],
  VENCIDA: ['⌛', 'Venció sin confirmar'],
};

const CLIENTES = [
  { id: 'claude-code', label: 'Claude Code' },
  { id: 'claude-desktop', label: 'Claude Desktop' },
  { id: 'cursor', label: 'Cursor / VS Code' },
];

function configuracion(cliente, url, clave) {
  const k = clave || '<TU_CLAVE>';
  if (cliente === 'claude-code') {
    return `claude mcp add --transport http aela ${url} --header "Authorization: Bearer ${k}"`;
  }
  if (cliente === 'claude-desktop') {
    return JSON.stringify({
      mcpServers: {
        aela: {
          command: 'npx',
          args: ['-y', 'mcp-remote', url, '--header', 'Authorization:${AELA_CLAVE}'],
          env: { AELA_CLAVE: `Bearer ${k}` },
        },
      },
    }, null, 2);
  }
  return JSON.stringify({ mcpServers: { aela: { url, headers: { Authorization: `Bearer ${k}` } } } }, null, 2);
}

const fecha = (v) => (v ? new Date(v).toLocaleString('es-EC', { dateStyle: 'medium', timeStyle: 'short' }) : '—');

async function copiar(texto, aviso = 'Copiado') {
  try {
    await navigator.clipboard.writeText(texto);
    toast.success(aviso);
  } catch {
    toast.error('No se pudo copiar: seleccione el texto y cópielo a mano');
  }
}

export default function AsistenteIA() {
  const [claves, setClaves] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [nombre, setNombre] = useState('');
  const [creando, setCreando] = useState(false);
  const [nueva, setNueva] = useState(null); // { token, nombre } — solo se muestra una vez
  const [cliente, setCliente] = useState('claude-code');
  const [permiteAcciones, setPermiteAcciones] = useState(false);
  const [operaciones, setOperaciones] = useState([]);

  const urlMcp = `${String(api.defaults.baseURL || '').replace(/\/$/, '')}/mcp`;

  const cargar = useCallback(async () => {
    try {
      const { data } = await api.get('/mcp/claves');
      setClaves(data.data || []);
      const ops = await api.get('/mcp/operaciones');
      setOperaciones(ops.data.data || []);
    } catch (e) {
      toast.error(e.response?.data?.mensaje || 'No se pudieron cargar las claves');
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => { cargar(); }, [cargar]);

  const crear = async (e) => {
    e.preventDefault();
    setCreando(true);
    try {
      const { data } = await api.post('/mcp/claves', { nombre: nombre.trim() || 'Asistente IA', permiteAcciones });
      setNueva(data.data);
      setNombre('');
      setPermiteAcciones(false);
      cargar();
    } catch (err) {
      toast.error(err.response?.data?.mensaje || 'No se pudo crear la clave');
    } finally {
      setCreando(false);
    }
  };

  const revocar = async (c) => {
    if (!window.confirm(`¿Revocar la clave "${c.nombre}"? El asistente que la use dejará de tener acceso de inmediato.`)) return;
    try {
      const { data } = await api.delete(`/mcp/claves/${c.id}`);
      toast.success(data.mensaje || 'Clave revocada');
      if (nueva && c.id === nueva.id) setNueva(null);
      cargar();
    } catch (err) {
      toast.error(err.response?.data?.mensaje || 'No se pudo revocar');
    }
  };

  const config = configuracion(cliente, urlMcp, nueva?.token);

  return (
    <div className="ia-page">
      <header className="ia-header">
        <h1>🤖 Asistente IA</h1>
        <p>
          Conecte AELA con su asistente de inteligencia artificial (Claude, ChatGPT, Cursor u otro compatible con
          <strong> MCP</strong>) y pregúntale por tus ventas, cobros, inventario o compras en lenguaje natural.
        </p>
        <div className="ia-seguridad">
          🔒 <strong>Usted tiene el control:</strong> por defecto la clave es de <strong>solo lectura</strong>. Si activas
          las acciones, el asistente puede <em>preparar</em> proformas, cobros, envíos por correo y aprobaciones de
          compras, pero nada se ejecuta hasta que usted lo confirma en la conversación. Nunca puede emitir ni anular facturas. Ve y hace solo lo que su rol permite, en la empresa
          activa al crear la clave, y puede revocarla cuando quiera.
        </div>
      </header>

      <section className="ia-card">
        <h2>1. Cree su clave</h2>
        <form className="ia-crear" onSubmit={crear}>
          <input value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={80}
            placeholder="Nombre para reconocerla (ej. Claude en mi laptop)" />
          <AccionEscritura type="submit" className="btn-primary" disabled={creando}>{creando ? 'Creando…' : '🔑 Crear clave'}</AccionEscritura>
        </form>
        <label className={`ia-permiso ${permiteAcciones ? 'activo' : ''}`}>
          <input type="checkbox" checked={permiteAcciones} onChange={(e) => setPermiteAcciones(e.target.checked)} />
          <span>
            <strong>Permitir acciones con confirmación</strong> — el asistente podrá preparar proformas, registrar cobros, enviar proformas por correo y aprobar compras para la declaración.
            Antes de hacer algo le mostrará el resumen y esperará su “sí”.
          </span>
        </label>

        {nueva && (
          <div className="ia-nueva">
            <div className="ia-nueva-titulo">✅ Clave "{nueva.nombre}" creada ({nueva.permiteAcciones ? 'consultas + acciones con confirmación' : 'solo lectura'}). Cópiala ahora: <strong>no se volverá a mostrar</strong>.</div>
            <div className="ia-codigo-linea">
              <code>{nueva.token}</code>
              <button type="button" className="btn-secondary" onClick={() => copiar(nueva.token, 'Clave copiada')}>Copiar</button>
            </div>
            <small>Trátala como una contraseña: quien la tenga puede consultar los datos de su empresa.</small>
          </div>
        )}
      </section>

      <section className="ia-card">
        <h2>2. Configure su asistente</h2>
        <div className="ia-codigo-linea">
          <span>Dirección del servidor:</span>
          <code>{urlMcp}</code>
          <button type="button" className="btn-secondary" onClick={() => copiar(urlMcp, 'Dirección copiada')}>Copiar</button>
        </div>
        <MenuSecciones>
          <div className="ia-tabs" role="tablist">
            {CLIENTES.map((c) => (
              <button key={c.id} type="button" role="tab" aria-selected={cliente === c.id}
                className={`ia-tab ${cliente === c.id ? 'activo' : ''}`} onClick={() => setCliente(c.id)}>
                {c.label}
              </button>
            ))}
          </div>
        </MenuSecciones>
        <p className="ia-ayuda">
          {cliente === 'claude-code' && 'Ejecuta este comando en la terminal (una sola vez).'}
          {cliente === 'claude-desktop' && 'En Claude Desktop: Configuración → Desarrollador → Editar configuración, y agrega esto a claude_desktop_config.json (requiere Node.js). Reinicie Claude.'}
          {cliente === 'cursor' && 'Agregue esto en .cursor/mcp.json (Cursor) o en la configuración MCP de su editor/cliente que acepte servidores por URL con encabezados.'}
          {!nueva && ' Reemplaza <TU_CLAVE> por la clave que creó.'}
        </p>
        <pre className="ia-config">{config}</pre>
        <button type="button" className="btn-secondary" onClick={() => copiar(config, 'Configuración copiada')}>📋 Copiar configuración</button>
      </section>

      <section className="ia-card">
        <h2>3. Pregunte</h2>
        <ul className="ia-ejemplos">
          {EJEMPLOS.map((e) => <li key={e}>“{e}”</li>)}
        </ul>
        <div className="ia-herramientas">
          {HERRAMIENTAS.map(([icono, titulo, desc]) => (
            <div key={titulo} className="ia-herramienta">
              <span className="ia-herramienta-icono">{icono}</span>
              <div><strong>{titulo}</strong><p>{desc}</p></div>
            </div>
          ))}
        </div>
        <h3 className="ia-subtitulo">Con una clave que permite acciones</h3>
        <ul className="ia-ejemplos">
          {EJEMPLOS_ACCION.map((e) => <li key={e}>“{e}”</li>)}
        </ul>
        <div className="ia-herramientas">
          {ACCIONES.map(([icono, titulo, desc]) => (
            <div key={titulo} className="ia-herramienta accion">
              <span className="ia-herramienta-icono">{icono}</span>
              <div><strong>{titulo}</strong><p>{desc}</p></div>
            </div>
          ))}
        </div>
        <ol className="ia-pasos">
          <li>El asistente <strong>prepara</strong> la operación y le muestra el resumen (cliente, líneas, totales o factura, monto y saldo).</li>
          <li>Usted responde <strong>“sí”</strong> (o pide cambios). Sin su confirmación no se crea nada; el código vence en 15 minutos.</li>
          <li>Se ejecuta <strong>una sola vez</strong>, con la misma lógica de AELA, y queda en la auditoría y en el historial de abajo.</li>
        </ol>
      </section>

      {operaciones.length > 0 && (
        <section className="ia-card">
          <h2>Acciones del asistente</h2>
          <table className="ia-tabla">
            <thead><tr><th>Fecha</th><th>Operación</th><th>Detalle</th><th>Estado</th><th>Clave</th></tr></thead>
            <tbody>
              {operaciones.map((o) => {
                const [icono, etiqueta] = ESTADO_OP[o.estado] || ['•', o.estado];
                const detalle = detalleOperacion(o.tipo, o.resumen || {});
                return (
                  <tr key={o.id}>
                    <td>{fecha(o.creadoEn)}</td>
                    <td>{TIPO_OP[o.tipo] || o.tipo} <code>{o.codigo}</code></td>
                    <td>{detalle}{o.resultado?.mensaje ? <div className="ia-op-resultado">{o.resultado.mensaje}</div> : null}{o.error ? <div className="ia-op-error">{o.error}</div> : null}</td>
                    <td><span className={`ia-op-estado ${String(o.estado).toLowerCase()}`}>{icono} {etiqueta}</span></td>
                    <td>{o.clave}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}

      <section className="ia-card">
        <h2>Mis claves activas</h2>
        {cargando ? <p>Cargando…</p> : claves.length === 0 ? (
          <p className="ia-vacio">Todavía no tiene claves. Cree una arriba para conectar su asistente.</p>
        ) : (
          <table className="ia-tabla">
            <thead><tr><th>Nombre</th><th>Clave</th><th>Alcance</th><th>Creada</th><th>Último uso</th><th>Consultas</th><th /></tr></thead>
            <tbody>
              {claves.map((c) => (
                <tr key={c.id}>
                  <td>{c.nombre}</td>
                  <td><code>…{c.pista}</code></td>
                  <td>{c.permiteAcciones
                    ? <span className="ia-badge accion">✍️ Acciones con confirmación</span>
                    : <span className="ia-badge lectura">👁 Solo lectura</span>}</td>
                  <td>{fecha(c.creadoEn)}</td>
                  <td>{fecha(c.ultimoUso)}</td>
                  <td>{c.usos}</td>
                  <td><button type="button" className="btn-secondary ia-revocar" onClick={() => revocar(c)}>Revocar</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
