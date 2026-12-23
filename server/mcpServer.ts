// Standalone MCP server (own port) exposing the session host tools to external
// MCP clients such as OpenClaw. Stateless Streamable HTTP: a fresh server per
// POST, so there's no MCP session to expire across agent-remote restarts.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { HostToolSet } from "./adapters/types.js";
import type { McpConfig } from "./config.js";
import { zodParam } from "./hostToolSchema.js";

export const MCP_DEFAULT_PORT = 4001;
/** Listens on all interfaces by default: OpenClaw reaches us from a container. */
export const MCP_DEFAULT_HOST = "0.0.0.0";
const MCP_PATH = "/mcp";

/** Constant-time `Authorization: Bearer <token>` check. */
export function bearerOk(header: string | undefined, token: string): boolean {
  if (!token || !header?.startsWith("Bearer ")) return false;
  const given = Buffer.from(header.slice(7).trim());
  const want = Buffer.from(token);
  return given.length === want.length && timingSafeEqual(given, want);
}

function buildServer(set: HostToolSet): McpServer {
  const server = new McpServer(
    { name: set.name, version: "1.0.0" },
    set.instructions ? { instructions: set.instructions } : undefined,
  );
  for (const t of set.tools) {
    server.registerTool(
      t.name,
      {
        description: t.description,
        inputSchema: Object.fromEntries(Object.entries(t.params).map(([k, p]) => [k, zodParam(p)])),
        ...(t.readOnly ? { annotations: { readOnlyHint: true } } : {}),
      },
      async (args: Record<string, unknown>) => {
        try {
          return { content: [{ type: "text" as const, text: await t.run(args) }] };
        } catch (e) {
          return { content: [{ type: "text" as const, text: (e as Error).message }], isError: true };
        }
      },
    );
  }
  return server;
}

const reply = (res: ServerResponse, status: number, message: string) => {
  if (res.headersSent) return res.end();
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message }, id: null }));
};

/** Starts the server, or returns null (logged) when it must not run. */
export function startMcpServer(
  cfg: McpConfig,
  tools: () => HostToolSet,
): ReturnType<typeof createServer> | null {
  if (!cfg.token?.trim()) {
    console.error("[mcp] mcp.token is empty in config.json — MCP server not started");
    return null;
  }
  const token = cfg.token.trim();
  const http = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    try {
      if ((req.url ?? "").split("?")[0] !== MCP_PATH) return reply(res, 404, "Not found");
      if (!bearerOk(req.headers.authorization, token)) {
        res.setHeader("www-authenticate", "Bearer");
        return reply(res, 401, "Unauthorized");
      }
      // Stateless: no server-initiated stream (GET) or session to end (DELETE).
      if (req.method !== "POST") {
        res.setHeader("allow", "POST");
        return reply(res, 405, "Method not allowed");
      }
      const server = buildServer(tools());
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on("close", () => {
        void transport.close();
        void server.close();
      });
      await server.connect(transport);
      await transport.handleRequest(req, res);
    } catch (e) {
      console.error("[mcp] request failed:", e);
      reply(res, 500, "Internal error");
    }
  });
  const host = cfg.host ?? MCP_DEFAULT_HOST;
  const port = cfg.port ?? MCP_DEFAULT_PORT;
  http.on("error", (e) => console.error(`[mcp] server error on ${host}:${port}:`, e));
  http.listen(port, host, () => console.log(`[mcp] MCP server on http://${host}:${port}${MCP_PATH}`));
  return http;
}
