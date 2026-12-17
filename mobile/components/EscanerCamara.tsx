/**
 * EscanerCamara — lee códigos de barras y QR con la cámara del celular.
 *
 * - `onCodigo(codigo)` recibe cada lectura y puede devolver un texto que se
 *   muestra como confirmación ("✓ Coca-Cola agregado") o lanzar un error.
 * - `continuo`: la cámara sigue abierta para leer varios productos seguidos
 *   (POS, inventario). Sin `continuo` se cierra tras la primera lectura.
 * - El mismo código no se repite antes de 1,5 s (evita sumar dos veces).
 * - El QR de vinculación del computador no se toma como producto.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Linking, Modal, StyleSheet, Text, TouchableOpacity, Vibration, View,
} from 'react-native';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { Ionicons } from '@expo/vector-icons';
import { FORMATOS_CAMARA, esEnlaceVinculacion, normalizarCodigo } from '../utils/lectorCodigos';

type Resultado = { tipo: 'ok' | 'error' | 'info'; texto: string };

interface Props {
  visible: boolean;
  titulo?: string;
  continuo?: boolean;
  /** Aceptar el QR de vinculación (solo la pantalla "Lector del computador"). */
  aceptarVinculacion?: boolean;
  onCodigo: (codigo: string) => Promise<string | void> | string | void;
  onCerrar: () => void;
}

const PAUSA_MISMO_CODIGO_MS = 1500;

export default function EscanerCamara({ visible, titulo, continuo = false, aceptarVinculacion = false, onCodigo, onCerrar }: Props) {
  const [permiso, pedirPermiso] = useCameraPermissions();
  const [linterna, setLinterna] = useState(false);
  const [procesando, setProcesando] = useState(false);
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const ultimo = useRef<{ codigo: string; t: number }>({ codigo: '', t: 0 });
  const ocupado = useRef(false);

  useEffect(() => {
    if (visible && permiso && !permiso.granted && permiso.canAskAgain) pedirPermiso();
    if (!visible) { setResultado(null); setLinterna(false); ultimo.current = { codigo: '', t: 0 }; }
  }, [visible, permiso, pedirPermiso]);

  const alLeer = useCallback(async ({ data }: BarcodeScanningResult) => {
    const codigo = normalizarCodigo(data);
    if (!codigo || ocupado.current) return;
    const ahora = Date.now();
    if (codigo === ultimo.current.codigo && ahora - ultimo.current.t < PAUSA_MISMO_CODIGO_MS) return;
    ultimo.current = { codigo, t: ahora };

    if (!aceptarVinculacion && esEnlaceVinculacion(codigo)) {
      setResultado({ tipo: 'info', texto: 'Ese QR es para vincular el celular con el computador. Use Configuración → Lector del computador.' });
      return;
    }

    ocupado.current = true;
    setProcesando(true);
    Vibration.vibrate(60);
    try {
      const texto = await onCodigo(codigo);
      if (!continuo) { onCerrar(); return; }
      setResultado({ tipo: 'ok', texto: texto || `✓ ${codigo}` });
    } catch (err: any) {
      setResultado({ tipo: 'error', texto: err?.message || 'No se pudo usar el código.' });
    } finally {
      ocupado.current = false;
      setProcesando(false);
    }
  }, [aceptarVinculacion, continuo, onCodigo, onCerrar]);

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onCerrar} statusBarTranslucent>
      <View style={s.fondo}>
        <View style={s.cabecera}>
          <Text style={s.titulo} numberOfLines={1}>{titulo || 'Leer código'}</Text>
          <TouchableOpacity onPress={onCerrar} style={s.cerrar} accessibilityLabel="Cerrar cámara">
            <Ionicons name="close" size={26} color="#fff" />
          </TouchableOpacity>
        </View>

        {!permiso ? (
          <View style={s.centro}><ActivityIndicator color="#fff" /></View>
        ) : !permiso.granted ? (
          <View style={s.centro}>
            <Ionicons name="camera-outline" size={48} color="#cbd5e1" />
            <Text style={s.avisoPermiso}>Para leer códigos, AELA necesita permiso para usar la cámara.</Text>
            {permiso.canAskAgain ? (
              <TouchableOpacity style={s.boton} onPress={pedirPermiso}>
                <Text style={s.botonTxt}>Dar permiso</Text>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity style={s.boton} onPress={() => Linking.openSettings()}>
                <Text style={s.botonTxt}>Abrir ajustes del celular</Text>
              </TouchableOpacity>
            )}
          </View>
        ) : (
          <View style={s.camaraCaja}>
            <CameraView
              style={StyleSheet.absoluteFill}
              facing="back"
              enableTorch={linterna}
              barcodeScannerSettings={{ barcodeTypes: [...FORMATOS_CAMARA] }}
              onBarcodeScanned={visible ? alLeer : undefined}
            />
            <View pointerEvents="none" style={s.marco} />
            <TouchableOpacity style={s.linterna} onPress={() => setLinterna((v) => !v)} accessibilityLabel="Linterna">
              <Ionicons name={linterna ? 'flashlight' : 'flashlight-outline'} size={24} color="#fff" />
            </TouchableOpacity>
          </View>
        )}

        <View style={s.pie}>
          {procesando ? (
            <ActivityIndicator color="#fff" />
          ) : resultado ? (
            <Text style={[s.resultado, resultado.tipo === 'error' && s.resultadoError, resultado.tipo === 'info' && s.resultadoInfo]}>
              {resultado.texto}
            </Text>
          ) : (
            <Text style={s.ayuda}>Apunte al código de barras o QR. {continuo ? 'Puede leer varios seguidos.' : ''}</Text>
          )}
          {continuo && (
            <TouchableOpacity style={[s.boton, { marginTop: 12 }]} onPress={onCerrar}>
              <Text style={s.botonTxt}>Listo</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  fondo: { flex: 1, backgroundColor: '#0f172a' },
  cabecera: { flexDirection: 'row', alignItems: 'center', paddingTop: 44, paddingHorizontal: 16, paddingBottom: 12 },
  titulo: { flex: 1, color: '#fff', fontSize: 17, fontWeight: '700' },
  cerrar: { padding: 4 },
  centro: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 16 },
  avisoPermiso: { color: '#e2e8f0', fontSize: 15, textAlign: 'center' },
  camaraCaja: { flex: 1, overflow: 'hidden' },
  marco: {
    position: 'absolute', left: '10%', right: '10%', top: '30%', height: '28%',
    borderWidth: 3, borderColor: '#60a5fa', borderRadius: 16,
  },
  linterna: { position: 'absolute', right: 16, bottom: 16, backgroundColor: 'rgba(15,23,42,0.6)', borderRadius: 24, padding: 10 },
  pie: { padding: 20, paddingBottom: 36, alignItems: 'center', minHeight: 120 },
  ayuda: { color: '#cbd5e1', fontSize: 14, textAlign: 'center' },
  resultado: { color: '#86efac', fontSize: 15, fontWeight: '600', textAlign: 'center' },
  resultadoError: { color: '#fca5a5' },
  resultadoInfo: { color: '#fde68a' },
  boton: { backgroundColor: '#1e40af', borderRadius: 10, paddingVertical: 12, paddingHorizontal: 28 },
  botonTxt: { color: '#fff', fontSize: 15, fontWeight: '700' },
});
