/**
 * Lector del computador — el celular hace de lector de códigos para la
 * pantalla abierta en el computador (POS, factura, compras, etiquetas…).
 *
 * Igual que la página web /lector/:token (frontend Lector/LectorCelular.jsx):
 *  1. En el computador: botón "📱 Lector celular" → muestra un QR.
 *  2. Aquí se escanea ese QR (trae el token de la sesión).
 *  3. Cada código leído se envía a POST /api/lector-remoto/t/:token/codigos
 *     y aparece en la pantalla del computador.
 */
import { useCallback, useEffect, useState } from 'react';
import { FlatList, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import EscanerCamara from '../components/EscanerCamara';
import { API_URL } from '../services/api';
import { esEnlaceVinculacion, tokenDeEnlace } from '../utils/lectorCodigos';

type Enviado = { id: number; codigo: string; estado: 'enviando' | 'ok' | 'error'; detalle?: string };

const SENAL_MS = 20000;

export default function LectorComputadorScreen() {
  const router = useRouter();
  const [token, setToken] = useState<string | null>(null);
  const [estado, setEstado] = useState<'vincular' | 'listo' | 'caducado' | 'sin-red'>('vincular');
  const [pcConectado, setPcConectado] = useState(true);
  const [camara, setCamara] = useState(true);
  const [enviados, setEnviados] = useState<Enviado[]>([]);

  const base = token ? `${API_URL}/lector-remoto/t/${encodeURIComponent(token)}` : '';

  // Comprobar el enlace y avisar periódicamente que el celular sigue conectado.
  const comprobar = useCallback(async () => {
    if (!base) return;
    try {
      const r = await fetch(base);
      if (r.status === 404) { setEstado('caducado'); setToken(null); return; }
      const j = await r.json();
      if (typeof j.data?.computadorConectado === 'boolean') setPcConectado(j.data.computadorConectado);
      setEstado('listo');
    } catch {
      setEstado('sin-red');
    }
  }, [base]);

  useEffect(() => {
    if (!base) return undefined;
    comprobar();
    const id = setInterval(comprobar, SENAL_MS);
    return () => clearInterval(id);
  }, [base, comprobar]);

  const enviar = useCallback(async (codigo: string): Promise<string> => {
    const id = Date.now() + Math.random();
    setEnviados((prev) => [{ id, codigo, estado: 'enviando' as const }, ...prev].slice(0, 30));
    const marcar = (cambios: Partial<Enviado>) =>
      setEnviados((prev) => prev.map((x) => (x.id === id ? { ...x, ...cambios } : x)));
    for (let intento = 0; intento < 3; intento += 1) {
      try {
        const r = await fetch(`${base}/codigos`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ codigo }),
        });
        const j = await r.json().catch(() => ({}));
        if (r.status === 404) { marcar({ estado: 'error' }); setEstado('caducado'); setToken(null); throw new Error('El enlace caducó. Escanee de nuevo el QR del computador.'); }
        if (r.ok) {
          const d = j.data || {};
          if (typeof d.computadorConectado === 'boolean') setPcConectado(d.computadorConectado);
          const detalle = d.producto === null ? 'No está en el catálogo'
            : d.producto ? `${d.producto.nombre} · $${Number(d.producto.precio || 0).toFixed(2)}` : '';
          marcar({ estado: 'ok', detalle });
          return detalle ? `✓ ${detalle}` : `✓ Enviado: ${codigo}`;
        }
        if (r.status >= 400 && r.status < 500 && r.status !== 429) {
          marcar({ estado: 'error', detalle: j.error || 'Código no válido' });
          throw new Error(j.error || 'Código no válido');
        }
      } catch (err: any) {
        if (err?.message && !/Network|fetch/i.test(err.message)) throw err;
      }
      await new Promise((res) => setTimeout(res, 800 * (intento + 1)));
    }
    marcar({ estado: 'error', detalle: 'Sin conexión' });
    throw new Error('No se envió: sin conexión.');
  }, [base]);

  // Primer paso: leer el QR de vinculación. Luego: cada lectura es un código.
  const alLeer = useCallback(async (codigo: string) => {
    if (!token) {
      const t = tokenDeEnlace(codigo);
      if (!t) throw new Error('Escanee el QR que muestra el computador (botón 📱 Lector celular).');
      setToken(t);
      setEstado('listo');
      return '✓ Vinculado. Ahora escanee los productos.';
    }
    if (esEnlaceVinculacion(codigo)) {
      const t = tokenDeEnlace(codigo);
      if (t && t !== token) { setToken(t); return '✓ Vinculado a otra sesión del computador.'; }
      return 'Ya está vinculado. Escanee los productos.';
    }
    return enviar(codigo);
  }, [token, enviar]);

  return (
    <SafeAreaView style={s.safe}>
      <View style={s.cab}>
        <TouchableOpacity onPress={() => router.back()} style={{ padding: 4 }} accessibilityLabel="Volver">
          <Ionicons name="arrow-back" size={24} color="#fff" />
        </TouchableOpacity>
        <Text style={s.titulo}>Lector del computador</Text>
      </View>

      <View style={s.cuerpo}>
        {!token ? (
          <View style={s.aviso}>
            <Ionicons name="qr-code-outline" size={22} color="#1e40af" />
            <Text style={s.avisoTxt}>
              {estado === 'caducado' ? 'El enlace caducó o fue cerrado. ' : ''}
              En el computador, abra la pantalla donde quiere los códigos y pulse «📱 Lector celular». Luego escanee aquí el QR que aparece.
            </Text>
          </View>
        ) : (
          <View style={[s.aviso, !pcConectado && s.avisoAlerta]}>
            <Ionicons name={pcConectado ? 'desktop-outline' : 'warning-outline'} size={22} color={pcConectado ? '#16a34a' : '#b45309'} />
            <Text style={s.avisoTxt}>
              {estado === 'sin-red' ? 'Sin conexión a internet. Revise el WiFi o los datos.'
                : pcConectado ? 'Vinculado. Los códigos que lea aparecerán en el computador.'
                  : 'El computador no está recibiendo. Revise que la pantalla siga abierta.'}
            </Text>
          </View>
        )}

        <TouchableOpacity style={s.boton} onPress={() => setCamara(true)}>
          <Ionicons name="camera-outline" size={20} color="#fff" />
          <Text style={s.botonTxt}>{token ? 'Escanear productos' : 'Escanear QR del computador'}</Text>
        </TouchableOpacity>

        <FlatList
          data={enviados}
          keyExtractor={(x) => String(x.id)}
          ListEmptyComponent={token ? <Text style={s.vacio}>Aún no se ha leído ningún código.</Text> : null}
          renderItem={({ item }) => (
            <View style={s.fila}>
              <Ionicons
                name={item.estado === 'ok' ? 'checkmark-circle' : item.estado === 'error' ? 'close-circle' : 'time-outline'}
                size={18}
                color={item.estado === 'ok' ? '#16a34a' : item.estado === 'error' ? '#dc2626' : '#64748b'}
              />
              <View style={{ flex: 1 }}>
                <Text style={s.codigo}>{item.codigo}</Text>
                {item.detalle ? <Text style={s.detalle}>{item.detalle}</Text> : null}
              </View>
            </View>
          )}
        />
      </View>

      <EscanerCamara
        visible={camara}
        titulo={token ? 'Enviar códigos al computador' : 'Escanear QR del computador'}
        continuo
        aceptarVinculacion
        onCodigo={alLeer}
        onCerrar={() => setCamara(false)}
      />
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#f8fafc' },
  cab: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#1e40af', paddingHorizontal: 14, paddingVertical: 14 },
  titulo: { color: '#fff', fontSize: 17, fontWeight: '700' },
  cuerpo: { flex: 1, padding: 16 },
  aviso: { flexDirection: 'row', gap: 10, alignItems: 'flex-start', backgroundColor: '#eff6ff', borderRadius: 10, padding: 12, borderWidth: 1, borderColor: '#dbeafe', marginBottom: 14 },
  avisoAlerta: { backgroundColor: '#fffbeb', borderColor: '#fde68a' },
  avisoTxt: { flex: 1, fontSize: 13, color: '#1e293b', lineHeight: 19 },
  boton: { flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: '#1e40af', borderRadius: 12, paddingVertical: 14, marginBottom: 16 },
  botonTxt: { color: '#fff', fontSize: 16, fontWeight: '700' },
  vacio: { textAlign: 'center', color: '#94a3b8', marginTop: 20 },
  fila: { flexDirection: 'row', gap: 10, alignItems: 'center', backgroundColor: '#fff', borderRadius: 8, padding: 10, borderWidth: 1, borderColor: '#e2e8f0', marginBottom: 6 },
  codigo: { fontSize: 14, fontWeight: '600', color: '#1e293b' },
  detalle: { fontSize: 12, color: '#64748b', marginTop: 2 },
});
