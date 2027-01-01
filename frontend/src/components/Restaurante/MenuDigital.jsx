import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
// ====================================
// MENÚ DIGITAL (QR) — Restaurante → Menú digital (2026-12-22)
// ====================================
// Aquí se arma lo que ve el cliente al escanear el QR: qué platos salen, en
// qué categoría y orden, con qué descripción y foto. Los platos son los
// productos de la empresa (nombre, precio e IVA se editan en Productos).
// Antes esto solo estaba escondido dentro del formulario de cada producto.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { comprimirImagenMenu, pesoKb } from '../../utils/imagenMenu';
import ModalMenuQR from './ModalMenuQR';
import { alternarLocal, localesMarcados, platoEnLocal } from './menuLocales';
import './Restaurante.css';
import './MenuDigital.css';
import MenuSecciones from '../Layout/MenuSecciones';

const precioConIva = (p) => Math.round(Number(p.precioUnitario || 0) * (1 + Number(p.tarifaIva || 0) / 100) * 100) / 100;

const camposTexto = (p) => ({
  categoriaMenu: p.categoriaMenu || '',
  descripcionMenu: p.descripcionMenu || '',
  ordenMenu: p.ordenMenu ?? 0,
});

function TarjetaPlato({ plato, locales, onGuardado }) {
  const [texto, setTexto] = useState(() => camposTexto(plato));
  const [guardando, setGuardando] = useState(false);
  const inputFoto = useRef(null);

  useEffect(() => { setTexto(camposTexto(plato)); }, [plato]);

  const original = camposTexto(plato);
  const cambiado = texto.categoriaMenu !== original.categoriaMenu
    || texto.descripcionMenu !== original.descripcionMenu
    || Number(texto.ordenMenu) !== Number(original.ordenMenu);

  const guardar = async (datos, mensaje) => {
    setGuardando(true);
    try {
      const { data } = await api.put(`/mesas/menu/platos/${plato.id}`, datos);
      onGuardado(data.data);
      if (mensaje) toast.success(mensaje);
      return true;
    } catch (err) {
      toast.error(err.response?.data?.mensaje || 'No se pudo guardar');
      return false;
    } finally {
      setGuardando(false);
    }
  };

  const alternar = () => guardar(
    plato.visibleEnMenu ? { visibleEnMenu: false } : { visibleEnMenu: true, ...texto },
    plato.visibleEnMenu ? `${plato.nombre} ya no sale en el menú` : `${plato.nombre} agregado al menú`,
  );

  // Varios locales: en qué menús sale el plato (vacío = en todos).
  const marcados = localesMarcados(plato.sucursalesMenu, locales);
  const cambiarLocal = (local) => {
    const nuevo = alternarLocal(plato.sucursalesMenu, local.id, locales);
    if (nuevo === null) {
      toast.error('El plato debe salir en al menos un local. Para ocultarlo use el interruptor «En el menú».');
      return;
    }
    const sale = !marcados.includes(local.id);
    guardar({ sucursalesMenu: nuevo }, `${plato.nombre} ${sale ? 'sale' : 'ya no sale'} en ${local.nombre}`);
  };

  const elegirFoto = async (e) => {
    const archivo = e.target.files?.[0];
    e.target.value = '';
    if (!archivo) return;
    try {
      const foto = await comprimirImagenMenu(archivo);
      await guardar({ imagenMenuUrl: foto }, `Foto guardada (${pesoKb(foto)} KB)`);
    } catch (err) {
      toast.error(err.message || 'No se pudo procesar la foto');
    }
  };

  return (
    <article className={`md-plato${plato.visibleEnMenu ? ' md-plato-activo' : ''}`}>
      <div className="md-foto">
        {plato.imagenMenuUrl ? (
          <img src={plato.imagenMenuUrl} alt={plato.nombre} />
        ) : (
          <button type="button" className="md-foto-vacia" onClick={() => inputFoto.current?.click()} disabled={guardando}>
            <span aria-hidden="true">📷</span>
            Agregar foto
          </button>
        )}
        <input ref={inputFoto} type="file" accept="image/*" hidden onChange={elegirFoto} />
        {plato.imagenMenuUrl && (
          <div className="md-foto-acciones">
            <button type="button" onClick={() => inputFoto.current?.click()} disabled={guardando}>Cambiar</button>
            <AccionEscritura type="button" onClick={() => guardar({ imagenMenuUrl: null }, 'Foto quitada')} disabled={guardando}>Quitar</AccionEscritura>
          </div>
        )}
      </div>

      <div className="md-cuerpo">
        <div className="md-titulo">
          <div>
            <h3>{plato.nombre}</h3>
            <span className="md-precio">${precioConIva(plato).toFixed(2)} <small>IVA incl.</small></span>
          </div>
          <label className="md-switch" title={plato.visibleEnMenu ? 'Quitar del menú' : 'Mostrar en el menú'}>
            <input type="checkbox" checked={Boolean(plato.visibleEnMenu)} onChange={alternar} disabled={guardando} />
            <span className="md-switch-pista" aria-hidden="true" />
            <span className="md-switch-texto">{plato.visibleEnMenu ? 'En el menú' : 'Oculto'}</span>
          </label>
        </div>

        <div className="md-campos">
          <label>
            <span>Categoría</span>
            <input
              list="md-categorias"
              value={texto.categoriaMenu}
              maxLength={80}
              placeholder="Entradas, Platos fuertes, Bebidas…"
              onChange={(e) => setTexto((t) => ({ ...t, categoriaMenu: e.target.value }))}
            />
          </label>
          <label className="md-orden">
            <span>Orden</span>
            <input
              type="number"
              min="0"
              value={texto.ordenMenu}
              onChange={(e) => setTexto((t) => ({ ...t, ordenMenu: e.target.value }))}
            />
          </label>
          <label className="md-desc">
            <span>Descripción para el cliente</span>
            <textarea
              rows="2"
              maxLength={500}
              value={texto.descripcionMenu}
              placeholder="Ej. Pollo a la plancha con arroz, ensalada y patacones"
              onChange={(e) => setTexto((t) => ({ ...t, descripcionMenu: e.target.value }))}
            />
          </label>
        </div>

        {locales.length > 1 && (
          <div className="md-locales">
            <span>Sale en {marcados.length === locales.length ? 'todos los locales' : 'estos locales'}:</span>
            <div className="md-locales-chips">
              {locales.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  className={marcados.includes(l.id) ? 'marcado' : ''}
                  aria-pressed={marcados.includes(l.id)}
                  onClick={() => cambiarLocal(l)}
                  disabled={guardando}
                >
                  {marcados.includes(l.id) ? '✓ ' : ''}{l.nombre}
                </button>
              ))}
            </div>
          </div>
        )}

        {cambiado && (
          <div className="md-guardar">
            <button type="button" className="btn-secondary" onClick={() => setTexto(original)} disabled={guardando}>Descartar</button>
            <AccionEscritura type="button" className="btn-primary" onClick={() => guardar(texto, 'Cambios guardados')} disabled={guardando}>
              {guardando ? 'Guardando…' : 'Guardar'}
            </AccionEscritura>
          </div>
        )}
      </div>
    </article>
  );
}

