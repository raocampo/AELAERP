@echo off
REM AELA ERP - Agente de impresion
REM Primera vez: arrastre este archivo a una ventana de comandos y agregue
REM   --clave aimp.XXXX   (la clave se genera en AELA > Configuracion > Impresion)
REM Despues basta con hacer doble clic. Para que arranque solo con Windows,
REM copie un acceso directo de este archivo en la carpeta shell:startup
title AELA - Agente de impresion
where node >nul 2>nul
if errorlevel 1 (
  echo No se encontro Node.js. Instale la version LTS desde https://nodejs.org y vuelva a abrir este archivo.
  pause
  exit /b 1
)
node "%~dp0aela-agente-impresion.cjs" %*
pause
