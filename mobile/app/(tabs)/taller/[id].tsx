import AccionEscritura from '../../../components/AccionEscritura';
/**
 * Detalle de una orden de servicio en el celular.
 *
 * Lo que se hace aquí: ver los datos, llamar o escribir al cliente por
 * WhatsApp (queda en el historial), escribir el diagnóstico y el
 * presupuesto, cambiar el estado (mismas transiciones que el servidor),
 * registrar la aprobación del cliente, tomar fotos y ver la clave.
 * El cobro, la entrega y los ítems con repuestos siguen en la web o el POS.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator, Alert, Image, KeyboardAvoidingView, Linking, Modal, Platform, RefreshControl, ScrollView,
  StyleSheet, Text, TextInput, TouchableOpacity, View,
} from 'react-native';
import { useLocalSearchParams, useNavigation } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import api, { API_URL, getTenantSlug, getToken } from '../../../services/api';
import { useAuth } from '../../../context/AuthContext';
import {
  ESTADOS_ORDEN, ETAPAS_FOTO, MOTIVOS_WHATSAPP, PRIORIDADES, TIPOS_EVENTO, TIPOS_ORDEN, dinero, descripcionEquipo,
  fecha, identificadoresTexto, mensajeError, mensajeWhatsApp, motivoSugerido, numeroOrden, numeroWhatsApp,
} from '../../../utils/taller';

const ETAPA_POR_ESTADO: Record<string, string> = {
  RECIBIDO: 'RECEPCION',
  EN_DIAGNOSTICO: 'REVISION',
  ESPERA_APROBACION: 'REVISION',
  EN_REPARACION: 'REPARACION',
  ESPERA_REPUESTO: 'REPARACION',
  LISTO: 'ENTREGA',
};

export default function DetalleOrden() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const navigation = useNavigation();
  const { puede } = useAuth();
  const [orden, setOrden] = useState<any>(null);
  const [fotos, setFotos] = useState<any[]>([]);
  const [historial, setHistorial] = useState<any[]>([]);
  const [cargando, setCargando] = useState(true);
  const [refrescando, setRefrescando] = useState(false);
  const [error, setError] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [auth, setAuth] = useState<Record<string, string>>({});

  const [diagnostico, setDiagnostico] = useState('');
  const [presupuesto, setPresupuesto] = useState('');

  const [cambio, setCambio] = useState<string | null>(null); // estado destino
  const [nota, setNota] = useState('');
  const [aprobacion, setAprobacion] = useState<boolean | null>(null);
  const [aprobadoPor, setAprobadoPor] = useState('');
  const [wa, setWa] = useState(false);
  const [motivo, setMotivo] = useState('recibido');
  const [extra, setExtra] = useState('');
  const [fotoGrande, setFotoGrande] = useState<any>(null);
  const [verHistorial, setVerHistorial] = useState(false);

  const puedeEditar = puede(['servicio.recepcion', 'servicio.tecnico']);
  const esTecnico = puede('servicio.tecnico');

  const cargar = useCallback(async () => {
    setError('');
    try {
      const [r, rf, rh] = await Promise.all([
        api.get(`/servicio-tecnico/ordenes/${id}`),
        api.get(`/servicio-tecnico/ordenes/${id}/fotos`).catch(() => null),
        api.get(`/servicio-tecnico/ordenes/${id}/historial`).catch(() => null),
      ]);
      const o = r.data.data;
      setOrden(o);
      setDiagnostico(o.diagnostico || '');
      setPresupuesto(o.presupuesto != null ? String(o.presupuesto) : '');
      setFotos(Array.isArray(rf?.data?.data) ? rf.data.data : []);
      setHistorial(Array.isArray(rh?.data?.data) ? rh.data.data : []);
      navigation.setOptions({ title: `Orden N.° ${o.numero}` });
    } catch (e) {
      setError(mensajeError(e, 'No se pudo cargar la orden'));
    } finally {
      setCargando(false);
      setRefrescando(false);
    }
  }, [id, navigation]);

  useEffect(() => { cargar(); }, [cargar]);
  useEffect(() => {
    (async () => {
      const [token, slug] = await Promise.all([getToken(), getTenantSlug()]);
      const h: Record<string, string> = {};
      if (token) h.Authorization = `Bearer ${token}`;
      if (slug) h['X-Tenant-Slug'] = slug;
      setAuth(h);
    })();
  }, []);

  const ejecutar = async (fn: () => Promise<any>, ok?: string) => {
    setOcupado(true);
    try {
      const r = await fn();
      if (ok || r?.data?.mensaje) Alert.alert('Listo', ok || r.data.mensaje);
      await cargar();
      return true;
    } catch (e: any) {
      Alert.alert('No se pudo', mensajeError(e));
      if (e?.response?.status === 409) await cargar();
      return false;
    } finally {
      setOcupado(false);
    }
  };

  // ─── Acciones ────────────────────────────────────────────────────────────
  const guardarDiagnostico = () => {
    const body: Record<string, any> = { diagnostico };
    const p = presupuesto.trim().replace(',', '.');
    if (p === '') body.presupuesto = null;
    else if (Number.isNaN(Number(p)) || Number(p) < 0) return Alert.alert('Presupuesto', 'Escriba un valor válido');
    else body.presupuesto = Number(p);
    ejecutar(() => api.put(`/servicio-tecnico/ordenes/${id}`, body), 'Diagnóstico guardado');
  };

  const confirmarCambio = async () => {
    if (!cambio) return;
    const destino = cambio;
    const listo = await ejecutar(() => api.post(`/servicio-tecnico/ordenes/${id}/estado`, { estado: destino, nota: nota.trim() || undefined }));
    if (listo) { setCambio(null); setNota(''); }
  };

  const confirmarAprobacion = async () => {
    if (aprobacion === null) return;
    if (!aprobadoPor.trim()) return Alert.alert('Aprobación', 'Indique quién aprobó o rechazó y por qué medio (llamada, WhatsApp, en persona…).');
    const listo = await ejecutar(() => api.post(`/servicio-tecnico/ordenes/${id}/aprobacion`, { aprobado: aprobacion, aprobadoPor: aprobadoPor.trim() }));
    if (listo) { setAprobacion(null); setAprobadoPor(''); }
  };

  const verClave = async () => {
    try {
      const r = await api.get(`/servicio-tecnico/ordenes/${id}/clave`);
      Alert.alert('Clave de desbloqueo', r.data?.data?.clave || '(vacía)', [{ text: 'Cerrar' }]);
      cargar();
    } catch (e) {
      Alert.alert('No se pudo', mensajeError(e));
    }
  };

  const abrirWhatsApp = () => {
    setMotivo(motivoSugerido(orden.estado));
    setExtra('');
    setWa(true);
  };

  const enviarWhatsApp = async () => {
    const numero = numeroWhatsApp(orden.cliente?.telefono);
    if (!numero) return Alert.alert('WhatsApp', 'El cliente no tiene teléfono registrado.');
    const mensaje = mensajeWhatsApp(orden, motivo, extra);
    const url = `https://wa.me/${numero}?text=${encodeURIComponent(mensaje)}`;
    setWa(false);
    try {
      await Linking.openURL(url);
      // Queda en el historial de la orden (igual que en la web).
      await api.post(`/servicio-tecnico/ordenes/${id}/whatsapp`, { motivo, mensaje }).catch(() => {});
      cargar();
    } catch {
      Alert.alert('WhatsApp', 'No se pudo abrir WhatsApp en este celular.');
    }
  };

  const llamar = () => {
    const tel = String(orden.cliente?.telefono || '').replace(/[^\d+]/g, '');
    if (!tel) return Alert.alert('Llamar', 'El cliente no tiene teléfono registrado.');
    Linking.openURL(`tel:${tel}`).catch(() => {});
  };

  // ─── Fotos ───────────────────────────────────────────────────────────────
  const subirFoto = async (uri: string) => {
    // ~1600 px en JPEG: una foto de 4–8 MB queda en unos 300 KB (límite 6 MB).
    const reducida = await manipulateAsync(uri, [{ resize: { width: 1600 } }], { compress: 0.8, format: SaveFormat.JPEG });
    const form = new FormData();
    form.append('foto', { uri: reducida.uri, name: `orden-${id}-${Date.now()}.jpg`, type: 'image/jpeg' } as any);
    form.append('etapa', ETAPA_POR_ESTADO[orden.estado] || 'REVISION');
    form.append('origen', 'CELULAR');
    await api.post(`/servicio-tecnico/ordenes/${id}/fotos`, form, { headers: { 'Content-Type': 'multipart/form-data' } });
  };

  const agregarFoto = async (desde: 'camara' | 'galeria') => {
    try {
      const permiso = desde === 'camara'
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permiso.granted) return Alert.alert('Permiso', 'Autorice el acceso para adjuntar fotos.');
      const opciones: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 1, allowsMultipleSelection: desde === 'galeria', selectionLimit: 6 };
      const r = desde === 'camara' ? await ImagePicker.launchCameraAsync(opciones) : await ImagePicker.launchImageLibraryAsync(opciones);
      if (r.canceled || !r.assets?.length) return;
      setOcupado(true);
      for (const a of r.assets) await subirFoto(a.uri);
      await cargar();
    } catch (e) {
      Alert.alert('Fotos', mensajeError(e, 'No se pudo subir la foto'));
    } finally {
      setOcupado(false);
    }
  };

  const elegirOrigenFoto = () => {
    Alert.alert('Agregar foto', undefined, [
      { text: 'Tomar foto', onPress: () => agregarFoto('camara') },
      { text: 'Elegir de la galería', onPress: () => agregarFoto('galeria') },
      { text: 'Cancelar', style: 'cancel' },
    ]);
  };

  const borrarFoto = (f: any) => {
    Alert.alert('Eliminar foto', '¿Eliminar esta foto de la orden?', [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Eliminar', style: 'destructive',
        onPress: async () => {
          setFotoGrande(null);
          await ejecutar(() => api.delete(`/servicio-tecnico/fotos/${f.id}`));
        },
      },
    ]);
  };

  // ─── Render ──────────────────────────────────────────────────────────────
  if (cargando) return <ActivityIndicator style={{ marginTop: 40 }} color="#1e40af" />;
  if (!orden) {
    return (
      <View style={s.centro}>
        <Text style={s.vacio}>{error || 'Orden no encontrada'}</Text>
        <TouchableOpacity style={s.btnSec} onPress={() => { setCargando(true); cargar(); }}>
          <Text style={s.btnSecTxt}>Reintentar</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const est = ESTADOS_ORDEN[orden.estado] || { label: orden.estado, color: '#475569', fondo: '#f1f5f9' };
  const cerrada = ['ENTREGADO', 'ANULADA'].includes(orden.estado);
  const transiciones: string[] = Array.isArray(orden.transiciones) ? orden.transiciones : [];
  const items: any[] = Array.isArray(orden.items) ? orden.items : [];
  const esperaAprobacion = ['ESPERA_APROBACION', 'EN_DIAGNOSTICO', 'RECIBIDO'].includes(orden.estado) && !orden.aprobado;
  const eq = orden.equipo || {};

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView
        style={s.container}
        contentContainerStyle={{ padding: 12, paddingBottom: 40 }}
        refreshControl={<RefreshControl refreshing={refrescando} onRefresh={() => { setRefrescando(true); cargar(); }} />}
        keyboardShouldPersistTaps="handled"
      >
        {/* Encabezado */}
        <View style={s.card}>
          <View style={s.fila}>
            <Text style={s.num}>N.° {numeroOrden(orden.numero)}</Text>
            <View style={[s.badge, { backgroundColor: est.fondo }]}>
              <Text style={[s.badgeTxt, { color: est.color }]}>{est.label}</Text>
            </View>
          </View>
          <Text style={s.titulo}>{descripcionEquipo(eq)}</Text>
          <Text style={s.sub}>{identificadoresTexto(eq) || 'Sin serie'}</Text>
          <View style={s.metaFila}>
            <Text style={s.meta}>{TIPOS_ORDEN[orden.tipo] || orden.tipo}</Text>
            <Text style={[s.meta, { color: PRIORIDADES[orden.prioridad]?.color }]}>Prioridad {PRIORIDADES[orden.prioridad]?.label || orden.prioridad}</Text>
            <Text style={s.meta}>Técnico: {orden.tecnicoNombre || 'sin asignar'}</Text>
          </View>
          <View style={s.metaFila}>
            <Text style={s.meta}>Recibido {fecha(orden.recibidoEn || orden.createdAt, true)}</Text>
            {!!orden.fechaPromesa && <Text style={s.meta}>Entrega {fecha(orden.fechaPromesa)}</Text>}
          </View>
          {!!orden.garantiaEquipo?.vigente && <Text style={s.ok}>✓ Equipo en garantía</Text>}
        </View>

        {/* Cliente */}
        <View style={s.card}>
          <Text style={s.seccion}>Cliente</Text>
          <Text style={s.valor}>{orden.cliente?.razonSocial || '—'}</Text>
          <Text style={s.sub}>{[orden.cliente?.identificacion, orden.cliente?.telefono].filter(Boolean).join(' · ')}</Text>
          <View style={s.botones}>
            <TouchableOpacity style={s.btnSec} onPress={llamar}>
              <Ionicons name="call-outline" size={16} color="#1e40af" />
              <Text style={s.btnSecTxt}>Llamar</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[s.btnSec, { borderColor: '#16a34a' }]} onPress={abrirWhatsApp}>
              <Ionicons name="logo-whatsapp" size={16} color="#16a34a" />
              <Text style={[s.btnSecTxt, { color: '#16a34a' }]}>WhatsApp</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Recepción */}
        <View style={s.card}>
          <Text style={s.seccion}>Recepción</Text>
          <Campo etiqueta="Falla reportada" valor={orden.fallaReportada} />
          <Campo etiqueta="Accesorios" valor={orden.accesoriosRecibidos || 'Ninguno'} />
          <Campo etiqueta="Estado físico" valor={orden.estadoFisico} />
          <Campo etiqueta="Observaciones" valor={orden.observaciones} />
          {orden.tieneClave && esTecnico && (
            <TouchableOpacity style={[s.btnSec, { alignSelf: 'flex-start', marginTop: 6 }]} onPress={verClave}>
              <Ionicons name="key-outline" size={16} color="#1e40af" />
              <Text style={s.btnSecTxt}>Ver clave de desbloqueo</Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Diagnóstico y presupuesto */}
        <View style={s.card}>
          <Text style={s.seccion}>Diagnóstico</Text>
          {puedeEditar && !cerrada ? (
            <>
              <TextInput
                style={[s.input, { minHeight: 80, textAlignVertical: 'top' }]}
                value={diagnostico}
                onChangeText={setDiagnostico}
                placeholder="Qué se encontró al revisar el equipo"
                placeholderTextColor="#94a3b8"
                multiline
              />
              <Text style={s.etq}>Presupuesto (USD, con IVA)</Text>
              <TextInput
                style={s.input}
                value={presupuesto}
                onChangeText={setPresupuesto}
                placeholder="0.00"
                placeholderTextColor="#94a3b8"
                keyboardType="decimal-pad"
              />
              <AccionEscritura as={TouchableOpacity} style={[s.btn, ocupado && s.off]} onPress={guardarDiagnostico} disabled={ocupado}>
                <Text style={s.btnTxt}>Guardar diagnóstico</Text>
              </AccionEscritura>
            </>
          ) : (
            <>
              <Text style={s.valor}>{orden.diagnostico || 'Sin diagnóstico todavía'}</Text>
              {orden.presupuesto != null && <Text style={s.sub}>Presupuesto: {dinero(orden.presupuesto)}</Text>}
            </>
          )}
          {orden.aprobado != null && (
            <Text style={orden.aprobado ? s.ok : s.mal}>
              {orden.aprobado ? '✓ Presupuesto aprobado' : '✗ Presupuesto rechazado'}{orden.aprobadoPor ? ` · ${orden.aprobadoPor}` : ''}
            </Text>
          )}
        </View>

        {/* Ítems (lectura) */}
        {items.length > 0 && (
          <View style={s.card}>
            <Text style={s.seccion}>Servicios y repuestos</Text>
            {items.map((it, i) => (
              <View key={i} style={s.item}>
                <Text style={s.itemDesc} numberOfLines={2}>{Number(it.cantidad)} × {it.descripcion}</Text>
                <Text style={s.itemVal}>{it.porCotizar ? 'por confirmar' : dinero((Number(it.cantidad) || 0) * (Number(it.precioUnitario) || 0))}</Text>
              </View>
            ))}
            <View style={[s.item, { borderBottomWidth: 0 }]}>
              <Text style={[s.itemDesc, { fontWeight: '800' }]}>Total con IVA</Text>
              <Text style={[s.itemVal, { fontWeight: '800' }]}>{dinero(orden.totales?.total)}</Text>
            </View>
            {Number(orden.anticipos?.saldo) > 0 && <Text style={s.sub}>Anticipo recibido: {dinero(orden.anticipos.saldo)}</Text>}
            <Text style={s.nota}>Los ítems con repuestos se editan en la web.</Text>
          </View>
        )}

        {/* Estado */}
        {!cerrada && puedeEditar && (
          <View style={s.card}>
            <Text style={s.seccion}>Cambiar estado</Text>
            {transiciones.length === 0 ? (
              <Text style={s.sub}>No hay cambios de estado disponibles.</Text>
            ) : (
              <View style={s.chips}>
                {transiciones.map((t) => (
                  <TouchableOpacity key={t} style={[s.chip, { borderColor: ESTADOS_ORDEN[t]?.color }]} onPress={() => { setNota(''); setCambio(t); }}>
                    <Text style={[s.chipTxt, { color: ESTADOS_ORDEN[t]?.color }]}>{ESTADOS_ORDEN[t]?.label || t}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}
            {esperaAprobacion && (
              <>
                <Text style={[s.etq, { marginTop: 10 }]}>Respuesta del cliente al presupuesto</Text>
                <View style={s.botones}>
                  <TouchableOpacity style={[s.btnSec, { borderColor: '#16a34a' }]} onPress={() => setAprobacion(true)}>
                    <Text style={[s.btnSecTxt, { color: '#16a34a' }]}>Aprobó</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[s.btnSec, { borderColor: '#b91c1c' }]} onPress={() => setAprobacion(false)}>
                    <Text style={[s.btnSecTxt, { color: '#b91c1c' }]}>Rechazó</Text>
                  </TouchableOpacity>
                </View>
              </>
            )}
            {orden.estado === 'LISTO' && (
              <Text style={s.nota}>La entrega y el cobro se hacen en la web o en el POS (ahí se emite la factura).</Text>
            )}
          </View>
        )}

        {/* Fotos */}
        <View style={s.card}>
          <View style={s.fila}>
            <Text style={s.seccion}>Fotos ({fotos.length})</Text>
            {!cerrada && (
              <TouchableOpacity style={s.btnSec} onPress={elegirOrigenFoto} disabled={ocupado}>
                <Ionicons name="camera-outline" size={16} color="#1e40af" />
                <Text style={s.btnSecTxt}>Agregar</Text>
              </TouchableOpacity>
            )}
          </View>
          {fotos.length === 0 ? (
            <Text style={s.sub}>Sin fotos. Tome fotos del estado del equipo al recibirlo.</Text>
          ) : (
            <View style={s.galeria}>
              {fotos.map((f) => (
                <TouchableOpacity key={f.id} onPress={() => setFotoGrande(f)}>
                  <Image source={{ uri: `${API_URL}/servicio-tecnico/fotos/${f.id}`, headers: auth }} style={s.miniatura} />
                  <Text style={s.fotoEtq} numberOfLines={1}>{ETAPAS_FOTO[f.etapa] || f.etapa}</Text>
                </TouchableOpacity>
              ))}
            </View>
          )}
        </View>

        {/* Historial */}
        {historial.length > 0 && (
          <View style={s.card}>
            <TouchableOpacity style={s.fila} onPress={() => setVerHistorial((v) => !v)}>
              <Text style={s.seccion}>Historial ({historial.length})</Text>
              <Ionicons name={verHistorial ? 'chevron-up' : 'chevron-down'} size={18} color="#64748b" />
            </TouchableOpacity>
            {verHistorial && historial.map((e) => (
              <View key={e.id} style={s.evento}>
                <Text style={s.eventoTit}>
                  {TIPOS_EVENTO[e.tipo] || e.tipo}
                  {e.tipo === 'WHATSAPP' && e.detalle?.motivo ? ` — ${MOTIVOS_WHATSAPP[e.detalle.motivo] || e.detalle.motivo}` : ''}
                </Text>
                <Text style={s.meta}>{fecha(e.fecha || e.createdAt, true)}{e.usuarioNombre ? ` · ${e.usuarioNombre}` : ''}</Text>
                {!!e.detalle?.hacia && (
                  <Text style={s.meta}>{ESTADOS_ORDEN[e.detalle.desde]?.label || e.detalle.desde} a {ESTADOS_ORDEN[e.detalle.hacia]?.label || e.detalle.hacia}</Text>
                )}
                {!!e.detalle?.nota && <Text style={s.meta}>«{e.detalle.nota}»</Text>}
                {!!e.detalle?.aprobadoPor && <Text style={s.meta}>{e.detalle.aprobadoPor}</Text>}
              </View>
            ))}
          </View>
        )}
      </ScrollView>

      {ocupado && (
        <View style={s.cubierta}>
          <ActivityIndicator color="#fff" size="large" />
        </View>
      )}

      {/* Cambio de estado */}
      <Modal visible={!!cambio} transparent animationType="fade" onRequestClose={() => setCambio(null)}>
        <View style={s.fondo}>
          <View style={s.modal}>
            <Text style={s.modalTit}>Pasar a «{cambio ? ESTADOS_ORDEN[cambio]?.label : ''}»</Text>
            {cambio === 'ESPERA_APROBACION' && !(Number(orden.presupuesto) > 0) && !(Number(orden.totales?.total) > 0) && (
              <Text style={s.mal}>Primero guarde el presupuesto en el diagnóstico.</Text>
            )}
            <TextInput
              style={[s.input, { minHeight: 60, textAlignVertical: 'top' }]}
              value={nota}
              onChangeText={setNota}
              placeholder="Nota (opcional)"
              placeholderTextColor="#94a3b8"
              multiline
            />
            <Text style={s.nota}>El cliente recibe un aviso automático del cambio si tiene correo o avisos activos.</Text>
            <View style={s.botones}>
              <TouchableOpacity style={s.btnSec} onPress={() => setCambio(null)}>
                <Text style={s.btnSecTxt}>Cancelar</Text>
              </TouchableOpacity>
              <AccionEscritura as={TouchableOpacity} style={[s.btn, { flex: 1, marginTop: 0 }, ocupado && s.off]} onPress={confirmarCambio} disabled={ocupado}>
                <Text style={s.btnTxt}>Confirmar</Text>
              </AccionEscritura>
            </View>
          </View>
        </View>
      </Modal>

      {/* Aprobación */}
      <Modal visible={aprobacion !== null} transparent animationType="fade" onRequestClose={() => setAprobacion(null)}>
        <View style={s.fondo}>
          <View style={s.modal}>
            <Text style={s.modalTit}>{aprobacion ? 'El cliente aprobó' : 'El cliente rechazó'} el presupuesto</Text>
            <TextInput
              style={s.input}
              value={aprobadoPor}
              onChangeText={setAprobadoPor}
              placeholder="Quién y por qué medio (ej. Juan, por WhatsApp)"
              placeholderTextColor="#94a3b8"
            />
            <View style={s.botones}>
              <TouchableOpacity style={s.btnSec} onPress={() => setAprobacion(null)}>
                <Text style={s.btnSecTxt}>Cancelar</Text>
              </TouchableOpacity>
              <AccionEscritura as={TouchableOpacity} style={[s.btn, { flex: 1, marginTop: 0 }, ocupado && s.off]} onPress={confirmarAprobacion} disabled={ocupado}>
                <Text style={s.btnTxt}>Registrar</Text>
              </AccionEscritura>
            </View>
          </View>
        </View>
      </Modal>

      {/* WhatsApp */}
      <Modal visible={wa} transparent animationType="slide" onRequestClose={() => setWa(false)}>
        <View style={s.fondo}>
          <View style={s.modal}>
            <Text style={s.modalTit}>Aviso por WhatsApp</Text>
            <View style={s.chips}>
              {Object.entries(MOTIVOS_WHATSAPP).map(([k, label]) => (
                <TouchableOpacity key={k} style={[s.chip, motivo === k && s.chipOn]} onPress={() => setMotivo(k)}>
                  <Text style={[s.chipTxt, motivo === k && { color: '#fff' }]}>{label}</Text>
                </TouchableOpacity>
              ))}
            </View>
            {['hallazgo', 'repuesto', 'libre'].includes(motivo) && (
              <TextInput
                style={[s.input, { minHeight: 50, textAlignVertical: 'top' }]}
                value={extra}
                onChangeText={setExtra}
                placeholder={motivo === 'repuesto' ? 'Repuesto que se espera (opcional)' : 'Escriba el detalle'}
                placeholderTextColor="#94a3b8"
                multiline
              />
            )}
            <ScrollView style={s.vista}>
              <Text style={s.vistaTxt}>{mensajeWhatsApp(orden, motivo, extra)}</Text>
            </ScrollView>
            <View style={s.botones}>
              <TouchableOpacity style={s.btnSec} onPress={() => setWa(false)}>
                <Text style={s.btnSecTxt}>Cancelar</Text>
              </TouchableOpacity>
              <AccionEscritura as={TouchableOpacity} style={[s.btn, { flex: 1, marginTop: 0, backgroundColor: '#16a34a' }]} onPress={enviarWhatsApp}>
                <Text style={s.btnTxt}>Abrir WhatsApp</Text>
              </AccionEscritura>
            </View>
          </View>
        </View>
      </Modal>

      {/* Foto grande */}
      <Modal visible={!!fotoGrande} transparent animationType="fade" onRequestClose={() => setFotoGrande(null)}>
        <View style={[s.fondo, { backgroundColor: 'rgba(0,0,0,0.92)' }]}>
          {fotoGrande && (
            <Image
              source={{ uri: `${API_URL}/servicio-tecnico/fotos/${fotoGrande.id}`, headers: auth }}
              style={{ width: '100%', height: '75%' }}
              resizeMode="contain"
            />
          )}
          <Text style={{ color: '#e2e8f0', marginTop: 8 }}>
            {fotoGrande ? `${ETAPAS_FOTO[fotoGrande.etapa] || fotoGrande.etapa} · ${fecha(fotoGrande.createdAt, true)}` : ''}
          </Text>
          <View style={[s.botones, { marginTop: 12 }]}>
            {puedeEditar && !cerrada && (
              <AccionEscritura as={TouchableOpacity} style={[s.btnSec, { borderColor: '#fca5a5' }]} onPress={() => borrarFoto(fotoGrande)}>
                <Text style={[s.btnSecTxt, { color: '#fca5a5' }]}>Eliminar</Text>
              </AccionEscritura>
            )}
            <TouchableOpacity style={[s.btnSec, { borderColor: '#fff' }]} onPress={() => setFotoGrande(null)}>
              <Text style={[s.btnSecTxt, { color: '#fff' }]}>Cerrar</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
}

function Campo({ etiqueta, valor }: { etiqueta: string; valor?: string | null }) {
  if (!valor) return null;
  return (
    <View style={{ marginTop: 6 }}>
      <Text style={s.etq}>{etiqueta}</Text>
      <Text style={s.valor}>{valor}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f1f5f9' },
  centro: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 },
  vacio: { color: '#64748b', textAlign: 'center' },
  card: { backgroundColor: '#fff', borderRadius: 12, padding: 12, marginBottom: 10, borderWidth: 1, borderColor: '#e2e8f0' },
  fila: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  num: { fontSize: 14, fontWeight: '800', color: '#1e40af' },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10 },
  badgeTxt: { fontSize: 12, fontWeight: '700' },
  titulo: { fontSize: 18, fontWeight: '800', color: '#0f172a', marginTop: 4 },
  sub: { fontSize: 13, color: '#64748b', marginTop: 2 },
  metaFila: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 6 },
  meta: { fontSize: 12, color: '#64748b' },
  seccion: { fontSize: 13, fontWeight: '800', color: '#334155', textTransform: 'uppercase', marginBottom: 4 },
  etq: { fontSize: 12, color: '#64748b', fontWeight: '600', marginTop: 4 },
  valor: { fontSize: 14, color: '#0f172a' },
  ok: { color: '#15803d', fontWeight: '700', marginTop: 6, fontSize: 13 },
  mal: { color: '#b91c1c', fontWeight: '700', marginTop: 6, fontSize: 13 },
  nota: { fontSize: 12, color: '#64748b', marginTop: 8, fontStyle: 'italic' },
  input: {
    borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8,
    fontSize: 14, color: '#0f172a', backgroundColor: '#fff', marginTop: 6,
  },
  botones: { flexDirection: 'row', gap: 8, marginTop: 10, flexWrap: 'wrap' },
  btn: { backgroundColor: '#1e40af', borderRadius: 8, paddingVertical: 11, alignItems: 'center', marginTop: 10 },
  btnTxt: { color: '#fff', fontWeight: '700', fontSize: 14 },
  btnSec: {
    flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderColor: '#1e40af', borderRadius: 8,
    paddingHorizontal: 12, paddingVertical: 9,
  },
  btnSecTxt: { color: '#1e40af', fontWeight: '700', fontSize: 13 },
  off: { opacity: 0.5 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, borderWidth: 1, borderColor: '#cbd5e1', backgroundColor: '#fff' },
  chipOn: { backgroundColor: '#1e40af', borderColor: '#1e40af' },
  chipTxt: { fontSize: 13, fontWeight: '600', color: '#334155' },
  item: { flexDirection: 'row', justifyContent: 'space-between', gap: 8, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: '#f1f5f9' },
  itemDesc: { flex: 1, fontSize: 13, color: '#0f172a' },
  itemVal: { fontSize: 13, color: '#0f172a' },
  galeria: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 },
  miniatura: { width: 96, height: 96, borderRadius: 8, backgroundColor: '#e2e8f0' },
  fotoEtq: { fontSize: 10, color: '#64748b', width: 96, textAlign: 'center' },
  evento: { paddingVertical: 6, borderTopWidth: 1, borderTopColor: '#f1f5f9' },
  eventoTit: { fontSize: 13, fontWeight: '700', color: '#0f172a' },
  cubierta: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(15,23,42,0.35)', alignItems: 'center', justifyContent: 'center' },
  fondo: { flex: 1, backgroundColor: 'rgba(15,23,42,0.5)', justifyContent: 'center', alignItems: 'center', padding: 16 },
  modal: { backgroundColor: '#fff', borderRadius: 14, padding: 16, width: '100%', maxHeight: '90%' },
  modalTit: { fontSize: 16, fontWeight: '800', color: '#0f172a', marginBottom: 6 },
  vista: { maxHeight: 220, backgroundColor: '#f0fdf4', borderRadius: 8, padding: 10, marginTop: 8 },
  vistaTxt: { fontSize: 13, color: '#14532d' },
});
