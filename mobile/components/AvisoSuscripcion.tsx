import React, { useEffect } from 'react';
import { View, Text, TouchableOpacity, Linking, AppState } from 'react-native';
import { useAccesoSuscripcion } from '../services/accesoSuscripcion';
import api, { getTenantSlug } from '../services/api';

export default function AvisoSuscripcion() {
  const acceso = useAccesoSuscripcion();
  useEffect(() => {
    if (acceso.modo !== 'lectura') return;
    const refrescar = () => { api.get('/auth/perfil').catch(() => {}); };
    const timer = setInterval(refrescar, 30000);
    const sub = AppState.addEventListener('change', (estado) => { if (estado === 'active') refrescar(); });
    return () => { clearInterval(timer); sub.remove(); };
  }, [acceso.modo]);
  if (acceso.modo !== 'lectura') return null;
  const fecha = acceso.fechaVencimiento ? new Date(acceso.fechaVencimiento).toLocaleDateString('es-EC', { timeZone: 'America/Guayaquil' }) : 'sin fecha registrada';
  return <View accessibilityRole="alert" style={{ backgroundColor: '#fff3cd', padding: 12 }}>
    <Text style={{ color: '#503d00' }}>Cuenta vencida: solo lectura. Venció el {fecha}. Puede consultar y descargar sus documentos.</Text>
    <TouchableOpacity accessibilityRole="link" onPress={async () => { const slug = await getTenantSlug(); await Linking.openURL(`${process.env.EXPO_PUBLIC_WEB_URL || 'https://aela.corpsimtelec.com'}/suscripcion${slug ? `?tenant=${encodeURIComponent(slug)}` : ''}`); }}><Text style={{ color: '#174db8', fontWeight: 'bold', paddingTop: 6 }}>Renovar suscripción</Text></TouchableOpacity>
  </View>;
}
