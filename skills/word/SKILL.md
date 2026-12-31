---
name: word
description: "Crear documentos Word (.docx): informes, cartas, contratos, currículums. También convertir entre Word, RTF, HTML y texto."
---

# Word

macOS convierte HTML a Word sin instalar nada.

1. Escribe el documento en un `.html` del workspace, con `<meta charset="utf-8">` y HTML sencillo: `h1`-`h3`, `p`, `ul`, `ol`, `table`, `strong`, `em`. Pon los estilos en línea (`style="font-family:Helvetica;font-size:11pt"`).
2. Convierte: `textutil -convert docx documento.html -output documento.docx`
3. Revisa el texto con `read_file` y borra el HTML si el usuario no lo necesita.

Límites:
- `textutil` no incluye imágenes. Si hacen falta, crea un PDF con `create_pdf`, o usa `python3 -m venv .venv && .venv/bin/pip install python-docx`.
- Para editar un Word existente sin perder su formato usa `python-docx` sobre una copia; no lo rehagas desde HTML.

Otras conversiones: `textutil -convert txt|rtf|html|docx archivo`.

Contenido: empieza por lo importante, con títulos descriptivos y párrafos cortos. No inventes nombres, fechas ni importes; marca lo que falte con [corchetes]. En contratos y textos legales, avisa de que debe revisarlos un profesional.
