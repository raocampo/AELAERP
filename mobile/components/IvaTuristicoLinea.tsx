import { Text, TextInput, TouchableOpacity, View } from 'react-native';
import type { ItemCarrito, Sistema } from '../types';
import { actividadTuristica, puedeUsarIvaTuristico } from '../utils/ivaTuristico';

export default function IvaTuristicoLinea({ item, sistema, fecha, establecimiento, onCambiar }: {
  item: ItemCarrito; sistema: Sistema | null; fecha: string; establecimiento?: string;
  onCambiar: (cambios: Partial<ItemCarrito>) => void;
}) {
  const actividad = actividadTuristica(item, sistema);
  if (!actividad) return null;
  const disponible = puedeUsarIvaTuristico(item, sistema, fecha, establecimiento);
  return <View style={{ paddingVertical: 8 }}>
    {actividad === 'transporte_aereo' && <><Text>Fecha del vuelo (AAAA-MM-DD)</Text><TextInput value={item.fechaServicioTuristico || ''} onChangeText={(fechaServicioTuristico) => onCambiar({ fechaServicioTuristico })} placeholder="2027-01-01" style={{ borderWidth: 1, borderColor: '#cbd5e1', padding: 8 }} /></>}
    {(disponible || item.ivaPorcentaje === 8) && <TouchableOpacity onPress={() => onCambiar({ ivaPorcentaje: item.ivaPorcentaje === 8 ? 15 : 8 })} disabled={!disponible && item.ivaPorcentaje !== 8} style={{ padding: 8, backgroundColor: '#eff6ff', borderRadius: 6 }}>
      <Text>{item.ivaPorcentaje === 8 ? 'IVA 8% turismo — cambiar a 15%' : 'Aplicar IVA 8% turismo'}</Text>
    </TouchableOpacity>}
    {item.ivaPorcentaje === 8 && !disponible && <Text style={{ color: '#b91c1c' }}>El 8% no está habilitado para esta fecha o establecimiento. Revise la tarifa antes de cobrar.</Text>}
  </View>;
}
