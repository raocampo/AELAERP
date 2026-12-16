import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../services/api';
import './AsistenteIA.css';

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
    toast.error('No se pudo copiar: selecciona el texto y cópialo a mano');
  }
}

export default function AsistenteIA() {
  const [claves, setClaves] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [nombre, setNombre] = useState('');
  const [creando, setCreando] = useState(false);
  const [nueva, setNueva] = useState(null); // { token, nombre } — solo se muestra una vez
  const [cliente, setCliente] = useState('claude-code');

  const urlMcp = `${String(api.defaults.baseURL || '').replace(/\/$/, '')}/mcp`;

  const cargar = useCallback(async () => {
    try {
      const { data } = await api.get('/mcp/claves');
      setClaves(data.data || []);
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
      const { data } = await api.post('/mcp/claves', { nombre: nombre.trim() || 'Asistente IA' });
      setNueva(data.data);
      setNombre('');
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
          Conecta AELA con tu asistente de inteligencia artificial (Claude, ChatGPT, Cursor u otro compatible con
          <strong> MCP</strong>) y pregúntale por tus ventas, cobros, inventario o compras en lenguaje natural.
        </p>
        <div className="ia-seguridad">
          🔒 <strong>Solo lectura:</strong> el asistente no puede emitir, anular ni modificar nada. Ve únicamente lo que
          tu usuario puede ver según su rol, en la empresa activa al crear la clave. Puedes revocar la clave cuando quieras.
        </div>
      </header>

      <section className="ia-card">
        <h2>1. Crea tu clave</h2>
        <form className="ia-crear" onSubmit={crear}>
          <input value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={80}
            placeholder="Nombre para reconocerla (ej. Claude en mi laptop)" />
          <button type="submit" className="btn-primary" disabled={creando}>{creando ? 'Creando…' : '🔑 Crear clave'}</button>
        </form>

        {nueva && (
          <div className="ia-nueva">
            <div className="ia-nueva-titulo">✅ Clave "{nueva.nombre}" creada. Cópiala ahora: <strong>no se volverá a mostrar</strong>.</div>
            <div className="ia-codigo-linea">
              <code>{nueva.token}</code>
              <button type="button" className="btn-secondary" onClick={() => copiar(nueva.token, 'Clave copiada')}>Copiar</button>
            </div>
            <small>Trátala como una contraseña: quien la tenga puede consultar los datos de tu empresa.</small>
          </div>
        )}
      </section>

      <section className="ia-card">
        <h2>2. Configura tu asistente</h2>
        <div className="ia-codigo-linea">
          <span>Dirección del servidor:</span>
          <code>{urlMcp}</code>
          <button type="button" className="btn-secondary" onClick={() => copiar(urlMcp, 'Dirección copiada')}>Copiar</button>
        </div>
        <div className="ia-tabs" role="tablist">
          {CLIENTES.map((c) => (
            <button key={c.id} type="button" role="tab" aria-selected={cliente === c.id}
              className={`ia-tab ${cliente === c.id ? 'activo' : ''}`} onClick={() => setCliente(c.id)}>
              {c.label}
            </button>
          ))}
        </div>
        <p className="ia-ayuda">
          {cliente === 'claude-code' && 'Ejecuta este comando en la terminal (una sola vez).'}
          {cliente === 'claude-desktop' && 'En Claude Desktop: Configuración → Desarrollador → Editar configuración, y agrega esto a claude_desktop_config.json (requiere Node.js). Reinicia Claude.'}
          {cliente === 'cursor' && 'Agrega esto en .cursor/mcp.json (Cursor) o en la configuración MCP de tu editor/cliente que acepte servidores por URL con encabezados.'}
          {!nueva && ' Reemplaza <TU_CLAVE> por la clave que creaste.'}
        </p>
        <pre className="ia-config">{config}</pre>
        <button type="button" className="btn-secondary" onClick={() => copiar(config, 'Configuración copiada')}>📋 Copiar configuración</button>
      </section>

      <section className="ia-card">
        <h2>3. Pregunta</h2>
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
      </section>

      <section className="ia-card">
        <h2>Mis claves activas</h2>
        {cargando ? <p>Cargando…</p> : claves.length === 0 ? (
          <p className="ia-vacio">Todavía no tienes claves. Crea una arriba para conectar tu asistente.</p>
        ) : (
          <table className="ia-tabla">
            <thead><tr><th>Nombre</th><th>Clave</th><th>Creada</th><th>Último uso</th><th>Consultas</th><th /></tr></thead>
            <tbody>
              {claves.map((c) => (
                <tr key={c.id}>
                  <td>{c.nombre}</td>
                  <td><code>…{c.pista}</code></td>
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
