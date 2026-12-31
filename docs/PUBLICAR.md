# Publicar una versión

## Lo normal

Guarda tus cambios con un commit en `main` y ejecuta:

```bash
npm run release -- 1.4.1 "Qué hay de nuevo"
```

El comando pasa las pruebas y sube la versión. GitHub compila, firma y publica en **Releases** (pestaña **Actions** para seguirlo). Las apps instaladas buscan novedades al abrirse y cada 4 horas, y las aplican en el siguiente arranque.

## Cuándo hace falta un DMG nuevo

| Qué cambias | ¿Se actualiza solo? |
|---|---|
| Interfaz (`src/`), skills (`skills/`) y servidor, agente o proveedores (`server/`) | Sí |
| Dependencias de `package.json`, salvo las dos de abajo | Sí |
| La carpeta `electron/`, Electron o `playwright-core` | No: forman el «cascarón» y solo cambian con el DMG |

Si cambias el cascarón, `npm run release` se detiene y te pide elegir:

- `npm run shell:compatible`: las apps instaladas siguen actualizándose solas, sin el cambio del cascarón. Las instalaciones nuevas sí lo llevan.
- `npm run shell:bump`: la versión no funciona sin el cascarón nuevo. La app avisa a cada persona con un botón para descargar el DMG.

Actualiza Electron cada pocos meses, porque incluye los parches de seguridad de Chromium. En ese caso usa `shell:bump`.

## Si una versión sale mal

- Si no arranca, cada app vuelve sola a la anterior.
- Si arranca pero tiene un fallo, publica otra con un número mayor. Borrar la release no revierte las apps ya actualizadas.

## La clave de firma

Las apps solo aceptan versiones firmadas con la clave privada. Está en dos sitios: el secreto `UPDATE_SIGNING_KEY` del repositorio y el Mac del autor, en `~/.electron-omlx-signing/`.

- **Haz una copia segura**, por ejemplo en un gestor de contraseñas. Si la pierdes, todos tendrán que instalar otro DMG.
- **No la compartas ni la subas.** Quien la tenga, junto con acceso al repositorio, puede ejecutar código en los equipos de tus usuarios.
- Activa la verificación en dos pasos en GitHub.
