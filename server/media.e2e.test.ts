// Live agent-shown media, over claude-local AND pi through the real manager: the
// framing teaches `![alt](path)`, and the shared renderer turns the agent's reply
// into an /api/media <img>. Zero tokens (local vLLM); self-skips per harness.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { loadConfig } from "./config.js";
import { buildAdapters } from "./adapters/registry.js";
import { SessionManager } from "./sessions/manager.js";
import { endpointUp as claudeUp } from "./adapters/claude-local.testkit.js";
import { endpointUp as piUp } from "./adapters/pi-local.testkit.js";
import { normalizeFolder } from "./paths.js";
import { renderMessage } from "../shared/render.js";

const config = (() => {
  try {
    return loadConfig();
  } catch {
    return null;
  }
})();

const cases = [
  {
    harness: "claude-local",
    on:
      !!config?.harnesses.claudeLocal?.enabled &&
      (await claudeUp(config?.harnesses.claudeLocal?.env?.ANTHROPIC_BASE_URL)),
  },
  {
    harness: "pi",
    on: !!config?.harnesses.pi?.enabled && (await piUp(config?.llm?.baseUrl)),
  },
];

// 1×1 transparent PNG.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);
const TARGET = "results/chart-q3.png";

function waitUntil(ok: () => boolean, ms: number, message: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const t = setInterval(() => {
      if (ok()) {
        clearInterval(t);
        resolve();
      } else if (Date.now() - started > ms) {
        clearInterval(t);
        reject(new Error(message));
      }
    }, 200);
  });
}

for (const { harness, on } of cases) {
  describe.skipIf(!config || !on)(`${harness}: agent-shown media`, () => {
    it("shows a workspace image as markdown that renders via /api/media", async () => {
      const dir = normalizeFolder(mkdtempSync(join(tmpdir(), "agent-remote-media-e2e-")));
      mkdirSync(join(dir, "results"));
      writeFileSync(join(dir, TARGET), PNG);

      const manager = new SessionManager(buildAdapters(config!));
      let sessionId = "";
      let prompted = false;
      const unsub = manager.subscribe({
        onStarted() {},
        onOutput() {},
        onExit() {},
        onChatEvent(id, event) {
          if (id !== sessionId) return;
          if (event.type === "user-message") prompted = true;
          if (event.type === "ui-request") {
            const opts = event.request.options ?? [];
            const pick = opts.find((o) => o.intent === "accept") ?? opts[0];
            manager.chatAction(id, {
              type: "ui-response",
              requestId: event.request.id,
              value: pick?.value ?? "yes",
            });
          }
        },
      });

      try {
        sessionId = manager.start(harness, { cwd: dir }).id;
        manager.chatAction(sessionId, {
          type: "prompt",
          text: `I saved the Q3 chart at ${TARGET}. Show it to me here.`,
        });
        await waitUntil(
          () => prompted && manager.chatState(sessionId)?.busy === false,
          170_000,
          "the turn never settled",
        );
        const state = manager.chatState(sessionId)!;
        const html = state.messages
          .filter((m) => m.role === "assistant")
          .map((m) => renderMessage(m, state.agents, dir).html)
          .join("");
        // Hard gate: nothing the agent wrote loads from a bare (broken) path.
        expect(html).not.toMatch(/<img[^>]+src="(?!\/api\/media\?|data:)/);
        // Soft gate (model behaviour): it used the taught syntax for the file.
        expect
          .soft(html)
          .toContain(`src="/api/media?cwd=${encodeURIComponent(dir)}&amp;path=results%2Fchart-q3.png"`);
      } finally {
        manager.stop(sessionId);
        unsub();
      }
    }, 200_000);
  });
}
