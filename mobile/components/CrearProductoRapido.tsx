import AccionEscritura from './AccionEscritura';
/**
 * CrearProductoRapido — ventana para crear un producto con el código leído
 * cuando no está en el catálogo (igual que la web: shared/CrearProductoRapido).
 * Al guardar devuelve el producto creado para agregarlo a la venta.
 */
import { useEffect, useState } from 'react';
import {
  ActivityIndicator, Alert, KeyboardAvoidingView, Modal, Platform, ScrollView,
  StyleSheet, Switch, Text, TextInput, TouchableOpacity, View,
} from 'react-native';
import api from '../services/api';
import { useAuth } from '../context/AuthContext';
import type { Producto } from '../types';

const TARIFAS_IVA = [0, 5, 15];

interface Props {
  codigo: string | null;
  onCreado: (producto: Producto) => void;
  onCerrar: () => void;
}

export default function CrearProductoRapido({ codigo, onCreado, onCerrar }: Props) {
  const { sistema } = useAuth();
  const [nombre, setNombre] = useState('');
  const [precio, setPrecio] = useState('');
  const [tarifaIva, setTarifaIva] = useState(15);
  const [inventariable, setInventariable] = useState(Boolean(sistema?.inventarioHabilitado));
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    if (codigo) { setNombre(''); setPrecio(''); setTarifaIva(15); setInventariable(Boolean(sistema?.inventarioHabilitado)); }
  }, [codigo, sistema?.inventarioHabilitado]);

  const guardar = async () => {
    const p = Number(String(precio).replace(',', '.'));
    if (!nombre.trim()) { Alert.alert('Falta el nombre', 'Escriba el nombre del producto.'); return; }
    if (!(p > 0)) { Alert.alert('Falta el precio', 'Indique el precio de venta.'); return; }
    setGuardando(true);
    try {
      const res = await api.post('/productos', {
        codigoPrincipal: String(codigo || '').trim().slice(0, 50),
        nombre: nombre.trim(),
        precioUnitario: p,
        costoUnitario: 0,
        tarifaIva,
        unidadMedida: 'UND',
        inventariable,
        stockActual: 0,
        stockMinimo: 0,
        activo: true,
      });
      onCreado(res.data?.data);
    } catch (err: any) {
      const status = err?.response?.status;
      const msg = err?.response?.data?.error || err?.response?.data?.mensaje;
      if (status === 403) Alert.alert('Sin permiso', 'Su usuario no puede crear productos. Pida a un administrador que lo cree.');
      else if (status === 409) Alert.alert('Código repetido', msg || 'Ese código ya existe en otro producto.');
      else Alert.alert('Error', msg || 'No se pudo crear el producto.');
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Modal visible={Boolean(codigo)} transparent animationType="fade" onRequestClose={onCerrar}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={s.fondo}>
        <View style={s.caja}>
          <ScrollView keyboardShouldPersistTaps="handled">
            <Text style={s.titulo}>Crear producto</Text>
            <Text style={s.aviso}>
              El código <Text style={s.negrita}>{codigo}</Text> no está en el catálogo. Complete los datos y se agregará a la venta.
            </Text>

            <Text style={s.label}>Nombre *</Text>
            <TextInput style={s.input} value={nombre} onChangeText={setNombre} placeholder="Ej: Agua 500 ml" placeholderTextColor="#94a3b8" autoFocus />

            <Text style={s.label}>Precio de venta (sin IVA) *</Text>
            <TextInput style={s.input} value={precio} onChangeText={setPrecio} placeholder="0.00" placeholderTextColor="#94a3b8" keyboardType="decimal-pad" />

            <Text style={s.label}>IVA</Text>
            <View style={s.fila}>
              {TARIFAS_IVA.map((t) => (
                <TouchableOpacity key={t} style={[s.chip, tarifaIva === t && s.chipActivo]} onPress={() => setTarifaIva(t)}>
                  <Text style={[s.chipTxt, tarifaIva === t && s.chipTxtActivo]}>{t}%</Text>
                </TouchableOpacity>
              ))}
            </View>

            {sistema?.inventarioHabilitado ? (
              <View style={[s.fila, { justifyContent: 'space-between', marginTop: 12 }]}>
                <Text style={s.label}>Controlar stock</Text>
                <Switch value={inventariable} onValueChange={setInventariable} />
              </View>
            ) : null}

            <View style={[s.fila, { marginTop: 18 }]}>
              <TouchableOpacity style={[s.boton, s.botonSec]} onPress={onCerrar} disabled={guardando}>
                <Text style={s.botonSecTxt}>Cancelar</Text>
              </TouchableOpacity>
              <AccionEscritura as={TouchableOpacity} style={s.boton} onPress={guardar} disabled={guardando}>
                {guardando ? <ActivityIndicator color="#fff" /> : <Text style={s.botonTxt}>Crear y agregar</Text>}
              </AccionEscritura>
            </View>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const s = StyleSheet.create({
  fondo: { flex: 1, backgroundColor: 'rgba(15,23,42,0.55)', justifyContent: 'center', padding: 18 },
  caja: { backgroundColor: '#fff', borderRadius: 14, padding: 18, maxHeight: '90%' },
  titulo: { fontSize: 18, fontWeight: '800', color: '#1e293b', marginBottom: 6 },
  aviso: { fontSize: 13, color: '#475569', marginBottom: 10 },
  negrita: { fontWeight: '700', color: '#1e293b' },
  label: { fontSize: 13, fontWeight: '600', color: '#475569', marginTop: 10, marginBottom: 4 },
  input: { borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 9, fontSize: 15, color: '#1e293b' },
  fila: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  chip: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 16, backgroundColor: '#f1f5f9', borderWidth: 1, borderColor: '#e2e8f0' },
  chipActivo: { backgroundColor: '#dbeafe', borderColor: '#93c5fd' },
  chipTxt: { color: '#475569', fontWeight: '600' },
  chipTxtActivo: { color: '#1e40af' },
  boton: { flex: 1, backgroundColor: '#1e40af', borderRadius: 10, paddingVertical: 12, alignItems: 'center' },
  botonTxt: { color: '#fff', fontWeight: '700', fontSize: 15 },
  botonSec: { backgroundColor: '#f1f5f9' },
  botonSecTxt: { color: '#475569', fontWeight: '700', fontSize: 15 },
});
