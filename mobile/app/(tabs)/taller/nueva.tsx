import AccionEscritura from '../../../components/AccionEscritura';
/**
 * Recibir equipo (nueva orden de servicio) desde el celular.
 *
 * 1. Cliente: se busca por nombre o cédula/RUC; si no existe, con la cédula
 *    se consulta el SRI (y queda guardado) o se ingresa a mano.
 * 2. Equipo: se lee o escribe el IMEI/serie; si ya está registrado se usa,
 *    si no se registra en el momento (tipo, marca, modelo, identificadores
 *    o «sin número de serie»).
 * 3. Trabajo: tipo, falla, accesorios, estado físico, clave, entrega,
 *    técnico y prioridad. Mismo POST que la web.
 * El anticipo y los ítems con precio se registran en la web.
 */
import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator, Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Switch, Text, TextInput,
  TouchableOpacity, View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import api from '../../../services/api';
import EscanerCamara from '../../../components/EscanerCamara';
import {
  ACCESORIOS_COMUNES, PLAZOS_ENTREGA, PRIORIDADES, TIPOS_ORDEN, componerTexto, descripcionEquipo, fallasComunes,
  fechaEnDias, identificadoresTexto, mensajeError,
} from '../../../utils/taller';

type Ident = { clave: string; etiqueta: string; obligatorio?: boolean };
const IDENT_DEFECTO: Ident[] = [{ clave: 'serie', etiqueta: 'Serie', obligatorio: true }];

function tipoPorIdentificacion(id: string) {
  const s = id.trim();
  if (/^\d{13}$/.test(s)) return '04';
  if (/^\d{10}$/.test(s)) return '05';
  return '06';
}

