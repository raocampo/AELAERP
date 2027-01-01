import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
import { useState, useEffect, useCallback, useMemo } from 'react';
import api from '../../services/api';
import { useAuth } from '../../context/useAuth';
import { tienePermiso } from '../../utils/roles';
import {
  formatMoney, formatFecha, fechaInput, formatPeriodo, periodoActual, mensajeError, ESTADO_LABEL, ORIGEN_LABEL, ESTADO_DEP_LABEL, useCuentasMovimiento, abrirPdf, descargarArchivo, CONDICION_LABEL,
} from './activosFijosUtils';
import { SelectCuenta, Modal } from './ActivosFijosComunes';
import {
  CamposFichaInputs, EditorCamposFicha, PanelFicha, PanelAdjuntos, PanelMantenimientos, PanelTomasActivo,
  AvisoAlertas, TabMantenimiento, TabTomaFisica,
} from './ActivosFijosOperacion';
import './ActivosFijos.css';
import MenuSecciones from '../Layout/MenuSecciones';

// ─── Formulario de activo (nuevo / editar) ───────────────────────────────────
function FormActivo({ activo, categorias, onClose, onSaved }) {
  const editando = Boolean(activo);
  const bloqueado = editando && (activo.asientoAltaId || activo.tieneDepreciaciones || activo.tieneAjustes);
  const cuentas = useCuentasMovimiento();
  const [compras, setCompras] = useState([]);
  const [centros, setCentros] = useState([]);
  const [form, setForm] = useState(() => ({
    codigo: '', nombre: '', descripcion: '', categoriaId: '', marca: '', modelo: '', serie: '',
    ubicacion: '', responsable: '', centroCostoId: '', proveedorNombre: '', numeroFactura: '', compraId: '',
    fechaAdquisicion: new Date().toISOString().slice(0, 10), fechaInicioDepreciacion: '',
    costoAdquisicion: '', valorResidual: '', vidaUtilMeses: '', depreciacionAcumuladaInicial: '',
    origenAlta: 'ADQUISICION', contabilizarAlta: true, cuentaContrapartidaId: '', observaciones: '',
    condicion: 'NUEVO', garantiaHasta: '', frecuenciaMantenimientoMeses: '', proximoMantenimiento: '', especificaciones: {},
    ...(activo ? {
      ...activo,
      categoriaId: String(activo.categoriaId),
      centroCostoId: activo.centroCostoId ? String(activo.centroCostoId) : '',
      compraId: activo.compraId ? String(activo.compraId) : '',
      fechaAdquisicion: fechaInput(activo.fechaAdquisicion),
      fechaInicioDepreciacion: fechaInput(activo.fechaInicioDepreciacion),
      condicion: activo.condicion || 'BUENO',
      garantiaHasta: fechaInput(activo.garantiaHasta),
      proximoMantenimiento: fechaInput(activo.proximoMantenimiento),
      frecuenciaMantenimientoMeses: activo.frecuenciaMantenimientoMeses || '',
      especificaciones: activo.especificaciones || {},
    } : {}),
  }));
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!editando) {
      api.get('/activos-fijos/compras-disponibles').then((r) => setCompras(r.data?.data || [])).catch(() => {});
    }
    api.get('/contabilidad/centros-costo').then((r) => setCentros((r.data?.data || []).filter((c) => c.activo))).catch(() => {});
  }, [editando]);

  const set = (campo, valor) => setForm((f) => ({ ...f, [campo]: valor }));
  const categoria = categorias.find((c) => String(c.id) === String(form.categoriaId));
  const depreciable = categoria ? categoria.depreciable !== false : true;

  const vidaDefecto = categoria ? Math.round(categoria.vidaUtilAnios * 12) : '';
  const residualDefecto = categoria && form.costoAdquisicion
    ? (Number(form.costoAdquisicion) * categoria.porcentajeValorResidual / 100).toFixed(2)
    : '';
  const vida = Number(form.vidaUtilMeses || vidaDefecto || 0);
  const base = Number(form.costoAdquisicion || 0) - Number(form.valorResidual || residualDefecto || 0);
  const cuota = vida > 0 && base > 0 ? base / vida : 0;

  const elegirCompra = (id) => {
    set('compraId', id);
    const c = compras.find((x) => String(x.id) === String(id));
    if (!c) return;
    setForm((f) => ({
      ...f,
      compraId: id,
      origenAlta: 'COMPRA_REGISTRADA',
      contabilizarAlta: false,
      proveedorNombre: c.razonSocialProveedor,
      numeroFactura: c.numeroFactura,
      fechaAdquisicion: fechaInput(c.fechaEmision),
      costoAdquisicion: f.costoAdquisicion || String(c.baseSinIva),
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setGuardando(true);
    const payload = {
      ...form,
      categoriaId: Number(form.categoriaId),
      centroCostoId: form.centroCostoId || null,
      compraId: form.compraId || null,
      cuentaContrapartidaId: form.cuentaContrapartidaId || null,
      contabilizarAlta: form.origenAlta !== 'SALDO_INICIAL' && form.contabilizarAlta,
      frecuenciaMantenimientoMeses: form.frecuenciaMantenimientoMeses || null,
      garantiaHasta: form.garantiaHasta || null,
      proximoMantenimiento: form.proximoMantenimiento || null,
    };
    ['mantenimientos', 'adjuntos', 'tomas', 'depreciaciones', 'ajustes', 'movimientos', 'proyeccion', 'categoria'].forEach((k) => delete payload[k]);
    try {
      const r = editando
        ? await api.put(`/activos-fijos/${activo.id}`, payload)
        : await api.post('/activos-fijos', payload);
      onSaved(r.data?.mensaje || 'Activo guardado');
    } catch (err) {
      setError(mensajeError(err, 'No se pudo guardar el activo'));
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Modal titulo={editando ? `Editar ${activo.codigo}` : 'Nuevo activo fijo'} onClose={onClose} ancho="lg">
      <form onSubmit={handleSubmit} className="af-form">
        {error && <div className="af-alert af-alert-error">{error}</div>}
        {bloqueado && (
          <div className="af-alert af-alert-info">
            Este activo ya tiene asiento de alta, depreciaciones o ajustes: costo, fechas, vida útil y categoría no se pueden cambiar. Para modificar su valor use "Ajuste de valor".
          </div>
        )}

        <fieldset>
          <legend>Identificación</legend>
          <div className="af-grid af-grid-3">
            <label className="af-field af-col-2">
              <span>Nombre *</span>
              <input value={form.nombre} onChange={(e) => set('nombre', e.target.value)} maxLength={200} required />
            </label>
            <label className="af-field">
              <span>Código</span>
              <input value={form.codigo} onChange={(e) => set('codigo', e.target.value)} maxLength={20}
                placeholder="Automático (AF-#####)" disabled={editando} />
            </label>
            <label className="af-field">
              <span>Categoría *</span>
              <select value={form.categoriaId} onChange={(e) => set('categoriaId', e.target.value)} required disabled={bloqueado}>
                <option value="">— Seleccione —</option>
                {categorias.filter((c) => c.activo || String(c.id) === String(form.categoriaId)).map((c) => (
                  <option key={c.id} value={c.id}>{c.nombre}</option>
                ))}
              </select>
            </label>
            <label className="af-field"><span>Marca</span><input value={form.marca || ''} onChange={(e) => set('marca', e.target.value)} maxLength={100} /></label>
            <label className="af-field"><span>Modelo</span><input value={form.modelo || ''} onChange={(e) => set('modelo', e.target.value)} maxLength={100} /></label>
            <label className="af-field"><span>Serie</span><input value={form.serie || ''} onChange={(e) => set('serie', e.target.value)} maxLength={100} /></label>
            <label className="af-field">
              <span>Ubicación</span>
              <input value={form.ubicacion || ''} onChange={(e) => set('ubicacion', e.target.value)} maxLength={150} disabled={editando} />
              {editando && <small className="af-ayuda">Cámbiela con "Trasladar"</small>}
            </label>
            <label className="af-field">
              <span>Responsable / custodio</span>
              <input value={form.responsable || ''} onChange={(e) => set('responsable', e.target.value)} maxLength={150} disabled={editando} />
              {editando && <small className="af-ayuda">Cámbielo con "Trasladar"</small>}
            </label>
            {centros.length > 0 && (
              <label className="af-field">
                <span>Centro de costo</span>
                <select value={form.centroCostoId} onChange={(e) => set('centroCostoId', e.target.value)}>
                  <option value="">— Ninguno —</option>
                  {centros.map((c) => <option key={c.id} value={c.id}>{c.codigo} · {c.nombre}</option>)}
                </select>
              </label>
            )}
          </div>
        </fieldset>

        <fieldset disabled={bloqueado}>
          <legend>Adquisición</legend>
          <div className="af-grid af-grid-3">
            <label className="af-field af-col-3">
              <span>Origen *</span>
              <select value={form.origenAlta} onChange={(e) => set('origenAlta', e.target.value)}>
                {Object.entries(ORIGEN_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            {!editando && compras.length > 0 && form.origenAlta !== 'SALDO_INICIAL' && (
              <label className="af-field af-col-3">
                <span>Compra vinculada (clasificadas como Activo Fijo)</span>
                <select value={form.compraId} onChange={(e) => elegirCompra(e.target.value)}>
                  <option value="">— Ninguna —</option>
                  {compras.map((c) => (
                    <option key={c.id} value={c.id}>
                      {formatFecha(c.fechaEmision)} · {c.numeroFactura} · {c.razonSocialProveedor} · ${formatMoney(c.baseSinIva)} sin IVA
                      {c.activosVinculados ? ` (${c.activosVinculados} activo(s) ya vinculados)` : ''}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="af-field af-col-2"><span>Proveedor</span><input value={form.proveedorNombre || ''} onChange={(e) => set('proveedorNombre', e.target.value)} maxLength={300} /></label>
            <label className="af-field"><span>N° factura</span><input value={form.numeroFactura || ''} onChange={(e) => set('numeroFactura', e.target.value)} maxLength={20} /></label>
            <label className="af-field">
              <span>Fecha de adquisición *</span>
              <input type="date" value={form.fechaAdquisicion} onChange={(e) => set('fechaAdquisicion', e.target.value)} required />
            </label>
            <label className="af-field">
              <span>Costo (sin IVA) *</span>
              <input type="number" step="0.01" min="0.01" value={form.costoAdquisicion} onChange={(e) => set('costoAdquisicion', e.target.value)} required />
            </label>
          </div>
        </fieldset>

        {depreciable && (
          <fieldset disabled={bloqueado}>
            <legend>Depreciación (línea recta)</legend>
            <div className="af-grid af-grid-3">
              <label className="af-field">
                <span>Inicio de depreciación</span>
                <input type="date" value={form.fechaInicioDepreciacion} onChange={(e) => set('fechaInicioDepreciacion', e.target.value)} />
                <small className="af-ayuda">Vacío = mes de adquisición</small>
              </label>
              <label className="af-field">
                <span>Vida útil (meses)</span>
                <input type="number" min="1" max="1200" value={form.vidaUtilMeses} onChange={(e) => set('vidaUtilMeses', e.target.value)}
                  placeholder={vidaDefecto ? `${vidaDefecto} (categoría)` : ''} />
              </label>
              <label className="af-field">
                <span>Valor residual</span>
                <input type="number" step="0.01" min="0" value={form.valorResidual} onChange={(e) => set('valorResidual', e.target.value)}
                  placeholder={residualDefecto ? `${residualDefecto} (categoría)` : '0.00'} />
              </label>
              {form.origenAlta === 'SALDO_INICIAL' && (
                <label className="af-field">
                  <span>Depreciación acumulada previa</span>
                  <input type="number" step="0.01" min="0" value={form.depreciacionAcumuladaInicial}
                    onChange={(e) => set('depreciacionAcumuladaInicial', e.target.value)} />
                  <small className="af-ayuda">La que ya está registrada en libros antes de AELA</small>
                </label>
              )}
              <div className="af-cuota af-col-2">
                Cuota mensual estimada: <strong>${formatMoney(cuota)}</strong>
                {vida > 0 && <> · {Math.floor(vida / 12)} año(s){vida % 12 ? ` ${vida % 12} mes(es)` : ''}</>}
              </div>
            </div>
          </fieldset>
        )}

        {!editando && form.origenAlta !== 'SALDO_INICIAL' && (
          <fieldset>
            <legend>Contabilización del alta</legend>
            <label className="af-check">
              <input type="checkbox" checked={form.contabilizarAlta} onChange={(e) => set('contabilizarAlta', e.target.checked)} />
              Generar asiento: Debe {categoria?.cuentaActivo ? `${categoria.cuentaActivo.codigo} ${categoria.cuentaActivo.nombre}` : 'cuenta de activo de la categoría'} / Haber contrapartida
            </label>
            {form.origenAlta === 'COMPRA_REGISTRADA' && (
              <p className="af-ayuda">
                Si la compra ya se contabilizó directamente en la cuenta del activo, deje esta opción desmarcada. Si se registró como gasto o
                compras, márquela y elija esa cuenta como contrapartida para reclasificarla.
              </p>
            )}
            {form.contabilizarAlta && (
              <div className="af-grid af-grid-2">
                <SelectCuenta label="Cuenta contrapartida" value={form.cuentaContrapartidaId} cuentas={cuentas} requerido
                  onChange={(v) => set('cuentaContrapartidaId', v)} ayuda="Caja, bancos, cuentas por pagar o la cuenta a reclasificar" />
              </div>
            )}
          </fieldset>
        )}

        <fieldset>
          <legend>Ficha técnica y mantenimiento</legend>
          <div className="af-grid af-grid-3">
            <label className="af-field">
              <span>Condición física</span>
              <select value={form.condicion} onChange={(e) => set('condicion', e.target.value)}>
                {Object.entries(CONDICION_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            <label className="af-field">
              <span>Garantía hasta</span>
              <input type="date" value={form.garantiaHasta} onChange={(e) => set('garantiaHasta', e.target.value)} />
            </label>
            <span />
            <label className="af-field">
              <span>Mantenimiento preventivo cada (meses)</span>
              <input type="number" min="1" max="120" value={form.frecuenciaMantenimientoMeses} onChange={(e) => set('frecuenciaMantenimientoMeses', e.target.value)}
                placeholder="Sin plan" />
            </label>
            <label className="af-field">
              <span>Próximo mantenimiento</span>
              <input type="date" value={form.proximoMantenimiento} onChange={(e) => set('proximoMantenimiento', e.target.value)} />
              {form.frecuenciaMantenimientoMeses && !form.proximoMantenimiento && <small className="af-ayuda">Vacío = hoy + la frecuencia</small>}
            </label>
          </div>
          {categoria?.camposFicha?.length > 0 && (
            <>
              <p className="af-ayuda af-subtitulo-ficha">Datos técnicos de {categoria.nombre}</p>
              <CamposFichaInputs campos={categoria.camposFicha} valores={form.especificaciones}
                onChange={(clave, valor) => setForm((f) => ({ ...f, especificaciones: { ...f.especificaciones, [clave]: valor } }))} />
            </>
          )}
        </fieldset>

        <label className="af-field">
          <span>Observaciones</span>
          <textarea rows={2} value={form.observaciones || ''} onChange={(e) => set('observaciones', e.target.value)} />
        </label>

        <div className="af-modal-actions">
          <button type="button" className="af-btn af-btn-secondary" onClick={onClose}>Cancelar</button>
          <AccionEscritura type="submit" className="af-btn af-btn-primary" disabled={guardando}>{guardando ? 'Guardando…' : 'Guardar'}</AccionEscritura>
        </div>
      </form>
    </Modal>
  );
}

// ─── Baja / venta ────────────────────────────────────────────────────────────
function FormBaja({ activo, onClose, onSaved }) {
  const cuentas = useCuentasMovimiento();
  const [form, setForm] = useState({
    tipo: 'BAJA', fecha: new Date().toISOString().slice(0, 10), motivo: '', valorVenta: '',
    cuentaContrapartidaId: '', cuentaGananciaId: '', cuentaPerdidaId: '',
    trasladarSuperavit: true, cuentaResultadosAcumuladosId: '', facturaVentaId: '', tarifaIvaVenta: '',
  });
  const [calculo, setCalculo] = useState(null);
  const [facturas, setFacturas] = useState([]);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');
  const set = (campo, valor) => setForm((f) => ({ ...f, [campo]: valor }));

  useEffect(() => {
    api.get('/activos-fijos/cuentas-sugeridas').then((r) => {
      const s = r.data?.data || {};
      setForm((f) => ({
        ...f,
        cuentaGananciaId: f.cuentaGananciaId || (s.ganancia ? String(s.ganancia.id) : ''),
        cuentaPerdidaId: f.cuentaPerdidaId || (s.perdida ? String(s.perdida.id) : ''),
        cuentaResultadosAcumuladosId: f.cuentaResultadosAcumuladosId || (s.resultadosAcumulados ? String(s.resultadosAcumulados.id) : ''),
      }));
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (form.tipo !== 'VENTA' || facturas.length) return;
    api.get('/activos-fijos/facturas-venta').then((r) => setFacturas(r.data?.data || [])).catch(() => {});
  }, [form.tipo, facturas.length]);

  const facturaSel = facturas.find((x) => String(x.id) === String(form.facturaVentaId));
  const tarifasFactura = facturaSel ? [15, 12, 5, 0].filter((t) => facturaSel[`subtotal${t}`] > 0) : [];
  const elegirFactura = (id) => {
    const fx = facturas.find((x) => String(x.id) === String(id));
    const tarifas = fx ? [15, 12, 5, 0].filter((t) => fx[`subtotal${t}`] > 0) : [];
    setForm((p) => ({
      ...p,
      facturaVentaId: id,
      tarifaIvaVenta: tarifas.length ? String(tarifas[0]) : '',
      valorVenta: p.valorVenta || (fx && tarifas.length === 1 ? String(fx[`subtotal${tarifas[0]}`]) : p.valorVenta),
    }));
  };

  useEffect(() => {
    const t = setTimeout(() => {
      api.get(`/activos-fijos/${activo.id}/baja/calculo`, { params: { tipo: form.tipo, valorVenta: form.valorVenta || 0, fecha: form.fecha } })
        .then((r) => setCalculo(r.data?.data || null))
        .catch(() => setCalculo(null));
    }, 300);
    return () => clearTimeout(t);
  }, [activo.id, form.tipo, form.valorVenta, form.fecha]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (!window.confirm(`¿Confirma ${form.tipo === 'VENTA' ? 'la venta' : 'la baja'} de ${activo.codigo}? Se generará el asiento contable y el activo dejará de depreciarse.`)) return;
    setGuardando(true);
    try {
      const payload = { ...form };
      if (form.tipo !== 'VENTA') { payload.facturaVentaId = null; payload.tarifaIvaVenta = null; }
      const r = await api.post(`/activos-fijos/${activo.id}/baja`, payload);
      onSaved(r.data?.mensaje || 'Baja registrada');
    } catch (err) {
      setError(mensajeError(err, 'No se pudo registrar la baja'));
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Modal titulo={`Baja o venta — ${activo.codigo} ${activo.nombre}`} onClose={onClose}>
      <form onSubmit={handleSubmit} className="af-form">
        {error && <div className="af-alert af-alert-error">{error}</div>}
        <div className="af-grid af-grid-2">
          <label className="af-field">
            <span>Tipo *</span>
            <select value={form.tipo} onChange={(e) => set('tipo', e.target.value)}>
              <option value="BAJA">Baja (daño, pérdida, obsolescencia, donación)</option>
              <option value="VENTA">Venta</option>
            </select>
          </label>
          <label className="af-field">
            <span>Fecha *</span>
            <input type="date" value={form.fecha} onChange={(e) => set('fecha', e.target.value)} required />
          </label>
          <label className="af-field af-col-2">
            <span>Motivo *</span>
            <input value={form.motivo} onChange={(e) => set('motivo', e.target.value)} maxLength={500} required />
          </label>
          {form.tipo === 'VENTA' && (
            <>
              <label className="af-field">
                <span>Valor de venta (sin IVA) *</span>
                <input type="number" step="0.01" min="0.01" value={form.valorVenta} onChange={(e) => set('valorVenta', e.target.value)} required />
              </label>
              <SelectCuenta label="Cuenta del cobro" value={form.cuentaContrapartidaId} cuentas={cuentas} requerido
                onChange={(v) => set('cuentaContrapartidaId', v)}
                ayuda="Caja, bancos o CxC. Si la venta se facturó en AELA, use la cuenta de ingreso de esa factura para no duplicar el ingreso." />
              <label className="af-field">
                <span>Factura de venta emitida en AELA</span>
                <select value={form.facturaVentaId} onChange={(e) => elegirFactura(e.target.value)}>
                  <option value="">— Ninguna / facturada fuera de AELA —</option>
                  {facturas.map((x) => (
                    <option key={x.id} value={x.id}>
                      {formatFecha(x.fechaEmision)} · {x.numeroFactura} · {x.razonSocialComprador} · ${formatMoney(x.importeTotal)}
                    </option>
                  ))}
                </select>
                <small className="af-ayuda">Con la factura vinculada, la venta se informa en el F104 como venta de activo fijo (402/412/422 o 404/406)</small>
              </label>
              {facturaSel && tarifasFactura.length > 1 && (
                <label className="af-field">
                  <span>Tarifa de IVA del activo en la factura</span>
                  <select value={form.tarifaIvaVenta} onChange={(e) => set('tarifaIvaVenta', e.target.value)}>
                    {tarifasFactura.map((t) => <option key={t} value={t}>{t}% · base ${formatMoney(facturaSel[`subtotal${t}`])}</option>)}
                  </select>
                </label>
              )}
            </>
          )}
        </div>

        {calculo && (
          <div className="af-calculo">
            {calculo.mesesSinDepreciar > 0 && (
              <div className="af-alert af-alert-warn">
                Faltan {calculo.mesesSinDepreciar} mes(es) de depreciación desde {formatPeriodo(calculo.siguientePeriodo)}.
                Genérelos en la pestaña Depreciación antes de la baja para que el valor en libros sea el correcto.
              </div>
            )}
            <table className="af-tabla af-tabla-compacta">
              <tbody>
                <tr><td>Costo</td><td className="num">${formatMoney(calculo.costo)}</td></tr>
                <tr><td>(−) Depreciación acumulada</td><td className="num">${formatMoney(calculo.acumulada)}</td></tr>
                {calculo.deterioro > 0 && <tr><td>(−) Deterioro acumulado</td><td className="num">${formatMoney(calculo.deterioro)}</td></tr>}
                <tr><td><strong>Valor en libros</strong></td><td className="num"><strong>${formatMoney(calculo.valorLibros)}</strong></td></tr>
                {form.tipo === 'VENTA' && <tr><td>Valor de venta</td><td className="num">${formatMoney(calculo.valorVenta)}</td></tr>}
                {calculo.ganancia > 0 && <tr className="af-positivo"><td>Ganancia</td><td className="num">${formatMoney(calculo.ganancia)}</td></tr>}
                {calculo.perdida > 0 && <tr className="af-negativo"><td>Pérdida</td><td className="num">${formatMoney(calculo.perdida)}</td></tr>}
                {calculo.superavit > 0 && <tr><td>Superávit por revaluación en patrimonio</td><td className="num">${formatMoney(calculo.superavit)}</td></tr>}
              </tbody>
            </table>
          </div>
        )}

        {calculo?.superavit > 0 && (
          <div className="af-grid af-grid-2">
            <label className="af-check af-col-2">
              <input type="checkbox" checked={form.trasladarSuperavit} onChange={(e) => set('trasladarSuperavit', e.target.checked)} />
              Trasladar el superávit (${formatMoney(calculo.superavit)}) a resultados acumulados — NIC 16 párr. 41, sin pasar por resultados del ejercicio
            </label>
            {form.trasladarSuperavit && (
              <SelectCuenta label="Cuenta de resultados acumulados" value={form.cuentaResultadosAcumuladosId} cuentas={cuentas} requerido
                onChange={(v) => set('cuentaResultadosAcumuladosId', v)} />
            )}
          </div>
        )}

        <div className="af-grid af-grid-2">
          {calculo?.ganancia > 0 && (
            <SelectCuenta label="Cuenta de ganancia" value={form.cuentaGananciaId} cuentas={cuentas} requerido onChange={(v) => set('cuentaGananciaId', v)} />
          )}
          {calculo?.perdida > 0 && (
            <SelectCuenta label="Cuenta de pérdida" value={form.cuentaPerdidaId} cuentas={cuentas} requerido onChange={(v) => set('cuentaPerdidaId', v)} />
          )}
        </div>

        <div className="af-modal-actions">
          <button type="button" className="af-btn af-btn-secondary" onClick={onClose}>Cancelar</button>
          <AccionEscritura type="submit" className="af-btn af-btn-danger" disabled={guardando}>
            {guardando ? 'Registrando…' : form.tipo === 'VENTA' ? 'Registrar venta' : 'Dar de baja'}
          </AccionEscritura>
        </div>
      </form>
    </Modal>
  );
}

const TIPO_AJUSTE = {
  MEJORA: { label: 'Mejora (adición que aumenta el costo)', contra: 'Cuenta de pago (caja, banco, CxP)', contraRequerida: true },
  REVALUACION: { label: 'Revaluación a valor razonable (NIC 16)', contra: 'Contrapartida (vacío = superávit por revaluación)', contraRequerida: false },
  DETERIORO: { label: 'Deterioro (NIC 36)', contra: 'Gasto por deterioro (vacío = el de la categoría)', contraRequerida: false },
  REVERSION_DETERIORO: { label: 'Reversión de deterioro', contra: 'Cuenta de ingreso por reversión', contraRequerida: true },
};

function FormAjuste({ activo, onClose, onSaved }) {
  const cuentas = useCuentasMovimiento();
  const [form, setForm] = useState({
    tipo: 'MEJORA', fecha: new Date().toISOString().slice(0, 10), valor: '', nuevoValor: '',
    vidaRestanteMeses: activo.vidaRestanteMeses ? String(activo.vidaRestanteMeses) : '', descripcion: '', cuentaContrapartidaId: '',
  });
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const depreciable = activo.categoria?.depreciable !== false && activo.vidaUtilMeses > 0;
  const info = TIPO_AJUSTE[form.tipo];

  const efecto = form.tipo === 'REVALUACION'
    ? (Number(form.nuevoValor) || 0) - activo.valorLibros
    : (form.tipo === 'DETERIORO' ? -1 : 1) * (Number(form.valor) || 0);
  const despues = activo.valorLibros + efecto;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setGuardando(true);
    try {
      const r = await api.post(`/activos-fijos/${activo.id}/ajustes`, {
        ...form, cuentaContrapartidaId: form.cuentaContrapartidaId || null,
        vidaRestanteMeses: depreciable ? form.vidaRestanteMeses : null,
      });
      onSaved(r.data?.mensaje || 'Ajuste registrado');
    } catch (err) {
      setError(mensajeError(err, 'No se pudo registrar el ajuste'));
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Modal titulo={`Ajuste de valor — ${activo.codigo} ${activo.nombre}`} onClose={onClose}>
      <form onSubmit={handleSubmit} className="af-form">
        {error && <div className="af-alert af-alert-error">{error}</div>}
        <div className="af-grid af-grid-2">
          <label className="af-field af-col-2">
            <span>Tipo de ajuste *</span>
            <select value={form.tipo} onChange={(e) => set('tipo', e.target.value)}>
              {Object.entries(TIPO_AJUSTE).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
          </label>
          <label className="af-field">
            <span>Fecha *</span>
            <input type="date" value={form.fecha} onChange={(e) => set('fecha', e.target.value)} required />
            <small className="af-ayuda">Se aplica al cierre de ese mes; su depreciación debe estar registrada</small>
          </label>
          {form.tipo === 'REVALUACION' ? (
            <label className="af-field">
              <span>Nuevo valor razonable *</span>
              <input type="number" step="0.01" min="0.01" value={form.nuevoValor} onChange={(e) => set('nuevoValor', e.target.value)} required />
            </label>
          ) : (
            <label className="af-field">
              <span>Valor *</span>
              <input type="number" step="0.01" min="0.01" value={form.valor} onChange={(e) => set('valor', e.target.value)} required />
              {form.tipo === 'REVERSION_DETERIORO' && <small className="af-ayuda">Máximo: ${formatMoney(activo.deterioroAcumulado)}</small>}
            </label>
          )}
          {depreciable && (
            <label className="af-field">
              <span>Vida útil restante (meses)</span>
              <input type="number" min="0" max="1200" value={form.vidaRestanteMeses} onChange={(e) => set('vidaRestanteMeses', e.target.value)} />
              <small className="af-ayuda">Actual: {activo.vidaRestanteMeses} meses{form.tipo === 'MEJORA' ? '; amplíela si la mejora extiende la vida del bien' : ''}</small>
            </label>
          )}
          <SelectCuenta label={info.contra} value={form.cuentaContrapartidaId} cuentas={cuentas} requerido={info.contraRequerida}
            onChange={(v) => set('cuentaContrapartidaId', v)} />
          <label className="af-field af-col-2">
            <span>Descripción / sustento</span>
            <input value={form.descripcion} onChange={(e) => set('descripcion', e.target.value)} maxLength={500}
              placeholder={form.tipo === 'REVALUACION' ? 'Ej. Avalúo perito Nº 123' : ''} />
          </label>
        </div>
        <div className="af-calculo">
          <table className="af-tabla af-tabla-compacta">
            <tbody>
              <tr><td>Valor en libros actual</td><td className="num">${formatMoney(activo.valorLibros)}</td></tr>
              <tr><td>{efecto >= 0 ? 'Aumento' : 'Disminución'}</td><td className="num">${formatMoney(Math.abs(efecto))}</td></tr>
              <tr><td><strong>Valor en libros después del ajuste</strong></td><td className="num"><strong>${formatMoney(despues)}</strong></td></tr>
              {depreciable && Number(form.vidaRestanteMeses) > 0 && (
                <tr><td>Nueva cuota mensual aprox.</td><td className="num">${formatMoney(Math.max(0, despues - activo.valorResidual) / Number(form.vidaRestanteMeses))}</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="af-modal-actions">
          <button type="button" className="af-btn af-btn-secondary" onClick={onClose}>Cancelar</button>
          <AccionEscritura type="submit" className="af-btn af-btn-primary" disabled={guardando}>{guardando ? 'Registrando…' : 'Registrar ajuste'}</AccionEscritura>
        </div>
      </form>
    </Modal>
  );
}

function FormTraslado({ activo, onClose, onSaved }) {
  const [form, setForm] = useState({
    fecha: new Date().toISOString().slice(0, 10), ubicacionNueva: activo.ubicacion || '', responsableNuevo: activo.responsable || '', motivo: '',
  });
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setGuardando(true);
    try {
      const r = await api.post(`/activos-fijos/${activo.id}/traslados`, form);
      onSaved('Traslado registrado', r.data?.data);
    } catch (err) {
      setError(mensajeError(err, 'No se pudo registrar el traslado'));
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Modal titulo={`Trasladar ${activo.codigo} ${activo.nombre}`} onClose={onClose}>
      <form onSubmit={handleSubmit} className="af-form">
        {error && <div className="af-alert af-alert-error">{error}</div>}
        <p className="af-ayuda">Actual: {activo.ubicacion || 'sin ubicación'} · {activo.responsable || 'sin responsable'}</p>
        <div className="af-grid af-grid-2">
          <label className="af-field">
            <span>Fecha *</span>
            <input type="date" value={form.fecha} onChange={(e) => set('fecha', e.target.value)} required />
          </label>
          <span />
          <label className="af-field"><span>Nueva ubicación</span><input value={form.ubicacionNueva} onChange={(e) => set('ubicacionNueva', e.target.value)} maxLength={150} /></label>
          <label className="af-field"><span>Nuevo responsable / custodio</span><input value={form.responsableNuevo} onChange={(e) => set('responsableNuevo', e.target.value)} maxLength={150} /></label>
          <label className="af-field af-col-2"><span>Motivo</span><input value={form.motivo} onChange={(e) => set('motivo', e.target.value)} maxLength={500} /></label>
        </div>
        <div className="af-modal-actions">
          <button type="button" className="af-btn af-btn-secondary" onClick={onClose}>Cancelar</button>
          <AccionEscritura type="submit" className="af-btn af-btn-primary" disabled={guardando}>{guardando ? 'Guardando…' : 'Registrar traslado'}</AccionEscritura>
        </div>
      </form>
    </Modal>
  );
}

// ─── Detalle de un activo ────────────────────────────────────────────────────
function DetalleActivo({ activoId, categorias, puedeGestionar, onVolver, onToast }) {
  const [activo, setActivo] = useState(null);
  const [error, setError] = useState('');
  const [modal, setModal] = useState(null);
  const [verProyeccion, setVerProyeccion] = useState(false);

  const cargar = useCallback(async () => {
    try {
      const r = await api.get(`/activos-fijos/${activoId}`);
      setActivo(r.data?.data || null);
    } catch (err) {
      setError(mensajeError(err, 'No se pudo cargar el activo'));
    }
  }, [activoId]);

  useEffect(() => { cargar(); }, [cargar]);

  const anularAjuste = async (a) => {
    if (!window.confirm('¿Anular este ajuste? Se generará un asiento de reverso.')) return;
    try {
      const r = await api.post(`/activos-fijos/ajustes/${a.id}/anular`);
      onToast(r.data?.mensaje || 'Ajuste anulado');
      cargar();
    } catch (err) {
      setError(mensajeError(err, 'No se pudo anular el ajuste'));
    }
  };

  const eliminar = async () => {
    if (!window.confirm(`¿Eliminar ${activo.codigo}? Solo es posible si no tiene movimientos contables.`)) return;
    try {
      await api.delete(`/activos-fijos/${activo.id}`);
      onToast('Activo eliminado');
      onVolver(true);
    } catch (err) {
      setError(mensajeError(err, 'No se pudo eliminar'));
    }
  };

  if (error && !activo) return <div className="af-hub"><div className="af-alert af-alert-error">{error}</div></div>;
  if (!activo) return <div className="af-hub"><div className="af-loading">Cargando…</div></div>;

  const vigente = ['ACTIVO', 'DEPRECIADO'].includes(activo.estado);
  const depreciable = activo.categoria?.depreciable !== false;
  const tieneDepreciaciones = activo.depreciaciones.some((d) => !d.anulada);
  const baseTotal = activo.costoTotal - activo.valorResidual - activo.deterioroAcumulado;
  const pct = baseTotal > 0 ? Math.min(100, Math.round((activo.depreciacionAcumulada / baseTotal) * 100)) : 0;
  const errorPdf = (m) => setError(m);
  const recargarCon = (m) => { setError(''); onToast(m); cargar(); };

  return (
    <div className="af-hub">
      <button type="button" className="af-btn af-btn-link" onClick={() => onVolver(false)}>← Volver a activos</button>
      <div className="af-hub-header">
        <div>
          <h1 className="af-hub-title">{activo.nombre}</h1>
          <p className="af-hub-subtitle">
            {activo.codigo} · {activo.categoria?.nombre} · <span className={`af-badge af-badge-${activo.estado.toLowerCase()}`}>{ESTADO_LABEL[activo.estado]}</span>
          </p>
        </div>
        <div className="af-hub-header-actions">
          <button type="button" className="af-btn af-btn-secondary" onClick={() => abrirPdf(`/activos-fijos/${activo.id}/hoja-vida`, errorPdf)}>Hoja de vida</button>
          <button type="button" className="af-btn af-btn-secondary" onClick={() => abrirPdf(`/activos-fijos/etiquetas?ids=${activo.id}`, errorPdf)}>Etiqueta QR</button>
          <button type="button" className="af-btn af-btn-secondary" onClick={() => abrirPdf(`/activos-fijos/${activo.id}/acta`, errorPdf)}>Acta de entrega</button>
          {!vigente && <button type="button" className="af-btn af-btn-secondary" onClick={() => abrirPdf(`/activos-fijos/${activo.id}/acta-baja`, errorPdf)}>Acta de baja</button>}
          {puedeGestionar && (
            <>
              <AccionEscritura type="button" className="af-btn af-btn-secondary" onClick={() => setModal('editar')}>Editar</AccionEscritura>
              {vigente && <button type="button" className="af-btn af-btn-secondary" onClick={() => setModal('traslado')}>Trasladar</button>}
              {vigente && <button type="button" className="af-btn af-btn-secondary" onClick={() => setModal('ajuste')}>Ajuste de valor</button>}
              {vigente && <button type="button" className="af-btn af-btn-danger" onClick={() => setModal('baja')}>Baja / venta</button>}
              {vigente && !tieneDepreciaciones && !activo.asientoAltaId && !activo.tieneAjustes && (
                <AccionEscritura type="button" className="af-btn af-btn-secondary" onClick={eliminar}>Eliminar</AccionEscritura>
              )}
            </>
          )}
        </div>
      </div>
      {error && <div className="af-alert af-alert-error">{error}</div>}

      <div className="af-cards">
        <div className="af-card">
          <span>Costo</span><strong>${formatMoney(activo.costoTotal)}</strong>
          {activo.costoTotal !== activo.costoAdquisicion && <small>Original ${formatMoney(activo.costoAdquisicion)}</small>}
        </div>
        <div className="af-card"><span>Depreciación acumulada</span><strong>${formatMoney(activo.depreciacionAcumulada)}</strong></div>
        {activo.deterioroAcumulado > 0 && <div className="af-card"><span>Deterioro acumulado</span><strong>${formatMoney(activo.deterioroAcumulado)}</strong></div>}
        <div className="af-card af-card-destacada"><span>Valor en libros</span><strong>${formatMoney(activo.valorLibros)}</strong></div>
        {depreciable && <div className="af-card"><span>Depreciado</span><strong>{pct}%</strong><div className="af-progress"><div style={{ width: `${pct}%` }} /></div></div>}
      </div>

      <div className="af-detalle-grid">
        <section className="af-panel">
          <h3>Datos del activo</h3>
          <dl className="af-dl">
            <dt>Marca / modelo</dt><dd>{[activo.marca, activo.modelo].filter(Boolean).join(' · ') || '—'}</dd>
            <dt>Serie</dt><dd>{activo.serie || '—'}</dd>
            <dt>Ubicación</dt><dd>{activo.ubicacion || '—'}</dd>
            <dt>Responsable</dt><dd>{activo.responsable || '—'}</dd>
            <dt>Origen</dt><dd>{ORIGEN_LABEL[activo.origenAlta]}</dd>
            <dt>Proveedor</dt><dd>{activo.proveedorNombre || '—'}{activo.numeroFactura ? ` · Fact. ${activo.numeroFactura}` : ''}</dd>
            <dt>Adquisición</dt><dd>{formatFecha(activo.fechaAdquisicion)}</dd>
            {activo.asientoAltaNumero && <><dt>Asiento de alta</dt><dd>{activo.asientoAltaNumero}</dd></>}
            {activo.observaciones && <><dt>Observaciones</dt><dd>{activo.observaciones}</dd></>}
          </dl>
        </section>
        <section className="af-panel">
          <h3>Depreciación</h3>
          {depreciable ? (
            <dl className="af-dl">
              <dt>Método</dt><dd>Línea recta mensual</dd>
              <dt>Vida útil</dt><dd>{activo.vidaUtilMeses} meses{activo.tieneAjustes ? ` · restante ${activo.vidaRestanteMeses}` : ''}</dd>
              <dt>Inicio</dt><dd>{formatFecha(activo.fechaInicioDepreciacion)}</dd>
              <dt>Valor residual</dt><dd>${formatMoney(activo.valorResidual)}</dd>
              {activo.depreciacionAcumuladaInicial > 0 && <><dt>Acumulada previa</dt><dd>${formatMoney(activo.depreciacionAcumuladaInicial)}</dd></>}
              {activo.siguientePeriodo && activo.estado === 'ACTIVO' && <><dt>Próximo mes</dt><dd>{formatPeriodo(activo.siguientePeriodo)}</dd></>}
            </dl>
          ) : <p className="af-vacio">La categoría {activo.categoria?.nombre} no se deprecia.</p>}
          {!vigente && (
            <dl className="af-dl af-dl-baja">
              <dt>Fecha de baja</dt><dd>{formatFecha(activo.fechaBaja)}</dd>
              <dt>Motivo</dt><dd>{activo.motivoBaja}</dd>
              {activo.valorVenta != null && <><dt>Valor de venta</dt><dd>${formatMoney(activo.valorVenta)}</dd></>}
              {activo.asientoBajaNumero && <><dt>Asiento</dt><dd>{activo.asientoBajaNumero}</dd></>}
              {Number(activo.superavitTrasladado) > 0 && <><dt>Superávit trasladado</dt><dd>${formatMoney(activo.superavitTrasladado)} a resultados acumulados</dd></>}
            </dl>
          )}
        </section>
        <PanelFicha activo={activo} />
      </div>

      <PanelAdjuntos activo={activo} puedeGestionar={puedeGestionar} onCambio={recargarCon} onError={setError} />
      <PanelMantenimientos activo={activo} puedeGestionar={puedeGestionar} onCambio={recargarCon} onError={setError} />

      {depreciable && (
        <section className="af-panel">
          <div className="af-panel-header">
            <h3>{verProyeccion ? 'Tabla de depreciación proyectada' : 'Depreciaciones registradas'}</h3>
            {activo.proyeccion.length > 0 && (
              <button type="button" className="af-btn af-btn-link" onClick={() => setVerProyeccion((v) => !v)}>
                {verProyeccion ? 'Ver registradas' : `Ver proyección (${activo.proyeccion.length} meses)`}
              </button>
            )}
          </div>
          <div className="af-tabla-wrap">
            {verProyeccion ? (
              <table className="af-tabla">
                <thead><tr><th>Mes</th><th className="num">Cuota</th><th className="num">Acumulada</th><th className="num">Valor en libros</th></tr></thead>
                <tbody>
                  {activo.proyeccion.map((p) => (
                    <tr key={p.periodo}><td>{formatPeriodo(p.periodo)}</td><td className="num">{formatMoney(p.valor)}</td><td className="num">{formatMoney(p.acumulada)}</td><td className="num">{formatMoney(p.valorLibros)}</td></tr>
                  ))}
                </tbody>
              </table>
            ) : activo.depreciaciones.length === 0 ? (
              <p className="af-vacio">Aún no se registran depreciaciones.</p>
            ) : (
              <table className="af-tabla">
                <thead><tr><th>Mes</th><th className="num">Cuota</th><th className="num">Acumulada</th><th className="num">Valor en libros</th><th>Asiento</th></tr></thead>
                <tbody>
                  {activo.depreciaciones.map((d) => (
                    <tr key={d.id} className={d.anulada ? 'af-anulada' : ''}>
                      <td>{formatPeriodo(d.periodo)}{d.anulada ? ' (anulada)' : ''}</td>
                      <td className="num">{formatMoney(d.valor)}</td><td className="num">{formatMoney(d.acumulada)}</td>
                      <td className="num">{formatMoney(d.valorLibros)}</td><td>{d.asientoNumero || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      )}

      {activo.ajustes.length > 0 && (
        <section className="af-panel">
          <h3>Ajustes de valor</h3>
          <div className="af-tabla-wrap">
            <table className="af-tabla">
              <thead>
                <tr><th>Fecha</th><th>Tipo</th><th className="num">Valor</th><th className="num">Libros antes</th><th className="num">Libros después</th><th className="num">Vida rest.</th><th>Asiento</th><th>Detalle</th><th /></tr>
              </thead>
              <tbody>
                {activo.ajustes.map((a) => (
                  <tr key={a.id} className={a.anulado ? 'af-anulada' : ''}>
                    <td>{formatFecha(a.fecha)}</td>
                    <td>{TIPO_AJUSTE[a.tipo]?.label.split(' (')[0] || a.tipo}{a.anulado ? ' (anulado)' : ''}</td>
                    <td className="num">{formatMoney(a.valor)}</td>
                    <td className="num">{formatMoney(a.valorLibrosAntes)}</td>
                    <td className="num">{formatMoney(a.valorLibrosDespues)}</td>
                    <td className="num">{a.vidaRestanteMeses || '—'}</td>
                    <td>{a.asientoNumero || '—'}</td>
                    <td>{a.descripcion || ''}</td>
                    <td>{puedeGestionar && a.anulable && <AccionEscritura type="button" className="af-btn af-btn-link af-texto-peligro" onClick={() => anularAjuste(a)}>Anular</AccionEscritura>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {activo.movimientos.length > 0 && (
        <section className="af-panel">
          <h3>Traslados</h3>
          <div className="af-tabla-wrap">
            <table className="af-tabla">
              <thead><tr><th>Fecha</th><th>Ubicación</th><th>Responsable</th><th>Motivo</th><th /></tr></thead>
              <tbody>
                {activo.movimientos.map((m) => (
                  <tr key={m.id}>
                    <td>{formatFecha(m.fecha)}</td>
                    <td>{m.ubicacionAnterior || '—'} → {m.ubicacionNueva || '—'}</td>
                    <td>{m.responsableAnterior || '—'} → {m.responsableNuevo || '—'}</td>
                    <td>{m.motivo || ''}</td>
                    <td><button type="button" className="af-btn af-btn-link" onClick={() => abrirPdf(`/activos-fijos/${activo.id}/acta?movimientoId=${m.id}`, errorPdf)}>Acta</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <PanelTomasActivo tomas={activo.tomas} />

      {modal === 'ajuste' && (
        <FormAjuste activo={activo} onClose={() => setModal(null)} onSaved={(m) => { setModal(null); onToast(m); cargar(); }} />
      )}
      {modal === 'traslado' && (
        <FormTraslado
          activo={activo}
          onClose={() => setModal(null)}
          onSaved={(m, mov) => {
            setModal(null);
            onToast(m);
            cargar();
            if (mov && window.confirm('¿Generar el acta de entrega-recepción del traslado?')) {
              abrirPdf(`/activos-fijos/${activo.id}/acta?movimientoId=${mov.id}`, errorPdf);
            }
          }}
        />
      )}
      {modal === 'editar' && (
        <FormActivo
          activo={{ ...activo, tieneDepreciaciones }}
          categorias={categorias}
          onClose={() => setModal(null)}
          onSaved={(m) => { setModal(null); onToast(m); cargar(); }}
        />
      )}
      {modal === 'baja' && (
        <FormBaja activo={activo} onClose={() => setModal(null)} onSaved={(m) => { setModal(null); onToast(m); cargar(); }} />
      )}
    </div>
  );
}

// ─── Pestaña Activos ─────────────────────────────────────────────────────────
function TabActivos({ categorias, puedeGestionar, onAbrir, onNuevo, onImportar, recarga }) {
  const [activos, setActivos] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [filtros, setFiltros] = useState({ estado: 'VIGENTES', categoriaId: '', q: '' });
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelado = false;
    const t = setTimeout(async () => {
      setCargando(true);
      try {
        const r = await api.get('/activos-fijos', { params: filtros });
        if (!cancelado) setActivos(r.data?.data || []);
      } catch (err) {
        if (!cancelado) setError(mensajeError(err, 'No se pudo cargar los activos'));
      } finally {
        if (!cancelado) setCargando(false);
      }
    }, 250);
    return () => { cancelado = true; clearTimeout(t); };
  }, [filtros, recarga]);

  const exportar = () => descargarArchivo('/activos-fijos/exportar', 'Activos-Fijos.xlsx', () => setError('No se pudo exportar'), filtros);
  const etiquetas = () => abrirPdf(`/activos-fijos/etiquetas?ids=${activos.map((a) => a.id).join(',')}`, setError);

  const totales = useMemo(() => activos.reduce((t, a) => ({
    costo: t.costo + a.costoTotal,
    acumulada: t.acumulada + a.depreciacionAcumulada + a.deterioroAcumulado,
    libros: t.libros + a.valorLibros,
  }), { costo: 0, acumulada: 0, libros: 0 }), [activos]);
  const hayDeterioro = activos.some((a) => a.deterioroAcumulado > 0);

  return (
    <>
      <div className="af-toolbar">
        <input className="af-buscar" placeholder="Buscar por código, nombre, serie, ubicación o responsable…"
          value={filtros.q} onChange={(e) => setFiltros((f) => ({ ...f, q: e.target.value }))} />
        <select value={filtros.categoriaId} onChange={(e) => setFiltros((f) => ({ ...f, categoriaId: e.target.value }))}>
          <option value="">Todas las categorías</option>
          {categorias.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
        </select>
        <select value={filtros.estado} onChange={(e) => setFiltros((f) => ({ ...f, estado: e.target.value }))}>
          <option value="VIGENTES">Vigentes</option>
          <option value="ACTIVO">En depreciación</option>
          <option value="DEPRECIADO">Totalmente depreciados</option>
          <option value="BAJA">De baja</option>
          <option value="VENDIDO">Vendidos</option>
          <option value="TODOS">Todos</option>
        </select>
        <button type="button" className="af-btn af-btn-secondary" onClick={exportar}>Exportar Excel</button>
        <button type="button" className="af-btn af-btn-secondary" onClick={etiquetas} disabled={!activos.length}
          title="Etiquetas con código QR de los activos listados (A4, 24 por hoja)">Etiquetas QR</button>
        {puedeGestionar && <AccionEscritura type="button" className="af-btn af-btn-secondary" onClick={onImportar} disabled={!categorias.length}>Importar Excel</AccionEscritura>}
        {puedeGestionar && <AccionEscritura type="button" className="af-btn af-btn-primary" onClick={onNuevo} disabled={!categorias.length}>+ Nuevo activo</AccionEscritura>}
      </div>
      {error && <div className="af-alert af-alert-error">{error}</div>}
      {cargando ? <div className="af-loading">Cargando activos…</div> : activos.length === 0 ? (
        <div className="af-vacio-block">
          <p>{categorias.length ? 'No hay activos con estos filtros.' : 'Primero cree las categorías de activos en la pestaña Categorías.'}</p>
        </div>
      ) : (
        <div className="af-tabla-wrap">
          <table className="af-tabla af-tabla-click">
            <thead>
              <tr>
                <th>Código</th><th>Nombre</th><th>Categoría</th><th>Ubicación</th><th>Adquisición</th>
                <th className="num">Costo</th><th className="num">{hayDeterioro ? 'Dep. y deterioro' : 'Dep. acumulada'}</th><th className="num">Valor en libros</th><th>Estado</th>
              </tr>
            </thead>
            <tbody>
              {activos.map((a) => (
                <tr key={a.id} onClick={() => onAbrir(a.id)} tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') onAbrir(a.id); }}>
                  <td className="af-codigo">{a.codigo}</td>
                  <td>{a.nombre}{a.serie ? <small className="af-sub">S/N {a.serie}</small> : null}</td>
                  <td>{a.categoria?.nombre}</td>
                  <td>{a.ubicacion || '—'}</td>
                  <td>{formatFecha(a.fechaAdquisicion)}</td>
                  <td className="num">{formatMoney(a.costoTotal)}</td>
                  <td className="num">{formatMoney(a.depreciacionAcumulada + a.deterioroAcumulado)}</td>
                  <td className="num"><strong>{formatMoney(a.valorLibros)}</strong></td>
                  <td><span className={`af-badge af-badge-${a.estado.toLowerCase()}`}>{ESTADO_LABEL[a.estado]}</span></td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={5}>{activos.length} activo(s)</td>
                <td className="num">{formatMoney(totales.costo)}</td>
                <td className="num">{formatMoney(totales.acumulada)}</td>
                <td className="num">{formatMoney(totales.libros)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </>
  );
}

// ─── Pestaña Depreciación ────────────────────────────────────────────────────
function TabDepreciacion({ periodoSugerido, puedeGestionar, onCambio, onToast }) {
  const [periodo, setPeriodo] = useState(periodoSugerido || periodoActual());
  const [previa, setPrevia] = useState(null);
  const [historial, setHistorial] = useState([]);
  const [cargando, setCargando] = useState(false);
  const [procesando, setProcesando] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { if (periodoSugerido) setPeriodo(periodoSugerido); }, [periodoSugerido]);

  const cargarHistorial = useCallback(() => {
    api.get('/activos-fijos/depreciacion/historial').then((r) => setHistorial(r.data?.data || [])).catch(() => {});
  }, []);

  const cargarPrevia = useCallback(async () => {
    if (!periodo) return;
    setCargando(true);
    setError('');
    try {
      const r = await api.get('/activos-fijos/depreciacion/previa', { params: { periodo } });
      setPrevia(r.data?.data || null);
    } catch (err) {
      setPrevia(null);
      setError(mensajeError(err, 'No se pudo calcular la depreciación'));
    } finally {
      setCargando(false);
    }
  }, [periodo]);

  useEffect(() => { cargarHistorial(); }, [cargarHistorial]);
  useEffect(() => { cargarPrevia(); }, [cargarPrevia]);

  const generar = async () => {
    if (!window.confirm(`Se registrará la depreciación de ${formatPeriodo(periodo)} por $${formatMoney(previa.total)} con su asiento contable. ¿Continuar?`)) return;
    setProcesando(true);
    setError('');
    try {
      const r = await api.post('/activos-fijos/depreciacion/generar', { periodo });
      onToast(r.data?.mensaje || 'Depreciación registrada');
      cargarHistorial();
      cargarPrevia();
      onCambio();
    } catch (err) {
      setError(mensajeError(err, 'No se pudo registrar la depreciación'));
    } finally {
      setProcesando(false);
    }
  };

  const anular = async (p) => {
    if (!window.confirm(`¿Anular la depreciación de ${formatPeriodo(p)}? Se generará un asiento de reverso.`)) return;
    setError('');
    try {
      const r = await api.post('/activos-fijos/depreciacion/anular', { periodo: p });
      onToast(r.data?.mensaje || 'Depreciación anulada');
      cargarHistorial();
      cargarPrevia();
      onCambio();
    } catch (err) {
      setError(mensajeError(err, 'No se pudo anular'));
    }
  };

  return (
    <>
      <div className="af-toolbar">
        <label className="af-field af-field-inline">
          <span>Mes</span>
          <input type="month" value={periodo} onChange={(e) => setPeriodo(e.target.value)} />
        </label>
        {periodoSugerido && periodo !== periodoSugerido && (
          <button type="button" className="af-btn af-btn-link" onClick={() => setPeriodo(periodoSugerido)}>
            Ir al mes pendiente ({formatPeriodo(periodoSugerido)})
          </button>
        )}
        <div className="af-spacer" />
        {puedeGestionar && (
          <AccionEscritura type="button" className="af-btn af-btn-primary" onClick={generar}
            disabled={procesando || cargando || !previa?.items.length || previa?.sinCuentas.length > 0}>
            {procesando ? 'Registrando…' : 'Registrar depreciación del mes'}
          </AccionEscritura>
        )}
      </div>
      {error && <div className="af-alert af-alert-error">{error}</div>}

      {cargando ? <div className="af-loading">Calculando…</div> : previa && (
        <>
          {previa.sinCuentas.length > 0 && (
            <div className="af-alert af-alert-error">
              Configure las cuentas de gasto y depreciación acumulada de: {previa.sinCuentas.join(', ')} (pestaña Categorías).
            </div>
          )}
          {previa.pendientes.length > 0 && (
            <div className="af-alert af-alert-warn">
              {previa.pendientes.length} activo(s) tienen meses anteriores sin depreciar
              (desde {formatPeriodo(previa.pendientes.map((p) => p.periodoEsperado).sort()[0])}). Registre esos meses primero, en orden.
            </div>
          )}
          {previa.items.length === 0 ? (
            <div className="af-vacio-block"><p>No hay depreciación por registrar en {formatPeriodo(periodo)}.</p></div>
          ) : (
            <div className="af-tabla-wrap">
              <table className="af-tabla">
                <thead>
                  <tr><th>Código</th><th>Activo</th><th>Categoría</th><th className="num">Cuota</th><th className="num">Acumulada</th><th className="num">Valor en libros</th></tr>
                </thead>
                <tbody>
                  {previa.items.map((i) => (
                    <tr key={i.activoFijoId}>
                      <td className="af-codigo">{i.codigo}</td><td>{i.nombre}</td><td>{i.categoriaNombre}</td>
                      <td className="num">{formatMoney(i.valor)}</td><td className="num">{formatMoney(i.acumulada)}</td><td className="num">{formatMoney(i.valorLibros)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr><td colSpan={3}>{previa.items.length} activo(s) · asiento al {formatFecha(previa.fecha)}</td><td className="num">{formatMoney(previa.total)}</td><td colSpan={2} /></tr>
                </tfoot>
              </table>
            </div>
          )}
          {previa.omitidos.filter((o) => o.estado !== 'PENDIENTE_ANTERIOR').length > 0 && (
            <details className="af-omitidos">
              <summary>Activos sin cuota este mes ({previa.omitidos.filter((o) => o.estado !== 'PENDIENTE_ANTERIOR').length})</summary>
              <ul>
                {previa.omitidos.filter((o) => o.estado !== 'PENDIENTE_ANTERIOR').map((o) => (
                  <li key={o.activoFijoId}>{o.codigo} {o.nombre} — {ESTADO_DEP_LABEL[o.estado] || o.estado}</li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}

      <section className="af-panel">
        <h3>Historial de depreciaciones</h3>
        {historial.length === 0 ? <p className="af-vacio">Aún no se ha registrado ninguna depreciación.</p> : (
          <div className="af-tabla-wrap">
            <table className="af-tabla">
              <thead><tr><th>Mes</th><th className="num">Activos</th><th className="num">Total</th><th>Asiento</th><th>Estado</th><th /></tr></thead>
              <tbody>
                {historial.map((h) => (
                  <tr key={`${h.periodo}-${h.anulada}-${h.asientoId}`} className={h.anulada ? 'af-anulada' : ''}>
                    <td>{formatPeriodo(h.periodo)}</td><td className="num">{h.activos}</td><td className="num">{formatMoney(h.total)}</td>
                    <td>{h.asientoNumero || '—'}</td><td>{h.anulada ? 'Anulada' : 'Registrada'}</td>
                    <td>{puedeGestionar && h.anulable && <AccionEscritura type="button" className="af-btn af-btn-link af-texto-peligro" onClick={() => anular(h.periodo)}>Anular</AccionEscritura>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

// ─── Pestaña Categorías ──────────────────────────────────────────────────────
function FormCategoria({ categoria, onClose, onSaved }) {
  const cuentas = useCuentasMovimiento();
  const [form, setForm] = useState(() => ({
    codigo: '', nombre: '', vidaUtilAnios: '', porcentajeValorResidual: 0, depreciable: true,
    cuentaActivoId: '', cuentaDepAcumuladaId: '', cuentaGastoDepId: '', activo: true,
    cuentaDeterioroAcumId: '', cuentaGastoDeterioroId: '', cuentaSuperavitRevalId: '', vidaUtilTributariaAnios: '',
    ...(categoria || {}),
    camposFicha: categoria?.camposFicha || [],
    ...(categoria ? { vidaUtilTributariaAnios: categoria.vidaUtilTributariaAnios ?? '' } : {}),
  }));
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');
  const set = (campo, valor) => setForm((f) => ({ ...f, [campo]: valor }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setGuardando(true);
    const payload = {
      codigo: form.codigo, nombre: form.nombre, vidaUtilAnios: form.vidaUtilAnios, porcentajeValorResidual: form.porcentajeValorResidual,
      depreciable: form.depreciable, activo: form.activo,
      cuentaActivoId: form.cuentaActivoId || null, cuentaDepAcumuladaId: form.cuentaDepAcumuladaId || null, cuentaGastoDepId: form.cuentaGastoDepId || null,
      cuentaDeterioroAcumId: form.cuentaDeterioroAcumId || null, cuentaGastoDeterioroId: form.cuentaGastoDeterioroId || null,
      cuentaSuperavitRevalId: form.cuentaSuperavitRevalId || null, vidaUtilTributariaAnios: form.vidaUtilTributariaAnios,
      camposFicha: form.camposFicha.length ? form.camposFicha : null,
    };
    try {
      if (categoria) await api.put(`/activos-fijos/categorias/${categoria.id}`, payload);
      else await api.post('/activos-fijos/categorias', payload);
      onSaved(categoria ? 'Categoría actualizada' : 'Categoría creada');
    } catch (err) {
      setError(mensajeError(err, 'No se pudo guardar la categoría'));
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Modal titulo={categoria ? `Editar categoría ${categoria.nombre}` : 'Nueva categoría'} onClose={onClose} ancho="lg">
      <form onSubmit={handleSubmit} className="af-form">
        {error && <div className="af-alert af-alert-error">{error}</div>}
        <div className="af-grid af-grid-2">
          <label className="af-field"><span>Código *</span><input value={form.codigo} onChange={(e) => set('codigo', e.target.value)} maxLength={20} required /></label>
          <label className="af-field"><span>Nombre *</span><input value={form.nombre} onChange={(e) => set('nombre', e.target.value)} maxLength={150} required /></label>
          <label className="af-check af-col-2">
            <input type="checkbox" checked={form.depreciable} onChange={(e) => set('depreciable', e.target.checked)} />
            Se deprecia (desmarque para terrenos)
          </label>
          {form.depreciable && (
            <>
              <label className="af-field">
                <span>Vida útil (años) *</span>
                <input type="number" step="0.5" min="0.5" max="100" value={form.vidaUtilAnios} onChange={(e) => set('vidaUtilAnios', e.target.value)} required />
                <small className="af-ayuda">Máximos SRI: inmuebles 20, maquinaria y muebles 10, vehículos 5, cómputo 3</small>
              </label>
              <label className="af-field">
                <span>% valor residual</span>
                <input type="number" step="0.01" min="0" max="99" value={form.porcentajeValorResidual} onChange={(e) => set('porcentajeValorResidual', e.target.value)} />
              </label>
              <label className="af-field">
                <span>Vida útil tributaria (años)</span>
                <input type="number" step="0.5" min="0.5" max="100" value={form.vidaUtilTributariaAnios} onChange={(e) => set('vidaUtilTributariaAnios', e.target.value)}
                  placeholder="Igual a la contable" />
                <small className="af-ayuda">Para el reporte de depreciación deducible (art. 28 RLRTI)</small>
              </label>
            </>
          )}
          <SelectCuenta label="Cuenta del activo" value={form.cuentaActivoId} cuentas={cuentas} onChange={(v) => set('cuentaActivoId', v)} />
          {form.depreciable && (
            <>
              <SelectCuenta label="Depreciación acumulada" value={form.cuentaDepAcumuladaId} cuentas={cuentas} onChange={(v) => set('cuentaDepAcumuladaId', v)} />
              <SelectCuenta label="Gasto de depreciación" value={form.cuentaGastoDepId} cuentas={cuentas} onChange={(v) => set('cuentaGastoDepId', v)} />
            </>
          )}
          <p className="af-ayuda af-col-2" style={{ margin: '0.25rem 0 0' }}><strong>Ajustes de valor</strong> (deterioro y revaluación)</p>
          <SelectCuenta label="Deterioro acumulado" value={form.cuentaDeterioroAcumId} cuentas={cuentas} onChange={(v) => set('cuentaDeterioroAcumId', v)} />
          <SelectCuenta label="Gasto por deterioro" value={form.cuentaGastoDeterioroId} cuentas={cuentas} onChange={(v) => set('cuentaGastoDeterioroId', v)} />
          <SelectCuenta label="Superávit por revaluación" value={form.cuentaSuperavitRevalId} cuentas={cuentas} onChange={(v) => set('cuentaSuperavitRevalId', v)} />
          <div className="af-col-2">
            <p className="af-ayuda" style={{ margin: '0.25rem 0' }}><strong>Ficha técnica</strong> (datos que se registran en cada activo de esta categoría)</p>
            <EditorCamposFicha campos={form.camposFicha} onChange={(v) => set('camposFicha', v)} />
          </div>
          {categoria && (
            <label className="af-check af-col-2">
              <input type="checkbox" checked={form.activo} onChange={(e) => set('activo', e.target.checked)} />
              Categoría activa (disponible para nuevos activos)
            </label>
          )}
        </div>
        <p className="af-ayuda">La vida útil y el % residual son los valores por defecto para activos nuevos; no cambian los ya registrados.</p>
        <div className="af-modal-actions">
          <button type="button" className="af-btn af-btn-secondary" onClick={onClose}>Cancelar</button>
          <AccionEscritura type="submit" className="af-btn af-btn-primary" disabled={guardando}>{guardando ? 'Guardando…' : 'Guardar'}</AccionEscritura>
        </div>
      </form>
    </Modal>
  );
}

function TabCategorias({ categorias, puedeGestionar, onCambio, onToast }) {
  const [modal, setModal] = useState(null);
  const [error, setError] = useState('');

  const predeterminadas = async () => {
    setError('');
    try {
      const r = await api.post('/activos-fijos/categorias/predeterminadas');
      onToast(r.data?.mensaje || 'Categorías creadas');
      onCambio();
    } catch (err) {
      setError(mensajeError(err, 'No se pudo crear las categorías'));
    }
  };

  const eliminar = async (c) => {
    if (!window.confirm(`¿Eliminar la categoría ${c.nombre}?`)) return;
    try {
      await api.delete(`/activos-fijos/categorias/${c.id}`);
      onToast('Categoría eliminada');
      onCambio();
    } catch (err) {
      setError(mensajeError(err, 'No se pudo eliminar'));
    }
  };

  const cuenta = (c) => (c ? <span title={c.nombre}>{c.codigo}</span> : <span className="af-texto-peligro">Sin asignar</span>);

  return (
    <>
      {puedeGestionar && (
        <div className="af-toolbar">
          <AccionEscritura type="button" className="af-btn af-btn-secondary" onClick={predeterminadas}>Crear categorías predeterminadas (SRI)</AccionEscritura>
          <div className="af-spacer" />
          <AccionEscritura type="button" className="af-btn af-btn-primary" onClick={() => setModal({})}>+ Nueva categoría</AccionEscritura>
        </div>
      )}
      {error && <div className="af-alert af-alert-error">{error}</div>}
      {categorias.length === 0 ? (
        <div className="af-vacio-block">
          <p>No hay categorías. Las predeterminadas usan las vidas útiles máximas del Reglamento a la LRTI y las cuentas de su plan.</p>
        </div>
      ) : (
        <div className="af-tabla-wrap">
          <table className="af-tabla">
            <thead>
              <tr><th>Código</th><th>Nombre</th><th className="num">Vida útil</th><th className="num">% residual</th><th>Cta. activo</th><th>Cta. dep. acumulada</th><th>Cta. gasto</th><th>Cta. deterioro</th><th className="num">Activos</th><th /></tr>
            </thead>
            <tbody>
              {categorias.map((c) => (
                <tr key={c.id} className={c.activo ? '' : 'af-anulada'}>
                  <td className="af-codigo">{c.codigo}</td>
                  <td>{c.nombre}{!c.activo && ' (inactiva)'}</td>
                  <td className="num">{c.depreciable ? `${c.vidaUtilAnios} años` : 'No se deprecia'}</td>
                  <td className="num">{c.depreciable ? `${c.porcentajeValorResidual}%` : '—'}</td>
                  <td>{cuenta(c.cuentaActivo)}</td>
                  <td>{c.depreciable ? cuenta(c.cuentaDepAcumulada) : '—'}</td>
                  <td>{c.depreciable ? cuenta(c.cuentaGastoDep) : '—'}</td>
                  <td>{c.cuentaDeterioroAcum ? <span title={c.cuentaDeterioroAcum.nombre}>{c.cuentaDeterioroAcum.codigo}</span> : '—'}</td>
                  <td className="num">{c.totalActivos}</td>
                  <td className="af-acciones">
                    {puedeGestionar && <AccionEscritura type="button" className="af-btn af-btn-link" onClick={() => setModal(c)}>Editar</AccionEscritura>}
                    {puedeGestionar && c.totalActivos === 0 && <AccionEscritura type="button" className="af-btn af-btn-link af-texto-peligro" onClick={() => eliminar(c)}>Eliminar</AccionEscritura>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {modal && (
        <FormCategoria
          categoria={modal.id ? modal : null}
          onClose={() => setModal(null)}
          onSaved={(m) => { setModal(null); onToast(m); onCambio(); }}
        />
      )}
    </>
  );
}

// ─── Pestaña Reporte tributario ──────────────────────────────────────────────
function TabReporteTributario() {
  const [anio, setAnio] = useState(new Date().getFullYear());
  const [datos, setDatos] = useState(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelado = false;
    setCargando(true);
    setError('');
    api.get('/activos-fijos/reporte-tributario', { params: { anio } })
      .then((r) => { if (!cancelado) setDatos(r.data?.data || null); })
      .catch((err) => { if (!cancelado) setError(mensajeError(err, 'No se pudo generar el reporte')); })
      .finally(() => { if (!cancelado) setCargando(false); });
    return () => { cancelado = true; };
  }, [anio]);

  const exportar = async () => {
    try {
      const r = await api.get('/activos-fijos/reporte-tributario', { params: { anio, formato: 'xlsx' }, responseType: 'blob' });
      const url = URL.createObjectURL(new Blob([r.data]));
      const a = document.createElement('a');
      a.href = url;
      a.download = `Depreciacion-tributaria-${anio}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setError('No se pudo exportar');
    }
  };

  const t = datos?.totales;
  return (
    <>
      <div className="af-toolbar">
        <label className="af-field af-field-inline">
          <span>Año</span>
          <select value={anio} onChange={(e) => setAnio(Number(e.target.value))}>
            {Array.from({ length: 6 }, (_, i) => new Date().getFullYear() - i).map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
        </label>
        <div className="af-spacer" />
        <button type="button" className="af-btn af-btn-secondary" onClick={exportar} disabled={!datos?.filas.length}>Exportar Excel</button>
      </div>
      <div className="af-alert af-alert-info">
        Apoyo para la conciliación tributaria del Formulario 101. Deducible: hasta el costo histórico (con mejoras) dividido para la vida útil
        tributaria (art. 28 RLRTI). No deducibles: el exceso sobre ese límite, la depreciación del mayor valor por revaluación y el deterioro
        no realizado. Son diferencias temporarias que pueden originar impuesto diferido; valide el tratamiento con su contador.
      </div>
      {error && <div className="af-alert af-alert-error">{error}</div>}
      {cargando ? <div className="af-loading">Calculando…</div> : datos && (
        datos.filas.length === 0 ? (
          <div className="af-vacio-block"><p>No hay depreciaciones ni deterioros registrados en {anio}.</p></div>
        ) : (
          <>
            <div className="af-cards">
              <div className="af-card"><span>Depreciación contable</span><strong>${formatMoney(t.depreciacionContable)}</strong></div>
              <div className="af-card"><span>Deducible</span><strong>${formatMoney(t.depreciacionDeducible)}</strong></div>
              <div className="af-card af-card-destacada"><span>Total no deducible</span><strong>${formatMoney(t.totalNoDeducible)}</strong></div>
              {t.reversionDeterioro > 0 && <div className="af-card"><span>Reversión de deterioro</span><strong>${formatMoney(t.reversionDeterioro)}</strong></div>}
            </div>
            <div className="af-tabla-wrap">
              <table className="af-tabla">
                <thead>
                  <tr>
                    <th>Código</th><th>Activo</th><th className="num">Meses</th><th className="num">Vida cont./trib.</th>
                    <th className="num">Contable</th><th className="num">Deducible</th><th className="num">Exceso</th><th className="num">Revaluación</th><th className="num">Deterioro</th>
                  </tr>
                </thead>
                <tbody>
                  {datos.filas.map((f) => (
                    <tr key={f.activoFijoId}>
                      <td className="af-codigo">{f.codigo}</td>
                      <td>{f.nombre}<small className="af-sub">{f.categoria}</small></td>
                      <td className="num">{f.meses}</td>
                      <td className="num">{f.vidaUtilContableMeses || '—'} / {f.vidaUtilTributariaMeses || '—'}</td>
                      <td className="num">{formatMoney(f.depreciacionContable)}</td>
                      <td className="num">{formatMoney(f.depreciacionDeducible)}</td>
                      <td className="num">{formatMoney(f.noDeducibleExcesoLimite)}</td>
                      <td className="num">{formatMoney(f.noDeducibleRevaluacion)}</td>
                      <td className="num">{formatMoney(f.deterioroNoDeducible)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={4}>Totales {anio}</td>
                    <td className="num">{formatMoney(t.depreciacionContable)}</td>
                    <td className="num">{formatMoney(t.depreciacionDeducible)}</td>
                    <td className="num">{formatMoney(t.noDeducibleExcesoLimite)}</td>
                    <td className="num">{formatMoney(t.noDeducibleRevaluacion)}</td>
                    <td className="num">{formatMoney(t.deterioroNoDeducible)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </>
        )
      )}
    </>
  );
}

// ─── Importación desde Excel ─────────────────────────────────────────────────
function ModalImportar({ onClose, onImportado }) {
  const [archivo, setArchivo] = useState(null);
  const [vista, setVista] = useState(null);
  const [procesando, setProcesando] = useState(false);
  const [error, setError] = useState('');

  const descargarPlantilla = async () => {
    try {
      const r = await api.get('/activos-fijos/importacion/plantilla', { responseType: 'blob' });
      const url = URL.createObjectURL(new Blob([r.data]));
      const a = document.createElement('a');
      a.href = url;
      a.download = 'Plantilla-Activos-Fijos.xlsx';
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setError('No se pudo descargar la plantilla');
    }
  };

  const enviar = async (confirmar) => {
    if (!archivo) return;
    setError('');
    setProcesando(true);
    const fd = new FormData();
    fd.append('archivo', archivo);
    try {
      const r = await api.post(`/activos-fijos/importacion${confirmar ? '?confirmar=1' : ''}`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      if (confirmar) onImportado(r.data?.mensaje || 'Activos importados');
      else setVista(r.data?.data || null);
    } catch (err) {
      setError(mensajeError(err, 'No se pudo procesar el archivo'));
      if (err?.response?.data?.data?.errores) setVista((v) => ({ ...(v || { validas: [] }), errores: err.response.data.data.errores }));
    } finally {
      setProcesando(false);
    }
  };

  return (
    <Modal titulo="Importar activos desde Excel" onClose={onClose} ancho="lg">
      <div className="af-form">
        <p className="af-ayuda" style={{ marginTop: 0 }}>
          Para cargar los activos que ya están en libros: entran como <strong>saldo inicial</strong> (sin asiento), con su depreciación
          acumulada al corte. Descargue la plantilla, complétela y cárguela; primero se valida y luego confirma. Se importa todo o nada.
        </p>
        {error && <div className="af-alert af-alert-error">{error}</div>}
        <div className="af-toolbar">
          <button type="button" className="af-btn af-btn-secondary" onClick={descargarPlantilla}>Descargar plantilla</button>
          <input type="file" accept=".xlsx,.xls" onChange={(e) => { setArchivo(e.target.files?.[0] || null); setVista(null); }} />
          <AccionEscritura type="button" className="af-btn af-btn-primary" onClick={() => enviar(false)} disabled={!archivo || procesando}>
            {procesando && !vista ? 'Validando…' : 'Validar archivo'}
          </AccionEscritura>
        </div>
        {vista && (
          <>
            {vista.errores?.length > 0 && (
              <div className="af-alert af-alert-error">
                <strong>{vista.errores.length} fila(s) con errores — corrija el archivo y vuelva a validarlo:</strong>
                <ul style={{ margin: '0.4rem 0 0', paddingLeft: '1.2rem' }}>
                  {vista.errores.slice(0, 50).map((e) => <li key={e.fila}>Fila {e.fila}{e.nombre ? ` (${e.nombre})` : ''}: {e.mensaje}</li>)}
                </ul>
              </div>
            )}
            {vista.validas?.length > 0 && (
              <div className="af-tabla-wrap" style={{ maxHeight: 320, overflowY: 'auto' }}>
                <table className="af-tabla af-tabla-compacta">
                  <thead><tr><th>Fila</th><th>Código</th><th>Nombre</th><th>Categoría</th><th className="num">Costo</th><th className="num">Dep. acumulada</th></tr></thead>
                  <tbody>
                    {vista.validas.map((v) => (
                      <tr key={v.fila}>
                        <td>{v.fila}</td><td className="af-codigo">{v.codigo || 'Automático'}</td><td>{v.nombre}</td><td>{v.categoria}</td>
                        <td className="num">{formatMoney(v.costo)}</td><td className="num">{formatMoney(v.depreciacionAcumuladaInicial)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
        <div className="af-modal-actions">
          <button type="button" className="af-btn af-btn-secondary" onClick={onClose}>Cerrar</button>
          <AccionEscritura type="button" className="af-btn af-btn-primary" onClick={() => enviar(true)}
            disabled={!vista || !vista.validas?.length || vista.errores?.length > 0 || procesando}>
            {procesando && vista ? 'Importando…' : `Importar ${vista?.validas?.length || 0} activo(s)`}
          </AccionEscritura>
        </div>
      </div>
    </Modal>
  );
}

// ─── Hub principal ───────────────────────────────────────────────────────────
export default function ActivosFijosHub() {
  const { usuario } = useAuth();
  const puedeGestionar = tienePermiso(usuario?.rol, 'contabilidad.gestionar', usuario?.permisosExtra);
  const [tab, setTab] = useState('activos');
  const [categorias, setCategorias] = useState([]);
  const [resumen, setResumen] = useState(null);
  const [activoSeleccionado, setActivoSeleccionado] = useState(null);
  const [nuevo, setNuevo] = useState(false);
  const [importar, setImportar] = useState(false);
  const [recarga, setRecarga] = useState(0);
  const [toast, setToast] = useState('');
  const [alertas, setAlertas] = useState(null);

  const cargarBase = useCallback(() => {
    api.get('/activos-fijos/alertas', { params: { dias: 30 } }).then((r) => setAlertas(r.data?.data || null)).catch(() => {});
    api.get('/activos-fijos/categorias').then((r) => setCategorias(r.data?.data || [])).catch(() => {});
    api.get('/activos-fijos/resumen').then((r) => setResumen(r.data?.data || null)).catch(() => {});
  }, []);

  useEffect(() => { cargarBase(); }, [cargarBase]);

  // Enlace directo desde el QR de la etiqueta: /activos-fijos?codigo=AF-00001
  useEffect(() => {
    const codigo = new URLSearchParams(window.location.search).get('codigo');
    if (!codigo) return;
    api.get(`/activos-fijos/por-codigo/${encodeURIComponent(codigo)}`)
      .then((r) => { if (r.data?.data?.id) setActivoSeleccionado(r.data.data.id); })
      .catch((err) => setToast(mensajeError(err, `No se encontró el activo ${codigo}`)))
      .finally(() => window.history.replaceState(null, '', window.location.pathname));
  }, []);

  const mostrarToast = useCallback((m) => {
    setToast(m);
    setTimeout(() => setToast(''), 4000);
  }, []);

  const refrescar = useCallback(() => {
    cargarBase();
    setRecarga((n) => n + 1);
  }, [cargarBase]);

  if (activoSeleccionado) {
    return (
      <>
        {toast && <div className="af-toast">{toast}</div>}
        <DetalleActivo
          activoId={activoSeleccionado}
          categorias={categorias}
          puedeGestionar={puedeGestionar}
          onToast={mostrarToast}
          onVolver={() => { setActivoSeleccionado(null); refrescar(); }}
        />
      </>
    );
  }

  const t = resumen?.totales;
  return (
    <div className="af-hub">
      {toast && <div className="af-toast">{toast}</div>}
      <div className="af-hub-header">
        <div>
          <h1 className="af-hub-title">Activos Fijos</h1>
          <p className="af-hub-subtitle">Propiedad, planta y equipo: registro, depreciación, mantenimiento, toma física y bajas con su asiento contable</p>
        </div>
      </div>

      <div className="af-cards">
        <div className="af-card"><span>Activos vigentes</span><strong>{t?.activos ?? '—'}</strong></div>
        <div className="af-card"><span>Costo histórico</span><strong>${formatMoney(t?.costo)}</strong></div>
        <div className="af-card"><span>Depreciación acumulada</span><strong>${formatMoney(t?.acumulada)}</strong></div>
        {t?.deterioro > 0 && <div className="af-card"><span>Deterioro acumulado</span><strong>${formatMoney(t.deterioro)}</strong></div>}
        <div className="af-card af-card-destacada"><span>Valor en libros</span><strong>${formatMoney(t?.valorLibros)}</strong></div>
        <div className="af-card">
          <span>Última depreciación</span>
          <strong>{resumen?.ultimoPeriodoDepreciado ? formatPeriodo(resumen.ultimoPeriodoDepreciado) : 'Ninguna'}</strong>
          {resumen?.periodoSugerido && <small>Pendiente: {formatPeriodo(resumen.periodoSugerido)}</small>}
        </div>
      </div>

      <AvisoAlertas alertas={alertas} onVer={() => setTab('mantenimiento')} />

      <MenuSecciones>
        <div className="af-tabs" role="tablist">
          {[['activos', 'Activos'], ['depreciacion', 'Depreciación'], ['mantenimiento', 'Mantenimiento'], ['toma', 'Toma física'],
            ['tributario', 'Reporte tributario'], ['categorias', 'Categorías']].map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} className={`af-tab ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>
              {label}
              {k === 'categorias' && <span className="af-tab-count">{categorias.length}</span>}
            </button>
          ))}
        </div>
      </MenuSecciones>

      {tab === 'activos' && (
        <TabActivos categorias={categorias} puedeGestionar={puedeGestionar} recarga={recarga}
          onAbrir={setActivoSeleccionado} onNuevo={() => setNuevo(true)} onImportar={() => setImportar(true)} />
      )}
      {tab === 'mantenimiento' && (
        <TabMantenimiento puedeGestionar={puedeGestionar} onAbrir={setActivoSeleccionado} onToast={mostrarToast} onCambio={cargarBase} />
      )}
      {tab === 'toma' && (
        <TabTomaFisica categorias={categorias} puedeGestionar={puedeGestionar} onAbrir={setActivoSeleccionado} onToast={mostrarToast} onCambio={cargarBase} />
      )}
      {tab === 'tributario' && <TabReporteTributario />}
      {tab === 'depreciacion' && (
        <TabDepreciacion periodoSugerido={resumen?.periodoSugerido} puedeGestionar={puedeGestionar} onCambio={refrescar} onToast={mostrarToast} />
      )}
      {tab === 'categorias' && (
        <TabCategorias categorias={categorias} puedeGestionar={puedeGestionar} onCambio={refrescar} onToast={mostrarToast} />
      )}

      {importar && (
        <ModalImportar
          onClose={() => setImportar(false)}
          onImportado={(m) => { setImportar(false); mostrarToast(m); refrescar(); }}
        />
      )}
      {nuevo && (
        <FormActivo
          categorias={categorias}
          onClose={() => setNuevo(false)}
          onSaved={(m) => { setNuevo(false); mostrarToast(m); refrescar(); }}
        />
      )}
    </div>
  );
}
