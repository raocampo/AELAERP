package expo.modules.aelaimpresorared

import android.util.Base64
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.net.InetSocketAddress
import java.net.Socket

/**
 * Envía bytes ESC/POS directo a una impresora de red (TCP, normalmente
 * puerto 9100) desde el celular, que está en la misma red del local.
 * Las AsyncFunction de Expo corren fuera del hilo principal, así que la
 * conexión de red no bloquea la interfaz.
 */
class AelaImpresoraRedModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("AelaImpresoraRed")

    AsyncFunction("enviar") { host: String, puerto: Int, datosBase64: String, timeoutMs: Int ->
      val datos = Base64.decode(datosBase64, Base64.DEFAULT)
      try {
        Socket().use { socket ->
          socket.connect(InetSocketAddress(host, puerto), timeoutMs)
          socket.soTimeout = timeoutMs
          val salida = socket.getOutputStream()
          salida.write(datos)
          salida.flush()
          // Dar tiempo a la impresora para procesar antes de cerrar.
          Thread.sleep(300)
        }
      } catch (e: Exception) {
        throw CodedException("ERR_IMPRESORA_RED", "No se pudo conectar con $host:$puerto (${e.message ?: e.javaClass.simpleName})", e)
      }
      true
    }
  }
}
