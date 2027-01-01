import AccionEscritura from '../../../components/AccionEscritura';
/**
 * Taller — tablero de órdenes de servicio técnico en el celular.
 *
 * - Filtra por estado (con el conteo de GET /servicio-tecnico/resumen),
 *   "Mis órdenes" (técnico asignado) y busca por número, cliente, IMEI/serie
 *   o modelo; el IMEI se puede leer con la cámara.
 * - "Recibir equipo" abre la recepción (solo con permiso de recepción).
 * - El cobro y la entrega se hacen en la web o el POS (ahí se factura).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, FlatList, RefreshControl, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View,
} from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import api from '../../../services/api';
import { useAuth } from '../../../context/AuthContext';
import EscanerCamara from '../../../components/EscanerCamara';
import {
  COLUMNAS_TABLERO, ESTADOS_ORDEN, PRIORIDADES, TIPOS_ORDEN, descripcionEquipo, fecha, mensajeError, numeroOrden,
} from '../../../utils/taller';

type Filtro = 'ABIERTAS' | string;

export default function TallerIndex() {
  const router = useRouter();
  const { usuario, puede } = useAuth();
  const [ordenes, setOrdenes] = useState<any[]>([]);
  const [resumen, setResumen] = useState<Record<string, number>>({});
  const [abandonados, setAbandonados] = useState(0);
  const [filtro, setFiltro] = useState<Filtro>('ABIERTAS');
  const [mias, setMias] = useState(false);
  const [q, setQ] = useState('');
  const [cargando, setCargando] = useState(true);
  const [refrescando, setRefrescando] = useState(false);
  const [error, setError] = useState('');
  const [escaner, setEscaner] = useState(false);
  const qRef = useRef(q);
  qRef.current = q;

  const esTecnico = puede('servicio.tecnico');
  const puedeRecibir = puede('servicio.recepcion');

  const cargar = useCallback(async (texto?: string) => {
    setError('');
    try {
      const params: Record<string, any> = { limite: 100 };
      const busqueda = (texto ?? qRef.current).trim();
      if (busqueda) params.q = busqueda;
      if (filtro === 'ABIERTAS') params.abiertas = 1;
      else params.estado = filtro;
      if (mias && usuario?.id) params.tecnicoId = usuario.id;
      const [rOrdenes, rResumen] = await Promise.all([
        api.get('/servicio-tecnico/ordenes', { params }),
        api.get('/servicio-tecnico/resumen').catch(() => null),
      ]);
      setOrdenes(Array.isArray(rOrdenes.data?.data) ? rOrdenes.data.data : []);
      if (rResumen?.data?.data) {
        setResumen(rResumen.data.data.porEstado || {});
        setAbandonados(Number(rResumen.data.data.abandonados) || 0);
      }
    } catch (e) {
      setError(mensajeError(e, 'No se pudieron cargar las órdenes'));
    } finally {
      setCargando(false);
      setRefrescando(false);
    }
  }, [filtro, mias, usuario?.id]);

  // Recarga al volver a la pestaña (p. ej. después de recibir un equipo).
  useFocusEffect(useCallback(() => { cargar(); }, [cargar]));

  // Búsqueda con pausa al escribir.
  useEffect(() => {
    const t = setTimeout(() => cargar(q), 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const totalAbiertas = COLUMNAS_TABLERO.reduce((s, e) => s + (Number(resumen[e]) || 0), 0);
  const chips: { clave: Filtro; label: string; n?: number }[] = [
    { clave: 'ABIERTAS', label: 'Abiertas', n: totalAbiertas },
    ...COLUMNAS_TABLERO.map((e) => ({ clave: e, label: ESTADOS_ORDEN[e].label, n: Number(resumen[e]) || 0 })),
    { clave: 'ENTREGADO', label: 'Entregadas' },
  ];

  const renderOrden = ({ item: o }: { item: any }) => {
    const est = ESTADOS_ORDEN[o.estado] || { label: o.estado, color: '#475569', fondo: '#f1f5f9' };
    const prio = PRIORIDADES[o.prioridad];
    const vencida = o.fechaPromesa && !['ENTREGADO', 'ANULADA', 'LISTO'].includes(o.estado)
      && new Date(o.fechaPromesa).getTime() < new Date().setHours(0, 0, 0, 0);
    return (
      <TouchableOpacity style={s.card} onPress={() => router.push(`/(tabs)/taller/${o.id}`)} activeOpacity={0.7}>
        <View style={s.cardTop}>
          <Text style={s.num}>N.° {numeroOrden(o.numero)}</Text>
          <View style={[s.badge, { backgroundColor: est.fondo }]}>
            <Text style={[s.badgeTxt, { color: est.color }]}>{est.label}</Text>
          </View>
        </View>
        <Text style={s.equipo} numberOfLines={1}>{descripcionEquipo(o.equipo)}</Text>
        <Text style={s.cliente} numberOfLines={1}>{o.cliente?.razonSocial || 'Sin cliente'}</Text>
        {!!o.fallaReportada && <Text style={s.falla} numberOfLines={2}>{o.fallaReportada}</Text>}
        <View style={s.cardPie}>
          <Text style={s.meta}>{TIPOS_ORDEN[o.tipo] || o.tipo}</Text>
          {prio && o.prioridad !== 'NORMAL' && <Text style={[s.meta, { color: prio.color, fontWeight: '700' }]}>{prio.label}</Text>}
          <Text style={s.meta} numberOfLines={1}>
            <Ionicons name="person-outline" size={11} /> {o.tecnicoNombre || 'Sin técnico'}
          </Text>
          {!!o.fechaPromesa && (
            <Text style={[s.meta, vencida && { color: '#b91c1c', fontWeight: '700' }]}>
              Entrega {fecha(o.fechaPromesa)}
            </Text>
          )}
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <View style={s.container}>
      <View style={s.buscador}>
        <Ionicons name="search" size={18} color="#64748b" />
        <TextInput
          style={s.input}
          value={q}
          onChangeText={setQ}
          placeholder="N.° de orden, cliente, IMEI o modelo"
          placeholderTextColor="#94a3b8"
          autoCapitalize="none"
          returnKeyType="search"
          onSubmitEditing={() => cargar(q)}
        />
        {!!q && (
          <TouchableOpacity onPress={() => setQ('')} hitSlop={8}>
            <Ionicons name="close-circle" size={18} color="#94a3b8" />
          </TouchableOpacity>
        )}
        <TouchableOpacity onPress={() => setEscaner(true)} hitSlop={8} style={s.btnScan}>
          <Ionicons name="barcode-outline" size={22} color="#1e40af" />
        </TouchableOpacity>
      </View>

      <View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chips}>
          {esTecnico && (
            <TouchableOpacity style={[s.chip, mias && s.chipOn]} onPress={() => setMias((v) => !v)}>
              <Text style={[s.chipTxt, mias && s.chipTxtOn]}>Mis órdenes</Text>
            </TouchableOpacity>
          )}
          {chips.map((c) => (
            <TouchableOpacity key={c.clave} style={[s.chip, filtro === c.clave && s.chipOn]} onPress={() => setFiltro(c.clave)}>
              <Text style={[s.chipTxt, filtro === c.clave && s.chipTxtOn]}>
                {c.label}{c.n !== undefined ? ` (${c.n})` : ''}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      {abandonados > 0 && (
        <Text style={s.aviso}>⚠ {abandonados} equipo(s) listos sin retirar hace tiempo. Revíselos en la web.</Text>
      )}

      {cargando ? (
        <ActivityIndicator style={{ marginTop: 40 }} color="#1e40af" />
      ) : (
        <FlatList
          data={ordenes}
          keyExtractor={(o) => String(o.id)}
          renderItem={renderOrden}
          contentContainerStyle={{ padding: 12, paddingBottom: 90 }}
          refreshControl={<RefreshControl refreshing={refrescando} onRefresh={() => { setRefrescando(true); cargar(); }} />}
          ListEmptyComponent={(
            <Text style={s.vacio}>
              {error || (q ? 'No hay órdenes que coincidan con la búsqueda.' : 'No hay órdenes en este estado.')}
            </Text>
          )}
        />
      )}

      {puedeRecibir && (
        <AccionEscritura as={TouchableOpacity} style={s.fab} onPress={() => router.push('/(tabs)/taller/nueva')} activeOpacity={0.85}>
          <Ionicons name="add" size={22} color="#fff" />
          <Text style={s.fabTxt}>Recibir equipo</Text>
        </AccionEscritura>
      )}

      <EscanerCamara
        visible={escaner}
        titulo="Leer IMEI o serie"
        onCodigo={(codigo) => { setQ(codigo); setFiltro('ABIERTAS'); }}
        onCerrar={() => setEscaner(false)}
      />
    </View>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f1f5f9' },
  buscador: {
    flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#fff', margin: 12, marginBottom: 6,
    borderRadius: 10, paddingHorizontal: 12, borderWidth: 1, borderColor: '#e2e8f0',
  },
  input: { flex: 1, paddingVertical: 10, fontSize: 15, color: '#0f172a' },
  btnScan: { paddingLeft: 4 },
  chips: { paddingHorizontal: 12, paddingVertical: 6, gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, backgroundColor: '#fff', borderWidth: 1, borderColor: '#cbd5e1' },
  chipOn: { backgroundColor: '#1e40af', borderColor: '#1e40af' },
  chipTxt: { fontSize: 13, color: '#334155', fontWeight: '600' },
  chipTxtOn: { color: '#fff' },
  aviso: { marginHorizontal: 12, marginTop: 4, padding: 8, borderRadius: 8, backgroundColor: '#fef3c7', color: '#92400e', fontSize: 12 },
  card: { backgroundColor: '#fff', borderRadius: 12, padding: 12, marginBottom: 10, borderWidth: 1, borderColor: '#e2e8f0' },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 },
  num: { fontSize: 13, fontWeight: '800', color: '#1e40af' },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10 },
  badgeTxt: { fontSize: 11, fontWeight: '700' },
  equipo: { fontSize: 15, fontWeight: '700', color: '#0f172a' },
  cliente: { fontSize: 13, color: '#475569', marginTop: 1 },
  falla: { fontSize: 12, color: '#64748b', marginTop: 4 },
  cardPie: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 8 },
  meta: { fontSize: 11, color: '#64748b' },
  vacio: { textAlign: 'center', color: '#64748b', marginTop: 40, paddingHorizontal: 24 },
  fab: {
    position: 'absolute', right: 16, bottom: 16, flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: '#1e40af', paddingHorizontal: 16, paddingVertical: 12, borderRadius: 24, elevation: 4,
  },
  fabTxt: { color: '#fff', fontWeight: '700', fontSize: 14 },
});
