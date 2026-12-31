---
name: automatizar-mac
description: "Controlar el Mac: abrir apps, Notas, Recordatorios, Calendario, Finder, portapapeles, notificaciones y ajustes."
---

# Automatizar el Mac

Herramientas incluidas en macOS, desde `run_command`:
- Abrir: `open -a "Notas"`, `open archivo.pdf`, `open -R archivo` (mostrar en Finder).
- Portapapeles: `pbcopy`, `pbpaste`.
- Aviso: `osascript -e 'display notification "Listo" with title "Thyratron"'`.
- Voz: `say "texto"`. Captura: `screencapture -x captura.png`.
- Atajos del usuario: `shortcuts list` y `shortcuts run "Nombre"`.
- Apps con AppleScript: Notas, Recordatorios, Calendario, Mail, Finder, Música, Safari.

Ejemplo: `osascript -e 'tell application "Reminders" to make new reminder with properties {name:"Llamar"}'`

macOS pedirá permiso la primera vez que se controle cada app. Si falla con «no autorizado», el usuario debe activarlo en Ajustes del Sistema → Privacidad y seguridad → Automatización.

Lee antes de cambiar. Pide confirmación antes de enviar correos o mensajes, borrar, cerrar apps con trabajo sin guardar o cambiar ajustes. Nunca pidas ni guardes la contraseña del Mac.

Para algo periódico usa `manage_automation`.
