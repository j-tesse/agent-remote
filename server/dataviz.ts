// Dataviz co-create: run a dashboard's data script and hand its stdout to the
// page. Convention over config — `read.sh`, optionally overridden/cached by
// `config.json` {script?, watch?}. Harness-agnostic.

import { execFile } from "node:child_process";
import { accessSync, constants, readFileSync, statSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { VIZ_CONFIG, VIZ_SCRIPT } from "../shared/content.js";
import { resolveWithin } from "./files.js";
import { expandHome } from "./paths.js";

const RUN_TIMEOUT_MS = 60_000;
const MAX_OUTPUT_BYTES = 32 * 1024 * 1024;
// A script's own writes (temp files, caches) must not read as a dashboard edit.
const QUIET_AFTER_RUN_MS = 500;

export interface VizConfig {
  /** Relative to the dashboard dir. */
  script: string;
  /** As written: relative to the dashboard dir, absolute, or `~/…`. */
  watch: string[];
}

export type VizResult =
  | { ok: true; text: string; at: number; ms: number; cached: boolean; stderr: string }
  | { ok: false; error: string; stderr: string; at: number };

/** `config.json` text (null = absent) → config; malformed fields are ignored, never fatal. */
export function parseVizConfig(text: string | null): { config: VizConfig; warning?: string } {
  const config: VizConfig = { script: VIZ_SCRIPT, watch: [] };
  if (text === null) return { config };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { config, warning: `${VIZ_CONFIG} isn't valid JSON — using defaults.` };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    return { config, warning: `${VIZ_CONFIG} must be an object — using defaults.` };
  const { script, watch } = raw as Record<string, unknown>;
  if (typeof script === "string" && script.trim()) config.script = script.trim();
  const list = typeof watch === "string" ? [watch] : Array.isArray(watch) ? watch : [];
  config.watch = list.filter((w): w is string => typeof w === "string" && !!w.trim()).map((w) => w.trim());
  return { config };
}

/** Absolute path of a `watch` entry (anywhere: only ever stat'ed/watched, never read). */
export function resolveWatch(dirAbs: string, entry: string): string {
  const p = expandHome(entry);
  return isAbsolute(p) ? resolve(p) : resolve(dirAbs, p);
}

function readConfig(dirAbs: string): { config: VizConfig; warning?: string } {
  let text: string | null = null;
  try {
    text = readFileSync(join(dirAbs, VIZ_CONFIG), "utf8");
  } catch {
    // Absent/unreadable = defaults.
  }
  return parseVizConfig(text);
}

/** Absolute watch targets of a dashboard (config re-read each call — the agent edits it). */
export function vizWatchTargets(dirAbs: string): string[] {
  return readConfig(dirAbs).config.watch.map((w) => resolveWatch(dirAbs, w));
}

const statSig = (file: string) => {
  try {
    const s = statSync(file);
    return `${s.mtimeMs}-${s.size}-${s.ino}`;
  } catch {
    return "missing";
  }
};

interface CacheEntry {
  sig: string;
  result: Extract<VizResult, { ok: true }>;
}
const cache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<VizResult>>();
const quietUntil = new Map<string, number>();

/** Whether fs events under `dirAbs` are (probably) the script's own writes. */
export function vizRunning(dirAbs: string): boolean {
  const dir = resolve(dirAbs);
  return inFlight.has(dir) || (quietUntil.get(dir) ?? 0) > Date.now();
}

function exec(scriptAbs: string, cwd: string): Promise<VizResult> {
  let executable = false;
  try {
    accessSync(scriptAbs, constants.X_OK);
    executable = true;
  } catch {
    // Not executable: run it with bash (the convention is a shell script).
  }
  const [cmd, args] = executable ? [scriptAbs, []] : ["bash", [scriptAbs]];
  const started = Date.now();
  return new Promise((done) => {
    execFile(
      cmd,
      args,
      { cwd, timeout: RUN_TIMEOUT_MS, maxBuffer: MAX_OUTPUT_BYTES, encoding: "utf8" },
      (err, stdout, stderr) => {
        const at = Date.now();
        if (!err) return done({ ok: true, text: stdout, at, ms: at - started, cached: false, stderr });
        const e = err as NodeJS.ErrnoException & { killed?: boolean; code?: unknown; signal?: string };
        const error =
          e.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER"
            ? `Output exceeds ${MAX_OUTPUT_BYTES / 1024 / 1024} MB.`
            : e.killed
              ? `Timed out after ${RUN_TIMEOUT_MS / 1000}s.`
              : e.code === "ENOENT"
                ? "Script not found."
                : typeof e.code === "number"
                  ? `Exited with status ${e.code}.`
                  : (e.message ?? "Failed to run.");
        done({ ok: false, error, stderr: stderr.slice(-4000), at });
      },
    );
  });
}

/** Run (or serve the cached output of) the dashboard at `rel` under the folder `root`.
 * Cached only when `config.watch` is set, keyed on the stat of script + config + watch list. */
export async function runViz(root: string, rel: string, force = false): Promise<VizResult> {
  const dirAbs = resolveWithin(root, rel);
  const { config, warning } = readConfig(dirAbs);
  let scriptAbs: string;
  try {
    // Executed, so confined to the folder (unlike watch entries, which are only stat'ed).
    scriptAbs = resolveWithin(root, join(rel, config.script));
  } catch (err) {
    return { ok: false, error: `${config.script}: ${(err as Error).message}`, stderr: "", at: Date.now() };
  }
  const watched = config.watch.map((w) => resolveWatch(dirAbs, w));
  const sig = [scriptAbs, join(dirAbs, VIZ_CONFIG), ...watched].map((f) => `${f}:${statSig(f)}`).join("|");
  const hit = cache.get(dirAbs);
  if (!force && watched.length && hit?.sig === sig) return { ...hit.result, cached: true };

  const running = inFlight.get(dirAbs);
  if (running) return running;
  const run = exec(scriptAbs, dirAbs).then((r) => {
    inFlight.delete(dirAbs);
    quietUntil.set(dirAbs, Date.now() + QUIET_AFTER_RUN_MS);
    if (r.ok && warning) r.stderr = `${warning}\n${r.stderr}`;
    if (r.ok && watched.length) cache.set(dirAbs, { sig, result: r });
    else cache.delete(dirAbs);
    return r;
  });
  inFlight.set(dirAbs, run);
  return run;
}
