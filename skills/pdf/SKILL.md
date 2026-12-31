---
name: pdf
description: "Crear, leer, unir, dividir o rellenar PDF, y extraer texto de PDF escaneados."
---

# PDF

**Leer:** `read_file` con StartPage y EndPage. Para escaneos añade `Ocr: true`; cubre 4 páginas por llamada y la primera vez puede tardar un minuto.

**Crear:** usa `create_pdf` con un HTML completo.
- Estilos en `<style>`. Usa `@page { size: A4; margin: 18mm }` y `break-inside: avoid` en tablas y tarjetas.
- Fuentes del sistema, texto de 10-11 pt y contraste alto. Los scripts están desactivados.
- Las imágenes locales del workspace funcionan en `<img src="ruta">`.
- Después revísalo con `read_file` e `IncludeImages: true`: mira cortes de página, desbordes y tablas partidas. Corrige y repite.

**Unir, dividir, girar o rellenar formularios:** `python3 -m venv .venv && .venv/bin/pip install pypdf`, y escribe un script corto. Trabaja siempre sobre copias y no sobrescribas el original.

**A Word:** extrae el texto y sigue la skill `word`. Avisa de que el diseño no se conserva exactamente.
