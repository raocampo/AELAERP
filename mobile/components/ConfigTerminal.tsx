/**
 * Configuración → Terminal (2026-12-21). Se guarda en ESTE equipo:
 *  - Impresora: la de red de la empresa (como antes), la interna de Sunmi o
 *    una impresora Bluetooth ESC/POS emparejada; ancho del papel.
 *  - Lector integrado: Sunmi o Zebra (en Zebra crea el perfil de DataWedge).
 * Solo aparece en la app instalada (APK) en Android.
 */
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, PermissionsAndroid, Platform, StyleSheet, Switch, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  configurarDataWedge, disponible, infoEquipo, listarBluetooth, sunmiDisponible, sunmiEstado, textoEstadoSunmi,
  type EquipoBluetooth,
} from '../modules/aela-terminal';
import {
  CONFIG_INICIAL, guardarConfigTerminal, imprimirPruebaEnTerminal, obtenerConfigTerminal,
  type ConfigTerminal, type ImpresoraTerminal,
} from '../utils/terminal';

async function pedirPermisoBluetooth(): Promise<boolean> {
  if (Platform.OS !== 'android' || Number(Platform.Version) < 31) return true;
  const r = await PermissionsAndroid.request('android.permission.BLUETOOTH_CONNECT' as any, {
    title: 'Impresora Bluetooth',
    message: 'AELA necesita el permiso de dispositivos cercanos para imprimir en la impresora Bluetooth.',
    buttonPositive: 'Permitir',
  });
  return r === PermissionsAndroid.RESULTS.GRANTED;
}

