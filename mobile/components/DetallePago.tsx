/**
 * Detalle de una forma de pago (2026-12-22): con app financiera, qué app y el
 * código de la transacción; con transferencia/cheque, el N° de comprobante;
 * y la cuenta bancaria donde entra el dinero (app, transferencia, tarjeta).
 */
import { useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import api from '../services/api';
import {
  APPS_FINANCIERAS, categoriaFormaPago, pideReferencia, requiereBanco, type LineaPago,
} from '../utils/formasPago';

export interface CuentaBanco { id: number; nombre: string }

let cacheBancos: CuentaBanco[] | null = null;

/** Cuentas bancarias activas de la empresa (id y nombre). */
export function useCuentasBanco(): { cuentas: CuentaBanco[]; cargando: boolean } {
  const [cuentas, setCuentas] = useState<CuentaBanco[]>(cacheBancos || []);
  const [cargando, setCargando] = useState(!cacheBancos);
  useEffect(() => {
    let vivo = true;
    api.get('/bancos')
      .then((r) => {
        const lista: CuentaBanco[] = (r.data?.data || []).map((b: any) => ({ id: Number(b.id), nombre: String(b.nombre || '') }));
        cacheBancos = lista;
        if (vivo) setCuentas(lista);
      })
      .catch(() => { /* sin permiso o sin conexión: se avisa abajo */ })
      .finally(() => { if (vivo) setCargando(false); });
    return () => { vivo = false; };
  }, []);
  return { cuentas, cargando };
}

interface Props {
  linea: LineaPago;
  cuentas: CuentaBanco[];
  cargandoCuentas?: boolean;
  onChange: (cambios: Partial<LineaPago>) => void;
}

export default function DetallePago({ linea, cuentas, cargandoCuentas, onChange }: Props) {
  const categoria = categoriaFormaPago(linea.formaPago);
  const conBanco = requiereBanco(linea.formaPago);

  // Con una sola cuenta no hay nada que elegir.
  useEffect(() => {
    if (conBanco && !linea.bancoId && cuentas.length === 1) onChange({ bancoId: cuentas[0].id });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conBanco, cuentas.length, linea.bancoId]);

  if (categoria === 'EFECTIVO' || categoria === 'OTRO') return null;

  return (
    <View style={s.caja}>
      {categoria === 'APP' && (
        <>
          <Text style={s.lbl}>App con la que pagó</Text>
          <View style={s.fila}>
            {APPS_FINANCIERAS.map((a) => (
              <TouchableOpacity
                key={a.value}
                style={[s.chip, linea.app === a.value && s.chipActivo]}
                onPress={() => onChange({ app: a.value })}
              >
                <Text style={[s.chipTxt, linea.app === a.value && s.chipTxtActivo]}>{a.label}</Text>
              </TouchableOpacity>
            ))}
          </View>
          {linea.app === 'Otra' && (
            <TextInput
              style={s.input}
              value={linea.otraApp || ''}
              onChangeText={(v) => onChange({ otraApp: v })}
              placeholder="Nombre de la app"
              placeholderTextColor="#94a3b8"
            />
          )}
        </>
      )}

      {pideReferencia(linea.formaPago) && (
        <TextInput
          style={s.input}
          value={linea.referencia || ''}
          onChangeText={(v) => onChange({ referencia: v })}
          placeholder={
            categoria === 'APP' ? 'Código de la transacción (opcional)'
              : categoria === 'CHEQUE' ? 'N° de cheque y banco'
                : 'N° de comprobante (opcional)'
          }
          placeholderTextColor="#94a3b8"
          autoCapitalize="characters"
        />
      )}

      {conBanco && (
        <>
          <Text style={s.lbl}>Cuenta donde entra el dinero</Text>
          {cuentas.length > 0 ? (
            <View style={s.fila}>
              {cuentas.map((c) => (
                <TouchableOpacity
                  key={c.id}
                  style={[s.chip, linea.bancoId === c.id && s.chipActivo]}
                  onPress={() => onChange({ bancoId: c.id })}
                >
                  <Text style={[s.chipTxt, linea.bancoId === c.id && s.chipTxtActivo]}>{c.nombre}</Text>
                </TouchableOpacity>
              ))}
            </View>
          ) : (
            <Text style={s.aviso}>
              {cargandoCuentas
                ? 'Cargando cuentas bancarias…'
                : 'No hay cuentas bancarias registradas. Créelas en la web (Bancos) para cobrar con app, transferencia o tarjeta.'}
            </Text>
          )}
        </>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  caja: { marginTop: 8, gap: 6 },
  lbl: { fontSize: 12, fontWeight: '600', color: '#64748b', marginTop: 2 },
  fila: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 14, backgroundColor: '#f1f5f9', borderWidth: 1, borderColor: '#e2e8f0' },
  chipActivo: { backgroundColor: '#ecfdf5', borderColor: '#059669' },
  chipTxt: { fontSize: 13, color: '#475569', fontWeight: '600' },
  chipTxtActivo: { color: '#047857' },
  input: {
    borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9,
    fontSize: 14, color: '#1e293b', backgroundColor: '#fff',
  },
  aviso: { fontSize: 12, color: '#b45309', backgroundColor: '#fffbeb', borderRadius: 8, padding: 8 },
});
