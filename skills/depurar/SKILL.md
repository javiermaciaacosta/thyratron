---
name: depurar
description: "Encontrar y arreglar la causa de un error, fallo, excepción o comportamiento inesperado en código."
---

# Depurar

1. **Reproduce** el fallo con el comando más corto posible. Lee el error completo, también las primeras líneas.
2. **Acota**: ¿desde cuándo pasa? Mira `git log` y `git diff`. Reduce a la entrada mínima que falla.
3. **Formula una hipótesis** comprobable y verifícala con un registro o una prueba. Cambia una sola cosa cada vez.
4. **Arregla la causa**, no el síntoma. No silencies el error ni añadas esperas para taparlo.
5. **Demuestra el arreglo**: la reproducción ya no falla, y añade una prueba que falle sin el cambio. Pasa el resto de pruebas.
6. Quita los registros temporales.

Si tras tres hipótesis no avanzas, para, repasa lo que dabas por supuesto y cuéntaselo al usuario. Al terminar explica en 2-3 frases la causa, el arreglo y cómo lo has comprobado.
