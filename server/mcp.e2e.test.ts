// The external MCP server end to end: a real MCP SDK client over Streamable HTTP
// against startMcpServer, the real SessionManager and session tools, and a FAKE
// chat harness that echoes each prompt. No LLM endpoint, no tokens — e2e only
// because it opens a port and spawns the manager's session plumbing.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { SessionManager } from "./sessions/manager.js";
import { attachSessionTools, externalAssistant } from "./sessionTools.js";
import { startMcpServer } from "./mcpServer.js";
import { normalizeFolder } from "./paths.js";
import type { ChatSession, HarnessAdapter } from "./adapters/types.js";
import type { ChatEvent } from "../shared/protocol.js";

const TOKEN = "test-token-123";
const folder = normalizeFolder(mkdtempSync(join(tmpdir(), "mcp-e2e-")));

function fakeAdapters(): Map<string, HarnessAdapter> {
  const adapter = {
    id: "fake",
    name: "Fake",
    invocation: () => ({ command: process.execPath, args: ["-e", ""] }),
    createChatSession: (): ChatSession => {
      let emit: (e: ChatEvent) => void = () => {};
      let n = 0;
      return {
        start(h) {
          emit = h.onEvent;
        },
        action(a) {
          if (a.type !== "prompt") return;
          const id = String(++n);
          emit({ type: "user-message", message: { id: `u${id}`, role: "user", parts: [{ type: "text", text: a.text }], createdAt: Date.now() } });
          emit({ type: "assistant-start", messageId: `a${id}` });
          emit({ type: "part-start", kind: "text" });
          emit({ type: "part-delta", kind: "text", delta: `echo: ${a.text}` });
          emit({ type: "assistant-end" });
        },
        close() {},
      };
    },
  } as HarnessAdapter;
  return new Map([["fake", adapter]]);
}

const manager = new SessionManager(fakeAdapters());
const tools = attachSessionTools(manager, () => [folder]);
const http = startMcpServer({ enabled: true, port: 0, host: "127.0.0.1", token: TOKEN }, () =>
  tools.externalTools("test", externalAssistant({ permissions: { enabled: true } })),
)!;
let url: URL;
let client: Client;

const call = async (name: string, args: Record<string, unknown> = {}) => {
  const r = (await client.callTool({ name, arguments: args })) as {
    content: { type: string; text: string }[];
    isError?: boolean;
  };
  return { error: !!r.isError, text: r.content[0]?.text ?? "" };
};

beforeAll(async () => {
  await new Promise<void>((r) => (http.listening ? r() : http.once("listening", () => r())));
  url = new URL(`http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`);
  client = new Client({ name: "e2e", version: "0" });
  await client.connect(
    new StreamableHTTPClientTransport(url, { requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } } }),
  );
});

afterAll(async () => {
  await client?.close();
  http.close();
  for (const s of manager.list()) manager.remove(s.id);
});

describe("external MCP server", () => {
  it("refuses requests without the bearer token", async () => {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    expect(res.status).toBe(401);
    const wrong = await fetch(url, { method: "POST", headers: { authorization: "Bearer nope" }, body: "{}" });
    expect(wrong.status).toBe(401);
  });

  it("lists the session tools plus list_folders", async () => {
    const names = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(names).toEqual(
      ["answer_session", "list_folders", "list_sessions", "run_auto_pr", "send_to_session", "spawn_session", "stop_session", "wait_session"].sort(),
    );
  });

  it("list_folders names the allowlist and harnesses", async () => {
    const r = JSON.parse((await call("list_folders")).text);
    expect(r.folders).toEqual([folder]);
    expect(r.harnesses).toEqual([{ id: "fake", name: "Fake" }]);
  });

  it("requires a folder, and only an open one", async () => {
    expect(await call("spawn_session", { harness: "fake", prompt: "hi" })).toMatchObject({
      error: true,
      text: expect.stringMatching(/folder/),
    });
    expect((await call("spawn_session", { harness: "fake", prompt: "hi", folder: "/nope" })).error).toBe(true);
  });

  it("spawns, waits for the reply, follows up and stops", async () => {
    const spawned = JSON.parse((await call("spawn_session", { harness: "fake", prompt: "hello", folder })).text);
    expect(spawned.assistant.permissions).toBe(true); // operator base from config
    const id = spawned.spawnedSession;
    expect(manager.sessionInfo(id)?.spawnedBy).toBe("mcp:test");

    const waited = JSON.parse((await call("wait_session", { sessionId: id, timeoutSec: 5 })).text);
    expect(waited).toMatchObject({ status: "idle", reply: "echo: hello" });

    expect((await call("send_to_session", { sessionId: id, prompt: "again" })).error).toBe(false);
    const again = JSON.parse((await call("wait_session", { sessionId: id, timeoutSec: 5 })).text);
    expect(again.reply).toBe("echo: again");

    const listed = JSON.parse((await call("list_sessions")).text);
    expect(listed.map((s: { sessionId: string }) => s.sessionId)).toContain(id);

    expect((await call("stop_session", { sessionId: id })).error).toBe(false);
  });

  it("can't drive sessions it didn't spawn", async () => {
    const other = manager.start("fake", { cwd: folder }).id;
    expect((await call("wait_session", { sessionId: other, timeoutSec: 5 })).error).toBe(true);
    expect((await call("run_auto_pr", {})).text).toMatch(/sessionId/);
  });
});
