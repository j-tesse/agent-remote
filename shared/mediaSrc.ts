// Where an agent's markdown image `src` may load from. Workspace files go
// through /api/media (auth'd, folder-confined, closed type list); remote URLs are
// never loaded inline (IP/read leak, and a prompt-injected agent could exfiltrate
// via the query string); everything else is refused with a reason.
import { mediaKindFor, type MediaKind } from "./media.js";

export type MediaSrc =
  | { kind: "local"; media: MediaKind; path: string; url: string }
  | { kind: "data"; url: string }
  | { kind: "remote"; url: string; host: string }
  | { kind: "blocked"; reason: string };

/** Inline data URLs beyond this are refused — a model can't emit one reliably anyway. */
export const DATA_URL_MAX = 512 * 1024;

// Raster only: an SVG data URL can carry script.
const DATA_RE = /^data:image\/(?:png|jpeg|gif|webp|avif|bmp);base64,[A-Za-z0-9+/=\s]*$/i;

const blocked = (reason: string): MediaSrc => ({ kind: "blocked", reason });
const OUTSIDE = "outside the workspace";

/** Resolve `.`/`..` in a slash path; null if it climbs above its start. */
function normalize(path: string): string[] | null {
  const out: string[] = [];
  for (const seg of path.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (!out.length) return null;
      out.pop();
    } else out.push(seg);
  }
  return out;
}

function decode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

export function resolveMediaSrc(src: string, cwd?: string): MediaSrc {
  const raw = src.trim();
  if (!raw) return blocked("empty link");
  if (raw.startsWith("//")) return remote(`https:${raw}`);
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(raw)?.[1].toLowerCase();
  if (scheme === "http" || scheme === "https") return remote(raw);
  if (scheme === "data") {
    if (raw.length > DATA_URL_MAX) return blocked("inline image too large");
    return DATA_RE.test(raw) ? { kind: "data", url: raw } : blocked("unsupported inline image");
  }
  let path: string;
  if (scheme === "file") path = raw.replace(/^file:\/\/(localhost)?/i, "");
  else if (scheme) return blocked("unsupported link");
  else path = raw;

  path = decode(path.replace(/[?#].*$/, ""));
  // Control chars (incl. NUL) never name a real file and confuse fs APIs.
  if (/[\u0000-\u001f]/.test(path)) return blocked("invalid path");
  if (path.startsWith("~")) return blocked(OUTSIDE);
  if (!cwd) return blocked("no session folder");

  let rel = path;
  if (path.startsWith("/")) {
    const root = cwd.endsWith("/") ? cwd : `${cwd}/`;
    if (!path.startsWith(root)) return blocked(OUTSIDE);
    rel = path.slice(root.length);
  }
  const segs = normalize(rel);
  if (!segs) return blocked(OUTSIDE);
  if (!segs.length || path.endsWith("/")) return blocked("not an image or video");
  const clean = segs.join("/");
  const media = mediaKindFor(clean);
  if (!media) return blocked("not an image or video");
  const root = cwd.endsWith("/") ? cwd : `${cwd}/`;
  return {
    kind: "local",
    media,
    path: clean,
    url: `/api/media?cwd=${encodeURIComponent(root)}&path=${encodeURIComponent(clean)}`,
  };
}

function remote(url: string): MediaSrc {
  try {
    const u = new URL(url);
    return { kind: "remote", url: u.href, host: u.host };
  } catch {
    return blocked("invalid link");
  }
}
