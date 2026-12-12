// Images returned by tool calls (e.g. Read on a PNG). Stored by content hash so
// a resume replaying the same result reuses the file. Served to any authed user,
// like the transcript that references them.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { ChatEvent, ToolImage } from "../shared/protocol.js";

const DIR = resolve(process.cwd(), "data/tool-images");
const KEEP = 500;
const MAX_BYTES = 20 * 1024 * 1024;
const TYPES: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
};
const ID_RE = /^[0-9a-f]{64}\.(png|jpg|gif|webp)$/;

/** Persist one image; returns its id or null. Sync so the fold keeps event order. */
function store(img: ToolImage): string | null {
  const ext = TYPES[img.mediaType];
  if (!ext || !img.data) return null;
  const buf = Buffer.from(img.data, "base64");
  if (buf.length === 0 || buf.length > MAX_BYTES) return null;
  const id = `${createHash("sha256").update(buf).digest("hex")}.${ext}`;
  try {
    mkdirSync(DIR, { recursive: true });
    const file = resolve(DIR, id);
    if (!existsSync(file)) {
      writeFileSync(file, buf);
      if (Math.random() < 0.05) prune();
    }
    return id;
  } catch {
    return null;
  }
}

function prune(): void {
  const files = readdirSync(DIR)
    .filter((f) => ID_RE.test(f))
    .map((f) => ({ f, t: statSync(resolve(DIR, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t);
  for (const { f } of files.slice(KEEP)) unlinkSync(resolve(DIR, f));
}

/** Swap tool-result base64 for stored urls (recursing into sub-agent events). */
export function storeEventImages(event: ChatEvent): ChatEvent {
  if (event.type === "agent-event") {
    const inner = storeEventImages(event.event);
    return inner === event.event ? event : { ...event, event: inner };
  }
  if (event.type !== "tool-end" || !event.images?.length) return event;
  const images = event.images.flatMap((img) => {
    if (img.url) return [{ mediaType: img.mediaType, url: img.url }];
    const id = store(img);
    return id ? [{ mediaType: img.mediaType, url: `/api/tool-image/${id}` }] : [];
  });
  return { ...event, images };
}

export async function loadToolImage(
  id: string,
): Promise<{ mediaType: string; buf: Buffer } | null> {
  if (!ID_RE.test(id)) return null;
  try {
    const buf = await readFile(resolve(DIR, id));
    const ext = id.slice(id.lastIndexOf(".") + 1);
    const mediaType = Object.keys(TYPES).find((t) => TYPES[t] === ext)!;
    return { mediaType, buf };
  } catch {
    return null;
  }
}
