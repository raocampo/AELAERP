/**
 * Enviar el comprobante al WhatsApp del cliente (2026-12-22).
 * • Factura: abre WhatsApp con un mensaje con el número, el total y el enlace
 *   público de descarga (RIDE y XML). Con número, va directo a ese chat; sin
 *   número, WhatsApp deja elegir el contacto.
 * • Nota de venta (no tiene página pública): comparte el PDF del recibo y se
 *   elige WhatsApp en la lista.
 */
import { useState } from 'react';
import { ActivityIndicator, Alert, Linking, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { compartirReciboPdf } from '../hooks/usePrint';

/** 0991234567 → 593991234567 (formato de wa.me). */
export function numeroWhatsApp(telefono: string): string {
  const tel = String(telefono || '').replace(/\D/g, '');
  if (!tel) return '';
  if (tel.startsWith('593')) return tel;
  if (tel.startsWith('0')) return `593${tel.slice(1)}`;
  if (tel.length === 9 && tel.startsWith('9')) return `593${tel}`;
  return tel;
}

interface Props {
  tipo: 'factura' | 'nota_venta';
  id: number;
  numero: string;
  total: number;
  enlace?: string | null;
  telefonoInicial?: string;
}

export default function EnviarWhatsApp({ tipo, id, numero, total, enlace, telefonoInicial = '' }: Props) {
  const [telefono, setTelefono] = useState(telefonoInicial);
  const [enviando, setEnviando] = useState(false);

  const enviar = async () => {
    if (tipo === 'nota_venta' || !enlace) {
      setEnviando(true);
      try { await compartirReciboPdf(id, tipo); } finally { setEnviando(false); }
      return;
    }
    const texto = `Hola, gracias por su compra. Su factura ${numero} por $${Number(total || 0).toFixed(2)} está disponible aquí: ${enlace}`;
    const num = numeroWhatsApp(telefono);
    const url = `https://wa.me/${num}?text=${encodeURIComponent(texto)}`;
    try {
      await Linking.openURL(url);
    } catch {
      Alert.alert('WhatsApp', 'No se pudo abrir WhatsApp en este equipo.');
    }
  };

  const conEnlace = tipo === 'factura' && Boolean(enlace);
  return (
    <View style={s.caja}>
      {conEnlace && (
        <TextInput
          style={s.input}
          value={telefono}
          onChangeText={setTelefono}
          placeholder="Celular del cliente (opcional), ej. 0991234567"
          placeholderTextColor="#94a3b8"
          keyboardType="phone-pad"
          maxLength={15}
        />
      )}
      <TouchableOpacity style={[s.btn, enviando && { opacity: 0.6 }]} onPress={enviar} disabled={enviando} activeOpacity={0.85}>
        {enviando
          ? <ActivityIndicator color="#15803d" />
          : <>
            <Ionicons name="logo-whatsapp" size={20} color="#15803d" />
            <Text style={s.btnTxt}>Enviar por WhatsApp</Text>
          </>}
      </TouchableOpacity>
    </View>
  );
}

const s = StyleSheet.create({
  caja: { width: '100%', marginBottom: 12, gap: 8 },
  input: {
    borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 12, paddingHorizontal: 14, paddingVertical: 11,
    fontSize: 15, color: '#1e293b', backgroundColor: '#fff',
  },
  btn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    borderWidth: 2, borderColor: '#16a34a', borderRadius: 12, paddingVertical: 12, backgroundColor: '#f0fdf4',
  },
  btnTxt: { color: '#15803d', fontSize: 15, fontWeight: '700' },
});
