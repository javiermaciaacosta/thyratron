# Thyratron

Agente de IA para macOS que trabaja con tus archivos, tu terminal y tu navegador. Cada persona usa **sus propios modelos locales** y, si quiere, **sus propias API keys**. La app no incluye ninguna clave ni modelo.

## Requisitos

- Mac con Apple Silicon.
- `python3`, para la terminal integrada y los workflows. Si no lo tienes: `xcode-select --install`.
- Opcional: Chrome, Chromium, Edge o Brave en Aplicaciones, para que el agente pueda navegar.
- Al menos una fuente de modelos: un servidor local o una API key.

## Instalar

1. Descarga [Thyratron.dmg](https://github.com/javiermaciaacosta/thyratron/releases/latest/download/Thyratron.dmg).
2. Ábrelo y arrastra la app a Aplicaciones.
3. La app no está notarizada por Apple, así que macOS bloqueará la primera apertura. Ve a **Ajustes del Sistema → Privacidad y seguridad** y pulsa **Abrir igualmente**.

Si prefieres no saltarte ese aviso, compílala tú mismo desde el código.

Solo tendrás que instalarla una vez: después **se actualiza sola**. Descarga las novedades en segundo plano y las aplica al volver a abrirla, o al momento si pulsas **Reiniciar y actualizar**. Conserva tus claves, chats y ajustes. Puedes desactivarlo en **Ajustes → General**. Si alguna versión necesita un instalador nuevo, la app te avisará con un botón de descarga.

## Conectar tus modelos

Abre **Ajustes → Proveedores y Modelos**, rellena lo que uses y pulsa **Guardar y actualizar modelos**.

**Modelos locales.** Sirve cualquier servidor compatible con la API de OpenAI:

| Servidor | URL base |
|---|---|
| oMLX | `http://127.0.0.1:8000/v1` |
| LM Studio | `http://127.0.0.1:1234/v1` |
| Ollama | `http://127.0.0.1:11434/v1` |

**Búsqueda web.** Funciona sin configurar nada: usa el acceso gratuito de [Exa](https://exa.ai/docs/get-started/exa-mcp) y, si falla, [Parallel](https://docs.parallel.ai/integrations/mcp/search-mcp) o DuckDuckGo. Tienen un límite de uso; si buscas mucho, pulsa **Conectar buscador** en Ajustes para entrar con tu propia cuenta de Exa, o añade una clave de [Tavily](https://tavily.com).

El agente necesita un modelo que sepa usar herramientas (*tool calling*).

**APIs en la nube (opcional).** Anthropic, Google Gemini, OpenAI, OpenRouter u otra API compatible con OpenAI. La app carga la lista de modelos disponible en tu cuenta. El uso lo factura cada proveedor.

## Usarla desde el móvil

Funciona también fuera de casa. En el Mac, pulsa **Usar en el móvil** y sigue los pasos: instalar [Tailscale](https://tailscale.com/download) en el Mac y en el móvil con la misma cuenta, y escanear un código QR. Tailscale tiene un plan gratuito para uso personal. El Mac tiene que estar encendido, con internet y con Thyratron abierto.

## Qué puede hacer

- Leer y editar archivos, ejecutar comandos y manejar un navegador real.
- Leer PDF (también escaneados), Word, Excel, PowerPoint e imágenes, y crear documentos nuevos.
- Mantener conversaciones largas: cuando se llena la memoria del modelo, la app resume sola la parte antigua. Tú sigues viendo todos los mensajes. También puedes pedirlo con `/compact`.
- Repartir trabajo entre varios agentes, programar tareas recurrentes y conectar servidores MCP.
- Crear imágenes: carteles y diagramas en local, o fotos e ilustraciones con una API key de OpenAI o Gemini.

**Skills incluidas.** Son guías que el agente sigue cuando encajan con lo que pides. También puedes llamarlas escribiendo `/nombre` en el chat:

| Para | Skills |
|---|---|
| Documentos | `excel`, `word`, `powerpoint`, `pdf`, `resumir`, `escribir`, `traducir` |
| Datos e investigación | `analizar-datos`, `investigar`, `navegar-web`, `planificar` |
| Programación | `crear-web`, `depurar`, `revisar-codigo`, `escribir-pruebas`, `refactorizar`, `explicar-proyecto`, `seguridad`, `git` |
| Tu Mac | `organizar-archivos`, `automatizar-mac`, `imagen-video-audio` |
| Ampliar la app | `crear-skill` |

Puedes crear las tuyas en **Plugins y personalización** o pidiéndoselo al agente. Las tareas programadas solo se ejecutan con la app abierta.

## Privacidad y seguridad

- **Tus claves** se guardan en `~/.thyratron/settings.json`, en texto plano y con permisos solo para tu usuario. La interfaz solo muestra los últimos caracteres.
- **Tus datos** (chats, ajustes y perfil del navegador del agente) se quedan en `~/.thyratron`. Si usas un modelo en la nube, la conversación y los archivos que lea el agente se envían a ese proveedor.
- **Búsquedas.** Lo que el agente busca en internet se envía al buscador que responda. Parallel puede usar las consultas para mejorar sus modelos. Si no quieres que salga nada, bloquea el acceso a internet en Ajustes.
- **Permisos.** Por defecto, el agente pide aprobación para los comandos que no están en la lista blanca, para salir de la carpeta del proyecto, para usar herramientas MCP y para ejecutar workflows. Los comandos se ejecutan en el sandbox de macOS. Puede editar archivos del proyecto sin preguntar; elige **Estricto** si también quieres aprobar eso.
- **Full Access** quita el sandbox y las aprobaciones. Úsalo solo si confías en la tarea.
- **Proyectos ajenos.** Un proyecto puede incluir `.agents/hooks.json`, con comandos que se ejecutan al usar el agente. Revísalo antes de abrir código que no conozcas.
- **Actualizaciones.** La app consulta este repositorio en GitHub y solo instala versiones con la firma digital del autor. Si una no arranca, vuelve a la anterior.
- **Uso desde el móvil.** Está desactivado. Al conectarlo, la app escucha en tu red de Tailscale, que va cifrada, y cada móvil recibe su propia llave, que puedes quitar en **Ajustes → Móvil**. Un móvil conectado puede hacer lo mismo que tú en la app: conecta solo los tuyos. El acceso por Wi-Fi sin Tailscale no va cifrado: úsalo solo en redes de confianza.

## Desarrollo

Necesitas Node.js 22.12 o posterior.

```bash
npm install
npm run dev:electron   # app de escritorio con recarga
npm run dev            # solo web: abre el enlace con token que sale en la terminal
npm test
npm run typecheck
npm run dist:dmg       # genera release/Thyratron.dmg
```

| Carpeta | Contenido |
|---|---|
| `electron/` | Ventana y arranque de la app |
| `server/` | Servidor local, agente, permisos y proveedores |
| `src/` | Interfaz en React |
| `skills/` | Skills incluidas; cada carpeta es una |
| `tests/` | Pruebas de permisos, proveedores, seguridad y actualizaciones |
| `scripts/` | Compilación y publicación |

Para publicar versiones, consulta [docs/PUBLICAR.md](docs/PUBLICAR.md).

## Licencia

[MIT](LICENSE)
