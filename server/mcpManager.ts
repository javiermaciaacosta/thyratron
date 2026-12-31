import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { McpServerConfig } from './types.ts';

const MCP_CONFIG_PATH = path.join(os.homedir(), '.thyratron', 'mcp_config.json');

interface StoredMcpFile {
  mcpServers: Record<
    string,
    {
      command?: string;
      args?: string[];
      env?: Record<string, string>;
      url?: string;
      enabled?: boolean;
    }
  >;
}

export class McpManager {
  private servers = new Map<string, McpServerConfig>();
  private clients = new Map<string, Client>();

  constructor() {
    this.loadConfigs();
  }

  public loadConfigs() {
    if (!fs.existsSync(MCP_CONFIG_PATH)) {
      fs.mkdirSync(path.dirname(MCP_CONFIG_PATH), { recursive: true });
      fs.writeFileSync(MCP_CONFIG_PATH, JSON.stringify({ mcpServers: {} }, null, 2), 'utf-8');
      return;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(MCP_CONFIG_PATH, 'utf-8')) as StoredMcpFile;
      const entries = parsed.mcpServers || {};
      for (const [name, spec] of Object.entries(entries)) {
        const existing = this.servers.get(name);
        this.servers.set(name, {
          id: name,
          name,
          transport: spec.url ? 'http' : 'stdio',
          command: spec.command,
          args: spec.args || [],
          env: spec.env || {},
          url: spec.url,
          enabled: spec.enabled !== false,
          status: existing?.status || 'disconnected',
          error: existing?.error,
          tools: existing?.tools || [],
          resources: existing?.resources || [],
        });
      }
    } catch {}
  }

  private saveConfigs() {
    const mcpServers: StoredMcpFile['mcpServers'] = {};
    for (const srv of this.servers.values()) {
      mcpServers[srv.name] =
        srv.transport === 'http'
          ? { url: srv.url, enabled: srv.enabled }
          : { command: srv.command, args: srv.args, env: srv.env, enabled: srv.enabled };
    }
    fs.mkdirSync(path.dirname(MCP_CONFIG_PATH), { recursive: true });
    fs.writeFileSync(MCP_CONFIG_PATH, JSON.stringify({ mcpServers }, null, 2), 'utf-8');
  }

  public listServers(): McpServerConfig[] {
    return Array.from(this.servers.values());
  }

  public async upsertServer(input: {
    name: string;
    transport: 'stdio' | 'http';
    command?: string;
    args?: string[];
    env?: Record<string, string>;
    url?: string;
    enabled?: boolean;
  }): Promise<McpServerConfig> {
    await this.disconnectServer(input.name);
    const srv: McpServerConfig = {
      id: input.name,
      name: input.name,
      transport: input.transport,
      command: input.command,
      args: input.args || [],
      env: input.env || {},
      url: input.url,
      enabled: input.enabled !== false,
      status: 'disconnected',
      tools: [],
      resources: [],
    };
    this.servers.set(srv.name, srv);
    this.saveConfigs();
    if (srv.enabled) {
      await this.connectServer(srv.name);
    }
    return this.servers.get(srv.name)!;
  }

  public async removeServer(name: string): Promise<boolean> {
    await this.disconnectServer(name);
    const existed = this.servers.delete(name);
    this.saveConfigs();
    return existed;
  }

  public async connectAllEnabled() {
    for (const srv of this.servers.values()) {
      if (srv.enabled && srv.status !== 'connected') {
        await this.connectServer(srv.name).catch(() => {});
      }
    }
  }

  public async connectServer(name: string): Promise<McpServerConfig | undefined> {
    const srv = this.servers.get(name);
    if (!srv) return undefined;
    await this.disconnectServer(name);

    try {
      const client = new Client({ name: 'thyratron', version: '1.2.1' }, { capabilities: {} });
      if (srv.transport === 'http' && srv.url) {
        const transport = new StreamableHTTPClientTransport(new URL(srv.url));
        await client.connect(transport);
      } else if (srv.command) {
        const transport = new StdioClientTransport({
          command: srv.command,
          args: srv.args || [],
          env: { ...process.env, ...(srv.env || {}) } as Record<string, string>,
        });
        await client.connect(transport);
      } else {
        throw new Error('Configuración de transporte MCP incompleta');
      }

      const toolsRes = await client.listTools().catch(() => ({ tools: [] }));
      const resRes = await client.listResources().catch(() => ({ resources: [] }));

      srv.tools = (toolsRes.tools || []).map((t) => {
        const meta = (t as unknown as { _meta?: Record<string, unknown> })._meta;
        const uiMeta = meta?.ui as Record<string, unknown> | undefined;
        const agyMeta = meta?.['com.google.antigravity/ui'] as Record<string, unknown> | undefined;
        const uiResourceUri =
          (typeof uiMeta?.resourceUri === 'string' && uiMeta.resourceUri) ||
          (typeof meta?.['ui/resourceUri'] === 'string' && (meta['ui/resourceUri'] as string)) ||
          undefined;
        const entrypoints = Array.isArray(agyMeta?.entrypoints)
          ? (agyMeta.entrypoints as { type: 'aux_pane' | 'global'; title?: string }[])
          : undefined;

        return {
          name: t.name,
          description: t.description,
          inputSchema: t.inputSchema as Record<string, unknown> | undefined,
          uiResourceUri,
          entrypoints,
        };
      });

      srv.resources = (resRes.resources || []).map((r) => ({
        uri: r.uri,
        name: r.name,
        mimeType: r.mimeType,
      }));

      srv.status = 'connected';
      srv.error = undefined;
      this.clients.set(name, client);
    } catch (err) {
      srv.status = 'error';
      srv.error = err instanceof Error ? err.message : String(err);
    }
    return srv;
  }

  public async disconnectServer(name: string) {
    const client = this.clients.get(name);
    if (client) {
      try {
        await client.close();
      } catch {}
      this.clients.delete(name);
    }
    const srv = this.servers.get(name);
    if (srv) {
      srv.status = 'disconnected';
    }
  }

  public async callTool(serverName: string, toolName: string, args: Record<string, unknown>) {
    const client = this.clients.get(serverName);
    if (!client) {
      throw new Error(`Servidor MCP "${serverName}" no está conectado.`);
    }
    return client.callTool({ name: toolName, arguments: args });
  }

  public async readResource(serverName: string, uri: string) {
    const client = this.clients.get(serverName);
    if (!client) {
      throw new Error(`Servidor MCP "${serverName}" no está conectado.`);
    }
    return client.readResource({ uri });
  }
}

export const mcpManager = new McpManager();
