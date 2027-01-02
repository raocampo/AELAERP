import { test, expect, vi } from 'vitest';
const bd = vi.hoisted(() => ({ ops: [], eliminar: vi.fn(), marcar: vi.fn(), encolar: vi.fn() }));
vi.mock('./offlineDB', () => ({
  encolarOperacion: bd.encolar,
  obtenerOperacionesPendientes: async () => [...bd.ops],
  eliminarOperacion: async (id) => { bd.eliminar(id); bd.ops = bd.ops.filter(o => o.id !== id); },
  marcarError: bd.marcar,
  contarPendientes: async () => bd.ops.length,
  listarOperaciones: async () => [...bd.ops],
  guardarEnCache: vi.fn(), leerDeCache: vi.fn(),
}));

test('402 pausa la cola sin perder la venta; al renovar se reenvía el mismo cuerpo', async () => {
  const storage = new Map();
  vi.stubGlobal('localStorage', { getItem: k => storage.get(k) || null, setItem: (k,v) => storage.set(k,v), removeItem: k => storage.delete(k) });
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('navigator', { onLine: true });
  try {
    const cuerpo = { idempotencyKey: 'venta-local-ci', detalles: [{ descripcion: 'Venta previa', cantidad: 1 }] };
    bd.ops = [{ id: 1, url: 'http://localhost:5600/api/facturas', method: 'POST', body: cuerpo, headers: {}, entidad: 'factura' }];
    const fetch = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ codigo: 'SOLO_LECTURA', accesoSuscripcion: { modo: 'lectura', fechaVencimiento: '2020-01-01T05:00Z' } }), { status: 402 })).mockResolvedValueOnce(new Response(JSON.stringify({ success: true, data: { id: 10 } }), { status: 201 }));
    vi.stubGlobal('fetch', fetch);
    const { procesarCola, guardarParaSincronizar } = await import('./syncQueue');
    const { publicarAcceso } = await import('./accesoSuscripcion');
    await procesarCola();
    expect(bd.ops).toHaveLength(1); expect(bd.eliminar).not.toHaveBeenCalled(); expect(bd.marcar).not.toHaveBeenCalled();
    expect((await guardarParaSincronizar('/facturas', { body: cuerpo })).ok).toBe(false);
    expect(bd.encolar).not.toHaveBeenCalled();
    publicarAcceso({ modo: 'normal', fechaVencimiento: '2030-01-01T05:00Z' });
    await procesarCola();
    expect(bd.ops).toHaveLength(0); expect(bd.eliminar).toHaveBeenCalledWith(1);
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual(cuerpo);
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual(cuerpo);
  } finally { vi.unstubAllGlobals(); }
});
