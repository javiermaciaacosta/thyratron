---
name: analizar-datos
description: "Analizar CSV, Excel o JSON: limpiar, resumir, encontrar patrones y presentar gráficos claros."
---

# Analizar datos

1. **Mira antes de calcular.** Lee cabeceras y unas filas. Cuenta filas, nulos, duplicados y tipos. Fíjate en separador, codificación, coma decimal y formato de fecha.
2. **Aclara la pregunta.** Si es ambigua y cambia el resultado, pregunta. Si no, di qué has supuesto.
3. **Calcula con código**, nunca de cabeza. Python base (`csv`, `json`, `statistics`, `sqlite3`) basta casi siempre. Para archivos grandes: `python3 -m venv .venv && .venv/bin/pip install pandas`.
4. **Comprueba.** Los totales deben cuadrar con el original. Desconfía de cualquier resultado sorprendente y busca primero un error tuyo.
5. **Cuenta el resultado** con la conclusión delante, los números que la sostienen y las limitaciones.

Gráficos: `write_artifact` con Kind `html` y SVG propio. Barras para comparar, líneas para el tiempo. Eje desde cero en barras, título con la conclusión y unidades visibles.

No modifiques el archivo original. Correlación no es causa: dilo cuando se pueda confundir.
