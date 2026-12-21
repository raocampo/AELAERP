# 2026-12-21 — Agente .exe, modo sin conexión, sucursales y terminales

## Pedido

Seguir con lo sugerido en el cierre del 20 de diciembre:

1. Agente de impresión como `.exe`.
2. Modo sin conexión en Compras y Caja.
3. Sucursales, fases 2 a 4.
4. App en terminales Sunmi, Zebra y PAX.

Antes de empezar se quitó una importación sin usar y se anotó que el CI del 20 quedó en verde (`875e428`).

## 1. Agente de impresión como `.exe` (Windows)

**Antes:** había que instalar Node.js, descargar dos archivos y ejecutar un comando.

**Ahora:** basta con un solo programa, `aela-agente-impresion.exe`. Lleva Node adentro gracias a la función *single executable application* de Node.

- **Primer uso:**
  - se abre con doble clic y pide la clave (se acepta la clave sola o el comando completo pegado);
  - la guarda en `aela-agente-config.json`, junto al `.exe`;
  - pregunta si debe **arrancar solo con Windows**. Si se responde que sí, crea `AELA Agente de impresion.cmd` en la carpeta Inicio del usuario. Se quita con `--quitar-inicio`.
- **Errores:** si la clave fue revocada o falta, el programa explica qué hacer y espera Enter antes de cerrar, para que el mensaje se pueda leer.
- **Opciones nuevas:** `--version`, `--inicio-windows` y `--quitar-inicio`. El agente pasa a la versión 1.1.0.
- **Armado:** `node scripts/agente-impresion/construir-exe.js [carpeta]`, en Windows. Deja el `.exe` en `dist-agente/`, que está en `.gitignore`.
- **Publicación automática:** `.github/workflows/agente-impresion.yml`.
  - Se ejecuta en `windows-latest` con Node 22 cada vez que cambia el agente, o a mano.
  - Prueba que `--version` coincida con la versión del script y que, sin clave, el programa termine con error.
  - Sube el `.exe` a la versión **`agente-impresion`** del repositorio.
  - Enlace fijo de descarga: `https://github.com/raocampo/AELAERP/releases/download/agente-impresion/aela-agente-impresion.exe`.
- **Pantalla** Configuración → Impresión → Agente:
  - los pasos ahora son descargar el `.exe`, copiar la clave y abrirlo;
  - el botón copia **solo la clave**;
  - el comando con Node queda como alternativa para Mac o Linux.

  La Ayuda se actualizó igual. El `.bat` anterior sigue disponible para quienes ya lo usan.
- **Firma digital:** el `.exe` no está firmado, así que Windows SmartScreen puede advertir «Windows protegió su PC». Se continúa con *Más información → Ejecutar de todas formas*, como lo explican la pantalla y la Ayuda. Firmarlo requiere un certificado de firma de código, que es pagado.
- **Pruebas:**
  - el `.exe` se armó en este equipo (86 MB) y se probó contra un servidor simulado: versión, aviso sin clave, configuración guardada junto al `.exe`, cabecera del tenant y detención con clave revocada;
  - en `backend/test/agenteImpresion.test.js` hay pruebas de `extraerClave` y del archivo de inicio con Windows.
