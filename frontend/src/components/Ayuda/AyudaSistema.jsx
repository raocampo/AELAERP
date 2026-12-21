// ====================================
// AYUDA & DOCUMENTACIÓN — AELA ERP
// Guía SaaS / Multi-empresa y uso del sistema
// ====================================

import { useState } from 'react';
import { useAuth } from '../../context/useAuth';
import './AyudaSistema.css';

const SECCIONES = [
  {
    id: 'saas',
    icono: '🏢',
    titulo: 'Multiempresa y Admin Macro',
    contenido: (
      <div className="ayuda-contenido">
        <p>AELA ERP soporta <strong>Macro Empresa</strong>: una sola cuenta (ej. una empresa consultora o de servicios contables) puede gestionar varias empresas/sub-empresas independientes, cada una con sus propios datos, facturas, plan de cuentas y usuarios completamente aislados.</p>

        <h4>Crear una nueva empresa</h4>
        <ol>
          <li>Vaya a <strong>Administración → Empresas</strong> (solo visible para administradores).</li>
          <li>Haga clic en <strong>+ Nueva Empresa</strong>.</li>
          <li>Completa: <em>RUC, Razón Social, Nombre Comercial, Dirección, Plan, Tipo de contribuyente</em> (Persona Natural o Jurídica).</li>
          <li>Si es Persona Jurídica, complete opcionalmente <strong>Representante Legal</strong> y <strong>Contadora/Contador</strong> (esta última se identifica con <strong>RUC</strong>, no cédula).</li>
          <li>Marque <strong>Empresa matriz</strong> si es la empresa raíz, o seleccione su <strong>Empresa matriz</strong> si es una filial.</li>
          <li>Activa <strong>Crear configuración SRI</strong> si la empresa necesita facturación electrónica.</li>
          <li>Guarde. El sistema crea automáticamente la estructura de datos para esa empresa (plan de cuentas base, configuración del sistema).</li>
        </ol>

        <h4>Planes disponibles</h4>
        <table className="ayuda-tabla">
          <thead><tr><th>Plan</th><th>Facturación electrónica</th><th>Inventario</th><th>Contabilidad</th><th>RRHH</th></tr></thead>
          <tbody>
            <tr><td><strong>Lite</strong></td><td>❌</td><td>Básico</td><td>❌</td><td>❌</td></tr>
            <tr><td><strong>Medium</strong></td><td>✅</td><td>Completo</td><td>❌</td><td>✅</td></tr>
            <tr><td><strong>Pro / Full</strong></td><td>✅</td><td>Completo</td><td>✅</td><td>✅</td></tr>
          </tbody>
        </table>

        <h4>¿Quién es Admin Macro?</h4>
        <p>Un usuario cuyo <strong>rol base</strong> (el de su empresa de origen) es <strong>Administrador</strong> se convierte automáticamente en <strong>Admin Macro</strong>: ve TODAS las empresas activas de la cuenta, puede gestionar usuarios de cualquiera de ellas, y aparece marcado con el chip <strong>"Admin Macro"</strong> en la lista de usuarios de cada empresa (sin necesidad de estar asignado explícitamente a ella).</p>
        <p>Un usuario con rol base distinto (ej. Supervisor o Contador) que también tiene acceso a una empresa específica (asignado por un Admin Macro) solo verá botones de gestión en esa empresa puntual, no en las demás.</p>

        <h4>Cambiar de empresa activa</h4>
        <ol>
          <li>En el sidebar, bajo <strong>"Modo multiempresa"</strong>, haga clic en el nombre de la empresa activa.</li>
          <li>Seleccione la empresa a la que quiere cambiar. El sistema recarga con los datos, permisos y plan de cuentas de esa empresa.</li>
          <li>Todo lo que haga después (facturas, compras, asientos contables) queda registrado en la empresa activa, no en su empresa base.</li>
        </ol>

        <h4>Asignar usuarios a una empresa</h4>
        <ol>
          <li>En <strong>Administración → Empresas</strong>, expande la empresa.</li>
          <li>Use el panel <strong>"Usuarios de esta empresa"</strong> para vincular usuarios existentes (del pool de su empresa base) o crear nuevos.</li>
          <li>Asigne el rol que tendrá ese usuario específicamente en esa empresa (puede ser distinto a su rol base).</li>
        </ol>

        <div className="ayuda-nota">
          💡 <strong>Modo Mono-empresa:</strong> instalaciones simples (sin Macro Empresa) solo tienen una empresa activa y no muestran el selector del sidebar.
        </div>
      </div>
    ),
  },
  {
    id: 'usuarios',
    icono: '👥',
    titulo: 'Usuarios y roles',
    contenido: (
      <div className="ayuda-contenido">
        <p>Cada usuario tiene un <strong>rol</strong> que determina qué módulos puede usar. El administrador puede además otorgar <strong>permisos adicionales</strong> temporales fuera del rol.</p>

        <h4>Roles disponibles</h4>
        <table className="ayuda-tabla">
          <thead><tr><th>Rol</th><th>Acceso principal</th></tr></thead>
          <tbody>
            <tr><td><strong>Administrador</strong></td><td>Acceso completo a todo el sistema</td></tr>
            <tr><td><strong>Supervisor</strong></td><td>Ventas, compras, RRHH, facturación (sin configurar)</td></tr>
            <tr><td><strong>Contador</strong></td><td>Contabilidad, bancos, compras, tributario, RRHH</td></tr>
            <tr><td><strong>Asistente Contabilidad</strong></td><td>Contabilidad (vista), bancos, clientes, inventario</td></tr>
            <tr><td><strong>Facturador</strong></td><td>Facturas, caja, POS, clientes, productos</td></tr>
            <tr><td><strong>Secretaria</strong></td><td>Facturas (ver + emitir), caja, clientes, notas de venta</td></tr>
            <tr><td><strong>Operador</strong></td><td>POS, caja, notas de venta, clientes, inventario (solo ver)</td></tr>
          </tbody>
        </table>

        <h4>Permisos adicionales</h4>
        <p>Si un usuario necesita acceso temporal a un módulo fuera de su rol (por ejemplo, un operador que ayuda con compras), el administrador puede:</p>
        <ol>
          <li>Ir a <strong>Administración → Usuarios</strong>.</li>
          <li>Editar el usuario.</li>
          <li>En la sección <strong>🔑 Permisos adicionales</strong>, marcar los módulos que necesita.</li>
          <li>Guardar. El usuario verá esos módulos adicionales en su siguiente sesión.</li>
        </ol>

        <div className="ayuda-nota ayuda-nota-warning">
          ⚠️ Los permisos adicionales son de propósito temporal. Para cambios permanentes, considera cambiar el rol del usuario.
        </div>
      </div>
    ),
  },
  {
    id: 'inactividad',
    icono: '🔒',
    titulo: 'Cierre automático por inactividad',
    contenido: (
      <div className="ayuda-contenido">
        <p>El sistema cierra la sesión automáticamente si el usuario no realiza ninguna acción durante <strong>30 minutos</strong>.</p>

        <h4>¿Por qué sucede esto?</h4>
        <p>Es una medida de seguridad para proteger los datos de la empresa si el usuario se aleja de su estación de trabajo sin cerrar sesión manualmente.</p>

        <h4>¿Cómo funciona?</h4>
        <ul>
          <li>A los <strong>25 minutos</strong> de inactividad aparece una advertencia: <em>"Su sesión se cerrará en 5 minutos por inactividad."</em></li>
          <li>Cualquier movimiento del mouse, clic, tecla o scroll reinicia el contador.</li>
          <li>Al cerrarse, el sistema muestra el mensaje <strong>"Sesión cerrada por inactividad"</strong> y redirige al login.</li>
        </ul>

        <div className="ayuda-nota">
          💡 Si necesitas ajustar el tiempo de inactividad (por ejemplo, a 60 minutos), contáctanos para modificar la configuración del servidor.
        </div>
      </div>
    ),
  },
  {
    id: 'error-chunks',
    icono: '🔄',
    titulo: 'Error "Algo salió mal" al iniciar sesión',
    contenido: (
      <div className="ayuda-contenido">
        <p>Este error ocurre cuando hay una <strong>nueva versión del sistema disponible</strong> pero el navegador aún tiene en caché la versión anterior.</p>

        <h4>¿Por qué sucede?</h4>
        <p>Al publicar una actualización, los archivos de la aplicación cambian de nombre (hash). Si el navegador cargó partes de la versión vieja, puede intentar cargar archivos que ya no existen, causando el error.</p>

        <h4>Solución automática</h4>
        <p>El sistema ahora se auto-recupera: limpia la caché del navegador y recarga la página automáticamente cuando detecta este tipo de error.</p>

        <h4>Solución manual (si el error persiste)</h4>
        <ol>
          <li>Presiona <strong>Ctrl + Shift + R</strong> (Windows/Linux) o <strong>Cmd + Shift + R</strong> (Mac) para forzar recarga sin caché.</li>
          <li>O abra las herramientas del desarrollador → Aplicación → Almacenamiento → Limpiar datos del sitio.</li>
          <li>Vuelva a iniciar sesión.</li>
        </ol>
      </div>
    ),
  },
  {
    id: 'sri-config',
    icono: '📋',
    titulo: 'Configuración SRI y facturación electrónica',
    contenido: (
      <div className="ayuda-contenido">
        <p>Para emitir comprobantes electrónicos válidos ante el SRI de Ecuador, configure la empresa en <strong>Configuración → SRI</strong>.</p>

        <h4>Datos necesarios</h4>
        <ul>
          <li><strong>RUC</strong> de la empresa (13 dígitos)</li>
          <li><strong>Certificado P12</strong> del Banco Central del Ecuador o Security Data</li>
          <li><strong>Clave</strong> del certificado P12</li>
          <li><strong>Ambiente</strong>: Pruebas (1) o Producción (2)</li>
          <li><strong>Tipo de emisión</strong>: Normal (1)</li>
        </ul>

        <h4>Proceso de autorización</h4>
        <ol>
          <li>El sistema genera el XML del comprobante firmado con su certificado.</li>
          <li>Envía al web service del SRI (pruebas o producción).</li>
          <li>Recibe el número de autorización y lo guarda en el comprobante.</li>
          <li>Genera el RIDE (PDF) para entregar al cliente.</li>
        </ol>

        <div className="ayuda-nota">
          💡 Los certificados P12 tienen vigencia de 2 años. El sistema notificará cuando esté próximo a vencer.
        </div>
      </div>
    ),
  },
  {
    id: 'facturas',
    icono: '🧾',
    titulo: 'Emitir una factura electrónica',
    contenido: (
      <div className="ayuda-contenido">
        <h4>Pasos para emitir una factura</h4>
        <ol>
          <li>Vaya a <strong>Ventas → Facturas → + Nueva Factura</strong>.</li>
          <li>Busque el cliente por nombre, RUC o cédula. Si no existe, créelo en el momento.</li>
          <li>Agregue los productos/servicios: escriba el código o descripción y seleccione del listado.</li>
          <li>Ajuste cantidades, precios y descuentos si aplica.</li>
          <li>Seleccione la forma de pago (efectivo, tarjeta, transferencia, etc.).</li>
          <li>Haga clic en <strong>Firmar y enviar</strong>. El sistema envía al SRI y obtiene la autorización.</li>
          <li>El RIDE (PDF) se genera automáticamente. Puede enviarlo por email o imprimirlo.</li>
        </ol>
        <h4>Estados de la factura</h4>
        <table className="ayuda-tabla">
          <thead><tr><th>Estado</th><th>Significado</th></tr></thead>
          <tbody>
            <tr><td>🟡 Pendiente</td><td>Guardada sin enviar al SRI</td></tr>
            <tr><td>🔵 Enviada</td><td>Enviada al SRI, esperando autorización</td></tr>
            <tr><td>🟢 Autorizada</td><td>Autorizada por el SRI — tiene validez legal</td></tr>
            <tr><td>🔴 Rechazada</td><td>El SRI rechazó el comprobante — revise los datos</td></tr>
            <tr><td>⚫ Anulada con NC</td><td>Venta anulada con nota de crédito: la factura sigue vigente en el SRI y se declara junto con la NC</td></tr>
            <tr><td>⚠️ Anular en el SRI</td><td>Venta anulada en AELA; falta anularla en el portal del SRI y confirmarlo</td></tr>
            <tr><td>⚫ Anulada en el SRI</td><td>Anulada en el portal del SRI y confirmada en AELA</td></tr>
          </tbody>
        </table>
        <div className="ayuda-nota ayuda-nota-warning">
          ⚠️ Una vez autorizada por el SRI, una factura <strong>no se puede editar ni eliminar</strong>. Para corregirla debes emitir una Nota de Crédito.
        </div>

        <h4>Anulación de comprobantes y Notas de Crédito (reglas del SRI desde 2026)</h4>
        <p>El SRI reformó las normas de anulación de comprobantes electrónicos (Res. <strong>NAC-DGERCGC25-00000014</strong> y su reforma <strong>NAC-DGERCGC25-00000017</strong>). Hay dos mecanismos distintos y es importante no confundirlos:</p>
        <table className="ayuda-tabla">
          <thead><tr><th>Mecanismo</th><th>Dónde se hace</th><th>Plazo</th></tr></thead>
          <tbody>
            <tr>
              <td><strong>Anulación en línea</strong> (la factura deja de existir como venta)</td>
              <td>En el portal <strong>srienlinea.sri.gob.ec</strong>, con su clave del SRI. En AELA elige "Anularla en el portal del SRI" al anular y, después de hacerlo allí, pulsa <strong>"Confirmar anulación en el SRI"</strong> en el detalle de la factura.</td>
              <td>Hasta el día 7 del mes siguiente a la emisión (el siguiente día hábil si cae en fin de semana o feriado). Las facturas <strong>no</strong> requieren aceptación del cliente (sí las notas de crédito, notas de débito y retenciones).</td>
            </tr>
            <tr>
              <td><strong>Nota de Crédito</strong> (opción "Emitir Nota de Crédito" al anular, o botón "📝 Nota de Crédito")</td>
              <td>En AELA: genera y transmite el documento al SRI automáticamente</td>
              <td>Es la única vía después del día 7. La factura <strong>sigue vigente</strong> en el SRI: se declara en su mes y la NC se resta en el mes en que se emite.</td>
            </tr>
          </tbody>
        </table>
        <div className="ayuda-nota ayuda-nota-warning">
          🔒 <strong>Excepción "Consumidor Final":</strong> desde el 01-ene-2026, una factura emitida a <strong>Consumidor Final</strong> ya autorizada por el SRI <strong>no se puede anular ni tener Nota de Crédito</strong> (ni en línea ni en AELA) — es una restricción legal, no un error del sistema. AELA oculta esos botones automáticamente y muestra un aviso 🔒 en su lugar. Si de verdad hubo un error en una venta a consumidor final, contacta al SRI directamente.
        </div>
        <div className="ayuda-nota">
          💡 <strong>Fecha de emisión = fecha real de la venta:</strong> desde el 01-ene-2026 el SRI exige transmisión inmediata (ya no hay días de gracia). AELA no deja elegir una fecha de emisión con más de 3 días de atraso ni fechas futuras al crear una factura — ese margen solo cubre ventas del POS hechas sin internet que se sincronizan solas al volver la señal. Para contabilizar facturas de meses o años anteriores usa <strong>Ventas → Importar históricas</strong>, no la fecha de emisión de una factura nueva.
        </div>
      </div>
    ),
  },
  {
    id: 'sucursales-cajas',
    icono: '🏬',
    titulo: 'Sucursales, Puntos de Emisión y Cajas (multi-caja)',
    contenido: (
      <div className="ayuda-contenido">
        <p>Para negocios con más de un local, o con varias cajas registradoras en el mismo local. Tres niveles:</p>
        <table className="ayuda-tabla">
          <thead><tr><th>Nivel</th><th>Qué es</th></tr></thead>
          <tbody>
            <tr><td><strong>Sucursal</strong></td><td>Un local físico — el "establecimiento" del SRI (ej. Matriz, Sucursal Norte)</td></tr>
            <tr><td><strong>Punto de Emisión</strong></td><td>Una secuencia de numeración SRI dentro de una sucursal</td></tr>
            <tr><td><strong>Caja</strong></td><td>Una caja registradora física — varias cajas pueden compartir el mismo punto de emisión (misma numeración)</td></tr>
          </tbody>
        </table>

        <h4>Activar el módulo</h4>
        <ol>
          <li>Vaya a <strong>Configuración del Sistema → Ventas y caja</strong>.</li>
          <li>Active <strong>"Habilitar Sucursales y Puntos de Venta (multi-caja)"</strong>. Si su negocio tiene una sola caja, déjelo desactivado — no cambia nada en su flujo actual.</li>
        </ol>

        <h4>Crear sucursales, puntos de emisión y cajas</h4>
        <ol>
          <li>Vaya a <strong>Configuración → Sucursales y Puntos de Venta</strong> (aparece en el menú solo si activó el módulo).</li>
          <li>Cree una sucursal nueva con su nombre y código de establecimiento (ej. 002).</li>
          <li>Dentro de cada sucursal, agregue uno o más puntos de emisión.</li>
          <li>Dentro de cada punto de emisión, agregue tantas cajas como necesite (ej. "Caja 1", "Caja 2").</li>
        </ol>

        <p>Con más de una caja activa, aparece un selector <strong>"Caja:"</strong> en POS, Facturación, Guías de Remisión y Caja Diaria para elegir con cuál se está trabajando. Cada computador recuerda su caja.</p>

        <h4>Caja Diaria por caja</h4>
        <p>Con el módulo activo, <strong>cada caja tiene su propia Caja Diaria</strong>: su apertura, sus ventas, sus movimientos y su cierre. Las ventas en efectivo hechas en un computador se suman a la caja elegida en ese computador.</p>
        <ul>
          <li>En <strong>Caja Diaria → Todas las cajas</strong> se ven todas las cajas del día con lo vendido, el efectivo esperado y la diferencia al cerrar. Desde ahí el supervisor puede <strong>cerrar cualquier caja</strong> que quedó abierta.</li>
          <li>Si se activa el módulo a mitad del día, las ventas de la mañana quedan en la «Caja General» de ese día, que también aparece en Todas las cajas para cerrarla.</li>
          <li>El Dashboard suma el saldo de todas las cajas abiertas.</li>
        </ul>

        <h4>Stock por sucursal</h4>
        <p>Con Inventario y Sucursales activos, cada sucursal lleva su propio stock. <strong>Cada venta, compra o ajuste suma o descuenta en la sucursal de la caja donde se registra</strong> (la del selector «Caja:» de ese computador).</p>
        <ul>
          <li>El stock que ya tenía queda en la <strong>Matriz</strong>. La Matriz siempre tiene «el resto»: el total del producto menos lo que tienen las demás sucursales.</li>
          <li>En <strong>Productos → Por sucursal</strong> se ve cuánto hay de cada producto en cada sucursal, y el botón <strong>⇄ Transferir</strong> mueve mercadería de una sucursal a otra (el total de la empresa no cambia).</li>
          <li>Si no se permite stock negativo, no se puede vender en una sucursal más de lo que hay ahí, aunque otra sucursal tenga.</li>
          <li>Al anular una factura o una compra, el stock vuelve a la sucursal donde se registró, aunque se anule desde otra caja.</li>
          <li>En <strong>Registrar movimiento</strong> puede elegir la sucursal del ajuste; la lista de movimientos y el CSV muestran la sucursal.</li>
          <li>La app móvil todavía registra en la Matriz.</li>
        </ul>

        <h4>Reportes por sucursal</h4>
        <p>En <strong>Estadísticas → Ventas por sucursal y punto de venta</strong> elija un rango de fechas: verá lo vendido por cada sucursal (facturas y notas de venta, IVA, ticket promedio y su participación en el total). Pulse una sucursal para ver sus puntos de venta, y exporte a CSV. Con stock por sucursal también aparece el <strong>valor del inventario</strong> de cada sucursal al costo.</p>

        <div className="ayuda-nota">
          💡 La primera vez que uses el sistema, ya tienes automáticamente una sucursal "Matriz" con una "Caja General" — no hace falta crear nada manualmente si no necesitas más de una.
        </div>
        <div className="ayuda-nota ayuda-nota-warning">
          ⚠️ El código de establecimiento de una sucursal no se puede editar después de creada (afectaría la numeración SRI de documentos ya emitidos). Si se equivocó al crearla y todavía no tiene documentos, elimínela y créela de nuevo con el código correcto.
        </div>
      </div>
    ),
  },
  {
    id: 'configuracion-pestanas',
    icono: '⚙️',
    titulo: 'Configuración del Sistema — pestañas y Utilitarios',
    contenido: (
      <div className="ayuda-contenido">
        <p>La Configuración del Sistema está ordenada en pestañas. Haga clic en la que necesite y solo se mostrará esa información:</p>
        <table className="ayuda-tabla">
          <thead><tr><th>Pestaña</th><th>Qué contiene</th></tr></thead>
          <tbody>
            <tr><td><strong>General</strong></td><td>Plan contratado, modo de trabajo, correo de envío y resumen de la configuración.</td></tr>
            <tr><td><strong>Ventas y caja</strong></td><td>Caja diaria, punto de venta (POS) y sucursales.</td></tr>
            <tr><td><strong>Módulos</strong></td><td>Menú lateral con cada módulo y su estado (Activo/Inactivo): Módulos del plan (facturación, compras, contabilidad…), Equipos y Servicio Técnico, Mesas y Comandas, Agente Vendedor, Talento Humano y Compras de Importación. Al elegir uno, se muestra solo ese módulo a todo lo ancho. Equipos y Servicio Técnico tiene subpestañas: Funciones, Parámetros del taller y Textos impresos.</td></tr>
            <tr><td><strong>Inventario</strong></td><td>Control de inventario, ventas con stock negativo y prefijos de códigos.</td></tr>
            <tr><td><strong>Impresión</strong></td><td>Menú lateral: Impresora térmica (sin impresora, red o USB, papel y cajón), Recibo POS y kiosko, Impresora de cocina y Agente de impresión.</td></tr>
            <tr><td><strong>Utilitarios</strong></td><td>Menú lateral con el estado de cada utilitario. Descargas para el buen funcionamiento del sistema: el <strong>agente de impresión</strong>, con una guía por sistema (Windows: .exe; macOS y Linux: Node.js + el archivo .cjs, con los comandos listos para copiar), y la <strong>app AELA para Android</strong> (APK, con un código QR para descargarla apuntando la cámara del celular).</td></tr>
          </tbody>
        </table>
        <p>El botón <strong>Guardar configuración</strong> queda siempre visible al pie de la pantalla y guarda todo, también la impresora. Puede enlazar directamente una pestaña o un módulo: por ejemplo <code>/configuracion-sistema?seccion=utilitarios</code> o <code>?seccion=modulos&amp;modulo=equipos</code>.</p>
      </div>
    ),
  },
  {
    id: 'impresora-termica',
    icono: '🖨️',
    titulo: 'Impresora térmica — Red o USB',
    contenido: (
      <div className="ayuda-contenido">
        <p>El recibo principal del POS (PDF) ya se imprime con cualquier impresora instalada en su computador, sin configuración adicional. Esta sección es para una <strong>impresora térmica dedicada</strong> (tipo caja registradora) — etiquetas de productos con código de barras, ticket rápido sin diálogo de impresión, y el cajón de dinero.</p>

        <h4>Configurar</h4>
        <ol>
          <li>Vaya a <strong>Configuración del Sistema → Impresión</strong>.</li>
          <li>En "Impresora térmica", elija el modo de conexión:</li>
        </ol>
        <table className="ayuda-tabla">
          <thead><tr><th>Modo</th><th>Cuándo usarlo</th></tr></thead>
          <tbody>
            <tr><td><strong>Red (IP)</strong></td><td>Impresora térmica conectada a la misma red local, con IP fija</td></tr>
            <tr><td><strong>USB</strong></td><td>Impresora conectada por cable USB directo al computador que factura</td></tr>
          </tbody>
        </table>
        <ol start="3">
          <li>En modo Red: ingrese la IP y el puerto (9100 por defecto).</li>
          <li>En modo USB: haga clic en <strong>"Conectar impresora USB"</strong> — el navegador le pedirá elegir el dispositivo una sola vez, después lo recuerda solo.</li>
          <li>Usa <strong>"Probar impresión"</strong> para confirmar que funciona antes de usarla en una venta real.</li>
        </ol>

        <div className="ayuda-nota">
          💡 El modo USB solo funciona en Chrome, Edge u Opera (no Safari ni Firefox) — es una limitación de esos navegadores, no del sistema.
        </div>
        <div className="ayuda-nota ayuda-nota-warning">
          ⚠️ En Windows, si al conectar la impresora por USB el navegador no puede tomarla, es porque Windows ya le asignó su propio driver de impresora a ese puerto — contacta a soporte para reasignarlo.
        </div>

        <h4>Impresora de red desde cualquier equipo: Agente de impresión</h4>
        <p>AELA funciona en internet y no puede llegar directamente a una impresora con IP del local (por ejemplo 192.168.1.100). Para eso está el <strong>Agente de impresión</strong>: un programa pequeño que se instala en <strong>un</strong> computador del local que quede encendido. Desde ese momento cualquier computador, tablet o celular —en la web o en la app— imprime en la impresora de red.</p>
        <ol>
          <li>En <strong>Config Sistema → Impresión</strong>, en «Impresora térmica» elija <strong>Red (IP fija)</strong> y escriba la IP de la impresora (o active la impresora de cocina).</li>
          <li>En <strong>Config Sistema → Utilitarios</strong>, en <strong>Agente de impresión</strong>, descargue <strong>aela-agente-impresion.exe</strong> y guárdelo en una carpeta fija. No hay que instalar Node.js ni nada más.</li>
          <li>Pulse <strong>"Generar clave del agente"</strong> y copie la clave.</li>
          <li>Abra el programa con doble clic, pegue la clave y responda «S» para que arranque solo con Windows. Deje la ventana abierta (minimizada).</li>
          <li>Si Windows muestra «Windows protegió su PC»: <em>Más información → Ejecutar de todas formas</em> (el programa aún no tiene firma digital).</li>
          <li>En Mac o Linux se usa <code>aela-agente-impresion.cjs</code> con Node.js y el comando que aparece junto a la clave.</li>
        </ol>
        <div className="ayuda-nota">
          💡 En la app del celular no hace falta el agente si el celular está en la misma WiFi que la impresora: la app imprime directo. El agente cubre los demás casos (computadores, otra red).
        </div>

        <h4>Terminales POS Android (Sunmi, Zebra) e impresoras Bluetooth</h4>
        <p>Con la app AELA instalada (APK) en el equipo, abra <strong>Configuración → Terminal</strong>. Lo que elija ahí vale solo para ese equipo:</p>
        <ul>
          <li><strong>Interna Sunmi</strong>: los recibos salen por la impresora del propio terminal (V2, V2s, T2, D2…). Elija el ancho del papel (los de mano usan 58 mm) y pulse <em>Imprimir prueba</em>.</li>
          <li><strong>Bluetooth</strong>: primero empareje la impresora en los Ajustes de Bluetooth del teléfono; luego elíjala en la lista. Sirve para impresoras portátiles ESC/POS (por ejemplo, junto a un Zebra que no tiene impresora).</li>
          <li><strong>De la empresa</strong>: como antes, la impresora de red o el Agente de impresión.</li>
          <li><strong>Lector integrado</strong>: en Sunmi y Zebra el gatillo agrega el producto en POS, Factura, Pedidos y Comandas, sin abrir la cámara. En Zebra, al activarlo, AELA crea solo el perfil «AELA» de DataWedge.</li>
        </ul>
        <div className="ayuda-nota ayuda-nota-warning">
          ⚠️ PAX todavía no es compatible: su impresora y su lector necesitan el SDK propietario del fabricante, que se obtiene a través del distribuidor PAX. En un PAX la app funciona igual, imprimiendo por la impresora de red o el PDF.
        </div>
      </div>
    ),
  },
  {
    id: 'modo-offline',
    icono: '📴',
    titulo: 'Trabajar sin internet (POS, Compras y Caja Diaria)',
    contenido: (
      <div className="ayuda-contenido">
        <p>Si se corta el internet del negocio, puede seguir vendiendo desde el <strong>POS</strong> (Facturas y Notas de Venta) sin interrupción.</p>

        <h4>Qué pasa exactamente</h4>
        <ol>
          <li>Facturas normalmente, sin hacer nada especial.</li>
          <li>Si no hay conexión en ese momento, la venta se guarda en su propio computador/tablet con la fecha y hora reales — no se pierde.</li>
          <li>En vez del comprobante final, ve un aviso: <em>"Venta guardada en este dispositivo — se enviará al SRI cuando vuelva la conexión"</em>. Todavía no tiene número de factura, así que no se puede imprimir el ticket fiscal en ese momento.</li>
          <li>Puede seguir vendiendo normalmente — cada venta offline se va acumulando.</li>
          <li>Abajo de la pantalla aparece un aviso permanente con cuántas ventas están pendientes de sincronizar, y un botón <strong>"Sincronizar ahora"</strong>.</li>
          <li>En cuanto vuelve la señal, todas se envían solas al servidor y recién ahí obtienen su número real y la autorización del SRI.</li>
        </ol>

        <h4>Compras sin internet</h4>
        <ul>
          <li>Mientras hay internet, AELA guarda en el equipo una copia de sus <strong>proveedores y productos</strong> (se renueva cada hora al abrir Compras). Sin conexión, las búsquedas usan esa copia.</li>
          <li>Al guardar sin conexión la compra queda en el equipo y se envía sola al volver el internet; recién entonces se actualizan inventario, productos y caja.</li>
          <li>Leer el XML, consultar la autorización o buscar un RUC nuevo en el SRI sí necesitan conexión: sin internet, registre la compra a mano.</li>
          <li>Si la misma compra llegara dos veces, el servidor la reconoce (mismo proveedor y número de factura) y no la duplica.</li>
        </ul>

        <h4>Caja Diaria sin internet</h4>
        <ul>
          <li>Se muestran los últimos datos de la caja guardados en el equipo (de los últimos 7 días que se abrió esa caja).</li>
          <li>Puede registrar la <strong>apertura</strong> y <strong>movimientos manuales</strong>: se envían al volver el internet, con la fecha y la caja en que se registraron, y nunca se duplican.</li>
          <li>El <strong>cierre</strong> necesita conexión, porque el servidor suma todas las ventas del día.</li>
        </ul>

        <h4>Si algo no se pudo enviar</h4>
        <p>Arriba aparece un aviso en rojo. Pulse <strong>Revisar</strong>: verá cada operación con el motivo (por ejemplo, «La caja del día se encuentra cerrada»). Corrija la causa y pulse <strong>Reintentar</strong>, o <strong>Descartar</strong> si ya no corresponde. Si la sesión venció mientras no había internet, basta con volver a iniciar sesión: lo pendiente se envía solo.</p>

        <div className="ayuda-nota ayuda-nota-warning">
          ⚠️ Lo pendiente se guarda en <strong>ese</strong> navegador y equipo: no borre los datos del navegador ni cambie de equipo hasta que se sincronice.
        </div>
        <div className="ayuda-nota">
          💡 Ninguna factura electrónica puede quedar autorizada por el SRI sin internet — eso requiere de todos modos una conexión en tiempo real con el SRI. Lo que hace este modo es no perder la venta mientras tanto, y mandarla automáticamente apenas vuelva la señal.
        </div>
      </div>
    ),
  },
  {
    id: 'compras-gastos',
    icono: '🛒',
    titulo: 'Compras — Clasificación de gastos para el SRI',
    contenido: (
      <div className="ayuda-contenido">
        <p>Clasificar sus facturas de compra es importante para la <strong>declaración del IVA</strong> y el cálculo de <strong>gastos deducibles</strong> en la declaración anual del Impuesto a la Renta.</p>

        <h4>Categorías disponibles</h4>
        <table className="ayuda-tabla">
          <thead><tr><th>Categoría</th><th>¿Cuándo usarla?</th></tr></thead>
          <tbody>
            <tr><td>🏥 Salud</td><td>Medicamentos, consultas médicas, seguros de salud</td></tr>
            <tr><td>📚 Educación</td><td>Colegiaturas, útiles, cursos, internet educativo</td></tr>
            <tr><td>🍽 Alimentación</td><td>Supermercado, restaurantes, alimentos para el hogar</td></tr>
            <tr><td>🏠 Vivienda</td><td>Arriendo, servicios básicos, reparaciones del hogar</td></tr>
            <tr><td>👔 Vestimenta</td><td>Ropa, calzado, accesorios de vestir</td></tr>
            <tr><td>✈ Turismo</td><td>Hoteles, pasajes, agencias de viaje nacionales</td></tr>
            <tr><td>👤 Gastos Personales</td><td>Gastos personales deducibles para personas naturales (Form 107)</td></tr>
            <tr><td>💼 Gastos Profesionales</td><td>Gastos propios del ejercicio profesional o actividad empresarial</td></tr>
            <tr><td>📦 Otros deducibles</td><td>Cualquier otro gasto deducible no contemplado</td></tr>
          </tbody>
        </table>

        <h4>Cómo clasificar una compra</h4>
        <ol>
          <li>Al registrar una compra: campo <strong>"Tipo de gasto (deducción SRI)"</strong> en el formulario.</li>
          <li>En el listado de compras: clic en el ícono ✏ en la columna <strong>Tipo Gasto</strong> para clasificar sin abrir el detalle.</li>
          <li>Use el botón <strong>⚡ Auto-clasificar</strong> para que el sistema asigne categorías automáticamente basándose en el nombre del proveedor.</li>
        </ol>

        <h4>Reporte por clasificación</h4>
        <p>En <strong>Compras</strong>, debajo de los filtros, verá la tabla <strong>"Resumen por clasificación de gasto"</strong> con:</p>
        <ul>
          <li><strong>Base 0%</strong>: subtotal de compras sin IVA (tarifa 0%)</li>
          <li><strong>Base IVA</strong>: subtotal de compras con IVA (tarifa 15%)</li>
          <li><strong>IVA pagado</strong>: total de IVA en las compras visibles</li>
          <li><strong>Total</strong>: importe total incluyendo IVA</li>
        </ul>
        <p>Haga clic en <strong>📊 Descargar resumen CSV</strong> para exportar este reporte. Filtre primero por fecha o tipo de gasto para obtener el reporte que necesita para su declaración.</p>

        <div className="ayuda-nota">
          💡 Para la declaración del IVA (Form 104): use la columna <strong>Base IVA</strong> como "Compras gravadas" y la columna <strong>IVA pagado</strong> como "IVA en compras".
        </div>

        <h4>RUC vs. Cédula — cuáles compras cuentan para sus declaraciones</h4>
        <p>Una compra solo es deducible y genera crédito de IVA si el comprobante fue emitido a nombre del <strong>RUC</strong> de su empresa. Si un proveedor le facturó a una <strong>cédula personal</strong> en vez de su RUC, esa compra no es válida para declaraciones — el sistema la excluye automáticamente del F104/F101 y la marca con el badge <strong>"⚠️ A cédula"</strong> en el listado y en el detalle.</p>
        <p>Para compras importadas antes del 12 de julio de 2026, use el botón <strong>"🪪 Marcar RUC/Cédula"</strong> (junto a "Auto-clasificar") una sola vez — revisa el XML original de cada compra y las clasifica retroactivamente.</p>

        <h4>Revisión del contador en lote (aprobar todas las de un proveedor)</h4>
        <ol>
          <li>Escriba el <strong>RUC o el nombre del proveedor</strong> en el buscador (puede sumar fechas, tipo de gasto o el filtro <strong>Declaración</strong>).</li>
          <li>Arriba de la tabla verá cuántas facturas del filtro <strong>✅ cuentan</strong>, <strong>⏳ esperan el check</strong> y <strong>🚫 no cuentan</strong> (anuladas o gasto personal). Clic en cada contador para ver solo esas.</li>
          <li>Marque la casilla del encabezado para seleccionar la página y luego <strong>"Seleccionar las N facturas del filtro"</strong> para tomarlas todas, aunque estén en varias páginas.</li>
          <li>Elija la acción: <strong>✅ Aprobar para declaración</strong>, <strong>↩ Quitar aprobación</strong>, <strong>👤 Gasto personal</strong>, <strong>🏢 No es gasto personal</strong> o <strong>Clasificar</strong> por tipo de gasto.</li>
        </ol>
        <div className="ayuda-nota">
          💡 El check solo cambia las facturas a cédula (las emitidas al RUC ya cuentan) y nunca toca facturas anuladas. Cada acción en lote queda registrada en la auditoría. La columna <strong>Declaración</strong> muestra el estado de cada factura.
        </div>
      </div>
    ),
  },
  {
    id: 'asistente-ia',
    icono: '🤖',
    titulo: 'Asistente IA — consultar AELA desde Claude, ChatGPT o Cursor',
    contenido: (
      <div className="ayuda-contenido">
        <p>AELA se puede conectar con asistentes de inteligencia artificial compatibles con <strong>MCP</strong> (Model Context Protocol) para hacer preguntas en lenguaje natural: <em>“¿cuánto vendí este mes?”</em>, <em>“¿quién me debe más?”</em>, <em>“¿qué compras esperan el check del contador?”</em>.</p>
        <h4>Cómo conectarlo</h4>
        <ol>
          <li>Vaya a <strong>Configuración → 🤖 Asistente IA</strong> y cree una clave. Cópiela: solo se muestra una vez.</li>
          <li>Elija su asistente (Claude Code, Claude Desktop o Cursor/VS Code) y copie la configuración que le da la pantalla.</li>
          <li>Pregunte. El asistente consulta AELA por usted y le responde con los datos reales.</li>
        </ol>
        <h4>Qué puede consultar</h4>
        <ul>
          <li>Resumen de ventas del período (IVA, formas de cobro, notas de crédito, mejores clientes).</li>
          <li>Facturas y su estado en el SRI, con el error si fueron rechazadas, el envío por correo y el saldo.</li>
          <li>Clientes, cuentas por cobrar y estado de cuenta.</li>
          <li>Productos, precios, existencias y stock bajo.</li>
          <li>Compras del período y cuáles cuentan en la declaración o esperan el check del contador.</li>
        </ul>
        <h4>Acciones con confirmación (proformas, facturas, cobros y compras)</h4>
        <p>Si al crear la clave marcas <strong>"Permitir acciones con confirmación"</strong>, el asistente también puede:</p>
        <ul>
          <li><strong>Preparar proformas</strong> con productos del catálogo (por código, código de barras o nombre) o líneas libres. Quedan en borrador.</li>
          <li><strong>Registrar cobros</strong> de facturas (abono o total) en efectivo, transferencia o tarjeta, con su recibo y asiento contable.</li>
          <li><strong>Enviar proformas por correo</strong> con su PDF, al correo del cliente o a otro (también al momento de crearlas).</li>
          <li><strong>Aprobar compras para la declaración</strong> (check del contador) por proveedor o por fechas. Se aprueban exactamente las facturas del resumen que confirmaste.</li>
          <li><strong>Facturar una proforma</strong>: emite la <strong>factura electrónica real</strong> (se firma y se envía al SRI) con una forma de pago por el total: efectivo, transferencia, tarjeta de crédito o débito (indicando la cuenta bancaria) o a crédito con días de plazo. Antes de confirmar le muestra el ambiente del SRI (pruebas o <strong>producción</strong>), el cliente, los totales, el correo al que irá la factura y avisos de stock o de proforma vencida. Requiere los permisos de emitir facturas y de convertir proformas. No factura a consumidor final por más de $50, ni si falta stock (salvo que tenga permitido el stock negativo), ni si la proforma cambió después de preparar. Una factura autorizada en producción solo se anula con nota de crédito o en el portal del SRI.</li>
        </ul>
        <ol>
          <li>El asistente <strong>prepara</strong> la operación y le muestra el resumen (no crea nada todavía).</li>
          <li>Usted responde <strong>"sí"</strong> o pide cambios. El código de confirmación vence en 15 minutos.</li>
          <li>Al confirmar se ejecuta <strong>una sola vez</strong>, con las mismas reglas de AELA (saldo, permisos, contabilidad).</li>
        </ol>
        <p>Todo queda en <strong>Acciones del asistente</strong> (en la misma pantalla) y en la auditoría.</p>
        <div className="ayuda-nota">
          🔒 Por defecto la clave es de <strong>solo lectura</strong>. Aun con acciones, el asistente nunca emite ni anula facturas, y solo hace lo que tu rol permite en la empresa donde creaste la clave. Trata la clave como una contraseña y revócala desde la misma pantalla si ya no la usas (máximo 5 claves activas por usuario).
        </div>
      </div>
    ),
  },
  {
    id: 'lector-celular',
    icono: '📷',
    titulo: 'Leer códigos de barras con la cámara o el celular',
    contenido: (
      <div className="ayuda-contenido">
        <p>Además de la pistola lectora USB, AELA lee códigos de barras (EAN-13, EAN-8, UPC, Code 128, Code 39, ITF) y códigos QR de dos formas más, sin instalar nada:</p>

        <h4>1. Con la cámara del mismo equipo (botón 📷 Cámara)</h4>
        <p>Junto al campo de código de <strong>POS, Nueva factura, Nota de venta, Compras, Etiquetas y Toma física de activos</strong> está el botón <strong>📷 Cámara</strong>. Sirve en celulares, tablets y computadores con cámara web.</p>
        <ol>
          <li>Toque <strong>📷 Cámara</strong> y permita el uso de la cámara la primera vez.</li>
          <li>Coloque el código dentro del recuadro, a unos 15 cm. Suena un pitido y el producto se agrega.</li>
          <li>La cámara sigue abierta para leer el siguiente producto. Toque <strong>Terminar</strong> al acabar.</li>
        </ol>

        <h4>2. Su celular como lector del computador (botón 📱 Lector celular)</h4>
        <ol>
          <li>En el computador, toque <strong>📱 Lector celular</strong> (arriba, junto a Ayuda). Aparece un código QR.</li>
          <li>Abra la cámara del celular, apunte al QR y toque el enlace. Se abre el lector de AELA; no hace falta iniciar sesión.</li>
          <li>Toque <strong>Comenzar a escanear</strong>. Cada código que lea el celular aparece en la pantalla abierta del computador (POS, factura, compra, etiquetas…).</li>
          <li>El punto del botón se pone <strong>verde</strong> cuando el celular está conectado. Para terminar, use <strong>Desvincular</strong>.</li>
        </ol>
        <div className="ayuda-nota">
          📱 Con la <strong>app AELA</strong> instalada también puede usar <strong>Config → Usar como lector del computador</strong>: escanee el mismo QR y los códigos llegan igual. Además, en la app el botón de código de barras junto a cada buscador (POS, factura, pedido, comanda, inventario y nuevo producto) lee con la cámara del celular.
        </div>

        <h4>3. Ingresar productos nuevos con el lector</h4>
        <ol>
          <li>Abra <strong>Inventario → Productos</strong> en el computador (con el celular vinculado) y lea el código del artículo.</li>
          <li>Si el producto ya existe, se muestra en la lista. Si es nuevo, se abre <strong>Nuevo producto</strong> con el código cargado en el <strong>Código principal</strong>.</li>
          <li>Si lee un segundo código, va al <strong>Código auxiliar</strong>. Puede elegir el campo con los botones <em>Automático / Principal / Auxiliar</em> o tocando el campo. Cada campo tiene también su botón 📷.</li>
          <li>Si el código ya lo usa otro producto, el sistema le avisa antes de guardar.</li>
        </ol>
        <p>En POS, factura, nota de venta, compras y etiquetas, cuando se lee un código que no existe se abre ahí mismo la ventana <strong>Crear producto</strong> con el código ya cargado. Solo complete nombre, precio e IVA y toque <strong>Crear y agregar a la venta</strong> (o a la compra): el producto queda en el catálogo y se agrega a la venta sin volver a leerlo.</p>
        <div className="ayuda-nota">
          💡 El enlace del QR funciona solo para su usuario y caduca en 12 horas. Si alguien más lo vio, use <strong>Nuevo QR</strong>. En Etiquetas, leer el mismo producto varias veces suma una etiqueta por lectura.
        </div>
        <div className="ayuda-nota">
          ⚠️ Si la cámara no abre: revise el permiso en el candado de la barra de direcciones del navegador y cierre otras aplicaciones que la estén usando (videollamadas). Con poca luz, acérquese a una lámpara.
        </div>
      </div>
    ),
  },
  {
    id: 'pos',
    icono: '🛍️',
    titulo: 'POS — Punto de Venta',
    contenido: (
      <div className="ayuda-contenido">
        <p>El módulo POS permite realizar ventas rápidas desde una interfaz optimizada para caja.</p>
        <h4>Cómo usar el POS</h4>
        <ol>
          <li>Vaya a <strong>POS</strong> desde el menú lateral.</li>
          <li>Busque productos por código o descripción. Use el escáner si tiene uno conectado, el botón <strong>📷 Cámara</strong> o su celular como lector (<strong>📱 Lector celular</strong>).</li>
          <li>Ajuste cantidades con los botones +/- o editando el campo directamente.</li>
          <li>Seleccione el tipo de documento: <strong>Factura</strong> o <strong>Nota de Venta</strong>.</li>
          <li>Si necesita factura, ingrese el RUC/cédula del cliente. Para consumidor final déjelo en blanco.</li>
          <li>Seleccione la forma de pago y haga clic en <strong>Cobrar</strong>.</li>
          <li>El comprobante se envía al SRI automáticamente si está en modo Producción.</li>
        </ol>
        <div className="ayuda-nota">
          💡 El POS integra automáticamente el cobro con la Caja Diaria si está abierta.
        </div>
      </div>
    ),
  },
  {
    id: 'caja',
    icono: '💰',
    titulo: 'Caja Diaria',
    contenido: (
      <div className="ayuda-contenido">
        <p>La Caja Diaria registra todos los movimientos de efectivo del día.</p>
        <h4>Flujo diario</h4>
        <ol>
          <li><strong>Apertura:</strong> Al iniciar el día vaya a <strong>Ventas → Caja Diaria → Abrir Caja</strong>. Ingrese el monto inicial en efectivo.</li>
          <li><strong>Durante el día:</strong> Las ventas en efectivo del POS se registran automáticamente. Puede agregar ingresos o egresos manuales (pago de servicios, gastos menores, etc.).</li>
          <li><strong>Cierre:</strong> Al final del día haga clic en <strong>Cerrar Caja</strong>. El sistema muestra el resumen con el saldo calculado vs el saldo real contado.</li>
        </ol>
        <div className="ayuda-nota ayuda-nota-warning">
          ⚠️ Si el administrador configura "Cierre de caja obligatorio", no podrá emitir comprobantes al día siguiente sin cerrar la caja del día anterior.
        </div>
      </div>
    ),
  },
  {
    id: 'buzon-sri',
    icono: '📥',
    titulo: 'Buzón SRI — Importar facturas de compra',
    contenido: (
      <div className="ayuda-contenido">
        <p>El <strong>Buzón SRI</strong> le permite descargar y registrar automáticamente las facturas electrónicas que sus proveedores le han enviado al SRI.</p>

        <h4>¿Qué es el Buzón SRI?</h4>
        <p>Es el repositorio oficial del SRI donde se almacenan todos los comprobantes electrónicos emitidos a su RUC (facturas, liquidaciones de compra, notas de crédito de proveedores, etc.).</p>

        <h4>Cómo importar desde el Buzón SRI</h4>
        <ol>
          <li>Vaya a <strong>Compras → Buzón SRI</strong>.</li>
          <li>Seleccione el rango de fechas que desea importar.</li>
          <li>Haga clic en <strong>Descargar del SRI</strong>. El sistema consulta el servicio web del SRI con sus credenciales.</li>
          <li>Revise los comprobantes encontrados. Los nuevos aparecerán marcados como <em>Pendientes</em>.</li>
          <li>Haga clic en <strong>Importar seleccionados</strong> para registrarlos como compras en el sistema.</li>
        </ol>

        <h4>Opciones al importar</h4>
        <table className="ayuda-tabla">
          <thead><tr><th>Opción</th><th>Qué hace</th></tr></thead>
          <tbody>
            <tr><td>Registrar inventario</td><td>Crea entradas de inventario para cada producto inventariable de la factura</td></tr>
            <tr><td>Registrar en caja</td><td>Crea un egreso en la Caja Diaria abierta por el total de la compra</td></tr>
            <tr><td>Crear productos nuevos</td><td>Si un código de producto no existe, lo crea automáticamente en el catálogo</td></tr>
          </tbody>
        </table>

        <h4>Importación en lotes</h4>
        <p>Si tiene muchos comprobantes pendientes, el sistema los procesa en <strong>lotes automáticos</strong> para evitar tiempos de espera excesivos. Verá una barra de progreso durante el procesamiento.</p>

        <h4>Comprobantes duplicados</h4>
        <p>El sistema verifica la <strong>clave de acceso</strong> de cada comprobante antes de importar. Si ya fue registrado anteriormente, lo omitirá automáticamente para evitar duplicados.</p>

        <h4>Qué se importa además de facturas</h4>
        <p>El Buzón detecta el tipo de documento por su clave de acceso y lo registra en el módulo correcto: <strong>facturas y liquidaciones de compra</strong> → Compras, <strong>notas de crédito/débito recibidas</strong> y <strong>retenciones recibidas de sus clientes</strong> → visibles en la pestaña <strong>"Historial"</strong> del Buzón. Las facturas de compra generan además su <strong>asiento contable automático</strong>.</p>

        <div className="ayuda-nota ayuda-nota-warning">
          ⚠️ Para usar el Buzón SRI necesitas tener configuradas tus <strong>credenciales SRI</strong> en <em>Configuración → SRI</em> (RUC y clave del portal contribuyente).
        </div>

        <h4>Importar desde archivo XML o ZIP</h4>
        <p>También puede cargar comprobantes manualmente con las pestañas <strong>"Importar XML"</strong> (varios archivos sueltos) o <strong>"Importar ZIP"</strong> (un comprimido con varios XML). Útil si el proveedor le envió los archivos por correo, o si el documento es demasiado antiguo para la vía automática (ver nota abajo).</p>

        <div className="ayuda-nota ayuda-nota-warning">
          ⚠️ <strong>Documentos de más de un año:</strong> las pestañas <strong>"Importar TXT"</strong> y <strong>"Por claves de acceso"</strong> consultan el servicio en línea del SRI, que solo tiene disponibles los comprobantes <strong>recientes</strong>. Si necesita cargar facturas antiguas (por ejemplo, para corregir contabilidad de años anteriores), descargue los XML directamente desde <strong>srienlinea.sri.gob.ec</strong> y usa <strong>"Importar XML"</strong> o <strong>"Importar ZIP"</strong> — esa vía no depende de la fecha porque no vuelve a consultar al SRI.
        </div>
      </div>
    ),
  },
  {
    id: 'facturas-historicas',
    icono: '🗂️',
    titulo: 'Importar facturas históricas (contabilidad atrasada)',
    contenido: (
      <div className="ayuda-contenido">
        <p>Si necesita cargar facturas de <strong>ventas de años anteriores</strong> (por ejemplo, para poner al día la contabilidad de un cliente nuevo), use este módulo en vez de emitir facturas una por una.</p>

        <h4>Cómo importar</h4>
        <ol>
          <li>Vaya a <strong>Ventas → Importar históricas</strong>.</li>
          <li>Descargue la <strong>plantilla Excel</strong> desde el asistente.</li>
          <li>Llene una fila por factura: fecha, tipo y número de identificación del cliente, razón social, subtotales, IVA, y opcionalmente <em>número de autorización</em> o <em>número de factura</em> originales.</li>
          <li>Suba el archivo. El sistema muestra una <strong>vista previa</strong> con las filas válidas y los errores resaltados antes de importar nada.</li>
          <li>Confirme la importación.</li>
        </ol>

        <h4>Estados asignados automáticamente</h4>
        <table className="ayuda-tabla">
          <thead><tr><th>Estado</th><th>Cuándo se asigna</th></tr></thead>
          <tbody>
            <tr><td><strong>Autorizado</strong></td><td>Si la fila trae un número de autorización del SRI (49 dígitos)</td></tr>
            <tr><td><strong>Histórico</strong></td><td>Si no trae autorización — factura solo para registro contable, nunca se envía al SRI</td></tr>
          </tbody>
        </table>

        <div className="ayuda-nota">
          💡 Las facturas con estado <strong>Histórico</strong> aparecen con un badge azul en el listado de facturas, y sí se incluyen en las Declaraciones (F104).
        </div>

        <h4>Facturas emitidas fuera de AELA (en el sistema del SRI)</h4>
        <p>Si el negocio factura en <strong>Facturación del SRI</strong> (o en otro sistema) y solo usa AELA para la contabilidad, cargue esas ventas <strong>de cualquier fecha, incluso las de hoy</strong>, sin volver a emitirlas:</p>
        <ul>
          <li><strong>XML del SRI:</strong> en <em>Importar históricas → XML del SRI</em> suba los XML descargados de <em>srienlinea.sri.gob.ec</em> (varios archivos sueltos o un ZIP). Sirve el XML tal como lo baja el portal (con el sobre de autorización) o el XML simple del comprobante.</li>
          <li><strong>Claves de acceso:</strong> en <em>Claves de acceso</em> pegue las claves (49 dígitos) o cargue el <strong>.txt de «Comprobantes electrónicos emitidos»</strong> del portal; AELA descarga cada XML del SRI (hasta 200 por vez). El servicio del SRI solo tiene los comprobantes recientes; para los antiguos use los XML.</li>
          <li>Solo se aceptan <strong>facturas autorizadas emitidas con el RUC de la empresa</strong>; las repetidas se omiten. Quedan como <em>Autorizado</em> con su número y fecha de autorización, con el cliente y el asiento contable, y entran en el ATS y el F104. No se reenvían al SRI ni descuentan inventario.</li>
        </ul>
      </div>
    ),
  },
  {
    id: 'inventario',
    icono: '📦',
    titulo: 'Inventario — Control de stock',
    contenido: (
      <div className="ayuda-contenido">
        <p>El módulo de inventario lleva el <strong>control de entradas y salidas de stock</strong> de sus productos. Solo aplica a productos marcados como <em>Inventariables</em>.</p>

        <h4>¿Cómo se actualiza el inventario?</h4>
        <table className="ayuda-tabla">
          <thead><tr><th>Acción</th><th>Efecto en inventario</th></tr></thead>
          <tbody>
            <tr><td>Compra con "Registrar inventario" activo</td><td>Entrada: suma cantidad comprada al stock</td></tr>
            <tr><td>Registrar en inventario (compra existente)</td><td>Entrada manual desde el detalle de la compra</td></tr>
            <tr><td>Venta (factura o nota de venta)</td><td>Salida: resta cantidad vendida del stock</td></tr>
            <tr><td>POS</td><td>Salida automática al procesar el cobro</td></tr>
            <tr><td>Anular compra</td><td>Revierte las entradas de inventario asociadas</td></tr>
          </tbody>
        </table>

        <h4>Registrar inventario en una compra existente</h4>
        <ol>
          <li>Abra el <strong>Detalle de la compra</strong> que no tiene inventario registrado.</li>
          <li>Haga clic en <strong>📦 Registrar en inventario</strong> (visible cuando la compra no tiene movimientos).</li>
          <li>Opcionalmente seleccione un <strong>margen de utilidad</strong> para calcular el PVP de cada producto automáticamente.</li>
          <li>Confirme. El sistema creará las entradas de stock y actualizará el PVP si seleccionó un margen.</li>
        </ol>

        <h4>Producto escrito a mano en una venta</h4>
        <p>En el <strong>POS</strong>, <strong>Nueva factura</strong> y <strong>Nota de venta</strong>, una línea agregada a mano trae marcada la opción <strong>"Añadir al catálogo"</strong>: al emitir, se crea el producto (código, descripción, precio e IVA de la línea) para no volver a escribirlo. Si la línea no tiene código, AELA genera uno. Desmárcala para un cobro de una sola vez (por ejemplo, un flete). Con el inventario activo, el producto queda inventariable y la venta descuenta su stock; sin inventario, se guarda solo en el catálogo.</p>

        <h4>Productos inventariables</h4>
        <p>Para que un producto participe en el control de stock, debe estar marcado como <strong>Inventariable</strong> en el catálogo de productos. Vaya a <em>Productos → editar producto → activar "Es inventariable"</em>.</p>

        <h4>Stock mínimo y alertas</h4>
        <p>Puede configurar un <strong>stock mínimo</strong> por producto. Cuando el stock caiga por debajo de ese umbral, el producto aparecerá resaltado en los reportes de inventario.</p>

        <div className="ayuda-nota">
          💡 El historial completo de movimientos (quién hizo qué, cuándo y por qué referencia) está disponible en <strong>Inventario → Movimientos</strong>.
        </div>
      </div>
    ),
  },
  {
    id: 'equipos-servicio-tecnico',
    icono: '🔧',
    titulo: 'Equipos y Servicio Técnico (IMEI, garantías y taller)',
    contenido: (
      <div className="ayuda-contenido">
        <p>Módulo opcional para negocios que <strong>venden o reparan equipos</strong>: celulares, computadoras, impresoras, electrodomésticos. Viene <strong>apagado</strong>; se activa por empresa en <em>Configuración del sistema → Módulos → Equipos y Servicio Técnico</em>, igual que Mesas y Comandas. Si no se activa, no aparece en ningún menú.</p>

        <h4>1. Tipos de equipo</h4>
        <p>No hay que elegir un "rubro": un mismo negocio puede vender celulares, computadoras, impresoras y electrodomésticos. Al activar el módulo se crean solos cuatro tipos base (<em>Celulares y tablets</em> con IMEI, <em>Computadoras y laptops</em>, <em>Impresoras y electrodomésticos</em> y <em>Otros equipos</em>, con serie) y <strong>cada producto indica su tipo</strong> en Gestión de Productos. En <em>Equipos y Servicio Técnico → Tipos de equipo</em> puede ajustarlos o crear más desde una plantilla: qué identificadores se piden (IMEI 1, IMEI 2, serie…), qué características se registran (capacidad, color, RAM…) y los meses de garantía para equipos nuevos y usados. El IMEI se valida: 15 dígitos con su dígito verificador.</p>

        <h4>2. Equipos (IMEI / serie)</h4>
        <ul>
          <li>Cada unidad física tiene su ficha. <strong>Ningún IMEI o serie se puede repetir</strong>, tampoco el IMEI 2.</li>
          <li><strong>Stock propio:</strong> las unidades no se registran a mano en esta pantalla (sería repetir el producto). Entran desde <em>Compras</em> (botón <em>IMEI</em> de cada línea) o, para el stock que ya tiene, desde <em>Productos</em> (botón 📱 del producto): un IMEI o serie por renglón, hasta completar el stock.</li>
          <li><strong>Equipos de clientes:</strong> se registran solos al crear la orden de servicio.</li>
          <li><strong>Vendido:</strong> lo normal es vender con el IMEI en el POS, la factura o la nota de venta (ver el punto 3): la unidad queda vendida sola. <em>Cambiar estado → Vendido</em> en la ficha queda para casos especiales.</li>
          <li><strong>Cuadre con inventario:</strong> compara las unidades "En stock" de cada producto con su stock.</li>
          <li>Busque por IMEI o serie con el lector de código de barras o con la cámara (📷).</li>
          <li>El <strong>historial</strong> muestra todo lo que le pasó al equipo: ingreso, venta, entradas al taller, diagnósticos, entregas y notas.</li>
        </ul>

        <h4>3. IMEI en compras y ventas, con garantía en la factura</h4>
        <p>El <strong>Reglamento de Comprobantes de Venta (Art. 19 num. 2 y Art. 21 num. 1)</strong> exige que la factura y la nota de venta indiquen el <strong>número de serie</strong> de los bienes que lo tienen (el IMEI en los celulares). AELA lo pone en los <em>detalles adicionales</em> de cada ítem del comprobante electrónico (hasta 3 datos de 300 caracteres por ítem, según la ficha técnica del SRI).</p>
        <ol>
          <li><strong>Producto:</strong> en Gestión de Productos marque <em>"Se vende con IMEI / número de serie"</em> y elija el tipo de equipo.</li>
          <li><strong>Compra:</strong> en el detalle de la compra, cada línea de ese producto tiene el botón <em>IMEI 0/N</em>. Escanee o escriba un IMEI por renglón (dos IMEI del mismo equipo, en el mismo renglón separados por "/"). Cada unidad queda en stock con el costo de la compra.</li>
          <li><strong>Compras del buzón del SRI:</strong> las facturas importadas también piden sus IMEI, aunque la línea venga solo con el código del proveedor (AELA reconoce el producto por el código, el código auxiliar o el código recordado en <em>Ítems por revisar</em>). En <em>Equipos (IMEI / serie)</em> y en el <em>Buzón SRI</em> aparece un aviso con los equipos que faltan y el botón <em>Registrar IMEI</em>, para registrarlos sin abrir cada compra. Al asignar en <em>Ítems por revisar</em> un producto que se vende con IMEI, se abre la ventana para escanearlos en ese momento.</li>
          <li><strong>Venta:</strong> al agregar el producto en el POS, la factura o la nota de venta se abre la ventana de IMEI: escanéelo o márquelo en la lista. En el POS también puede <strong>escanear el IMEI directamente</strong> en el campo de código y se agrega el producto con ese IMEI. La cantidad de la línea es el número de IMEI elegidos.</li>
          <li><strong>En el comprobante</strong> cada ítem lleva: <em>IMEI</em> (o <em>Serie</em>), <em>Garantía</em> ("12 meses, hasta 18/12/2027") y, si no es nuevo, <em>Condición</em> ("Reacondicionado grado A" — la Ley de Defensa del Consumidor, Art. 12, pide indicarlo en la factura). En la Información Adicional va el texto de la garantía: quién la otorga, qué cubre y dónde se hace efectiva (Art. 11). El texto se edita en <em>Configuración del sistema → Módulos → Equipos</em>.</li>
          <li><strong>Al emitir</strong> la unidad queda <em>Vendida</em> al cliente, con fecha y garantía, y el documento enlazado en su historial. Un mismo IMEI no se puede vender dos veces (ni desde dos cajas a la vez).</li>
          <li><strong>Anular</strong> la factura o nota de venta devuelve la unidad a stock. Anular una compra da de baja sus unidades y libera los IMEI, salvo que alguna ya se haya vendido (entonces se bloquea).</li>
          <li><strong>Bajas de inventario por unidad:</strong> en <em>Inventario → Bajas de inventario</em>, al agregar un producto con IMEI se marcan (o se escanean) las unidades que salen; la cantidad sigue a las marcadas. Esas unidades quedan <em>De baja</em> con la baja enlazada en su historial y sus IMEI salen en el acta. Si se anula la baja, vuelven a stock. Si parte del stock aún no tiene IMEI registrado, esa parte puede salir sin marcar. Una unidad en stock ya no se da de baja desde su ficha: así el stock, el asiento y el acta cuadran.</li>
          <li><strong>Devolución parcial con nota de crédito:</strong> en la factura, <em>Emitir Nota de Crédito</em> permite bajar la cantidad de cada línea y marcar los IMEI que el cliente devuelve. Esos equipos vuelven a stock (sin cliente ni garantía), suman al inventario y su IMEI va en la nota de crédito («IMEI devuelto»). Si es solo un descuento, no marque ningún IMEI.</li>
        </ol>
        <div className="ayuda-nota">
          Sin el módulo activo, o en ventas sin equipos, el comprobante sale exactamente igual que antes.
        </div>

        <h4>4. Taller: órdenes de servicio</h4>
        <ol>
          <li><strong>Nueva orden de servicio — cliente:</strong> búsquelo por nombre, cédula o RUC; busque en sus clientes y en el catastro del SRI, para relacionarlo y no duplicarlo. Solo si no existe se abre la ventana para registrarlo (con su celular, para WhatsApp). Si luego se factura a otro nombre, eso se elige al cobrar.</li>
          <li><strong>Equipo sin número de serie:</strong> si la etiqueta se borró o el equipo nunca la tuvo, usa «El equipo no tiene número de serie» (o marca la casilla al registrarlo). AELA genera un <strong>código interno</strong> (SS-…) que sale en la orden. Con <strong>🏷️ Etiqueta</strong> (en la orden o en la ficha del equipo) se imprime una <strong>etiqueta adhesiva</strong> con ese código en código de barras (Code 128) y el nombre del negocio, en impresora de etiquetas (50×25, 60×40, 80×50 o 100×50 mm) o normal; se pega en el equipo y la próxima vez basta con leerla con la pistola o la cámara.</li>
          <li><strong>Marque «Clon (armado)» y modelo opcional:</strong> para computadoras armadas a mano elija la marca <em>Clon (armado)</em>; el modelo ya no es obligatorio en ningún equipo. En la orden impresa, WhatsApp, la página de consulta y el informe de garantía el equipo se muestra solo con su marca y modelo (sin el tipo, como «Computadoras y laptops»).</li>
          <li><strong>Equipo:</strong> busca por número de serie o IMEI (también con «Leer código», que usa la cámara para leer el código de barras de la etiqueta). Si ya vino antes o se lo vendimos, aparece con su historial y el <strong>tiempo de garantía que le queda</strong>; si no, se activan los campos: tipo, marca (lista), modelo y P/N (si ese P/N ya se registró, completa el modelo).</li>
          <li><strong>Trabajo:</strong> fecha y hora de recibido (ahora, editable), entrega estimada (hoy, 1, 2, 3 días, una semana u otra fecha, con hora), fallas comunes según el tipo (en <em>Mantenimiento</em>: preventivo o correctivo) más observaciones, accesorios, estado físico con <strong>fotos</strong>, clave o patrón y valor estimado. Imprime la <strong>orden</strong> (dos copias) para que el cliente firme: lleva los mismos datos que la orden de papel, con costo del servicio y del hardware y la nota de días de permanencia. <strong>Formato</strong> (en <em>Configuración del sistema → Módulos → Equipos</em>): por defecto una hoja A4 con las dos copias, cada una en media hoja (tamaño A5) con línea de corte; o «A5», cada copia en su propia hoja A5 horizontal (para impresoras cargadas con papel A5).</li>
          <li><strong>QR de consulta:</strong> la copia del cliente lleva un QR. Al escanearlo, el cliente ve en su celular, sin instalar nada ni iniciar sesión, en qué va su reparación (recibido, revisión, reparación, listo, entregado), el valor a pagar cuando está listo y hasta cuándo retirarlo, y puede imprimir o guardar en PDF su orden. La cédula y la serie salen ocultas en parte. Se activa o desactiva en <em>Configuración del sistema → Módulos → Equipos</em> («Consulta en línea»).</li>
          <li><strong>Orden por WhatsApp:</strong> al registrar la orden, «Enviar la orden por WhatsApp» arma el mensaje con todos los datos de la orden y el enlace de consulta; en el chat el enlace aparece con una imagen de vista previa («Su orden de servicio en línea») para que el cliente lo reconozca. Los demás avisos también llevan el enlace.</li>
          <li><strong>Fotos:</strong> desde el computador o con el celular: «Tomar fotos con el celular» muestra un QR; el celular abre una página para tomar las fotos (sin iniciar sesión, vale 2 horas) y aparecen solas en la orden.</li>
          <li><strong>Diagnóstico y presupuesto:</strong> el técnico registra el diagnóstico, el servicio (mano de obra) y los repuestos (de productos). <strong>Bodega</strong> entrega cada repuesto al técnico con «Entregar desde bodega»: sale del inventario en ese momento, ligado a la orden, al cliente y al técnico; si no se usa, «Devolver a bodega».</li>
          <li><strong>WhatsApp:</strong> «WhatsApp al cliente» arma el mensaje (recibido, hallazgo en la revisión, presupuesto, espera de repuesto, listo o libre) y lo abre en el WhatsApp de la empresa (WhatsApp Web o la aplicación). Cada aviso queda en el historial de la orden. El número de la empresa se configura en <em>Configuración del sistema → Módulos → Equipos</em> y sale en la orden impresa.</li>
          <li><strong>Garantía:</strong> «Consultar garantía» (en Órdenes de servicio) dice, por IMEI o serie, cuánto le queda, con qué factura se vendió y a qué proveedor se compró. En una orden de tipo Garantía, «Informe de garantía» imprime (o guarda en PDF) el informe para el importador o distribuidor, con las fotos.</li>
          <li><strong>Respuesta del cliente:</strong> registra quién aprobó o rechazó y por qué medio.</li>
          <li><strong>Reparación → Listo.</strong> El tablero muestra las órdenes por estado y avisa de equipos sin retirar.</li>
          <li><strong>Entrega:</strong> "Cobrar en el POS" lleva los ítems y el cliente al POS; al emitir la factura o nota de venta, la orden queda entregada y enlazada al documento. Los repuestos que no pasaron por bodega se descuentan del inventario como cualquier venta; los que entregó bodega ya se descontaron y no se descuentan otra vez. Las garantías, cortesías o equipos no reparados se entregan "sin cobro" con su motivo.</li>
        </ol>

        <h4>5. Trade-in: recibir un equipo usado como parte de pago</h4>
        <ol>
          <li>En <em>Equipos y Servicio Técnico → Trade-in (equipos usados)</em>, <strong>Nuevo trade-in</strong>: el cliente (con cédula o RUC, no consumidor final), el producto (debe venderse con IMEI / serie) y el IMEI o la serie del equipo.</li>
          <li><strong>Revisión:</strong> enciende, pantalla, batería, cámaras, biometría, audio, carga, botones, conectividad y <strong>cuenta liberada</strong> (iCloud / Google). Con la cuenta sin liberar no se puede recibir.</li>
          <li><strong>Verificación de robo:</strong> consulta el IMEI en la lista de equipos reportados (ARCOTEL / operadoras) y registra el resultado y la fuente. Un equipo <em>reportado</em> no se recibe.</li>
          <li><strong>Declaración de procedencia:</strong> el cliente declara que el equipo es suyo y de origen lícito. El texto se edita en <em>Configuración del sistema → Módulos → Equipos</em> y sale en el <strong>acta PDF</strong> que firma el cliente, con fotos del equipo.</li>
          <li><strong>Valor acordado:</strong> el equipo entra al stock como <em>Usado</em> (o pasa a reacondicionamiento) con ese valor como costo, y el cliente queda con un <strong>saldo a favor</strong> por el mismo valor (anticipo de cliente).</li>
          <li><strong>Al facturar</strong> (POS o Facturación) al mismo cliente aparece «Equipo recibido en trade-in»: aplica el saldo como forma de pago <em>Compensación de deudas</em> (código 15 del SRI) y el resto se cobra normal. No suma al efectivo de la caja. Si se anula la factura, el saldo vuelve al cliente.</li>
          <li><strong>Liquidación de compra:</strong> si el vendedor no tiene RUC, desde el trade-in se emite la liquidación de compra electrónica (plan Medium o Pro, con liquidaciones activas).</li>
          <li><strong>Anular un trade-in</strong> solo se puede si el saldo no se ha usado, no tiene liquidación vigente y el equipo sigue en stock sin costos de reacondicionamiento.</li>
        </ol>

        <h4>6. Reacondicionamiento</h4>
        <p>Desde la ficha de un equipo en stock, <strong>Reacondicionar</strong> lo pasa a <em>En reacondicionamiento</em> (no se puede vender). Agregue <strong>repuestos</strong> (salen del inventario a su costo) o <strong>servicios</strong> (mano de obra externa); todo suma al costo del equipo. Al terminar, elige el grado (A, B o C) y el equipo vuelve a stock como <em>Reacondicionado</em>.</p>
        <div className="ayuda-nota">
          ⚠️ El tratamiento tributario del trade-in (forma de pago 15, IVA 0 % en la liquidación de compra, cuentas contables) conviene revisarlo con tu contador antes de usarlo.
        </div>

        <h4>7. Mantenimiento preventivo</h4>
        <p>Al entregar una orden de tipo <strong>Mantenimiento</strong>, AELA agenda el siguiente dentro de los meses configurados (6 por defecto; 0 = no agendar). También se agenda o se quita en la ficha del equipo del cliente. En <em>Equipos y Servicio Técnico → Mantenimientos preventivos</em> están los vencidos y los próximos: «Recordar» abre WhatsApp con el recordatorio y queda registrado.</p>

        <h4>8. Reportes de equipos</h4>
        <p>En <em>Equipos y Servicio Técnico → Reportes de equipos</em>: unidades en stock por producto, condición y grado; antigüedad del stock; cuadre entre el stock del inventario y las unidades con IMEI/serie; margen por unidad vendida (precio de venta sin IVA menos el costo, que ya incluye el reacondicionamiento); garantías vigentes y por vencer; órdenes de servicio por estado y técnico con el tiempo promedio hasta «listo» y los equipos abandonados; y trade-ins del período. Todos se exportan a Excel y PDF.</p>

        <h4>9. El taller en la app del celular</h4>
        <p>La app tiene la pestaña <strong>Taller</strong> (con el módulo activo y permiso de servicio): el tablero de órdenes por estado y «Mis órdenes», la búsqueda por IMEI con la cámara, <strong>Recibir equipo</strong> y el detalle de cada orden. En el detalle se llama o se escribe por WhatsApp al cliente, se anota el diagnóstico y el presupuesto, se cambia el estado, se registra si el cliente aprobó y se <strong>toman fotos con la cámara</strong>. El técnico entra directo al taller. El cobro, la entrega, los anticipos y los repuestos con precio se hacen en la web o en el POS.</p>

        <h4>Roles</h4>
        <table className="ayuda-tabla">
          <thead><tr><th>Permiso</th><th>Quién lo tiene por defecto</th></tr></thead>
          <tbody>
            <tr><td>Recibir equipos</td><td>Administrador, supervisor, facturador, secretaria, operador, cajero</td></tr>
            <tr><td>Diagnosticar y reparar (ver la clave)</td><td>Administrador, supervisor y el nuevo rol <strong>Técnico</strong></td></tr>
            <tr><td>Entregar y anular órdenes</td><td>Administrador, supervisor, facturador, secretaria, cajero</td></tr>
            <tr><td>Recibir equipos en trade-in</td><td>Administrador, supervisor, facturador, secretaria</td></tr>
            <tr><td>Registrar stock y configurar tipos</td><td>Administrador y supervisor (stock también facturador y secretaria)</td></tr>
          </tbody>
        </table>

        <div className="ayuda-nota">
          🔒 La clave de desbloqueo se guarda <strong>cifrada</strong>, solo la ve quien tiene el permiso de técnico (cada consulta queda en el historial) y <strong>se borra al entregar</strong> el equipo.
        </div>
      </div>
    ),
  },
  {
    id: 'etiquetas-productos',
    icono: '🏷️',
    titulo: 'Etiquetas de Productos y regalos/combos en compras',
    contenido: (
      <div className="ayuda-contenido">
        <h4>Imprimir etiquetas con código de barras</h4>
        <ol>
          <li>Vaya a <strong>Inventario → Etiquetas de Productos</strong>.</li>
          <li>Busque el producto por código o nombre y agréguelo a la lista.</li>
          <li>Indique cuántas copias necesita de cada uno y el ancho de papel (58 o 80mm).</li>
          <li>Haga clic en <strong>Imprimir</strong> — usa la impresora térmica configurada (ver sección "Impresora térmica").</li>
        </ol>
        <p>El código de barras que se imprime es el <strong>código auxiliar</strong> del producto (o el código principal si no tiene auxiliar) — el mismo que reconoce el lector de código de barras en POS, Facturación y Compras.</p>

        <h4>Regalos y combos de proveedor en compras</h4>
        <p>Algunos proveedores facturan ítems de regalo a $0.00 con un código derivado del producto real (ej. producto <code>1043664</code> → regalo <code>P-1043664</code>). Al registrar la compra, el sistema los reconoce automáticamente y suma la cantidad al producto real en vez de crear un producto nuevo — así el catálogo no se llena de productos huérfanos.</p>
        <ol>
          <li>Los prefijos reconocidos por defecto son <code>P-</code>, <code>M-</code>, <code>OBQ-</code>, <code>COMBO-</code>, <code>REGALO-</code>, <code>BONI-</code> — configurables en <strong>Configuración del Sistema → Inventario</strong>.</li>
          <li>Si un ítem a $0.00 no coincide con ningún producto conocido, queda en <strong>Compras → Obsequios pendientes</strong> para asignarlo manualmente.</li>
        </ol>
      </div>
    ),
  },
  {
    id: 'utilidades',
    icono: '📊',
    titulo: 'Tabla de Utilidades — Márgenes de ganancia',
    contenido: (
      <div className="ayuda-contenido">
        <p>La <strong>Tabla de Utilidades</strong> define los márgenes de ganancia que usa para calcular el Precio de Venta al Público (PVP) de sus productos a partir del costo de compra.</p>

        <h4>Fórmula</h4>
        <div style={{ background: '#f1f5f9', borderRadius: '.5rem', padding: '.6rem 1rem', fontFamily: 'monospace', marginBottom: '.75rem' }}>
          PVP = Costo × (1 + % Utilidad ÷ 100)
        </div>
        <p>Ejemplo: Si el costo es <strong>$80</strong> y su margen es <strong>25%</strong>, el PVP será <strong>$100</strong>.</p>

        <h4>Dónde configurarla</h4>
        <p>Vaya a <strong>Configuración → Tabla de Utilidades</strong>. Desde allí puede crear, editar y eliminar márgenes. Puede tener múltiples márgenes para distintas categorías de productos.</p>

        <h4>Cómo se usa al importar compras</h4>
        <ol>
          <li>Importe o registre una factura de compra.</li>
          <li>En el <strong>Detalle de la compra</strong>, haga clic en <strong>📦 Registrar en inventario</strong>.</li>
          <li>En el modal, seleccione el margen de utilidad que aplica.</li>
          <li>El sistema calculará el PVP de cada producto y lo actualizará en el catálogo.</li>
        </ol>

        <table className="ayuda-tabla">
          <thead><tr><th>Margen</th><th>Costo</th><th>PVP resultante</th></tr></thead>
          <tbody>
            <tr><td>10%</td><td>$100</td><td>$110.00</td></tr>
            <tr><td>25%</td><td>$100</td><td>$125.00</td></tr>
            <tr><td>50%</td><td>$100</td><td>$150.00</td></tr>
            <tr><td>100%</td><td>$100</td><td>$200.00</td></tr>
          </tbody>
        </table>

        <div className="ayuda-nota">
          💡 Puedes crear márgenes por categoría: <em>General (30%), Electrónica (20%), Alimentos (15%)</em>, etc. Selecciona el más adecuado al importar cada compra.
        </div>
      </div>
    ),
  },
  {
    id: 'plan-cuentas',
    icono: '📑',
    titulo: 'Plan de Cuentas — instalación e importación',
    contenido: (
      <div className="ayuda-contenido">
        <p>El Plan de Cuentas es la base de toda la contabilidad: cada asiento automático (facturas, compras, costo de ventas) necesita cuentas ya creadas para poder registrarse.</p>

        <h4>Si su plan de cuentas está vacío</h4>
        <p>Vaya a <strong>Contabilidad → Plan de Cuentas</strong>. El sistema detecta que no tiene cuentas y le ofrece dos opciones:</p>
        <ul>
          <li><strong>Plan AELA base</strong> — catálogo estándar simplificado, listo para empezar rápido.</li>
          <li><strong>Plan NIIF Supercias</strong> — las 308 cuentas del Catálogo Único de Cuentas oficial de la Superintendencia de Compañías del Ecuador, para empresas que deben reportar bajo NIIF.</li>
        </ul>

        <h4>Importar su propio plan desde Excel</h4>
        <ol>
          <li>En la tarjeta <strong>"Importar plan de cuentas desde Excel"</strong>, descargue la plantilla o arrastre su propio archivo.</li>
          <li>El sistema detecta automáticamente la fila de encabezados aunque su archivo tenga un título arriba, y reconoce formatos de otros sistemas contables (columnas como <code>Cod</code>, <code>Parent</code>, <code>Esdetalle</code>) convirtiéndolos al formato de AELA.</li>
          <li>Revise la vista previa: filas válidas vs. con error. Si todas fallan, el sistema le muestra qué columnas detectó en su archivo para que compares con las esperadas.</li>
          <li>Confirme la importación.</li>
        </ol>

        <h4>Reemplazar el plan completo</h4>
        <p>Si su plan de cuentas ya tiene cuentas pero sin movimientos contables aún, puede <strong>reemplazarlo por completo</strong> al importar (marca la opción correspondiente): el sistema elimina las cuentas que no estén en su Excel, respetando las que ya tienen movimientos (esas nunca se eliminan, quedan reportadas aparte).</p>

        <div className="ayuda-nota ayuda-nota-warning">
          ⚠️ Si tu empresa ya tiene asientos contables registrados, el sistema restringe el reemplazo completo — solo permite agregar cuentas nuevas o eliminar cuentas sin movimientos, para no romper la contabilidad ya generada.
        </div>
      </div>
    ),
  },
  {
    id: 'libro-mayor',
    icono: '📖',
    titulo: 'Libro Diario y Libro Mayor',
    contenido: (
      <div className="ayuda-contenido">
        <p>Vaya a <strong>Contabilidad → Libro Diario</strong> para ver todos los asientos contables en orden cronológico, o <strong>Contabilidad → Libro Mayor</strong> para ver el movimiento acumulado de una cuenta específica.</p>

        <h4>Consultar el mayor de una cuenta</h4>
        <ol>
          <li>En "Consulta de libro mayor", escriba parte del código o del nombre de la cuenta (ej. <em>"reten"</em>) en el buscador — se filtra mientras escribe, no hace falta el código exacto.</li>
          <li>Elija un rango de fechas si quiere acotar el período (opcional).</li>
          <li>Haga clic en <strong>Consultar</strong> para ver el detalle en pantalla, o <strong>PDF Servidor</strong> para descargarlo con el encabezado de su empresa.</li>
        </ol>
        <p>También puede ejecutar la <strong>Mayorización por lote</strong> para ver de un vistazo el resumen (movimientos, debe, haber, saldo) de todas las cuentas con movimiento en el período.</p>

        <div className="ayuda-nota">
          💡 Cuando una cuenta tiene muchos movimientos, tanto la tabla en pantalla como el listado de mayorización se muestran paginados (50 registros por página) para que sigan siendo manejables.
        </div>
      </div>
    ),
  },
  {
    id: 'config-contable',
    icono: '⚙️',
    titulo: 'Configuración contable — a qué cuenta se contabilizan compras y ventas',
    contenido: (
      <div className="ayuda-contenido">
        <p>Por defecto, el sistema contabiliza automáticamente cada compra y el costo de cada venta en cuentas genéricas predefinidas. Si su contador prefiere usar cuentas propias del Plan de Cuentas de la empresa, puede configurarlas.</p>

        <h4>Cómo configurarlo</h4>
        <ol>
          <li>Vaya a <strong>Contabilidad → Plan de Cuentas</strong>.</li>
          <li>Primero cree (si no existe) la cuenta que quiere usar — por ejemplo, una cuenta de gasto específica como <em>"Gastos de Oficina"</em>.</li>
          <li>En la tarjeta <strong>"Configuración de asientos automáticos — Compras y Ventas"</strong>, seleccione esa cuenta en el campo correspondiente.</li>
          <li>Guarde. Desde ese momento, todas las compras (manuales y las importadas por el Buzón SRI) y el costo de las ventas se contabilizan en las cuentas que eligió.</li>
        </ol>

        <h4>Qué se puede configurar</h4>
        <table className="ayuda-tabla">
          <thead><tr><th>Campo</th><th>Se usa para</th></tr></thead>
          <tbody>
            <tr><td>Gasto por compra</td><td>Ítems de compra no inventariables (servicios, suministros, etc.)</td></tr>
            <tr><td>Inventario</td><td>Ítems de compra inventariables, y la salida por costo de venta</td></tr>
            <tr><td>IVA crédito tributario compras</td><td>El IVA pagado en las compras</td></tr>
            <tr><td>Cuentas por pagar proveedores</td><td>Contrapartida cuando la compra queda pendiente de pago</td></tr>
            <tr><td>Caja/Bancos</td><td>Contrapartida cuando la compra se paga de contado</td></tr>
            <tr><td>Costo de ventas</td><td>El costo de la mercadería vendida en cada factura</td></tr>
          </tbody>
        </table>

        <div className="ayuda-nota">
          💡 Si dejas un campo sin elegir, el sistema sigue usando la cuenta genérica de siempre — no necesitas configurar todo de una vez.
        </div>
      </div>
    ),
  },
  {
    id: 'bancos',
    icono: '🏦',
    titulo: 'Bancos — cuentas bancarias, movimientos y cheques',
    contenido: (
      <div className="ayuda-contenido">
        <p>El módulo de Bancos (disponible en planes Medium y Pro) lleva el registro de sus cuentas bancarias, sus movimientos y los cheques emitidos.</p>

        <h4>Crear una cuenta bancaria</h4>
        <ol>
          <li>Vaya a <strong>Contabilidad → Bancos → + Nueva Cuenta</strong>.</li>
          <li>Complete nombre descriptivo, institución bancaria, tipo (Corriente/Ahorros), número de cuenta y saldo inicial.</li>
          <li><strong>Vincule la cuenta contable:</strong> seleccione en el campo "Cuenta contable" la cuenta de su Plan de Cuentas que representa este banco (debe estar creada primero en Contabilidad → Plan de Cuentas, tipo Activo).</li>
        </ol>

        <div className="ayuda-nota ayuda-nota-warning">
          ⚠️ Si no vinculas la cuenta contable, la tarjeta de la cuenta bancaria muestra una advertencia "Sin cuenta contable vinculada". Puedes editarla en cualquier momento para agregarla.
        </div>

        <h4>Movimientos y cheques</h4>
        <ul>
          <li><strong>Movimientos / Libro Mayor:</strong> registra depósitos, retiros, transferencias, notas de débito/crédito bancarias. Muestra el saldo acumulado.</li>
          <li><strong>Cheques:</strong> emite cheques asociados a un proveedor, con seguimiento de estado (Pendiente, Cobrado, Anulado, Protestado).</li>
        </ul>
      </div>
    ),
  },
  {
    id: 'cxc-cxp',
    icono: '💳',
    titulo: 'Cuentas por Cobrar y por Pagar',
    contenido: (
      <div className="ayuda-contenido">
        <p>Llevan el control de qué facturas de venta y compras aún no se han cobrado/pagado, y de los abonos parciales o totales que va registrando.</p>

        <h4>¿Se alimenta solo, o hay que crear algo?</h4>
        <p>La pestaña <strong>"Vigentes"</strong> se alimenta automáticamente: cualquier factura de venta autorizada (o compra no anulada) con saldo pendiente aparece ahí sola, sin que tenga que crear nada manualmente. El saldo se calcula al vuelo: <em>total de la factura/compra − suma de cobros/pagos registrados</em>.</p>
        <p>Lo único que registra manualmente es el <strong>momento en que efectivamente le pagan (o usted paga)</strong>:</p>
        <ol>
          <li>Vaya a <strong>Contabilidad → Cuentas por Cobrar</strong> (o <strong>Cuentas por Pagar</strong>).</li>
          <li>En la pestaña <strong>Vigentes</strong>, busque la factura/compra y haga clic en <strong>Registrar cobro</strong> (o <strong>Registrar pago</strong>).</li>
          <li>Ingrese el monto (puede ser parcial), fecha, método de pago y banco si aplica.</li>
          <li>Al guardar, el sistema genera el asiento contable automáticamente y recalcula el saldo. Si queda en $0, la factura pasa a la pestaña <strong>Canceladas</strong>.</li>
        </ol>
        <p>Si se equivocó al registrar un cobro/pago, vaya a <strong>Historial</strong> y use <strong>Anular</strong> — la factura vuelve a Vigentes con su saldo correcto y se genera el asiento de reverso.</p>

        <h4>Recibo de cobro imprimible</h4>
        <p>Al registrar un cobro en Cuentas por Cobrar, el recibo en PDF se abre automáticamente en una pestaña nueva. También puede volver a generarlo cuando quiera con el botón <strong>"🧾 Recibo"</strong> en cada fila de <strong>Historial de cobros</strong> — incluye los datos de su empresa, el cliente, la factura, la forma de pago y el saldo pendiente actualizado.</p>

        <h4>Cheques recibidos y tarjetas de crédito</h4>
        <p>Dentro de Cuentas por Cobrar hay una pestaña <strong>Cheques</strong> para darle seguimiento a cheques de clientes (número, banco, estado: Pendiente/Depositado/Protestado/Anulado). Dentro de Cuentas por Pagar hay una pestaña <strong>Tarjetas de crédito</strong> para registrar cargos y pagos de las tarjetas corporativas, con su propio libro de movimientos.</p>

        <h4>Reportes</h4>
        <p>La pestaña <strong>Reportes</strong> incluye <strong>antigüedad de saldos</strong> (0-30, 31-60, 61-90, 91+ días) y <strong>estado de cuenta</strong> por cliente/proveedor.</p>

        <div className="ayuda-nota">
          💡 Disponible en planes Medium y Pro. Requiere el permiso <code>cxc.ver</code>/<code>cxc.gestionar</code> (o <code>cxp.*</code>) asignado a tu rol o como permiso adicional.
        </div>
      </div>
    ),
  },
  {
    id: 'caja-chica',
    icono: '🪙',
    titulo: 'Caja Chica',
    contenido: (
      <div className="ayuda-contenido">
        <p>Distinta de la <strong>Caja Diaria</strong> (que registra las ventas del POS): la Caja Chica es un fondo fijo para gastos menores de oficina (papelería, taxis, cafetería, etc.), con su propio ciclo de reposición.</p>
        <h4>Flujo</h4>
        <ol>
          <li>Cree la caja chica con un <strong>monto fijo inicial</strong> (ej. $100) y su cuenta contable asociada.</li>
          <li>Registra <strong>vales de gasto</strong> a medida que se usa el efectivo, cada uno con su comprobante de respaldo.</li>
          <li>Cuando el efectivo disponible baja, haga una <strong>reposición</strong>: el sistema calcula cuánto hay que reponer para volver al monto fijo, y genera el asiento contable de todos los gastos acumulados desde la última reposición.</li>
          <li>Si necesita aumentar o disminuir el fondo fijo permanentemente, use <strong>Incrementar</strong>/<strong>Disminuir</strong> en vez de una reposición normal.</li>
          <li>Al cerrar definitivamente una caja chica, use <strong>Liquidar</strong>.</li>
        </ol>
        <div className="ayuda-nota">
          💡 Cada vale de gasto se contabiliza individualmente al momento de la reposición — no antes — para reflejar el gasto real solo cuando se confirma.
        </div>
      </div>
    ),
  },
  {
    id: 'retenciones-recibidas',
    icono: '📄',
    titulo: 'Retenciones Recibidas — comprobantes que le emiten sus clientes',
    contenido: (
      <div className="ayuda-contenido">
        <p>Cuando un cliente que es <strong>agente de retención</strong> (contribuyente especial, entidad pública, sociedad obligada a llevar contabilidad, etc.) le paga una factura, está obligado a retenerte un porcentaje de Renta y/o IVA y entregarte un <strong>comprobante de retención</strong> en vez de pagarte ese monto en efectivo — porque ese dinero lo remite él directamente al SRI a su nombre.</p>

        <h4>Cómo llegan al sistema</h4>
        <p>No se crean manualmente: se importan automáticamente junto con el resto de documentos desde <strong>Compras → Buzón SRI</strong> (el Buzón detecta que es un comprobante tipo 07 dirigido a su RUC y lo guarda aquí). Revíselas en <strong>Tributario → Retenciones recibidas</strong>.</p>

        <h4>¿Para qué sirven además de tenerlas archivadas?</h4>
        <p>El monto de <strong>IVA</strong> retenido en estos comprobantes es un <strong>crédito a su favor</strong> que reduce el IVA que debe pagar en su declaración mensual (Formulario 104) — ver la sección <strong>"Declaraciones Tributarias"</strong> más abajo. El monto de <strong>Renta</strong> retenido es un anticipo de su Impuesto a la Renta anual.</p>

        <div className="ayuda-nota ayuda-nota-warning">
          ⚠️ No confundir con <strong>Retenciones (emitidas)</strong> en el menú Compras: esas son las que TÚ le retienes a TUS proveedores, y se declaran aparte en el Formulario 103 — no reducen tu propio IVA a pagar.
        </div>

        <h4>Si ve montos en $0.00</h4>
        <p>Los comprobantes de retención del SRI existen en dos formatos (schema v1.0.0 y v2.0.0) según el sistema que use cada agente de retención. Si importó comprobantes antes del 12 de julio de 2026 y aparecen en $0.00, use el botón <strong>"🔄 Recalcular totales"</strong> en la parte superior de la pantalla — vuelve a leer el XML ya guardado de cada uno y corrige los montos y la fecha sin necesidad de volver a descargarlos del Buzón SRI.</p>
      </div>
    ),
  },
  {
    id: 'notas-credito-recibidas',
    icono: '↩️',
    titulo: 'Notas de Crédito recibidas de proveedores',
    contenido: (
      <div className="ayuda-contenido">
        <p>Cuando un proveedor le emite una Nota de Crédito (por una devolución o un ajuste sobre una compra), se descarga automáticamente por el Buzón SRI junto con las demás compras.</p>
        <p>El sistema la aplica automáticamente en todos los lugares donde corresponde:</p>
        <ul>
          <li><strong>Reportes Tributarios y F104:</strong> se resta del crédito fiscal de IVA del mes.</li>
          <li><strong>ATS:</strong> aparece en el detalle de compras con tipo de comprobante "04".</li>
          <li><strong>Cuentas por Pagar:</strong> se descuenta del saldo pendiente de la compra que modifica (si el sistema encuentra la compra original por proveedor + número de factura).</li>
          <li><strong>Contabilidad:</strong> genera su propio asiento, separando la base y el IVA correctamente.</li>
        </ul>
        <div className="ayuda-nota">
          💡 No genera reversa de inventario automáticamente — si la nota de crédito corresponde a una devolución física de mercadería, ajusta el stock manualmente.
        </div>
      </div>
    ),
  },
  {
    id: 'declaraciones',
    icono: '🧮',
    titulo: 'Declaraciones Tributarias — F104, F103, F101',
    contenido: (
      <div className="ayuda-contenido">
        <p>En <strong>Tributario → Declaraciones</strong> el sistema arma, por período, un resumen de los datos que necesita para llenar los formularios del SRI. <strong>No reemplaza el DIMM</strong> ni presenta la declaración — es una ayuda para no tener que sumar todo manualmente.</p>

        <h4>F104 — IVA Mensual</h4>
        <p>La lógica es: <code>IVA a pagar = IVA cobrado en ventas − IVA crédito fiscal en compras − IVA que sus clientes le retuvieron − crédito tributario arrastrado del mes anterior</code>.</p>
        <ul>
          <li><strong>IVA cobrado en ventas:</strong> suma del IVA de sus facturas del mes (netas de notas de crédito).</li>
          <li><strong>IVA crédito fiscal:</strong> suma del IVA de sus compras y liquidaciones de compra del mes. Solo cuentan las compras facturadas a su <strong>RUC</strong> — si una compra llegó dirigida a una cédula personal, no es deducible y el sistema la excluye automáticamente (le avisa cuántas excluyó).</li>
          <li><strong>IVA retenido por clientes:</strong> viene de <strong>Retenciones Recibidas</strong> (ver arriba) — solo cuenta lo que sus clientes le retuvieron, no lo que usted retiene a sus proveedores.</li>
          <li><strong>Crédito tributario arrastrado:</strong> el saldo a favor de su última declaración real ante el SRI. Ingrese el monto en el campo "Crédito tributario arrastrado del mes anterior" y guárdelo — el sistema no lo calcula solo encadenando meses, porque el saldo oficial puede no coincidir (por ejemplo si empezaste a usar AELA a mitad de año).</li>
        </ul>
        <p>Si el resultado es positivo, es <strong>IVA a pagar</strong>. Si es negativo, es <strong>crédito tributario</strong> a su favor para el siguiente mes.</p>

        <h4>F103 — Retenciones en la Fuente</h4>
        <p>Muestra los comprobantes de retención que <strong>usted emitió</strong> a sus proveedores durante el período (menú <strong>Compras → Retenciones</strong>), agrupados por código de retención. Esto es dinero que retuviste al pagarles y que debe remitir al SRI — es una obligación separada del IVA que declaras en el F104.</p>
        <div className="ayuda-nota">
          💡 Si el F103 aparece en cero, revise que sí tenga comprobantes de retención <strong>emitidos y autorizados</strong> en ese mes (menú Compras → Retenciones) — no confundir con Retenciones Recibidas, que no aparecen aquí.
        </div>

        <h4>F101 — Resumen IR Anual</h4>
        <p>Totales orientativos de ingresos y gastos del año para apoyar el llenado del Impuesto a la Renta anual. Consulte siempre con su contador para la declaración oficial.</p>
      </div>
    ),
  },
  {
    id: 'config-referencias',
    icono: '🔗',
    titulo: 'Cuentas contables por referencia (retenciones, nómina, general)',
    contenido: (
      <div className="ayuda-contenido">
        <p>Permite decirle al sistema, código por código, a qué cuenta de su Plan de Cuentas debe contabilizar cada tipo de retención SRI, cada concepto de nómina, o cuentas generales — en vez de usar siempre las cuentas genéricas por defecto.</p>
        <h4>Cómo usarlo</h4>
        <ol>
          <li>Vaya a <strong>Contabilidad → Plan de Cuentas → Configuración de cuentas por referencia</strong>.</li>
          <li>Elija la pestaña: <strong>Compras</strong> (retenciones a proveedores), <strong>Ventas</strong> (retenciones recibidas), <strong>Empleados</strong> (nómina) o <strong>General</strong>.</li>
          <li>Para cada código de la lista (fija, viene del catálogo del SRI o de nómina), elija la cuenta contable que corresponda.</li>
          <li>Guarde. Desde ese momento, los asientos automáticos de retenciones y nómina usan la cuenta que configuró para ese código específico.</li>
        </ol>
        <div className="ayuda-nota">
          💡 Es opcional código por código: si dejas uno sin configurar, ese código sigue usando la cuenta genérica de siempre.
        </div>
      </div>
    ),
  },
  {
    id: 'transportistas',
    icono: '🚚',
    titulo: 'Guías de remisión — Catálogo de transportistas',
    contenido: (
      <div className="ayuda-contenido">
        <p>Al emitir una guía de remisión, el campo de transportista tiene autocompletado: escriba el nombre y el sistema sugiere transportistas ya usados antes, completando RUC y placa automáticamente.</p>
        <p>No necesita crear el catálogo por separado — cada vez que guarda una guía con un transportista nuevo, se agrega solo al catálogo para la próxima vez.</p>
      </div>
    ),
  },
  {
    id: 'webservices-api',
    icono: '🔌',
    titulo: 'Integraciones externas (WebServices API)',
    contenido: (
      <div className="ayuda-contenido">
        <p>Si su negocio ya emite sus comprobantes con otro sistema de facturación electrónica propio (ej. un laboratorio clínico o una clínica con su propio convenio ante el SRI) y quiere que AELA lleve la contabilidad, declaraciones y bancos sin volver a facturar, existe una API para importar esos documentos automáticamente.</p>
        <h4>Cómo funciona</h4>
        <ul>
          <li>El otro sistema ya autoriza sus propios comprobantes ante el SRI — AELA solo los <strong>registra</strong> para contabilidad, nunca los vuelve a firmar ni enviar.</li>
          <li>Cada factura y cada cobro se manda por la API con su información completa (cliente, ítems, forma de pago) y AELA genera el asiento contable automáticamente.</li>
          <li>Es segura ante reintentos: si el otro sistema reenvía el mismo comprobante por error de red, AELA no lo duplica.</li>
        </ul>
        <div className="ayuda-nota">
          💡 Esto requiere trabajo de configuración técnica entre ambos sistemas — contacte a soporte para coordinar la clave de acceso (API Key) y la especificación técnica.
        </div>
      </div>
    ),
  },
  {
    id: 'acceso',
    icono: '🔗',
    titulo: 'Acceso al sistema y marcadores',
    contenido: (
      <div className="ayuda-contenido">
        <p>Para acceder siempre al sistema correcto desde cualquier dispositivo, guarde la URL de acceso como marcador en su navegador.</p>
        <h4>¿Cuál URL guardar como marcador?</h4>
        <ul>
          <li>Si su empresa está en la plataforma AELA con un slug (ej: mprq): <br/><code>https://aela.corpsimtelec.com/mprq</code></li>
          <li>Si su empresa tiene dominio propio (marca blanca): <br/><code>https://erp.tudominio.com</code></li>
          <li>Si es usuario de CorpSimtelec directamente: <br/><code>https://aela.corpsimtelec.com/login</code></li>
        </ul>
        <div className="ayuda-nota">
          💡 La URL con el slug siempre redirige automáticamente al login de TU empresa, incluso si cierras sesión o usas un dispositivo diferente.
        </div>
        <h4>Soporte CorpSimtelec</h4>
        <ul>
          <li>📱 WhatsApp: <strong>+593 097 889 3520</strong></li>
          <li>✉️ Email: <strong>soporte@corpsimtelec.com</strong></li>
          <li>🌐 Web: <strong>corpsimtelec.com</strong></li>
        </ul>
      </div>
    ),
  },
];

