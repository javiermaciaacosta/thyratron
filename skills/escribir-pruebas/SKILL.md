---
name: escribir-pruebas
description: "Escribir o mejorar pruebas automáticas (tests) para código existente o nuevo."
---

# Escribir pruebas

1. Detecta el framework y el estilo que ya usa el proyecto. No añadas otro.
2. Lista qué debe garantizar el código: caso normal, límites (vacío, uno, muchos, máximo), entradas inválidas y errores de servicios externos.
3. Prueba el comportamiento visible, no los detalles internos. Un motivo de fallo por prueba y nombres que describan lo esperado.
4. Simula solo lo externo: red, reloj, azar.
5. Comprueba que la prueba sirve: rompe el código a propósito, mira que falla y restáuralo.
6. Ejecuta toda la batería y enseña el resultado real.

Si una prueba descubre un error, no la ajustes para que pase: cuéntalo.
