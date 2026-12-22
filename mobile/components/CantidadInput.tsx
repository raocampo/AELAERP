/**
 * Cantidad de una línea (2026-12-22): botones − y + y, en el medio, la
 * cantidad editable con el teclado numérico (para cantidades grandes o con
 * decimales, p. ej. 1.5 kg). Se aplica al terminar de escribir (Listo o al
 * salir del campo); un valor vacío, cero o inválido vuelve al anterior.
 */
import { useEffect, useState } from 'react';
import { StyleSheet, TextInput, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

/** "12", "1,5", "0.25" → número > 0 con hasta 3 decimales; null si no sirve. */
export function leerCantidad(texto: string): number | null {
  const n = Number(String(texto || '').trim().replace(',', '.'));
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * 1000) / 1000;
}

interface Props {
  valor: number;
  /** Nueva cantidad (con − puede llegar a 0: la pantalla decide si quita la línea). */
  onCambiar: (cantidad: number) => void;
  disabled?: boolean;
}

export default function CantidadInput({ valor, onCambiar, disabled }: Props) {
  const [texto, setTexto] = useState(String(valor));
  useEffect(() => { setTexto(String(valor)); }, [valor]);

  const aplicar = () => {
    const n = leerCantidad(texto);
    if (n === null || n === valor) { setTexto(String(valor)); return; }
    onCambiar(n);
  };
  const paso = (delta: number) => onCambiar(Math.round((Number(valor) + delta) * 1000) / 1000);

  return (
    <View style={s.fila}>
      <TouchableOpacity style={s.btn} onPress={() => paso(-1)} disabled={disabled} accessibilityLabel="Restar uno">
        <Ionicons name="remove" size={16} color="#1e40af" />
      </TouchableOpacity>
      <TextInput
        style={[s.input, disabled && s.inputOff]}
        value={texto}
        onChangeText={(v) => setTexto(v.replace(/[^0-9.,]/g, ''))}
        onEndEditing={aplicar}
        onSubmitEditing={aplicar}
        keyboardType="decimal-pad"
        returnKeyType="done"
        selectTextOnFocus
        editable={!disabled}
        maxLength={9}
        accessibilityLabel="Cantidad"
      />
      <TouchableOpacity style={s.btn} onPress={() => paso(1)} disabled={disabled} accessibilityLabel="Sumar uno">
        <Ionicons name="add" size={16} color="#1e40af" />
      </TouchableOpacity>
    </View>
  );
}

const s = StyleSheet.create({
  fila: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  btn: { width: 28, height: 28, borderRadius: 14, backgroundColor: '#eff6ff', alignItems: 'center', justifyContent: 'center' },
  input: {
    minWidth: 44, maxWidth: 72, height: 32, paddingHorizontal: 4, paddingVertical: 0,
    borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 8, backgroundColor: '#fff',
    fontSize: 15, fontWeight: '700', color: '#1e293b', textAlign: 'center',
  },
  inputOff: { backgroundColor: '#f1f5f9', color: '#94a3b8' },
});
