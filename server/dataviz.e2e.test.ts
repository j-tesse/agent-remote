// Dataviz runner + folder watch over the real manager with a FAKE chat adapter:
// real bash scripts, real fs.watch, no harness/endpoint/tokens. e2e only because
// it spawns processes and relies on filesystem notifications.
import { describe, expect, it } from "vitest";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionManager } from "./sessions/manager.js";
import { attachContentWatch } from "./content.js";
import { runViz } from "./dataviz.js";
import { scaffoldContent } from "./contentScaffold.js";
import { normalizeFolder } from "./paths.js";
import type { ChatSession, HarnessAdapter } from "./adapters/types.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function folder() {
  const root = normalizeFolder(mkdtempSync(join(tmpdir(), "agent-remote-viz-e2e-")));
  mkdirSync(join(root, "viz"));
  return root;
}

// Counts runs in a file OUTSIDE the dashboard (so the counter itself isn't a dashboard write).
const COUNTING = (counter: string, out: string) =>
  `n=$(cat ${counter} 2>/dev/null || echo 0); echo $((n+1)) > ${counter}; echo '${out}'\n`;

describe("runViz", () => {
  it("runs read.sh (not executable → bash) with cwd = the dashboard", async () => {
    const root = folder();
    writeFileSync(join(root, "viz/read.sh"), 'printf \'{"cwd":"%s"}\' "$(basename "$PWD")"');
    const r = await runViz(root, "viz");
    expect(r.ok && JSON.parse(r.text)).toEqual({ cwd: "viz" });
  });

  it("runs the scaffolded dashboard as-is", async () => {
    const root = folder();
    await scaffoldContent(root, { mediaType: "dataviz", path: "viz" });
    const r = await runViz(root, "viz");
    expect(r.ok && JSON.parse(r.text)).toEqual({});
  });

  it("honours config.script and reports failures with stderr", async () => {
    const root = folder();
    writeFileSync(join(root, "viz/config.json"), '{"script":"gen.sh"}');
    writeFileSync(join(root, "viz/gen.sh"), "#!/bin/sh\necho oops >&2\nexit 3\n");
    chmodSync(join(root, "viz/gen.sh"), 0o755);
    const r = await runViz(root, "viz");
    expect(r).toMatchObject({ ok: false, error: "Exited with status 3." });
    expect(!r.ok && r.stderr).toContain("oops");
  });

  it("refuses a config script outside the folder", async () => {
    const root = folder();
    writeFileSync(join(root, "viz/config.json"), '{"script":"../../x.sh"}');
    const r = await runViz(root, "viz");
    expect(r.ok).toBe(false);
  });

  it("reruns every time without a watch list", async () => {
    const root = folder();
    const counter = join(root, "count");
    writeFileSync(join(root, "viz/read.sh"), COUNTING(counter, "1"));
    await runViz(root, "viz");
    await runViz(root, "viz");
    expect(readFileSync(counter, "utf8").trim()).toBe("2");
  });

  it("caches until a watched file (or the script) changes; force bypasses", async () => {
    const root = folder();
    const counter = join(root, "count");
    writeFileSync(join(root, "data.jsonl"), "{}\n");
    writeFileSync(join(root, "viz/config.json"), '{"watch":["../data.jsonl"]}');
    writeFileSync(join(root, "viz/read.sh"), COUNTING(counter, "1"));
    const runs = () => Number(readFileSync(counter, "utf8"));

    expect((await runViz(root, "viz")).ok).toBe(true);
    const second = await runViz(root, "viz");
    expect(second.ok && second.cached).toBe(true);
    expect(runs()).toBe(1);

    writeFileSync(join(root, "data.jsonl"), "{}\n{}\n");
    await runViz(root, "viz");
    expect(runs()).toBe(2);

    writeFileSync(join(root, "viz/read.sh"), COUNTING(counter, "2"));
    const edited = await runViz(root, "viz");
    expect(edited.ok && edited.text.trim()).toBe("2");
    expect(runs()).toBe(3);

    await runViz(root, "viz", true);
    expect(runs()).toBe(4);
  });

  it("shares one run between concurrent requests", async () => {
    const root = folder();
    const counter = join(root, "count");
    writeFileSync(join(root, "viz/read.sh"), `sleep 0.2; ${COUNTING(counter, "1")}`);
    await Promise.all([runViz(root, "viz"), runViz(root, "viz"), runViz(root, "viz")]);
    expect(readFileSync(counter, "utf8").trim()).toBe("1");
  });
});

describe("dashboard folder watch", () => {
  function setup(root: string) {
    const adapter: HarnessAdapter = {
      id: "fake",
      name: "Fake",
      appendsSystemPrompt: true,
      invocation: () => ({ command: "true", args: [] }),
      createChatSession: (): ChatSession => ({ start() {}, action() {}, close() {} }),
    };
    const manager = new SessionManager(new Map([["fake", adapter]]));
    const notes: string[] = [];
    const watch = attachContentWatch(manager, (id) => notes.push(id));
    const info = manager.start("fake", { cwd: root, content: { mediaType: "dataviz", path: "viz" } });
    return { notes, watch, id: info.id };
  }

  it("notifies on page edits and on watched data files outside the folder", async () => {
    const root = folder();
    writeFileSync(join(root, "data.json"), "1");
    writeFileSync(join(root, "viz/config.json"), '{"watch":["../data.json"]}');
    const { notes, watch } = setup(root);
    await sleep(100);

    writeFileSync(join(root, "viz/index.html"), "<p>hi</p>");
    await sleep(400);
    expect(notes).toHaveLength(1);

    writeFileSync(join(root, "data.json"), "2");
    await sleep(400);
    expect(notes).toHaveLength(2);

    // A config edit re-reads the watch list.
    writeFileSync(join(root, "other.json"), "1");
    writeFileSync(join(root, "viz/config.json"), '{"watch":["../other.json"]}');
    await sleep(400);
    const n = notes.length;
    writeFileSync(join(root, "other.json"), "2");
    await sleep(400);
    expect(notes.length).toBe(n + 1);
    watch.detach();
  });

  it("ignores the data script's own writes inside the folder (no refresh loop)", async () => {
    const root = folder();
    writeFileSync(join(root, "viz/read.sh"), "echo x > cache.tmp; echo '{}'");
    const { notes, watch } = setup(root);
    await sleep(100);
    await runViz(root, "viz");
    await sleep(400);
    expect(notes).toHaveLength(0);
    watch.detach();
  });
});
