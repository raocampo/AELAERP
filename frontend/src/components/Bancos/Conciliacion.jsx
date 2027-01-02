import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../services/api';
import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
import { useAuth } from '../../context/useAuth';
import { hoyLocal } from '../../utils/fecha';
import './Conciliacion.css';

const mensaje = (e, porDefecto) => e.response?.data?.mensaje || porDefecto;
const dinero = (n) => `${Number(n) < 0 ? '-' : ''}$${Math.abs(Number(n || 0)).toFixed(2)}`;
const dia = (v) => String(v).slice(0, 10).split('-').reverse().join('/');
const firmado = (m) => Number(m.debe) - Number(m.haber);

export default function Conciliacion() {
  const { sistema } = useAuth();
  const disponible = sistema?.planBasico === false && sistema?.bancosHabilitado;
  const [cuentas, setCuentas] = useState([]);
  const [bancoId, setBancoId] = useState('');
  const [hasta, setHasta] = useState(hoyLocal());
  const [saldo, setSaldo] = useState('');
  const [datos, setDatos] = useState(null);
  const [extracto, setExtracto] = useState(null);
  const [elegidas, setElegidas] = useState(new Set());
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    if (!disponible) return;
    api.get('/bancos').then(({ data }) => {
      const lista = data.data || [];
      setCuentas(lista);
      if (lista.length === 1) setBancoId(String(lista[0].id));
    }).catch((e) => toast.error(mensaje(e, 'No se pudieron cargar las cuentas.')));
  }, [disponible]);

  const cargar = useCallback(() => {
    if (!bancoId || !hasta) return Promise.resolve();
    return api.get(`/conciliaciones/${bancoId}`, { params: { hasta } }).then(({ data }) => setDatos({ ...data.data, bancoId }))
      .catch((e) => toast.error(mensaje(e, 'No se pudo cargar la conciliación.')));
  }, [bancoId, hasta]);
  useEffect(() => { cargar(); }, [cargar]);

  const ejecutar = async (fn, porDefecto) => {
    setOcupado(true);
    try { await fn(); await cargar(); } catch (e) { toast.error(mensaje(e, porDefecto)); } finally { setOcupado(false); }
  };
  const marcar = (ids, conciliado) => ejecutar(
    () => api.patch(`/bancos/${bancoId}/movimientos/conciliar-lote`, { ids, conciliado }), 'No se pudo marcar.');

  const subir = (e) => {
    const archivo = e.target.files?.[0];
    e.target.value = '';
    if (!archivo) return;
    const form = new FormData();
    form.append('hasta', hasta);
    form.append('archivo', archivo);
    ejecutar(async () => {
      const { data } = await api.post(`/conciliaciones/${bancoId}/extracto`, form);
      setExtracto({ ...data.data, bancoId });
      setElegidas(new Set(data.data.propuestas.map((p) => p.movimientoId)));
    }, 'No se pudo leer el extracto.');
  };
  const confirmar = () => ejecutar(async () => {
    await api.patch(`/bancos/${bancoId}/movimientos/conciliar-lote`, { ids: [...elegidas], conciliado: true });
    toast.success(`${elegidas.size} movimiento(s) conciliado(s).`);
    setElegidas(new Set());
  }, 'No se pudo conciliar.');
  const cerrar = () => {
    if (!window.confirm(`Se cerrará la conciliación hasta el ${dia(hasta)}. Los movimientos conciliados quedarán bloqueados. ¿Continuar?`)) return;
    ejecutar(async () => {
      await api.post(`/conciliaciones/${bancoId}/cerrar`, { hasta, saldoExtracto: saldo });
      toast.success('Período conciliado y cerrado.');
      setExtracto(null); setSaldo('');
    }, 'No se pudo cerrar el período.');
  };
  const reabrir = () => {
    if (!window.confirm('Se reabrirá el último período cerrado y sus movimientos podrán editarse. ¿Continuar?')) return;
    ejecutar(() => api.post(`/conciliaciones/${bancoId}/reabrir`), 'No se pudo reabrir.');
  };

  if (!disponible) return <div className="conciliacion"><p>La conciliación requiere el módulo completo de Bancos.</p></div>;

  const vista = datos && datos.bancoId === bancoId ? datos : null;
  const leido = extracto && extracto.bancoId === bancoId ? extracto : null;
  const porId = new Map((vista?.movimientos || []).map((m) => [m.id, m]));
  const pares = (leido?.propuestas || []).filter((p) => porId.get(p.movimientoId) && !porId.get(p.movimientoId).conciliado);
  const conPar = new Set((leido?.propuestas || []).map((p) => p.linea));
  const sinPar = (leido?.lineas || []).filter((_, i) => !conPar.has(i));
  const diferencia = vista && saldo !== '' ? Math.round((Number(saldo) - vista.saldoEsperado) * 100) / 100 : null;
  const cerrados = (vista?.cierres || []).filter((c) => c.estado === 'CERRADA');

  return (
    <div className="conciliacion">
      <h1>Conciliación bancaria</h1>
      <div className="conc-card conc-barra">
        <label>Cuenta
          <select value={bancoId} onChange={(e) => { setBancoId(e.target.value); setSaldo(''); }}>
            <option value="">Seleccione</option>
            {cuentas.map((c) => <option key={c.id} value={c.id}>{c.nombre} · {c.numeroCuenta}</option>)}
          </select>
        </label>
        <label>Fecha de corte<input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} /></label>
        <label>Saldo según el extracto<input type="number" step="0.01" value={saldo} onChange={(e) => setSaldo(e.target.value)} /></label>
      </div>

      {vista && (
        <>
          <div className="conc-card conc-resumen">
            <span>Saldo en libros<strong>{dinero(vista.saldoLibro)}</strong></span>
            <span>Ingresos sin acreditar<strong>− {dinero(vista.ingresosPendientes)}</strong></span>
            <span>Salidas sin debitar<strong>+ {dinero(vista.salidasPendientes)}</strong></span>
            <span>Debe mostrar el extracto<strong>{dinero(vista.saldoEsperado)}</strong></span>
            {diferencia !== null && <span>Diferencia<strong className={diferencia === 0 ? 'ok' : 'mal'}>{dinero(diferencia)}</strong></span>}
          </div>
          <div className="conc-barra">
            <label className="conc-archivo">Subir extracto (Excel o CSV)<input type="file" accept=".xlsx,.xls,.csv,.txt" onChange={subir} disabled={ocupado} /></label>
            <AccionEscritura type="button" className="btn-primary" disabled={ocupado || diferencia !== 0} onClick={cerrar}>Cerrar período</AccionEscritura>
          </div>

          {leido && (
            <section className="conc-card">
              <h2>Coincidencias propuestas ({pares.length})</h2>
              {pares.map((p) => {
                const l = leido.lineas[p.linea];
                const m = porId.get(p.movimientoId);
                return (
                  <label key={p.movimientoId} className="conc-fila">
                    <input type="checkbox" checked={elegidas.has(p.movimientoId)} onChange={() => setElegidas((s) => { const n = new Set(s); if (!n.delete(p.movimientoId)) n.add(p.movimientoId); return n; })} />
                    <span>{m.concepto}<small>Libro {dia(m.fecha)} · Extracto {dia(l.fecha)} {l.concepto}{p.porReferencia ? ' · misma referencia' : ''}</small></span>
                    <strong>{dinero(l.monto)}</strong>
                  </label>
                );
              })}
              {pares.length > 0 && <AccionEscritura type="button" className="btn-secondary" disabled={ocupado || elegidas.size === 0} onClick={confirmar}>Conciliar las marcadas</AccionEscritura>}
              {sinPar.length > 0 && (
                <>
                  <h2>En el extracto y no en el libro ({sinPar.length})</h2>
                  <p>Revise si falta registrarlos, por ejemplo comisiones o intereses.</p>
                  {sinPar.map((l, i) => (
                    <div key={`${l.fecha}-${i}`} className="conc-fila">
                      <span>{l.concepto || 'Sin detalle'}<small>{dia(l.fecha)}{l.referencia ? ` · ${l.referencia}` : ''}</small></span>
                      <strong>{dinero(l.monto)}</strong>
                    </div>
                  ))}
                </>
              )}
            </section>
          )}

          <section className="conc-card">
            <h2>Movimientos del libro hasta el corte ({vista.movimientos.length})</h2>
            {vista.movimientos.length === 0 && <p>No hay movimientos sin cerrar.</p>}
            {vista.movimientos.map((m) => (
              <label key={m.id} className="conc-fila">
                <input type="checkbox" checked={m.conciliado} disabled={ocupado} onChange={(e) => marcar([m.id], e.target.checked)} />
                <span>{m.concepto}<small>{dia(m.fecha)}{m.referencia || m.numero ? ` · ${m.referencia || m.numero}` : ''}</small></span>
                <strong>{dinero(firmado(m))}</strong>
              </label>
            ))}
          </section>

          {vista.cierres.length > 0 && (
            <section className="conc-card">
              <h2>Períodos cerrados</h2>
              {vista.cierres.map((c) => (
                <div key={c.id} className="conc-fila">
                  <span>Hasta {dia(c.hasta)}<small>{c.estado === 'CERRADA' ? 'Cerrado' : 'Reabierto'}</small></span>
                  <strong>{dinero(c.saldoExtracto)}</strong>
                  {c.id === cerrados[0]?.id && <AccionEscritura type="button" className="btn-secondary" disabled={ocupado} onClick={reabrir}>Reabrir</AccionEscritura>}
                </div>
              ))}
            </section>
          )}
        </>
      )}
    </div>
  );
}
