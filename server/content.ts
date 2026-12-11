// Co-create content watcher: the file is the source of truth, so watch it and
// tell clients to refetch; plus a per-turn snapshot ring for "what changed".
// Harness-agnostic — keyed off `SessionInfo.content` only.

import { watch, readFileSync, statSync, type FSWatcher } from "node:fs";
import { basename, dirname, join } from "node:path";
import { CONTENT_TYPES, VIZ_CONFIG, VIZ_PAGE, VIZ_SCRIPT } from "../shared/content.js";
import type { SessionManager } from "./sessions/manager.js";
import { vizRunning, vizWatchTargets } from "./dataviz.js";

const DEBOUNCE_MS = 150;
const MAX_SNAPSHOTS = 20;
// Same cap as the editor's text read; a bigger file isn't previewable anyway.
const MAX_SNAPSHOT_BYTES = 2 * 1024 * 1024;

/** The file as it was when a turn began (so the latest one = before the last turn). */
export interface ContentSnapshot {
  at: number;
  version: string;
  text: string;
}

export interface ContentWatch {
  snapshots(sessionId: string): ContentSnapshot[];
  detach(): void;
}

interface Watched {
  watcher: FSWatcher | null;
  sessions: Set<string>;
  timer?: NodeJS.Timeout;
  version: string;
  /** Folder pointers (dataviz): the dir is watched recursively, plus its config's watch list. */
  folder?: { extra: Map<string, FSWatcher | null>; seq: number };
}

const AUTHORED = new Set([VIZ_PAGE, VIZ_SCRIPT, VIZ_CONFIG]);
// Noise under a dashboard folder that must not trigger a refresh.
const IGNORED_SEGMENT = /(^|\/)(\.git|node_modules|__pycache__)(\/|$)/;

/** Watch one file via its parent dir (survives an atomic `mv` replace). */
function watchFile(file: string, onChange: () => void): FSWatcher | null {
  try {
    const w = watch(dirname(file), (_ev, name) => {
      if (name && name.toString() !== basename(file)) return;
      onChange();
    });
    w.on("error", () => w.close());
    return w;
  } catch {
    // Dir gone/unwatchable: the pane still loads, it just won't live-update.
    return null;
  }
}

/** mtime+size: cheap, and changes on every write we care about. */
export function fileVersion(file: string): string {
  try {
    const s = statSync(file);
    return `${Math.round(s.mtimeMs)}-${s.size}`;
  } catch {
    return "missing";
  }
}

function readSnapshot(file: string): ContentSnapshot | null {
  try {
    if (statSync(file).size > MAX_SNAPSHOT_BYTES) return null;
    return { at: Date.now(), version: fileVersion(file), text: readFileSync(file, "utf8") };
  } catch {
    return null;
  }
}

export function attachContentWatch(
  manager: SessionManager,
  notify: (sessionId: string, version: string) => void,
): ContentWatch {
  const byFile = new Map<string, Watched>();
  const fileOf = new Map<string, string>();
  const snaps = new Map<string, ContentSnapshot[]>();

  const fire = (file: string) => {
    const w = byFile.get(file);
    if (!w) return;
    // A folder has no cheap content version, so every debounced burst is a change.
    const version = w.folder ? `${Date.now()}-${++w.folder.seq}` : fileVersion(file);
    if (version === w.version) return;
    w.version = version;
    if (w.folder) syncExtra(file, w);
    for (const id of w.sessions) notify(id, version);
  };

  const bump = (file: string, entry: Watched) => {
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => fire(file), DEBOUNCE_MS);
  };

  /** Re-read the dashboard config's watch list and (un)watch to match. */
  const syncExtra = (dir: string, entry: Watched) => {
    const extra = entry.folder!.extra;
    const want = new Set(vizWatchTargets(dir));
    for (const [f, w] of extra) {
      if (want.has(f)) continue;
      w?.close();
      extra.delete(f);
    }
    for (const f of want)
      if (!extra.has(f)) extra.set(f, watchFile(f, () => bump(dir, entry)));
  };

  const add = (sessionId: string, file: string, folder: boolean) => {
    fileOf.set(sessionId, file);
    let w = byFile.get(file);
    if (!w) {
      w = { watcher: null, sessions: new Set(), version: folder ? "0" : fileVersion(file) };
      const entry = w;
      if (!folder) entry.watcher = watchFile(file, () => bump(file, entry));
      else {
        entry.folder = { extra: new Map(), seq: 0 };
        try {
          entry.watcher = watch(file, { recursive: true }, (_ev, name) => {
            const rel = name?.toString() ?? "";
            if (IGNORED_SEGMENT.test(rel)) return;
            // The data script's own writes would otherwise refresh → rerun → loop
            // (the dashboard's own files are never the script's doing).
            if (!AUTHORED.has(rel) && vizRunning(file)) return;
            bump(file, entry);
          });
          entry.watcher.on("error", () => entry.watcher?.close());
        } catch {
          // Not there/unwatchable: no live updates.
        }
        syncExtra(file, entry);
      }
      byFile.set(file, w);
    }
    w.sessions.add(sessionId);
  };

  const drop = (sessionId: string) => {
    const file = fileOf.get(sessionId);
    fileOf.delete(sessionId);
    snaps.delete(sessionId);
    const w = file ? byFile.get(file) : undefined;
    if (!w || !file) return;
    w.sessions.delete(sessionId);
    if (w.sessions.size) return;
    clearTimeout(w.timer);
    w.watcher?.close();
    for (const x of w.folder?.extra.values() ?? []) x?.close();
    byFile.delete(file);
  };

  const snapshot = (sessionId: string) => {
    const file = fileOf.get(sessionId);
    const snap = file ? readSnapshot(file) : null;
    if (!snap) return;
    const ring = snaps.get(sessionId) ?? [];
    if (ring.at(-1)?.text === snap.text) return;
    ring.push(snap);
    if (ring.length > MAX_SNAPSHOTS) ring.shift();
    snaps.set(sessionId, ring);
  };

  const unsub = manager.subscribe({
    onStarted(info) {
      if (!info.content) return;
      const folder = CONTENT_TYPES[info.content.mediaType].pointer === "folder";
      add(info.id, join(info.folder, info.content.path), folder);
    },
    onOutput() {},
    onExit() {},
    onRemoved: drop,
    onChatEvent(sessionId, event) {
      // Sync read on the prompt itself, before the agent can have touched it.
      if (event.type === "user-message" && event.message.role !== "system")
        snapshot(sessionId);
    },
  });

  return {
    snapshots: (id) => snaps.get(id) ?? [],
    detach() {
      unsub();
      for (const id of [...fileOf.keys()]) drop(id);
    },
  };
}
