import { useState, useCallback, useContext, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import api from '../../services/api';
import AuthContext from '../../context/auth-context';
import { formatFechaCorta, hoyLocal } from '../../utils/fecha';
import DropZone from '../shared/DropZone';
import { tienePermiso } from '../../utils/roles';
import ComprasPendientesImei from '../Equipos/ComprasPendientesImei';
import { useImeiPendientesCompras } from '../Equipos/useImeiPendientes';
import './BuzonSRI.css';

const TIPO_COLORES = {
  'Factura': 'factura',
  'Liquidación de Compra': 'liquidacion',
  'Comprobante de Retención': 'retencion',
  'Nota de Crédito': 'nc',
  'Nota de Débito': 'nd',
};

const ESTADO_LABELS = {
  nuevo: { label: 'Nuevo', cls: 'chip-nuevo' },
  existe: { label: 'Ya existe', cls: 'chip-existe' },
  error: { label: 'Error', cls: 'chip-error' },
};

function formatFechaEc(fechaStr) {
  if (!fechaStr) return '—';
  const partes = String(fechaStr).split('/');
  if (partes.length === 3) return `${partes[0]}/${partes[1]}/${partes[2]}`;
  return formatFechaCorta(fechaStr);
}

// Helper: hoy y hace 30 días en formato yyyy-mm-dd
function hoyISO() { return hoyLocal(); }
function hace30DiasISO() {
  const d = new Date(); d.setDate(d.getDate() - 30);
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

const TIPOS_COMP_SRI = [
  { value: 'TODOS',                   label: 'Todos los tipos' },
  { value: '01',                      label: 'Facturas' },
  { value: '03',                      label: 'Liquidaciones de compra' },
  { value: '04',                      label: 'Notas de crédito' },
  { value: '05',                      label: 'Notas de débito' },
  { value: '07',                      label: 'Comprobantes de retención' },
];

// Segundos de espera antes del reintento automático — el problema real del
// SRI (redirección HTTP a una IP cruda) se observó en producción como una
// racha sostenida de 25-30s+ seguidos fallando, no un tropiezo de 1-2s: un
// reintento inmediato (dentro de la misma petición) casi nunca lo alcanza a
// cubrir. Reintentar como una petición NUEVA, separada por más tiempo real,
// sí le da margen a que la racha mala del SRI ya haya pasado — sin bloquear
// el navegador ni arriesgar un timeout del proxy en un lote grande.
const SEGUNDOS_REINTENTO_AUTO_SRI = 45;

// Vuelve a consultar SOLO las claves que fallaron por conectividad (nunca
// las que ya se resolvieron como 'nuevo'/'existe', ni un rechazo real del
// SRI) y fusiona el resultado nuevo en el arreglo original, preservando el
// orden. Compartido por el flujo de "Importar TXT" y el de "Por claves de
// acceso" — mismo endpoint, mismo criterio de qué reintentar.
async function reintentarConectividad(resultadosActuales) {
  const pendientes = resultadosActuales.filter((r) => r.estado === 'error' && r.conectividad);
  if (pendientes.length === 0) return { actualizados: resultadosActuales, aviso: null, reintentadas: 0 };
  const claves = pendientes.map((r) => r.clave);
  const { data } = await api.post('/buzon/consultar', { claves });
  const nuevosPorClave = new Map((data?.resultados || []).map((r) => [r.clave, r]));
  const actualizados = resultadosActuales.map((r) => nuevosPorClave.get(r.clave) || r);
  return { actualizados, aviso: data?.avisoSri || null, reintentadas: claves.length };
}

// Debe coincidir con MAX_CLAVES_LOTE en backend/routes/buzon.js —
// POST /buzon/importar re-consulta el SRI documento por documento (no es
// una lectura local como /importar-zip), así que el backend limita cada
// petición a 50 para no arriesgar un timeout del proxy en un lote grande.
// La consulta (Paso 2) ya se hacía en lotes automáticos de 50; la
// importación (Paso 3) mandaba TODO lo seleccionado de una sola vez y el
// backend la rechazaba entera por encima de 50 — "no cortar la carga" es
// justo lo que pide este helper: la misma pelea client-side por lotes que
// ya usan consultarClavesTxt/consultarClaves, pero para importar.
const BATCH_IMPORTAR_SRI = 50;

// Importa `items` (ya resueltos como 'nuevo' en la consulta) en lotes de
// BATCH_IMPORTAR_SRI, fusionando resumen y resultados de cada lote en uno
// solo — mismo contrato de respuesta que si todo hubiera cabido en una
// sola llamada. Compartido por "Importar TXT" y "Por claves de acceso".
async function importarEnLotes(items, opciones, onProgreso) {
  const total = Math.ceil(items.length / BATCH_IMPORTAR_SRI) || 1;
  const resultados = [];
  let creados = 0, omitidos = 0, errores = 0;

  for (let i = 0; i < total; i++) {
    if (onProgreso) {
      onProgreso(total > 1 ? `Importando lote ${i + 1} de ${total}...` : 'Importando...');
    }
    const lote = items.slice(i * BATCH_IMPORTAR_SRI, (i + 1) * BATCH_IMPORTAR_SRI);
    try {
      const { data } = await api.post('/buzon/importar', { items: lote, opciones });
      resultados.push(...(data?.resultados || []));
      creados  += data?.resumen?.creados  || 0;
      omitidos += data?.resumen?.omitidos || 0;
      errores  += data?.resumen?.errores  || 0;
    } catch (err) {
      // No perder los lotes YA importados con éxito por un fallo puntual
      // (ej. timeout de red) en uno intermedio — se reporta ese lote como
      // error por clave y se sigue con el resto. Reintentar más tarde con
      // la misma selección es seguro: los ya importados vuelven como
      // 'omitido' (ya existen), no se duplican.
      const mensaje = err.response?.data?.mensaje || 'Error al importar este lote';
      lote.forEach((item) => resultados.push({ clave: item.clave, estado: 'error', error: mensaje }));
      errores += lote.length;
    }
  }

  return { success: true, resumen: { creados, omitidos, errores }, resultados };
}

function esErrorCredencialesSri(err) {
  const msg = err.response?.data?.mensaje || err.message || '';
  return /credenciales|contraseña|password|clave.*incorrect/i.test(msg);
}

// Espera un job de background (jobId) haciendo polling hasta completar —
// evita el timeout de 60 s del proxy de Railway. Compartido por la consulta
// del scraper SRI y por la importación de ZIP/XML (ambos responden { jobId }
// de inmediato y procesan en background).
async function esperarJob(jobId, onProgreso, maxIntentos = 80) {
  for (let i = 0; i < maxIntentos; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    let estado;
    try {
      const { data } = await api.get(`/buzon/sri/job/${jobId}`);
      estado = data;
    } catch (pollErr) {
      // 422 = job terminó en error; extraer el mensaje del body
      if (pollErr.response?.status === 422) {
        const d = pollErr.response.data || {};
        const e = new Error(d.mensaje || 'Error procesando el job');
        e.response = { data: d };
        throw e;
      }
      throw pollErr;
    }
    if (onProgreso) onProgreso(estado.mensaje || 'Procesando...');
    if (estado.status === 'done') return { data: estado.result ?? estado };
    if (estado.status === 'error') {
      const err = new Error(estado.mensaje || estado.error || 'Error procesando el job');
      err.response = { data: { mensaje: estado.mensaje || estado.error, erroresConsulta: estado.erroresConsulta } };
      throw err;
    }
    // status === 'pending' → continuar esperando
  }
  throw new Error('Tiempo de espera agotado.');
}

// Inicia el job de consulta del scraper SRI y espera el resultado.
async function consultarSriAutomatico(payload, onProgreso) {
  const { data: inicio } = await api.post('/buzon/sri/consultar', payload);
  if (!inicio.jobId) return { data: inicio }; // respuesta directa inesperada
  try {
    return await esperarJob(inicio.jobId, onProgreso, 80); // máx ~4 min
  } catch (err) {
    if (err.message === 'Tiempo de espera agotado.') {
      throw new Error('Tiempo de espera agotado. El scraper tardó más de 4 minutos.');
    }
    throw err;
  }
}

export default function BuzonSRI() {
  const navigate = useNavigate();
  const { empresa, sistema, usuario } = useContext(AuthContext);

  const [tab, setTab] = useState('descarga');
  const [paso, setPaso] = useState(1);

  // ── Estado descarga automática ────────────────────────────
  const [dmIdentificacion, setDmIdentificacion] = useState(() => empresa?.ruc || empresa?.identificacion || '');
  const [dmPassword,       setDmPassword]       = useState('');
  const [dmFechaDesde,     setDmFechaDesde]     = useState(hace30DiasISO);
  const [dmFechaHasta,     setDmFechaHasta]     = useState(hoyISO);
  const [dmTipo,           setDmTipo]           = useState('TODOS');
  const [dmConsultando,    setDmConsultando]    = useState(false);
  const [dmProgreso,       setDmProgreso]       = useState('');
  const [dmResultados,     setDmResultados]     = useState([]);
  const [dmSeleccionados,  setDmSeleccionados]  = useState(new Set());
  const [dmPaso,           setDmPaso]           = useState(1);
  const [dmResumen,        setDmResumen]        = useState(null);
  const [dmImportando,     setDmImportando]     = useState(false);

  // ── Estado modo "Conectar desde portal SRI" ──────────────────
  const [syncModo,   setSyncModo]   = useState(false);  // false=automático, true=portal
  const [syncToken,  setSyncToken]  = useState(null);
  const [syncFase,   setSyncFase]   = useState('idle'); // idle|generando|esperando|procesando|error
  const [syncError,  setSyncError]  = useState('');
  const [syncTotal,  setSyncTotal]  = useState(null);

  const [textareaClaves, setTextareaClaves] = useState('');
  const [consultando, setConsultando] = useState(false);
  const [resultadosConsulta, setResultadosConsulta] = useState([]);

  const [seleccionados, setSeleccionados] = useState(new Set());
  const [opciones, setOpciones] = useState({
    registraInventario: false,
    creaProductos: false,
    registraCaja: false,
  });

  const [importando, setImportando] = useState(false);
  const [progresoImport, setProgresoImport] = useState('');
  const [resumenImport, setResumenImport] = useState(null);

  const [archivoZip, setArchivoZip] = useState(null);
  const [importandoZip, setImportandoZip] = useState(false);
  const [progresoZip, setProgresoZip] = useState('');
  const [resumenZip, setResumenZip] = useState(null);

  const [archivosXml, setArchivosXml]     = useState([]);
  const [importandoXml, setImportandoXml] = useState(false);
  const [progresoXml, setProgresoXml]     = useState('');
  const [resumenXml, setResumenXml]       = useState(null);

  const [archivoTxt, setArchivoTxt]       = useState(null);
  const [txtInfo, setTxtInfo]             = useState(null); // { total, claves }

  // ── Estado tab TXT (flujo completo propio) ───────────────────
  const [txtPaso,         setTxtPaso]         = useState(1);
  const [txtConsultando,  setTxtConsultando]  = useState(false);
  const [txtProgreso,     setTxtProgreso]     = useState('');
  const [txtResultados,   setTxtResultados]   = useState([]);
  const [txtSeleccionados,setTxtSeleccionados]= useState(new Set());
  const [txtImportando,   setTxtImportando]   = useState(false);
  const [txtResumen,      setTxtResumen]      = useState(null);
  const [txtAvisoSri,     setTxtAvisoSri]     = useState(null);
  const [txtReintentando, setTxtReintentando] = useState(false);
  const [txtAutoReintentoHecho, setTxtAutoReintentoHecho] = useState(false);

  const [historial, setHistorial]             = useState(null);
  const [cargandoHistorial, setCargandoHistorial] = useState(false);

  const [diagnostico, setDiagnostico]         = useState(null);

  // Módulo Equipos: compras importadas con celulares/equipos sin IMEI.
  const avisoImei = Boolean(sistema?.equiposHabilitado) && ['equipos.gestionar', 'compras.gestionar']
    .some((p) => tienePermiso(usuario?.rol, p, usuario?.permisosExtra));
  const [imeiPend, recargarImeiPend] = useImeiPendientesCompras(avisoImei);
  const [modalImei, setModalImei] = useState(false);
  const imeiBuzon = (imeiPend?.compras || []).filter((c) => c.origen === 'BUZON_SRI');
  const unidadesImeiBuzon = imeiBuzon.reduce((s, c) => s + c.lineas.reduce((t, l) => t + l.faltan, 0), 0);
  useEffect(() => {
    if (dmResumen || resumenImport || resumenZip || resumenXml || txtResumen) recargarImeiPend();
  }, [dmResumen, resumenImport, resumenZip, resumenXml, txtResumen, recargarImeiPend]);
  const [corrDiagnostico, setCorrDiagnostico] = useState(false);


  // ── Parsear archivo TXT del portal SRI ──────────────────────
  const leerTxt = (file) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      const contenido = e.target.result || '';
      const clavesEncontradas = [...new Set((contenido.match(/\b\d{49}\b/g) || []))];
      setTxtInfo({ total: clavesEncontradas.length, claves: clavesEncontradas });
      setTxtPaso(1);
      setTxtResultados([]); setTxtSeleccionados(new Set()); setTxtResumen(null); setTxtAvisoSri(null);
      if (clavesEncontradas.length === 0) {
        toast.error('No se encontraron claves de acceso (49 dígitos) en el archivo.');
      } else {
        toast.success(`${clavesEncontradas.length} clave(s) encontrada(s) en el archivo.`);
      }
    };
    reader.readAsText(file, 'utf-8');
  };

  // ── Consultar TODAS las claves del TXT en lotes automáticos ──
  const consultarClavesTxt = async () => {
    if (!txtInfo?.claves?.length) return;
    setTxtConsultando(true);
    setTxtAvisoSri(null);
    setTxtAutoReintentoHecho(false);
    const claves = txtInfo.claves;
    const BATCH  = 50;
    const total  = Math.ceil(claves.length / BATCH);
    const todos  = [];
    let aviso    = null;
    try {
      for (let i = 0; i < total; i++) {
        setTxtProgreso(`Consultando lote ${i + 1} de ${total}...`);
        const lote = claves.slice(i * BATCH, (i + 1) * BATCH);
        const res  = await api.post('/buzon/consultar', { claves: lote });
        todos.push(...(res.data?.resultados || []));
        if (res.data?.avisoSri) aviso = res.data.avisoSri;
      }
      setTxtResultados(todos);
      setTxtSeleccionados(new Set(todos.filter((r) => r.estado === 'nuevo').map((r) => r.clave)));
      setTxtAvisoSri(aviso);
      setTxtPaso(2);
      const nuevos  = todos.filter((r) => r.estado === 'nuevo').length;
      const existen = todos.filter((r) => r.estado === 'existe').length;
      if (nuevos === 0 && existen > 0) {
        toast('Todos los documentos ya están registrados en el sistema.', { icon: 'ℹ️' });
      } else if (nuevos > 0) {
        toast.success(`${nuevos} nuevo(s) de ${claves.length} — ${existen} ya existían`);
      }
    } catch (err) {
      toast.error(err.response?.data?.mensaje || 'Error al consultar el SRI');
    } finally {
      setTxtConsultando(false);
      setTxtProgreso('');
    }
  };

  // Reintenta SOLO las claves que fallaron por un problema de conectividad
  // del SRI (no las que ya se resolvieron, ni un rechazo real) — manual
  // (botón) o disparado una sola vez automáticamente, ver useEffect abajo.
  const handleReintentarTxt = async () => {
    setTxtReintentando(true);
    try {
      const { actualizados, aviso } = await reintentarConectividad(txtResultados);
      setTxtResultados(actualizados);
      setTxtSeleccionados((prev) => {
        const s = new Set(prev);
        actualizados.filter((r) => r.estado === 'nuevo').forEach((r) => s.add(r.clave));
        return s;
      });
      setTxtAvisoSri(aviso);
      const siguenFallando = actualizados.filter((r) => r.estado === 'error' && r.conectividad).length;
      const recuperadas = txtResultados.filter((r) => r.estado === 'error' && r.conectividad).length - siguenFallando;
      if (recuperadas > 0) toast.success(`${recuperadas} documento(s) recuperado(s) tras el reintento`);
      else if (siguenFallando > 0) toast('El SRI sigue sin responder para esos documentos. Puede reintentar de nuevo.', { icon: '🔄' });
    } catch (err) {
      toast.error(err.response?.data?.mensaje || 'Error al reintentar');
    } finally {
      setTxtReintentando(false);
    }
  };

  // Reintento automático ÚNICO, 45s después de la consulta inicial — el
  // problema real del SRI observado en producción dura rachas de 25-30s+,
  // así que darle ese margen antes de reintentar (como petición nueva, no
  // bloqueando la consulta original) recupera la mayoría de los casos sin
  // que el usuario tenga que hacer nada. Si tras ese intento automático
  // siguen fallando, se deja el botón manual (sin más reintentos automáticos
  // para no sorprender al usuario con actividad en segundo plano indefinida).
  useEffect(() => {
    if (txtPaso !== 2 || txtAutoReintentoHecho) return;
    const hayConectividad = txtResultados.some((r) => r.estado === 'error' && r.conectividad);
    if (!hayConectividad) return;
    const t = setTimeout(() => {
      setTxtAutoReintentoHecho(true);
      handleReintentarTxt();
    }, SEGUNDOS_REINTENTO_AUTO_SRI * 1000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [txtPaso, txtResultados, txtAutoReintentoHecho]);

  const txtToggle      = (c) => setTxtSeleccionados((p) => { const s = new Set(p); s.has(c) ? s.delete(c) : s.add(c); return s; });
  const txtToggleTodos = () => {
    const nuevos = txtResultados.filter((r) => r.estado === 'nuevo').map((r) => r.clave);
    setTxtSeleccionados(txtSeleccionados.size === nuevos.length ? new Set() : new Set(nuevos));
  };

  const importarSeleccionadosTxt = async () => {
    const items = [...txtSeleccionados].map((clave) => ({ clave }));
    if (items.length === 0) { toast.error('Seleccione al menos un documento'); return; }
    setTxtImportando(true);
    try {
      const data = await importarEnLotes(items, opciones, setTxtProgreso);
      setTxtResumen(data);
      setTxtPaso(3);
      toast.success(`${data.resumen.creados} documento(s) importado(s)`);
    } catch (err) {
      toast.error(err.response?.data?.mensaje || 'Error al importar');
    } finally {
      setTxtImportando(false);
      setTxtProgreso('');
    }
  };

  const txtReiniciar = () => {
    setArchivoTxt(null); setTxtInfo(null); setTxtPaso(1);
    setTxtResultados([]); setTxtSeleccionados(new Set()); setTxtResumen(null); setTxtAvisoSri(null);
  };

  const importarXml = async () => {
    if (archivosXml.length === 0) { toast.error('Seleccione uno o más archivos XML'); return; }
    setImportandoXml(true);
    setProgresoXml('Subiendo archivos...');
    try {
      const fd = new FormData();
      archivosXml.forEach((f) => fd.append('archivos', f));
      fd.append('opciones', JSON.stringify(opciones));
      const { data: inicio } = await api.post('/buzon/importar-xml', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      const { data } = inicio.jobId
        ? await esperarJob(inicio.jobId, setProgresoXml, 200) // máx ~10 min
        : { data: inicio };
      setResumenXml(data);
      toast.success(`${data.resumen?.creados || 0} documento(s) importado(s) desde XML`);
    } catch (err) {
      toast.error(err.response?.data?.mensaje || 'Error al procesar los XML');
    } finally {
      setImportandoXml(false);
      setProgresoXml('');
    }
  };



  const parsearClaves = () => textareaClaves
    .split(/[\n,;]+/)
    .map((c) => c.replace(/\s+/g, '').trim())
    .filter((c) => c.length === 49);

  const [avisoSri, setAvisoSri] = useState(null);
  const [reintentando, setReintentando] = useState(false);
  const [autoReintentoHecho, setAutoReintentoHecho] = useState(false);

  const consultarClaves = async () => {
    const claves = parsearClaves();
    if (claves.length === 0) { toast.error('Ingrese al menos una clave de acceso válida (49 dígitos)'); return; }
    setConsultando(true);
    setAvisoSri(null);
    setAutoReintentoHecho(false);
    const BATCH = 50;
    const total = Math.ceil(claves.length / BATCH);
    const todos = [];
    let aviso   = null;
    try {
      for (let i = 0; i < total; i++) {
        const lote = claves.slice(i * BATCH, (i + 1) * BATCH);
        const res  = await api.post('/buzon/consultar', { claves: lote });
        todos.push(...(res.data?.resultados || []));
        if (res.data?.avisoSri) aviso = res.data.avisoSri;
      }
      setResultadosConsulta(todos);
      setSeleccionados(new Set(todos.filter((r) => r.estado === 'nuevo').map((r) => r.clave)));
      setAvisoSri(aviso);
      setPaso(2);
    } catch (err) {
      toast.error(err.response?.data?.mensaje || 'Error al consultar el SRI');
    } finally {
      setConsultando(false);
    }
  };

  const handleReintentar = async () => {
    setReintentando(true);
    try {
      const { actualizados, aviso } = await reintentarConectividad(resultadosConsulta);
      setResultadosConsulta(actualizados);
      setSeleccionados((prev) => {
        const s = new Set(prev);
        actualizados.filter((r) => r.estado === 'nuevo').forEach((r) => s.add(r.clave));
        return s;
      });
      setAvisoSri(aviso);
      const siguenFallando = actualizados.filter((r) => r.estado === 'error' && r.conectividad).length;
      const recuperadas = resultadosConsulta.filter((r) => r.estado === 'error' && r.conectividad).length - siguenFallando;
      if (recuperadas > 0) toast.success(`${recuperadas} documento(s) recuperado(s) tras el reintento`);
      else if (siguenFallando > 0) toast('El SRI sigue sin responder para esos documentos. Puede reintentar de nuevo.', { icon: '🔄' });
    } catch (err) {
      toast.error(err.response?.data?.mensaje || 'Error al reintentar');
    } finally {
      setReintentando(false);
    }
  };

  // Mismo criterio que en el flujo "Importar TXT" — ver SEGUNDOS_REINTENTO_AUTO_SRI.
  useEffect(() => {
    if (paso !== 2 || autoReintentoHecho) return;
    const hayConectividad = resultadosConsulta.some((r) => r.estado === 'error' && r.conectividad);
    if (!hayConectividad) return;
    const t = setTimeout(() => {
      setAutoReintentoHecho(true);
      handleReintentar();
    }, SEGUNDOS_REINTENTO_AUTO_SRI * 1000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paso, resultadosConsulta, autoReintentoHecho]);

  const toggleSeleccion = (clave) => {
    setSeleccionados((prev) => { const s = new Set(prev); s.has(clave) ? s.delete(clave) : s.add(clave); return s; });
  };

  const toggleTodos = () => {
    const nuevos = resultadosConsulta.filter((r) => r.estado === 'nuevo').map((r) => r.clave);
    setSeleccionados(seleccionados.size === nuevos.length ? new Set() : new Set(nuevos));
  };

  const importarSeleccionados = async () => {
    const items = [...seleccionados].map((clave) => ({ clave }));
    if (items.length === 0) { toast.error('Seleccione al menos un documento'); return; }
    setImportando(true);
    try {
      const data = await importarEnLotes(items, opciones, setProgresoImport);
      setResumenImport(data);
      setPaso(3);
      toast.success(`${data.resumen.creados} documento(s) importado(s)`);
    } catch (err) {
      toast.error(err.response?.data?.mensaje || 'Error al importar');
    } finally {
      setImportando(false);
      setProgresoImport('');
    }
  };

  const reiniciar = () => { setTextareaClaves(''); setResultadosConsulta([]); setSeleccionados(new Set()); setResumenImport(null); setAvisoSri(null); setPaso(1); };

  const importarZip = async () => {
    if (!archivoZip) { toast.error('Seleccione un archivo ZIP o RAR'); return; }
    setImportandoZip(true);
    setProgresoZip('Subiendo archivo...');
    try {
      const fd = new FormData();
      fd.append('archivo', archivoZip);
      fd.append('opciones', JSON.stringify(opciones));
      const { data: inicio } = await api.post('/buzon/importar-zip', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      const { data } = inicio.jobId
        ? await esperarJob(inicio.jobId, setProgresoZip, 200) // máx ~10 min
        : { data: inicio };
      setResumenZip(data);
      toast.success(`${data.resumen?.creados || 0} documento(s) importado(s)`);
    } catch (err) {
      toast.error(err.response?.data?.mensaje || 'Error al procesar el archivo');
    } finally {
      setImportandoZip(false);
      setProgresoZip('');
    }
  };

  // ── Handlers descarga automática ─────────────────────────
  const dmConsultar = async () => {
    if (!dmIdentificacion.trim()) { toast.error('Ingrese su RUC o cédula del portal SRI'); return; }
    if (!dmPassword.trim())       { toast.error('Ingrese su clave del portal SRI'); return; }
    if (!dmFechaDesde || !dmFechaHasta) { toast.error('Seleccione el rango de fechas'); return; }
    setDmConsultando(true);
    setDmProgreso('Iniciando...');
    try {
      const res = await consultarSriAutomatico(
        {
          identificacion:  dmIdentificacion.trim(),
          password:        dmPassword,
          fechaDesde:      dmFechaDesde,
          fechaHasta:      dmFechaHasta,
          tipoComprobante: dmTipo,
        },
        (msg) => setDmProgreso(msg),
      );
      const resultados = res.data?.resultados || [];
      setDmResultados(resultados);
      setDmSeleccionados(new Set(resultados.filter((r) => r.estado === 'nuevo').map((r) => r.clave)));
      setDmPaso(2);
      if (resultados.length === 0) toast('No se encontraron comprobantes en ese período.', { icon: 'ℹ️' });
      else toast.success(`${res.data.nuevos} nuevos de ${res.data.total} comprobantes encontrados`);
    } catch (err) {
      const msg = err.response?.data?.mensaje || err.message || '';
      if (esErrorCredencialesSri(err)) {
        toast.error(msg || 'Credenciales del portal SRI incorrectas.', { duration: 7000 });
      } else if (/timeout|tiempo.*espera|no respondió/i.test(msg)) {
        toast.error(
          msg + ' Alternativamente, descargue el ZIP desde srienlinea.sri.gob.ec y use "Importar ZIP".',
          { duration: 9000 }
        );
      } else {
        toast.error(msg || 'Error al consultar el portal SRI. Intente de nuevo o use "Importar ZIP".');
      }
    } finally {
      setDmConsultando(false);
      setDmProgreso('');
    }
  };

  const dmToggle = (clave) => {
    setDmSeleccionados((prev) => { const s = new Set(prev); s.has(clave) ? s.delete(clave) : s.add(clave); return s; });
  };

  const dmToggleTodos = () => {
    const nuevos = dmResultados.filter((r) => r.estado === 'nuevo').map((r) => r.clave);
    setDmSeleccionados(dmSeleccionados.size === nuevos.length ? new Set() : new Set(nuevos));
  };

  const dmImportar = async () => {
    const items = [...dmSeleccionados].map((clave) => ({ clave }));
    if (items.length === 0) { toast.error('Seleccione al menos un documento'); return; }
    setDmImportando(true);
    try {
      const res = await api.post('/buzon/importar', { items, opciones });
      setDmResumen(res.data);
      setDmPaso(3);
      toast.success(`${res.data.resumen?.creados || 0} documento(s) importado(s)`);
    } catch (err) {
      toast.error(err.response?.data?.mensaje || 'Error al importar');
    } finally {
      setDmImportando(false);
    }
  };

  const dmReiniciar = () => {
    setDmPassword(''); setDmResultados([]); setDmSeleccionados(new Set()); setDmResumen(null); setDmPaso(1);
    setSyncToken(null); setSyncFase('idle'); setSyncError(''); setSyncTotal(null);
  };

  // ── Funciones modo "Conectar desde portal SRI" ──────────────
  const _BACKEND = (import.meta.env.VITE_API_URL || 'http://localhost:5600/api').replace(/\/api$/, '');

  const generarScript = (tokenId) =>
    `(function(){var c=[...new Set((document.body.innerText.match(/\\d{49}/g)||[]))];` +
    `if(!c.length){alert('No se encontraron comprobantes en esta página. Realice la consulta en el portal SRI primero.');return;}` +
    `navigator.sendBeacon('${_BACKEND}/api/buzon/sri/sync/${tokenId}/recibir',` +
    `new Blob([new URLSearchParams({payload:JSON.stringify({claves:c})}).toString()],` +
    `{type:'application/x-www-form-urlencoded'}));` +
    `alert('✅ '+c.length+' comprobante(s) enviado(s) a AELA. Regrese al sistema.');})()`;

  const dmIniciarSync = async () => {
    setSyncFase('generando');
    try {
      const res = await api.post('/buzon/sri/sync/iniciar', {});
      const token = res.data.tokenId;
      setSyncToken(token);
      setSyncFase('esperando');

      const iv = setInterval(async () => {
        try {
          const s = await api.get(`/buzon/sri/sync/${token}/estado`);
          const { status, total, result, error } = s.data;
          if (status === 'procesando') { setSyncFase('procesando'); setSyncTotal(total); }
          if (status === 'done') {
            clearInterval(iv);
            setSyncFase('done');
            const resultados = result?.resultados || [];
            setDmResultados(resultados);
            setDmSeleccionados(new Set(resultados.filter((r) => r.estado === 'nuevo').map((r) => r.clave)));
            setDmPaso(2);
            const nuevos = result?.nuevos ?? resultados.filter((r) => r.estado === 'nuevo').length;
            toast.success(`${nuevos} nuevos de ${total} comprobantes recibidos del portal SRI`);
          }
          if (status === 'error') {
            clearInterval(iv);
            setSyncFase('error');
            setSyncError(error || 'Error procesando comprobantes');
          }
          if (status === 'expirado') {
            clearInterval(iv);
            setSyncFase('error');
            setSyncError('La sesión expiró (30 min). Genere un nuevo script.');
          }
        } catch { /* continuar polling */ }
      }, 3000);

      // Limpiar polling tras 35 min
      setTimeout(() => clearInterval(iv), 35 * 60 * 1000);
    } catch (err) {
      setSyncFase('error');
      setSyncError(err.response?.data?.mensaje || 'No se pudo generar el script de sincronización');
    }
  };

  const ejecutarDiagnostico = async () => {
    setCorrDiagnostico(true);
    setDiagnostico(null);
    try {
      const res = await api.get('/buzon/sri/diagnostico');
      setDiagnostico(res.data?.data || null);
    } catch (err) {
      toast.error(err.response?.data?.mensaje || 'Error al ejecutar diagnóstico');
    } finally {
      setCorrDiagnostico(false);
    }
  };

  const cargarHistorial = useCallback(async () => {
    setCargandoHistorial(true);
    try {
      const res = await api.get('/buzon/historial');
      setHistorial(res.data?.data);
    } catch { toast.error('No se pudo cargar el historial'); }
    finally { setCargandoHistorial(false); }
  }, []);

  const handleTabChange = (t) => { setTab(t); if (t === 'historial' && !historial) cargarHistorial(); };

  const nuevosCount = resultadosConsulta.filter((r) => r.estado === 'nuevo').length;

  return (
    <div className="buzon-page">
      <div className="buzon-header">
        <div>
          <h1>📥 Buzón SRI</h1>
          <p>Importe documentos electrónicos recibidos: facturas de proveedores, retenciones de clientes, notas de crédito y débito.</p>
        </div>
        <div style={{ display: 'flex', gap: '.5rem' }}>
          <button
            className="btn-secondary"
            onClick={ejecutarDiagnostico}
            disabled={corrDiagnostico}
            title="Verifique la conexión con el portal SRI y el estado de Chrome"
          >
            {corrDiagnostico ? '⏳ Verificando…' : '🔍 Diagnóstico SRI'}
          </button>
        </div>
      </div>

      {unidadesImeiBuzon > 0 && (
        <div className="buzon-aviso-imei" style={{
          display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap',
          padding: '10px 12px', borderRadius: 10, background: '#fef3c7', color: '#92400e', marginBottom: 12,
        }}>
          <span>📱 <b>{unidadesImeiBuzon}</b> equipo(s) de {imeiBuzon.length} compra(s) importada(s) del buzón aún no tienen su IMEI / serie registrado.</span>
          <button type="button" className="btn-primary" onClick={() => setModalImei(true)}>Registrar IMEI</button>
        </div>
      )}
      {modalImei && (
        <ComprasPendientesImei onCerrar={() => { setModalImei(false); recargarImeiPend(); }} onCambio={recargarImeiPend} />
      )}

      {diagnostico && (
        <div className="buzon-diagnostico">
          <h4>🔍 Diagnóstico de conexión SRI</h4>
          <div className="buzon-diag-checks">
            {diagnostico.checks?.map((c, i) => (
              <div key={i} className={`buzon-diag-check ${c.ok ? 'ok' : 'fail'}`}>
                <span className="buzon-diag-icon">{c.ok ? '✅' : '❌'}</span>
                <div>
                  <strong>{c.tipo}</strong>
                  {c.url && <span className="buzon-diag-url"> {c.url.replace('https://srienlinea.sri.gob.ec', '')}</span>}
                  {c.nota && <div className="buzon-diag-nota">{c.nota}</div>}
                  {c.version && <div className="buzon-diag-nota">Chrome: {c.version}</div>}
                  {c.error && <div className="buzon-diag-error">{c.error}</div>}
                </div>
              </div>
            ))}
          </div>
          <div className="buzon-diag-resumen">
            {(() => {
              const portalOk  = diagnostico.checks?.find(c => c.tipo === 'SRI-Portal')?.ok;
              const chromeOk  = diagnostico.checks?.find(c => c.tipo === 'Chrome')?.ok;
              if (portalOk && chromeOk)
                return '✅ Portal SRI accesible y Chrome listo — la descarga automática debería funcionar.';
              if (portalOk && !chromeOk)
                return '🟡 Portal SRI accesible pero Chrome no está disponible en el servidor. Use "Importar TXT del SRI".';
              if (!portalOk)
                return '🔴 No se puede acceder al portal SRI. Use "Importar TXT del SRI" o "Importar ZIP".';
              return '🟡 Estado parcial — pruebe la descarga automática.';
            })()}
          </div>
          <button className="btn-secondary" style={{ marginTop: '.5rem', fontSize: '.8rem' }} onClick={() => setDiagnostico(null)}>Cerrar</button>
        </div>
      )}

      <div className="buzon-tabs-bar">
        <button className={`buzon-tab ${tab === 'descarga' ? 'active' : ''}`} onClick={() => handleTabChange('descarga')}>🔗 Descarga automática SRI</button>
        <button className={`buzon-tab ${tab === 'txt' ? 'active' : ''}`} onClick={() => handleTabChange('txt')}>📄 Importar TXT del SRI</button>
        <button className={`buzon-tab ${tab === 'claves' ? 'active' : ''}`} onClick={() => handleTabChange('claves')}>Por claves de acceso</button>
        <button className={`buzon-tab ${tab === 'zip' ? 'active' : ''}`} onClick={() => handleTabChange('zip')}>Importar ZIP</button>
        <button className={`buzon-tab ${tab === 'xml' ? 'active' : ''}`} onClick={() => handleTabChange('xml')}>Importar XML</button>
        <button className={`buzon-tab ${tab === 'historial' ? 'active' : ''}`} onClick={() => handleTabChange('historial')}>Historial</button>
      </div>

      {/* ── TAB DESCARGA AUTOMÁTICA ──────────────────────── */}
      {tab === 'descarga' && (
        <div className="buzon-card">

          {/* PASO 1 — Credenciales o modo portal */}
          {dmPaso === 1 && (
            <div className="buzon-step">
              <h2 className="buzon-step-title">Descarga automática de comprobantes SRI</h2>

              {/* Toggle de modo */}
              <div className="buzon-modo-tabs">
                <button
                  className={`buzon-modo-tab${!syncModo ? ' active' : ''}`}
                  onClick={() => { setSyncModo(false); setSyncFase('idle'); setSyncToken(null); setSyncError(''); }}
                >
                  🔑 Ingreso automático
                </button>
                <button
                  className={`buzon-modo-tab${syncModo ? ' active' : ''}`}
                  onClick={() => setSyncModo(true)}
                >
                  🌐 Conectar desde portal SRI
                </button>
              </div>

              {/* ── MODO AUTOMÁTICO ── */}
              {!syncModo && (<>
                <p className="buzon-step-hint">
                  Ingrese sus credenciales del portal <strong>srienlinea.sri.gob.ec</strong>. AELA se conecta,
                  consulta los comprobantes recibidos e importa los nuevos. Su contraseña nunca se almacena.
                </p>
                <div className="buzon-form-grid">
                  <div className="buzon-form-field">
                    <label>RUC / Cédula (portal SRI)</label>
                    <input type="text" className="buzon-input" placeholder="Ej: 1713175071001"
                      value={dmIdentificacion} onChange={(e) => setDmIdentificacion(e.target.value)}
                      disabled={dmConsultando} autoComplete="username" />
                  </div>
                  <div className="buzon-form-field">
                    <label>Clave del portal SRI</label>
                    <input type="password" className="buzon-input" placeholder="Contraseña de srienlinea.sri.gob.ec"
                      value={dmPassword} onChange={(e) => setDmPassword(e.target.value)}
                      disabled={dmConsultando} autoComplete="current-password" />
                  </div>
                  <div className="buzon-form-field">
                    <label>Fecha desde</label>
                    <input type="date" className="buzon-input" value={dmFechaDesde}
                      onChange={(e) => setDmFechaDesde(e.target.value)} disabled={dmConsultando} />
                  </div>
                  <div className="buzon-form-field">
                    <label>Fecha hasta</label>
                    <input type="date" className="buzon-input" value={dmFechaHasta}
                      onChange={(e) => setDmFechaHasta(e.target.value)} disabled={dmConsultando} />
                  </div>
                  <div className="buzon-form-field buzon-form-field--full">
                    <label>Tipo de comprobante</label>
                    <select className="buzon-input" value={dmTipo}
                      onChange={(e) => setDmTipo(e.target.value)} disabled={dmConsultando}>
                      {TIPOS_COMP_SRI.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                    </select>
                  </div>
                </div>
                {dmConsultando && dmProgreso && (
                  <div className="buzon-alerta-info" style={{ marginTop: '1rem' }}>⏳ {dmProgreso}</div>
                )}
                <div className="buzon-step-actions" style={{ marginTop: '1.25rem' }}>
                  <button className="btn-primary" onClick={dmConsultar} disabled={dmConsultando}>
                    {dmConsultando ? `⏳ ${dmProgreso || 'Consultando portal SRI...'}` : 'Consultar portal SRI →'}
                  </button>
                </div>
                <div style={{ marginTop: '1.25rem', padding: '10px 14px', background: '#f8fafc', borderRadius: 8, border: '1px solid #e2e8f0', fontSize: '.8rem', color: '#64748b' }}>
                  🔒 Tus credenciales se usan solo para esta consulta y no se guardan.
                  Si prefiere, use{' '}
                  <button className="buzon-link-btn" onClick={() => { setSyncModo(true); setSyncFase('idle'); }}>
                    🌐 Conectar desde portal SRI
                  </button>{' '}o{' '}
                  <button className="buzon-link-btn" onClick={() => handleTabChange('txt')}>📄 Importar TXT</button>.
                </div>
              </>)}

              {/* ── MODO PORTAL (script de consola) ── */}
              {syncModo && (
                <div className="buzon-sync-container">
                  {syncFase === 'idle' && (
                    <>
                      <p className="buzon-step-hint">
                        Usted inicia sesión en el portal SRI en <strong>su propio navegador</strong> y ejecuta
                        un mini-script en la consola (F12) que envía las claves de acceso directamente a AELA.
                        Sin compartir contraseñas. Sin restricciones de IP.
                      </p>
                      <div className="buzon-step-actions" style={{ marginTop: '1rem' }}>
                        <button className="btn-primary" onClick={dmIniciarSync}
                          disabled={syncFase === 'generando'}>
                          Generar script de conexión →
                        </button>
                      </div>
                    </>
                  )}

                  {(syncFase === 'esperando' || syncFase === 'procesando') && syncToken && (
                    <div className="buzon-sync-pasos">
                      <div className="buzon-sync-paso">
                        <span className="buzon-sync-num">1</span>
                        <div>
                          <strong>Abra el portal SRI</strong>
                          <a className="buzon-sync-link" href="https://srienlinea.sri.gob.ec/comprobantes-electronicos-internet/pages/consultas/recibidos/comprobantesRecibidos.jsf"
                            target="_blank" rel="noopener noreferrer"
                            onClick={(e) => {
                              // Ventana emergente junto a AELA; si el navegador la
                              // bloquea, sigue el enlace normal en otra pestaña.
                              const ventana = window.open(e.currentTarget.href, 'portalSri', 'popup,width=1100,height=800');
                              if (ventana) { ventana.opener = null; e.preventDefault(); }
                            }}>
                            Abrir Comprobantes Recibidos ↗
                          </a>
                        </div>
                      </div>
                      <div className="buzon-sync-paso">
                        <span className="buzon-sync-num">2</span>
                        <div><strong>Inicie sesión</strong> si se lo pide, luego seleccione el período y haga clic en <em>Consultar</em>.</div>
                      </div>
                      <div className="buzon-sync-paso">
                        <span className="buzon-sync-num">3</span>
                        <div>
                          <strong>Abra la consola del navegador</strong> con <kbd>F12</kbd> → pestaña <em>Consola</em> y pegue este script:
                          <div className="buzon-sync-script-wrap">
                            <code className="buzon-sync-script">{generarScript(syncToken)}</code>
                            <button className="buzon-sync-copy"
                              onClick={() => { navigator.clipboard.writeText(generarScript(syncToken)); toast.success('Script copiado'); }}>
                              📋 Copiar
                            </button>
                          </div>
                          <p className="buzon-sync-nota">
                            El script busca los números de 49 dígitos (claves de acceso) en la página y los envía a AELA. No accede a su contraseña ni a datos personales.
                          </p>
                        </div>
                      </div>

                      {syncFase === 'esperando' && (
                        <div className="buzon-alerta-info" style={{ marginTop: '1rem' }}>
                          ⏳ Esperando datos del portal SRI... (esta ventana se actualiza sola)
                        </div>
                      )}
                      {syncFase === 'procesando' && (
                        <div className="buzon-alerta-ok" style={{ marginTop: '1rem' }}>
                          ✅ Script ejecutado · {syncTotal} clave(s) recibidas · Consultando el SRI...
                        </div>
                      )}
                    </div>
                  )}

                  {syncFase === 'error' && (
                    <div className="buzon-alerta-warning" style={{ marginTop: '1rem' }}>
                      ❌ {syncError}
                      <div style={{ marginTop: '.75rem' }}>
                        <button className="btn-secondary"
                          onClick={() => { setSyncFase('idle'); setSyncToken(null); setSyncError(''); }}>
                          Intentar de nuevo
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* PASO 2 — Revisión y selección */}
          {dmPaso === 2 && (
            <div className="buzon-step">
              <h2 className="buzon-step-title">Paso 2 — Revisión de comprobantes</h2>
              {(() => {
                const nuevos  = dmResultados.filter((r) => r.estado === 'nuevo').length;
                const existen = dmResultados.filter((r) => r.estado === 'existe').length;
                const errores = dmResultados.filter((r) => r.estado === 'error').length;
                return (
                  <div className="buzon-txt-resumen-chips">
                    <span className="chip-resumen chip-nuevo">{nuevos} nuevos</span>
                    <span className="chip-resumen chip-existe">{existen} ya existían</span>
                    {errores > 0 && <span className="chip-resumen chip-error">{errores} con error</span>}
                    <span className="chip-resumen chip-total">{dmResultados.length} total</span>
                  </div>
                );
              })()}

              {dmResultados.some((r) => r.tipoCod === '01' || r.tipoCod === '03') && (
                <div className="buzon-opciones">
                  <strong>Opciones para facturas:</strong>
                  <label><input type="checkbox" checked={opciones.registraInventario} onChange={(e) => setOpciones((p) => ({ ...p, registraInventario: e.target.checked }))} /> Registrar entrada de inventario</label>
                  <label><input type="checkbox" checked={opciones.creaProductos}      onChange={(e) => setOpciones((p) => ({ ...p, creaProductos: e.target.checked }))} /> Crear productos faltantes</label>
                  <label><input type="checkbox" checked={opciones.registraCaja}       onChange={(e) => setOpciones((p) => ({ ...p, registraCaja: e.target.checked }))} /> Registrar egreso en caja</label>
                </div>
              )}

              <div className="buzon-table-wrap">
                <table className="buzon-table">
                  <thead>
                    <tr>
                      <th>
                        <input
                          type="checkbox"
                          checked={dmSeleccionados.size === dmResultados.filter((r) => r.estado === 'nuevo').length && dmResultados.some((r) => r.estado === 'nuevo')}
                          onChange={dmToggleTodos}
                        />
                      </th>
                      <th>Tipo</th><th>Emisor</th><th>Fecha</th><th>Total</th><th>Estado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dmResultados.map((r) => {
                      const estadoInfo = ESTADO_LABELS[r.estado] || { label: r.estado, cls: '' };
                      const tipoColor  = TIPO_COLORES[r.tipo] || '';
                      const esNuevo    = r.estado === 'nuevo';
                      return (
                        <tr key={r.clave} className={esNuevo && dmSeleccionados.has(r.clave) ? 'row-selected' : r.estado === 'existe' ? 'row-existe' : ''}>
                          <td>{esNuevo && <input type="checkbox" checked={dmSeleccionados.has(r.clave)} onChange={() => dmToggle(r.clave)} />}</td>
                          <td><span className={`buzon-tipo-chip ${tipoColor}`}>{r.tipo || '—'}</span></td>
                          <td>
                            <div className="buzon-emisor">
                              <span>{r.preview?.emisorNombre || '—'}</span>
                              <small>{r.preview?.emisorRuc || ''}</small>
                            </div>
                          </td>
                          <td>{formatFechaEc(r.preview?.fecha)}</td>
                          <td className="buzon-total">{r.preview?.total != null ? `$${Number(r.preview.total).toFixed(2)}` : '—'}</td>
                          <td>
                            <span className={`buzon-estado-chip ${estadoInfo.cls}`}>{estadoInfo.label}</span>
                            {r.error && <small className="buzon-error-msg"> {r.error}</small>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="buzon-step-actions">
                <button className="btn-secondary" onClick={dmReiniciar}>← Volver</button>
                <span className="buzon-count-hint">{dmSeleccionados.size} seleccionado(s)</span>
                <button
                  className="btn-primary"
                  onClick={dmImportar}
                  disabled={dmImportando || dmSeleccionados.size === 0}
                >
                  {dmImportando ? 'Importando...' : `Importar ${dmSeleccionados.size} documento(s)`}
                </button>
              </div>
            </div>
          )}

          {/* PASO 3 — Resultado */}
          {dmPaso === 3 && dmResumen && (
            <div className="buzon-step">
              <h2 className="buzon-step-title">✅ Importación completada</h2>
              <div className="buzon-resumen">
                <div className="buzon-resumen-card buzon-resumen--verde"><span>{dmResumen.resumen?.creados || 0}</span><small>Importados</small></div>
                <div className="buzon-resumen-card buzon-resumen--gris"><span>{dmResumen.resumen?.omitidos || 0}</span><small>Ya existían</small></div>
                <div className="buzon-resumen-card buzon-resumen--rojo"><span>{dmResumen.resumen?.errores || 0}</span><small>Con error</small></div>
              </div>
              {dmResumen.resultados?.some((r) => r.estado === 'error') && (
                <div className="buzon-errores-list">
                  <strong>Documentos con error:</strong>
                  {dmResumen.resultados.filter((r) => r.estado === 'error').map((r) => (
                    <div key={r.clave} className="buzon-error-item"><code>{r.clave}</code> — {r.error}</div>
                  ))}
                </div>
              )}
              <div className="buzon-step-actions">
                <button className="btn-secondary" onClick={dmReiniciar}>Nueva consulta</button>
                <button className="btn-primary" onClick={() => navigate('/compras')}>Ver en Compras</button>
              </div>
            </div>
          )}

        </div>
      )}

      {/* ── TAB CLAVES ────────────────────────────────────── */}
      {tab === 'claves' && (
        <div className="buzon-card">
          {paso === 1 && (
            <div className="buzon-step">
              <h2 className="buzon-step-title">Paso 1 — Ingrese las claves de acceso</h2>
              <p className="buzon-step-hint">Pegue las claves de acceso (49 dígitos) de los documentos recibidos, una por línea o separadas por comas. Máximo 50 por lote.</p>
              <textarea
                className="buzon-textarea"
                rows={8}
                placeholder={"2404202601179218540900110010010000001541234567811\n2404202601179218540900110010010000001641234567812"}
                value={textareaClaves}
                onChange={(e) => setTextareaClaves(e.target.value)}
              />
              <div className="buzon-step-actions">
                <span className="buzon-count-hint">{parsearClaves().length} clave(s) válidas detectadas</span>
                <button className="btn-primary" onClick={consultarClaves} disabled={consultando || parsearClaves().length === 0}>
                  {consultando ? 'Consultando SRI...' : 'Consultar en SRI →'}
                </button>
              </div>
            </div>
          )}

          {paso === 2 && (
            <div className="buzon-step">
              <h2 className="buzon-step-title">Paso 2 — Revisión de documentos</h2>
              <p className="buzon-step-hint">
                <strong>{nuevosCount} nuevo(s)</strong> de {resultadosConsulta.length} clave(s) consultadas. Selecciona los que deseas importar.
              </p>

              {avisoSri && (
                <div className="buzon-alerta-warning" style={{ marginBottom: '1rem' }}>
                  <strong>⚠️ Servicio SRI no disponible</strong><br />
                  {avisoSri}
                </div>
              )}

              {(() => {
                const conConectividad = resultadosConsulta.filter((r) => r.estado === 'error' && r.conectividad);
                if (conConectividad.length === 0) return null;
                return (
                  <div className="buzon-alerta-warning" style={{ marginBottom: '1rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1rem', flexWrap: 'wrap' }}>
                    <span>
                      🔄 <strong>{conConectividad.length} documento(s)</strong> no se pudieron consultar por un problema
                      temporal del SRI (no es un error de la clave). {!autoReintentoHecho && !reintentando && (
                        <>Se reintentarán automáticamente en {SEGUNDOS_REINTENTO_AUTO_SRI}s.</>
                      )}
                    </span>
                    <button className="btn-secondary" onClick={handleReintentar} disabled={reintentando}>
                      {reintentando ? '⏳ Reintentando...' : '🔄 Reintentar ahora'}
                    </button>
                  </div>
                );
              })()}

              {resultadosConsulta.some((r) => r.tipoCod === '01' || r.tipoCod === '03') && (
                <div className="buzon-opciones">
                  <strong>Opciones para facturas:</strong>
                  <label><input type="checkbox" checked={opciones.registraInventario} onChange={(e) => setOpciones((p) => ({ ...p, registraInventario: e.target.checked }))} /> Registrar entrada de inventario</label>
                  <label><input type="checkbox" checked={opciones.creaProductos} onChange={(e) => setOpciones((p) => ({ ...p, creaProductos: e.target.checked }))} /> Crear productos faltantes</label>
                  <label><input type="checkbox" checked={opciones.registraCaja} onChange={(e) => setOpciones((p) => ({ ...p, registraCaja: e.target.checked }))} /> Registrar egreso en caja</label>
                </div>
              )}

              <div className="buzon-table-wrap">
                <table className="buzon-table">
                  <thead>
                    <tr>
                      <th><input type="checkbox" checked={seleccionados.size === nuevosCount && nuevosCount > 0} onChange={toggleTodos} /></th>
                      <th>Tipo</th><th>Emisor / Agente</th><th>Fecha</th><th>Total</th><th>Estado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {resultadosConsulta.map((r) => {
                      const estadoInfo = ESTADO_LABELS[r.estado] || { label: r.estado, cls: '' };
                      const tipoColor = TIPO_COLORES[r.tipo] || '';
                      return (
                        <tr key={r.clave} className={r.estado === 'nuevo' && seleccionados.has(r.clave) ? 'row-selected' : ''}>
                          <td>{r.estado === 'nuevo' && <input type="checkbox" checked={seleccionados.has(r.clave)} onChange={() => toggleSeleccion(r.clave)} />}</td>
                          <td><span className={`buzon-tipo-chip ${tipoColor}`}>{r.tipo || '—'}</span></td>
                          <td>
                            <div className="buzon-emisor">
                              <span>{r.preview?.emisorNombre || '—'}</span>
                              <small>{r.preview?.emisorRuc || ''}</small>
                            </div>
                          </td>
                          <td>{formatFechaEc(r.preview?.fecha)}</td>
                          <td className="buzon-total">{r.preview?.total != null ? `$${Number(r.preview.total).toFixed(2)}` : '—'}</td>
                          <td>
                            <span className={`buzon-estado-chip ${estadoInfo.cls}`}>
                              {r.conectividad ? '🔄 SRI no disponible' : estadoInfo.label}
                            </span>
                            {r.error && !r.conectividad && <small className="buzon-error-msg"> {r.error}</small>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="buzon-step-actions">
                <button className="btn-secondary" onClick={reiniciar}>← Volver</button>
                <span className="buzon-count-hint">{seleccionados.size} seleccionado(s)</span>
                <button className="btn-primary" onClick={importarSeleccionados} disabled={importando || seleccionados.size === 0}>
                  {importando ? `⏳ ${progresoImport || 'Importando...'}` : `Importar ${seleccionados.size} documento(s)`}
                </button>
              </div>
            </div>
          )}

          {paso === 3 && resumenImport && (
            <div className="buzon-step">
              <h2 className="buzon-step-title">✅ Importación completada</h2>
              <div className="buzon-resumen">
                <div className="buzon-resumen-card buzon-resumen--verde"><span>{resumenImport.resumen?.creados || 0}</span><small>Importados</small></div>
                <div className="buzon-resumen-card buzon-resumen--gris"><span>{resumenImport.resumen?.omitidos || 0}</span><small>Ya existían</small></div>
                <div className="buzon-resumen-card buzon-resumen--rojo"><span>{resumenImport.resumen?.errores || 0}</span><small>Con error</small></div>
              </div>
              {resumenImport.resultados?.some((r) => r.estado === 'error') && (
                <div className="buzon-errores-list">
                  <strong>Documentos con error:</strong>
                  {resumenImport.resultados.filter((r) => r.estado === 'error').map((r) => (
                    <div key={r.clave} className="buzon-error-item"><code>{r.clave}</code> — {r.error}</div>
                  ))}
                </div>
              )}
              <div className="buzon-step-actions">
                <button className="btn-secondary" onClick={reiniciar}>Nueva importación</button>
                <button className="btn-primary" onClick={() => navigate('/compras')}>Ver en Compras</button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── TAB TXT DEL PORTAL SRI ───────────────────────── */}
      {tab === 'txt' && (
        <div className="buzon-card">

          {/* PASO 1 — Subir archivo */}
          {txtPaso === 1 && (
            <div className="buzon-step">
              <h2 className="buzon-step-title">Importar desde archivo TXT del portal SRI</h2>
              <p className="buzon-step-hint">
                Descargue el reporte de comprobantes recibidos desde <strong>srienlinea.sri.gob.ec</strong> en formato TXT o CSV.
                AELA extrae todas las claves de acceso, verifica cuáles ya están registradas y solo importa las nuevas.
              </p>

              <div className="buzon-txt-instrucciones">
                <h4>¿Cómo obtener el archivo TXT del SRI?</h4>
                <ol>
                  <li>Ingrese a <strong>srienlinea.sri.gob.ec</strong> con su RUC y contraseña.</li>
                  <li>Vaya a <strong>Comprobantes Electrónicos → Documentos Recibidos</strong>.</li>
                  <li>Filtre por rango de fechas y tipo de documento.</li>
                  <li>Haga clic en <strong>Descargar reporte</strong> (TXT / CSV).</li>
                  <li>Suba ese archivo aquí.</li>
                </ol>
                <div className="buzon-txt-nota">
                  💡 Acepta <code>.txt</code>, <code>.csv</code> o <code>.prn</code>.
                  Sin límite de claves — el sistema procesa en lotes automáticos y evita duplicados.
                </div>
              </div>

              <DropZone
                accept=".txt,.csv,.prn,text/plain,text/csv"
                icon="📄"
                label="Arrastre o seleccione el archivo TXT / CSV del SRI"
                sublabel="Acepta .txt  .csv  .prn — sin límite de claves"
                files={archivoTxt ? [archivoTxt] : []}
                onChange={([f]) => { setArchivoTxt(f || null); setTxtInfo(null); if (f) leerTxt(f); }}
                style={{ marginTop: '1.25rem' }}
              />

              {txtInfo && (
                <div className="buzon-txt-resultado" style={{ marginTop: '1rem' }}>
                  {txtInfo.total === 0 ? (
                    <div className="buzon-alerta-warning">
                      ⚠️ No se encontraron claves de acceso en el archivo. Verifica que sea el archivo correcto del portal SRI.
                    </div>
                  ) : (
                    <>
                      <div className="buzon-alerta-ok">
                        ✅ <strong>{txtInfo.total}</strong> clave(s) encontrada(s).
                        {txtInfo.total > 50 && <span style={{ marginLeft: 8, color: '#475569', fontWeight: 400 }}>Se consultarán en {Math.ceil(txtInfo.total / 50)} lotes automáticos.</span>}
                      </div>
                      <ul className="buzon-txt-claves-preview">
                        {txtInfo.claves.slice(0, 4).map((c) => (
                          <li key={c}><code>{c.slice(0, 24)}…</code></li>
                        ))}
                        {txtInfo.total > 4 && <li style={{ color: '#64748b' }}>…y {txtInfo.total - 4} más</li>}
                      </ul>
                      <div className="buzon-step-actions" style={{ marginTop: '1rem' }}>
                        <button
                          className="btn-primary"
                          onClick={consultarClavesTxt}
                          disabled={txtConsultando}
                        >
                          {txtConsultando
                            ? `⏳ ${txtProgreso || 'Consultando...'}`
                            : `Verificar ${txtInfo.total} clave(s) en el SRI →`}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          {/* PASO 2 — Revisión y selección */}
          {txtPaso === 2 && (
            <div className="buzon-step">
              <h2 className="buzon-step-title">Paso 2 — Revisión de documentos</h2>
              {(() => {
                const nuevos  = txtResultados.filter((r) => r.estado === 'nuevo').length;
                const existen = txtResultados.filter((r) => r.estado === 'existe').length;
                const errores = txtResultados.filter((r) => r.estado === 'error').length;
                return (
                  <div className="buzon-txt-resumen-chips">
                    <span className="chip-resumen chip-nuevo">{nuevos} nuevos</span>
                    <span className="chip-resumen chip-existe">{existen} ya existían</span>
                    {errores > 0 && <span className="chip-resumen chip-error">{errores} con error</span>}
                    <span className="chip-resumen chip-total">{txtResultados.length} total</span>
                  </div>
                );
              })()}

              {txtAvisoSri && (
                <div className="buzon-alerta-warning" style={{ margin: '.75rem 0' }}>
                  <strong>⚠️ Servicio SRI no disponible</strong><br />{txtAvisoSri}
                </div>
              )}

              {(() => {
                const conConectividad = txtResultados.filter((r) => r.estado === 'error' && r.conectividad);
                if (conConectividad.length === 0) return null;
                return (
                  <div className="buzon-alerta-warning" style={{ margin: '.75rem 0', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1rem', flexWrap: 'wrap' }}>
                    <span>
                      🔄 <strong>{conConectividad.length} documento(s)</strong> no se pudieron consultar por un problema
                      temporal del SRI (no es un error de la clave). {!txtAutoReintentoHecho && !txtReintentando && (
                        <>Se reintentarán automáticamente en {SEGUNDOS_REINTENTO_AUTO_SRI}s.</>
                      )}
                    </span>
                    <button className="btn-secondary" onClick={handleReintentarTxt} disabled={txtReintentando}>
                      {txtReintentando ? '⏳ Reintentando...' : '🔄 Reintentar ahora'}
                    </button>
                  </div>
                );
              })()}

              {txtResultados.some((r) => r.tipoCod === '01' || r.tipoCod === '03') && (
                <div className="buzon-opciones">
                  <strong>Opciones para facturas:</strong>
                  <label><input type="checkbox" checked={opciones.registraInventario} onChange={(e) => setOpciones((p) => ({ ...p, registraInventario: e.target.checked }))} /> Registrar entrada de inventario</label>
                  <label><input type="checkbox" checked={opciones.creaProductos}      onChange={(e) => setOpciones((p) => ({ ...p, creaProductos: e.target.checked }))} /> Crear productos faltantes</label>
                  <label><input type="checkbox" checked={opciones.registraCaja}       onChange={(e) => setOpciones((p) => ({ ...p, registraCaja: e.target.checked }))} /> Registrar egreso en caja</label>
                </div>
              )}

              <div className="buzon-table-wrap">
                <table className="buzon-table">
                  <thead>
                    <tr>
                      <th>
                        <input
                          type="checkbox"
                          checked={txtSeleccionados.size === txtResultados.filter((r) => r.estado === 'nuevo').length && txtResultados.some((r) => r.estado === 'nuevo')}
                          onChange={txtToggleTodos}
                        />
                      </th>
                      <th>Tipo</th><th>Emisor / Agente</th><th>Fecha</th><th>Total</th><th>Estado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {txtResultados.map((r) => {
                      const estadoInfo = ESTADO_LABELS[r.estado] || { label: r.estado, cls: '' };
                      const tipoColor  = TIPO_COLORES[r.tipo] || '';
                      const esNuevo    = r.estado === 'nuevo';
                      return (
                        <tr key={r.clave} className={esNuevo && txtSeleccionados.has(r.clave) ? 'row-selected' : r.estado === 'existe' ? 'row-existe' : ''}>
                          <td>{esNuevo && <input type="checkbox" checked={txtSeleccionados.has(r.clave)} onChange={() => txtToggle(r.clave)} />}</td>
                          <td><span className={`buzon-tipo-chip ${tipoColor}`}>{r.tipo || '—'}</span></td>
                          <td>
                            <div className="buzon-emisor">
                              <span>{r.preview?.emisorNombre || '—'}</span>
                              <small>{r.preview?.emisorRuc || ''}</small>
                            </div>
                          </td>
                          <td>{formatFechaEc(r.preview?.fecha)}</td>
                          <td className="buzon-total">{r.preview?.total != null ? `$${Number(r.preview.total).toFixed(2)}` : '—'}</td>
                          <td>
                            <span className={`buzon-estado-chip ${estadoInfo.cls}`}>
                              {r.conectividad ? '🔄 SRI no disponible' : estadoInfo.label}
                            </span>
                            {r.error && !r.conectividad && <small className="buzon-error-msg"> {r.error}</small>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="buzon-step-actions">
                <button className="btn-secondary" onClick={txtReiniciar}>← Volver</button>
                <span className="buzon-count-hint">{txtSeleccionados.size} seleccionado(s)</span>
                <button
                  className="btn-primary"
                  onClick={importarSeleccionadosTxt}
                  disabled={txtImportando || txtSeleccionados.size === 0}
                >
                  {txtImportando ? `⏳ ${txtProgreso || 'Importando...'}` : `Importar ${txtSeleccionados.size} documento(s)`}
                </button>
              </div>
            </div>
          )}

          {/* PASO 3 — Resultado */}
          {txtPaso === 3 && txtResumen && (
            <div className="buzon-step">
              <h2 className="buzon-step-title">✅ Importación completada</h2>
              <div className="buzon-resumen">
                <div className="buzon-resumen-card buzon-resumen--verde"><span>{txtResumen.resumen?.creados || 0}</span><small>Importados</small></div>
                <div className="buzon-resumen-card buzon-resumen--gris"><span>{txtResumen.resumen?.omitidos || 0}</span><small>Ya existían</small></div>
                <div className="buzon-resumen-card buzon-resumen--rojo"><span>{txtResumen.resumen?.errores || 0}</span><small>Con error</small></div>
              </div>
              {txtResumen.resultados?.some((r) => r.estado === 'error') && (
                <div className="buzon-errores-list">
                  <strong>Documentos con error:</strong>
                  {txtResumen.resultados.filter((r) => r.estado === 'error').map((r) => (
                    <div key={r.clave} className="buzon-error-item"><code>{r.clave}</code> — {r.error}</div>
                  ))}
                </div>
              )}
              <div className="buzon-step-actions">
                <button className="btn-secondary" onClick={txtReiniciar}>Nueva importación</button>
                <button className="btn-primary" onClick={() => navigate('/compras')}>Ver en Compras</button>
              </div>
            </div>
          )}

        </div>
      )}

      {/* ── TAB ZIP ───────────────────────────────────────── */}
      {tab === 'zip' && (
        <div className="buzon-card">
          <div className="buzon-step">
            <h2 className="buzon-step-title">Importar desde ZIP o RAR</h2>
            <p className="buzon-step-hint">Suba un archivo <strong>.zip</strong> o <strong>.rar</strong> con los XMLs descargados del portal SRI. Sin límite práctico de archivos — se procesan en background.</p>
            <DropZone
              accept=".zip,.rar"
              icon="🗜️"
              label="Arrastre o seleccione el archivo ZIP o RAR"
              sublabel="Acepta .zip o .rar con XMLs del portal SRI"
              files={archivoZip ? [archivoZip] : []}
              onChange={([f]) => { setArchivoZip(f || null); setResumenZip(null); }}
            />
            <div className="buzon-opciones">
              <strong>Opciones para facturas:</strong>
              <label><input type="checkbox" checked={opciones.registraInventario} onChange={(e) => setOpciones((p) => ({ ...p, registraInventario: e.target.checked }))} /> Registrar entrada de inventario</label>
              <label><input type="checkbox" checked={opciones.creaProductos} onChange={(e) => setOpciones((p) => ({ ...p, creaProductos: e.target.checked }))} /> Crear productos faltantes</label>
              <label><input type="checkbox" checked={opciones.registraCaja} onChange={(e) => setOpciones((p) => ({ ...p, registraCaja: e.target.checked }))} /> Registrar egreso en caja</label>
            </div>
            {importandoZip && progresoZip && (
              <div className="buzon-alerta-info" style={{ marginTop: '.75rem' }}>⏳ {progresoZip}</div>
            )}
            <div className="buzon-step-actions">
              <button className="btn-primary" onClick={importarZip} disabled={importandoZip || !archivoZip}>
                {importandoZip ? `⏳ ${progresoZip || 'Procesando archivo...'}` : 'Importar archivo'}
              </button>
            </div>
            {resumenZip && (
              <div className="buzon-zip-resultado">
                <div className="buzon-resumen">
                  <div className="buzon-resumen-card buzon-resumen--verde"><span>{resumenZip.resumen?.creados || 0}</span><small>Importados</small></div>
                  <div className="buzon-resumen-card buzon-resumen--gris"><span>{resumenZip.resumen?.omitidos || 0}</span><small>Ya existían</small></div>
                  <div className="buzon-resumen-card buzon-resumen--rojo"><span>{resumenZip.resumen?.errores || 0}</span><small>Con error</small></div>
                </div>
                {resumenZip.resultados?.length > 0 && (
                  <div className="buzon-errores-list" style={{ marginTop: '.75rem' }}>
                    <strong style={{ fontSize: '.82rem', color: '#475569' }}>Detalle por archivo:</strong>
                    {resumenZip.resultados.map((r) => {
                      const color = r.estado === 'creado' ? '#16a34a' : r.estado === 'omitido' ? '#64748b' : '#dc2626';
                      const icon  = r.estado === 'creado' ? '✅' : r.estado === 'omitido' ? '⏭' : '❌';
                      return (
                        <div key={r.clave || r.archivo} className="buzon-error-item" style={{ color }}>
                          {icon} <code>{r.archivo}</code>
                          {r.tipo && <span style={{ marginLeft: 6, fontStyle: 'italic' }}>{r.tipo}</span>}
                          {r.estado === 'omitido' && <span style={{ marginLeft: 6 }}>— Ya existía</span>}
                          {r.estado === 'error' && <span style={{ marginLeft: 6 }}>— {r.error}</span>}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── TAB XML ───────────────────────────────────────── */}
      {tab === 'xml' && (
        <div className="buzon-card">
          <div className="buzon-step">
            <h2 className="buzon-step-title">Importar archivos XML</h2>
            <p className="buzon-step-hint">
              Suba uno o varios archivos <strong>.xml</strong> descargados individualmente desde el portal SRI.
              Admite facturas, liquidaciones, retenciones y notas de crédito/débito. Sin límite práctico de archivos.
            </p>
            <DropZone
              accept=".xml"
              multiple
              icon="📋"
              label="Arrastre o seleccione archivos XML"
              sublabel="Acepta múltiples .xml del portal SRI"
              files={archivosXml}
              onChange={(fs) => { setArchivosXml(fs); setResumenXml(null); }}
            />
            {archivosXml.length > 0 && (
              <ul className="buzon-xml-lista">
                {archivosXml.map((f, i) => <li key={i}>📄 {f.name}</li>)}
              </ul>
            )}
            <div className="buzon-opciones">
              <strong>Opciones para facturas:</strong>
              <label><input type="checkbox" checked={opciones.registraInventario} onChange={(e) => setOpciones((p) => ({ ...p, registraInventario: e.target.checked }))} /> Registrar entrada de inventario</label>
              <label><input type="checkbox" checked={opciones.creaProductos} onChange={(e) => setOpciones((p) => ({ ...p, creaProductos: e.target.checked }))} /> Crear productos faltantes</label>
              <label><input type="checkbox" checked={opciones.registraCaja} onChange={(e) => setOpciones((p) => ({ ...p, registraCaja: e.target.checked }))} /> Registrar egreso en caja</label>
            </div>
            {importandoXml && progresoXml && (
              <div className="buzon-alerta-info" style={{ marginTop: '.75rem' }}>⏳ {progresoXml}</div>
            )}
            <div className="buzon-step-actions">
              <button className="btn-primary" onClick={importarXml} disabled={importandoXml || archivosXml.length === 0}>
                {importandoXml ? `⏳ ${progresoXml || 'Procesando XML...'}` : `Importar ${archivosXml.length || ''} XML`}
              </button>
            </div>
            {resumenXml && (
              <div className="buzon-zip-resultado">
                <div className="buzon-resumen">
                  <div className="buzon-resumen-card buzon-resumen--verde"><span>{resumenXml.resumen?.creados || 0}</span><small>Importados</small></div>
                  <div className="buzon-resumen-card buzon-resumen--gris"><span>{resumenXml.resumen?.omitidos || 0}</span><small>Ya existían</small></div>
                  <div className="buzon-resumen-card buzon-resumen--rojo"><span>{resumenXml.resumen?.errores || 0}</span><small>Con error</small></div>
                </div>
                {resumenXml.resultados?.length > 0 && (
                  <div className="buzon-errores-list" style={{ marginTop: '.75rem' }}>
                    <strong style={{ fontSize: '.82rem', color: '#475569' }}>Detalle por archivo:</strong>
                    {resumenXml.resultados.map((r, i) => {
                      const color = r.estado === 'creado' ? '#16a34a' : r.estado === 'omitido' ? '#64748b' : '#dc2626';
                      const icon  = r.estado === 'creado' ? '✅' : r.estado === 'omitido' ? '⏭' : '❌';
                      return (
                        <div key={i} className="buzon-error-item" style={{ color }}>
                          {icon} <code>{r.archivo}</code>
                          {r.tipo && <span style={{ marginLeft: 6, fontStyle: 'italic' }}>{r.tipo}</span>}
                          {r.estado === 'omitido' && <span style={{ marginLeft: 6 }}>— Ya existía</span>}
                          {r.estado === 'error' && <span style={{ marginLeft: 6 }}>— {r.error}</span>}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── TAB HISTORIAL ─────────────────────────────────── */}
      {tab === 'historial' && (
        <div className="buzon-card">
          {cargandoHistorial ? (
            <div className="buzon-loading">Cargando historial...</div>
          ) : historial ? (
            <div className="buzon-historial">
              <section>
                <h3>Facturas / Liquidaciones recibidas (via Buzón)</h3>
                {historial.facturas?.length > 0 ? (
                  <table className="buzon-hist-table">
                    <thead><tr><th>N° Factura</th><th>Proveedor</th><th>Fecha</th><th>Total</th></tr></thead>
                    <tbody>{historial.facturas.map((f) => (
                      <tr key={f.id}>
                        <td>{f.numeroFactura}</td>
                        <td>{f.razonSocialProveedor}</td>
                        <td>{formatFechaCorta(f.fechaEmision)}</td>
                        <td>${Number(f.importeTotal || 0).toFixed(2)}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                ) : <p className="buzon-empty">Sin facturas importadas por Buzón SRI.</p>}
              </section>

              <section>
                <h3>Retenciones recibidas</h3>
                {historial.retenciones?.length > 0 ? (
                  <table className="buzon-hist-table">
                    <thead><tr><th>Agente de Retención</th><th>Fecha</th><th>Ret. IVA</th><th>Ret. Renta</th></tr></thead>
                    <tbody>{historial.retenciones.map((r) => (
                      <tr key={r.id}>
                        <td>{r.razonSocialAgente}</td>
                        <td>{formatFechaCorta(r.fechaEmision)}</td>
                        <td>${Number(r.totalRetencionIva || 0).toFixed(2)}</td>
                        <td>${Number(r.totalRetencionRenta || 0).toFixed(2)}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                ) : <p className="buzon-empty">Sin retenciones recibidas registradas.</p>}
              </section>

              <section>
                <h3>Notas de Crédito / Débito recibidas</h3>
                {historial.docsOtros?.length > 0 ? (
                  <table className="buzon-hist-table">
                    <thead><tr><th>Tipo</th><th>Emisor</th><th>Fecha</th><th>Total</th></tr></thead>
                    <tbody>{historial.docsOtros.map((d) => (
                      <tr key={d.id}>
                        <td>{d.tipoDescripcion}</td>
                        <td>{d.razonSocialEmisor}</td>
                        <td>{formatFechaCorta(d.fechaEmision)}</td>
                        <td>${Number(d.importeTotal || 0).toFixed(2)}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                ) : <p className="buzon-empty">Sin notas de crédito/débito registradas.</p>}
              </section>

              <div className="buzon-historial-actions">
                <button className="btn-secondary" onClick={cargarHistorial}>↺ Actualizar</button>
              </div>
            </div>
          ) : (
            <p className="buzon-empty">No se pudo cargar el historial.</p>
          )}
        </div>
      )}
    </div>
  );
}
