package expo.modules.aelaterminal;

import android.content.Context;
import android.os.RemoteException;

import com.sunmi.peripheral.printer.InnerPrinterCallback;
import com.sunmi.peripheral.printer.InnerPrinterManager;
import com.sunmi.peripheral.printer.InnerResultCallback;
import com.sunmi.peripheral.printer.SunmiPrinterService;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/**
 * Impresora interna de terminales Sunmi (V2, V2s, T2, D2…) por el SDK
 * oficial com.sunmi:printerlibrary. En Java porque ICallback (padre de
 * InnerResultCallback) no es pública y Kotlin no permite sobrescribirla.
 *
 * Los bytes son el mismo ticket ESC/POS que arma el servidor
 * (POST /api/impresora/recibo/:tipo/:id/generar): sendRAWData los imprime tal cual.
 */
public final class SunmiImpresora {
  private static volatile SunmiPrinterService servicio;
  private static final Object candado = new Object();

  private SunmiImpresora() {}

  private static final InnerPrinterCallback enlace = new InnerPrinterCallback() {
    @Override
    protected void onConnected(SunmiPrinterService s) {
      servicio = s;
      synchronized (candado) { candado.notifyAll(); }
    }

    @Override
    protected void onDisconnected() {
      servicio = null;
    }
  };

  /** Conecta con el servicio de impresión (espera hasta timeoutMs). null si no es un Sunmi. */
  public static SunmiPrinterService conectar(Context contexto, long timeoutMs) throws Exception {
    if (servicio != null) return servicio;
    boolean ok = InnerPrinterManager.getInstance().bindService(contexto.getApplicationContext(), enlace);
    if (!ok) return null;
    synchronized (candado) {
      long fin = System.currentTimeMillis() + timeoutMs;
      while (servicio == null) {
        long resta = fin - System.currentTimeMillis();
        if (resta <= 0) break;
        candado.wait(resta);
      }
    }
    return servicio;
  }

  /** ¿Tiene impresora interna? (algunos Sunmi, como el L2, no la traen). */
  public static boolean disponible(Context contexto) {
    try {
      SunmiPrinterService s = conectar(contexto, 2500);
      return s != null && InnerPrinterManager.getInstance().hasPrinter(s);
    } catch (Exception e) {
      return false;
    }
  }

  /** Estado: 1 normal; 2-7 preparando, error, sin papel, sobrecalentada, tapa abierta… (doc. Sunmi). */
  public static int estado(Context contexto) throws Exception {
    SunmiPrinterService s = conectar(contexto, 2500);
    if (s == null) return -1;
    return s.updatePrinterState();
  }

  /** Ancho del papel: 1 = 58 mm, 2 = 80 mm (0 si no se sabe). */
  public static int papel(Context contexto) {
    try {
      SunmiPrinterService s = conectar(contexto, 2500);
      return s == null ? 0 : s.getPrinterPaper();
    } catch (Exception e) {
      return 0;
    }
  }

  /** Imprime los bytes ESC/POS y espera a que el servicio los acepte. */
  public static void imprimir(Context contexto, byte[] datos, long timeoutMs) throws Exception {
    SunmiPrinterService s = conectar(contexto, 3000);
    if (s == null) throw new IllegalStateException("Este equipo no tiene la impresora interna de Sunmi.");
    final CountDownLatch listo = new CountDownLatch(1);
    final String[] error = { null };
    s.sendRAWData(datos, new InnerResultCallback() {
      @Override public void onRunResult(boolean ok) throws RemoteException {
        if (!ok) error[0] = "La impresora rechazó el ticket.";
        listo.countDown();
      }
      @Override public void onReturnString(String r) throws RemoteException { listo.countDown(); }
      @Override public void onRaiseException(int codigo, String mensaje) throws RemoteException {
        error[0] = mensaje != null ? mensaje : ("Error de impresora " + codigo);
        listo.countDown();
      }
      @Override public void onPrintResult(int codigo, String mensaje) throws RemoteException {
        if (codigo != 0 && mensaje != null) error[0] = mensaje;
        listo.countDown();
      }
    });
    // Si el servicio no responde a tiempo, se asume enviado (algunos modelos no llaman el callback de RAW).
    listo.await(timeoutMs, TimeUnit.MILLISECONDS);
    if (error[0] != null) throw new IllegalStateException(error[0]);
  }
}
