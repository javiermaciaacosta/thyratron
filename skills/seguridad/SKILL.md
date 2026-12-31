---
name: seguridad
description: "Revisar la seguridad de un proyecto propio: claves expuestas, permisos, entradas sin validar y dependencias vulnerables."
---

# Revisar la seguridad

Solo en proyectos del usuario o con autorización, y sin atacar sistemas ajenos.

1. **Secretos:** busca claves, tokens y contraseñas en el código y en el historial de git. Comprueba `.gitignore`. No escribas el valor en tu respuesta: enseña solo el archivo y los últimos 4 caracteres.
2. **Entradas:** SQL, comandos, rutas de archivo, HTML y URL construidos con datos de fuera.
3. **Acceso:** rutas sin autenticación, comprobaciones de permiso solo en la interfaz, CORS abierto, servicios escuchando en `0.0.0.0`.
4. **Dependencias:** `npm audit`, `pip-audit` o equivalente. Mira si el fallo afecta de verdad al uso que se hace.
5. **Datos:** qué se guarda, con qué permisos y qué aparece en los registros.

Entrega por gravedad: dónde, cómo se aprovecharía en una frase, y cómo se arregla. Si aparece una clave expuesta, lo primero es revocarla; borrarla del código no basta.
