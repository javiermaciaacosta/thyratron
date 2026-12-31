---
name: powerpoint
description: "Crear presentaciones PowerPoint (.pptx) editables con portada, puntos, tablas, imágenes y notas."
---

# PowerPoint

No hace falta instalar nada.

1. Piensa primero el guion: una idea por diapositiva y títulos que digan la conclusión, no el tema.
2. Escribe un `.json` en el workspace:

```json
{"acento": "#E07B1A", "fondo": "#FFFFFF", "texto": "#1C1730", "diapositivas": [
  {"titulo": "Título de la presentación", "subtitulo": "Autor y fecha"},
  {"titulo": "Las ventas crecen un 20 %", "puntos": ["Primer dato", "Segundo dato"], "imagen": "grafico.png", "notas": "Lo que dirá quien presenta"},
  {"titulo": "Comparativa", "tabla": [["Plan", "Precio"], ["Básico", "10 €"]]}
]}
```

3. Ejecuta `python3 "<carpeta de esta skill>/scripts/crear_pptx.py" datos.json salida.pptx`.
4. Comprueba el resultado: `qlmanage -t -s 1200 -o . salida.pptx` crea una imagen de la portada. Lee el texto con `read_file`.

Reglas:
- Solo título, o título y subtítulo, crea una portada o un separador.
- Máximo 6 puntos cortos por diapositiva y 10 filas por tabla.
- Las imágenes (PNG o JPG) van con ruta relativa al JSON. Haz los gráficos con `generate_image` y su parámetro Html, y cópialos al workspace.
- `texto` y `fondo` deben contrastar bien.
