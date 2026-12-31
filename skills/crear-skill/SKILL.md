---
name: crear-skill
description: "Crear una skill nueva para que el agente repita bien una tarea del usuario."
---

# Crear una skill

1. Averigua qué tarea se repite, con qué entrada, qué resultado se espera y qué suele salir mal. Si se acaba de hacer en este chat, sácalo de ahí.
2. Escribe:
   - **Nombre:** corto, en minúsculas y con guiones.
   - **Descripción:** qué hace y cuándo usarla, en menos de 180 caracteres. El agente decide por ella.
   - **Instrucciones:** pasos en orden, comandos exactos, formato de salida, errores típicos y cómo comprobar el resultado. Solo lo que el agente no sabría por sí mismo.
3. Enséñasela al usuario y guárdala con `create_skill`.
4. Pruébala con un caso real y ajústala.

No incluyas claves, contraseñas ni datos personales. Pide confirmación dentro de la skill antes de enviar, publicar, pagar o borrar.

Una skill con el mismo nombre que una incluida la sustituye. Para que viva solo en un proyecto, escríbela en `.agents/skills/<nombre>/SKILL.md`.