export default function MenuDigital() {
  const [platos, setPlatos] = useState([]);
  const [locales, setLocales] = useState([]);
  const [local, setLocal] = useState('');
  const [cargando, setCargando] = useState(true);
  const [vista, setVista] = useState('menu'); // 'menu' | 'todos'
  const [buscar, setBuscar] = useState('');
  const [categoria, setCategoria] = useState('');
  const [verQR, setVerQR] = useState(false);

  useEffect(() => {
    api.get('/mesas/menu/platos')
      .then(({ data }) => {
        const lista = data.data || [];
        setPlatos(lista);
        setLocales(data.locales || []);
        // Sin platos publicados todavía: mostrar todos los productos para empezar.
        if (!lista.some((p) => p.visibleEnMenu)) setVista('todos');
      })
      .catch(() => toast.error('No se pudieron cargar los platos'))
      .finally(() => setCargando(false));
  }, []);

  const categorias = useMemo(() => (
    [...new Set(platos.map((p) => (p.categoriaMenu || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'))
  ), [platos]);

  const enMenu = platos.filter((p) => p.visibleEnMenu && platoEnLocal(p, local));
  const conFoto = enMenu.filter((p) => p.imagenMenuUrl).length;

  const visibles = useMemo(() => {
    const q = buscar.trim().toLowerCase();
    return platos
      .filter((p) => (vista === 'menu' ? p.visibleEnMenu : true))
      .filter((p) => (vista === 'menu' ? platoEnLocal(p, local) : true))
      .filter((p) => !categoria || (p.categoriaMenu || '').trim() === categoria)
      .filter((p) => !q || `${p.nombre} ${p.codigoPrincipal || ''}`.toLowerCase().includes(q));
  }, [platos, vista, categoria, buscar, local]);

  const actualizar = (plato) => setPlatos((lista) => lista.map((p) => (p.id === plato.id ? { ...p, ...plato } : p)));

  return (
    <div className="rest-page">
      <div className="rest-header">
        <div>
          <h1>🍲 Menú digital</h1>
          <p>Lo que ven sus clientes al escanear el código QR de la mesa: platos, categorías, fotos y descripción.</p>
        </div>
        <div className="rest-header-actions">
          <AccionEscritura as={Link} to="/productos" className="btn-secondary md-enlace">+ Crear plato nuevo</AccionEscritura>
          <button type="button" className="btn-primary" onClick={() => setVerQR(true)}>📋 Código QR y enlace</button>
        </div>
      </div>

      <ol className="md-pasos">
        <li><strong>Cree el plato</strong> en Productos con su nombre, precio e IVA (como cualquier producto que se vende).</li>
        <li><strong>Actívelo aquí</strong> con el interruptor y póngale categoría, orden, descripción y foto.</li>
        <li><strong>Imprima el código QR</strong> y péguelo en las mesas. Los cambios se ven en el menú al instante.</li>
        {locales.length > 1 && (
          <li><strong>Varios locales:</strong> cada plato sale en todos los locales; desmarque los locales donde no se ofrece. El QR de cada mesa abre el menú de su local.</li>
        )}
      </ol>

      <div className="md-resumen">
        <span><strong>{enMenu.length}</strong> platos en el menú</span>
        <span><strong>{categorias.length}</strong> categorías</span>
        <span><strong>{conFoto}</strong> con foto</span>
      </div>

      <div className="md-filtros">
        <MenuSecciones>
          <div className="md-pestanas" role="tablist">
            <button type="button" role="tab" aria-selected={vista === 'menu'} className={vista === 'menu' ? 'activa' : ''} onClick={() => setVista('menu')}>
              En el menú ({enMenu.length})
            </button>
            <button type="button" role="tab" aria-selected={vista === 'todos'} className={vista === 'todos' ? 'activa' : ''} onClick={() => setVista('todos')}>
              Todos los productos ({platos.length})
            </button>
          </div>
        </MenuSecciones>
        <input className="md-buscar" type="search" placeholder="Buscar plato…" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
        {locales.length > 1 && (
          <select value={local} onChange={(e) => setLocal(e.target.value)} aria-label="Ver el menú de un local">
            <option value="">Todos los locales</option>
            {locales.map((l) => <option key={l.id} value={l.id}>Menú de {l.nombre}</option>)}
          </select>
        )}
        <select value={categoria} onChange={(e) => setCategoria(e.target.value)} aria-label="Filtrar por categoría">
          <option value="">Todas las categorías</option>
          {categorias.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>

      <datalist id="md-categorias">
        {categorias.map((c) => <option key={c} value={c} />)}
      </datalist>

      {cargando ? (
        <div className="rest-empty">Cargando platos…</div>
      ) : visibles.length === 0 ? (
        <div className="rest-empty">
          {platos.length === 0
            ? <>Todavía no hay productos. <Link to="/productos">Cree su primer plato en Productos</Link>.</>
            : vista === 'menu' && !buscar && !categoria
              ? <>Aún no hay platos en el menú. Abra «Todos los productos» y active los que quiera mostrar.</>
              : 'No hay platos que coincidan con la búsqueda.'}
        </div>
      ) : (
        <div className="md-grid">
          {visibles.map((p) => (
            <TarjetaPlato key={p.id} plato={p} locales={locales} onGuardado={actualizar} />
          ))}
        </div>
      )}

      {verQR && <ModalMenuQR mesa={null} locales={locales} localInicial={local} onClose={() => setVerQR(false)} />}
    </div>
  );
}
