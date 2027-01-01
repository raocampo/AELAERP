import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
// Tipos de equipo: qué identificadores se piden (IMEI, serie…), qué
// características se registran y los meses de garantía. Se crean a partir de
// plantillas (celulares, computadoras, electrodomésticos, genérico).
import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../services/api';
import './Equipos.css';

const VALIDACIONES = { imei: 'IMEI (15 dígitos)', alfanumerico: 'Letras y números', libre: 'Libre' };
const TIPOS_ATRIBUTO = { texto: 'Texto', numero: 'Número', opciones: 'Lista de opciones' };

function claveDe(etiqueta) {
  return String(etiqueta || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, ' ').trim()
    .split(' ').map((p, i) => (i === 0 ? p.toLowerCase() : p.charAt(0).toUpperCase() + p.slice(1).toLowerCase()))
    .join('').slice(0, 30);
}

function EditorTipo({ tipo, onCerrar, onGuardado }) {
  const [f, setF] = useState({
    nombre: tipo.nombre,
    garantiaMesesNuevo: tipo.garantiaMesesNuevo,
    garantiaMesesReacond: tipo.garantiaMesesReacond,
    identificadores: tipo.identificadores || [],
    atributos: (tipo.atributos || []).map((a) => ({ ...a, opcionesTexto: (a.opciones || []).join(', ') })),
    activo: tipo.activo !== false,
  });
  const [guardando, setGuardando] = useState(false);
  const setIdent = (i, campo, val) => setF({ ...f, identificadores: f.identificadores.map((d, j) => (j === i ? { ...d, [campo]: val } : d)) });
  const setAttr = (i, campo, val) => setF({ ...f, atributos: f.atributos.map((d, j) => (j === i ? { ...d, [campo]: val } : d)) });

  const guardar = async () => {
    setGuardando(true);
    try {
      const body = {
        nombre: f.nombre,
        garantiaMesesNuevo: f.garantiaMesesNuevo,
        garantiaMesesReacond: f.garantiaMesesReacond,
        activo: f.activo,
        identificadores: f.identificadores.map((d) => ({ ...d, clave: d.clave || claveDe(d.etiqueta) })),
        atributos: f.atributos.map(({ opcionesTexto, ...a }) => ({
          ...a,
          clave: a.clave || claveDe(a.etiqueta),
          opciones: a.tipo === 'opciones' ? String(opcionesTexto || '').split(',').map((o) => o.trim()).filter(Boolean) : undefined,
        })),
      };
      await api.put(`/equipos/tipos/${tipo.id}`, body);
      toast.success('Tipo de equipo guardado');
      onGuardado();
    } catch (e) {
      toast.error(e.response?.data?.mensaje || 'No se pudo guardar');
    } finally {
      setGuardando(false);
    }
  };

  return (
    <div className="eqp-modal-fondo" onClick={onCerrar}>
      <div className="eqp-modal" style={{ maxWidth: 820 }} onClick={(e) => e.stopPropagation()}>
        <h2>Editar tipo de equipo</h2>
        <div className="eqp-grid">
          <label className="eqp-campo"><span>Nombre</span><input value={f.nombre} onChange={(e) => setF({ ...f, nombre: e.target.value })} /></label>
          <label className="eqp-campo"><span>Garantía equipo nuevo (meses)</span><input type="number" min="0" value={f.garantiaMesesNuevo} onChange={(e) => setF({ ...f, garantiaMesesNuevo: e.target.value })} /></label>
          <label className="eqp-campo"><span>Garantía reacondicionado/usado (meses)</span><input type="number" min="0" value={f.garantiaMesesReacond} onChange={(e) => setF({ ...f, garantiaMesesReacond: e.target.value })} /></label>
        </div>

        <h3 style={{ marginTop: 16 }}>Identificadores</h3>
        <p className="eqp-muted" style={{ marginTop: 0 }}>El primero es el principal (el que se busca y se imprime). Ningún valor se puede repetir entre equipos.</p>
        <table className="eqp-tabla eqp-items">
          <thead><tr><th>Etiqueta</th><th>Validación</th><th>Obligatorio</th><th /></tr></thead>
          <tbody>
            {f.identificadores.map((d, i) => (
              <tr key={i}>
                <td><input value={d.etiqueta} onChange={(e) => setIdent(i, 'etiqueta', e.target.value)} /></td>
                <td><select value={d.validacion} onChange={(e) => setIdent(i, 'validacion', e.target.value)}>
                  {Object.entries(VALIDACIONES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select></td>
                <td style={{ textAlign: 'center' }}><input type="checkbox" style={{ width: 'auto' }} checked={Boolean(d.obligatorio)} onChange={(e) => setIdent(i, 'obligatorio', e.target.checked)} /></td>
                <td><button type="button" className="btn-secondary" disabled={f.identificadores.length <= 1} onClick={() => setF({ ...f, identificadores: f.identificadores.filter((_, j) => j !== i) })}>✕</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        {f.identificadores.length < 5 && (
          <button type="button" className="btn-secondary" style={{ marginTop: 6 }} onClick={() => setF({ ...f, identificadores: [...f.identificadores, { clave: '', etiqueta: '', validacion: 'libre', obligatorio: false }] })}>+ Identificador</button>
        )}

        <h3 style={{ marginTop: 16 }}>Características</h3>
        <table className="eqp-tabla eqp-items">
          <thead><tr><th>Etiqueta</th><th>Tipo</th><th>Opciones (separadas por coma)</th><th /></tr></thead>
          <tbody>
            {f.atributos.map((a, i) => (
              <tr key={i}>
                <td><input value={a.etiqueta} onChange={(e) => setAttr(i, 'etiqueta', e.target.value)} /></td>
                <td><select value={a.tipo} onChange={(e) => setAttr(i, 'tipo', e.target.value)}>
                  {Object.entries(TIPOS_ATRIBUTO).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select></td>
                <td><input disabled={a.tipo !== 'opciones'} value={a.opcionesTexto || ''} onChange={(e) => setAttr(i, 'opcionesTexto', e.target.value)} /></td>
                <td><button type="button" className="btn-secondary" onClick={() => setF({ ...f, atributos: f.atributos.filter((_, j) => j !== i) })}>✕</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        <button type="button" className="btn-secondary" style={{ marginTop: 6 }} onClick={() => setF({ ...f, atributos: [...f.atributos, { clave: '', etiqueta: '', tipo: 'texto' }] })}>+ Característica</button>

        <label className="eqp-fila" style={{ marginTop: 14, fontSize: 14 }}>
          <input type="checkbox" checked={f.activo} onChange={(e) => setF({ ...f, activo: e.target.checked })} />
          Tipo activo (si se desactiva, ya no se ofrece al registrar equipos nuevos)
        </label>
        <div className="eqp-modal-pie">
          <button type="button" className="btn-secondary" onClick={onCerrar}>Cancelar</button>
          <AccionEscritura type="button" className="btn-primary" disabled={guardando} onClick={guardar}>Guardar</AccionEscritura>
        </div>
      </div>
    </div>
  );
}

export default function TiposEquipo() {
  const [tipos, setTipos] = useState([]);
  const [plantillas, setPlantillas] = useState([]);
  const [editando, setEditando] = useState(null);
  const [plantilla, setPlantilla] = useState('celulares');

  const cargar = useCallback(() => {
    api.get('/equipos/tipos', { params: { todos: 1 } }).then((r) => setTipos(r.data.data || [])).catch(() => {});
  }, []);
  useEffect(() => {
    cargar();
    api.get('/equipos/plantillas').then((r) => setPlantillas(r.data.data || [])).catch(() => {});
  }, [cargar]);

  const crear = async () => {
    try {
      const r = await api.post('/equipos/tipos', { plantilla });
      toast.success('Tipo de equipo creado');
      cargar();
      setEditando(r.data.data);
    } catch (e) {
      toast.error(e.response?.data?.mensaje || 'No se pudo crear (¿ya existe uno con ese nombre?)');
    }
  };

  return (
    <div className="eqp-page">
      <div className="eqp-header">
        <div>
          <h1>⚙️ Tipos de equipo</h1>
          <p>Defina qué se registra de cada equipo según su negocio: IMEI para celulares, serie para computadoras, características y meses de garantía.</p>
        </div>
        <div className="eqp-acciones">
          <select value={plantilla} onChange={(e) => setPlantilla(e.target.value)} style={{ padding: '8px 10px', border: '1px solid #cbd5e1', borderRadius: 8 }}>
            {plantillas.map((p) => <option key={p.clave} value={p.clave}>{p.nombre}</option>)}
          </select>
          <AccionEscritura type="button" className="btn-primary" onClick={crear}>+ Crear desde plantilla</AccionEscritura>
        </div>
      </div>

      {tipos.length === 0 ? (
        <div className="eqp-vacio">Aún no hay tipos de equipo. Elija una plantilla y créela; luego puede ajustarla.</div>
      ) : (
        <div className="eqp-card" style={{ padding: 0, overflowX: 'auto' }}>
          <table className="eqp-tabla">
            <thead><tr><th>Nombre</th><th>Identificadores</th><th className="eqp-ocultar-movil">Características</th><th>Garantía</th><th>Estado</th><th /></tr></thead>
            <tbody>
              {tipos.map((t) => (
                <tr key={t.id}>
                  <td><b>{t.nombre}</b></td>
                  <td>{(t.identificadores || []).map((d) => `${d.etiqueta}${d.obligatorio ? ' *' : ''}`).join(', ')}</td>
                  <td className="eqp-ocultar-movil">{(t.atributos || []).map((a) => a.etiqueta).join(', ') || '—'}</td>
                  <td>{t.garantiaMesesNuevo} m nuevo · {t.garantiaMesesReacond} m usado</td>
                  <td>{t.activo ? <span className="eqp-badge verde">Activo</span> : <span className="eqp-badge gris">Inactivo</span>}</td>
                  <td><AccionEscritura type="button" className="btn-secondary" onClick={() => setEditando(t)}>Editar</AccionEscritura></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editando && <EditorTipo tipo={editando} onCerrar={() => setEditando(null)} onGuardado={() => { setEditando(null); cargar(); }} />}
    </div>
  );
}
