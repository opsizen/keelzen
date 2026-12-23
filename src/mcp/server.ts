// MCP over Streamable HTTP (stateless, JSON responses): every registry command is a tool; dots become underscores.
import { z } from 'zod';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { hasScope } from '../core/instance.js';
import { describe, execute, getCommand, listCommands, toolName, type Ctx } from '../commands/registry.js';
import { VERSION } from '../core/platform.js';

/**
 * The SDK checks answers to elicitation forms with a JSON Schema validator; its default (ajv) generates code from strings,
 * which Workers forbid. Keelzen never asks for elicitation, so it needs no validator.
 */
const noElicitation = { getValidator: (): never => { throw new Error('Keelzen does not use MCP elicitation.'); } };

const schemaCache = new Map<string, unknown>();
export function inputJsonSchema(name: string): any {
  if (!schemaCache.has(name)) {
    const cmd = getCommand(name)!;
    let s: any;
    try {
      s = z.toJSONSchema(cmd.input, { unrepresentable: 'any', io: 'input' });
      delete s.$schema;
    } catch {
      s = { type: 'object' };
    }
    if (s.type !== 'object') s = { type: 'object' };
    schemaCache.set(name, s);
  }
  return schemaCache.get(name);
}

export function toolList(ctx: Ctx) {
  return listCommands()
    .filter((c) => hasScope(ctx.actor.scopes, c.scope) && (!c.instance || ctx.actor.scopes.includes('admin')))
    .map((c) => ({
      name: toolName(c.name),
      title: c.title,
      description: [c.title + '.', describe(c, ctx.platform), c.example !== undefined ? `Example input: ${JSON.stringify(c.example)}` : '', `(scope: ${c.scope}${c.write ? ', writes draft' : ''})`].filter(Boolean).join(' '),
      inputSchema: inputJsonSchema(c.name),
      annotations: { readOnlyHint: !c.write, destructiveHint: !!c.destructive, idempotentHint: !c.write, openWorldHint: c.name === 'media.upload' },
    }));
}

function buildServer(ctx: Ctx): Server {
  let siteName = 'Keelzen';
  try {
    if (ctx.siteSlug) siteName = ctx.platform.site(ctx.siteSlug).settings().name;
  } catch { /* instance-level session */ }
  const server = new Server(
    { name: 'keelzen', title: `Keelzen — ${siteName}`, version: VERSION },
    {
      capabilities: { tools: {} },
      jsonSchemaValidator: noElicitation,
      instructions: `Tools to build and run the website "${siteName}" on Keelzen. Call site_guide first for rules and workflow. All edits go to the draft; run validate before reporting done; publish only when the site owner asks (a task that asks for a published site does). Style with tokens and classes, never inline styles or scripts.`,
    },
  );
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: toolList(ctx) }));
  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const res = await execute(ctx, req.params.name, req.params.arguments ?? {});
    return { content: [{ type: 'text', text: JSON.stringify(res, null, 1) }], isError: !res.ok, structuredContent: res as any };
  });
  return server;
}

/** Handle one authenticated HTTP request to /mcp. `maxBodyBytes` must match the HTTP API cap (media uploads send base64). */
export async function handleMcp(req: Request, ctx: Ctx, opts: { maxBodyBytes?: number } = {}): Promise<Response> {
  const server = buildServer(ctx);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true, ...(opts.maxBodyBytes ? { maxRequestBodySize: opts.maxBodyBytes } : {}) });
  await server.connect(transport);
  try {
    return await transport.handleRequest(req);
  } finally {
    // JSON-response mode has finished writing; close a little later so nothing in flight is cut.
    setTimeout(() => void server.close().catch(() => undefined), 1000);
  }
}
