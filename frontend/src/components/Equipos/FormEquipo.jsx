// Campos de un equipo: tipo, identificadores (IMEI/serie), marca, modelo y
// características. En modo "stock" agrega costo, precio, condición, grado y
// el producto del catálogo al que pertenece la unidad.
import { useEffect, useRef, useState } from 'react';
import api from '../../services/api';
import BotonEscaner from '../shared/BotonEscaner';
import { CONDICIONES, imeiValido } from './equiposUtils';

const IDENT_GENERICO = [{ clave: 'serie', etiqueta: 'Serie', obligatorio: true, validacion: 'libre' }];

function BuscadorProducto({ valor, onElegir }) {
  const [q, setQ] = useState(valor?.nombre || '');
  const [res, setRes] = useState([]);
  const t = useRef(null);
  useEffect(() => () => clearTimeout(t.current), []);
  const buscar = (texto) => {
    setQ(texto);
    clearTimeout(t.current);
    if (texto.trim().length < 2) { setRes([]); return; }
    t.current = setTimeout(() => {
      api.get('/productos/buscar', { params: { q: texto.trim() } })
        .then((r) => setRes(r.data?.data || []))
        .catch(() => setRes([]));
    }, 250);
  };
  return (
    <div style={{ position: 'relative' }}>
      <input
        value={q}
        onChange={(e) => buscar(e.target.value)}
        placeholder="Buscar producto del catálogo (opcional)"
      />
      {valor && <small>Vinculado a: {valor.codigoPrincipal} — {valor.nombre} <button type="button" className="btn-secondary" style={{ padding: '0 6px' }} onClick={() => { onElegir(null); setQ(''); }}>quitar</button></small>}
      {res.length > 0 && (
        <div className="eqp-sugerencias">
          {res.map((p) => (
            <button type="button" key={p.id} onClick={() => { onElegir(p); setQ(p.nombre); setRes([]); }}>
              <b>{p.codigoPrincipal}</b> — {p.nombre}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function FormEquipo({ tipos = [], valor, onChange, modo = 'cliente' }) {
  const v = valor || {};
  const tipo = tipos.find((t) => t.id === Number(v.equipoTipoId)) || null;
  const idents = Array.isArray(tipo?.identificadores) && tipo.identificadores.length ? tipo.identificadores : IDENT_GENERICO;
  const atributos = Array.isArray(tipo?.atributos) ? tipo.atributos : [];
  const set = (campo, val) => onChange({ ...v, [campo]: val });
  const setIdent = (clave, val) => onChange({ ...v, identificadores: { ...(v.identificadores || {}), [clave]: val } });
  const setAttr = (clave, val) => onChange({ ...v, atributos: { ...(v.atributos || {}), [clave]: val } });
  const primerVacio = idents.find((d) => !String(v.identificadores?.[d.clave] || '').trim());

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div className="eqp-grid">
        <label className="eqp-campo">
          <span>Tipo de equipo</span>
          <select value={v.equipoTipoId || ''} onChange={(e) => set('equipoTipoId', e.target.value ? Number(e.target.value) : '')}>
            <option value="">— Elija el tipo —</option>
            {tipos.filter((t) => t.activo !== false).map((t) => <option key={t.id} value={t.id}>{t.nombre}</option>)}
          </select>
        </label>
        <label className="eqp-campo">
          <span>Marca</span>
          <input value={v.marca || ''} onChange={(e) => set('marca', e.target.value)} placeholder="Samsung, Apple, HP…" />
        </label>
        <label className="eqp-campo">
          <span>Modelo</span>
          <input value={v.modelo || ''} onChange={(e) => set('modelo', e.target.value)} placeholder="Galaxy A15, iPhone 13…" />
        </label>
      </div>

      <div className="eqp-grid">
        {idents.map((d) => {
          const val = v.identificadores?.[d.clave] || '';
          const malo = d.validacion === 'imei' && val && !imeiValido(val);
          return (
            <label className="eqp-campo" key={d.clave}>
              <span>{d.etiqueta}{d.obligatorio ? ' *' : ''}</span>
              <input
                className="eqp-mono"
                value={val}
                inputMode={d.validacion === 'imei' ? 'numeric' : 'text'}
                onChange={(e) => setIdent(d.clave, e.target.value)}
                placeholder={d.validacion === 'imei' ? '15 dígitos (*#06# en el equipo)' : ''}
              />
              {malo && <small className="eqp-error">IMEI no válido: revise los 15 dígitos.</small>}
            </label>
          );
        })}
      </div>
      <div>
        <BotonEscaner
          texto="Leer IMEI / serie con la cámara"
          continuo={false}
          titulo="Leer IMEI o serie"
          onCodigo={(codigo) => {
            const destino = primerVacio || idents[0];
            setIdent(destino.clave, codigo);
          }}
        />
      </div>

      {atributos.length > 0 && (
        <div className="eqp-grid">
          {atributos.map((a) => (
            <label className="eqp-campo" key={a.clave}>
              <span>{a.etiqueta}</span>
              {a.tipo === 'opciones' ? (
                <select value={v.atributos?.[a.clave] || ''} onChange={(e) => setAttr(a.clave, e.target.value)}>
                  <option value="">—</option>
                  {(a.opciones || []).map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              ) : (
                <input
                  type={a.tipo === 'numero' ? 'number' : 'text'}
                  value={v.atributos?.[a.clave] || ''}
                  onChange={(e) => setAttr(a.clave, e.target.value)}
                />
              )}
            </label>
          ))}
        </div>
      )}

      {modo === 'stock' && (
        <>
          <div className="eqp-grid">
            <label className="eqp-campo">
              <span>Condición</span>
              <select value={v.condicion || 'NUEVO'} onChange={(e) => set('condicion', e.target.value)}>
                {Object.entries(CONDICIONES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </label>
            {v.condicion && v.condicion !== 'NUEVO' && (
              <label className="eqp-campo">
                <span>Grado</span>
                <select value={v.grado || ''} onChange={(e) => set('grado', e.target.value)}>
                  <option value="">—</option>
                  <option value="A">A (como nuevo)</option>
                  <option value="B">B (detalles leves)</option>
                  <option value="C">C (detalles visibles)</option>
                </select>
              </label>
            )}
            <label className="eqp-campo">
              <span>Costo ($)</span>
              <input type="number" min="0" step="0.01" value={v.costo ?? ''} onChange={(e) => set('costo', e.target.value)} />
            </label>
            <label className="eqp-campo">
              <span>Precio sugerido ($)</span>
              <input type="number" min="0" step="0.01" value={v.precioSugerido ?? ''} onChange={(e) => set('precioSugerido', e.target.value)} />
            </label>
            <label className="eqp-campo">
              <span>Origen</span>
              <select value={v.origen || 'INGRESO_MANUAL'} onChange={(e) => set('origen', e.target.value)}>
                <option value="INGRESO_MANUAL">Ingreso manual</option>
                <option value="INVENTARIO_INICIAL">Inventario inicial</option>
                <option value="COMPRA">Compra</option>
              </select>
            </label>
          </div>
          <label className="eqp-campo">
            <span>Producto del catálogo</span>
            <BuscadorProducto valor={v.producto || null} onElegir={(p) => onChange({
              ...v, producto: p, productoId: p?.id || null,
              // El tipo de equipo lo define el producto (IMEI o serie, garantía).
              ...(p?.equipoTipoId ? { equipoTipoId: Number(p.equipoTipoId) } : {}),
            })} />
            <small>Vincular la unidad con su producto permite cuadrar las unidades registradas con el stock.</small>
          </label>
        </>
      )}

      <label className="eqp-campo">
        <span>Notas</span>
        <textarea rows={2} value={v.notas || ''} onChange={(e) => set('notas', e.target.value)} />
      </label>
    </div>
  );
}
