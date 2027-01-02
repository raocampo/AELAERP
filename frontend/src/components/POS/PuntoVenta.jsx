import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { errorConsumidorFinal } from '../../utils/consumidorFinal';
import ModalIdentificarCliente from '../Clientes/ModalIdentificarCliente';
import { completarCodigosManuales } from '../../utils/productoManual';
import toast from 'react-hot-toast';
import CrearProductoRapido from '../shared/CrearProductoRapido';
import api from '../../services/api';
import { useAuth } from '../../context/useAuth';
import EstadoRuc from '../shared/EstadoRuc';
import AvisoListaPrecios from '../shared/AvisoListaPrecios';
import { aplicarPrecios, precioConLista } from '../../utils/listasPrecios';
import { abrirBlobEnNuevaPestana } from '../../utils/exportCsv';
import { enviarBufferUSB } from '../../utils/impresoraUsb';
import { apiOffline, estaOnline } from '../../utils/syncQueue';
import { fechaLocalOffset, hoyLocal } from '../../utils/fecha';
import { distribuirDescuentoGeneral, subtotalBase } from '../../utils/descuentoGeneral';
import { requiereBanco } from '../../utils/formasPago';
import { fmtMoneda, normalizarDecimal } from '../../utils/formato';
import { useBancos } from '../../hooks/useBancos';
import SelectorPuntoVenta from '../shared/SelectorPuntoVenta';
import SelectorIvaFactura from '../shared/SelectorIvaFactura';
import BotonEscaner from '../shared/BotonEscaner';
import { useLectorCodigo } from '../../context/useLectorCodigo';
import { errorIvaFactura } from '../../utils/ivaFactura';
import SelectorSeries from '../Equipos/SelectorSeries';
import { errorSeriesCarrito, lineaConSerie, seriesParaEnviar } from '../Equipos/seriesVenta';
import { useCodigosConSerie } from '../Equipos/useCodigosConSerie';
import PagoTradeIn from '../Equipos/PagoTradeIn';
import { etiquetaPagoTradeIn, datosPagoSaldo } from '../Equipos/tradeInUtils';
import './PuntoVenta.css';

const TIPOS_ID = [
  { valor: '07', label: 'Consumidor Final' },
  { valor: '05', label: 'Cédula' },
  { valor: '04', label: 'RUC' },
  { valor: '06', label: 'Pasaporte' },
];

const FORMAS_FACTURA = [
  { value: '01',  sriCodigo: '01', label: '💵 Efectivo' },
  { value: '16',  sriCodigo: '16', label: '💳 Tarjeta débito' },
  { value: '19',  sriCodigo: '19', label: '💳 Tarjeta crédito' },
  { value: 'TRF', sriCodigo: '20', label: '🏦 Transferencia / Depósito' },
  { value: 'CHQ', sriCodigo: '20', label: '🧾 Cheque' },
  { value: 'APP', sriCodigo: '17', label: '📱 App (Ahorita / De Una / Otra)' },
];

const OTRO_FINANCIERO = 'Otros con utilización del sistema financiero';
// Plan Lite básico: solo efectivo u otros con sistema financiero.
const FORMAS_FACTURA_BASICO = [FORMAS_FACTURA[0], { value: '20', sriCodigo: '20', label: `🏦 ${OTRO_FINANCIERO}` }];
const FORMAS_NOTA_BASICO = ['Efectivo', OTRO_FINANCIERO];
const FORMAS_NOTA = ['Efectivo', 'Transferencia', 'Tarjeta débito', 'Tarjeta crédito', 'Cheque', 'Aplicaciones (Ahorita/De Una)'];

