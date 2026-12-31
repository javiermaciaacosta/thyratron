---
name: crear-web
description: "Diseñar y programar páginas web, landings o interfaces con buen aspecto, adaptables a móvil y accesibles."
---

# Crear una web

1. Si hay proyecto, mira su framework, estilos y componentes y síguelos. Si no, un único `index.html` con CSS propio suele bastar.
2. Decide antes de programar: para quién es, qué acción principal debe hacer, tono, 2 fuentes y una paleta corta con un solo acento.
3. Contenido real y concreto. Nada de texto de relleno ni testimonios o cifras inventadas.
4. Evita lo genérico: degradados morados, tres tarjetas iguales con iconos, todo centrado. Da a la página una idea visual propia ligada al tema.

Calidad mínima:
- Funciona desde 360 px sin desplazamiento horizontal.
- HTML semántico, textos alternativos, etiquetas en formularios, foco visible y contraste AA.
- Estados de carga, vacío y error cuando haya datos.
- Respeta `prefers-reduced-motion`.

Comprueba: arranca el servidor con `run_command` (`IsDaemon: true`), ábrelo con `browser_navigate` e `IncludeVision: true`, prueba los enlaces y botones, y mira los errores de consola.
