// The manager frames every framing-capable chat session with the media line,
// composed with a caller's framing + co-create instructions. Fake in-process
// adapters — no subprocess, no tokens.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { SessionManager } from "./manager.js";
import { MEDIA_FRAMING } from "../framing.js";
import type { HarnessAdapter, SessionOptions } from "../adapters/types.js";

function fake(id: string, appendsSystemPrompt: boolean, seen: SessionOptions[]): HarnessAdapter {
  return {
    id,
    name: id,
    appendsSystemPrompt,
    invocation: () => ({ command: "true", args: [] }),
    createChatSession(opts: SessionOptions) {
      seen.push(opts);
      return { start() {}, action() {}, close() {} };
    },
  } as unknown as HarnessAdapter;
}

describe("session framing", () => {
  const dir = mkdtempSync(join(tmpdir(), "agent-remote-framing-")) + "/";
  writeFileSync(join(dir, "doc.md"), "# d\n");

  it("frames plain, caller-framed and co-create sessions; skips hook-less ones", () => {
    const seen: SessionOptions[] = [];
    const seenPlain: SessionOptions[] = [];
    const manager = new SessionManager(
      new Map([
        ["fake", fake("fake", true, seen)],
        ["plain", fake("plain", false, seenPlain)],
      ]),
    );
    manager.start("fake", { cwd: dir });
    expect(seen[0].appendSystemPrompt).toBe(MEDIA_FRAMING);

    manager.start("fake", { cwd: dir, appendSystemPrompt: "PR framing" });
    expect(seen[1].appendSystemPrompt).toBe(`${MEDIA_FRAMING}\n\nPR framing`);

    manager.start("fake", { cwd: dir, content: { mediaType: "markdown", path: "doc.md" } });
    expect(seen[2].appendSystemPrompt?.startsWith(MEDIA_FRAMING)).toBe(true);
    expect(seen[2].appendSystemPrompt).toContain("`doc.md`");

    manager.start("plain", { cwd: dir });
    expect(seenPlain[0].appendSystemPrompt).toBeUndefined();
  });
});
