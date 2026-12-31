---
name: revisar-codigo
description: "Revisar código o cambios de git en busca de errores, riesgos y mejoras antes de guardar o publicar."
---

# Revisar código

1. Lee el cambio completo (`git diff`, `git diff --staged` o el rango pedido) y el código que lo rodea, no solo las líneas tocadas.
2. Busca, por este orden: errores de lógica y casos límite, pérdida de datos, seguridad, concurrencia, manejo de errores, rendimiento con datos reales, pruebas que faltan.
3. Verifica cada sospecha siguiendo el código o ejecutándolo. Descarta lo que no puedas justificar con una situación concreta.

Entrega, de más a menos grave:
- `archivo:línea` · qué falla · con qué entrada o situación · arreglo propuesto.

No llenes la revisión de gustos de estilo. Si está bien, dilo claramente. No cambies el código salvo que te lo pidan.
