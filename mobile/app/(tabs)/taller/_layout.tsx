import { Stack } from 'expo-router';

export default function TallerLayout() {
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: '#1e40af' },
        headerTintColor: '#fff',
        headerTitleStyle: { fontWeight: '700' },
      }}
    >
      <Stack.Screen name="index" options={{ title: 'Taller' }} />
      <Stack.Screen name="[id]" options={{ title: 'Orden de servicio', headerBackTitle: 'Taller' }} />
      <Stack.Screen name="nueva" options={{ title: 'Recibir equipo', headerBackTitle: 'Taller' }} />
    </Stack>
  );
}
