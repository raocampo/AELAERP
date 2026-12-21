package expo.modules.aelaterminal

import android.bluetooth.BluetoothManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.os.Bundle
import android.util.Base64
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.UUID

/**
 * Terminales POS Android (2026-12-21):
 *  - Impresora interna Sunmi (SunmiImpresora.java, SDK oficial).
 *  - Lector integrado: Sunmi (aviso com.sunmi.scanner.ACTION_DATA_CODE_RECEIVED)
 *    y Zebra (DataWedge con salida por Intent; el perfil «AELA» se crea con
 *    configurarDataWedge(), sin SDK). Cada código llega a JS como evento onCodigo.
 *  - Impresoras Bluetooth ESC/POS emparejadas (perfil serie SPP).
 *
 * PAX no está incluido: su impresora y lector necesitan el SDK propietario
 * del fabricante (NeptuneLite), que no es público.
 */
class AelaTerminalModule : Module() {
  private var receptor: BroadcastReceiver? = null

  private val contexto: Context
    get() = appContext.reactContext ?: throw CodedException("ERR_SIN_CONTEXTO", "La app no está lista", null)

  private fun accionDataWedge(): String = "${contexto.packageName}.SCAN"

  override fun definition() = ModuleDefinition {
    Name("AelaTerminal")

    Events("onCodigo")

    // ── Equipo ─────────────────────────────────────────────
    Function("info") {
      val fabricante = Build.MANUFACTURER ?: ""
      val marca = Build.BRAND ?: ""
      val texto = "$fabricante $marca".lowercase()
      mapOf(
        "fabricante" to fabricante,
        "marca" to marca,
        "modelo" to (Build.MODEL ?: ""),
        "android" to Build.VERSION.SDK_INT,
        "tipo" to when {
          texto.contains("sunmi") -> "sunmi"
          texto.contains("zebra") || texto.contains("symbol") -> "zebra"
          texto.contains("pax") -> "pax"
          else -> "otro"
        },
      )
    }

    // ── Sunmi: impresora interna ───────────────────────────
    AsyncFunction("sunmiDisponible") {
      SunmiImpresora.disponible(contexto)
    }

    AsyncFunction("sunmiEstado") {
      try {
        mapOf("estado" to SunmiImpresora.estado(contexto), "papel" to SunmiImpresora.papel(contexto))
      } catch (e: Exception) {
        mapOf("estado" to -1, "papel" to 0)
      }
    }

    AsyncFunction("imprimirSunmi") { datosBase64: String ->
      try {
        SunmiImpresora.imprimir(contexto, Base64.decode(datosBase64, Base64.DEFAULT), 8000)
      } catch (e: Exception) {
        throw CodedException("ERR_SUNMI", e.message ?: "No se pudo imprimir en la impresora interna", e)
      }
      true
    }

    // ── Zebra: perfil de DataWedge ─────────────────────────
    AsyncFunction("configurarDataWedge") {
      val app = Bundle().apply {
        putString("PACKAGE_NAME", contexto.packageName)
        putStringArray("ACTIVITY_LIST", arrayOf("*"))
      }
      val barcode = Bundle().apply {
        putString("PLUGIN_NAME", "BARCODE")
        putString("RESET_CONFIG", "true")
        putBundle("PARAM_LIST", Bundle().apply {
          putString("scanner_selection", "auto")
          putString("scanner_input_enabled", "true")
        })
      }
      val salidaIntent = Bundle().apply {
        putString("PLUGIN_NAME", "INTENT")
        putString("RESET_CONFIG", "true")
        putBundle("PARAM_LIST", Bundle().apply {
          putString("intent_output_enabled", "true")
          putString("intent_action", accionDataWedge())
          putString("intent_delivery", "2") // 2 = broadcast
        })
      }
      // Sin «teclado»: si no, el código se escribiría además en el campo con foco.
      val teclado = Bundle().apply {
        putString("PLUGIN_NAME", "KEYSTROKE")
        putString("RESET_CONFIG", "true")
        putBundle("PARAM_LIST", Bundle().apply { putString("keystroke_output_enabled", "false") })
      }
      val perfil = Bundle().apply {
        putString("PROFILE_NAME", "AELA")
        putString("PROFILE_ENABLED", "true")
        putString("CONFIG_MODE", "CREATE_IF_NOT_EXIST")
        putParcelableArray("APP_LIST", arrayOf(app))
        putParcelableArrayList("PLUGIN_CONFIG", arrayListOf(barcode, salidaIntent, teclado))
      }
      contexto.sendBroadcast(Intent("com.symbol.datawedge.api.ACTION").apply {
        putExtra("com.symbol.datawedge.api.SET_CONFIG", perfil)
      })
      true
    }

    // ── Lector integrado → evento onCodigo ────────────────
    OnStartObserving {
      if (receptor != null) return@OnStartObserving
      val r = object : BroadcastReceiver() {
        override fun onReceive(c: Context?, intent: Intent?) {
          if (intent == null) return
          val (codigo, origen) = when (intent.action) {
            ACCION_SUNMI -> Pair(intent.getStringExtra("data"), "sunmi")
            else -> Pair(intent.getStringExtra("com.symbol.datawedge.data_string"), "zebra")
          }
          if (!codigo.isNullOrBlank()) {
            sendEvent("onCodigo", mapOf(
              "codigo" to codigo,
              "origen" to origen,
              "tipo" to (intent.getStringExtra("com.symbol.datawedge.label_type") ?: ""),
            ))
          }
        }
      }
      val filtro = IntentFilter().apply {
        addAction(ACCION_SUNMI)
        addAction(accionDataWedge())
      }
      // Los avisos vienen de otras apps (servicio del lector): EXPORTED.
      if (Build.VERSION.SDK_INT >= 33) {
        contexto.registerReceiver(r, filtro, Context.RECEIVER_EXPORTED)
      } else {
        contexto.registerReceiver(r, filtro)
      }
      receptor = r
    }

    OnStopObserving {
      receptor?.let { runCatching { contexto.unregisterReceiver(it) } }
      receptor = null
    }

    // ── Impresoras Bluetooth ESC/POS ───────────────────────
    AsyncFunction("listarBluetooth") {
      val adaptador = (contexto.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter
        ?: throw CodedException("ERR_SIN_BLUETOOTH", "Este equipo no tiene Bluetooth", null)
      try {
        if (!adaptador.isEnabled) throw CodedException("ERR_BLUETOOTH_APAGADO", "Encienda el Bluetooth", null)
        adaptador.bondedDevices.map { d ->
          mapOf("nombre" to (d.name ?: d.address), "direccion" to d.address)
        }
      } catch (e: SecurityException) {
        throw CodedException("ERR_PERMISO_BLUETOOTH", "Falta el permiso de dispositivos cercanos (Bluetooth)", e)
      }
    }

    AsyncFunction("imprimirBluetooth") { direccion: String, datosBase64: String ->
      val adaptador = (contexto.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter
        ?: throw CodedException("ERR_SIN_BLUETOOTH", "Este equipo no tiene Bluetooth", null)
      val datos = Base64.decode(datosBase64, Base64.DEFAULT)
      try {
        val equipo = adaptador.getRemoteDevice(direccion)
        runCatching { adaptador.cancelDiscovery() }
        equipo.createRfcommSocketToServiceRecord(SPP).use { socket ->
          socket.connect()
          val salida = socket.outputStream
          // En partes: algunas impresoras pequeñas pierden datos con bloques grandes.
          var i = 0
          while (i < datos.size) {
            val fin = minOf(i + 512, datos.size)
            salida.write(datos, i, fin - i)
            salida.flush()
            i = fin
            Thread.sleep(20)
          }
          Thread.sleep(400)
        }
      } catch (e: SecurityException) {
        throw CodedException("ERR_PERMISO_BLUETOOTH", "Falta el permiso de dispositivos cercanos (Bluetooth)", e)
      } catch (e: Exception) {
        throw CodedException("ERR_IMPRESORA_BLUETOOTH", "No se pudo imprimir en la impresora Bluetooth (${e.message ?: e.javaClass.simpleName})", e)
      }
      true
    }
  }

  companion object {
    private const val ACCION_SUNMI = "com.sunmi.scanner.ACTION_DATA_CODE_RECEIVED"
    private val SPP: UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB")
  }
}
