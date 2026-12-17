/**
 * usePrint — Impresión de recibos (en este orden):
 *
 * 1. Directo desde el celular a la impresora de red (misma WiFi):
 *    el servidor arma el ticket ESC/POS (…/generar) y la app lo envía por
 *    TCP con el módulo nativo aela-impresora-red. Incluye abrir el cajón.
 * 2. Por el servidor: POST /api/impresora/recibo/:tipo/:id. El servidor lo
 *    envía por el Agente de impresión del local si está conectado (o directo
 *    si la impresora tiene IP pública).
 * 3. PDF: descarga el recibo y abre el diálogo de compartir/imprimir del
 *    sistema operativo (expo-sharing).
 */
import { useCallback, useState } from 'react';
import { Alert } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import api, { getToken } from '../services/api';
import { imprimirDirecto, obtenerConfigImpresora, puedeImprimirDirecto } from '../utils/impresoraRed';

const API_BASE = (process.env.EXPO_PUBLIC_API_URL || 'https://aelaerp-production.up.railway.app/api')
  .replace(/\/api$/, '');

export function usePrint() {
  const [imprimiendo, setImprimiendo] = useState(false);

  const imprimir = useCallback(async (
    id: number,
    tipo: 'nota_venta' | 'factura',
    opciones?: { silencioso?: boolean },
  ) => {
    setImprimiendo(true);
    try {
      // ── Intento 1: directo desde el celular a la impresora de red ──
      const cfg = await obtenerConfigImpresora();
      if (puedeImprimirDirecto(cfg)) {
        try {
          await imprimirDirecto(cfg, `/impresora/recibo/${tipo}/${id}/generar`);
          if (!opciones?.silencioso) Alert.alert('Impreso', 'Recibo enviado a la impresora térmica.');
          return;
        } catch {
          // Otra red o impresora apagada: probar por el servidor/agente.
        }
      }

      // ── Intento 2: por el servidor (Agente de impresión del local) ──
      try {
        const res = await api.post(`/impresora/recibo/${tipo}/${id}`);
        if (res.data?.success) {
          if (!opciones?.silencioso) {
            Alert.alert('Impreso', 'Recibo enviado a la impresora térmica.');
          }
          return;
        }
      } catch (errRed: any) {
        // 400 = impresora no configurada → ir a fallback sin avisar
        // 500 = error de red → avisar y ofrecer fallback
        if (errRed?.response?.status !== 400) {
          const continuar = await new Promise<boolean>((resolve) => {
            Alert.alert(
              'Error de impresora',
              `No se pudo imprimir en la impresora de red.\n${errRed?.response?.data?.mensaje || errRed.message}\n\n¿Compartir el PDF en su lugar?`,
              [
                { text: 'Cancelar', onPress: () => resolve(false), style: 'cancel' },
                { text: 'Compartir PDF', onPress: () => resolve(true) },
              ],
            );
          });
          if (!continuar) return;
        }
        // Si 400 (no configurada) → caer al PDF silenciosamente
      }

      // ── Intento 2: PDF por expo-sharing ────────────────────
      const token = await getToken();
      if (!token) { Alert.alert('Error', 'No hay sesión activa'); return; }

      const endpoint = tipo === 'nota_venta'
        ? `${API_BASE}/api/notas-venta/${id}/recibo`
        : `${API_BASE}/api/facturas/${id}/recibo`;

      const localUri = `${FileSystem.cacheDirectory}recibo-${tipo}-${id}.pdf`;

      const result = await FileSystem.downloadAsync(endpoint, localUri, {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (result.status !== 200) {
        Alert.alert('Error', 'No se pudo descargar el recibo del servidor');
        return;
      }

      const puedeCompartir = await Sharing.isAvailableAsync();
      if (!puedeCompartir) {
        Alert.alert('Sin soporte', 'Este dispositivo no puede compartir archivos');
        return;
      }

      await Sharing.shareAsync(result.uri, {
        mimeType: 'application/pdf',
        dialogTitle: 'Imprimir / Compartir recibo',
        UTI: 'com.adobe.pdf',
      });
    } catch (err: any) {
      Alert.alert('Error al imprimir', err.message || 'No se pudo procesar el recibo');
    } finally {
      setImprimiendo(false);
    }
  }, []);

  /** Abre el cajón de dinero sin imprimir recibo */
  const abrirCajon = useCallback(async () => {
    try {
      const cfg = await obtenerConfigImpresora();
      if (puedeImprimirDirecto(cfg)) {
        try { await imprimirDirecto(cfg, '/impresora/cajon/generar'); return; } catch { /* probar por el servidor */ }
      }
      await api.post('/impresora/cajon');
    } catch (err: any) {
      Alert.alert('Error', err.response?.data?.mensaje || 'No se pudo abrir el cajón');
    }
  }, []);

  return { imprimir, abrirCajon, imprimiendo };
}
