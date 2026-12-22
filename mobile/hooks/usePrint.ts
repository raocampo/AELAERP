/**
 * usePrint — Impresión de recibos (en este orden):
 *
 * 0. En la propia terminal (2026-12-21), si en Configuración → Terminal se
 *    eligió la impresora interna Sunmi o una Bluetooth: el servidor arma el
 *    ticket al ancho de esa terminal y la app lo imprime ahí.
 * 1. Directo desde el celular a la impresora de red (misma WiFi):
 *    el servidor arma el ticket ESC/POS (…/generar) y la app lo envía por
 *    TCP con el módulo nativo aela-impresora-red. Incluye abrir el cajón.
 * 2. Por el servidor: POST /api/impresora/recibo/:tipo/:id. El servidor lo
 *    envía por el Agente de impresión del local si está conectado (o directo
 *    si la impresora tiene IP pública).
 * 3. PDF: descarga el recibo y abre el diálogo de compartir/imprimir del
 *    sistema operativo (expo-sharing).
 *
 * soloTermica (impresión automática al cobrar, 2026-12-22): intenta 0, 1 y 2
 * sin preguntar y nunca abre el PDF. Sin impresora configurada no hace nada;
 * si la impresora falla, avisa y el botón «Imprimir» queda para reintentar.
 */
import { useCallback, useState } from 'react';
import { Alert } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import api, { getToken } from '../services/api';
import { imprimirDirecto, obtenerConfigImpresora, puedeImprimirDirecto } from '../utils/impresoraRed';
import { imprimirEnTerminal, obtenerConfigTerminal, usaImpresoraDeTerminal } from '../utils/terminal';

const API_BASE = (process.env.EXPO_PUBLIC_API_URL || 'https://aelaerp-production.up.railway.app/api')
  .replace(/\/api$/, '');

/**
 * Descarga el recibo en PDF y abre el menú del sistema para compartirlo
 * (WhatsApp, correo…) o imprimirlo. Avisa si algo falla; no lanza.
 */
export async function compartirReciboPdf(id: number, tipo: 'nota_venta' | 'factura', titulo = 'Compartir recibo') {
  try {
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
    if (!(await Sharing.isAvailableAsync())) {
      Alert.alert('Sin soporte', 'Este dispositivo no puede compartir archivos');
      return;
    }
    await Sharing.shareAsync(result.uri, { mimeType: 'application/pdf', dialogTitle: titulo, UTI: 'com.adobe.pdf' });
  } catch (err: any) {
    Alert.alert('Error', err?.message || 'No se pudo preparar el recibo');
  }
}

export function usePrint() {
  const [imprimiendo, setImprimiendo] = useState(false);

  const imprimir = useCallback(async (
    id: number,
    tipo: 'nota_venta' | 'factura',
    opciones?: { silencioso?: boolean; soloTermica?: boolean },
  ) => {
    setImprimiendo(true);
    try {
      // ── Intento 0: impresora de la propia terminal (Sunmi / Bluetooth) ──
      const terminal = await obtenerConfigTerminal();
      if (usaImpresoraDeTerminal(terminal)) {
        try {
          await imprimirEnTerminal(terminal, `/impresora/recibo/${tipo}/${id}/generar`);
          if (!opciones?.silencioso) Alert.alert('Impreso', 'Recibo impreso en esta terminal.');
          return;
        } catch (errTerminal: any) {
          const seguir = opciones?.soloTermica ? true : await new Promise<boolean>((resolve) => {
            Alert.alert(
              'No se pudo imprimir en la terminal',
              `${errTerminal?.message || 'Error de impresora'}

¿Probar con la impresora de red o el PDF?`,
              [
                { text: 'Cancelar', onPress: () => resolve(false), style: 'cancel' },
                { text: 'Probar', onPress: () => resolve(true) },
              ],
            );
          });
          if (!seguir) return;
        }
      }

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
        if (opciones?.soloTermica) {
          if (errRed?.response?.status !== 400) {
            Alert.alert(
              'No se pudo imprimir el recibo',
              `${errRed?.response?.data?.mensaje || errRed.message}\n\nRevise la impresora y use «Imprimir» para reintentar.`,
            );
          }
          return;
        }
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

      // ── Intento 3: PDF por expo-sharing ────────────────────
      if (opciones?.soloTermica) return;
      await compartirReciboPdf(id, tipo);
    } catch (err: any) {
      Alert.alert('Error al imprimir', err.message || 'No se pudo procesar el recibo');
    } finally {
      setImprimiendo(false);
    }
  }, []);

  /** Abre el cajón de dinero sin imprimir recibo */
  const abrirCajon = useCallback(async () => {
    try {
      const terminal = await obtenerConfigTerminal();
      if (usaImpresoraDeTerminal(terminal)) {
        try { await imprimirEnTerminal(terminal, '/impresora/cajon/generar'); return; } catch { /* probar por la red */ }
      }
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
