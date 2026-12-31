---
name: excel
description: "Crear hojas de cálculo Excel (.xlsx) con fórmulas, formatos y varias hojas, o leer y convertir datos a Excel."
---

# Excel

No hace falta instalar nada.

1. Escribe los datos en un `.json` del workspace con esta forma:

```json
{"hojas": [{
  "nombre": "Ventas",
  "columnas": [{"titulo": "Fecha", "formato": "fecha"}, {"titulo": "Unidades", "formato": "entero"}, {"titulo": "Precio", "formato": "euro"}, {"titulo": "Total", "formato": "euro"}],
  "filas": [["2026-01-15", 3, 19.9, "=B2*C2"]],
  "totales": ["Total", "=SUM(B2:B2)", null, "=SUM(D2:D2)"]
}]}
```

2. Ejecuta `python3 "<carpeta de esta skill>/scripts/crear_xlsx.py" datos.json salida.xlsx`.
3. Lee el resultado con `read_file` y borra el JSON intermedio.

Reglas:
- Formatos: `texto`, `entero`, `decimal`, `euro`, `dolar`, `porcentaje` (0,21 se ve como 21 %) y `fecha` (AAAA-MM-DD).
- La cabecera es la fila 1, así que los datos empiezan en la 2.
- Usa fórmulas para todo lo calculado, con nombres de función en inglés (`SUM`, `AVERAGE`, `IF`) y comas entre argumentos. Se calculan al abrir el archivo.
- Escribe los números como números, no como texto.
- Para editar un Excel existente con formatos, gráficos o macros, este script no sirve: lo rehace entero. Crea un entorno en el workspace (`python3 -m venv .venv && .venv/bin/pip install openpyxl`) y trabaja sobre una copia.
