/**
 * Selector «Caja» de la app (Sucursales, 2026-12-22): desde qué sucursal y
 * punto de emisión cobra este equipo. Solo aparece con el módulo de
 * sucursales activo. Con una sola caja no hay nada que elegir: se guarda sola
 * y se muestra como dato (modo «tarjeta» en Configuración) o no se muestra
 * (modo compacto, en el cobro).
 *
 * onChange recibe la caja resuelta (también en la primera carga) para que la
 * pantalla mande { establecimiento, puntoEmision } al emitir.
 */
import { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import api from '../services/api';
import { useAuth } from '../context/AuthContext';
import {
  aplanarCaja, elegirCaja, etiquetaCaja, guardarCajaActiva, obtenerCajaActiva,
  type CajaActiva, type CajaServidor,
} from '../utils/cajaActiva';

interface Props {
  onChange?: (caja: CajaActiva | null) => void;
  /** 'compacto' = una línea (cobro); 'tarjeta' = sección de Configuración. */
  modo?: 'compacto' | 'tarjeta';
}

export default function SelectorCaja({ onChange, modo = 'compacto' }: Props) {
  const { sistema } = useAuth();
  const habilitado = Boolean(sistema?.sucursalesHabilitado);
  const [cajas, setCajas] = useState<CajaServidor[]>([]);
  const [activa, setActiva] = useState<CajaActiva | null>(null);
  const [cargando, setCargando] = useState(habilitado);
  const [abierto, setAbierto] = useState(false);

  useEffect(() => {
    if (!habilitado) { setCargando(false); onChange?.(null); return; }
    let cancelado = false;
    (async () => {
      try {
        const [res, guardada] = await Promise.all([api.get('/cajas/activas'), obtenerCajaActiva()]);
        if (cancelado) return;
        const lista: CajaServidor[] = res.data?.data || [];
        setCajas(lista);
        const elegida = elegirCaja(lista, guardada?.id);
        setActiva(elegida);
        await guardarCajaActiva(elegida);
        onChange?.(elegida);
      } catch {
        // Sin conexión: se sigue con la guardada (el servidor la valida).
        const guardada = await obtenerCajaActiva();
        if (!cancelado) { setActiva(guardada); onChange?.(guardada); }
      } finally {
        if (!cancelado) setCargando(false);
      }
    })();
    return () => { cancelado = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [habilitado]);

  const seleccionar = async (c: CajaServidor) => {
    const plana = aplanarCaja(c);
    setActiva(plana);
    setAbierto(false);
    await guardarCajaActiva(plana);
    onChange?.(plana);
  };

  if (!habilitado) return null;
  if (cargando) {
    return modo === 'tarjeta' ? <View style={s.tarjeta}><ActivityIndicator color="#7c3aed" /></View> : null;
  }
  const puedeCambiar = cajas.length > 1;
  if (modo === 'compacto' && !puedeCambiar) return null;

  return (
    <>
      <TouchableOpacity
        style={modo === 'tarjeta' ? s.tarjeta : s.compacto}
        onPress={() => puedeCambiar && setAbierto(true)}
        activeOpacity={puedeCambiar ? 0.8 : 1}
        accessibilityRole="button"
        accessibilityLabel={activa ? `Caja: ${etiquetaCaja(activa)}` : 'Elegir caja'}
      >
        <Ionicons name="storefront-outline" size={20} color="#6d28d9" />
        <View style={{ flex: 1 }}>
          <Text style={s.etiqueta}>{modo === 'tarjeta' ? 'Caja de este equipo' : 'Cobrar en'}</Text>
          <Text style={s.valor} numberOfLines={2}>{activa ? etiquetaCaja(activa) : 'Sin caja'}</Text>
          {modo === 'tarjeta' && (
            <Text style={s.ayuda}>
              {puedeCambiar
                ? 'Las facturas y notas de venta de este equipo salen con el número de esta caja y su cobro entra en su caja diaria.'
                : 'La empresa tiene una sola caja: este equipo la usa siempre.'}
            </Text>
          )}
        </View>
        {puedeCambiar && <Text style={s.cambiar}>Cambiar</Text>}
      </TouchableOpacity>

      <Modal visible={abierto} transparent animationType="fade" onRequestClose={() => setAbierto(false)}>
        <Pressable style={s.fondo} onPress={() => setAbierto(false)}>
          <Pressable style={s.hoja} onPress={() => {}}>
            <Text style={s.hojaTitulo}>¿En qué caja trabaja este equipo?</Text>
            <ScrollView style={{ maxHeight: 420 }}>
              {cajas.map((c) => {
                const plana = aplanarCaja(c);
                const marcada = activa?.id === c.id;
                return (
                  <TouchableOpacity key={c.id} style={[s.opcion, marcada && s.opcionMarcada]} onPress={() => seleccionar(c)}>
                    <View style={{ flex: 1 }}>
                      <Text style={s.opcionNombre}>{plana.sucursal || 'Sucursal'} — {plana.nombre}</Text>
                      <Text style={s.opcionSub}>Punto de emisión {plana.establecimiento}-{plana.puntoEmision}</Text>
                    </View>
                    {marcada && <Ionicons name="checkmark-circle" size={22} color="#7c3aed" />}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
            <TouchableOpacity style={s.cerrar} onPress={() => setAbierto(false)}>
              <Text style={s.cerrarTxt}>Cerrar</Text>
            </TouchableOpacity>
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

const s = StyleSheet.create({
  compacto: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    backgroundColor: '#f5f3ff', borderColor: '#ddd6fe', borderWidth: 1, borderRadius: 12,
    paddingHorizontal: 12, paddingVertical: 10, marginBottom: 12,
  },
  tarjeta: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: '#fff', borderColor: '#e2e8f0', borderWidth: 1, borderRadius: 12,
    padding: 14, marginBottom: 16,
  },
  etiqueta: { fontSize: 12, color: '#64748b', fontWeight: '600' },
  valor: { fontSize: 15, color: '#1e293b', fontWeight: '700' },
  ayuda: { fontSize: 12, color: '#64748b', marginTop: 4 },
  cambiar: { color: '#6d28d9', fontWeight: '700', fontSize: 14 },
  fondo: { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', justifyContent: 'flex-end' },
  hoja: { backgroundColor: '#fff', borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: 18, paddingBottom: 28 },
  hojaTitulo: { fontSize: 17, fontWeight: '700', color: '#1e293b', marginBottom: 12 },
  opcion: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 12, padding: 14, marginBottom: 8,
  },
  opcionMarcada: { borderColor: '#7c3aed', backgroundColor: '#f5f3ff' },
  opcionNombre: { fontSize: 15, fontWeight: '700', color: '#1e293b' },
  opcionSub: { fontSize: 13, color: '#64748b', marginTop: 2 },
  cerrar: { marginTop: 8, alignItems: 'center', paddingVertical: 12 },
  cerrarTxt: { color: '#475569', fontWeight: '700', fontSize: 15 },
});
