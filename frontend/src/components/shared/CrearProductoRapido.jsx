import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
// ====================================
// CrearProductoRapido — crear un producto sin salir de la venta o compra
// ====================================
// Se abre cuando se lee (pistola, cámara o celular) un código que no existe.
// El código leído ya viene cargado: solo se completan nombre, precio e IVA.
// Al guardar, `onCreado(producto)` lo agrega a la venta/compra en curso.
// Mientras está abierta, un nuevo código leído con el celular llena el campo
// de código vacío (principal → auxiliar) en vez de buscarse en la venta.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { useAuth } from '../../context/useAuth';
import { useLectorCodigo } from '../../context/useLectorCodigo';
import { campoDestinoLector } from '../../utils/lectorProducto';
import BotonEscaner from './BotonEscaner';
import './CrearProductoRapido.css';

export default function CrearProductoRapido({ codigo, compra = false, onCreado, onCerrar }) {
  const { sistema } = useAuth();
  const [form, setForm] = useState(() => ({
    codigoPrincipal: String(codigo || '').trim().slice(0, 50),
    codigoAuxiliar: '',
    nombre: '',
    precioUnitario: '',
    costoUnitario: '',
    tarifaIva: 15,
    unidadMedida: 'UND',
    inventariable: Boolean(sistema?.inventarioHabilitado),
  }));
  const [guardando, setGuardando] = useState(false);
  const nombreRef = useRef(null);
  const cambiar = (campo, valor) => setForm((prev) => ({ ...prev, [campo]: valor }));

  useEffect(() => { nombreRef.current?.focus(); }, []);

  // Esc cierra.
  useEffect(() => {
    const h = (e) => { if (e.key === 'Escape') onCerrar?.(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onCerrar]);

  // Celular vinculado: con esta ventana abierta, el código va al campo vacío.
  useLectorCodigo((valor) => {
    const c = String(valor || '').trim().slice(0, 50);
    if (!c) return;
    const campo = campoDestinoLector(form);
    cambiar(campo, c);
    toast.success(`${campo === 'codigoPrincipal' ? 'Código principal' : 'Código auxiliar'}: ${c}`);
  });

  const guardar = async (e) => {
    e.preventDefault();
    // Las pantallas de factura/compra están dentro de su propio <form>: el
    // envío de esta ventana NO debe llegar al formulario de la venta.
    e.stopPropagation();
    if (!form.codigoPrincipal.trim() || !form.nombre.trim()) {
      toast.error('Código y nombre son obligatorios');
      return;
    }
    const precio = Number(form.precioUnitario || 0);
    const costo = Number(form.costoUnitario || 0);
    if (!compra && !(precio > 0)) {
      toast.error('Indique el precio de venta');
      return;
    }
    setGuardando(true);
    try {
      const res = await api.post('/productos', {
        codigoPrincipal: form.codigoPrincipal.trim(),
        codigoAuxiliar: form.codigoAuxiliar.trim() || null,
        nombre: form.nombre.trim(),
        precioUnitario: precio,
        costoUnitario: costo,
        tarifaIva: Number(form.tarifaIva),
        unidadMedida: form.unidadMedida.trim() || 'UND',
        inventariable: form.inventariable,
        stockActual: 0,
        stockMinimo: 0,
        activo: true,
      });
      const producto = res.data?.data;
      toast.success(`Producto creado: ${producto?.nombre || form.nombre}`);
      onCreado?.(producto);
    } catch (err) {
      const status = err.response?.status;
      const msg = err.response?.data?.error || err.response?.data?.mensaje;
      if (status === 403) toast.error('Su usuario no tiene permiso para crear productos. Pida a un administrador que lo cree.');
      else if (status === 409) toast.error(msg || 'Ese código ya existe en otro producto.');
      else toast.error(msg || 'No se pudo crear el producto');
    } finally {
      setGuardando(false);
    }
  };

  // Portal: fuera del <form> de la pantalla (no se anidan formularios en el DOM).
  return createPortal(
    <div className="cpr-fondo" onMouseDown={(e) => { if (e.target === e.currentTarget) onCerrar?.(); }}
      onKeyDown={(e) => e.stopPropagation()}>
      <form className="cpr-modal" onSubmit={guardar}>
        <div className="cpr-cab">
          <strong>🆕 Crear producto</strong>
          <button type="button" className="cpr-cerrar" onClick={() => onCerrar?.()} aria-label="Cerrar">✕</button>
        </div>
        <p className="cpr-aviso">
          El código <strong>{codigo}</strong> no está en el catálogo. Complete los datos y el producto se
          {compra ? ' agregará a la compra' : ' agregará a la venta'}.
        </p>

        <div className="cpr-grid">
          <label>
            <span>Código principal *</span>
            <div className="cpr-fila">
              <input value={form.codigoPrincipal} onChange={(e) => cambiar('codigoPrincipal', e.target.value)} maxLength={50} required />
              <BotonEscaner texto="" continuo={false} titulo="Leer el código principal" onCodigo={(c) => cambiar('codigoPrincipal', c.slice(0, 50))} />
            </div>
          </label>
          <label>
            <span>Código auxiliar</span>
            <div className="cpr-fila">
              <input value={form.codigoAuxiliar} onChange={(e) => cambiar('codigoAuxiliar', e.target.value)} maxLength={50} placeholder="Opcional" />
              <BotonEscaner texto="" continuo={false} titulo="Leer el código auxiliar" onCodigo={(c) => cambiar('codigoAuxiliar', c.slice(0, 50))} />
            </div>
          </label>
          <label className="cpr-full">
            <span>Nombre del producto *</span>
            <input ref={nombreRef} value={form.nombre} onChange={(e) => cambiar('nombre', e.target.value)} maxLength={300} required />
          </label>
          <label>
            <span>Precio de venta (sin IVA){compra ? '' : ' *'}</span>
            <input type="number" min="0" step="0.0001" inputMode="decimal" placeholder="0.00"
              value={form.precioUnitario} onChange={(e) => cambiar('precioUnitario', e.target.value)} required={!compra} />
          </label>
          <label>
            <span>{compra ? 'Costo unitario' : 'Costo unitario (opcional)'}</span>
            <input type="number" min="0" step="0.0001" inputMode="decimal" placeholder="0.00"
              value={form.costoUnitario} onChange={(e) => cambiar('costoUnitario', e.target.value)} />
          </label>
          <label>
            <span>IVA</span>
            <select value={form.tarifaIva} onChange={(e) => cambiar('tarifaIva', Number(e.target.value))}>
              <option value={0}>0% — Tarifa 0%</option>
              <option value={5}>5%</option>
              <option value={15}>15%</option>
              <option value={6}>No Objeto de IVA</option>
              <option value={7}>Exento de IVA</option>
            </select>
          </label>
          <label>
            <span>Unidad</span>
            <input value={form.unidadMedida} onChange={(e) => cambiar('unidadMedida', e.target.value)} maxLength={20} />
          </label>
          <label className="cpr-check cpr-full">
            <input type="checkbox" checked={form.inventariable} onChange={(e) => cambiar('inventariable', e.target.checked)} />
            <span>Este producto maneja stock</span>
          </label>
        </div>

        <div className="cpr-pie">
          <button type="button" className="btn-secondary" onClick={() => onCerrar?.()} disabled={guardando}>Cancelar</button>
          <AccionEscritura type="submit" className="btn-primary" disabled={guardando}>
            {guardando ? 'Guardando…' : compra ? 'Crear y agregar a la compra' : 'Crear y agregar a la venta'}
          </AccionEscritura>
        </div>
      </form>
    </div>,
    document.body,
  );
}