export default function NuevaOrden() {
  const router = useRouter();

  // ─── Cliente ─────────────────────────────────────────────────────────────
  const [cliente, setCliente] = useState<any>(null);
  const [qCliente, setQCliente] = useState('');
  const [resultados, setResultados] = useState<any[]>([]);
  const [buscandoCli, setBuscandoCli] = useState(false);
  const [nuevoCli, setNuevoCli] = useState<null | { identificacion: string; razonSocial: string; telefono: string; email: string; direccion: string }>(null);
  const [telefonoCli, setTelefonoCli] = useState('');

  // ─── Equipo ──────────────────────────────────────────────────────────────
  const [valorEq, setValorEq] = useState('');
  const [equipo, setEquipo] = useState<any>(null);
  const [nuevoEq, setNuevoEq] = useState<null | { equipoTipoId: number | null; marca: string; modelo: string; identificadores: Record<string, string>; sinSerie: boolean }>(null);
  const [buscandoEq, setBuscandoEq] = useState(false);
  const [tipos, setTipos] = useState<any[]>([]);
  const [marcas, setMarcas] = useState<string[]>([]);
  const [equiposCliente, setEquiposCliente] = useState<any[]>([]);
  const [escaner, setEscaner] = useState(false);

  // ─── Trabajo ─────────────────────────────────────────────────────────────
  const [tipo, setTipo] = useState('REPARACION');
  const [fallas, setFallas] = useState<string[]>([]);
  const [fallaDetalle, setFallaDetalle] = useState('');
  const [accesorios, setAccesorios] = useState<string[]>([]);
  const [accesoriosOtros, setAccesoriosOtros] = useState('');
  const [estadoFisico, setEstadoFisico] = useState('');
  const [clave, setClave] = useState('');
  const [plazo, setPlazo] = useState<number | null>(null);
  const [tecnicos, setTecnicos] = useState<any[]>([]);
  const [tecnicoId, setTecnicoId] = useState<number | null>(null);
  const [prioridad, setPrioridad] = useState('NORMAL');
  const [presupuesto, setPresupuesto] = useState('');
  const [observaciones, setObservaciones] = useState('');
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    api.get('/equipos/tipos').then((r) => setTipos(r.data?.data || [])).catch(() => {});
    api.get('/equipos/marcas').then((r) => {
      const d = r.data?.data;
      setMarcas(Array.isArray(d) ? d.map((m: any) => (typeof m === 'string' ? m : m?.marca || m?.nombre)).filter(Boolean) : []);
    }).catch(() => {});
    api.get('/servicio-tecnico/tecnicos').then((r) => setTecnicos(r.data?.data || [])).catch(() => {});
  }, []);

  // Búsqueda de clientes con pausa.
  useEffect(() => {
    const v = qCliente.trim();
    if (cliente || v.length < 2) { setResultados([]); return undefined; }
    const t = setTimeout(async () => {
      setBuscandoCli(true);
      try {
        const r = await api.get('/clientes/buscar', { params: { q: v } });
        setResultados(Array.isArray(r.data?.data) ? r.data.data : []);
      } catch { setResultados([]); } finally { setBuscandoCli(false); }
    }, 350);
    return () => clearTimeout(t);
  }, [qCliente, cliente]);

  // Equipos que el cliente ya dejó antes (para elegir sin escanear).
  useEffect(() => {
    if (!cliente?.id) { setEquiposCliente([]); return; }
    setTelefonoCli(cliente.telefono || '');
    api.get('/equipos', { params: { clienteId: cliente.id, porPagina: 20 } })
      .then((r) => {
        const d = r.data?.data;
        setEquiposCliente(Array.isArray(d) ? d : Array.isArray(d?.equipos) ? d.equipos : []);
      })
      .catch(() => setEquiposCliente([]));
  }, [cliente]);

  const tipoSel = useMemo(() => tipos.find((t) => t.id === nuevoEq?.equipoTipoId) || null, [tipos, nuevoEq?.equipoTipoId]);
  const identsNuevo: Ident[] = Array.isArray(tipoSel?.identificadores) && tipoSel.identificadores.length ? tipoSel.identificadores : IDENT_DEFECTO;
  const plantilla = equipo?.tipo?.plantilla || tipoSel?.plantilla || null;
  const fallasSugeridas = fallasComunes(tipo, plantilla);

  // ─── Acciones del cliente ────────────────────────────────────────────────
  const elegirCliente = (c: any) => {
    setCliente(c);
    setResultados([]);
    setNuevoCli(null);
  };

  const consultarCedula = async () => {
    const id = (nuevoCli?.identificacion || qCliente).trim();
    if (!/^\d{10}$|^\d{13}$/.test(id)) {
      setNuevoCli({ identificacion: id, razonSocial: '', telefono: '', email: '', direccion: '' });
      return;
    }
    setBuscandoCli(true);
    try {
      const r = await api.get(`/clientes/sri/${id}`);
      const c = r.data?.data;
      if (c?.id) { elegirCliente(c); return; }
      setNuevoCli({
        identificacion: id, razonSocial: c?.razonSocial || '', telefono: c?.telefono || '', email: c?.email || '', direccion: c?.direccion || '',
      });
    } catch {
      setNuevoCli({ identificacion: id, razonSocial: '', telefono: '', email: '', direccion: '' });
    } finally {
      setBuscandoCli(false);
    }
  };

  const crearCliente = async () => {
    if (!nuevoCli) return;
    if (!nuevoCli.identificacion.trim() || !nuevoCli.razonSocial.trim()) {
      return Alert.alert('Cliente', 'Ingrese la identificación y el nombre.');
    }
    setBuscandoCli(true);
    try {
      const r = await api.post('/clientes', { ...nuevoCli, tipoIdentificacion: tipoPorIdentificacion(nuevoCli.identificacion) });
      elegirCliente(r.data.data);
    } catch (e) {
      Alert.alert('Cliente', mensajeError(e, 'No se pudo crear el cliente'));
    } finally {
      setBuscandoCli(false);
    }
  };

  // ─── Acciones del equipo ─────────────────────────────────────────────────
  const empezarRegistro = (valor: string, sinSerie = false) => {
    const v = valor.trim().toUpperCase();
    setEquipo(null);
    setNuevoEq({ equipoTipoId: null, marca: '', modelo: '', identificadores: v ? { serie: v } : {}, sinSerie });
  };

  const buscarEquipo = async (valor?: string) => {
    const v = String(valor ?? valorEq).trim();
    if (!v) return;
    setValorEq(v);
    setBuscandoEq(true);
    try {
      const r = await api.get('/equipos/buscar', { params: { valor: v } });
      const e = r.data.data;
      setEquipo(e);
      setNuevoEq(null);
      // Si aún no hay cliente, se toma el dueño registrado del equipo.
      if (!cliente && e?.cliente?.id) elegirCliente(e.cliente);
    } catch (e: any) {
      if (e?.response?.status === 404) {
        empezarRegistro(v);
      } else {
        Alert.alert('Equipo', mensajeError(e, 'No se pudo buscar el equipo'));
      }
    } finally {
      setBuscandoEq(false);
    }
  };

  const elegirTipoEquipo = (t: any) => {
    if (!nuevoEq) return;
    const defs: Ident[] = Array.isArray(t.identificadores) && t.identificadores.length ? t.identificadores : IDENT_DEFECTO;
    // El valor leído pasa al primer identificador del tipo (IMEI, serie…).
    const leido = Object.values(nuevoEq.identificadores).find(Boolean) || '';
    const ids: Record<string, string> = {};
    defs.forEach((d, i) => { ids[d.clave] = nuevoEq.identificadores[d.clave] || (i === 0 ? leido : ''); });
    setNuevoEq({ ...nuevoEq, equipoTipoId: t.id, identificadores: ids });
  };

  const alternar = (lista: string[], valor: string, set: (v: string[]) => void) => {
    set(lista.includes(valor) ? lista.filter((x) => x !== valor) : [...lista, valor]);
  };

  // ─── Guardar ─────────────────────────────────────────────────────────────
  const guardar = async () => {
    if (!cliente) return Alert.alert('Falta el cliente', 'Busque o registre el cliente.');
    if (!equipo && !nuevoEq) return Alert.alert('Falta el equipo', 'Lea o escriba el IMEI/serie, o marque que no tiene serie.');
    if (nuevoEq) {
      if (!nuevoEq.marca.trim()) return Alert.alert('Equipo', 'Indique la marca del equipo.');
      const faltante = !nuevoEq.sinSerie && identsNuevo.find((d) => d.obligatorio && !String(nuevoEq.identificadores[d.clave] || '').trim());
      if (faltante) return Alert.alert('Equipo', `Ingrese ${faltante.etiqueta}, o marque «No tiene número de serie».`);
    }
    const fallaTexto = componerTexto(fallas, fallaDetalle);
    if (!fallaTexto.trim()) return Alert.alert('Falla', 'Indique la falla o el trabajo solicitado.');
    const p = presupuesto.trim().replace(',', '.');
    if (p && (Number.isNaN(Number(p)) || Number(p) < 0)) return Alert.alert('Presupuesto', 'Escriba un valor válido.');

    setGuardando(true);
    try {
      // Teléfono del cliente para los avisos por WhatsApp.
      const tel = telefonoCli.trim();
      if (tel && tel !== (cliente.telefono || '')) {
        await api.put(`/clientes/${cliente.id}`, { telefono: tel }).catch((e) => {
          throw new Error(mensajeError(e, 'Teléfono del cliente no válido'));
        });
      }
      const ids: Record<string, string> = {};
      if (nuevoEq && !nuevoEq.sinSerie) {
        identsNuevo.forEach((d) => {
          const v = String(nuevoEq.identificadores[d.clave] || '').trim();
          if (v) ids[d.clave] = v;
        });
      }
      const body: Record<string, any> = {
        clienteId: cliente.id,
        tipo,
        prioridad,
        tecnicoId,
        recibidoEn: new Date().toISOString(),
        fechaPromesa: plazo === null ? null : new Date(`${fechaEnDias(plazo)}T17:00`).toISOString(),
        fallaReportada: fallaTexto,
        accesoriosRecibidos: componerTexto(accesorios, accesoriosOtros),
        estadoFisico,
        claveDesbloqueo: clave,
        presupuesto: p ? Number(p) : null,
        observaciones,
        ...(equipo ? { equipoId: equipo.id } : {
          equipo: {
            equipoTipoId: nuevoEq!.equipoTipoId,
            marca: nuevoEq!.marca.trim(),
            modelo: nuevoEq!.modelo.trim(),
            identificadores: ids,
            sinSerie: nuevoEq!.sinSerie,
            atributos: {},
          },
        }),
      };
      const r = await api.post('/servicio-tecnico/ordenes', body);
      const orden = r.data.data;
      router.replace(`/(tabs)/taller/${orden.id}`);
      Alert.alert('Equipo recibido', `${r.data.mensaje || `Orden N.° ${orden.numero} registrada`}.\n\nTome las fotos del equipo y envíe la orden al cliente por WhatsApp desde la orden.`);
    } catch (e: any) {
      Alert.alert('No se pudo registrar', e?.response ? mensajeError(e) : (e?.message || 'Error'));
    } finally {
      setGuardando(false);
    }
  };

  // ─── Render ──────────────────────────────────────────────────────────────
  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView style={s.container} contentContainerStyle={{ padding: 12, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
        {/* 1. Cliente */}
        <View style={s.card}>
          <Text style={s.seccion}>1. Cliente</Text>
          {cliente ? (
            <>
              <View style={s.elegido}>
                <View style={{ flex: 1 }}>
                  <Text style={s.valor}>{cliente.razonSocial}</Text>
                  <Text style={s.sub}>{cliente.identificacion}</Text>
                </View>
                <TouchableOpacity onPress={() => { setCliente(null); setQCliente(''); }} hitSlop={8}>
                  <Text style={s.link}>Cambiar</Text>
                </TouchableOpacity>
              </View>
              <Text style={s.etq}>Teléfono (para avisos por WhatsApp)</Text>
              <TextInput style={s.input} value={telefonoCli} onChangeText={setTelefonoCli} placeholder="0991234567" placeholderTextColor="#94a3b8" keyboardType="phone-pad" />
            </>
          ) : nuevoCli ? (
            <>
              <Text style={s.sub}>Cliente nuevo (queda guardado en Clientes y sirve para facturarle)</Text>
              <TextInput style={s.input} value={nuevoCli.identificacion} onChangeText={(v) => setNuevoCli({ ...nuevoCli, identificacion: v })} placeholder="Cédula, RUC o pasaporte" placeholderTextColor="#94a3b8" />
              <TextInput style={s.input} value={nuevoCli.razonSocial} onChangeText={(v) => setNuevoCli({ ...nuevoCli, razonSocial: v })} placeholder="Nombre completo" placeholderTextColor="#94a3b8" autoCapitalize="characters" />
              <TextInput style={s.input} value={nuevoCli.telefono} onChangeText={(v) => setNuevoCli({ ...nuevoCli, telefono: v })} placeholder="Teléfono" placeholderTextColor="#94a3b8" keyboardType="phone-pad" />
              <TextInput style={s.input} value={nuevoCli.email} onChangeText={(v) => setNuevoCli({ ...nuevoCli, email: v })} placeholder="Correo (opcional)" placeholderTextColor="#94a3b8" keyboardType="email-address" autoCapitalize="none" />
              <View style={s.botones}>
                <TouchableOpacity style={s.btnSec} onPress={() => setNuevoCli(null)}><Text style={s.btnSecTxt}>Cancelar</Text></TouchableOpacity>
                <AccionEscritura as={TouchableOpacity} style={[s.btn, { flex: 1, marginTop: 0 }]} onPress={crearCliente} disabled={buscandoCli}>
                  <Text style={s.btnTxt}>Guardar cliente</Text>
                </AccionEscritura>
              </View>
            </>
          ) : (
            <>
              <TextInput
                style={s.input}
                value={qCliente}
                onChangeText={setQCliente}
                placeholder="Nombre o cédula/RUC"
                placeholderTextColor="#94a3b8"
                onSubmitEditing={() => { if (/^\d{10}$|^\d{13}$/.test(qCliente.trim()) && resultados.length === 0) consultarCedula(); }}
              />
              {buscandoCli && <ActivityIndicator style={{ marginTop: 8 }} color="#1e40af" />}
              {resultados.map((c) => (
                <TouchableOpacity key={c.id} style={s.resultado} onPress={() => elegirCliente(c)}>
                  <Text style={s.valor}>{c.razonSocial}</Text>
                  <Text style={s.sub}>{c.identificacion}{c.telefono ? ` · ${c.telefono}` : ''}</Text>
                </TouchableOpacity>
              ))}
              {qCliente.trim().length >= 2 && !buscandoCli && (
                <TouchableOpacity style={[s.btnSec, { marginTop: 8, alignSelf: 'flex-start' }]} onPress={consultarCedula}>
                  <Ionicons name="person-add-outline" size={16} color="#1e40af" />
                  <Text style={s.btnSecTxt}>{/^\d{10}$|^\d{13}$/.test(qCliente.trim()) ? 'Consultar en el SRI / nuevo' : 'Nuevo cliente'}</Text>
                </TouchableOpacity>
              )}
            </>
          )}
        </View>

        {/* 2. Equipo */}
        <View style={s.card}>
          <Text style={s.seccion}>2. Equipo</Text>
          {equipo ? (
            <View style={s.elegido}>
              <View style={{ flex: 1 }}>
                <Text style={s.valor}>{descripcionEquipo(equipo)}</Text>
                <Text style={s.sub}>{identificadoresTexto(equipo)}</Text>
                {!!equipo.garantia?.vigente && <Text style={s.ok}>✓ Garantía {equipo.garantia?.texto || 'vigente'}</Text>}
              </View>
              <TouchableOpacity onPress={() => { setEquipo(null); setValorEq(''); }} hitSlop={8}>
                <Text style={s.link}>Cambiar</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <>
              <View style={s.filaInput}>
                <TextInput
                  style={[s.input, { flex: 1 }]}
                  value={valorEq}
                  onChangeText={setValorEq}
                  placeholder="IMEI o número de serie"
                  placeholderTextColor="#94a3b8"
                  autoCapitalize="characters"
                  onSubmitEditing={() => buscarEquipo()}
                />
                <TouchableOpacity style={s.btnIcono} onPress={() => setEscaner(true)}>
                  <Ionicons name="barcode-outline" size={22} color="#fff" />
                </TouchableOpacity>
                <TouchableOpacity style={s.btnIcono} onPress={() => buscarEquipo()}>
                  {buscandoEq ? <ActivityIndicator color="#fff" /> : <Ionicons name="search" size={20} color="#fff" />}
                </TouchableOpacity>
              </View>
              {!nuevoEq && (
                <TouchableOpacity style={{ marginTop: 8 }} onPress={() => empezarRegistro('', true)}>
                  <Text style={s.link}>El equipo no tiene número de serie</Text>
                </TouchableOpacity>
              )}
              {!nuevoEq && equiposCliente.length > 0 && (
                <>
                  <Text style={[s.etq, { marginTop: 10 }]}>Equipos de este cliente</Text>
                  {equiposCliente.map((e) => (
                    <TouchableOpacity key={e.id} style={s.resultado} onPress={() => { setEquipo(e); setNuevoEq(null); }}>
                      <Text style={s.valor}>{descripcionEquipo(e)}</Text>
                      <Text style={s.sub}>{identificadoresTexto(e)}</Text>
                    </TouchableOpacity>
                  ))}
                </>
              )}
            </>
          )}

          {nuevoEq && !equipo && (
            <View style={{ marginTop: 10 }}>
              <Text style={s.aviso}>{nuevoEq.sinSerie ? 'Equipo sin serie: AELA le asigna un código interno.' : 'No está registrado: complete los datos para registrarlo.'}</Text>
              <Text style={s.etq}>Tipo de equipo</Text>
              <View style={s.chips}>
                {tipos.map((t) => (
                  <TouchableOpacity key={t.id} style={[s.chip, nuevoEq.equipoTipoId === t.id && s.chipOn]} onPress={() => elegirTipoEquipo(t)}>
                    <Text style={[s.chipTxt, nuevoEq.equipoTipoId === t.id && s.chipTxtOn]}>{t.nombre}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <Text style={s.etq}>Marca</Text>
              <TextInput style={s.input} value={nuevoEq.marca} onChangeText={(v) => setNuevoEq({ ...nuevoEq, marca: v })} placeholder="Samsung, HP, Epson…" placeholderTextColor="#94a3b8" />
              {nuevoEq.marca.trim().length >= 1 && (
                <View style={s.chips}>
                  {marcas.filter((m) => m.toLowerCase().startsWith(nuevoEq.marca.trim().toLowerCase()) && m.toLowerCase() !== nuevoEq.marca.trim().toLowerCase()).slice(0, 6).map((m) => (
                    <TouchableOpacity key={m} style={s.chip} onPress={() => setNuevoEq({ ...nuevoEq, marca: m })}>
                      <Text style={s.chipTxt}>{m}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              )}
              <Text style={s.etq}>Modelo (opcional)</Text>
              <TextInput style={s.input} value={nuevoEq.modelo} onChangeText={(v) => setNuevoEq({ ...nuevoEq, modelo: v })} placeholder="Galaxy A15, Pavilion 15…" placeholderTextColor="#94a3b8" />
              <View style={s.switchFila}>
                <Text style={s.valor}>No tiene número de serie</Text>
                <Switch value={nuevoEq.sinSerie} onValueChange={(v) => setNuevoEq({ ...nuevoEq, sinSerie: v })} />
              </View>
              {!nuevoEq.sinSerie && identsNuevo.map((d) => (
                <View key={d.clave}>
                  <Text style={s.etq}>{d.etiqueta}{d.obligatorio ? ' *' : ''}</Text>
                  <TextInput
                    style={s.input}
                    value={nuevoEq.identificadores[d.clave] || ''}
                    onChangeText={(v) => setNuevoEq({ ...nuevoEq, identificadores: { ...nuevoEq.identificadores, [d.clave]: v } })}
                    autoCapitalize="characters"
                    placeholderTextColor="#94a3b8"
                  />
                </View>
              ))}
              <TouchableOpacity style={{ marginTop: 8 }} onPress={() => setNuevoEq(null)}>
                <Text style={s.link}>Cancelar registro</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>

        {/* 3. Trabajo */}
        <View style={s.card}>
          <Text style={s.seccion}>3. Trabajo</Text>
          <View style={s.chips}>
            {Object.entries(TIPOS_ORDEN).map(([k, label]) => (
              <TouchableOpacity key={k} style={[s.chip, tipo === k && s.chipOn]} onPress={() => { setTipo(k); setFallas([]); }}>
                <Text style={[s.chipTxt, tipo === k && s.chipTxtOn]}>{label}</Text>
              </TouchableOpacity>
            ))}
          </View>

          <Text style={s.etq}>{tipo === 'MANTENIMIENTO' ? 'Mantenimiento' : 'Falla reportada'} *</Text>
          <View style={s.chips}>
            {fallasSugeridas.map((f) => (
              <TouchableOpacity key={f} style={[s.chip, fallas.includes(f) && s.chipOn]} onPress={() => alternar(fallas, f, setFallas)}>
                <Text style={[s.chipTxt, fallas.includes(f) && s.chipTxtOn]}>{f}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <TextInput style={[s.input, { minHeight: 50, textAlignVertical: 'top' }]} value={fallaDetalle} onChangeText={setFallaDetalle} placeholder="Detalle (lo que cuenta el cliente)" placeholderTextColor="#94a3b8" multiline />

          <Text style={s.etq}>Accesorios recibidos</Text>
          <View style={s.chips}>
            {ACCESORIOS_COMUNES.map((a) => (
              <TouchableOpacity key={a} style={[s.chip, accesorios.includes(a) && s.chipOn]} onPress={() => alternar(accesorios, a, setAccesorios)}>
                <Text style={[s.chipTxt, accesorios.includes(a) && s.chipTxtOn]}>{a}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <TextInput style={s.input} value={accesoriosOtros} onChangeText={setAccesoriosOtros} placeholder="Otros accesorios" placeholderTextColor="#94a3b8" />

          <Text style={s.etq}>Estado físico</Text>
          <TextInput style={[s.input, { minHeight: 50, textAlignVertical: 'top' }]} value={estadoFisico} onChangeText={setEstadoFisico} placeholder="Rayones, golpes, pantalla trizada…" placeholderTextColor="#94a3b8" multiline />

          <Text style={s.etq}>Clave o patrón de desbloqueo (solo la ve el técnico)</Text>
          <TextInput style={s.input} value={clave} onChangeText={setClave} placeholder="Opcional" placeholderTextColor="#94a3b8" autoCapitalize="none" />

          <Text style={s.etq}>Entrega estimada</Text>
          <View style={s.chips}>
            {PLAZOS_ENTREGA.map((p) => (
              <TouchableOpacity key={p.dias} style={[s.chip, plazo === p.dias && s.chipOn]} onPress={() => setPlazo(plazo === p.dias ? null : p.dias)}>
                <Text style={[s.chipTxt, plazo === p.dias && s.chipTxtOn]}>{p.label}</Text>
              </TouchableOpacity>
            ))}
          </View>

          {tecnicos.length > 0 && (
            <>
              <Text style={s.etq}>Técnico</Text>
              <View style={s.chips}>
                <TouchableOpacity style={[s.chip, tecnicoId === null && s.chipOn]} onPress={() => setTecnicoId(null)}>
                  <Text style={[s.chipTxt, tecnicoId === null && s.chipTxtOn]}>Sin asignar</Text>
                </TouchableOpacity>
                {tecnicos.map((t) => (
                  <TouchableOpacity key={t.id} style={[s.chip, tecnicoId === t.id && s.chipOn]} onPress={() => setTecnicoId(t.id)}>
                    <Text style={[s.chipTxt, tecnicoId === t.id && s.chipTxtOn]}>{t.nombre}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </>
          )}

          <Text style={s.etq}>Prioridad</Text>
          <View style={s.chips}>
            {Object.entries(PRIORIDADES).map(([k, p]) => (
              <TouchableOpacity key={k} style={[s.chip, prioridad === k && s.chipOn]} onPress={() => setPrioridad(k)}>
                <Text style={[s.chipTxt, prioridad === k && s.chipTxtOn]}>{p.label}</Text>
              </TouchableOpacity>
            ))}
          </View>

          <Text style={s.etq}>Valor estimado (opcional, USD)</Text>
          <TextInput style={s.input} value={presupuesto} onChangeText={setPresupuesto} placeholder="0.00" placeholderTextColor="#94a3b8" keyboardType="decimal-pad" />

          <Text style={s.etq}>Observaciones</Text>
          <TextInput style={s.input} value={observaciones} onChangeText={setObservaciones} placeholder="Opcional" placeholderTextColor="#94a3b8" />
          <Text style={s.nota}>El anticipo y los repuestos con precio se registran en la web.</Text>
        </View>

        <AccionEscritura as={TouchableOpacity} style={[s.btn, s.btnGrande, guardando && s.off]} onPress={guardar} disabled={guardando}>
          {guardando ? <ActivityIndicator color="#fff" /> : <Text style={[s.btnTxt, { fontSize: 16 }]}>Registrar orden</Text>}
        </AccionEscritura>
      </ScrollView>

      <EscanerCamara
        visible={escaner}
        titulo="Leer IMEI o serie del equipo"
        onCodigo={(codigo) => { buscarEquipo(codigo); }}
        onCerrar={() => setEscaner(false)}
      />
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f1f5f9' },
  card: { backgroundColor: '#fff', borderRadius: 12, padding: 12, marginBottom: 10, borderWidth: 1, borderColor: '#e2e8f0' },
  seccion: { fontSize: 14, fontWeight: '800', color: '#1e40af', marginBottom: 4 },
  etq: { fontSize: 12, color: '#475569', fontWeight: '700', marginTop: 10 },
  valor: { fontSize: 14, color: '#0f172a', fontWeight: '600' },
  sub: { fontSize: 12, color: '#64748b', marginTop: 2 },
  ok: { color: '#15803d', fontWeight: '700', marginTop: 4, fontSize: 12 },
  link: { color: '#1e40af', fontWeight: '700', fontSize: 13 },
  nota: { fontSize: 12, color: '#64748b', marginTop: 10, fontStyle: 'italic' },
  aviso: { fontSize: 12, color: '#92400e', backgroundColor: '#fef3c7', padding: 8, borderRadius: 8 },
  input: {
    borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8,
    fontSize: 14, color: '#0f172a', backgroundColor: '#fff', marginTop: 6,
  },
  filaInput: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  btnIcono: { backgroundColor: '#1e40af', borderRadius: 8, padding: 9, marginTop: 6, minWidth: 42, alignItems: 'center' },
  elegido: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#eff6ff', padding: 10, borderRadius: 8 },
  resultado: { paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#f1f5f9' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  chip: { paddingHorizontal: 11, paddingVertical: 6, borderRadius: 16, borderWidth: 1, borderColor: '#cbd5e1', backgroundColor: '#fff' },
  chipOn: { backgroundColor: '#1e40af', borderColor: '#1e40af' },
  chipTxt: { fontSize: 12, fontWeight: '600', color: '#334155' },
  chipTxtOn: { color: '#fff' },
  switchFila: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 10 },
  botones: { flexDirection: 'row', gap: 8, marginTop: 10 },
  btn: { backgroundColor: '#1e40af', borderRadius: 8, paddingVertical: 11, alignItems: 'center', marginTop: 10 },
  btnGrande: { paddingVertical: 14, borderRadius: 10 },
  btnTxt: { color: '#fff', fontWeight: '700', fontSize: 14 },
  btnSec: {
    flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderColor: '#1e40af', borderRadius: 8,
    paddingHorizontal: 12, paddingVertical: 9,
  },
  btnSecTxt: { color: '#1e40af', fontWeight: '700', fontSize: 13 },
  off: { opacity: 0.5 },
});
