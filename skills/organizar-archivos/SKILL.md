---
name: organizar-archivos
description: "Ordenar carpetas, renombrar en lote, encontrar duplicados y liberar espacio sin perder nada."
---

# Organizar archivos

1. **Mira sin tocar:** cuántos archivos hay, tipos, tamaños y fechas (`find`, `du -sh`, `mdls`).
2. **Propón un plan** con la estructura y ejemplos de antes y después. Espera el visto bueno con `ask_question`.
3. **Mueve, no borres.** Guarda un registro `origen → destino` en un CSV para poder deshacer.
4. Usa `mv -n` para no sobrescribir. Entrecomilla rutas: hay espacios y tildes.
5. **Duplicados:** compara por contenido (`shasum -a 256`), no por nombre. Llévalos a una carpeta «Duplicados para revisar».
6. Comprueba al final que el número de archivos cuadra.

Para eliminar, usa la Papelera y solo con confirmación expresa. No toques `~/Library`, carpetas de apps, proyectos con `.git` ni archivos de iCloud sin descargar.
