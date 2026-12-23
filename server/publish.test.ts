import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PublishedPage } from "../shared/content.js";
import { createPublisher, PUBLIC_HEADERS } from "./publish.js";

let dir: string;
let pub: ReturnType<typeof createPublisher>;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "publish-"));
  const rows = new Map<string, PublishedPage>();
  pub = createPublisher(dir, {
    list: () => [...rows.values()],
    get: (id) => rows.get(id),
    upsert: (p) => void rows.set(p.id, p),
    remove: (id) => void rows.delete(id),
  });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const learn = { mediaType: "learn", path: "a/x.html" } as const;
const html = (s: string) => Buffer.from(s);

describe("publisher", () => {
  it("keeps the URL across updates, one per artifact", async () => {
    const a = await pub.publish("/f/", learn, html("one"));
    const b = await pub.publish("/f/", learn, html("two"));
    const other = await pub.publish("/g/", learn, html("other"));
    expect(b.id).toBe(a.id);
    expect(other.id).not.toBe(a.id);
    expect(a.id).toMatch(/^[\w-]{22}$/);
    expect((await pub.load(a.id))?.toString()).toBe("two");
    expect(pub.list()).toHaveLength(2);
  });

  it("concurrent first publishes share one id", async () => {
    const [a, b] = await Promise.all([
      pub.publish("/f/", learn, html("1")),
      pub.publish("/f/", learn, html("2")),
    ]);
    expect(a.id).toBe(b.id);
  });

  it("unpublish kills the link, deletes the bytes, and a republish gets a new one", async () => {
    const a = await pub.publish("/f/", learn, html("one"));
    await pub.unpublish(a.id);
    expect(await pub.load(a.id)).toBeNull();
    expect(readdirSync(dir)).toEqual([]);
    expect((await pub.publish("/f/", learn, html("one"))).id).not.toBe(a.id);
  });

  it("serves only known ids", async () => {
    expect(await pub.load("../../config")).toBeNull();
    expect(await pub.load("")).toBeNull();
  });

  it("refuses non-web types and empty pages", async () => {
    await expect(pub.publish("/f/", { mediaType: "markdown", path: "a.md" }, html("x"))).rejects.toThrow();
    await expect(pub.publish("/f/", learn, html(""))).rejects.toThrow();
  });

  it("isolates the page from the app's origin", () => {
    const csp = PUBLIC_HEADERS["content-security-policy"];
    expect(csp).toMatch(/^sandbox /);
    expect(csp).not.toContain("allow-same-origin");
    expect(csp).toContain("connect-src data: blob:;");
  });
});