export default function ConfigTerminal() {
  const [cfg, setCfg] = useState<ConfigTerminal>(CONFIG_INICIAL);
  const [cargado, setCargado] = useState(false);
  const [tieneSunmi, setTieneSunmi] = useState(false);
  const [estadoSunmi, setEstadoSunmi] = useState('');
  const [equiposBt, setEquiposBt] = useState<EquipoBluetooth[] | null>(null);
  const [trabajando, setTrabajando] = useState(false);
  const info = infoEquipo();

  useEffect(() => {
    obtenerConfigTerminal().then((c) => { setCfg(c); setCargado(true); });
    sunmiDisponible().then(async (ok) => {
      setTieneSunmi(ok);
      if (ok) {
        const e = await sunmiEstado().catch(() => null);
        if (e) setEstadoSunmi(`${textoEstadoSunmi(e.estado)}${e.papel ? ` · papel ${e.papel === 1 ? '58' : '80'} mm` : ''}`);
      }
    });
  }, []);

  if (!disponible()) return null;

  const guardar = async (cambios: Partial<ConfigTerminal>) => {
    const nuevo = { ...cfg, ...cambios };
    setCfg(nuevo);
    await guardarConfigTerminal(nuevo);
  };

  const elegirImpresora = async (impresora: ImpresoraTerminal) => {
    if (impresora === 'sunmi' && !tieneSunmi) {
      Alert.alert('Sunmi', 'Este equipo no tiene la impresora interna de Sunmi.');
      return;
    }
    await guardar({ impresora });
    if (impresora === 'bluetooth') buscarBluetooth();
  };

  const buscarBluetooth = async () => {
    if (!(await pedirPermisoBluetooth())) {
      Alert.alert('Bluetooth', 'Sin el permiso de dispositivos cercanos no se puede usar la impresora Bluetooth.');
      return;
    }
    try {
      setEquiposBt(await listarBluetooth());
    } catch (e: any) {
      Alert.alert('Bluetooth', e?.message || 'No se pudieron listar las impresoras emparejadas.');
    }
  };

  const probar = async () => {
    setTrabajando(true);
    try {
      await imprimirPruebaEnTerminal(cfg);
      Alert.alert('Listo', 'Se envió el ticket de prueba.');
    } catch (e: any) {
      Alert.alert('No se pudo imprimir', e?.message || 'Error de impresora');
    } finally {
      setTrabajando(false);
    }
  };

  const activarLector = async (lector: boolean) => {
    await guardar({ lector });
    if (lector && info?.tipo === 'zebra') {
      try {
        await configurarDataWedge();
        Alert.alert('Zebra', 'Se creó el perfil «AELA» en DataWedge. El gatillo agrega los productos en POS, Factura, Pedidos y Comandas.');
      } catch (e: any) {
        Alert.alert('DataWedge', e?.message || 'No se pudo configurar DataWedge.');
      }
    }
  };

  if (!cargado) return <ActivityIndicator style={{ marginVertical: 12 }} color="#1e40af" />;

  const opciones: { valor: ImpresoraTerminal; label: string; sub: string }[] = [
    { valor: 'red', label: 'De la empresa', sub: 'Impresora de red o agente' },
    { valor: 'sunmi', label: 'Interna Sunmi', sub: tieneSunmi ? (estadoSunmi || 'Detectada') : 'No detectada' },
    { valor: 'bluetooth', label: 'Bluetooth', sub: cfg.btNombre || 'Elegir impresora' },
  ];

  return (
    <View>
      <Text style={s.seccion}>Terminal (este equipo)</Text>
      <View style={s.infoBox}>
        <Ionicons name="phone-portrait-outline" size={18} color="#1e40af" />
        <Text style={s.infoTxt}>
          {info ? `${info.fabricante} ${info.modelo}` : 'Equipo Android'}
          {info?.tipo === 'sunmi' ? ' · terminal Sunmi' : info?.tipo === 'zebra' ? ' · terminal Zebra' : ''}
          {info?.tipo === 'pax' ? ' · PAX: su impresora y lector integrados todavía no son compatibles (requieren el SDK del fabricante).' : ''}
        </Text>
      </View>

      <Text style={s.label}>Imprimir recibos en</Text>
      <View style={s.opcionesRow}>
        {opciones.map((o) => (
          <TouchableOpacity
            key={o.valor}
            style={[s.opcion, cfg.impresora === o.valor && s.opcionActiva]}
            onPress={() => elegirImpresora(o.valor)}
            activeOpacity={0.85}
          >
            <Text style={[s.opcionLbl, cfg.impresora === o.valor && s.opcionLblActiva]}>{o.label}</Text>
            <Text style={s.opcionSub} numberOfLines={2}>{o.sub}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {cfg.impresora === 'bluetooth' && (
        <View style={s.btBox}>
          {equiposBt === null ? (
            <TouchableOpacity onPress={buscarBluetooth}><Text style={s.link}>Ver impresoras emparejadas</Text></TouchableOpacity>
          ) : equiposBt.length === 0 ? (
            <Text style={s.opcionSub}>No hay equipos emparejados. Empareje la impresora en los Ajustes de Bluetooth del teléfono y vuelva aquí.</Text>
          ) : equiposBt.map((e) => (
            <TouchableOpacity key={e.direccion} style={s.btItem} onPress={() => guardar({ btDireccion: e.direccion, btNombre: e.nombre })}>
              <Ionicons name={cfg.btDireccion === e.direccion ? 'radio-button-on' : 'radio-button-off'} size={18} color="#1e40af" />
              <Text style={s.btNombre}>{e.nombre}</Text>
              <Text style={s.opcionSub}>{e.direccion}</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}

      {cfg.impresora !== 'red' && (
        <>
          <Text style={s.label}>Ancho del papel</Text>
          <View style={s.opcionesRow}>
            {([58, 80] as const).map((a) => (
              <TouchableOpacity key={a} style={[s.opcion, cfg.ancho === a && s.opcionActiva]} onPress={() => guardar({ ancho: a })}>
                <Text style={[s.opcionLbl, cfg.ancho === a && s.opcionLblActiva]}>{a} mm</Text>
              </TouchableOpacity>
            ))}
          </View>
          <TouchableOpacity
            style={[s.probarBtn, trabajando && { opacity: 0.6 }]}
            onPress={probar}
            disabled={trabajando || (cfg.impresora === 'bluetooth' && !cfg.btDireccion)}
          >
            {trabajando ? <ActivityIndicator color="#0891b2" /> : <Ionicons name="print-outline" size={18} color="#0891b2" />}
            <Text style={s.probarTxt}>Imprimir prueba</Text>
          </TouchableOpacity>
        </>
      )}

      <View style={s.switchCard}>
        <View style={{ flex: 1 }}>
          <Text style={s.switchLbl}>Usar el lector integrado</Text>
          <Text style={s.opcionSub}>
            Sunmi o Zebra: el gatillo agrega el producto en POS, Factura, Pedidos y Comandas.
            {info?.tipo === 'zebra' ? ' Al activarlo se crea el perfil «AELA» de DataWedge.' : ''}
          </Text>
        </View>
        <Switch value={cfg.lector} onValueChange={activarLector} trackColor={{ true: '#1e40af' }} />
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  seccion: { fontSize: 11, fontWeight: '800', color: '#475569', marginBottom: 10, textTransform: 'uppercase', letterSpacing: 0.8, marginTop: 8 },
  infoBox: {
    flexDirection: 'row', gap: 8, alignItems: 'flex-start', backgroundColor: '#f0f9ff', borderRadius: 8, padding: 10,
    borderWidth: 1, borderColor: '#bae6fd', marginBottom: 12,
  },
  infoTxt: { flex: 1, fontSize: 12, color: '#0369a1', lineHeight: 18 },
  label: { fontSize: 12, fontWeight: '700', color: '#475569', marginBottom: 6, textTransform: 'uppercase', letterSpacing: 0.3 },
  opcionesRow: { flexDirection: 'row', gap: 8, marginBottom: 14 },
  opcion: { flex: 1, padding: 10, borderRadius: 10, borderWidth: 1.5, borderColor: '#e2e8f0', backgroundColor: '#fff' },
  opcionActiva: { borderColor: '#1e40af', backgroundColor: '#eff6ff' },
  opcionLbl: { fontSize: 13, fontWeight: '700', color: '#64748b', marginBottom: 2 },
  opcionLblActiva: { color: '#1e40af' },
  opcionSub: { fontSize: 11, color: '#94a3b8' },
  btBox: { backgroundColor: '#fff', borderRadius: 10, borderWidth: 1, borderColor: '#e2e8f0', padding: 10, marginBottom: 14, gap: 8 },
  btItem: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  btNombre: { flex: 1, fontSize: 14, color: '#1e293b', fontWeight: '600' },
  link: { color: '#1e40af', fontWeight: '700' },
  probarBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderWidth: 1.5, borderColor: '#0891b2',
    borderRadius: 10, paddingVertical: 11, backgroundColor: '#f0f9ff', marginBottom: 14,
  },
  probarTxt: { fontSize: 14, fontWeight: '700', color: '#0891b2' },
  switchCard: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#fff', borderRadius: 10,
    padding: 14, borderWidth: 1, borderColor: '#e2e8f0', marginBottom: 18, gap: 12,
  },
  switchLbl: { fontSize: 14, fontWeight: '600', color: '#1e293b' },
});
