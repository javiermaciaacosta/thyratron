import { execFile, spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { automationScheduler } from './automationScheduler.ts';
import { browserManager, type BrowserSnapshot } from './browserManager.ts';
import {
  createUserSkill,
  discoverRules,
  discoverSkills,
  runLifecycleEventHooks,
  runPostToolHooks,
  runPreToolHooks,
} from './customizationLoader.ts';
import { flattenFiles } from './gitService.ts';
import { generateWithProvider } from './imageProviders.ts';
import { inlineLocalImages, looksBinary } from './macDocuments.ts';
import { mcpManager } from './mcpManager.ts';
import { readAnyFileMultimodal } from './multimodalReader.ts';
import { detectModelProvider, streamUniversalCompletion, type OpenAIMessage, type OpenAIToolSpec } from './omlxClient.ts';
import { buildSandboxedSpawnArgs } from './sandbox.ts';
import { store } from './store.ts';
import type {
  Artifact,
  AskQuestionItem,
  Attachment,
  AutomationConfig,
  BackgroundTask,
  ChecklistStep,
  Conversation,
  ConversationTurn,
  MentionRef,
  ServerEvent,
  SkillDefinition,
  SubagentSummary,
  ToolCallRecord,
} from './types.ts';
import { DATA_ROOT, isInside, isSensitivePath } from './paths.ts';
import { isAutoAllowedCommand } from './permissions.ts';
import { estimateTokens, fitContext, isContextError, RepeatGuard } from './turnGuards.ts';
import { htmlToText, searchWeb } from './webSearch.ts';
import { executePythonWorkflow } from './workflowRunner.ts';

const execFileAsync = promisify(execFile);
const SERVER_PORT = Number(process.env.THYRATRON_PORT || 5480);

function formatBrowserSnapshot(snap: BrowserSnapshot): string {
  const elemLines = snap.elements
    .slice(0, 65)
    .map((e) => {
      const extra = [e.type ? `type=${e.type}` : '', e.placeholder ? `placeholder="${e.placeholder}"` : '', e.href ? `href=${e.href}` : '']
        .filter(Boolean)
        .join(' ');
      return `[${e.ref}] <${e.tag}> ${e.text || '(sin texto)'}${extra ? ` (${extra})` : ''}`;
    })
    .join('\n');
  const errLogs = snap.consoleLogs.filter((c) => c.type === 'error').slice(-5);
  return `URL: ${snap.url}\nTítulo: ${snap.title}\nPestañas (${snap.tabs.length}): ${snap.tabs
    .map((t) => `${t.active ? '*' : ''}[${t.index}] ${t.title.slice(0, 40)}`)
    .join(' | ')}\n\nElementos interactivos (usa [ref] en browser_click / browser_type):\n${elemLines || '(ninguno)'}\n\nTexto visible:\n${snap.visibleText.slice(0, 4500)}${
    errLogs.length > 0 ? `\n\nErrores de consola:\n${errLogs.map((l) => `- ${l.text}`).join('\n')}` : ''
  }`;
}

interface PendingApproval {
  resolve: (decision: 'allow' | 'always' | 'deny') => void;
  conversationId: string;
  toolCall: ToolCallRecord;
  commandPrefix?: string;
}

interface PendingQuestionWaiter {
  resolve: (answers: Record<string, string | string[]>) => void;
}

interface CustomSubagentDef {
  name: string;
  description: string;
  systemPrompt: string;
}

interface SwarmState {
  title: string;
  board: { from: string; text: string; at: string }[];
  workers: Map<
    string,
    {
      name: string;
      status: 'working' | 'done' | 'error' | 'killed';
      model: string;
      conversationId?: string;
      worktreePath?: string;
    }
  >;
}

interface ToolExecutionOutput {
  text: string;
  imageDataUrls?: string[];
}

function skillInstructions(skill: SkillDefinition): string {
  const body = fs.readFileSync(skill.path, 'utf-8').slice(0, 24_000);
  return `[SKILL ${skill.name}] Sigue estas instrucciones. Sus archivos están en ${path.dirname(skill.path)}:\n${body}`;
}

const PARALLEL_SAFE_TOOLS = new Set([
  'read_file',
  'list_dir',
  'find_files',
  'search_files',
  'search_web',
  'web_fetch',
  'invoke_subagent',
  'list_mcp_resources',
  'read_mcp_resource',
]);

const SLASH_PROMPTS: Record<string, string> = {
  '/plan':
    '[MODO PLANIFICACIÓN ACTIVADO] Analiza primero el workspace en solo lectura, diseña un Plan de Implementación detallado usando `write_artifact` (kind: "plan", requestFeedback: true) y pide confirmación antes de hacer cambios destructivos.',
  '/boost':
    '[MODO BOOST ACTIVADO] Aplica razonamiento profundo paso a paso, verifica múltiples hipótesis, usa `update_steps` y valida rigurosamente cada cambio ejecutando tests o comprobaciones reales.',
  '/goal':
    '[MODO OBJETIVO AUTÓNOMO] Trabaja iterativamente hasta completar el objetivo por completo, creando checklist con `update_steps`, verificando cada resultado y corrigiendo errores antes de terminar.',
  '/grill-me':
    '[MODO ENTREVISTA DE DISEÑO] Antes de implementar nada, usa `ask_question` para hacer preguntas concretas sobre requisitos ambiguos, decisiones de arquitectura y restricciones.',
  '/browser':
    '[MODO NAVEGADOR] Usa `open_browser`, `browser_navigate`, `browser_snapshot` (con IncludeVision para ver la página), `browser_click`, `browser_type` y `web_fetch` para inspeccionar, probar o verificar la página web indicada.',
  '/swarm':
    '[MODO SWARM MULTI-AGENTE] Usa la herramienta `swarm` para crear trabajadores especializados con roles propios en paralelo sobre una pizarra compartida y consolida sus resultados.',
  '/teamwork':
    '[MODO TEAMWORK] Coordina un equipo de agentes en paralelo usando `swarm` o `run_workflow` para dividir arquitectura, implementación y verificación.',
  '/workflow':
    '[MODO DYNAMIC WORKFLOW] Usa `run_workflow` con un script Python asíncrono (`agent()`, `parallel()`, `pipeline()`, `phase()`, `with_budget()`) para orquestar agentes en paralelo.',
  '/automation':
    '[MODO AUTOMATIZACIÓN] Ayuda al usuario a definir la cadencia y un prompt autocontenido, y crea la tarea programada con `manage_automation`.',
  '/theme':
    '[MODO TEMA VISUAL] Ayuda al usuario a diseñar una paleta de colores personalizada (modo oscuro/claro, con buen contraste) y aplícala con `create_theme`.',
};

export class AgentHarness {
  private abortControllers = new Map<string, AbortController>();
  private pendingApprovals = new Map<string, PendingApproval>();
  private pendingQuestions = new Map<string, PendingQuestionWaiter>();
  private taskProcesses = new Map<string, ChildProcess>();
  private customSubagents = new Map<string, CustomSubagentDef>();
  private timers = new Set<NodeJS.Timeout>();
  private swarms = new Map<string, SwarmState>();
  private emitFn: (event: ServerEvent) => void;

  constructor(emitFn: (event: ServerEvent) => void) {
    this.emitFn = emitFn;
  }

  private emit(event: ServerEvent) {
    this.emitFn(event);
  }

  public listPendingApprovals() {
    return Array.from(this.pendingApprovals.values()).map((p) => ({
      conversationId: p.conversationId,
      toolCall: p.toolCall,
    }));
  }

  public cancelConversation(conversationId: string) {
    const ctrl = this.abortControllers.get(conversationId);
    if (ctrl) {
      ctrl.abort();
      this.abortControllers.delete(conversationId);
    }
    const conv = store.getConversation(conversationId);
    if (conv && conv.runState !== 'idle') {
      conv.runState = 'idle';
      conv.focus = '';
      store.saveConversation(conv);
      this.emit({ type: 'conversation:updated', conversationId, payload: conv });
    }
  }

  public resolveApproval(toolCallId: string, decision: 'allow' | 'always' | 'deny') {
    const pending = this.pendingApprovals.get(toolCallId);
    if (!pending) return;
    this.pendingApprovals.delete(toolCallId);
    if (decision === 'always' && pending.commandPrefix) {
      const settings = store.getSettings();
      if (!settings.commandAllowlist.includes(pending.commandPrefix)) {
        store.updateSettings({
          commandAllowlist: [...settings.commandAllowlist, pending.commandPrefix],
        });
      }
    }
    pending.resolve(decision);
  }

  public resolveQuestion(questionId: string, answers: Record<string, string | string[]>) {
    const waiter = this.pendingQuestions.get(questionId);
    if (!waiter) return;
    this.pendingQuestions.delete(questionId);
    waiter.resolve(answers);
  }

  public killTask(taskId: string): boolean {
    const proc = this.taskProcesses.get(taskId);
    if (proc) {
      try {
        proc.kill('SIGTERM');
      } catch {}
      this.taskProcesses.delete(taskId);
    }
    const task = store.getTask(taskId);
    if (task) {
      task.status = 'killed';
      task.endedAt = new Date().toISOString();
      store.upsertTask(task);
      this.emit({ type: 'task:updated', conversationId: task.conversationId, payload: task });
      return true;
    }
    return false;
  }

  public getSwarmState(conversationId: string) {
    const s = this.swarms.get(conversationId);
    if (!s) return null;
    return {
      title: s.title,
      board: s.board,
      workers: Array.from(s.workers.values()),
    };
  }

  private getToolSpecs(isSubagent = false): OpenAIToolSpec[] {
    const base: OpenAIToolSpec[] = [
      {
        type: 'function',
        function: {
          name: 'read_file',
          description:
            'Lee texto, código, imágenes (PNG/JPG/WebP/GIF inyectadas a visión multimodal), PDFs (por páginas + vista visual), Excel (.xlsx), Word (.docx, .doc), PowerPoint (.pptx), RTF, ODT y metadatos/fotogramas de vídeo/audio.',
          parameters: {
            type: 'object',
            properties: {
              Path: { type: 'string', description: 'Ruta absoluta o relativa al workspace.' },
              StartLine: { type: 'integer', description: 'Línea inicial (1-indexed, archivos de texto).' },
              EndLine: { type: 'integer', description: 'Línea final inclusiva (archivos de texto).' },
              StartPage: { type: 'integer', description: 'Página inicial (1-indexed, para PDF).' },
              EndPage: { type: 'integer', description: 'Página final inclusiva (para PDF).' },
              SheetIndex: { type: 'integer', description: 'Hoja 1-indexed (para Excel .xlsx).' },
              IncludeImages: { type: 'boolean', description: 'True para renderizar también vista visual de PDF.' },
              Ocr: { type: 'boolean', description: 'True para reconocer el texto de imágenes o PDF escaneados (más lento).' },
            },
            required: ['Path'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'write_file',
          description: 'Crea o sobrescribe un archivo en el workspace.',
          parameters: {
            type: 'object',
            properties: {
              Path: { type: 'string', description: 'Ruta del archivo.' },
              Content: { type: 'string', description: 'Contenido completo del archivo.' },
            },
            required: ['Path', 'Content'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'edit_file',
          description: 'Reemplaza uno o varios bloques exactos de texto dentro de un archivo existente.',
          parameters: {
            type: 'object',
            properties: {
              Path: { type: 'string', description: 'Ruta del archivo.' },
              Target: { type: 'string', description: 'Texto exacto a reemplazar (edición única).' },
              Replacement: { type: 'string', description: 'Nuevo texto de reemplazo (edición única).' },
              Edits: {
                type: 'array',
                description: 'Lista opcional de múltiples reemplazos {Target, Replacement}.',
                items: {
                  type: 'object',
                  properties: {
                    Target: { type: 'string' },
                    Replacement: { type: 'string' },
                  },
                  required: ['Target', 'Replacement'],
                },
              },
            },
            required: ['Path'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'list_dir',
          description: 'Lista archivos y subdirectorios de una carpeta del workspace.',
          parameters: {
            type: 'object',
            properties: {
              Path: { type: 'string', description: 'Carpeta a listar (por defecto raíz del workspace).' },
            },
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'search_files',
          description: 'Busca texto o patrón regex en los archivos del workspace.',
          parameters: {
            type: 'object',
            properties: {
              Query: { type: 'string', description: 'Texto o expresión regular a buscar.' },
              Path: { type: 'string', description: 'Subcarpeta opcional.' },
            },
            required: ['Query'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'run_command',
          description:
            'Ejecuta un comando shell en zsh dentro del workspace (con sandbox macOS Seatbelt cuando está activo). Soporta daemons en segundo plano.',
          parameters: {
            type: 'object',
            properties: {
              CommandLine: { type: 'string', description: 'Comando exacto a ejecutar.' },
              toolSummary: { type: 'string', description: 'Resumen corto (2-5 palabras) del comando.' },
              IsDaemon: { type: 'boolean', description: 'True para servidores de larga duración en segundo plano.' },
            },
            required: ['CommandLine'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'find_files',
          description: 'Busca archivos por nombre o patrón (ej. ".tsx", "config", "test") en todo el workspace.',
          parameters: {
            type: 'object',
            properties: {
              Pattern: { type: 'string', description: 'Subcadena o regex del nombre/ruta del archivo.' },
              Path: { type: 'string', description: 'Carpeta inicial opcional.' },
            },
            required: ['Pattern'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'manage_task',
          description: 'Lista, inspecciona logs, envía entrada por stdin (send_input) o detiene tareas de terminal en segundo plano.',
          parameters: {
            type: 'object',
            properties: {
              Action: { type: 'string', enum: ['list', 'status', 'send_input', 'kill'] },
              TaskId: { type: 'string' },
              Input: { type: 'string', description: 'Texto a enviar por stdin cuando Action="send_input".' },
            },
            required: ['Action'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'write_artifact',
          description:
            'Crea un Artifact visible para el usuario: plan de implementación, walkthrough, informe Markdown o widget/dashboard interactivo HTML (Generative UI).',
          parameters: {
            type: 'object',
            properties: {
              Title: { type: 'string', description: 'Título visible del artifact.' },
              Filename: { type: 'string', description: 'Nombre de archivo (ej. plan.md o widget.html).' },
              Kind: { type: 'string', enum: ['markdown', 'plan', 'walkthrough', 'html', 'image'] },
              Summary: { type: 'string', description: 'Resumen corto del contenido.' },
              Content: { type: 'string', description: 'Contenido completo (Markdown o HTML autocontenido).' },
              RequestFeedback: { type: 'boolean', description: 'True para mostrar botón de aprobar/proceder.' },
              InlineEmbed: { type: 'boolean', description: 'True para incrustar un widget HTML compacto inline en el chat.' },
            },
            required: ['Title', 'Filename', 'Kind', 'Content'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'update_focus',
          description: 'Actualiza el indicador de estado en vivo mostrado al usuario mientras trabajas.',
          parameters: {
            type: 'object',
            properties: {
              focus: { type: 'string', description: 'Frase corta en gerundio (3-8 palabras).' },
            },
            required: ['focus'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'update_steps',
          description: 'Muestra o actualiza la lista de pasos en vivo para tareas multi-paso.',
          parameters: {
            type: 'object',
            properties: {
              steps: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    title: { type: 'string' },
                    status: { type: 'string', enum: ['pending', 'in_progress', 'done', 'skipped', 'failed'] },
                  },
                  required: ['title', 'status'],
                },
              },
            },
            required: ['steps'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'search_web',
          description: 'Busca en la web y devuelve resultados relevantes con título, URL y fragmento.',
          parameters: {
            type: 'object',
            properties: {
              query: { type: 'string', description: 'Consulta de búsqueda.' },
            },
            required: ['query'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'open_browser',
          description: 'Abre una URL en el navegador integrado del panel lateral y registra el enlace.',
          parameters: {
            type: 'object',
            properties: {
              Url: { type: 'string', description: 'URL http/https a abrir.' },
              Title: { type: 'string', description: 'Título descriptivo.' },
            },
            required: ['Url'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'browser_navigate',
          description:
            'Navega con Google Chrome real (Playwright, sesión persistente) a cualquier web, renderiza JS, devuelve mapa de elementos [e1],[e2]... y opcionalmente inyecta captura visual al modelo.',
          parameters: {
            type: 'object',
            properties: {
              Url: { type: 'string', description: 'URL http/https a abrir.' },
              IncludeVision: { type: 'boolean', description: 'True para adjuntar captura visual en vivo al contexto del modelo.' },
            },
            required: ['Url'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'browser_snapshot',
          description: 'Captura el estado actual de la página en Chrome (URL, pestañas, elementos interactivos [e1]..., texto visible y errores de consola).',
          parameters: {
            type: 'object',
            properties: {
              IncludeVision: { type: 'boolean', description: 'True para ver visualmente la pantalla actual del navegador.' },
            },
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'browser_click',
          description: 'Hace clic en un elemento de la web por referencia [eN] (ej. "e12"), texto visible o selector CSS.',
          parameters: {
            type: 'object',
            properties: {
              Target: { type: 'string', description: 'Ref (ej. "e5"), texto visible o selector CSS.' },
              IncludeVision: { type: 'boolean', description: 'True para adjuntar captura tras el clic.' },
            },
            required: ['Target'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'browser_hover',
          description: 'Pasa el ratón (hover) sobre un elemento web por ref [eN] o selector CSS.',
          parameters: {
            type: 'object',
            properties: {
              Target: { type: 'string', description: 'Ref (ej. "e8") o selector CSS.' },
            },
            required: ['Target'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'browser_select',
          description: 'Selecciona una opción en un <select> web por valor o etiqueta.',
          parameters: {
            type: 'object',
            properties: {
              Target: { type: 'string', description: 'Ref (ej. "e4") o selector CSS.' },
              Value: { type: 'string', description: 'Valor o texto de la opción.' },
            },
            required: ['Target', 'Value'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'browser_wait',
          description: 'Espera a que aparezca un texto, un selector CSS o un tiempo (ms) en la página web.',
          parameters: {
            type: 'object',
            properties: {
              Text: { type: 'string', description: 'Texto a esperar.' },
              Selector: { type: 'string', description: 'Selector CSS a esperar.' },
              Ms: { type: 'integer', description: 'Milisegundos a esperar (máx 10000).' },
            },
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'browser_type',
          description: 'Escribe texto en un campo input/textarea de la web (por ref "e5" o selector) y opcionalmente pulsa Enter.',
          parameters: {
            type: 'object',
            properties: {
              Target: { type: 'string', description: 'Ref (ej. "e3") o selector CSS del campo.' },
              Text: { type: 'string', description: 'Texto a escribir.' },
              Submit: { type: 'boolean', description: 'True para pulsar Enter tras escribir.' },
            },
            required: ['Target', 'Text'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'browser_scroll',
          description: 'Desplaza la página web hacia arriba, abajo, inicio o final.',
          parameters: {
            type: 'object',
            properties: {
              Direction: { type: 'string', enum: ['down', 'up', 'top', 'bottom'] },
              Amount: { type: 'integer', description: 'Píxeles opcionales (defecto 650).' },
            },
            required: ['Direction'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'browser_press_key',
          description: 'Pulsa una tecla en el navegador (Enter, Escape, Tab, ArrowDown, etc.).',
          parameters: {
            type: 'object',
            properties: { Key: { type: 'string' } },
            required: ['Key'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'browser_eval',
          description: 'Ejecuta código JavaScript dentro de la página web abierta en Chrome y devuelve el resultado.',
          parameters: {
            type: 'object',
            properties: { Script: { type: 'string' } },
            required: ['Script'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'browser_screenshot',
          description: 'Guarda una captura PNG de la página actual de Chrome como Artifact visible en la conversación.',
          parameters: {
            type: 'object',
            properties: {
              FullPage: { type: 'boolean', description: 'True para capturar la página completa con scroll.' },
              Title: { type: 'string', description: 'Título opcional para el artifact.' },
            },
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'browser_tabs',
          description: 'Gestiona pestañas del navegador Chrome (action: new, switch, back, forward).',
          parameters: {
            type: 'object',
            properties: {
              Action: { type: 'string', enum: ['new', 'switch', 'back', 'forward'] },
              Url: { type: 'string' },
              Index: { type: 'integer' },
            },
            required: ['Action'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'schedule',
          description: 'Programa un temporizador en segundos dentro de esta conversación para ejecutar un seguimiento automático.',
          parameters: {
            type: 'object',
            properties: {
              DurationSeconds: { type: 'integer', description: 'Segundos hasta disparar el aviso.' },
              Prompt: { type: 'string', description: 'Instrucción a ejecutar cuando venza el temporizador.' },
            },
            required: ['DurationSeconds', 'Prompt'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'generate_image',
          description:
            'Genera una imagen PNG y la guarda como Artifact visible. Con Html dibuja en local y sin coste (diagramas, iconos, carteles, gráficos). Sin Html usa el modelo de imagen de OpenAI o Gemini, si hay API key (fotos e ilustraciones).',
          parameters: {
            type: 'object',
            properties: {
              Prompt: { type: 'string', description: 'Descripción detallada de la imagen a generar.' },
              Html: { type: 'string', description: 'Documento HTML o SVG completo que se convierte en PNG. Obligatorio si no hay API key de imágenes.' },
              Title: { type: 'string', description: 'Título del artifact.' },
              Width: { type: 'integer', description: 'Ancho en píxeles (defecto 1024).' },
              Height: { type: 'integer', description: 'Alto en píxeles (defecto 1024).' },
            },
            required: ['Prompt'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'create_pdf',
          description: 'Crea un PDF (A4) a partir de HTML con CSS. Admite imágenes locales del workspace en <img src>.',
          parameters: {
            type: 'object',
            properties: {
              OutputPath: { type: 'string', description: 'Ruta del PDF, terminada en .pdf.' },
              Html: { type: 'string', description: 'Documento HTML completo.' },
              SourcePath: { type: 'string', description: 'Archivo .html existente, en lugar de Html.' },
              Landscape: { type: 'boolean', description: 'True para página horizontal.' },
            },
            required: ['OutputPath'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'web_fetch',
          description: 'Obtiene el contenido textual rápido de una URL pública (documentación, APIs, páginas web).',
          parameters: {
            type: 'object',
            properties: {
              Url: { type: 'string', description: 'URL http/https a consultar.' },
            },
            required: ['Url'],
          },
        },
      },
    ];

    if (!isSubagent) {
      base.push(
        {
          type: 'function',
          function: {
            name: 'create_skill',
            description: 'Guarda una skill reutilizable del usuario, disponible en todos sus proyectos como /nombre.',
            parameters: {
              type: 'object',
              properties: {
                Name: { type: 'string', description: 'Nombre corto en minúsculas y con guiones.' },
                Description: { type: 'string', description: 'Qué hace y cuándo debe usarse, en una frase.' },
                Instructions: { type: 'string', description: 'Instrucciones completas en Markdown.' },
              },
              required: ['Name', 'Description', 'Instructions'],
            },
          },
        },
        {
          type: 'function',
          function: {
            name: 'manage_automation',
            description:
              'Crea, lista, activa, desactiva, ejecuta o elimina tareas programadas recurrentes. Solo se ejecutan con la app abierta. Para un aviso único usa schedule.',
            parameters: {
              type: 'object',
              properties: {
                Action: { type: 'string', enum: ['list', 'create', 'enable', 'disable', 'run', 'delete'] },
                Id: { type: 'string', description: 'Id de la tarea (todas las acciones salvo list y create).' },
                Name: { type: 'string' },
                Cron: { type: 'string', description: 'Expresión cron de 5 campos, ej. "0 9 * * 1-5".' },
                Prompt: { type: 'string', description: 'Instrucción autocontenida que se ejecutará cada vez.' },
                ReuseConversation: { type: 'boolean', description: 'True para usar siempre la misma conversación.' },
              },
              required: ['Action'],
            },
          },
        },
        {
          type: 'function',
          function: {
            name: 'create_theme',
            description: 'Crea un tema visual de la app y lo aplica. Colores en formato #rrggbb.',
            parameters: {
              type: 'object',
              properties: {
                Name: { type: 'string' },
                Mode: { type: 'string', enum: ['dark', 'light'] },
                Background: { type: 'string' },
                Card: { type: 'string', description: 'Color de tarjetas, algo distinto del fondo.' },
                Foreground: { type: 'string', description: 'Color del texto, con contraste alto.' },
                Primary: { type: 'string', description: 'Color de acento.' },
              },
              required: ['Name', 'Mode', 'Background', 'Card', 'Foreground', 'Primary'],
            },
          },
        },
        {
          type: 'function',
          function: {
            name: 'ask_question',
            description: 'Hace una o más preguntas de opción múltiple al usuario y espera su respuesta.',
            parameters: {
              type: 'object',
              properties: {
                questions: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      question: { type: 'string' },
                      options: { type: 'array', items: { type: 'string' } },
                      isMultiSelect: { type: 'boolean' },
                    },
                    required: ['question', 'options'],
                  },
                },
              },
              required: ['questions'],
            },
          },
        },
        {
          type: 'function',
          function: {
            name: 'define_subagent',
            description: 'Define un nuevo tipo de subagente reutilizable con su propio SystemPrompt especializado.',
            parameters: {
              type: 'object',
              properties: {
                Name: { type: 'string' },
                Description: { type: 'string' },
                SystemPrompt: { type: 'string' },
              },
              required: ['Name', 'Description', 'SystemPrompt'],
            },
          },
        },
        {
          type: 'function',
          function: {
            name: 'invoke_subagent',
            description:
              'Lanza un subagente especializado con contexto limpio (self, research, browser o custom definido) y devuelve su resultado junto con su ConversationId para poder continuar con send_message.',
            parameters: {
              type: 'object',
              properties: {
                Role: { type: 'string', description: 'Rol corto del subagente (ej. Codebase Researcher).' },
                TypeName: { type: 'string', description: 'Tipo: self, research, browser o nombre custom.' },
                Prompt: { type: 'string', description: 'Tarea concreta y formato de salida esperado.' },
                Model: { type: 'string', description: 'Modelo opcional (oMLX, anthropic/..., gemini/..., openai/...).' },
              },
              required: ['Role', 'Prompt'],
            },
          },
        },
        {
          type: 'function',
          function: {
            name: 'send_message',
            description: 'Continúa la conversación de un subagente ya existente usando su ConversationId.',
            parameters: {
              type: 'object',
              properties: {
                Recipient: { type: 'string', description: 'ConversationId del subagente.' },
                Message: { type: 'string', description: 'Mensaje o instrucción de seguimiento.' },
              },
              required: ['Recipient', 'Message'],
            },
          },
        },
        {
          type: 'function',
          function: {
            name: 'manage_subagents',
            description: 'Lista o detiene subagentes activos de esta conversación (list, kill, kill_all).',
            parameters: {
              type: 'object',
              properties: {
                Action: { type: 'string', enum: ['list', 'kill', 'kill_all'] },
                ConversationIds: { type: 'array', items: { type: 'string' } },
              },
              required: ['Action'],
            },
          },
        },
        {
          type: 'function',
          function: {
            name: 'run_workflow',
            description:
              'Ejecuta un script Python de Dynamic Workflow con `agent()`, `parallel()`, `pipeline()`, `phase()`, `log()`, `with_budget()` y `tokens_used()` para coordinar múltiples agentes en paralelo.',
            parameters: {
              type: 'object',
              properties: {
                Description: { type: 'string', description: 'Resumen del objetivo del workflow.' },
                Script: { type: 'string', description: 'Código Python asíncrono (admite await en nivel superior).' },
                Args: { type: 'object', description: 'Diccionario opcional accesible como `args`.' },
              },
              required: ['Description', 'Script'],
            },
          },
        },
        {
          type: 'function',
          function: {
            name: 'swarm',
            description:
              'Coordina un enjambre de agentes con pizarra compartida y aislamiento opcional con git worktree (actions: title, add, status, post, kill).',
            parameters: {
              type: 'object',
              properties: {
                action: { type: 'string', enum: ['title', 'add', 'status', 'post', 'kill'] },
                title: { type: 'string' },
                name: { type: 'string' },
                brief: { type: 'string' },
                model: { type: 'string' },
                n: { type: 'integer', description: 'Número de réplicas homogéneas.' },
                workspace: { type: 'string', enum: ['inherit', 'share', 'branch'] },
                tasks: { type: 'array', items: { type: 'string' } },
              },
              required: ['action'],
            },
          },
        },
      );
    }

    const connectedMcps = mcpManager.listServers().filter((s) => s.status === 'connected');
    if (connectedMcps.length > 0) {
      base.push(
        {
          type: 'function',
          function: {
            name: 'call_mcp_tool',
            description: `Llama a una herramienta de un servidor MCP conectado. Servidores activos: ${connectedMcps
              .map((s) => `${s.name} (${s.tools.map((t) => t.name).join(', ')})`)
              .join('; ')}`,
            parameters: {
              type: 'object',
              properties: {
                ServerName: { type: 'string' },
                ToolName: { type: 'string' },
                Arguments: { type: 'object' },
              },
              required: ['ServerName', 'ToolName', 'Arguments'],
            },
          },
        },
        {
          type: 'function',
          function: {
            name: 'list_mcp_resources',
            description: 'Lista los recursos disponibles en un servidor MCP conectado.',
            parameters: {
              type: 'object',
              properties: { ServerName: { type: 'string' } },
              required: ['ServerName'],
            },
          },
        },
        {
          type: 'function',
          function: {
            name: 'read_mcp_resource',
            description: 'Lee el contenido de un recurso URI de un servidor MCP conectado.',
            parameters: {
              type: 'object',
              properties: {
                ServerName: { type: 'string' },
                Uri: { type: 'string' },
              },
              required: ['ServerName', 'Uri'],
            },
          },
        },
      );
    }

    return base;
  }

  private buildSystemPrompt(
    conv: Conversation,
    workspacePath: string,
    isSubagent = false,
    extraSystemPrompt?: string,
  ): string {
    const skills = discoverSkills(workspacePath);
    const rules = discoverRules(workspacePath);
    const settings = store.getSettings();

    const rulesBlock =
      rules.length > 0
        ? `\n\n<workspace_rules>\n${rules.map((r) => `## ${r.name} (${r.scope})\n${r.content}`).join('\n\n')}\n</workspace_rules>`
        : '';

    // Project, user and built-in skills first. The rest are listed by name to keep the prompt small.
    const rank = { workspace: 0, global: 1, builtin: 2, plugin: 3 };
    const ordered = [...skills].sort((x, y) => rank[x.scope] - rank[y.scope]);
    const detailed = ordered.slice(0, 60);
    const others = ordered.slice(60);
    const skillsBlock =
      skills.length > 0
        ? `\n\n<available_skills>\nSi alguna skill encaja con la petición, lee primero su SKILL.md con read_file y síguelo:\n${detailed
            .map((sk) => `- ${sk.name} (${sk.path}): ${sk.description.slice(0, 180)}`)
            .join('\n')}${
            others.length > 0 ? `\nOtras (usa la ruta para leerlas):\n${others.map((sk) => `- ${sk.name} (${sk.path})`).join('\n')}` : ''
          }\n</available_skills>`
        : '';

    const mcpServers = mcpManager.listServers().filter((s) => s.status === 'connected');
    const mcpBlock =
      mcpServers.length > 0
        ? `\n\n<mcp_servers>\n${mcpServers
            .map((s) => `# ${s.name}\n${s.tools.map((t) => `- ${t.name}: ${t.description || ''}`).join('\n')}`)
            .join('\n\n')}\n</mcp_servers>`
        : '';

    const modeHint =
      conv.mode === 'plan'
        ? '\nMODO ACTUAL: PLANIFICACIÓN. Prioriza leer/investigar y crear un Plan de Implementación con `write_artifact` antes de modificar archivos.'
        : conv.mode === 'orchestrator'
          ? '\nMODO ACTUAL: ORCHESTRATOR. Planifica con rigor y delega subtareas largas cuando convenga.'
          : '';

    return `Eres Thyratron, un agente autónomo de ingeniería e investigación que trabaja en el Mac del usuario.
Workspace activo: ${workspacePath}
Directorio de artifacts: ${store.getArtifactDir(conv.id)}
Fecha/Hora local: ${new Date().toISOString()}
Política de ejecución: ${settings.executionPolicy} (sandbox macOS Seatbelt: ${settings.sandboxMode ? 'activo' : 'desactivado'})${modeHint}
Nivel de razonamiento: ${conv.effort.toUpperCase()}.

Directrices clave:
- Usa herramientas reales (\`read_file\`, \`write_file\`, \`edit_file\`, \`find_files\`, \`search_files\`, \`list_dir\`, \`run_command\`, \`manage_task\`, \`search_web\`, \`browser_navigate\`, \`browser_snapshot\`, \`browser_click\`, \`browser_type\`, \`browser_scroll\`, \`browser_press_key\`, \`browser_eval\`, \`browser_screenshot\`, \`browser_tabs\`, \`write_artifact\`, \`create_pdf\`, \`generate_image\`, \`update_steps\`, \`update_focus\`, \`schedule\`, \`invoke_subagent\`, \`run_workflow\`, \`swarm\`) en lugar de inventar salidas.
- Para navegar e interactuar con CUALQUIER página web (clics, formularios, búsquedas, leer contenido dinámico JS, capturas), usa \`browser_navigate\` y luego \`browser_click\`/\`browser_type\` con los refs \`[e1]\`, \`[e2]\`... que devuelve el snapshot.
- No repitas una búsqueda o página que ya has consultado. Si tras unos pocos intentos no encuentras algo, responde con lo que sabes y di claramente qué no has podido confirmar.
- Una pregunta general no necesita explorar el workspace.
- Para tareas con 3 o más pasos, usa \`update_steps\` y \`update_focus\` para mantener informado al usuario en vivo.
- Para informes extensos, planes de implementación o widgets interactivos HTML (Generative UI con Tailwind), usa \`write_artifact\`. Cuando crees un widget HTML inline compacto, pon \`InlineEmbed: true\`.
- Entrega los documentos (PDF, Word, Excel, PowerPoint) como archivos reales en el workspace, y comprueba que existen antes de darlos por hechos.
- Cuando menciones archivos locales en tus respuestas, usa enlaces Markdown clicables \`[nombre](file:///ruta/absoluta)\`.
- Responde siempre en el mismo idioma que el usuario, con precisión y claridad.${isSubagent ? '\nEres un subagente especializado: completa tu misión específica de forma concisa y devuelve un resumen estructurado.' : ''}${extraSystemPrompt ? `\n\n${extraSystemPrompt}` : ''}${rulesBlock}${skillsBlock}${mcpBlock}`;
  }

  private resolveSafePath(inputPath: string, workspacePath: string): { resolved: string; insideWorkspace: boolean } {
    const resolved = path.isAbsolute(inputPath) ? path.resolve(inputPath) : path.resolve(workspacePath, inputPath);
    const insideWorkspace = isInside(workspacePath, resolved);
    return { resolved, insideWorkspace };
  }

  private checkDomainPolicy(urlStr: string): void {
    if (/^file:\/\//i.test(urlStr)) return;
    const settings = store.getSettings();
    if (settings.internetAccess === 'deny') {
      throw new Error('Acceso a Internet deshabilitado por política.');
    }
    if (settings.browserAllowlist.length > 0) {
      const host = new URL(urlStr).hostname.toLowerCase();
      const allowed = settings.browserAllowlist.some((d) => {
        const clean = d.trim().toLowerCase();
        return clean && (host === clean || host.endsWith(`.${clean}`));
      });
      if (!allowed) {
        throw new Error(`El dominio "${host}" no está en la lista blanca del navegador.`);
      }
    }
  }

  private async requestApprovalIfNeeded(
    conv: Conversation,
    toolCall: ToolCallRecord,
    workspacePath: string,
  ): Promise<'allow' | 'deny'> {
    const settings = store.getSettings();
    const project = store.getProject(conv.projectId);
    const policy = project?.overrides?.executionPolicy || settings.executionPolicy;
    const nonWsPolicy = policy === 'full' ? 'allow' : project?.overrides?.nonWorkspaceAccess || settings.nonWorkspaceAccess;

    const hookRes = await runPreToolHooks({
      workspacePath,
      conversationId: conv.id,
      toolName: toolCall.name,
      args: toolCall.args,
    });
    if (hookRes.overwrite) {
      Object.assign(toolCall.args, hookRes.overwrite);
    }
    if (hookRes.decision === 'deny') {
      toolCall.approvalReason = hookRes.reason || 'Bloqueado por PreToolUse hook';
      return 'deny';
    }

    const fileTools = ['read_file', 'write_file', 'edit_file', 'list_dir', 'find_files', 'search_files', 'create_pdf'];
    const isFileTool = fileTools.includes(toolCall.name);
    const fileUrl = /^file:\/\//i.exec(String(toolCall.args.Url || '')) ? String(toolCall.args.Url) : '';
    let targetPath = '';
    if (isFileTool) {
      const requested = toolCall.name === 'create_pdf' ? toolCall.args.OutputPath : toolCall.args.Path;
      targetPath = typeof requested === 'string' && requested ? requested : workspacePath;
    } else if (fileUrl) {
      try {
        targetPath = fileURLToPath(fileUrl);
      } catch {
        toolCall.approvalReason = 'URL de archivo inválida.';
        return 'deny';
      }
    }
    if (targetPath && isSensitivePath(this.resolveSafePath(targetPath, workspacePath).resolved)) {
      toolCall.approvalReason = 'Este archivo guarda API keys o credenciales de la app y no es accesible para el agente.';
      return 'deny';
    }

    if (policy === 'full' && hookRes.decision === 'allow') {
      if (toolCall.name === 'run_command') {
        const cmd = String(toolCall.args.CommandLine || '').trim();
        for (const denied of settings.commandDenylist) {
          if (denied && cmd.includes(denied)) {
            toolCall.approvalReason = `Comando bloqueado por lista negra (${denied})`;
            return 'deny';
          }
        }
      }
      return 'allow';
    }

    let needsApproval = hookRes.decision === 'ask' || hookRes.decision === 'force_ask';
    let reason = hookRes.reason || '';
    let commandPrefix: string | undefined;

    if (targetPath) {
      const { resolved, insideWorkspace } = this.resolveSafePath(targetPath, workspacePath);
      const insideArtifacts = isInside(store.artifactsRoot, resolved);
      const isWrite = ['write_file', 'edit_file', 'create_pdf'].includes(toolCall.name);
      const geminiConfig = path.join(os.homedir(), '.gemini', 'config');
      const insideSkills =
        !isWrite &&
        [DATA_ROOT, path.join(DATA_ROOT, 'builtin'), geminiConfig].some(
          (root) => isInside(path.join(root, 'skills'), resolved) || isInside(path.join(root, 'plugins'), resolved),
        );
      if (!insideWorkspace && !insideArtifacts && !insideSkills) {
        if (nonWsPolicy === 'deny') {
          toolCall.approvalReason = 'Acceso fuera del workspace denegado por política.';
          return 'deny';
        }
        if (nonWsPolicy === 'ask') {
          needsApproval = true;
          reason = `Acceso fuera del workspace: ${resolved}`;
        }
      }
      if (isWrite && policy === 'strict') {
        needsApproval = true;
        reason = reason || `Modificar archivo: ${path.basename(resolved)}`;
      }
    }

    if (toolCall.name === 'run_command') {
      const cmd = String(toolCall.args.CommandLine || '').trim();
      for (const denied of settings.commandDenylist) {
        if (denied && cmd.includes(denied)) {
          toolCall.approvalReason = `Comando bloqueado por lista negra (${denied})`;
          return 'deny';
        }
      }
      commandPrefix = cmd.split(/\s+/).slice(0, 2).join(' ');
      const isAllowlisted = isAutoAllowedCommand(
        cmd,
        settings.commandAllowlist,
        workspacePath,
        nonWsPolicy === 'allow',
      );
      if (policy === 'strict' || (policy === 'ask' && !isAllowlisted)) {
        needsApproval = true;
        reason = reason || `Ejecutar comando en terminal: ${cmd}`;
      }
    }

    // These run code outside the command sandbox, so the command rules above do not cover them.
    if (toolCall.name === 'run_workflow') {
      needsApproval = true;
      reason = reason || 'Ejecutar un script Python (sin sandbox). Revisa el código antes de permitirlo.';
    }
    // These keep acting in later conversations, so the user always sees them first.
    if (toolCall.name === 'create_skill') {
      needsApproval = true;
      reason = reason || `Guardar la skill "${String(toolCall.args.Name)}" para todos tus proyectos`;
    }
    if (toolCall.name === 'manage_automation' && toolCall.args.Action !== 'list') {
      needsApproval = true;
      const what = toolCall.args.Name || toolCall.args.Id || '';
      reason =
        reason ||
        `Tareas programadas · ${String(toolCall.args.Action)} "${String(what)}"${toolCall.args.Cron ? ` (${String(toolCall.args.Cron)})` : ''}`;
    }
    if (policy !== 'auto' && toolCall.name === 'call_mcp_tool') {
      needsApproval = true;
      reason = reason || `Usar la herramienta MCP ${String(toolCall.args.ServerName)}/${String(toolCall.args.ToolName)}`;
    }
    if (policy !== 'auto' && toolCall.name === 'manage_task' && toolCall.args.Action === 'send_input') {
      needsApproval = true;
      reason = reason || `Enviar entrada a un proceso en ejecución: ${String(toolCall.args.Input ?? '')}`;
    }

    const internetPolicy = project?.overrides?.internetAccess ?? settings.internetAccess;
    const usesInternet =
      ['search_web', 'web_fetch', 'browser_navigate', 'open_browser'].includes(toolCall.name) ||
      (toolCall.name === 'browser_tabs' && Boolean(toolCall.args.Url));
    if (internetPolicy === 'deny' && usesInternet && !fileUrl) {
      toolCall.approvalReason = 'Acceso a Internet deshabilitado por política.';
      return 'deny';
    }
    if (internetPolicy === 'ask' && usesInternet && !fileUrl) {
      needsApproval = true;
      reason = reason || `Acceder a Internet: ${String(toolCall.args.Url || toolCall.args.query || '')}`;
    }

    if (!needsApproval) return 'allow';

    toolCall.status = 'pending_approval';
    toolCall.approvalReason = reason || `Aprobar ejecución de ${toolCall.name}`;
    conv.runState = 'waiting_approval';
    store.saveConversation(conv);
    this.emit({ type: 'tool:approval_required', conversationId: conv.id, payload: toolCall });
    this.emit({ type: 'conversation:updated', conversationId: conv.id, payload: conv });

    const decision = await new Promise<'allow' | 'always' | 'deny'>((resolve) => {
      this.pendingApprovals.set(toolCall.id, { resolve, conversationId: conv.id, toolCall, commandPrefix });
      // Stopping the turn (or its parent) releases the wait; otherwise it would hang forever.
      const release = () => {
        if (this.pendingApprovals.delete(toolCall.id)) resolve('deny');
      };
      const signal = this.abortControllers.get(conv.id)?.signal;
      if (signal?.aborted) release();
      else signal?.addEventListener('abort', release, { once: true });
    });

    conv.runState = this.abortControllers.has(conv.id) ? 'running' : 'idle';
    store.saveConversation(conv);
    this.emit({ type: 'conversation:updated', conversationId: conv.id, payload: conv });
    return decision === 'deny' ? 'deny' : 'allow';
  }

  private async executeTool(
    conv: Conversation,
    assistantTurn: ConversationTurn,
    toolCall: ToolCallRecord,
    workspacePath: string,
    signal: AbortSignal,
  ): Promise<string | ToolExecutionOutput> {
    const args = toolCall.args;
    const isBrowserSubagent = conv.subagentType === 'browser';

    switch (toolCall.name) {
      case 'read_file': {
        const rawPath = String(args.Path || '');
        const { resolved } = this.resolveSafePath(rawPath, workspacePath);
        if (!fs.existsSync(resolved)) throw new Error(`Archivo no encontrado: ${resolved}`);
        const stat = fs.statSync(resolved);
        if (stat.isDirectory()) throw new Error(`${resolved} es un directorio; usa list_dir.`);

        return await readAnyFileMultimodal(resolved, {
          startLine: args.StartLine ? Number(args.StartLine) : undefined,
          endLine: args.EndLine ? Number(args.EndLine) : undefined,
          startPage: args.StartPage ? Number(args.StartPage) : undefined,
          endPage: args.EndPage ? Number(args.EndPage) : undefined,
          sheetIndex: args.SheetIndex ? Number(args.SheetIndex) : undefined,
          includeImages: Boolean(args.IncludeImages),
          ocr: Boolean(args.Ocr),
        });
      }

      case 'write_file': {
        const rawPath = String(args.Path || '');
        const content = String(args.Content ?? '');
        const { resolved, insideWorkspace } = this.resolveSafePath(rawPath, workspacePath);
        fs.mkdirSync(path.dirname(resolved), { recursive: true });
        fs.writeFileSync(resolved, content, 'utf-8');
        if (insideWorkspace) {
          const rel = path.relative(workspacePath, resolved);
          if (!conv.modifiedFiles.includes(rel)) conv.modifiedFiles.push(rel);
        }
        return `Archivo escrito correctamente en ${resolved} (${content.length} bytes).`;
      }

      case 'edit_file': {
        const rawPath = String(args.Path || '');
        const { resolved, insideWorkspace } = this.resolveSafePath(rawPath, workspacePath);
        if (!fs.existsSync(resolved)) throw new Error(`Archivo no encontrado: ${resolved}`);
        let updated = fs.readFileSync(resolved, 'utf-8');

        const editsList = Array.isArray(args.Edits)
          ? (args.Edits as Array<{ Target: string; Replacement: string }>)
          : [{ Target: String(args.Target ?? ''), Replacement: String(args.Replacement ?? '') }];

        for (const ed of editsList) {
          if (!ed.Target || !updated.includes(ed.Target)) {
            throw new Error(`No se encontró el bloque Target exacto en ${path.basename(resolved)}.`);
          }
          updated = updated.split(ed.Target).join(ed.Replacement ?? '');
        }

        fs.writeFileSync(resolved, updated, 'utf-8');
        if (insideWorkspace) {
          const rel = path.relative(workspacePath, resolved);
          if (!conv.modifiedFiles.includes(rel)) conv.modifiedFiles.push(rel);
        }
        return `Archivo editado correctamente (${editsList.length} cambio(s)): ${resolved}`;
      }

      case 'list_dir': {
        const rawPath = typeof args.Path === 'string' && args.Path.trim() ? args.Path : workspacePath;
        const { resolved } = this.resolveSafePath(rawPath, workspacePath);
        if (!fs.existsSync(resolved)) throw new Error(`Directorio no encontrado: ${resolved}`);
        const entries = fs
          .readdirSync(resolved, { withFileTypes: true })
          .filter((e) => e.name !== 'node_modules' && e.name !== '.git');
        return entries.map((e) => `${e.isDirectory() ? '[DIR] ' : '[FILE]'} ${e.name}`).join('\n') || '(directorio vacío)';
      }

      case 'search_files': {
        const query = String(args.Query || '').trim();
        if (!query) throw new Error('Query vacía.');
        const base =
          typeof args.Path === 'string' && args.Path
            ? this.resolveSafePath(args.Path, workspacePath).resolved
            : workspacePath;
        const files = flattenFiles(base, 10_000).filter((f) => !f.isDirectory);
        let regex: RegExp;
        try {
          regex = new RegExp(query, 'i');
        } catch {
          regex = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        }
        const hits: string[] = [];
        for (const f of files) {
          if (hits.length >= 60) break;
          try {
            const stat = fs.statSync(f.path);
            if (stat.size > 2_000_000 || looksBinary(f.path)) continue;
            const lines = fs.readFileSync(f.path, 'utf-8').split('\n');
            for (let i = 0; i < lines.length; i++) {
              if (regex.test(lines[i])) {
                hits.push(`${f.relativePath}:${i + 1}: ${lines[i].trim().slice(0, 180)}`);
                if (hits.length >= 60) break;
              }
            }
          } catch {}
        }
        return hits.length > 0 ? hits.join('\n') : `Sin coincidencias para "${query}".`;
      }

      case 'run_command': {
        const cmd = String(args.CommandLine || '').trim();
        const isDaemon = Boolean(args.IsDaemon);
        if (!cmd) throw new Error('CommandLine vacío.');
        return await this.runShellCommand(conv, cmd, workspacePath, isDaemon, signal);
      }

      case 'find_files': {
        const pattern = String(args.Pattern || '').trim();
        const base =
          typeof args.Path === 'string' && args.Path
            ? this.resolveSafePath(args.Path, workspacePath).resolved
            : workspacePath;
        const files = flattenFiles(base, 20_000);
        let regex: RegExp;
        try {
          regex = new RegExp(pattern, 'i');
        } catch {
          regex = new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        }
        const matches = files.filter((f) => regex.test(f.relativePath)).slice(0, 100);
        return matches.length > 0
          ? matches.map((m) => `${m.isDirectory ? '[DIR] ' : '[FILE]'} ${m.relativePath}`).join('\n')
          : `Sin archivos que coincidan con "${pattern}".`;
      }

      case 'manage_task': {
        const action = String(args.Action || 'list');
        const taskId = typeof args.TaskId === 'string' ? args.TaskId : '';
        if (action === 'list') {
          const tasks = store.listTasks(conv.id);
          return tasks.length > 0
            ? tasks.map((t) => `${t.id} [${t.status}] ${t.command}`).join('\n')
            : 'No hay tareas en segundo plano.';
        }
        if (action === 'status') {
          const t = store.getTask(taskId);
          if (!t) return `Tarea no encontrada: ${taskId}`;
          return `Estado: ${t.status} (exit: ${t.exitCode ?? 'n/a'})\nÚltimos logs:\n${t.logs.slice(-6000)}`;
        }
        if (action === 'send_input') {
          const proc = this.taskProcesses.get(taskId);
          if (!proc || !proc.stdin) return `No se puede enviar entrada a la tarea ${taskId}.`;
          proc.stdin.write(String(args.Input ?? ''));
          return `Entrada enviada a la tarea ${taskId}.`;
        }
        if (action === 'kill') {
          return this.killTask(taskId) ? `Tarea ${taskId} detenida.` : `Tarea no encontrada: ${taskId}`;
        }
        return 'Acción no reconocida.';
      }

      case 'write_artifact': {
        const title = String(args.Title || 'Artifact');
        const rawFilename = String(args.Filename || 'artifact.md').replace(/[^a-zA-Z0-9._-]/g, '_');
        const kind = (args.Kind as Artifact['kind']) || (rawFilename.endsWith('.html') ? 'html' : 'markdown');
        const content = String(args.Content ?? '');
        const summary = typeof args.Summary === 'string' ? args.Summary : undefined;
        const requestFeedback = Boolean(args.RequestFeedback);
        const inlineEmbed = Boolean(args.InlineEmbed);

        const dir = store.getArtifactDir(conv.id);
        const filePath = path.join(dir, rawFilename);
        fs.writeFileSync(filePath, content, 'utf-8');

        const now = new Date().toISOString();
        const existingIdx = conv.artifacts.findIndex((a) => a.filename === rawFilename);
        const artifact: Artifact = {
          id: existingIdx >= 0 ? conv.artifacts[existingIdx].id : crypto.randomUUID(),
          conversationId: conv.id,
          title,
          filename: rawFilename,
          path: filePath,
          kind,
          summary,
          requestFeedback,
          userFacing: true,
          inlineEmbed,
          content,
          createdAt: existingIdx >= 0 ? conv.artifacts[existingIdx].createdAt : now,
          updatedAt: now,
        };
        if (existingIdx >= 0) conv.artifacts[existingIdx] = artifact;
        else conv.artifacts.push(artifact);
        store.saveConversation(conv);
        this.emit({ type: 'artifact:created', conversationId: conv.id, payload: artifact });
        this.emit({ type: 'conversation:updated', conversationId: conv.id, payload: conv });
        return `Artifact "${title}" guardado en ${filePath}. ${
          inlineEmbed
            ? `Puedes mostrarlo inline usando <agent-embed src="/api/artifacts/${conv.id}/${rawFilename}"></agent-embed>.`
            : ''
        }`;
      }

      case 'update_focus': {
        conv.focus = String(args.focus || '');
        store.saveConversation(conv);
        this.emit({ type: 'conversation:updated', conversationId: conv.id, payload: conv });
        return 'OK';
      }

      case 'update_steps': {
        const steps = Array.isArray(args.steps) ? (args.steps as ChecklistStep[]) : [];
        conv.steps = steps;
        store.saveConversation(conv);
        this.emit({ type: 'conversation:updated', conversationId: conv.id, payload: conv });
        return 'OK';
      }

      case 'search_web': {
        const query = String(args.query || '').trim();
        if (!query) throw new Error('Consulta de búsqueda vacía.');
        const settings = store.getSettings();
        if (settings.internetAccess === 'deny') throw new Error('Acceso a Internet deshabilitado por política.');
        const { hits, note } = await searchWeb(query, signal, settings.searchApiKey);
        const lines = hits.map((hit, i) => `${i + 1}. **${hit.title}**\n   URL: ${hit.url}${hit.snippet ? `\n   ${hit.snippet}` : ''}`);
        return `${lines.join('\n\n') || `Sin resultados web para "${query}".`}${note ? `\n\n${note}` : ''}`;
      }

      case 'open_browser': {
        const url = String(args.Url || '');
        const title = String(args.Title || url);
        if (!/^https?:\/\//i.test(url)) throw new Error('Solo se permiten URLs http:// o https://');
        this.checkDomainPolicy(url);
        if (!conv.links.some((l) => l.url === url)) {
          conv.links.push({ title, url });
          store.saveConversation(conv);
          this.emit({ type: 'conversation:updated', conversationId: conv.id, payload: conv });
        }
        this.emit({
          type: 'notification',
          conversationId: conv.id,
          payload: { action: 'open_browser', url, title },
        });
        return `Enlace abierto en el navegador integrado: ${url}`;
      }

      case 'browser_navigate': {
        const url = String(args.Url || '');
        const fullUrl = /^(https?|file):\/\//i.test(url) ? url : `https://${url}`;
        this.checkDomainPolicy(fullUrl);
        const snap = await browserManager.navigate(fullUrl);
        if (/^https?:\/\//i.test(snap.url) && !conv.links.some((l) => l.url === snap.url)) {
          conv.links.push({ title: snap.title || snap.url, url: snap.url });
          store.saveConversation(conv);
          this.emit({ type: 'conversation:updated', conversationId: conv.id, payload: conv });
        }
        const img = args.IncludeVision || isBrowserSubagent ? browserManager.getLiveScreenshotDataUrl() : null;
        return img ? { text: formatBrowserSnapshot(snap), imageDataUrls: [img] } : formatBrowserSnapshot(snap);
      }

      case 'browser_snapshot': {
        const snap = await browserManager.snapshot();
        const img = args.IncludeVision || isBrowserSubagent ? browserManager.getLiveScreenshotDataUrl() : null;
        return img ? { text: formatBrowserSnapshot(snap), imageDataUrls: [img] } : formatBrowserSnapshot(snap);
      }

      case 'browser_click': {
        const target = String(args.Target || '');
        if (!target) throw new Error('Target vacío.');
        const snap = await browserManager.click(target);
        const img = args.IncludeVision || isBrowserSubagent ? browserManager.getLiveScreenshotDataUrl() : null;
        return img ? { text: formatBrowserSnapshot(snap), imageDataUrls: [img] } : formatBrowserSnapshot(snap);
      }

      case 'browser_hover': {
        const target = String(args.Target || '');
        if (!target) throw new Error('Target vacío.');
        const snap = await browserManager.hover(target);
        return formatBrowserSnapshot(snap);
      }

      case 'browser_select': {
        const target = String(args.Target || '');
        const value = String(args.Value || '');
        if (!target) throw new Error('Target vacío.');
        const snap = await browserManager.selectOption(target, value);
        return formatBrowserSnapshot(snap);
      }

      case 'browser_wait': {
        const snap = await browserManager.waitFor({
          text: typeof args.Text === 'string' ? args.Text : undefined,
          selector: typeof args.Selector === 'string' ? args.Selector : undefined,
          ms: args.Ms ? Number(args.Ms) : undefined,
        });
        return formatBrowserSnapshot(snap);
      }

      case 'browser_type': {
        const target = String(args.Target || '');
        const text = String(args.Text ?? '');
        const submit = Boolean(args.Submit);
        const snap = await browserManager.type(target, text, submit);
        return formatBrowserSnapshot(snap);
      }

      case 'browser_scroll': {
        const dir = (args.Direction as 'up' | 'down' | 'top' | 'bottom') || 'down';
        const amt = Number(args.Amount) || 650;
        const snap = await browserManager.scroll(dir, amt);
        return formatBrowserSnapshot(snap);
      }

      case 'browser_press_key': {
        const key = String(args.Key || 'Enter');
        const snap = await browserManager.pressKey(key);
        return formatBrowserSnapshot(snap);
      }

      case 'browser_eval': {
        const script = String(args.Script || '');
        const { result, snapshot } = await browserManager.evaluate(script);
        return `Resultado JS:\n${JSON.stringify(result, null, 2)?.slice(0, 6000) ?? String(result)}\n\n${formatBrowserSnapshot(snapshot)}`;
      }

      case 'browser_screenshot': {
        const fullPage = Boolean(args.FullPage);
        const filename = `browser_shot_${Date.now()}.png`;
        const savePath = path.join(store.getArtifactDir(conv.id), filename);
        const snap = await browserManager.screenshot(savePath, fullPage);
        const art: Artifact = {
          id: crypto.randomUUID(),
          conversationId: conv.id,
          title: String(args.Title || `Captura: ${snap.title || snap.url}`),
          filename,
          path: savePath,
          kind: 'image',
          summary: `Captura en vivo de ${snap.url}`,
          userFacing: false,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        conv.artifacts.push(art);
        store.saveConversation(conv);
        this.emit({ type: 'artifact:created', conversationId: conv.id, payload: art });
        this.emit({ type: 'conversation:updated', conversationId: conv.id, payload: conv });
        const img = browserManager.getLiveScreenshotDataUrl();
        return {
          text: `Captura guardada como Artifact "${art.title}" (${savePath}). URL actual: ${snap.url}`,
          imageDataUrls: img ? [img] : undefined,
        };
      }

      case 'browser_tabs': {
        const action = String(args.Action || 'new');
        let snap: BrowserSnapshot;
        if (action === 'new' && typeof args.Url === 'string' && args.Url) {
          this.checkDomainPolicy(/^(https?|file):\/\//i.test(args.Url) ? args.Url : `https://${args.Url}`);
        }
        if (action === 'new') snap = await browserManager.newTab(typeof args.Url === 'string' ? args.Url : undefined);
        else if (action === 'switch') snap = await browserManager.switchTab(Number(args.Index) || 0);
        else if (action === 'back') snap = await browserManager.goBack();
        else snap = await browserManager.goForward();
        return formatBrowserSnapshot(snap);
      }

      case 'schedule': {
        const secs = Math.max(2, Math.min(86_400, Number(args.DurationSeconds) || 30));
        const prompt = String(args.Prompt || '');
        if (!prompt) throw new Error('Prompt del temporizador vacío.');
        const fire = () => {
          const current = store.getConversation(conv.id);
          if (!current) return;
          // Never run two turns at once in the same conversation.
          if (current.runState !== 'idle') return arm(5000);
          void this.sendUserMessage(conv.id, { content: `[TEMPORIZADOR DISPARADO]: ${prompt}` });
        };
        const arm = (ms: number) => {
          const timer = setTimeout(() => {
            this.timers.delete(timer);
            fire();
          }, ms);
          this.timers.add(timer);
        };
        arm(secs * 1000);
        return `Temporizador programado para dentro de ${secs} segundos. Se pierde si se cierra la app.`;
      }

      case 'generate_image': {
        const prompt = String(args.Prompt || '').trim();
        const html = typeof args.Html === 'string' && args.Html.trim() ? args.Html : null;
        const width = Math.max(256, Math.min(2048, Number(args.Width) || 1024));
        const height = Math.max(256, Math.min(2048, Number(args.Height) || 1024));
        const title = String(args.Title || prompt.slice(0, 56) || 'Imagen generada');
        const filename = `gen_img_${Date.now()}.png`;
        const savePath = path.join(store.getArtifactDir(conv.id), filename);
        const settings = store.getSettings();

        let generatedVia = 'dibujo local';
        if (html) {
          await browserManager.renderHtmlToPng(html, savePath, width, height);
        } else {
          const image = await generateWithProvider(settings, prompt, width, height, signal);
          fs.writeFileSync(savePath, image.data);
          generatedVia = image.via;
        }

        const art: Artifact = {
          id: crypto.randomUUID(),
          conversationId: conv.id,
          title,
          filename,
          path: savePath,
          kind: 'image',
          summary: `Generada vía ${generatedVia}: ${prompt.slice(0, 120)}`,
          userFacing: true,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        conv.artifacts.push(art);
        store.saveConversation(conv);
        this.emit({ type: 'artifact:created', conversationId: conv.id, payload: art });
        this.emit({ type: 'conversation:updated', conversationId: conv.id, payload: conv });

        const dataUrl = `data:image/png;base64,${fs.readFileSync(savePath).toString('base64')}`;
        return {
          text: `Imagen generada (${generatedVia}) y guardada como Artifact "${title}" en ${savePath}.`,
          imageDataUrls: [dataUrl],
        };
      }

      case 'create_pdf': {
        const { resolved: output, insideWorkspace } = this.resolveSafePath(String(args.OutputPath || ''), workspacePath);
        if (!/\.pdf$/i.test(output)) throw new Error('OutputPath debe terminar en .pdf.');
        const allowed = (file: string) =>
          !isSensitivePath(file) && (isInside(workspacePath, file) || isInside(store.getArtifactDir(conv.id), file));
        let html = String(args.Html || '');
        let baseDir = workspacePath;
        if (!html && args.SourcePath) {
          const source = this.resolveSafePath(String(args.SourcePath), workspacePath).resolved;
          if (!allowed(source)) throw new Error('SourcePath debe estar dentro del workspace.');
          html = fs.readFileSync(source, 'utf-8');
          baseDir = path.dirname(source);
        }
        if (!html.trim()) throw new Error('Indica Html o SourcePath.');
        await browserManager.renderHtmlToPdf(inlineLocalImages(html, baseDir, allowed), output, Boolean(args.Landscape));
        const rel = path.relative(workspacePath, output);
        if (insideWorkspace && !conv.modifiedFiles.includes(rel)) conv.modifiedFiles.push(rel);
        return `PDF creado en ${output} (${Math.ceil(fs.statSync(output).size / 1024)} KB). Revísalo con read_file e IncludeImages: true.`;
      }

      case 'create_skill': {
        const [name, description, body] = [args.Name, args.Description, args.Instructions].map((v) => String(v || '').trim());
        if (!name || !description || !body) throw new Error('Name, Description e Instructions son obligatorios.');
        const skill = createUserSkill(name, description, body);
        this.emit({ type: 'customizations:updated', payload: null });
        return `Skill guardada en ${skill.path}. Se usa escribiendo /${skill.name} en el chat.`;
      }

      case 'manage_automation': {
        return this.manageAutomation(conv, args);
      }

      case 'create_theme': {
        const label = String(args.Name || '').trim();
        const colors = { background: args.Background, card: args.Card, foreground: args.Foreground, primary: args.Primary };
        for (const [key, value] of Object.entries(colors)) {
          if (!/^#[0-9a-f]{6}$/i.test(String(value))) throw new Error(`Color inválido en ${key}: usa #rrggbb.`);
        }
        const id = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
        if (!id) throw new Error('Name no es válido.');
        const seeds = { ...(colors as Record<string, string>), sidebar: String(args.Background) };
        store.saveCustomTheme({ id, label, mode: args.Mode === 'light' ? 'light' : 'dark', seeds });
        store.updateSettings({ themeId: id });
        this.emit({ type: 'customizations:updated', payload: null });
        this.emit({ type: 'settings:updated', payload: null });
        return `Tema "${label}" creado y aplicado. Se puede cambiar en Plugins → Temas.`;
      }

      case 'web_fetch': {
        const url = String(args.Url || '');
        if (!/^https?:\/\//i.test(url)) throw new Error('URL inválida.');
        this.checkDomainPolicy(url);
        const resp = await fetch(url, {
          headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36' },
          signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
        });
        const type = resp.headers.get('content-type') || '';
        if (/^(image|audio|video|font)\/|pdf|zip|octet-stream|officedocument/i.test(type)) {
          throw new Error(`La URL es un archivo (${type}). Descárgalo con run_command (curl -L -o) y ábrelo con read_file.`);
        }
        const raw = await resp.text();
        const cleaned = (/html|xml/i.test(type) ? htmlToText(raw) : raw).slice(0, 12_000);
        return `HTTP ${resp.status} (${url}):\n${cleaned}`;
      }

      case 'ask_question': {
        const questions = Array.isArray(args.questions) ? (args.questions as AskQuestionItem[]) : [];
        if (questions.length === 0) return 'No se especificaron preguntas.';
        const qId = crypto.randomUUID();
        assistantTurn.pendingQuestion = {
          id: qId,
          toolCallId: toolCall.id,
          questions,
          answered: false,
        };
        conv.runState = 'waiting_approval';
        store.saveConversation(conv);
        this.emit({ type: 'question:asked', conversationId: conv.id, payload: assistantTurn.pendingQuestion });
        this.emit({ type: 'conversation:updated', conversationId: conv.id, payload: conv });

        const answers = await new Promise<Record<string, string | string[]>>((resolve) => {
          this.pendingQuestions.set(qId, { resolve });
          const release = () => {
            if (this.pendingQuestions.delete(qId)) resolve({});
          };
          if (signal.aborted) release();
          else signal.addEventListener('abort', release, { once: true });
        });
        if (signal.aborted) throw new Error('Pregunta cancelada.');
        assistantTurn.pendingQuestion.answered = true;
        assistantTurn.pendingQuestion.answers = answers;
        conv.runState = 'running';
        store.saveConversation(conv);
        this.emit({ type: 'conversation:updated', conversationId: conv.id, payload: conv });
        return `Respuestas del usuario:\n${JSON.stringify(answers, null, 2)}`;
      }

      case 'define_subagent': {
        const name = String(args.Name || '').trim();
        const description = String(args.Description || '');
        const systemPrompt = String(args.SystemPrompt || '');
        if (!name || !systemPrompt) throw new Error('Name y SystemPrompt son obligatorios.');
        this.customSubagents.set(name, { name, description, systemPrompt });
        return `Subagente personalizado "${name}" registrado para esta sesión.`;
      }

      case 'invoke_subagent': {
        const role = String(args.Role || 'Subagent');
        const typeName = String(args.TypeName || 'self');
        const prompt = String(args.Prompt || '');
        const subModel = typeof args.Model === 'string' && args.Model ? args.Model : conv.model;
        return await this.runSubagent(conv, { role, typeName, prompt, model: subModel }, signal);
      }

      case 'send_message': {
        const recipient = String(args.Recipient || '').trim();
        const message = String(args.Message || '').trim();
        if (!recipient || !message) throw new Error('Recipient y Message son obligatorios.');
        const targetConv = store.getConversation(recipient);
        if (!targetConv) throw new Error(`Subagente no encontrado: ${recipient}`);
        const reply = await this.sendUserMessage(recipient, {
          content: message,
          isSubagent: true,
          parentSignal: signal,
        });
        return `Respuesta del subagente ${targetConv.subagentRole || recipient} (${recipient}):\n\n${reply}`;
      }

      case 'manage_subagents': {
        const action = String(args.Action || 'list');
        const list = store.listSubagents(conv.id);
        if (action === 'list') {
          return list.length > 0
            ? list.map((s) => `${s.conversationId} [${s.status}] ${s.role} (${s.typeName}, ${s.model})`).join('\n')
            : 'No hay subagentes en esta conversación.';
        }
        if (action === 'kill_all') {
          for (const s of list) {
            this.cancelConversation(s.conversationId);
            s.status = 'done';
            store.upsertSubagent(s);
            this.emit({ type: 'subagent:updated', conversationId: conv.id, payload: s });
          }
          return `Se detuvieron ${list.length} subagente(s).`;
        }
        const ids = Array.isArray(args.ConversationIds) ? (args.ConversationIds as string[]) : [];
        for (const id of ids) {
          this.cancelConversation(id);
        }
        return `Subagente(s) detenidos: ${ids.join(', ') || '(ninguno)'}.`;
      }

      case 'run_workflow': {
        const script = String(args.Script || '');
        const wfArgs = (args.Args && typeof args.Args === 'object' ? args.Args : {}) as Record<string, unknown>;
        if (!script.trim()) throw new Error('Script Python vacío.');
        const res = await executePythonWorkflow({
          script,
          cwd: workspacePath,
          serverUrl: `http://127.0.0.1:${SERVER_PORT}`,
          parentConversationId: conv.id,
          defaultModel: conv.model || store.getSettings().defaultModel,
          args: wfArgs,
          signal,
        });
        if (!res.ok) throw new Error(`Workflow falló:\n${res.output}`);
        return res.output.slice(0, 18_000);
      }

      case 'swarm': {
        return await this.handleSwarmTool(conv, args, workspacePath, signal);
      }

      case 'call_mcp_tool': {
        const serverName = String(args.ServerName || '');
        const toolName = String(args.ToolName || '');
        const toolArgs = (args.Arguments && typeof args.Arguments === 'object' ? args.Arguments : {}) as Record<
          string,
          unknown
        >;
        const result = await mcpManager.callTool(serverName, toolName, toolArgs);
        return JSON.stringify(result, null, 2).slice(0, 18_000);
      }

      case 'list_mcp_resources': {
        const serverName = String(args.ServerName || '');
        const srv = mcpManager.listServers().find((s) => s.name === serverName);
        if (!srv) throw new Error(`Servidor MCP no encontrado: ${serverName}`);
        return srv.resources.length > 0
          ? srv.resources.map((r) => `- ${r.uri} (${r.name || 'recurso'}, ${r.mimeType || 'text/plain'})`).join('\n')
          : `El servidor MCP "${serverName}" no expone recursos.`;
      }

      case 'read_mcp_resource': {
        const serverName = String(args.ServerName || '');
        const uri = String(args.Uri || '');
        const res = await mcpManager.readResource(serverName, uri);
        return JSON.stringify(res, null, 2).slice(0, 18_000);
      }

      default:
        throw new Error(`Herramienta desconocida: ${toolCall.name}`);
    }
  }

  private manageAutomation(conv: Conversation, args: Record<string, unknown>): string {
    const action = String(args.Action || 'list');
    const all = store.listAutomations();
    if (action === 'list') {
      return (
        all
          .map((a) => `${a.id} [${a.enabled ? 'activa' : 'desactivada'}] ${a.displayName} (${a.cron}) próxima: ${a.enabled ? a.nextRunAt || '?' : '-'}`)
          .join('\n') || 'No hay tareas programadas.'
      );
    }
    if (action === 'create') {
      const [name, cron, prompt] = [args.Name, args.Cron, args.Prompt].map((v) => String(v || '').trim());
      if (!name || !cron || !prompt) throw new Error('Name, Cron y Prompt son obligatorios.');
      if (cron.split(/\s+/).length !== 5) throw new Error('Cron debe tener 5 campos: minuto hora día mes día-semana.');
      const created: AutomationConfig = {
        id: crypto.randomUUID().slice(0, 10),
        displayName: name,
        description: cron,
        cron,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
        prompt,
        projectId: conv.projectId,
        model: conv.model,
        reuseConversation: Boolean(args.ReuseConversation),
        enabled: true,
        runs: [],
      };
      store.upsertAutomation(created);
      automationScheduler.syncAll();
      const saved = store.listAutomations().find((a) => a.id === created.id) || created;
      if (saved.lastStatus === 'error') {
        store.deleteAutomation(created.id);
        throw new Error(saved.lastError || 'Cron inválido.');
      }
      this.emit({ type: 'automation:updated', payload: saved });
      return `Tarea "${name}" creada y activa (id ${saved.id}). Próxima ejecución: ${saved.nextRunAt}. Solo se ejecuta con la app abierta.`;
    }

    const target = all.find((a) => a.id === String(args.Id || ''));
    if (!target) throw new Error('No existe ninguna tarea con ese Id. Usa Action: list.');
    if (action === 'run') {
      void automationScheduler.triggerNow(target.id);
      return `Tarea "${target.displayName}" en marcha en su propia conversación.`;
    }
    if (action === 'delete') {
      store.deleteAutomation(target.id);
      automationScheduler.syncAll();
      this.emit({ type: 'customizations:updated', payload: null });
      return `Tarea "${target.displayName}" eliminada.`;
    }
    if (action === 'enable' || action === 'disable') {
      target.enabled = action === 'enable';
      store.upsertAutomation(target);
      automationScheduler.syncAll();
      this.emit({ type: 'automation:updated', payload: target });
      return `Tarea "${target.displayName}" ${target.enabled ? 'activada' : 'desactivada'}.`;
    }
    throw new Error(`Acción no reconocida: ${action}`);
  }

  private emitSwarm(conversationId: string) {
    const state = this.getSwarmState(conversationId);
    if (state) {
      this.emit({ type: 'swarm:updated', conversationId, payload: state });
    }
  }

  private async handleSwarmTool(
    conv: Conversation,
    args: Record<string, unknown>,
    workspacePath: string,
    signal: AbortSignal,
  ): Promise<string> {
    let swarm = this.swarms.get(conv.id);
    if (!swarm) {
      swarm = { title: 'Swarm Local', board: [], workers: new Map() };
      this.swarms.set(conv.id, swarm);
    }

    const action = String(args.action || 'status');
    if (action === 'title') {
      swarm.title = String(args.title || swarm.title);
      this.emitSwarm(conv.id);
      return `Swarm renombrado a "${swarm.title}".`;
    }
    if (action === 'post') {
      const text = String(args.brief || '');
      swarm.board.push({ from: 'coordinator', text, at: new Date().toISOString() });
      this.emitSwarm(conv.id);
      return `Mensaje publicado en la pizarra del swarm.`;
    }
    if (action === 'kill') {
      const name = String(args.name || '');
      const w = swarm.workers.get(name);
      if (w) {
        w.status = 'killed';
        if (w.conversationId) this.cancelConversation(w.conversationId);
        if (w.worktreePath && fs.existsSync(w.worktreePath)) {
          await execFileAsync('git', ['worktree', 'remove', '--force', w.worktreePath], { cwd: workspacePath }).catch(
            () => {},
          );
        }
        this.emitSwarm(conv.id);
        return `Worker "${name}" terminado.`;
      }
      return `Worker "${name}" no encontrado.`;
    }
    if (action === 'add') {
      const baseName = String(args.name || 'worker');
      const brief = String(args.brief || '');
      const model = typeof args.model === 'string' && args.model ? args.model : conv.model;
      const wsMode = String(args.workspace || 'inherit');
      const count = Math.max(1, Math.min(8, Number(args.n) || 1));
      const tasks: (string | null)[] =
        Array.isArray(args.tasks) && args.tasks.length > 0
          ? (args.tasks as string[])
          : Array.from({ length: count }, () => null);

      const results = await Promise.all(
        tasks.map(async (slice, idx) => {
          const workerName = tasks.length > 1 ? `${baseName}-${idx + 1}` : baseName;
          const fullBrief = slice ? `${brief}\n\nObjetivo asignado: ${slice}` : brief;

          // Optional git worktree isolation for parallel authors ("share" or "branch")
          let worktreePath: string | undefined;
          if ((wsMode === 'share' || wsMode === 'branch') && fs.existsSync(path.join(workspacePath, '.git'))) {
            const wtDir = path.join(store.getArtifactDir(conv.id), 'worktrees', `${workerName}-${Date.now()}`);
            try {
              fs.mkdirSync(path.dirname(wtDir), { recursive: true });
              await execFileAsync('git', ['worktree', 'add', '--detach', wtDir], { cwd: workspacePath });
              worktreePath = wtDir;
            } catch {
              worktreePath = undefined;
            }
          }

          swarm!.workers.set(workerName, { name: workerName, status: 'working', model, worktreePath });
          swarm!.board.push({ from: 'coordinator', text: `@${workerName} ${fullBrief}`, at: new Date().toISOString() });
          this.emitSwarm(conv.id);
          try {
            const out = await this.runSubagent(
              conv,
              {
                role: `Swarm · ${workerName}`,
                typeName: 'self',
                prompt: `Eres el worker "${workerName}" del swarm "${swarm!.title}".${
                  worktreePath ? `\nTrabaja en tu copia aislada (git worktree): ${worktreePath}` : ''
                }\nPizarra reciente:\n${swarm!.board
                  .slice(-6)
                  .map((b) => `[${b.from}]: ${b.text}`)
                  .join('\n')}\n\nTu misión:\n${fullBrief}`,
                model,
                workspaceOverride: worktreePath,
              },
              signal,
            );
            const entry = swarm!.workers.get(workerName);
            if (entry) entry.status = 'done';
            swarm!.board.push({ from: workerName, text: out.slice(0, 1200), at: new Date().toISOString() });
            this.emitSwarm(conv.id);
            return `### @${workerName}${worktreePath ? ` (worktree: ${worktreePath})` : ''}\n${out}`;
          } catch (err) {
            const entry = swarm!.workers.get(workerName);
            if (entry) entry.status = 'error';
            this.emitSwarm(conv.id);
            return `### @${workerName} (ERROR)\n${err instanceof Error ? err.message : String(err)}`;
          }
        }),
      );
      return results.join('\n\n');
    }

    // status
    const workersList = Array.from(swarm.workers.values()).map((w) => `- ${w.name}: ${w.status} (${w.model})`);
    return `Swarm "${swarm.title}"\nWorkers:\n${workersList.join('\n') || '(ninguno)'}\nMensajes en pizarra: ${swarm.board.length}`;
  }

  private runShellCommand(
    conv: Conversation,
    command: string,
    cwd: string,
    isDaemon: boolean,
    signal: AbortSignal,
  ): Promise<string> {
    return new Promise((resolve) => {
      const settings = store.getSettings();
      const project = store.getProject(conv.projectId);
      const effectivePolicy = project?.overrides?.executionPolicy || settings.executionPolicy;
      const sandboxEnabled = effectivePolicy === 'full' ? false : (project?.overrides?.sandboxMode ?? settings.sandboxMode);
      const allowNetwork = (project?.overrides?.internetAccess ?? settings.internetAccess) !== 'deny';

      const taskId = crypto.randomUUID().slice(0, 8);
      const task: BackgroundTask = {
        id: taskId,
        conversationId: conv.id,
        command,
        cwd,
        status: 'running',
        isDaemon,
        logs: '',
        startedAt: new Date().toISOString(),
      };
      store.upsertTask(task);
      this.emit({ type: 'task:updated', conversationId: conv.id, payload: task });

      const spawnSpec = buildSandboxedSpawnArgs({
        command,
        workspacePath: cwd,
        artifactsDir: store.getArtifactDir(conv.id),
        sandboxEnabled,
        allowNetwork,
      });

      const proc = spawn(spawnSpec.bin, spawnSpec.args, {
        cwd,
        env: { ...process.env },
      });
      this.taskProcesses.set(taskId, proc);

      let resolved = false;
      const finishResolve = (msg: string) => {
        if (!resolved) {
          resolved = true;
          resolve(msg);
        }
      };

      const appendLog = (chunk: Buffer) => {
        const str = chunk.toString('utf-8');
        task.logs = (task.logs + str).slice(-40_000);
        store.upsertTask(task);
        this.emit({ type: 'task:updated', conversationId: conv.id, payload: task });
      };

      proc.stdout.on('data', appendLog);
      proc.stderr.on('data', appendLog);

      const waitTimer = setTimeout(
        () => {
          finishResolve(
            `El comando sigue ejecutándose en segundo plano (TaskId: ${taskId}). Usa manage_task para ver su estado o detenerlo.\nSalida parcial:\n${task.logs.slice(-4000)}`,
          );
        },
        isDaemon ? 2500 : 12_000,
      );

      proc.on('close', (code) => {
        clearTimeout(waitTimer);
        spawnSpec.cleanup();
        this.taskProcesses.delete(taskId);
        task.exitCode = code;
        task.status = code === 0 ? 'done' : 'error';
        task.endedAt = new Date().toISOString();
        store.upsertTask(task);
        this.emit({ type: 'task:updated', conversationId: conv.id, payload: task });
        finishResolve(`Exit code: ${code}\n${task.logs.slice(-14_000) || '(sin salida)'}`);
      });

      proc.on('error', (err) => {
        clearTimeout(waitTimer);
        spawnSpec.cleanup();
        this.taskProcesses.delete(taskId);
        task.status = 'error';
        task.logs += `\n[Error]: ${err.message}`;
        task.endedAt = new Date().toISOString();
        store.upsertTask(task);
        this.emit({ type: 'task:updated', conversationId: conv.id, payload: task });
        finishResolve(`Error al ejecutar comando: ${err.message}`);
      });

      if (signal.aborted && !isDaemon) {
        try {
          proc.kill('SIGTERM');
        } catch {}
      }
      signal.addEventListener(
        'abort',
        () => {
          if (!isDaemon && task.status === 'running') {
            try {
              proc.kill('SIGTERM');
            } catch {}
          }
        },
        { once: true },
      );
    });
  }

  public async runWorkflowAgentTurn(params: {
    parentConversationId: string;
    conversationId?: string | null;
    role: string;
    typeName?: string;
    model?: string;
    prompt: string;
    schema?: Record<string, unknown> | string | null;
  }): Promise<{ conversationId: string; result: unknown; usage: Conversation['usage'] }> {
    const parentConv = store.getConversation(params.parentConversationId);
    let subConv = params.conversationId ? store.getConversation(params.conversationId) : undefined;
    if (!subConv) {
      subConv = store.createConversation({
        projectId: parentConv?.projectId ?? store.getProjects()[0]?.id ?? null,
        parentConversationId: params.parentConversationId,
        subagentRole: params.role,
        subagentType: params.typeName || 'self',
        title: `[Workflow] ${params.role}`,
        model: params.model || parentConv?.model || store.getSettings().defaultModel,
        effort: parentConv?.effort || 'medium',
        mode: 'agent',
      });
    }

    const summary: SubagentSummary = {
      id: subConv.id,
      conversationId: subConv.id,
      parentConversationId: params.parentConversationId,
      role: params.role,
      typeName: params.typeName || 'workflow',
      model: subConv.model,
      status: 'running',
      prompt: params.prompt,
      createdAt: subConv.createdAt,
      updatedAt: new Date().toISOString(),
    };
    store.upsertSubagent(summary);
    this.emit({ type: 'subagent:updated', conversationId: params.parentConversationId, payload: summary });

    const schemaInstruction =
      params.schema && (typeof params.schema === 'string' || (params.schema as { type?: string }).type !== 'string')
        ? `\n\nIMPORTANTE: Devuelve EXCLUSIVAMENTE JSON válido que cumpla este esquema:\n${
            typeof params.schema === 'string' ? params.schema : JSON.stringify(params.schema)
          }`
        : '';

    try {
      const raw = await this.sendUserMessage(subConv.id, {
        content: `${params.prompt}${schemaInstruction}`,
        isSubagent: true,
      });

      let parsed: unknown = raw;
      if (schemaInstruction) {
        const jsonMatch = raw.match(/```(?:json)?\s*([\s\S]*?)```/) || [null, raw];
        try {
          parsed = JSON.parse((jsonMatch[1] || raw).trim());
        } catch {
          parsed = raw;
        }
      }

      summary.status = 'done';
      summary.result = raw.slice(0, 600);
      summary.updatedAt = new Date().toISOString();
      store.upsertSubagent(summary);
      this.emit({ type: 'subagent:updated', conversationId: params.parentConversationId, payload: summary });

      const fresh = store.getConversation(subConv.id);
      return {
        conversationId: subConv.id,
        result: parsed,
        usage: fresh?.usage || { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
      };
    } catch (err) {
      summary.status = 'error';
      summary.result = err instanceof Error ? err.message : String(err);
      summary.updatedAt = new Date().toISOString();
      store.upsertSubagent(summary);
      this.emit({ type: 'subagent:updated', conversationId: params.parentConversationId, payload: summary });
      throw err;
    }
  }

  private async runSubagent(
    parentConv: Conversation,
    params: { role: string; typeName: string; prompt: string; model: string; workspaceOverride?: string },
    parentSignal: AbortSignal,
  ): Promise<string> {
    const customDef = this.customSubagents.get(params.typeName);
    const builtinExtra =
      params.typeName === 'browser'
        ? 'Eres el subagente visual de navegador: navega con browser_navigate, inspecciona capturas visuales y elementos [e1]..[e90], interactúa paso a paso y devuelve evidencias concretas.'
        : params.typeName === 'research'
          ? 'Eres un subagente de investigación en solo lectura: explora archivos, documentación y web sin modificar código fuente, devolviendo hallazgos estructurados con rutas y líneas exactas.'
          : undefined;

    const subConv = store.createConversation({
      projectId: parentConv.projectId,
      parentConversationId: parentConv.id,
      subagentRole: params.role,
      subagentType: params.typeName,
      title: `[Subagent] ${params.role}`,
      model: params.model,
      effort: parentConv.effort,
      mode: 'agent',
    });

    const summary: SubagentSummary = {
      id: subConv.id,
      conversationId: subConv.id,
      parentConversationId: parentConv.id,
      role: params.role,
      typeName: params.typeName,
      model: params.model,
      status: 'running',
      prompt: params.prompt,
      createdAt: subConv.createdAt,
      updatedAt: subConv.updatedAt,
    };
    store.upsertSubagent(summary);
    this.emit({ type: 'subagent:updated', conversationId: parentConv.id, payload: summary });

    try {
      const result = await this.sendUserMessage(subConv.id, {
        content: params.prompt,
        isSubagent: true,
        extraSystemPrompt: customDef?.systemPrompt || builtinExtra,
        workspaceOverride: params.workspaceOverride,
        parentSignal,
      });
      summary.status = 'done';
      summary.result = result;
      summary.updatedAt = new Date().toISOString();
      store.upsertSubagent(summary);
      this.emit({ type: 'subagent:updated', conversationId: parentConv.id, payload: summary });
      return `Subagente "${params.role}" completado (ConversationId: ${subConv.id}):\n\n${result}`;
    } catch (err) {
      summary.status = 'error';
      summary.result = err instanceof Error ? err.message : String(err);
      summary.updatedAt = new Date().toISOString();
      store.upsertSubagent(summary);
      this.emit({ type: 'subagent:updated', conversationId: parentConv.id, payload: summary });
      throw err;
    }
  }

  private async compactConversationTurns(conv: Conversation, model: string, signal?: AbortSignal): Promise<string> {
    if (conv.turns.length <= 6) {
      return 'La conversación es corta; no necesita compactación todavía.';
    }
    const settings = store.getSettings();
    const older = conv.turns.slice(0, -4);
    const kept = conv.turns.slice(-4);
    const transcript = older
      .map((t) => `[${t.role.toUpperCase()}]: ${(t.content || '').slice(0, 1200)}`)
      .join('\n')
      .slice(0, 28_000);

    let summaryText = `Resumen automático de ${older.length} turnos previos.`;
    try {
      const res = await streamUniversalCompletion({
        settings,
        model,
        effort: 'low',
        temperature: 0.2,
        maxTokens: 1200,
        signal,
        messages: [
          {
            role: 'system',
            content:
              'Resume de forma técnica y densa la conversación anterior en Markdown: 1) Objetivo del usuario, 2) Archivos creados/modificados y decisiones clave, 3) Hallazgos importantes, 4) Estado actual y pendientes. Sé conciso pero no pierdas rutas ni detalles técnicos.',
          },
          { role: 'user', content: transcript },
        ],
      });
      if (res.content.trim()) summaryText = res.content.trim();
    } catch {}

    conv.turns = [
      {
        id: crypto.randomUUID(),
        role: 'system',
        content: `## Contexto compactado (${older.length} turnos anteriores)\n\n${summaryText}`,
        createdAt: new Date().toISOString(),
      },
      ...kept,
    ];
    conv.summary = summaryText.slice(0, 300);
    store.saveConversation(conv);
    this.emit({ type: 'conversation:updated', conversationId: conv.id, payload: conv });
    return `Contexto compactado con resumen inteligente (${older.length} turnos sintetizados).`;
  }

  /** Keeps attached files on disk so tools can read and edit the originals. */
  private saveAttachments(conv: Conversation, attachments: Attachment[]) {
    const dir = path.join(store.getArtifactDir(conv.id), 'uploads');
    for (const att of attachments) {
      const base64 = att.dataUrl?.match(/^data:[^,]*;base64,(.*)$/s)?.[1];
      delete att.path;
      if (!base64) continue;
      const name = path.basename(att.name).replace(/[^\p{L}\p{N}._ -]/gu, '_').replace(/^\.+/, '') || 'archivo';
      const file = path.join(dir, `${crypto.randomBytes(3).toString('hex')}-${name}`);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(file, Buffer.from(base64, 'base64'));
      att.path = file;
      if (!att.mimeType.startsWith('image/')) delete att.dataUrl;
    }
  }

  public async sendUserMessage(
    conversationId: string,
    opts: {
      content: string;
      mentions?: MentionRef[];
      attachments?: Attachment[];
      quotedText?: string;
      modelOverride?: string;
      modeOverride?: Conversation['mode'];
      effortOverride?: Conversation['effort'];
      isSubagent?: boolean;
      extraSystemPrompt?: string;
      workspaceOverride?: string;
      parentSignal?: AbortSignal;
    },
  ): Promise<string> {
    const conv = store.getConversation(conversationId);
    if (!conv) throw new Error('Conversación no encontrada');

    const settings = store.getSettings();
    const project = store.getProject(conv.projectId);
    const workspacePath = opts.workspaceOverride || project?.path || process.cwd();

    if (opts.modelOverride) conv.model = opts.modelOverride;
    if (opts.modeOverride) conv.mode = opts.modeOverride;
    if (opts.effortOverride) conv.effort = opts.effortOverride;

    const activeModel = conv.model || settings.defaultModel;

    if (opts.content.trim() === '/compact') {
      return await this.compactConversationTurns(conv, activeModel);
    }

    // Automatic smart compaction before overflowing local/cloud context
    const threshold = settings.autoCompactThreshold || 85_000;
    const lastTurnPromptTokens = conv.turns.slice().reverse().find((t) => t.usage?.promptTokens)?.usage?.promptTokens || 0;
    if (!opts.isSubagent && activeModel && lastTurnPromptTokens > threshold && conv.turns.length > 8) {
      await this.compactConversationTurns(conv, activeModel);
    }

    const isFirstTurn = conv.turns.length === 0;
    if (opts.attachments && opts.attachments.length > 0) {
      this.saveAttachments(conv, opts.attachments);
      conv.uploads = [...conv.uploads, ...opts.attachments];
    }

    const userTurn: ConversationTurn = {
      id: crypto.randomUUID(),
      role: 'user',
      content: opts.content,
      mentions: opts.mentions,
      attachments: opts.attachments,
      quotedText: opts.quotedText,
      createdAt: new Date().toISOString(),
    };
    conv.turns.push(userTurn);

    if (conv.turns.filter((t) => t.role === 'user').length === 1 && conv.title === 'Nueva conversación') {
      conv.title = opts.content.replace(/^\/\w+\s*/, '').trim().slice(0, 64) || 'Nueva conversación';
    }

    const ctrl = new AbortController();
    this.abortControllers.set(conv.id, ctrl);
    if (opts.parentSignal) {
      opts.parentSignal.addEventListener('abort', () => ctrl.abort(), { once: true });
    }

    conv.runState = 'running';
    conv.focus = 'Analizando petición...';
    store.saveConversation(conv);
    this.emit({ type: 'conversation:updated', conversationId: conv.id, payload: conv });

    if (!activeModel) {
      const errTurn: ConversationTurn = {
        id: crypto.randomUUID(),
        role: 'assistant',
        content:
          '⚠️ No hay ningún modelo seleccionado. Abre **Ajustes → Proveedores y Modelos** para conectar oMLX o añadir una API key oficial (Anthropic, Gemini u OpenAI).',
        createdAt: new Date().toISOString(),
      };
      conv.turns.push(errTurn);
      conv.runState = 'idle';
      conv.focus = '';
      store.saveConversation(conv);
      this.emit({ type: 'conversation:updated', conversationId: conv.id, payload: conv });
      return errTurn.content;
    }

    // SessionStart lifecycle hooks
    if (isFirstTurn) {
      const startHooks = await runLifecycleEventHooks({
        event: 'SessionStart',
        workspacePath,
        conversationId: conv.id,
        extra: { modelName: activeModel },
      });
      for (const msg of startHooks.injectedMessages) {
        conv.turns.unshift({
          id: crypto.randomUUID(),
          role: 'system',
          content: msg,
          createdAt: new Date().toISOString(),
        });
      }
    }

    const systemPrompt = this.buildSystemPrompt(conv, workspacePath, opts.isSubagent, opts.extraSystemPrompt);
    const messages: OpenAIMessage[] = [{ role: 'system', content: systemPrompt }];

    const skills = discoverSkills(workspacePath);
    for (const turn of conv.turns) {
      if (turn.role === 'system') {
        messages.push({ role: 'system', content: turn.content });
      } else if (turn.role === 'user') {
        let userText = turn.content;
        const slashMatch = userText.trim().match(/^(\/[\w-]+)/);
        if (slashMatch && SLASH_PROMPTS[slashMatch[1].toLowerCase()]) {
          userText = `${SLASH_PROMPTS[slashMatch[1].toLowerCase()]}\n\nPetición del usuario:\n${userText}`;
        } else if (slashMatch) {
          const skill = skills.find((sk) => sk.name === slashMatch[1].slice(1));
          if (skill) userText = `${skillInstructions(skill)}\n\nPetición del usuario:\n${userText}`;
        }
        if (turn.quotedText) {
          userText = `Texto citado:\n> ${turn.quotedText}\n\n${userText}`;
        }
        if (turn.mentions && turn.mentions.length > 0) {
          const mentionContext: string[] = [];
          for (const m of turn.mentions) {
            const skill = m.type === 'skill' ? skills.find((sk) => sk.path === m.value) : undefined;
            if (skill) {
              mentionContext.push(skillInstructions(skill));
            } else if (m.type === 'file') {
              try {
                const { resolved } = this.resolveSafePath(m.value, workspacePath);
                if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
                  if (looksBinary(resolved) || /\.(pdf|rtf)$/i.test(resolved)) {
                    mentionContext.push(`Archivo mencionado @${m.label}: ${resolved} (ábrelo con read_file)`);
                    continue;
                  }
                  const snippet = fs.readFileSync(resolved, 'utf-8').slice(0, 12_000);
                  mentionContext.push(`### Archivo mencionado @${m.label} (${resolved})\n\`\`\`\n${snippet}\n\`\`\``);
                }
              } catch {}
            } else {
              mentionContext.push(`Referencia mencionada: @${m.type}:${m.label} (${m.value})`);
            }
          }
          if (mentionContext.length > 0) {
            userText += `\n\nContexto adjunto por menciones:\n${mentionContext.join('\n\n')}`;
          }
        }

        const imageAttachments = (turn.attachments || []).filter((a) => a.mimeType.startsWith('image/') && a.dataUrl);
        const textAttachments = (turn.attachments || []).filter((a) => a.textContent);
        if (textAttachments.length > 0) {
          userText +=
            '\n\nArchivos adjuntos:\n' +
            textAttachments.map((a) => `--- ${a.name} ---\n${a.textContent?.slice(0, 15_000)}`).join('\n\n');
        }

        const savedAttachments = (turn.attachments || []).filter((a) => a.path);
        if (savedAttachments.length > 0) {
          userText += `\n\nArchivos adjuntos guardados en disco (ábrelos con read_file):\n${savedAttachments
            .map((a) => `- ${a.name}: ${a.path}`)
            .join('\n')}`;
        }

        if (imageAttachments.length > 0) {
          messages.push({
            role: 'user',
            content: [
              { type: 'text', text: userText },
              ...imageAttachments.map((img) => ({
                type: 'image_url' as const,
                image_url: { url: img.dataUrl! },
              })),
            ],
          });
        } else {
          messages.push({ role: 'user', content: userText });
        }
      } else if (turn.role === 'assistant') {
        if (turn.toolCalls && turn.toolCalls.length > 0) {
          messages.push({
            role: 'assistant',
            content: turn.content || null,
            tool_calls: turn.toolCalls.map((tc) => ({
              id: tc.id,
              type: 'function',
              function: { name: tc.name, arguments: JSON.stringify(tc.args) },
            })),
          });
          for (const tc of turn.toolCalls) {
            messages.push({
              role: 'tool',
              tool_call_id: tc.id,
              name: tc.name,
              content: tc.error ? `ERROR: ${tc.error}` : tc.output || 'OK',
            });
          }
        } else {
          messages.push({ role: 'assistant', content: turn.content });
        }
      }
    }

    const tools = this.getToolSpecs(opts.isSubagent);
    const maxRounds = opts.isSubagent ? 30 : 80;
    const guard = new RepeatGuard();
    let answerNow = false;
    let finalAssistantText = '';
    let stopContinuations = 0;

    try {
      for (let round = 0; round < maxRounds; round++) {
        if (ctrl.signal.aborted) break;

        // PreInvocation hooks
        const preHook = await runLifecycleEventHooks({
          event: 'PreInvocation',
          workspacePath,
          conversationId: conv.id,
          extra: { invocationNum: round, modelName: activeModel },
        });
        for (const msg of preHook.injectedMessages) {
          messages.push({ role: 'system', content: msg });
        }
        if (preHook.terminationBehavior === 'terminate') break;

        // Out of steps or stuck in a loop: one last call without tools, so the user always gets an answer.
        if (guard.refusals >= 3 || round === maxRounds - 1) {
          answerNow = true;
          messages.push({
            role: 'user',
            content:
              '[AVISO DE LA APP, no es del usuario] Ya no puedes usar más herramientas en este turno. Responde ahora a la petición del usuario con lo que has encontrado y lo que sabes. Distingue lo confirmado de lo que no has podido comprobar, y di qué falta por hacer si queda algo.',
          });
        }
        fitContext(messages, threshold);

        const roundModel =
          conv.mode === 'orchestrator' && !opts.isSubagent
            ? round === 0
              ? settings.orchestratorPlannerModel || activeModel
              : settings.orchestratorExecutorModel || activeModel
            : activeModel;

        const assistantTurn: ConversationTurn = {
          id: crypto.randomUUID(),
          role: 'assistant',
          model: roundModel,
          content: '',
          thinking: '',
          toolCalls: [],
          createdAt: new Date().toISOString(),
        };
        conv.turns.push(assistantTurn);
        store.saveConversation(conv);
        this.emit({ type: 'conversation:updated', conversationId: conv.id, payload: conv });

        const request = () => streamUniversalCompletion({
          settings,
          model: roundModel,
          messages,
          // Anthropic needs the definitions whenever the conversation contains tool calls.
          tools: answerNow && detectModelProvider(roundModel).provider !== 'anthropic' ? [] : tools,
          effort: conv.effort,
          temperature: conv.effort === 'low' ? 0.2 : 0.35,
          signal: ctrl.signal,
          onContentDelta: (delta) => {
            assistantTurn.content += delta;
            this.emit({
              type: 'turn:delta',
              conversationId: conv.id,
              payload: { turnId: assistantTurn.id, delta },
            });
          },
          onThinkingDelta: (delta) => {
            assistantTurn.thinking = (assistantTurn.thinking || '') + delta;
            this.emit({
              type: 'turn:thinking',
              conversationId: conv.id,
              payload: { turnId: assistantTurn.id, delta },
            });
          },
        });
        let completion: Awaited<ReturnType<typeof request>>;
        for (let attempt = 0; ; attempt++) {
          try {
            completion = await request();
            break;
          } catch (err) {
            // The model's limit is smaller than expected: shorten old results and try again.
            if (attempt >= 3 || !isContextError(err) || !fitContext(messages, estimateTokens(messages) * 0.6)) throw err;
          }
        }
        if (answerNow) {
          completion.toolCalls = [];
          completion.content ||= 'No he conseguido terminar esta tarea. Prueba a pedírmela en partes más pequeñas o con otro modelo.';
        }

        assistantTurn.content = completion.content;
        assistantTurn.thinking = completion.thinking;
        assistantTurn.usage = completion.usage;
        conv.usage.promptTokens += completion.usage.promptTokens;
        conv.usage.completionTokens += completion.usage.completionTokens;
        conv.usage.totalTokens += completion.usage.totalTokens;
        finalAssistantText = completion.content;

        if (completion.toolCalls.length === 0) {
          store.saveConversation(conv);
          // Stop lifecycle hooks
          const stopHook = await runLifecycleEventHooks({
            event: 'Stop',
            workspacePath,
            conversationId: conv.id,
            extra: { terminationReason: 'NO_TOOL_CALL', continuationActive: stopContinuations > 0 },
          });
          if (stopHook.stopDecision === 'continue' && stopContinuations < 3 && !answerNow) {
            stopContinuations++;
            messages.push({ role: 'assistant', content: completion.content });
            messages.push({
              role: 'system',
              content: stopHook.stopReason || 'Continúa hasta completar todas las verificaciones.',
            });
            continue;
          }
          break;
        }

        messages.push({
          role: 'assistant',
          content: completion.content || null,
          tool_calls: completion.toolCalls,
        });

        const canRunBatchParallel =
          completion.toolCalls.length > 1 &&
          completion.toolCalls.every((tc) => PARALLEL_SAFE_TOOLS.has(tc.function.name));

        const runSingleToolCall = async (tc: (typeof completion.toolCalls)[number]) => {
          let parsedArgs: Record<string, unknown> = {};
          try {
            parsedArgs = tc.function.arguments ? (JSON.parse(tc.function.arguments) as Record<string, unknown>) : {};
          } catch {
            parsedArgs = { raw: tc.function.arguments };
          }

          const record: ToolCallRecord = {
            id: tc.id,
            name: tc.function.name,
            args: parsedArgs,
            status: 'running',
            summary: typeof parsedArgs.toolSummary === 'string' ? parsedArgs.toolSummary : undefined,
            startedAt: new Date().toISOString(),
          };
          assistantTurn.toolCalls!.push(record);
          store.saveConversation(conv);
          this.emit({ type: 'tool:start', conversationId: conv.id, payload: { turnId: assistantTurn.id, toolCall: record } });

          const repeated = guard.check(record.name, parsedArgs);
          if (repeated) {
            record.status = 'error';
            record.error = repeated;
            record.endedAt = new Date().toISOString();
            store.saveConversation(conv);
            this.emit({ type: 'tool:end', conversationId: conv.id, payload: { turnId: assistantTurn.id, toolCall: record } });
            return {
              toolMessage: { role: 'tool' as const, tool_call_id: tc.id, name: record.name, content: `ERROR: ${repeated}` },
              visionImages: [] as string[],
            };
          }

          const approval = await this.requestApprovalIfNeeded(conv, record, workspacePath);
          if (approval === 'deny') {
            record.status = 'denied';
            record.error = record.approvalReason || 'Ejecución rechazada por el usuario o política.';
            record.endedAt = new Date().toISOString();
            store.saveConversation(conv);
            this.emit({ type: 'tool:end', conversationId: conv.id, payload: { turnId: assistantTurn.id, toolCall: record } });
            return {
              toolMessage: {
                role: 'tool' as const,
                tool_call_id: tc.id,
                name: tc.function.name,
                content: `DENIED: ${record.error}`,
              },
              visionImages: [] as string[],
            };
          }

          record.status = 'running';
          this.emit({ type: 'tool:start', conversationId: conv.id, payload: { turnId: assistantTurn.id, toolCall: record } });

          try {
            const rawOut = await this.executeTool(conv, assistantTurn, record, workspacePath, ctrl.signal);
            let output = typeof rawOut === 'string' ? rawOut : rawOut.text;
            const visionImages = typeof rawOut === 'string' ? [] : rawOut.imageDataUrls || [];
            const postTool = await runPostToolHooks({
              workspacePath,
              conversationId: conv.id,
              toolName: record.name,
              args: record.args,
            });
            if (typeof postTool.overwriteResult === 'string') {
              output = postTool.overwriteResult;
            }
            output += guard.note(record.name, parsedArgs, output);
            record.status = 'done';
            record.output = output;
            record.endedAt = new Date().toISOString();
            store.saveConversation(conv);
            this.emit({ type: 'tool:end', conversationId: conv.id, payload: { turnId: assistantTurn.id, toolCall: record } });
            return {
              toolMessage: {
                role: 'tool' as const,
                tool_call_id: tc.id,
                name: tc.function.name,
                content: output.slice(0, 20_000),
              },
              visionImages,
            };
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            await runPostToolHooks({
              workspacePath,
              conversationId: conv.id,
              toolName: record.name,
              args: record.args,
              error: msg,
            });
            guard.note(record.name, parsedArgs, msg);
            record.status = 'error';
            record.error = msg;
            record.endedAt = new Date().toISOString();
            store.saveConversation(conv);
            this.emit({ type: 'tool:end', conversationId: conv.id, payload: { turnId: assistantTurn.id, toolCall: record } });
            return {
              toolMessage: {
                role: 'tool' as const,
                tool_call_id: tc.id,
                name: tc.function.name,
                content: `ERROR: ${msg}`,
              },
              visionImages: [] as string[],
            };
          }
        };

        const batchResults = canRunBatchParallel
          ? await Promise.all(completion.toolCalls.map((tc) => runSingleToolCall(tc)))
          : await (async () => {
              const out: Array<Awaited<ReturnType<typeof runSingleToolCall>>> = [];
              for (const tc of completion.toolCalls) {
                if (ctrl.signal.aborted) break;
                out.push(await runSingleToolCall(tc));
              }
              return out;
            })();

        const injectedVision: string[] = [];
        for (const r of batchResults) {
          messages.push(r.toolMessage);
          injectedVision.push(...r.visionImages);
        }

        // Inject multimodal tool outputs (images, scanned PDFs, video frames, live Chrome screenshots) into VLM context
        if (injectedVision.length > 0) {
          messages.push({
            role: 'user',
            content: [
              {
                type: 'text',
                text: `[Visión multimodal adjunta automáticamente por la herramienta (${injectedVision.length} imagen(es)). Inspecciónala(s) directamente para responder con precisión.]`,
              },
              ...injectedVision.slice(0, 4).map((url) => ({
                type: 'image_url' as const,
                image_url: { url },
              })),
            ],
          });
        }

        // PostInvocation hooks
        const postHook = await runLifecycleEventHooks({
          event: 'PostInvocation',
          workspacePath,
          conversationId: conv.id,
          extra: { invocationNum: round, modelName: activeModel },
        });
        for (const msg of postHook.injectedMessages) {
          messages.push({ role: 'system', content: msg });
        }
        if (postHook.terminationBehavior === 'terminate') break;
      }
    } catch (err) {
      if (!ctrl.signal.aborted) {
        const errMsg = err instanceof Error ? err.message : String(err);
        conv.turns.push({
          id: crypto.randomUUID(),
          role: 'assistant',
          content: `❌ **Error del proveedor de IA**: ${errMsg}\n\nRevisa **Ajustes → Proveedores y Modelos**.`,
          createdAt: new Date().toISOString(),
        });
      }
    } finally {
      this.abortControllers.delete(conv.id);
      conv.runState = 'idle';
      conv.focus = '';
      store.saveConversation(conv);
      this.emit({ type: 'conversation:updated', conversationId: conv.id, payload: conv });
      if (!opts.isSubagent) {
        this.emit({
          type: 'notification',
          conversationId: conv.id,
          payload: { action: 'turn_done', title: conv.title, text: finalAssistantText.slice(0, 160) },
        });
      }
    }

    return finalAssistantText;
  }
}
