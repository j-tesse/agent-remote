import { describe, it, expect } from "vitest";
import { resolveMediaSrc, DATA_URL_MAX } from "./mediaSrc.js";

const CWD = "/home/u/proj/";
const media = (path: string) =>
  `/api/media?cwd=${encodeURIComponent(CWD)}&path=${encodeURIComponent(path)}`;

describe("resolveMediaSrc", () => {
  describe("workspace files → /api/media", () => {
    it.each([
      ["out/plot.png", "out/plot.png"],
      ["./out/plot.png", "out/plot.png"],
      ["out/./sub/../plot.png", "out/plot.png"],
      ["/home/u/proj/out/plot.png", "out/plot.png"],
      ["file:///home/u/proj/out/plot.png", "out/plot.png"],
      ["out/plot.png?v=2#top", "out/plot.png"], // cache-bust/fragment ignored
      ["out/my%20plot.png", "out/my plot.png"], // percent-escapes decoded
      ["my plot.png", "my plot.png"], // <angle-bracketed> hrefs keep spaces
      ["Shots/A.PNG", "Shots/A.PNG"], // case of the extension doesn't matter
    ])("%s", (src, path) => {
      const r = resolveMediaSrc(src, CWD);
      expect(r).toEqual({ kind: "local", media: "image", path, url: media(path) });
    });

    it("tolerates a folder without its trailing slash", () => {
      const r = resolveMediaSrc("/home/u/proj/a.png", "/home/u/proj");
      expect(r).toMatchObject({ kind: "local", path: "a.png" });
    });

    it("tells videos apart", () => {
      expect(resolveMediaSrc("demo.mp4", CWD)).toMatchObject({
        kind: "local",
        media: "video",
        path: "demo.mp4",
      });
    });
  });

  describe("blocked", () => {
    it.each([
      ["../secret.png"], // escapes the folder
      ["out/../../secret.png"],
      ["/home/u/projX/a.png"], // sibling sharing the prefix
      ["/home/u/proj"], // the folder itself (no trailing slash)
      ["/tmp/shot.png"], // outside the workspace: default is workspace-only
      ["~/proj/a.png"], // home-relative: can't be resolved here
      ["file:///etc/a.png"],
      ["out/a%00.png"], // NUL
      ["out/a\u0001.png"],
      ["out/a%2"], // malformed escape, and no media extension
      ["notes.txt"], // not media
      ["vector.svg"], // svg is text; excluded from /api/media
      ["out/"],
      [""],
      ["   "],
      ["javascript:alert(1)"],
      ["vbscript:x"],
      ["blob:https://x/y"],
      ["ftp://host/a.png"],
      ["data:image/svg+xml;base64,PHN2Zz4="], // svg data URL can carry script
      ["data:text/html;base64,PGI+"],
      ["data:image/png,rawbytes"], // not base64
    ])("%s", (src) => {
      expect(resolveMediaSrc(src, CWD).kind).toBe("blocked");
    });

    it("blocks local paths with no session folder", () => {
      expect(resolveMediaSrc("a.png").kind).toBe("blocked");
      expect(resolveMediaSrc("/home/u/proj/a.png").kind).toBe("blocked");
    });

    it("says why", () => {
      const r = resolveMediaSrc("/tmp/shot.png", CWD);
      expect(r.kind === "blocked" && r.reason).toMatch(/outside the workspace/);
      const t = resolveMediaSrc("notes.txt", CWD);
      expect(t.kind === "blocked" && t.reason).toMatch(/not an image or video/);
    });

    it("caps data URLs", () => {
      const big = `data:image/png;base64,${"A".repeat(DATA_URL_MAX)}`;
      expect(resolveMediaSrc(big, CWD).kind).toBe("blocked");
    });
  });

  describe("remote", () => {
    it.each([
      ["https://example.com/a.png", "https://example.com/a.png"],
      ["HTTP://example.com/a", "http://example.com/a"],
      ["//example.com/a.png", "https://example.com/a.png"], // never treated as a local path
    ])("%s is remote, never loaded inline", (src, url) => {
      expect(resolveMediaSrc(src, CWD)).toEqual({ kind: "remote", url, host: "example.com" });
    });
  });

  it("allows small inline raster data URLs", () => {
    const src = "data:image/png;base64,iVBORw0KGgo=";
    expect(resolveMediaSrc(src, CWD)).toEqual({ kind: "data", url: src });
  });
});