export default function PuntoVenta() {
  const navigate = useNavigate();
  const location = useLocation();
  const { sistema } = useAuth();
  // Módulo Equipos (fase 1): IMEI/serie de cada celular/equipo vendido.
  const moduloEquipos = Boolean(sistema?.equiposHabilitado);
  const codigosSerie = useCodigosConSerie(moduloEquipos);
  const [lineaSeries, setLineaSeries] = useState(null); // uid de la línea en el selector de IMEI
  // Mesas y Comandas (restaurante): si venimos de "Cobrar mesa", precarga el
  // carrito con lo ya pedido y, al emitir con éxito, cierra la comanda y
  // libera la mesa — ver ComandaMesa.jsx. En el flujo normal de POS esto
  // queda en null y no cambia nada del comportamiento existente.
  const [comandaOrigen, setComandaOrigen] = useState(location.state?.comandaParaCobrar || null);
  // Equipos y Servicio Técnico: "Cobrar en el POS" desde una orden de
  // servicio precarga sus repuestos/mano de obra y el cliente; al emitir con
  // éxito marca la orden como entregada (DetalleOrdenServicio.jsx). Null en
  // el flujo normal del POS.
  const [ordenServicioOrigen, setOrdenServicioOrigen] = useState(location.state?.ordenServicioParaCobrar || null);
  const clienteOrden = location.state?.ordenServicioParaCobrar?.cliente || null;
  const [tipoDocumento, setTipoDocumento] = useState(sistema?.documentoPosDefault || 'factura');
  const [tipoId, setTipoId] = useState(clienteOrden?.tipoIdentificacion || '07');
  const [identificacion, setIdentificacion] = useState(clienteOrden?.identificacion || '9999999999999');
  const [razonSocial, setRazonSocial] = useState(clienteOrden?.razonSocial || 'CONSUMIDOR FINAL');
  const [direccion, setDireccion] = useState(clienteOrden?.direccion || '');
  const [email, setEmail] = useState(clienteOrden?.email || '');
  // Pagos mixtos: 1+ líneas {formaPago, monto, referencia}. Con 1 sola línea
  // se comporta igual que antes (el monto se autocompleta con el total); con
  // 2+ el cajero reparte el total entre varias formas de pago. El valor de
  // formaPago cambia de significado según tipoDocumento (código SRI para
  // factura, texto libre para nota de venta) — ver FORMAS_FACTURA/FORMAS_NOTA.
  const [pagos, setPagos] = useState([{ formaPago: '01', monto: '', referencia: '', bancoId: '' }]);
  const bancos = useBancos();
  const [fechaEmision, setFechaEmision] = useState(hoyLocal());
  // Res. SRI NAC-DGERCGC25-00000014: fecha de emisión = fecha real de la
  // operación, sin backdating — el backend rechaza más de 3 días de atraso
  // o fechas futuras; el picker refleja ese mismo rango para no dejar
  // elegir algo que luego el servidor va a rechazar.
  // hoyLocal()/fechaLocalOffset() usan la hora LOCAL del navegador (nunca
  // toISOString(), que es UTC) — con Ecuador en UTC-5, toISOString() ya
  // muestra el día siguiente a partir de las 19:00 hora local, lo que
  // generaba facturas fechadas "mañana" y el SRI las rechazaba con "FECHA
  // EMISION EXTEMPORANEA" (quemando el secuencial sin poder reutilizarlo).
  const fechaEmisionMin = fechaLocalOffset(-3);
  const fechaEmisionMax = hoyLocal();
  const [codigoBarras, setCodigoBarras] = useState('');
  // Código leído que no existe: abre la ventana "Crear producto" con él.
  const [codigoNuevo, setCodigoNuevo] = useState(null);
  const [busqueda, setBusqueda] = useState('');
  const [resultados, setResultados] = useState([]);
  // Descuento sobre el total de la venta (no por producto) — a veces el
  // descuento se pacta sobre la compra completa, no producto por producto.
  // Se reparte a prorrata entre las líneas antes de emitir (el SRI no tiene
  // un campo de "descuento general" en el XML) — ver utils/descuentoGeneral.js.
  const [descuentoGeneral, setDescuentoGeneral] = useState('');
  // uid identifica cada línea del carrito de forma estable, independiente de
  // codigoPrincipal (que puede repetirse o venir vacío en líneas manuales) —
  // así actualizarLinea/quitarLinea nunca chocan entre dos líneas distintas.
  const uidSeq = useRef(0);
  const nuevoUid = () => `L${Date.now()}-${uidSeq.current++}`;
  const listaPreciosRef = useRef(null); // lista de precios del cliente elegido
  const [carrito, setCarrito] = useState(() => (
    (location.state?.comandaParaCobrar?.items || location.state?.ordenServicioParaCobrar?.items)?.map((it) => ({
      uid: `L0-${uidSeq.current++}`,
      codigoPrincipal: it.codigoPrincipal,
      descripcion: it.descripcion,
      cantidad: Number(it.cantidad || 1),
      precioUnitario: Number(it.precioUnitario || 0),
      ivaPorcentaje: Number(it.ivaPorcentaje || 0),
    })) || []
  ));
  const [telefono, setTelefono] = useState(clienteOrden?.telefono || '');
  const [guardando, setGuardando] = useState(false);
  const [buscandoSRI, setBuscandoSRI] = useState(false);
  const [mensajeSRI, setMensajeSRI] = useState('');
  const [clienteIdBD, setClienteIdBD] = useState(clienteOrden?.id || null);
  const [clienteOriginal, setClienteOriginal] = useState({
    direccion: clienteOrden?.direccion || '', email: clienteOrden?.email || '', telefono: clienteOrden?.telefono || '',
  });
  const [docEmitido, setDocEmitido] = useState(null); // { id, tipo, numero, total }
  const [showModalCliente, setShowModalCliente] = useState(false);
  const [avisoTope, setAvisoTope] = useState(''); // abre la ventana para identificar al cliente
  const clientePendiente = useRef(null);
  const [puntoVenta, setPuntoVenta] = useState(null);
  const dropRef = useRef(null);

  useEffect(() => {
    // Negocio Popular no puede emitir factura bajo ninguna circunstancia,
    // sin importar lo que diga documentoPosDefault (por si quedó mal
    // configurado antes de marcar el régimen).
    setTipoDocumento(sistema?.negocioPopular ? 'nota_venta' : (sistema?.documentoPosDefault || 'factura'));
  }, [sistema?.documentoPosDefault, sistema?.negocioPopular]);

  // Al cambiar entre factura/nota de venta, la forma de pago por defecto
  // cambia de código SRI ('01') a texto libre ('Efectivo') — evita mandar
  // un código SRI en una nota de venta o viceversa si el cajero no toca el selector.
  useEffect(() => {
    setPagos([{ formaPago: tipoDocumento === 'factura' ? '01' : 'Efectivo', monto: '', referencia: '' }]);
  }, [tipoDocumento]);

  // Avisa cuando una venta guardada offline finalmente se sincroniza (evento
  // disparado por procesarCola() en utils/syncQueue.js) — el cajero puede
  // haber seguido vendiendo mientras tanto, así que esto es solo un aviso,
  // no intenta reabrir el modal de la venta original.
  useEffect(() => {
    const onSyncOk = (e) => {
      const { entidad, data } = e.detail || {};
      if (entidad !== 'factura' && entidad !== 'nota_venta') return;
      const numero = data?.numeroFactura || data?.numeroNota;
      if (numero) toast.success(`Venta sincronizada — ahora es ${entidad === 'factura' ? 'Factura' : 'Nota de venta'} ${numero}`);
    };
    window.addEventListener('aela:sync-item-ok', onSyncOk);
    return () => window.removeEventListener('aela:sync-item-ok', onSyncOk);
  }, []);

  const aplicarCliente = (c) => {
    setIdentificacion(c.identificacion);
    setRazonSocial(c.razonSocial);
    setDireccion(c.direccion);
    setEmail(c.email);
    setTelefono(c.telefono);
    setClienteIdBD(c.clienteId);
    setClienteOriginal({ direccion: c.direccion, email: c.email, telefono: c.telefono });
    setMensajeSRI('');
  };

  // Al cambiar tipo: si es 07 → poner consumidor final; si sale de 07 → limpiar campos
  useEffect(() => {
    // El cliente elegido en la ventana se carga sobre el nuevo tipo.
    if (clientePendiente.current) {
      aplicarCliente(clientePendiente.current);
      clientePendiente.current = null;
      return;
    }
    if (tipoId === '07') {
      setIdentificacion('9999999999999');
      setRazonSocial('CONSUMIDOR FINAL');
      setDireccion('');
      setEmail('');
      setTelefono('');
    } else {
      setIdentificacion('');
      setRazonSocial('');
      setDireccion('');
      setEmail('');
      setTelefono('');
    }
    setMensajeSRI('');
    setClienteIdBD(null);
    setClienteOriginal({ direccion: '', email: '', telefono: '' });
  }, [tipoId]);

  const consultarSRI = async (idParam) => {
    const limpio = (idParam ?? identificacion).trim();
    if (tipoId === '07') return;
    const esRUC = /^\d{13}$/.test(limpio);
    if (!/^\d{10}$/.test(limpio) && !esRUC) {
      if (limpio.length > 0) setMensajeSRI('Ingrese 10 dígitos (cédula) o 13 dígitos (RUC)');
      return;
    }
    // Corrige el tipo de identificación según la longitud del número YA (sin
    // esperar la respuesta del SRI/BD local, para que aplique también a
    // clientes nuevos sin registro previo) — evita enviar al SRI un RUC de
    // 13 dígitos etiquetado como cédula (o viceversa), que el SRI rechaza.
    setTipoId(esRUC ? '04' : '05');

    setBuscandoSRI(true);
    setMensajeSRI('');
    setClienteIdBD(null);
    setClienteOriginal({ direccion: '', email: '', telefono: '' });
    try {
      const res = await api.get(`/clientes/sri/${limpio}`);
      const d = res.data;
      if (d.success && d.data) {
        const c = d.data;
        if (c.tipoIdentificacion) setTipoId(c.tipoIdentificacion);
        setRazonSocial(c.razonSocial || '');
        setDireccion(c.direccion || '');
        setEmail(c.email || '');
        setTelefono(c.telefono || '');
        if (d.requiereDatosManuales) {
          setClienteIdBD(null);
          setMensajeSRI('Identificación válida — complete los datos del cliente');
          setShowModalCliente(true);
        } else {
          setClienteIdBD(c.id || null);
          setClienteOriginal({
            direccion: c.direccion || '',
            email: c.email || '',
            telefono: c.telefono || '',
          });
          const incompleto = !c.direccion || !c.email || !c.telefono;
          if (incompleto) {
            setMensajeSRI('⚠ Datos incompletos — complete los campos faltantes');
            setShowModalCliente(true);
          } else {
            setMensajeSRI('');
          }
        }
      } else if (d.servicioNoDisponible) {
        setMensajeSRI('SRI no disponible — ingrese los datos manualmente');
      } else if (d.encontrado === false) {
        setMensajeSRI('No encontrado en SRI — ingrese los datos manualmente');
      } else {
        setMensajeSRI('No se pudo obtener información — ingrese los datos manualmente');
      }
    } catch (err) {
      const msg = err.response?.data?.mensaje;
      const debug = err.response?.data?.debug;
      setMensajeSRI((msg || 'Error al consultar el SRI') + (debug ? ` [${debug}]` : ' — ingrese los datos manualmente'));
    } finally {
      setBuscandoSRI(false);
    }
  };

  useEffect(() => {
    if (busqueda.trim().length < 1) {
      setResultados([]);
      return;
    }

    const timer = setTimeout(async () => {
      try {
        const res = await api.get('/productos/buscar', { params: { q: busqueda } });
        setResultados(res.data?.data || []);
      } catch {
        setResultados([]);
      }
    }, 250);

    return () => clearTimeout(timer);
  }, [busqueda]);

  useEffect(() => {
    const cerrar = (event) => {
      if (dropRef.current && !dropRef.current.contains(event.target)) {
        setResultados([]);
      }
    };
    document.addEventListener('mousedown', cerrar);
    return () => document.removeEventListener('mousedown', cerrar);
  }, []);

  // Subtotal ANTES del descuento general — lo que se muestra como
  // "Subtotal" en el resumen, y el tope contra el que se valida que el
  // descuento general ingresado no sea mayor a lo que hay para descontar.
  const subtotalAntesDescGeneral = useMemo(() => subtotalBase(carrito), [carrito]);

  // Reparte el descuento general a prorrata entre las líneas (suma al
  // descuento propio de cada una) — de ahí en más, el resto de los cálculos
  // (y lo que se envía al backend al emitir) usan este carrito "efectivo",
  // no el original, así el descuento general queda 100% reflejado.
  const carritoConDescGeneral = useMemo(
    () => distribuirDescuentoGeneral(carrito, descuentoGeneral),
    [carrito, descuentoGeneral],
  );

  // Línea = cantidad × precio − descuento de la línea, y el IVA se calcula
  // sobre esa base ya descontada (mismo criterio que FormFactura.jsx, para
  // que un mismo carrito dé el mismo total sin importar por dónde se emita).
  const subtotal = useMemo(
    () => carritoConDescGeneral.reduce((acc, item) => {
      const linea = Number(item.cantidad || 0) * Number(item.precioUnitario || 0) - Number(item.descuento || 0);
      return acc + linea;
    }, 0),
    [carritoConDescGeneral],
  );

  const totalConIva = useMemo(
    () => carritoConDescGeneral.reduce((acc, item) => {
      const linea = Number(item.cantidad || 0) * Number(item.precioUnitario || 0) - Number(item.descuento || 0);
      return acc + linea + linea * (Number(item.ivaPorcentaje || 0) / 100);
    }, 0),
    [carritoConDescGeneral],
  );

  // Desglose para el resumen de la factura: base imponible por tarifa (ya con
  // los descuentos de línea y el general) y el IVA de cada tarifa. Base + IVA
  // = totalConIva, así el cajero ve de dónde sale el total que cobra.
  const desgloseIva = useMemo(() => {
    const porTarifa = new Map();
    carritoConDescGeneral.forEach((item) => {
      const pct = Number(item.ivaPorcentaje || 0);
      const linea = Number(item.cantidad || 0) * Number(item.precioUnitario || 0) - Number(item.descuento || 0);
      porTarifa.set(pct, (porTarifa.get(pct) || 0) + linea);
    });
    return [...porTarifa.entries()]
      .filter(([, base]) => Math.abs(base) > 0.000001)
      .sort(([a], [b]) => b - a)
      .map(([pct, base]) => ({ pct, base, iva: base * pct / 100 }));
  }, [carritoConDescGeneral]);
  const descuentoGeneralNum = Math.min(Number(descuentoGeneral) || 0, subtotalAntesDescGeneral);

  // Total a cobrar: con IVA para facturas, sin IVA para notas de venta (RIMPE)
  const total = tipoDocumento === 'factura' ? totalConIva : subtotal;
  const errorIva = tipoDocumento === 'factura' ? errorIvaFactura(carrito, fechaEmision, { sistema, establecimiento: puntoVenta?.establecimiento }) : '';

  // Con una sola línea de pago, autocompletar el monto con el total (mismo
  // comportamiento de siempre — el cajero no tiene que escribirlo). Con 2+
  // líneas no se toca nada: el cajero está repartiendo el total a mano.
  useEffect(() => {
    // Una línea "Equipo recibido" (trade-in) conserva su valor: no pasa del saldo.
    if (pagos.length === 1 && pagos[0].formaPago !== 'TI') {
      setPagos((prev) => [{ ...prev[0], monto: total > 0 ? total.toFixed(2) : '' }]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [total]);

  // Módulo Equipos (fase 4): el saldo de un equipo recibido (trade-in) solo
  // sirve para su dueño: si cambia el cliente, se quita esa forma de pago.
  useEffect(() => {
    setPagos((prev) => {
      const sin = prev.filter((p) => p.formaPago !== 'TI');
      if (sin.length === prev.length) return prev;
      return sin.length ? sin : [{ formaPago: '01', monto: total > 0 ? total.toFixed(2) : '', referencia: '', bancoId: '' }];
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identificacion]);

  // Saldo a favor del cliente: equipo recibido (trade-in) o anticipo
  // (2026-12-20). Las dos son líneas 'TI' (SRI 15, compensación) con su saldo.
  const aplicarTradeIn = (t) => {
    setPagos((prev) => {
      const datos = datosPagoSaldo(t);
      if (prev.some((p) => p.saldoClave === datos.saldoClave)) return prev;
      const linea = { formaPago: 'TI', ...datos, tradeInNumero: t.numero, saldoTradeIn: t.saldo, monto: t.monto.toFixed(2), referencia: '', bancoId: '' };
      if (prev.length === 1 && prev[0].formaPago !== 'TI') {
        const resto = Number((total - t.monto).toFixed(2));
        return resto > 0.009 ? [linea, { ...prev[0], monto: resto.toFixed(2) }] : [linea];
      }
      return [...prev, linea];
    });
  };

  // Cobro de una orden de servicio con anticipo (2026-12-20): el anticipo se
  // aplica solo, una vez, cuando ya están los ítems y el cliente de la orden.
  const anticiposAplicados = useRef(false);
  useEffect(() => {
    const lista = ordenServicioOrigen?.anticipos || [];
    if (anticiposAplicados.current || !lista.length || !(total > 0) || tipoDocumento !== 'factura') return;
    if (String(identificacion).trim() !== String(clienteOrden?.identificacion || '').trim()) return;
    anticiposAplicados.current = true;
    let resto = total;
    for (const a of lista) {
      const monto = Number(Math.min(Number(a.saldo) || 0, resto).toFixed(2));
      if (!(monto > 0)) break;
      aplicarTradeIn({ ...a, monto });
      resto = Number((resto - monto).toFixed(2));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [total, identificacion, tipoDocumento, ordenServicioOrigen]);

  const totalPagos = useMemo(
    () => pagos.reduce((acc, p) => acc + (parseFloat(p.monto) || 0), 0),
    [pagos],
  );
  const restante = Number((total - totalPagos).toFixed(2));
  const pagosCuadran = Math.abs(restante) < 0.01;

  const agregarLineaPago = () => {
    setPagos((prev) => [
      ...prev,
      { formaPago: tipoDocumento === 'factura' ? '01' : 'Efectivo', monto: restante > 0 ? restante.toFixed(2) : '', referencia: '', bancoId: '' },
    ]);
  };
  const quitarLineaPago = (index) => {
    setPagos((prev) => {
      if (prev.length > 1) return prev.filter((_, i) => i !== index);
      // La única línea era el equipo recibido: vuelve a efectivo por el total.
      if (prev[index]?.formaPago === 'TI') return [{ formaPago: '01', monto: total > 0 ? total.toFixed(2) : '', referencia: '', bancoId: '' }];
      return prev;
    });
  };
  const actualizarLineaPago = (index, campo, valor) => {
    setPagos((prev) => prev.map((p, i) => (i === index ? { ...p, [campo]: valor } : p)));
  };

  // `esPaquete`: vender la presentación empacada completa (ej. "Funda x10")
  // en vez de la unidad suelta — mismo producto/código, pero es una línea
  // de carrito distinta (precio y cantidad tienen otro significado: acá
  // "cantidad" son paquetes, no unidades). El backend resuelve el factor
  // real de conversión desde el catálogo al descontar stock — nunca desde
  // lo que mande esta pantalla (ver utils/inventario.js).
  const agregarProducto = (producto, esPaquete = false) => {
    // Celulares/equipos con control de serie: una línea por producto y se
    // abre el selector de IMEI (la cantidad sale de los IMEI elegidos).
    if (moduloEquipos && producto.controlSerie && !esPaquete) {
      const existente = carrito.find((item) => item.codigoPrincipal === producto.codigoPrincipal && !item.esPaquete);
      const uid = existente?.uid || nuevoUid();
      if (!existente) {
        setCarrito((prev) => [...prev, {
          uid,
          codigoPrincipal: producto.codigoPrincipal,
          descripcion: producto.nombre,
          cantidad: 0,
          precioUnitario: precioConLista(listaPreciosRef.current, producto),
          ivaPorcentaje: Number(producto.tarifaIva || 0),
          descuento: 0,
          controlSerie: true,
          series: [],
        }]);
      }
      setLineaSeries(uid);
      setBusqueda('');
      setResultados([]);
      return;
    }
    setCarrito((prev) => {
      const existente = prev.find((item) => item.codigoPrincipal === producto.codigoPrincipal && Boolean(item.esPaquete) === esPaquete);
      if (existente) {
        return prev.map((item) => (
          item === existente
            ? { ...item, cantidad: Number(item.cantidad) + 1 }
            : item
        ));
      }

      return [
        ...prev,
        {
          uid: nuevoUid(),
          codigoPrincipal: producto.codigoPrincipal,
          descripcion: esPaquete ? `${producto.nombre} (${producto.nombrePaquete})` : producto.nombre,
          cantidad: 1,
          precioUnitario: precioConLista(listaPreciosRef.current, producto, esPaquete),
          ivaPorcentaje: Number(producto.tarifaIva || 0),
          descuento: 0,
          ...(esPaquete ? { esPaquete: true } : {}),
        },
      ];
    });

    setBusqueda('');
    setResultados([]);
  };

  // Línea sin producto de catálogo — igual que "+ Agregar línea manualmente"
  // en Factura/Nota de Venta, para cobrar algo que no está en el inventario.
  // `manual: true` solo sirve para decidir si esta fila muestra el checkbox
  // "Añadir al catálogo" (no tiene sentido en una línea ya tomada del
  // catálogo, que agregarProducto() no marca). Si se marca el checkbox, al
  // cobrar el backend crea el producto (código/descripción/precio/IVA de
  // esta misma línea) y registra su movimiento de inventario — ver
  // utils/inventario.js#aplicarMovimientosVentaDesdeDetalles.
  const agregarLineaManual = () => {
    setCarrito((prev) => [
      ...prev,
      // Marcado por defecto: lo escrito a mano queda en Gestión de Productos
      // para la próxima venta (se puede desmarcar para un cobro de una vez).
      { uid: nuevoUid(), codigoPrincipal: '', descripcion: '', cantidad: 1, precioUnitario: 0, ivaPorcentaje: 15, descuento: 0, manual: true, crearEnCatalogo: true },
    ]);
  };

  // Escanear el IMEI de un equipo en stock agrega su producto al carrito con
  // ese IMEI ya elegido. Devuelve true si lo encontró.
  const agregarEquipoPorIdentificador = async (valor) => {
    let equipo;
    try {
      equipo = (await api.get('/equipos/buscar', { params: { valor } })).data?.data;
    } catch {
      return false;
    }
    if (!equipo) return false;
    if (equipo.propietario !== 'EMPRESA' || !['EN_STOCK', 'RESERVADO'].includes(equipo.estado)) {
      toast.error(`El equipo ${equipo.identificadorPrincipal} no está disponible para la venta (${equipo.estado}).`);
      return true;
    }
    if (!equipo.productoId) {
      toast.error(`El equipo ${equipo.identificadorPrincipal} no está enlazado a un producto. Edítelo en Equipos y elija el producto.`);
      return true;
    }
    let producto;
    try {
      producto = (await api.get(`/productos/${equipo.productoId}`)).data?.data;
    } catch {
      toast.error('No se pudo cargar el producto del equipo');
      return true;
    }
    if (!producto) return false;
    const imei = equipo.identificadorPrincipal;
    if (carrito.some((item) => (item.series || []).includes(imei))) {
      toast(`${imei} ya está en el carrito.`);
      return true;
    }
    setCarrito((prev) => {
      const existente = prev.find((item) => item.codigoPrincipal === producto.codigoPrincipal && !item.esPaquete);
      if (existente) {
        return prev.map((item) => {
          if (item !== existente) return item;
          const series = [...(item.series || []), imei];
          return { ...item, controlSerie: true, series, cantidad: series.length };
        });
      }
      return [...prev, {
        uid: nuevoUid(),
        codigoPrincipal: producto.codigoPrincipal,
        descripcion: producto.nombre,
        cantidad: 1,
        precioUnitario: precioConLista(listaPreciosRef.current, producto),
        ivaPorcentaje: Number(producto.tarifaIva || 0),
        descuento: 0,
        controlSerie: true,
        series: [imei],
      }];
    });
    toast.success(`Agregado ${producto.nombre} — IMEI/serie ${imei}`);
    return true;
  };

  // `codigoLeido`: viene de la cámara o del celular vinculado como lector;
  // sin él se usa lo escrito (o lo que dejó la pistola USB) en el campo.
  const agregarProductoPorCodigo = async (codigoLeido) => {
    const codigo = String(typeof codigoLeido === 'string' ? codigoLeido : codigoBarras).trim();
    if (!codigo) return;

    try {
      const res = await api.get('/productos/buscar', { params: { q: codigo } });
      const items = res.data?.data || [];
      const exacto = items.find((item) => {
        const codigoPrincipal = String(item.codigoPrincipal || '').trim().toUpperCase();
        const codigoAuxiliar = String(item.codigoAuxiliar || '').trim().toUpperCase();
        const buscado = codigo.toUpperCase();
        return codigoPrincipal === buscado || codigoAuxiliar === buscado;
      });

      if (exacto) {
        agregarProducto(exacto);
        setCodigoBarras('');
        return;
      }

      if (items.length === 1) {
        agregarProducto(items[0]);
        setCodigoBarras('');
        return;
      }

      if (items.length > 1) {
        setBusqueda(codigo);
        setResultados(items);
        toast('Se encontraron varios productos. Seleccione uno del listado.');
        return;
      }

      // ¿Es el IMEI/serie de un equipo en stock? (escanear la caja del celular)
      if (moduloEquipos && await agregarEquipoPorIdentificador(codigo)) {
        setCodigoBarras('');
        return;
      }

      setCodigoBarras('');
      setCodigoNuevo(codigo); // abre "Crear producto" con el código ya cargado
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'No se pudo buscar el producto por código');
    }
  };

  // Códigos leídos con el celular vinculado (botón 📱 Lector celular).
  useLectorCodigo((codigo) => agregarProductoPorCodigo(codigo));

  const actualizarLinea = (uid, campo, valor) => {
    setCarrito((prev) => prev.map((item) => (
      item.uid === uid ? { ...item, [campo]: valor } : item
    )));
  };

  const quitarLinea = (uid) => {
    setCarrito((prev) => prev.filter((item) => item.uid !== uid));
  };

  // Con impresora térmica configurada, el recibo del cobro es el ticket
  // térmico (completo: clave de acceso, forma de pago, enlace). El PDF queda
  // como opción aparte — antes salían los dos y el PDF se cortaba (2026-12-22).
  const hayTermica = Boolean(sistema?.impresoraHabilitada && sistema?.impresoraModo && sistema.impresoraModo !== 'ninguna');

  const abrirReciboEmitido = async (id, tipo) => {
    if (hayTermica) await imprimirTicketTermico(id, tipo);
    else await imprimirReciboDoc(id, tipo);
  };

  const imprimirReciboDoc = async (id, tipo) => {
    const endpoint = tipo === 'nota_venta'
      ? `/notas-venta/${id}/recibo`
      : `/facturas/${id}/recibo`;
    try {
      await abrirBlobEnNuevaPestana(api, endpoint);
    } catch {
      toast.error('No se pudo generar el recibo');
    }
  };

  // Ticket térmico ESC/POS (etiquetas/cajón/recibo directo) — alternativa al
  // PDF de arriba para negocios con impresora térmica configurada
  // (Configuración del Sistema → Impresión). En modo 'red' el backend manda
  // los bytes por TCP; en modo 'usb' solo genera el buffer y el navegador lo
  // manda por WebUSB (el backend en la nube no alcanza el puerto USB).
  const imprimirTicketTermico = async (id, tipo) => {
    try {
      if (sistema?.impresoraModo === 'usb') {
        const res = await api.post(`/impresora/recibo/${tipo}/${id}/generar`, {}, { responseType: 'arraybuffer' });
        await enviarBufferUSB(res.data);
      } else {
        await api.post(`/impresora/recibo/${tipo}/${id}`);
      }
      toast.success('Ticket enviado a la impresora térmica');
    } catch (err) {
      toast.error(err.response?.data?.mensaje || err.message || 'No se pudo imprimir el ticket térmico');
    }
  };

  const abrirCajonDinero = async () => {
    try {
      if (sistema?.impresoraModo === 'usb') {
        const res = await api.post('/impresora/cajon/generar', {}, { responseType: 'arraybuffer' });
        await enviarBufferUSB(res.data);
      } else {
        await api.post('/impresora/cajon');
      }
    } catch (err) {
      toast.error(err.response?.data?.mensaje || err.message || 'No se pudo abrir el cajón de dinero');
    }
  };

  // Mesas y Comandas: si esta venta viene de "Cobrar mesa", enlaza el
  // documento recién emitido con la comanda y libera la mesa. Best-effort —
  // si falla, la venta YA está hecha (es lo importante); solo avisa para
  // que se libere la mesa a mano desde Mesas.
  const cerrarComandaSiCorresponde = async (tipo, documentoId) => {
    if (!comandaOrigen || !documentoId) return;
    try {
      const res = await api.post(`/mesas/comandas/${comandaOrigen.id}/cerrar`, {
        tipo, documentoId,
        // indices: null = cobra todo lo pendiente (mesa normal); array =
        // cuenta dividida por ítems, ver ComandaMesa.jsx → irACobrar.
        ...(comandaOrigen.indices && { indices: comandaOrigen.indices }),
      });
      if (res.data?.mesaLiberada) {
        toast.success(`Mesa ${comandaOrigen.mesaNombre || ''} liberada`);
      } else {
        toast(`Cobro registrado — quedan $${Number(res.data?.totalRestante || 0).toFixed(2)} pendientes en ${comandaOrigen.mesaNombre || 'la mesa'}`, { icon: '🔀' });
      }
      setComandaOrigen(null);
    } catch (err) {
      toast.error(err.response?.data?.mensaje || 'La venta se registró, pero no se pudo actualizar la comanda automáticamente');
    }
  };

  // Equipos y Servicio Técnico: enlaza la venta con la orden y la marca
  // entregada. Best-effort, igual que la comanda: la venta ya está hecha.
  const entregarOrdenSiCorresponde = async (tipo, documentoId) => {
    if (!ordenServicioOrigen || !documentoId) return;
    try {
      await api.post(`/servicio-tecnico/ordenes/${ordenServicioOrigen.id}/entregar`, { tipo, documentoId });
      toast.success(`Orden de servicio N.° ${ordenServicioOrigen.numero} entregada`);
      setOrdenServicioOrigen(null);
    } catch (err) {
      toast.error(err.response?.data?.mensaje || 'La venta se registró, pero no se pudo marcar la orden como entregada: hágalo desde la orden');
    }
  };

  const emitirDocumento = async () => {
    if (errorIva) return toast.error(errorIva);
    const errorTope = errorConsumidorFinal(tipoId, identificacion, total);
    if (errorTope) return setAvisoTope(errorTope);
    if (carrito.length === 0) {
      toast.error('Agregue al menos un producto al carrito');
      return;
    }
    const lineaSinDescripcion = carrito.find((item) => !String(item.descripcion || '').trim());
    if (lineaSinDescripcion) {
      // El nombre vacío puede venir de una línea manual sin llenar, pero
      // también de un producto del catálogo con el nombre vaciado por
      // error al editarlo — sin distinguir el caso, el mensaje anterior
      // mandaba al cajero a buscar una línea manual que no existía.
      toast.error(
        lineaSinDescripcion.manual
          ? 'Todas las líneas del carrito necesitan una descripción (revise las líneas manuales)'
          : `El producto con código "${lineaSinDescripcion.codigoPrincipal || '(sin código)'}" no tiene nombre en el catálogo — corríjalo en Gestión de Productos`
      );
      return;
    }
    // Líneas manuales para el catálogo sin código: se les genera uno (y se
    // muestra en el carrito) en lugar de bloquear la venta.
    if (carrito.some((item) => item.crearEnCatalogo && !String(item.codigoPrincipal || '').trim())) {
      setCarrito(completarCodigosManuales(carrito));
      toast('Se generó el código de las líneas manuales que se guardarán en el catálogo. Revise y cobre de nuevo.', { icon: 'ℹ️' });
      return;
    }
    const errorSeries = errorSeriesCarrito(carrito, moduloEquipos, codigosSerie);
    if (errorSeries) {
      toast.error(errorSeries);
      return;
    }
    if (Number(descuentoGeneral || 0) > subtotalAntesDescGeneral) {
      toast.error(`El descuento general ($${Number(descuentoGeneral).toFixed(2)}) no puede ser mayor al subtotal ($${subtotalAntesDescGeneral.toFixed(2)})`);
      return;
    }
    if (pagos.some((p) => p.formaPago === 'TI') && (tipoDocumento !== 'factura' || !estaOnline())) {
      toast.error(tipoDocumento !== 'factura'
        ? 'El saldo a favor del cliente (equipo recibido o anticipo) solo se aplica en factura'
        : 'Para aplicar el saldo a favor del cliente se necesita conexión a internet');
      return;
    }
    if (pagos.some((p) => p.formaPago === 'TI' && Number(p.monto) > Number(p.saldoTradeIn) + 0.001)) {
      toast.error('El valor aplicado no puede pasar del saldo a favor del cliente');
      return;
    }
    if (pagos.some((p) => !(parseFloat(p.monto) > 0))) {
      toast.error('Cada forma de pago necesita un monto mayor a cero');
      return;
    }
    if (!pagosCuadran) {
      toast.error(restante > 0 ? `Faltan $${restante.toFixed(2)} por cubrir en las formas de pago` : `Las formas de pago suman $${Math.abs(restante).toFixed(2)} de más`);
      return;
    }
    if (pagos.some((p) => requiereBanco(tipoDocumento === 'factura' ? { uid: p.formaPago } : { formaPago: p.formaPago }) && !p.bancoId)) {
      toast.error('Seleccione la cuenta bancaria para cada pago con transferencia, tarjeta o app móvil');
      return;
    }

    setGuardando(true);
    const online = estaOnline();
    try {
      // Gestión de cliente en BD — solo online. Sin conexión, se manda la
      // identificación completa directo en la factura/nota (ver payload
      // abajo) y el backend la resuelve/crea sola al sincronizar
      // (enriquecerClienteDesdeFactura en routes/facturas.js, o el propio
      // registro de notas_venta que ya guarda los datos del cliente en la
      // fila) — evita depender de un clienteId que todavía no existe en el
      // servidor mientras la venta sigue encolada localmente.
      let idClienteBD = clienteIdBD;

      if (online && tipoId !== '07') {
        if (idClienteBD) {
          // Cliente ya existe en BD: actualizar solo los campos que antes estaban vacíos
          const updates = {};
          if (direccion.trim() && !clienteOriginal.direccion) updates.direccion = direccion.trim();
          if (email.trim() && !clienteOriginal.email) updates.email = email.trim();
          if (telefono.trim() && !clienteOriginal.telefono) updates.telefono = telefono.trim();
          if (Object.keys(updates).length > 0) {
            try { await api.put(`/clientes/${idClienteBD}`, updates); } catch { /* no crítico */ }
          }
        } else if (razonSocial.trim()) {
          // Cliente nuevo: crear en BD
          try {
            const resCliente = await api.post('/clientes', {
              tipoIdentificacion: tipoId,
              identificacion: identificacion.trim(),
              razonSocial: razonSocial.trim(),
              direccion: direccion?.trim() || undefined,
              email: email?.trim() || undefined,
              telefono: telefono?.trim() || undefined,
            });
            idClienteBD = resCliente.data?.data?.id || null;
            setClienteIdBD(idClienteBD);
          } catch (errCliente) {
            if (errCliente.response?.status === 409) {
              try {
                const busq = await api.get('/clientes', { params: { q: identificacion } });
                const enc = busq.data?.data?.find(c => c.identificacion === identificacion.trim());
                idClienteBD = enc?.id || null;
                setClienteIdBD(idClienteBD);
              } catch { /* continuar sin clienteId */ }
            }
          }
        }
      }

      if (tipoDocumento === 'nota_venta') {
        const totalNota = subtotal;
        const resp = await apiOffline('/notas-venta', {
          method: 'POST',
          entidad: 'nota_venta',
          descripcion: `Nota de venta ${razonSocial} $${totalNota.toFixed(2)}`,
          respuestaOptimista: { tipo: 'nota_venta', total: totalNota },
          body: {
            tipoIdentificacion: tipoId,
            identificacion,
            razonSocial,
            direccion: direccion || undefined,
            email: email || undefined,
            telefono: telefono || undefined,
            formaPago: pagos.length === 1 ? pagos[0].formaPago : 'Mixto',
            pagos: pagos.length > 1
              ? pagos.map((p) => ({ formaPago: p.formaPago, total: Number(p.monto) || 0, bancoId: p.bancoId || undefined, referencia: p.referencia || undefined }))
              : undefined,
            bancoId: pagos.length === 1 ? (pagos[0].bancoId || undefined) : undefined,
            referencia: pagos.length === 1 ? (pagos[0].referencia || undefined) : undefined,
            fechaEmision,
            clienteId: idClienteBD || undefined,
            detalles: carritoConDescGeneral.map((item) => ({
              codigoPrincipal: item.codigoPrincipal,
              descripcion: item.descripcion,
              cantidad: Number(item.cantidad || 1),
              precioUnitario: Number(item.precioUnitario || 0),
              descuento: Number(item.descuento || 0),
              ...(item.crearEnCatalogo && { crearEnCatalogo: true }),
              ...(item.esPaquete && { esPaquete: true }),
              ...seriesParaEnviar(item),
            })),
            ...(puntoVenta && { establecimiento: puntoVenta.establecimiento, puntoEmision: puntoVenta.puntoEmision }),
          },
        });
        if (!resp.offline && !resp.ok) {
          // apiOffline nunca lanza excepción por un error HTTP (solo por
          // falla de red) — sin este chequeo, un 400/500 real del backend
          // se mostraba como "Nota de Venta emitida" con N° "—", ocultando
          // el motivo real del rechazo (hallazgo 2026-08-27).
          toast.error(resp.data?.mensaje || 'No se pudo emitir la nota de venta');
          return;
        }
        setCarrito([]); setDescuentoGeneral('');
        if (resp.offline) {
          setDocEmitido({
            offline: true, pendienteId: resp.pendienteId,
            tipo: 'nota_venta', numero: null, total: totalNota,
          });
        } else {
          const creada = resp.data?.data;
          setDocEmitido({
            id: creada?.id, tipo: 'nota_venta',
            numero: creada?.numeroNota || '—', total: creada?.total ?? totalNota,
          });
          if (sistema?.impresionAutoReciboPos && creada?.id) {
            void abrirReciboEmitido(creada.id, 'nota_venta');
          }
          void cerrarComandaSiCorresponde('nota_venta', creada?.id);
          void entregarOrdenSiCorresponde('nota_venta', creada?.id);
        }
      } else {
        const resp = await apiOffline('/facturas', {
          method: 'POST',
          entidad: 'factura',
          descripcion: `Factura ${razonSocial} $${totalConIva.toFixed(2)}`,
          respuestaOptimista: { tipo: 'factura', total: totalConIva },
          body: {
            tipoIdentificacionComprador: tipoId,
            identificacionComprador: identificacion,
            razonSocialComprador: razonSocial,
            direccionComprador: direccion || undefined,
            emailComprador: email || undefined,
            telefonoComprador: telefono || undefined,
            fechaEmision,
            clienteId: idClienteBD || undefined,
            detalles: carritoConDescGeneral.map((item) => ({
              codigoPrincipal: item.codigoPrincipal,
              descripcion: item.descripcion,
              cantidad: Number(item.cantidad || 1),
              precioUnitario: Number(item.precioUnitario || 0),
              descuento: Number(item.descuento || 0),
              ivaPorcentaje: Number(item.ivaPorcentaje || 0),
              fechaServicioTuristico: item.fechaServicioTuristico || undefined,
              ...(item.crearEnCatalogo && { crearEnCatalogo: true }),
              ...(item.esPaquete && { esPaquete: true }),
              ...seriesParaEnviar(item),
            })),
            pagos: pagos.map((p) => ({
              formaPago: p.formaPago === 'TI' ? '15' : (FORMAS_FACTURA.find(f => f.value === p.formaPago)?.sriCodigo || p.formaPago),
              uid: p.formaPago,
              ...(p.tradeInId && { tradeInId: p.tradeInId }),
              ...(p.anticipoId && { anticipoId: p.anticipoId }),
              total: Number(p.monto) || 0,
              plazo: 0,
              unidadTiempo: 'dias',
              ...(p.referencia && { referencia: p.referencia }),
              ...(p.bancoId && { bancoId: p.bancoId }),
            })),
            ...(puntoVenta && { establecimiento: puntoVenta.establecimiento, puntoEmision: puntoVenta.puntoEmision }),
          },
        });
        if (!resp.offline && !resp.ok) {
          toast.error(resp.data?.error || resp.data?.mensaje || 'No se pudo emitir la factura');
          return;
        }
        setCarrito([]); setDescuentoGeneral('');
        if (resp.offline) {
          setDocEmitido({
            offline: true, pendienteId: resp.pendienteId,
            tipo: 'factura', numero: null, total: totalConIva,
          });
        } else {
          const creada = resp.data?.data;
          setDocEmitido({
            id: creada?.id, tipo: 'factura',
            numero: creada?.numeroFactura || '—', total: creada?.importeTotal ?? totalConIva,
          });
          if (sistema?.impresionAutoReciboPos && creada?.id) {
            void abrirReciboEmitido(creada.id, 'factura');
          }
          void cerrarComandaSiCorresponde('factura', creada?.id);
          void entregarOrdenSiCorresponde('factura', creada?.id);
        }
      }
    } catch (error) {
      toast.error(error.response?.data?.mensaje || error.response?.data?.error || 'No se pudo emitir el documento');
    } finally {
      setGuardando(false);
    }
  };

  return (
    <>
    <div className="pos-page">
      <EstadoRuc />
      <AvisoListaPrecios
        identificacion={identificacion}
        lineas={carrito}
        onLista={(l) => { listaPreciosRef.current = l; }}
        onPrecios={(precios) => setCarrito((prev) => aplicarPrecios(prev, precios))}
      />
      {ordenServicioOrigen && (
        <div className="pos-comanda-banner">
          🛠️ Cobrando la orden de servicio N.° {ordenServicioOrigen.numero} — al emitir se registra la entrega del equipo.
        </div>
      )}
      {comandaOrigen && (
        <div className="pos-comanda-banner">
          🍽️ Cobrando {comandaOrigen.mesaNombre || 'mesa'} — al emitir se libera la mesa automáticamente.
        </div>
      )}
      <div className="pos-topbar">
        <div>
          <h1>Punto de Venta</h1>
          <p>Venta rápida con catálogo, caja diaria e inventario integrados.</p>
        </div>
        <div className="pos-topbar-actions">
          <select value={tipoDocumento} onChange={(e) => setTipoDocumento(e.target.value)}>
            {!sistema?.negocioPopular && <option value="factura">Factura</option>}
            <option value="nota_venta">Nota de venta</option>
          </select>
          <input
            type="date"
            value={fechaEmision}
            min={fechaEmisionMin}
            max={fechaEmisionMax}
            title="La fecha de emisión debe ser de hoy o hasta 3 días atrás (Res. SRI NAC-DGERCGC25-00000014)"
            onChange={(e) => setFechaEmision(e.target.value)}
          />
        </div>
      </div>

      <SelectorPuntoVenta onChange={setPuntoVenta} />

      <div className="pos-grid">
        <section className="pos-card">
          <h2>Cliente</h2>
          <div className="pos-form">
            <label>
              <span>Tipo</span>
              <select value={tipoId} onChange={(e) => setTipoId(e.target.value)}>
                {TIPOS_ID.map((tipo) => <option key={tipo.valor} value={tipo.valor}>{tipo.label}</option>)}
              </select>
            </label>
            <label>
              <span>Identificación</span>
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  style={{ flex: 1 }}
                  value={identificacion}
                  onChange={(e) => { setIdentificacion(e.target.value); setMensajeSRI(''); }}
                  onBlur={(e) => { if (!buscandoSRI) consultarSRI(e.target.value); }}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); consultarSRI(identificacion); } }}
                  readOnly={tipoId === '07'}
                  placeholder={tipoId === '04' ? 'RUC — 13 dígitos' : tipoId === '05' ? 'Cédula — 10 dígitos' : ''}
                />
                {tipoId !== '07' && (
                  <button
                    type="button"
                    onClick={() => consultarSRI(identificacion)}
                    disabled={buscandoSRI}
                    style={{
                      padding: '0 12px', borderRadius: 8, border: '1px solid #c8d8ef',
                      background: '#f0f6ff', color: '#2563eb', fontWeight: 600,
                      cursor: buscandoSRI ? 'wait' : 'pointer', whiteSpace: 'nowrap', fontSize: 13,
                    }}
                  >
                    {buscandoSRI ? '…' : '🔍 SRI'}
                  </button>
                )}
              </div>
              {buscandoSRI && <small style={{ color: '#2563eb', marginTop: 2, display: 'block' }}>Consultando SRI...</small>}
              {mensajeSRI && !buscandoSRI && (
                <small style={{ color: mensajeSRI.startsWith('✓') ? '#2a7a2a' : '#b85a00', marginTop: 2, display: 'flex', alignItems: 'center', gap: 6 }}>
                  {mensajeSRI}
                  {mensajeSRI.includes('incompleto') || mensajeSRI.includes('completa') ? (
                    <AccionEscritura type="button" onClick={() => setShowModalCliente(true)} style={{ fontSize: 11, padding: '1px 8px', borderRadius: 5, border: '1px solid #b85a00', background: '#fff7ed', color: '#b85a00', cursor: 'pointer', fontWeight: 600 }}>
                      Editar
                    </AccionEscritura>
                  ) : null}
                </small>
              )}
            </label>
            <label className="full">
              <span>Nombre o razón social</span>
              <input value={razonSocial} onChange={(e) => setRazonSocial(e.target.value)} readOnly={tipoId === '07'} />
            </label>
            <label>
              <span>Dirección</span>
              <input value={direccion} onChange={(e) => setDireccion(e.target.value)} />
            </label>
            <label>
              <span>Teléfono</span>
              <input value={telefono} onChange={(e) => setTelefono(e.target.value)} placeholder="0987654321" readOnly={tipoId === '07'} />
            </label>
            <label>
              <span>Email</span>
              <input value={email} onChange={(e) => setEmail(e.target.value)} />
            </label>
            <label className="full">
              <span>Forma(s) de pago</span>
              <div className="pos-pagos-lista">
                {tipoDocumento === 'factura' && tipoId !== '07' && (
                  <PagoTradeIn
                    identificacion={identificacion}
                    aplicados={pagos.filter((p) => p.saldoClave).map((p) => p.saldoClave)}
                    restante={pagos.length === 1 && pagos[0].formaPago !== 'TI' ? total : restante}
                    onAplicar={aplicarTradeIn}
                  />
                )}
                {pagos.map((pago, index) => (
                  <div className="pos-pago-linea" key={index}>
                    {pago.formaPago === 'TI' ? (
                      <div className="pos-pago-tradein" title="Forma de pago SRI 15 — compensación de deudas">🔁 {pago.etiqueta || etiquetaPagoTradeIn(pago.tradeInNumero)}</div>
                    ) : tipoDocumento === 'factura' ? (
                      <select value={pago.formaPago} onChange={(e) => actualizarLineaPago(index, 'formaPago', e.target.value)}>
                        {(sistema?.planBasico ? FORMAS_FACTURA_BASICO : FORMAS_FACTURA).map((forma) => <option key={forma.value} value={forma.value}>{forma.label}</option>)}
                      </select>
                    ) : (
                      <select value={pago.formaPago} onChange={(e) => actualizarLineaPago(index, 'formaPago', e.target.value)}>
                        {(sistema?.planBasico ? FORMAS_NOTA_BASICO : FORMAS_NOTA).map((forma) => <option key={forma} value={forma}>{forma}</option>)}
                      </select>
                    )}
                    <div className="pos-pago-linea-row">
                      <input
                        type="text" inputMode="decimal"
                        value={pago.monto}
                        onChange={(e) => actualizarLineaPago(index, 'monto', normalizarDecimal(e.target.value))}
                        placeholder="Monto"
                        className="pos-pago-monto"
                      />
                      {(pagos.length > 1 || pago.formaPago === 'TI') && (
                        <button type="button" className="btn-link danger" onClick={() => quitarLineaPago(index)} title="Quitar esta forma de pago">✕</button>
                      )}
                    </div>
                    {tipoDocumento === 'factura' && (pago.formaPago === 'CHQ' || pago.formaPago === 'TRF' || pago.formaPago === 'APP') && (
                      <input
                        style={{ marginTop: 2 }}
                        value={pago.referencia || ''}
                        onChange={(e) => actualizarLineaPago(index, 'referencia', e.target.value)}
                        placeholder={
                          pago.formaPago === 'CHQ' ? 'N° cheque y banco (Ej: #001 Pichincha)' :
                          pago.formaPago === 'APP' ? 'App + código transacción (Ej: Ahorita ABC123)' :
                          'N° referencia / comprobante'
                        }
                      />
                    )}
                    {requiereBanco(tipoDocumento === 'factura' ? { uid: pago.formaPago } : { formaPago: pago.formaPago }) && (
                      <select
                        value={pago.bancoId}
                        onChange={(e) => actualizarLineaPago(index, 'bancoId', e.target.value)}
                        style={{ marginTop: 2 }}
                      >
                        <option value="">— Elegir cuenta bancaria —</option>
                        {bancos.map((b) => <option key={b.id} value={b.id}>{b.nombre}</option>)}
                      </select>
                    )}
                  </div>
                ))}
                <div className="pos-pagos-footer">
                  <button type="button" className="btn-link" onClick={agregarLineaPago}>+ Agregar forma de pago</button>
                  {!pagosCuadran && (
                    <span className="pos-pago-restante">
                      {restante > 0 ? `Falta $${restante.toFixed(2)}` : `Sobran $${Math.abs(restante).toFixed(2)}`}
                    </span>
                  )}
                </div>
              </div>
            </label>
          </div>
        </section>

        <section className="pos-card pos-card-wide">
          <h2>Carrito</h2>
          <div className="pos-scan-row">
            <input
              value={codigoBarras}
              onChange={(e) => setCodigoBarras(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  agregarProductoPorCodigo();
                }
              }}
              placeholder="Escanee o escriba el código de barras / código del producto"
            />
            <button type="button" className="btn-secondary" onClick={() => agregarProductoPorCodigo()}>
              Agregar por código
            </button>
            <BotonEscaner onCodigo={(codigo) => agregarProductoPorCodigo(codigo)} titulo="Agregar productos con la cámara" />
            {codigoNuevo && (
              <CrearProductoRapido codigo={codigoNuevo} onCerrar={() => setCodigoNuevo(null)}
                onCreado={(p) => { setCodigoNuevo(null); if (p) agregarProducto(p); }} />
            )}
            {lineaSeries && carrito.some((item) => item.uid === lineaSeries) && (
              <SelectorSeries
                linea={carrito.find((item) => item.uid === lineaSeries)}
                onCerrar={() => setLineaSeries(null)}
                onAceptar={(series) => {
                  setCarrito((prev) => prev.map((item) => (
                    item.uid === lineaSeries ? { ...item, controlSerie: true, series, cantidad: series.length } : item
                  )));
                  setLineaSeries(null);
                }}
              />
            )}
          </div>
          <div className="pos-search-wrap" ref={dropRef}>
            <input
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              placeholder="Busque manualmente por código, auxiliar o nombre"
            />
            {resultados.length > 0 && (
              <div className="pos-search-drop">
                {resultados.map((producto) => (
                  <div key={producto.id} className="pos-search-item-wrap">
                    <button type="button" className="pos-search-item" onClick={() => agregarProducto(producto)}>
                      <strong>{producto.codigoPrincipal}</strong>
                      <span>{producto.nombre}</span>
                      <small>${Number(producto.precioUnitario || 0).toFixed(2)}</small>
                    </button>
                    {Number(producto.unidadesPorPaquete) > 1 && producto.precioPaquete != null && (
                      <button type="button" className="pos-search-item pos-search-item-paquete" onClick={() => agregarProducto(producto, true)}>
                        <strong>📦</strong>
                        <span>{producto.nombrePaquete || `Paquete x${producto.unidadesPorPaquete}`}</span>
                        <small>${Number(producto.precioPaquete || 0).toFixed(2)}</small>
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="pos-table-wrap">
            {errorIva && <p role="alert" className="iva-factura-aviso">{errorIva}</p>}
            <table className="pos-table">
              <thead>
                <tr>
                  <th>Código</th>
                  <th>Descripción</th>
                  <th>Cantidad</th>
                  <th>Precio</th>
                  {tipoDocumento === 'factura' && <th>IVA</th>}
                  <th>Dcto.</th>
                  <th>Total</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {carrito.map((item) => (
                  <tr key={item.uid}>
                    <td>
                      <input value={item.codigoPrincipal}
                        onChange={(e) => actualizarLinea(item.uid, 'codigoPrincipal', e.target.value)}
                        placeholder="SRV001" style={{ width: 80 }} />
                      {item.manual && (
                        <label className="pos-check-catalogo" title="Crear este código como producto nuevo en Gestión de Productos, con seguimiento de inventario">
                          <input type="checkbox" checked={!!item.crearEnCatalogo}
                            onChange={(e) => actualizarLinea(item.uid, 'crearEnCatalogo', e.target.checked)} />
                          Añadir al catálogo
                        </label>
                      )}
                    </td>
                    <td>
                      <input value={item.descripcion}
                        onChange={(e) => actualizarLinea(item.uid, 'descripcion', e.target.value)}
                        title={item.descripcion || undefined}
                        aria-label={`Descripción: ${item.descripcion || 'sin descripción'}`}
                        placeholder="Descripción" style={{ width: '100%', minWidth: 140 }} />
                    </td>
                    <td>
                      {moduloEquipos && !item.esPaquete && lineaConSerie(item, codigosSerie) ? (
                        // La cantidad la dan los IMEI elegidos (uno por unidad).
                        <button type="button"
                          className={(item.series || []).length && (item.series || []).length === Number(item.cantidad) ? 'btn-secondary' : 'btn-primary'}
                          title={(item.series || []).join(', ') || 'Elegir IMEI/serie'}
                          onClick={() => setLineaSeries(item.uid)}>
                          {Number(item.cantidad) || 0} · IMEI
                        </button>
                      ) : (
                        <input className="pos-num" type="text" inputMode="decimal" aria-label="Cantidad" value={item.cantidad} onChange={(e) => actualizarLinea(item.uid, 'cantidad', normalizarDecimal(e.target.value))} />
                      )}
                    </td>
                    <td>
                      <input className="pos-num" type="text" inputMode="decimal" aria-label="Precio unitario" value={item.precioUnitario} onChange={(e) => actualizarLinea(item.uid, 'precioUnitario', normalizarDecimal(e.target.value))} />
                    </td>
                    {tipoDocumento === 'factura' && (
                      <td>
                        <SelectorIvaFactura value={item.ivaPorcentaje} fechaEmision={fechaEmision} sistema={sistema} establecimiento={puntoVenta?.establecimiento} detalle={item} onFechaServicio={(valor) => actualizarLinea(item.uid, 'fechaServicioTuristico', valor)}
                          onChange={(e) => actualizarLinea(item.uid, 'ivaPorcentaje', Number(e.target.value))} />
                      </td>
                    )}
                    <td>
                      <input className="pos-num" type="text" inputMode="decimal" aria-label="Descuento de la línea" value={item.descuento || 0} onChange={(e) => actualizarLinea(item.uid, 'descuento', normalizarDecimal(e.target.value))} />
                    </td>
                    <td className="pos-linea-total">{fmtMoneda(Number(item.cantidad || 0) * Number(item.precioUnitario || 0) - Number(item.descuento || 0))}</td>
                    <td><button type="button" className="btn-link danger" onClick={() => quitarLinea(item.uid)}>Quitar</button></td>
                  </tr>
                ))}
                {carrito.length === 0 && (
                  <tr><td colSpan={tipoDocumento === 'factura' ? 8 : 7} className="pos-empty">Agregue productos para comenzar una venta.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          <button type="button" className="btn-secondary" style={{ marginTop: 8 }} onClick={agregarLineaManual}>
            + Agregar línea manualmente
          </button>

          <div className="pos-footer">
            <div className="pos-resumen">
              <div className="pos-resumen-fila">
                <span>Subtotal</span>
                <span>{fmtMoneda(subtotalAntesDescGeneral)}</span>
              </div>
              <div className="pos-resumen-fila pos-resumen-dcto">
                <label htmlFor="pos-dcto-general">Dcto. general</label>
                <input id="pos-dcto-general" type="text" inputMode="decimal"
                  value={descuentoGeneral}
                  onChange={(e) => setDescuentoGeneral(normalizarDecimal(e.target.value))}
                  placeholder="0.00" title="Descuento sobre el total de la venta — se reparte entre los productos al emitir" />
              </div>
              {tipoDocumento === 'factura' && carrito.length > 0 && (
                <>
                  {descuentoGeneralNum > 0 && (
                    <div className="pos-resumen-fila">
                      <span>Subtotal con descuento</span>
                      <span>{fmtMoneda(subtotal)}</span>
                    </div>
                  )}
                  {desgloseIva.map(({ pct, base }) => (
                    <div className="pos-resumen-fila" key={`base-${pct}`}>
                      <span>Base IVA {pct}%</span>
                      <span>{fmtMoneda(base)}</span>
                    </div>
                  ))}
                  {desgloseIva.filter(({ pct }) => pct > 0).map(({ pct, iva }) => (
                    <div className="pos-resumen-fila pos-resumen-iva" key={`iva-${pct}`}>
                      <span>IVA {pct}%</span>
                      <span>{fmtMoneda(iva)}</span>
                    </div>
                  ))}
                </>
              )}
              <div className="pos-total">
                <span>Total</span>
                <strong>{fmtMoneda(total)}</strong>
              </div>
            </div>
            <div className="pos-actions">
              <button type="button" className="btn-secondary" onClick={() => { setCarrito([]); setDescuentoGeneral(''); }}>Vaciar carrito</button>
              <AccionEscritura type="button" className="btn-primary" onClick={emitirDocumento} disabled={guardando || !pagosCuadran}>
                {guardando ? 'Emitiendo...' : !pagosCuadran ? 'Formas de pago no cuadran' : 'Cobrar y emitir'}
              </AccionEscritura>
            </div>
          </div>
        </section>
      </div>
    </div>

    {avisoTope && (
      <ModalIdentificarCliente
        mensaje={avisoTope}
        onCerrar={() => setAvisoTope('')}
        onListo={(c) => {
          if (c.tipoId === tipoId) aplicarCliente(c);
          else { clientePendiente.current = c; setTipoId(c.tipoId); }
          setAvisoTope('');
          toast.success('Cliente cargado. Revise y cobre.');
        }}
      />
    )}

    {/* Modal de completar datos del cliente */}
    {showModalCliente && (
      <div className="pos-recibo-overlay">
        <div className="pos-recibo-modal" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
          <div className="recibo-icono">👤</div>
          <h2 style={{ marginBottom: 4 }}>Datos del cliente</h2>
          <p style={{ fontSize: 13, color: '#64748b', marginBottom: 16 }}>
            Complete los campos faltantes. Se guardarán al emitir el documento.
          </p>
          <div className="pos-form" style={{ textAlign: 'left', gridTemplateColumns: '1fr 1fr' }}>
            <label className="full">
              <span>Nombre / Razón social</span>
              <input value={razonSocial} readOnly style={{ background: '#f1f5f9' }} />
            </label>
            <label>
              <span>Dirección</span>
              <input
                value={direccion}
                onChange={(e) => setDireccion(e.target.value)}
                placeholder="Calle, sector, ciudad"
                autoFocus
              />
            </label>
            <label>
              <span>Teléfono</span>
              <input
                value={telefono}
                onChange={(e) => setTelefono(e.target.value)}
                placeholder="0987654321"
              />
            </label>
            <label className="full">
              <span>Email</span>
              <input
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="cliente@empresa.com"
                type="email"
              />
            </label>
          </div>
          <div className="pos-recibo-acciones" style={{ marginTop: 16 }}>
            <AccionEscritura className="btn-recibo-new" onClick={() => setShowModalCliente(false)}>
              ✓ Guardar y continuar
            </AccionEscritura>
            <button className="btn-recibo-detail" onClick={() => setShowModalCliente(false)} style={{ background: '#f1f5f9', color: '#64748b' }}>
              Cerrar
            </button>
          </div>
        </div>
      </div>
    )}

    {/* Modal de recibo tras emisión */}
    {docEmitido && docEmitido.offline && (
      <div className="pos-recibo-overlay">
        <div className="pos-recibo-modal">
          <div className="recibo-icono">💾</div>
          <h2>Venta guardada en este dispositivo</h2>
          <p className="recibo-total">${Number(docEmitido.total || 0).toFixed(2)}</p>
          <p className="recibo-nota">
            No hay conexión — todavía no tiene número de {docEmitido.tipo === 'nota_venta' ? 'nota de venta' : 'factura'}.
            Se enviará al SRI automáticamente en cuanto vuelva la señal (no cierres esta pestaña/navegador antes de que sincronice).
          </p>
          <div className="pos-recibo-acciones">
            <button
              className="btn-recibo-new"
              onClick={() => {
                setDocEmitido(null);
                setTipoId('07');
                setIdentificacion('9999999999999');
                setRazonSocial('CONSUMIDOR FINAL');
                setDireccion('');
                setEmail('');
                setTelefono('');
                setClienteIdBD(null);
                setClienteOriginal({ direccion: '', email: '', telefono: '' });
                setPagos([{ formaPago: tipoDocumento === 'factura' ? '01' : 'Efectivo', monto: '', referencia: '' }]);
              }}
            >
              ✓ Continuar vendiendo
            </button>
          </div>
        </div>
      </div>
    )}
    {docEmitido && !docEmitido.offline && (
      <div className="pos-recibo-overlay">
        <div className="pos-recibo-modal">
          <div className="recibo-icono">✅</div>
          <h2>{docEmitido.tipo === 'nota_venta' ? 'Nota de Venta emitida' : 'Factura emitida'}</h2>
          <p className="recibo-numero">N° {docEmitido.numero}</p>
          <p className="recibo-total">${Number(docEmitido.total || 0).toFixed(2)}</p>
          <p className="recibo-nota">
            {docEmitido.tipo === 'nota_venta'
              ? 'Comprobante RIMPE. El cliente puede solicitar copia.'
              : 'El RIDE electrónico se enviará al correo del cliente.'}
          </p>
          <p style={{ color: '#64748b', marginTop: 0 }}>
            {hayTermica
              ? (sistema?.impresionAutoReciboPos ? 'El recibo se envió a la impresora térmica.' : 'Imprima el recibo en la impresora térmica.')
              : sistema?.impresoraKiosko
              ? `Impresora sugerida: ${sistema.impresoraKiosko}`
              : 'La impresión se controla desde el navegador; el sistema no detecta impresoras automáticamente.'}
          </p>
          <div className="pos-recibo-acciones">
            {hayTermica ? (
              <>
                <button
                  className="btn-recibo-print"
                  onClick={() => imprimirTicketTermico(docEmitido.id, docEmitido.tipo)}
                >
                  🧾 {sistema?.impresionAutoReciboPos ? 'Reimprimir recibo' : 'Imprimir recibo'}
                </button>
                <button
                  className="btn-recibo-detail"
                  onClick={() => imprimirReciboDoc(docEmitido.id, docEmitido.tipo)}
                >
                  📄 Recibo en PDF
                </button>
              </>
            ) : (
              <button
                className="btn-recibo-print"
                onClick={async () => {
                  await imprimirReciboDoc(docEmitido.id, docEmitido.tipo);
                  setDocEmitido(null);
                }}
              >
                🖨️ Imprimir recibo POS
              </button>
            )}
            {sistema?.cajaDineroHabilitada && (
              <button className="btn-recibo-detail" onClick={abrirCajonDinero}>
                💵 Abrir cajón
              </button>
            )}
            <button
              className="btn-recibo-detail"
              onClick={() => navigate(docEmitido.tipo === 'nota_venta' ? `/notas-venta/${docEmitido.id}` : `/facturas/${docEmitido.id}`)}
            >
              📄 Ver {docEmitido.tipo === 'nota_venta' ? 'nota de venta' : 'factura'}
            </button>
            <AccionEscritura
              className="btn-recibo-new"
              onClick={() => {
                setDocEmitido(null);
                setTipoId('07');
                setIdentificacion('9999999999999');
                setRazonSocial('CONSUMIDOR FINAL');
                setDireccion('');
                setEmail('');
                setTelefono('');
                setClienteIdBD(null);
                setClienteOriginal({ direccion: '', email: '', telefono: '' });
                setMensajeSRI('');
                setPagos([{ formaPago: tipoDocumento === 'factura' ? '01' : 'Efectivo', monto: '', referencia: '' }]);
              }}
            >
              ➕ Nueva venta
            </AccionEscritura>
          </div>
        </div>
      </div>
    )}
    </>
  );
}
