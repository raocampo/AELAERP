/**
 * Precio unitario editable de una línea del carrito (2026-12-24), igual que
 * en el POS web: se escribe con el teclado decimal (acepta coma o punto) y se
 * aplica al terminar (Listo o al salir del campo). Un valor vacío o inválido
 * vuelve al anterior. El precio del catálogo no cambia: solo el de esta venta.
 */
import { useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

/** "6.5", "6,50", "1.234,5" → número ≥ 0 con hasta 6 decimales; null si no sirve. */
export function leerPrecio(texto: string): number | null {
  let t = String(texto || '').trim().replace(/\s/g, '');
  if (!t) return null;
  // El último separador es el decimal; los anteriores son de miles.
  const ultimo = Math.max(t.lastIndexOf(','), t.lastIndexOf('.'));
  if (ultimo >= 0) t = t.slice(0, ultimo).replace(/[.,]/g, '') + '.' + t.slice(ultimo + 1).replace(/[.,]/g, '');
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 1e6) / 1e6;
}

const mostrar = (n: number) => {
  const v = Number(n || 0);
  // Dos decimales salvo que el precio tenga más (p. ej. 0.4567).
  return Math.round(v * 100) === v * 100 ? v.toFixed(2) : String(v);
};

interface Props {
  valor: number;
  onCambiar: (precio: number) => void;
  disabled?: boolean;
}

export default function PrecioInput({ valor, onCambiar, disabled }: Props) {
  const [texto, setTexto] = useState(mostrar(valor));
  useEffect(() => { setTexto(mostrar(valor)); }, [valor]);

  const aplicar = () => {
    const n = leerPrecio(texto);
    if (n === null || n === valor) { setTexto(mostrar(valor)); return; }
    onCambiar(n);
  };

  return (
    <View style={[s.caja, disabled && s.cajaOff]}>
      <Text style={s.signo}>$</Text>
      <TextInput
        style={s.input}
        value={texto}
        onChangeText={(v) => setTexto(v.replace(/[^0-9.,]/g, ''))}
        onEndEditing={aplicar}
        onSubmitEditing={aplicar}
        keyboardType="decimal-pad"
        returnKeyType="done"
        selectTextOnFocus
        editable={!disabled}
        maxLength={12}
        accessibilityLabel="Precio unitario"
      />
    </View>
  );
}

const s = StyleSheet.create({
  caja: {
    flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start',
    borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 8, backgroundColor: '#fff',
    paddingLeft: 6, height: 30, marginTop: 4,
  },
  cajaOff: { backgroundColor: '#f1f5f9' },
  signo: { fontSize: 13, color: '#64748b', fontWeight: '600' },
  input: { minWidth: 56, maxWidth: 90, paddingHorizontal: 4, paddingVertical: 0, fontSize: 14, fontWeight: '700', color: '#1e293b' },
});
