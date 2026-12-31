---
name: refactorizar
description: "Ordenar y simplificar código sin cambiar lo que hace."
---

# Refactorizar

1. Asegura una red: ejecuta las pruebas y, si la zona no tiene, escribe antes unas que fijen el comportamiento actual.
2. Define qué mejora concreta buscas: duplicación, función enorme, nombres confusos, dependencia circular.
3. Pasos pequeños. Pruebas en verde después de cada uno.
4. No mezcles arreglos ni funciones nuevas. Si ves un error, apúntalo aparte.
5. No cambies nombres públicos, formatos guardados ni APIs sin avisar.
6. Prefiere borrar a abstraer. No crees una capa para un solo uso.

Al final: qué ha cambiado, qué no, y resultado de las pruebas.
