// Studio's MCP server: lets an AI agent the user runs (Claude Code, Claude
// Desktop or any MCP client) read the open project and send proposals to the
// Assist drawer. It speaks MCP's Streamable HTTP transport, without sessions
// or server-sent events: every request is one JSON-RPC message (or a batch)
// POSTed to /mcp, answered with JSON. It listens only on 127.0.0.1, while
// the project window is open, and only answers requests
// that carry its token, so other programs and web pages cannot use it.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { ASSIST_INSTRUCTIONS, ASSIST_TOOLS, type AssistResult } from './assist-tools.js';

/** The MCP protocol versions this server speaks, newest first. */
export const MCP_VERSIONS = ['2025-06-18', '2025-03-26'];
/** The port Studio asks for first, so an agent's saved configuration keeps working. */
export const MCP_PORT = 47615;
const MAX_BODY = 4 * 1024 * 1024;

type JsonRpc = {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: { protocolVersion?: string; name?: string; arguments?: Record<string, unknown> };
};
type Reply = { jsonrpc: '2.0'; id: string | number | null; result?: unknown; error?: unknown };

/** Runs one tool call; the page carries it out. */
export type CallTool = (name: string, args: Record<string, unknown>) => Promise<AssistResult>;

/** A new random token for the server. */
export const newToken = () => randomBytes(24).toString('base64url');

/** Whether a header's bearer token is `token`, compared in constant time. */
export function authorized(header: string | undefined, token: string): boolean {
  const given = Buffer.from(/^Bearer (.+)$/.exec(header ?? '')?.[1] ?? '');
  const wanted = Buffer.from(token);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}

/**
 * Answers one JSON-RPC message, or returns undefined for a notification
 * (which gets no answer).
 */
export async function answer(
  message: JsonRpc,
  callTool: CallTool,
  version: string,
): Promise<Reply | undefined> {
  if (message.id === undefined || message.id === null) return undefined;
  const id = message.id;
  const ok = (result: unknown): Reply => ({ jsonrpc: '2.0', id, result });
  const fail = (code: number, text: string): Reply => ({
    jsonrpc: '2.0',
    id,
    error: { code, message: text },
  });
  switch (message.method) {
    case 'initialize': {
      const asked = message.params?.protocolVersion ?? '';
      return ok({
        protocolVersion: MCP_VERSIONS.includes(asked) ? asked : MCP_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'clementina-studio', version },
        instructions: ASSIST_INSTRUCTIONS,
      });
    }
    case 'ping':
      return ok({});
    case 'tools/list':
      return ok({ tools: ASSIST_TOOLS });
    case 'tools/call': {
      const name = message.params?.name;
      if (!ASSIST_TOOLS.some((t) => t.name === name)) return fail(-32602, `Unknown tool: ${name}`);
      try {
        return ok(await callTool(name!, message.params?.arguments ?? {}));
      } catch (error) {
        return ok({ content: [{ type: 'text', text: String(error) }], isError: true });
      }
    }
    default:
      return fail(-32601, `Method not found: ${message.method}`);
  }
}

function send(res: ServerResponse, status: number, body?: unknown) {
  res.writeHead(status, body === undefined ? {} : { 'Content-Type': 'application/json' });
  res.end(body === undefined ? undefined : JSON.stringify(body));
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('Request too large'));
        req.destroy();
      } else chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/** The MCP server, running while the project window is open. */
export class AssistMcpServer {
  private server: Server | undefined;
  port: number | undefined;
  /** When an agent last called, for the drawer's status line. */
  lastCall: number | undefined;

  constructor(
    private callTool: CallTool,
    private token: () => string,
    private version: string,
  ) {}

  get url() {
    return this.port ? `http://127.0.0.1:${this.port}/mcp` : undefined;
  }

  /** Starts listening, on MCP_PORT when it is free, else on any free port. */
  async start(): Promise<string> {
    if (this.server) return this.url!;
    const server = createServer((req, res) => void this.handle(req, res));
    const listen = (port: number) =>
      new Promise<number>((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', () => {
          server.off('error', reject);
          resolve((server.address() as { port: number }).port);
        });
      });
    try {
      this.port = await listen(MCP_PORT);
    } catch {
      this.port = await listen(0);
    }
    this.server = server;
    return this.url!;
  }

  stop() {
    this.server?.close();
    this.server = undefined;
    this.port = undefined;
  }

  private async handle(req: IncomingMessage, res: ServerResponse) {
    // A web page can reach 127.0.0.1 too: refuse any request a browser made
    // (it sends Origin), or one whose Host is not this server (DNS rebinding).
    const host = req.headers.host ?? '';
    if (req.headers.origin || !/^(127\.0\.0\.1|localhost):\d+$/.test(host))
      return send(res, 403, { error: 'Forbidden' });
    if (new URL(req.url ?? '/', 'http://127.0.0.1').pathname !== '/mcp')
      return send(res, 404, { error: 'Not found' });
    if (!authorized(req.headers.authorization, this.token()))
      return send(res, 401, { error: 'Missing or wrong token' });
    // No server-sent event stream and no sessions to end.
    if (req.method !== 'POST') return send(res, 405, { error: 'Use POST' });
    let messages: JsonRpc | JsonRpc[];
    try {
      messages = JSON.parse(await readBody(req));
    } catch {
      return send(res, 400, {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error' },
      });
    }
    this.lastCall = Date.now();
    const list = Array.isArray(messages) ? messages : [messages];
    const replies = (
      await Promise.all(list.map((m) => answer(m, this.callTool, this.version)))
    ).filter((r): r is Reply => r !== undefined);
    if (!replies.length) return send(res, 202);
    send(res, 200, Array.isArray(messages) ? replies : replies[0]);
  }
}