export default function AyudaSistema() {
  const { usuario } = useAuth();
  const [seccionAbierta, setSeccionAbierta] = useState('saas');

  const toggle = (id) => setSeccionAbierta((prev) => (prev === id ? null : id));

  return (
    <div className="ayuda-page">
      <div className="ayuda-header">
        <div className="ayuda-header-icon">❓</div>
        <div>
          <h1>Centro de Ayuda</h1>
          <p>Documentación y guías para el uso del sistema AELA ERP</p>
        </div>
      </div>

      <div className="ayuda-acordeon">
        {SECCIONES.map((s) => (
          <div key={s.id} className={`ayuda-item ${seccionAbierta === s.id ? 'abierto' : ''}`}>
            <button className="ayuda-item-header" onClick={() => toggle(s.id)}>
              <span className="ayuda-item-icono">{s.icono}</span>
              <span className="ayuda-item-titulo">{s.titulo}</span>
              <span className="ayuda-item-chevron">{seccionAbierta === s.id ? '▲' : '▼'}</span>
            </button>
            {seccionAbierta === s.id && (
              <div className="ayuda-item-body">{s.contenido}</div>
            )}
          </div>
        ))}
      </div>

      <div className="ayuda-footer">
        <p>¿No encontró lo que busca? Contacte al administrador del sistema.</p>
        {usuario?.email && <p>Su correo: <strong>{usuario.email}</strong></p>}
      </div>
    </div>
  );
}
